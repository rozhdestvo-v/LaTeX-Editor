"""Platform-specific Docker checks, installation and startup."""
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

WIN = sys.platform == "win32"
MAC = sys.platform == "darwin"
LINUX = sys.platform.startswith("linux")
HOME = Path.home()
if WIN:
    ROOT = Path(os.environ["LOCALAPPDATA"]) / "LaTeXStudio"
    DESKTOPS = [Path(os.environ[key]) / folder for key, folder in (
        ("LOCALAPPDATA", "Programs/DockerDesktop"), ("ProgramFiles", "Docker/Docker"))]
elif MAC:
    ROOT = HOME / "Library/Application Support/LaTeXStudio"
    os.environ["PATH"] += f":/usr/local/bin:/opt/homebrew/bin:{HOME}/.docker/bin:/Applications/Docker.app/Contents/Resources/bin"
else:
    ROOT = HOME / ".local/share/LaTeXStudio"


PORT_BUSY = "Выбранный порт уже занят. Повторите попытку — установщик подберёт свободный порт автоматически."


class SetupError(RuntimeError):
    def __init__(self, message, details=""):
        super().__init__(message)
        self.details = details or message


def run(*args, timeout=30, check=True, failure="Не удалось выполнить системную команду.", **kwargs):
    env = os.environ.copy()
    # Restore native library lookup for programs launched from a frozen app.
    if LINUX:
        env["LD_LIBRARY_PATH"] = env.get("LD_LIBRARY_PATH_ORIG", "")
    if WIN and getattr(sys, "frozen", False):
        import ctypes
        ctypes.windll.kernel32.SetDllDirectoryW(None)
    try:
        result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, errors="replace", env=env,
                                creationflags=subprocess.CREATE_NO_WINDOW if WIN else 0,
                                timeout=timeout, **kwargs)
    except (OSError, subprocess.TimeoutExpired) as error:
        if not check:
            return None
        if isinstance(error, subprocess.TimeoutExpired):
            hint = "Превышено время ожидания. Проверьте подключения и повторите попытку."
        elif isinstance(error, FileNotFoundError):
            hint = "Необходимая программа не найдена. Проверьте её установку."
        else:
            hint = "Проверьте доступ к программе и права пользователя."
        raise SetupError(f"{failure} {hint}", str(error)) from error
    if result.returncode:
        if check:
            output = "\n".join(part.strip() for part in (result.stdout, result.stderr) if part.strip())
            lower = output.lower()
            if any(term in lower for term in ("port is already allocated", "address already in use", "ports are not available", "bind for", "only one usage")):
                message = PORT_BUSY
            elif any(term in lower for term in ("no space left on device", "not enough space", "disk full")):
                message = f"{failure} Недостаточно места на диске. Освободите место и повторите попытку."
            elif any(term in lower for term in ("permission denied", "access is denied")):
                message = f"{failure} Отказано в доступе. Проверьте права пользователя и доступ к Docker."
            elif any(term in lower for term in ("connection refused", "network is unreachable", "could not resolve", "no such host", "dial tcp", "i/o timeout")):
                message = f"{failure} Не удалось установить соединение. Проверьте Docker и интернет."
            else:
                message = f"{failure} Проверьте подробности и повторите попытку."
            raise SetupError(message, f"{args[0]} (код {result.returncode})\n{output}".strip())
        return None
    return result.stdout.strip()


def docker_path():
    cli = shutil.which("docker")
    if not cli and WIN:
        for folder in DESKTOPS:
            path = folder / "resources/bin/docker.exe"
            if path.exists():
                return str(path)
    return cli


def ready(cli):
    if not cli:
        return False
    try:
        return run(cli, "info", "--format", "{{.OSType}}", timeout=10, check=False) == "linux"
    except subprocess.TimeoutExpired:
        return False


def inspect():
    cli = docker_path()
    if cli:
        host = os.getenv("DOCKER_HOST") or run(cli, "context", "inspect", "--format", '{{.Endpoints.docker.Host}}',
                                               failure="Не удалось проверить контекст Docker.")
        if not host.startswith(("npipe:////./pipe/", "unix:///")) or os.getenv("DOCKER_CONTEXT") and os.getenv("DOCKER_HOST"):
            raise RuntimeError("Выберите локальный контекст Docker и повторите проверку.")
    compose = cli and run(cli, "compose", "version", "--short", check=False)
    if compose and not re.match(r"^v?(?:[2-9]|[1-9]\d+)\.", compose):
        compose = None
    return cli, compose, ready(cli)


