"""Run from the repository root. Only versioned editor inputs are bundled."""
import subprocess
import sys
import zipfile
from pathlib import Path

dist = Path("dist").resolve()
dist.mkdir(exist_ok=True)
payload = dist / "editor.zip"
paths = subprocess.check_output([
    "git", "ls-files", "-z", "--", "client", "server", "scripts/TimesNewRoman.fontspec",
    "Dockerfile", ".dockerignore", "docker-compose.yml"
]).decode().split("\0")
with zipfile.ZipFile(payload, "w", zipfile.ZIP_DEFLATED) as archive:
    for name in paths:
        if name and "/test/" not in name:
            archive.write(name)

args = ["--onedir" if sys.platform == "darwin" else "--onefile"]
if sys.platform == "win32":
    args += ["--icon", Path("client/public/favicon.ico").resolve()]
subprocess.run([
    sys.executable, "-m", "PyInstaller", "--noconfirm", "--windowed", *args,
    "--name", "LaTeXStudio", "--specpath", dist, "--workpath", dist / "build",
    "--add-data", f"{payload}:.", Path("installer/studio.py").resolve()
], check=True)
