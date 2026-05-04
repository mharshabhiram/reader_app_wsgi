#!/usr/bin/env python3
"""
run_wsgi.py — Luminary Reader WSGI Launcher
============================================
Automatically selects the best WSGI server for the current platform:

  • Linux / macOS  →  Gunicorn  (multi-worker, production-grade)
  • Windows        →  Waitress  (pure-Python, no Unix dependencies)

Falls back to the other server if the preferred one is not available.
Installs missing packages automatically before starting.

Usage:
    python run_wsgi.py                         # defaults: host=0.0.0.0 port=5000
    python run_wsgi.py --port 8080
    python run_wsgi.py --host 127.0.0.1 --port 8000
    python run_wsgi.py --workers 8             # Gunicorn only
    python run_wsgi.py --server waitress       # force a specific server
    python run_wsgi.py --no-browser            # don't open browser
"""

import sys
import os
import platform
import subprocess
import argparse
import multiprocessing
import threading
import time
import webbrowser

# ── Paths ─────────────────────────────────────────────────────────────────────
APP_DIR = os.path.dirname(os.path.abspath(__file__))
os.chdir(APP_DIR)
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

# ── Dependency map ─────────────────────────────────────────────────────────────
CORE_DEPS = {
    "flask":     "Flask>=3.0.0",
    "pypdfium2": "pypdfium2>=4.0.0",
    "PIL":       "Pillow>=10.0.0",
    "bs4":       "beautifulsoup4>=4.12.0",
    "lxml":      "lxml>=4.9.0",
}

WSGI_DEPS = {
    "gunicorn":  "gunicorn>=21.0.0",
    "waitress":  "waitress>=2.1.0",
}

# ── Helpers ────────────────────────────────────────────────────────────────────

def pip_install(*packages: str) -> None:
    """Install packages via pip, suppressing most output."""
    print(f"  Installing: {', '.join(packages)}")
    subprocess.check_call(
        [sys.executable, "-m", "pip", "install", "--quiet",
         "--break-system-packages", *packages],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.STDOUT,
    )

def ensure_deps() -> None:
    """Install any missing core + WSGI dependencies."""
    missing_core = []
    for mod, pkg in CORE_DEPS.items():
        try:
            __import__(mod)
        except ImportError:
            missing_core.append(pkg)

    if missing_core:
        print(f"\n[deps] Installing core packages…")
        pip_install(*missing_core)

    # Always ensure both WSGI servers are available (they're small)
    missing_wsgi = []
    for mod, pkg in WSGI_DEPS.items():
        try:
            __import__(mod)
        except ImportError:
            missing_wsgi.append(pkg)

    if missing_wsgi:
        print(f"[deps] Installing WSGI servers…")
        pip_install(*missing_wsgi)

    print("[deps] All dependencies satisfied ✓\n")

def default_workers() -> int:
    """Gunicorn rule of thumb: 2 × CPU cores + 1, capped at 8."""
    try:
        cores = multiprocessing.cpu_count()
    except Exception:
        cores = 2
    return min(2 * cores + 1, 8)

def is_windows() -> bool:
    return platform.system().lower() == "windows"

def open_browser_delayed(url: str, delay: float = 1.5) -> None:
    def _open():
        time.sleep(delay)
        webbrowser.open(url)
    threading.Thread(target=_open, daemon=True).start()

# ── Server launchers ──────────────────────────────────────────────────────────

def run_gunicorn(host: str, port: int, workers: int, timeout: int) -> None:
    """Launch via Gunicorn using its Python API."""
    try:
        from gunicorn.app.base import BaseApplication
    except ImportError:
        print("[gunicorn] Not available, falling back to Waitress.")
        run_waitress(host, port)
        return

    from wsgi import application  # noqa: F401

    class StandaloneApp(BaseApplication):
        def __init__(self, wsgi_app, options=None):
            self.options = options or {}
            self.application = wsgi_app
            super().__init__()

        def load_config(self):
            for key, value in self.options.items():
                if key in self.cfg.settings and value is not None:
                    self.cfg.set(key.lower(), value)

        def load(self):
            return self.application

    options = {
        "bind":        f"{host}:{port}",
        "workers":     workers,
        "worker_class":"sync",
        "timeout":     timeout,
        "loglevel":    "info",
        "accesslog":   "-",       # stdout
        "errorlog":    "-",       # stdout
        "preload_app": True,
    }

    print(f"[gunicorn] Starting with {workers} worker(s) on {host}:{port}")
    StandaloneApp(application, options).run()


def run_waitress(host: str, port: int, threads: int = 8) -> None:
    """Launch via Waitress."""
    try:
        from waitress import serve
    except ImportError:
        print("[waitress] Not available. Install it: pip install waitress")
        sys.exit(1)

    from wsgi import application

    print(f"[waitress] Starting with {threads} thread(s) on {host}:{port}")
    serve(
        application,
        host=host,
        port=port,
        threads=threads,
        channel_timeout=120,
        # Large body for file uploads (500 MB)
        max_request_body_size=500 * 1024 * 1024,
    )

# ── CLI ────────────────────────────────────────────────────────────────────────

def parse_args():
    parser = argparse.ArgumentParser(
        description="Luminary Reader — WSGI launcher",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("--host",       default="0.0.0.0",  help="Bind host (default: 0.0.0.0)")
    parser.add_argument("--port",       default=5000, type=int, help="Port (default: 5000)")
    parser.add_argument("--workers",    default=None, type=int, help="Gunicorn worker count (default: 2×CPUs+1)")
    parser.add_argument("--threads",    default=8,    type=int, help="Waitress thread count (default: 8)")
    parser.add_argument("--timeout",    default=120,  type=int, help="Worker timeout seconds (default: 120)")
    parser.add_argument("--server",     default="auto", choices=["auto","gunicorn","waitress"],
                        help="Force a specific WSGI server (default: auto)")
    parser.add_argument("--no-browser", action="store_true", help="Don't open the browser automatically")
    return parser.parse_args()


def main():
    args = parse_args()

    print("=" * 60)
    print("  ✦  Luminary Reader  —  WSGI Edition")
    print("=" * 60)
    print(f"  Platform : {platform.system()} {platform.machine()}")
    print(f"  Python   : {sys.version.split()[0]}")
    print(f"  Address  : http://{args.host}:{args.port}")
    print()

    # Install deps first
    ensure_deps()

    # Decide which server to use
    server = args.server
    if server == "auto":
        server = "waitress" if is_windows() else "gunicorn"
        print(f"[auto] Selected server: {server}")

    url = f"http://{'localhost' if args.host == '0.0.0.0' else args.host}:{args.port}"
    print(f"\n  → Opening {url}")
    print("  → Press Ctrl+C to stop\n")

    if not args.no_browser:
        open_browser_delayed(url, delay=2.0)

    workers = args.workers or default_workers()

    try:
        if server == "gunicorn":
            run_gunicorn(args.host, args.port, workers, args.timeout)
        else:
            run_waitress(args.host, args.port, args.threads)
    except KeyboardInterrupt:
        print("\n\n  Shutting down Luminary Reader. Goodbye!\n")
        sys.exit(0)


if __name__ == "__main__":
    main()