def linux_packages(cli, compose):
    if shutil.which("apt-get"):
        distro = platform.freedesktop_os_release()
        family = distro.get("ID", "")
        if family == "debian" and int(distro.get("VERSION_ID", "0")) < 13 and not run("apt-cache", "show", "docker-compose-plugin", check=False):
            raise RuntimeError("Подключите репозиторий Docker для Debian или установите Docker Compose v2.")
        packages = ["docker.io"] if not cli else []
        if not compose:
            packages.append("docker-compose-plugin" if cli and run("dpkg-query", "-W", "docker-ce-cli", check=False)
                            else "docker-compose-v2" if family == "ubuntu" else "docker-compose")
        return ["apt-get", "install", "-y", *packages]
    if shutil.which("dnf"):
        return ["dnf", "install", "-y", *([] if cli else ["moby-engine"]), "docker-compose"]
    if shutil.which("pacman"):
        return ["pacman", "-S", "--needed", "--noconfirm", *([] if cli else ["docker"]), "docker-compose"]
    raise RuntimeError("Установите Docker Engine и Docker Compose v2 для вашего дистрибутива.")


def mac_install():
    arch = "arm64" if platform.machine() == "arm64" else "amd64"
    with tempfile.TemporaryDirectory() as temp:
        dmg, mount = Path(temp) / "Docker.dmg", Path(temp) / "volume"
        run("curl", "-fL", f"https://desktop.docker.com/mac/main/{arch}/Docker.dmg",
            "-o", dmg, timeout=1800, failure="Не удалось загрузить Docker Desktop.")
        run("hdiutil", "attach", dmg, "-nobrowse", "-mountpoint", mount, timeout=180, failure="Не удалось открыть образ Docker Desktop.")
        try:
            app = mount / "Docker.app"
            run("codesign", "--verify", "--deep", "--strict", "-R",
                'anchor apple generic and certificate leaf[subject.OU] = "9BNSXJN65R"', app, timeout=300, failure="Не удалось проверить подпись Docker Desktop.")
            run("osascript", "-e", "on run argv", "-e",
                "do shell script (quoted form of item 1 of argv) with administrator privileges",
                "-e", "end run", app / "Contents/MacOS/install", timeout=900, failure="Не удалось установить Docker Desktop.")
        finally:
            run("hdiutil", "detach", mount, check=False)


class AccessRequired(Exception):
    pass


def grant_access():
    import pwd
    run("pkexec", "usermod", "-aG", "docker", pwd.getpwuid(os.getuid()).pw_name, timeout=120, failure="Не удалось изменить права доступа к Docker.")


def needs_wsl():
    return WIN and (not shutil.which("wsl") or run("wsl", "--status", check=False) is None)


def install_wsl():
    run("powershell.exe", "-NoProfile", "-Command",
        "$ErrorActionPreference='Stop'; $p=Start-Process wsl.exe -Verb RunAs -Wait -PassThru "
        "-ArgumentList '--install','--no-distribution'; exit $p.ExitCode", timeout=1800, failure="Не удалось установить WSL 2.")


def prepare(status, report):
    cli, compose, active = status
    if not cli or not compose:
        report("Установка Docker и Compose. Подтвердите системный запрос.")
        if WIN:
            if not shutil.which("winget"):
                raise RuntimeError("Установите «Установщик приложений» (WinGet) из Microsoft Store.")
            run("winget", "install", "--id", "Docker.DockerDesktop", "--exact", "--source",
                "winget", "--interactive", timeout=3600, failure="Не удалось установить Docker Desktop через WinGet.")
        elif MAC:
            mac_install()
        else:
            if shutil.which("apt-get"):
                run("pkexec", "apt-get", "update", timeout=600, failure="Не удалось обновить список системных пакетов.")
            run("pkexec", *linux_packages(cli, compose), timeout=1800, failure="Не удалось установить Docker и Compose.")
        cli, compose, active = inspect()
        if not cli or not compose:
            raise RuntimeError("Не найден Docker Compose v2. Завершите настройку Docker и перезапустите установщик.")
    if not active:
        report("Ожидание Docker. Завершите настройку в системном окне.")
        if WIN:
            desktop = next((p / "Docker Desktop.exe" for p in DESKTOPS if (p / "Docker Desktop.exe").exists()), None)
            if not desktop:
                raise RuntimeError("Запустите Docker с контейнерами Linux и повторите проверку.")
            os.startfile(desktop)
        elif MAC:
            run("open", "-a", "Docker", failure="Не удалось открыть Docker Desktop.")
        else:
            if not Path("/var/run/docker.sock").exists():
                run("pkexec", "systemctl", "start", "docker", timeout=120, failure="Не удалось запустить службу Docker.")
            if Path("/var/run/docker.sock").exists() and not os.access("/var/run/docker.sock", os.W_OK):
                raise AccessRequired()
        deadline = time.monotonic() + (15 if LINUX else 300)
        while not ready(cli):
            if time.monotonic() >= deadline:
                if LINUX:
                    raise RuntimeError("Нет доступа к Docker. Настройте права пользователя или rootless Docker и войдите заново.")
                raise RuntimeError("Docker не готов. Проверьте виртуализацию, WSL 2 на Windows и режим Linux.")
            time.sleep(3)
    return cli
