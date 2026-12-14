"""Build the Rekordbox bridge as a self-contained executable for this OS/arch."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent
BUILD = ROOT / ".build"
VENV = BUILD / "venv"
BIN = ROOT / "bin"
python = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
executable = BIN / ("sounditdj-rekordbox-bridge.exe" if os.name == "nt" else "sounditdj-rekordbox-bridge")


def run(*args):
    env = os.environ.copy()
    env["PYINSTALLER_CONFIG_DIR"] = str(BUILD / "pyinstaller-config")
    subprocess.run([str(arg) for arg in args], check=True, env=env)


if not python.exists():
    run(sys.executable, "-m", "venv", VENV)
probe = subprocess.run(
    [str(python), "-c", "import pyrekordbox, PyInstaller, sqlcipher3"],
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)
if probe.returncode:
    run(python, "-m", "pip", "install", "-r", ROOT / "requirements.txt")
source_files = [ROOT / "bridge.py", ROOT / "requirements.txt"]
if executable.exists() and executable.stat().st_mtime >= max(item.stat().st_mtime for item in source_files):
    print(f"Bridge is current: {executable}")
    raise SystemExit(0)
BIN.mkdir(exist_ok=True)
run(
    python,
    "-m", "PyInstaller",
    "--noconfirm", "--clean", "--onefile",
    "--name", "sounditdj-rekordbox-bridge",
    "--distpath", BIN,
    "--workpath", BUILD / "pyinstaller-work",
    "--specpath", BUILD,
    "--collect-all", "pyrekordbox",
    "--collect-all", "sqlcipher3",
    "--hidden-import", "sqlcipher3.dbapi2",
    ROOT / "bridge.py",
)
print(f"Built bridge executable: {executable}")
