"""Install the bundled editor and keep launchers independent of Downloads."""
import base64
import os
import json
import re
import shutil
import socket
import sys
import tempfile
import zipfile
from pathlib import Path

from components import HOME, ROOT as DEFAULT_ROOT, WIN, MAC, LINUX, SetupError, run

PAYLOAD = Path(__file__).with_name("editor.zip")
IMAGE = "latexstudio-installer:local"
DEFAULT_PORT = 3000
PORT_MAPPING = re.compile(r"127\.0\.0\.1:(\d+):3000")
ROOT = DEFAULT_ROOT
LOCATIONS = DEFAULT_ROOT.parent / ".latexstudio-locations.json"


def program_path(root):
    return root / ("LaTeX Studio.app" if MAC else "LaTeXStudio.exe" if WIN else "LaTeXStudio")


PROGRAM = program_path(ROOT)
SOURCE = Path(sys.executable).resolve()
if MAC and getattr(sys, "frozen", False):
    SOURCE = SOURCE.parents[2]


def known_roots():
    try:
        paths = json.loads(LOCATIONS.read_text(encoding="utf-8"))
        return [Path(path) for path in paths if isinstance(path, str) and Path(path).is_absolute()] if isinstance(paths, list) else []
    except (OSError, ValueError, TypeError):
        return []


def trusted_root(root):
    return root in known_roots() or (root == DEFAULT_ROOT and program_path(root).exists()
                                     and (root / "docker-compose.yml").is_file())


def preferred_root():
    roots = known_roots()
    for root in [DEFAULT_ROOT, *roots]:
        if SOURCE == program_path(root) and trusted_root(root) and (root / "docker-compose.yml").is_file():
            return root
    return roots[-1] if roots else DEFAULT_ROOT


def set_root(root):
    global ROOT, PROGRAM
    ROOT = Path(root).resolve()
    PROGRAM = program_path(ROOT)


def validate_root(root):
    root = Path(root).resolve()
    for path in (program_path(root), root / "docker-compose.yml", root / "projects", root / ".fonts"):
        if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
            raise SetupError("Папка приложения содержит перенаправленные файлы или каталоги.", str(path))
    if not root.exists():
        return
    if root.is_dir() and (not any(root.iterdir()) or trusted_root(root)):
        return
    if root == DEFAULT_ROOT and root.is_dir():
        names = {path.name for path in root.iterdir()}
        config = root / "docker-compose.yml"
        if names <= {"projects", ".fonts", config.name} and (not config.exists() or (
                config.is_file() and f"image: {IMAGE}" in config.read_text(encoding="utf-8"))):
            return
    raise SetupError("Выберите пустую папку или папку установленной LaTeX Studio.")


def remember_root():
    roots = [root for root in known_roots() if root != ROOT] + [ROOT]
    LOCATIONS.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=LOCATIONS.parent, delete=False) as file:
        json.dump([str(root) for root in roots], file)
    Path(file.name).replace(LOCATIONS)


def current_port(config):
    if config.is_file():
        match = PORT_MAPPING.search(config.read_text(encoding="utf-8"))
        if match and 1 <= int(match.group(1)) <= 65535:
            return int(match.group(1))
    return DEFAULT_PORT


def url():
    return f"http://127.0.0.1:{current_port(ROOT / 'docker-compose.yml')}/"


