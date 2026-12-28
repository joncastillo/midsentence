"""Connect this computer's MidSentence companion to a site account."""

import argparse
import errno
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import platform
import shutil
import socket
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import venv
import zipfile

VERSION = "1.1.0"
SITE = "https://midsentence.joncastillo.dev"
USER_AGENT = "midsentence-companion"
SOURCE = f"{SITE}/midsentence-companion.zip"
CLOUDFLARED = "https://github.com/cloudflare/cloudflared/releases/latest/download/"
SOL = "codex:gpt-6.2-sol"


def choose(prompt, options, *, default=None):
    for number, label in enumerate(options, 1):
        print(f"  {number}. {label}" + (" (default)" if number == default else ""))
    while True:
        answer = input(prompt).strip()
        if not answer and default is not None:
            return default - 1
        if answer in {str(i) for i in range(1, len(options) + 1)}:
            return int(answer) - 1
        print("Enter one of the listed numbers.")


def validate_key(key):
    request = urllib.request.Request(
        f"{SITE}/api/companion/key/connect", method="HEAD",
        headers={"Authorization": f"Bearer {key}", "User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.headers.get("X-MidSentence-Companion") == "active"
    except urllib.error.HTTPError as error:
        if error.code == 401:
            raise ValueError("The companion key was refused. Generate a key in MidSentence and try again.") from None
        if error.code == 403:
            raise OSError("The site blocked the helper connection before it could check the key.") from None
        raise


def find_writer(name):
    executable = shutil.which(name)
    if not executable and name == "codex" and os.name == "nt":
        home = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
        desktop = home / "Programs/OpenAI/Codex/bin/codex.exe"
        store = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "WindowsApps"
        versions = sorted(store.glob("OpenAI.Codex_*/app/resources/codex.exe"))
        executable = str(desktop) if desktop.is_file() else str(versions[-1]) if versions else None
    if not executable:
        return False
    command = [executable, "auth", "status"] if name == "claude" else [executable, "login", "status"]
    try:
        return subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, timeout=30).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def select_writer():
    print("Checking for signed-in Claude Code and Codex…", flush=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        claude, codex = pool.map(find_writer, ("claude", "codex"))
    if claude and codex:
        return ("claude", "codex")[choose("Choose a writer: ", ("Claude Code", "Codex"))]
    if claude or codex:
        writer = "claude" if claude else "codex"
        print("Using Claude Code." if claude else "Using Codex.")
        return writer
    raise ValueError("Sign in with Claude Code (claude auth login) or Codex (codex login), then run the helper again.")


def download(url, destination):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=90) as response, destination.open("wb") as output:
        shutil.copyfileobj(response, output)


def install_app(root):
    app = root / "keyed-app"
    if (app / "backend/midsentence/companion.py").is_file():
        return app
    print("Downloading MidSentence…", flush=True)
    with tempfile.TemporaryDirectory(dir=root) as scratch:
        scratch = Path(scratch)
        archive = scratch / "source.zip"
        download(SOURCE, archive)
        with zipfile.ZipFile(archive) as package:
            package.extractall(scratch / "app")
        (scratch / "app").rename(app)
    return app


def find_uv(root):
    installed = shutil.which("uv")
    if installed:
        return installed
    folder = root / "tools"
    binaries = folder / ("Scripts" if os.name == "nt" else "bin")
    executable = binaries / ("uv.exe" if os.name == "nt" else "uv")
    if not executable.is_file():
        print("Installing the Python package runner…", flush=True)
        venv.create(folder, with_pip=True)
        interpreter = binaries / ("python.exe" if os.name == "nt" else "python")
        subprocess.run([str(interpreter), "-m", "pip", "install", "uv"], check=True)
    return str(executable)


def cloudflared_path(root):
    if shutil.which("cloudflared"):
        return os.environ["PATH"]
    system = platform.system().lower()
    arch = {"x86_64": "amd64", "amd64": "amd64", "arm64": "arm64", "aarch64": "arm64"}.get(platform.machine().lower())
    if not arch or system not in {"windows", "linux", "darwin"}:
        raise ValueError("Install cloudflared and add it to PATH, then run the helper again.")
    binaries = root / "bin"
    binaries.mkdir(exist_ok=True)
    suffix = ".exe" if system == "windows" else ""
    executable = binaries / f"cloudflared{suffix}"
    if not executable.is_file():
        print("Downloading cloudflared…", flush=True)
        with tempfile.TemporaryDirectory(dir=root) as scratch:
            tmp = Path(scratch) / executable.name
            if system == "darwin":
                import tarfile

                archive = Path(scratch) / "cloudflared.tgz"
                download(CLOUDFLARED + f"cloudflared-darwin-{arch}.tgz", archive)
                with tarfile.open(archive) as package, tmp.open("wb") as out:
                    with package.extractfile("cloudflared") as source:
                        shutil.copyfileobj(source, out)
            else:
                download(CLOUDFLARED + f"cloudflared-{system}-{arch}{suffix}", tmp)
            tmp.chmod(0o755)
            tmp.replace(executable)
    return os.pathsep.join([str(binaries), os.environ["PATH"]])


def choose_ports(requested_port, requested_tunnel_port):
    # Hold the first socket while choosing the second so the ports are always distinct.
    with socket.socket() as app_socket, socket.socket() as tunnel_socket:
        for sock, requested in ((app_socket, requested_port), (tunnel_socket, requested_tunnel_port)):
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            try:
                sock.bind(("127.0.0.1", requested))
            except OSError as error:
                if error.errno not in (errno.EADDRINUSE, errno.EACCES, 10048, 10013):
                    raise
                sock.bind(("127.0.0.1", 0))
        return app_socket.getsockname()[1], tunnel_socket.getsockname()[1]


def main():
    parser = argparse.ArgumentParser(description="Connect a MidSentence companion to your account.")
    parser.add_argument("--version", action="version", version=f"MidSentence companion v{VERSION}")
    parser.add_argument("--mode", choices=("companion", "passthrough"))
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--tunnel-port", type=int, default=8001)
    args = parser.parse_args()
    if not all(0 <= port <= 65535 for port in (args.port, args.tunnel_port)):
        parser.error("Ports must be between 0 and 65535.")
    # Keep TLS session keys out of optional debug logs, including in child processes.
    os.environ.pop("SSLKEYLOGFILE", None)
    print(f"MidSentence companion v{VERSION}\nGenerate a key at {SITE} under Add a companion.")
    while True:
        key = input("Paste your companion key: ").strip()
        try:
            if validate_key(key):
                print("This key already has a connected companion. Use it in MidSentence, or stop its console before changing its writer or mode.")
                return 0
            break
        except ValueError as error:
            print(error)
    writer = select_writer()
    modes = ("companion", "passthrough")
    mode = args.mode or modes[choose("Choose a mode: ", ("Companion", "PassThrough"), default=1)]

    script = Path(__file__).resolve()
    checkout = script.parents[2] if len(script.parents) > 2 and script.parent.name == "public" else None
    if checkout and (checkout / "backend/midsentence/companion.py").is_file():
        root, app = checkout, checkout
    else:
        drive = Path("D:/") if os.name == "nt" else None
        root = (drive if drive and drive.is_dir() else Path.home()) / "MidSentence"
        root.mkdir(exist_ok=True)
        app = install_app(root)
    uv = find_uv(root)
    path = cloudflared_path(root)
    env = {**os.environ, "PATH": path, "MS_COMPANION_KEY": key}
    model = "sonnet" if writer == "claude" else SOL
    port, tunnel_port = choose_ports(args.port, args.tunnel_port)
    if (port, tunnel_port) != (args.port, args.tunnel_port):
        print(f"Using available local ports {port} (app) and {tunnel_port} (tunnel).", flush=True)
    if port != 8766:
        print("Job Search can use a MidSentence browser profile. The extension for your own Chrome profile needs port 8766.", flush=True)
    command = [uv, "run", "--project", "backend", "--no-dev", "python", "-m", "midsentence.companion",
               "--writer", writer, "--model", model, "--port", str(port), "--tunnel-port", str(tunnel_port)]
    if mode == "passthrough":
        command.append("--passthrough")
    print(f"Starting {'Companion' if mode == 'companion' else 'PassThrough'} with {model} at medium effort.", flush=True)
    return subprocess.call(command, cwd=app, env=env)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyboardInterrupt, EOFError):
        sys.exit(0)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"MidSentence helper: {error}")
