# ✦ Luminary Reader — WSGI Edition

A production-grade version of Luminary Reader running under a proper WSGI server instead of Flask's built-in development server.

---

## Why WSGI?

| | Flask Dev Server | WSGI Edition |
|---|---|---|
| Concurrent requests | Single-threaded | Multi-worker / multi-threaded |
| Stability | Restarts on error | Managed workers, auto-restart |
| Performance | ~50 req/s | ~500–2000 req/s |
| Production-ready | No | Yes |
| Debug mode | On | Off |

---

## Quick Start

### 1. Install dependencies

```bash
pip install -r requirements_wsgi.txt
```

### 2. Run (auto-selects best server for your OS)

```bash
python run_wsgi.py
```

- **Linux / macOS** → Gunicorn (multi-process)
- **Windows** → Waitress (pure-Python)

Opens browser automatically at `http://localhost:5000`.

---

## run_wsgi.py Options

```
python run_wsgi.py --help

  --host HOST         Bind address (default: 0.0.0.0)
  --port PORT         Port number  (default: 5000)
  --workers N         Gunicorn worker processes (default: 2×CPUs+1)
  --threads N         Waitress thread count (default: 8)
  --timeout SECS      Worker timeout in seconds (default: 120)
  --server SERVER     Force: auto | gunicorn | waitress
  --no-browser        Don't open browser on start
```

### Examples

```bash
# Different port
python run_wsgi.py --port 8080

# 8 Gunicorn workers, localhost only
python run_wsgi.py --workers 8 --host 127.0.0.1

# Force Waitress on Linux
python run_wsgi.py --server waitress

# Headless server (no browser)
python run_wsgi.py --no-browser
```

---

## Manual Server Commands

### Gunicorn (Linux/macOS)

```bash
# Basic
gunicorn -w 4 -b 0.0.0.0:5000 wsgi:application

# With logging and timeout
gunicorn \
  --workers 4 \
  --bind 0.0.0.0:5000 \
  --timeout 120 \
  --access-logfile - \
  --error-logfile - \
  wsgi:application

# With gevent workers (async, good for many concurrent readers)
pip install gevent
gunicorn -w 4 -k gevent -b 0.0.0.0:5000 wsgi:application
```

### Waitress (Windows / cross-platform)

```bash
# Basic
waitress-serve --host=0.0.0.0 --port=5000 wsgi:application

# With thread count
waitress-serve --host=0.0.0.0 --port=5000 --threads=8 wsgi:application
```

### uWSGI

```bash
uwsgi \
  --http :5000 \
  --wsgi-file wsgi.py \
  --callable application \
  --processes 4 \
  --threads 2 \
  --master \
  --die-on-term
```

### Apache mod_wsgi

```apache
<VirtualHost *:80>
    ServerName luminary.local

    WSGIDaemonProcess luminary \
        python-path=/path/to/reader_app_wsgi \
        processes=2 threads=4

    WSGIScriptAlias / /path/to/reader_app_wsgi/wsgi.py
    WSGIProcessGroup luminary

    <Directory /path/to/reader_app_wsgi>
        Require all granted
    </Directory>
</VirtualHost>
```

### Nginx + Gunicorn (recommended production setup)

**gunicorn** (run as a service):
```bash
gunicorn -w 4 -b 127.0.0.1:5000 wsgi:application
```

**nginx.conf**:
```nginx
server {
    listen 80;
    server_name your-domain.com;

    client_max_body_size 500M;  # match MAX_CONTENT_LENGTH

    location /static/ {
        alias /path/to/reader_app_wsgi/static/;
        expires 7d;
    }

    location / {
        proxy_pass         http://127.0.0.1:5000;
        proxy_set_header   Host $host;
        proxy_set_header   X-Real-IP $remote_addr;
        proxy_read_timeout 120s;
    }
}
```

---

## Running as a System Service (Linux)

Create `/etc/systemd/system/luminary.service`:

```ini
[Unit]
Description=Luminary Reader
After=network.target

[Service]
User=youruser
WorkingDirectory=/path/to/reader_app_wsgi
ExecStart=/usr/bin/python3 run_wsgi.py --no-browser --port 5000
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable luminary
sudo systemctl start luminary
sudo systemctl status luminary
```

---

## Project Structure

```
reader_app_wsgi/
├── wsgi.py                 ← WSGI entry point (import 'application' from here)
├── run_wsgi.py             ← Smart launcher (auto-selects Gunicorn or Waitress)
├── app.py                  ← Flask application (unchanged from base version)
├── requirements_wsgi.txt   ← All deps including gunicorn + waitress
├── requirements.txt        ← Core deps only (no WSGI servers)
├── library/
│   └── library.json        ← Persistent book library
├── uploads/                ← Books added via browser file upload
├── templates/
│   └── index.html
└── static/
    ├── css/main.css
    └── js/app.js
```

---

## Concurrency Notes

- **PDF rendering** (pypdfium2) is CPU-bound. More Gunicorn workers = more parallel PDF renders.
- **EPUB parsing** is I/O-bound. Waitress threads handle this well.
- The library JSON is protected by a `threading.Lock` — safe under all servers.
- File uploads go to `uploads/` with collision-safe naming — safe under concurrent requests.