def port_available(cli, port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            pass
    except OSError:
        return True
    own = run(cli, "ps", "--filter", "label=com.docker.compose.project=latexstudio-installer",
              "--filter", "publish=3000", "--format", "{{.Ports}}", check=False)
    return bool(own and f"127.0.0.1:{port}->" in own)


def select_port(cli, preferred):
    for port in dict.fromkeys((preferred, *range(DEFAULT_PORT, DEFAULT_PORT + 100))):
        if port_available(cli, port):
            return port
    raise SetupError("Не найден свободный порт 3000–3099. Закройте ненужные серверы и повторите попытку.")


def start(cli, report, install):
    if install:
        validate_root(ROOT)
        remember_root()
    ROOT.mkdir(parents=True, exist_ok=True)
    (ROOT / "projects").mkdir(exist_ok=True)
    fonts = ROOT / ".fonts"
    fonts.mkdir(exist_ok=True)
    config = ROOT / "docker-compose.yml"
    previous_port = current_port(config)
    port = select_port(cli, previous_port)
    if port != previous_port:
        report(f"Порт {previous_port} занят. Редактор будет доступен на порту {port}.")
    if install:
        if WIN:
            for font in Path(os.environ["WINDIR"], "Fonts").glob("times*.ttf"):
                if not (fonts / font.name).exists():
                    shutil.copyfile(font, fonts / font.name)
        report("Сборка LaTeXStudio и TeX Live. Первая загрузка может занять десятки минут.")
        with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(PAYLOAD) as archive:
            archive.extractall(temp)
            args = []
            if LINUX:
                args = ["--build-arg", f"EDITOR_UID={os.getuid()}"]
            run(cli, "build", *args, "-t", IMAGE, ".", cwd=temp, timeout=10800,
                failure="Не удалось собрать редактор и TeX Live.")
            template = (Path(temp) / config.name).read_text(encoding="utf-8")
            if "local-latex-editor:latest" not in template:
                raise RuntimeError("Неподдерживаемая конфигурация Docker Compose.")
            template = template.replace("local-latex-editor:latest", IMAGE)
    else:
        template = config.read_text(encoding="utf-8")
    if not PORT_MAPPING.search(template):
        raise SetupError("В конфигурации редактора отсутствует локальный порт.")
    if install or port != previous_port:
        config.write_text(PORT_MAPPING.sub(f"127.0.0.1:{port}:3000", template), encoding="utf-8")
    report(f"Запуск редактора по адресу {url()} и проверка готовности сервера…")
    run(cli, "compose", "-p", "latexstudio-installer", "-f", config, "up", "-d",
        "--no-build", "--wait", "--wait-timeout", "180", cwd=ROOT, timeout=300,
        failure="Не удалось запустить редактор в Docker.")
    if install and SOURCE != PROGRAM:
        if MAC:
            run("ditto", SOURCE, PROGRAM, timeout=120, failure="Не удалось сохранить приложение.")
        else:
            with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as file:
                staging = Path(file.name)
            try:
                shutil.copy2(SOURCE, staging)
                staging.replace(PROGRAM)
            finally:
                staging.unlink(missing_ok=True)


def shortcut():
    if WIN:
        paths = [str(PROGRAM), *(str(program_path(root)) for root in [DEFAULT_ROOT, *known_roots()])]
        encoded = base64.b64encode(json.dumps(paths).encode("utf-8")).decode("ascii")
        run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", f"""
$ErrorActionPreference = 'Stop'
$file = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'LaTeX Studio.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$paths = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}')) | ConvertFrom-Json
$target = $paths[0]
if ((Test-Path -LiteralPath $file) -and $link.TargetPath -notin $paths) {{ throw "Shortcut already exists: $file" }}
$link.TargetPath = $target
$link.Save()
""")
    elif MAC:
        link = HOME / "Desktop/LaTeX Studio.app"
        if link.resolve() != PROGRAM:
            if link.is_symlink() and link.resolve() in [program_path(root) for root in [DEFAULT_ROOT, *known_roots()]]:
                link.unlink()
            link.symlink_to(PROGRAM, target_is_directory=True)
    else:
        folder = run("xdg-user-dir", "DESKTOP") if shutil.which("xdg-user-dir") else ""
        desktop = Path(folder) if folder else HOME / "Desktop"
        desktop.mkdir(exist_ok=True)
        link = desktop / "LaTeX Studio.desktop"
        command = str(PROGRAM).replace("%", "%%")
        for char in ('\\', '"', '$', '`'):
            command = command.replace(char, '\\' + char)
        command = command.replace('\\', '\\\\')
        if link.is_symlink() or link.exists() and not link.read_text().startswith("[Desktop Entry]\n# LaTeXStudio\n"):
            raise FileExistsError(link)
        link.write_text(f'[Desktop Entry]\n# LaTeXStudio\nType=Application\nName=LaTeX Studio\nExec="{command}"\nTerminal=false\n', encoding="utf-8")
        link.chmod(0o755)
