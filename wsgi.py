"""
wsgi.py — WSGI entry point for Luminary Reader
===============================================
This module exposes the Flask application as a standard PEP-3333 WSGI
callable.  Any WSGI server (Gunicorn, Waitress, uWSGI, mod_wsgi, etc.)
can import `application` from this file.

Usage examples
--------------
Gunicorn (Linux/macOS):
    gunicorn -w 4 -b 0.0.0.0:5000 wsgi:application

Waitress (Windows / cross-platform):
    waitress-serve --host=0.0.0.0 --port=5000 wsgi:application

uWSGI:
    uwsgi --http :5000 --wsgi-file wsgi.py --callable application --processes 4

mod_wsgi (Apache):
    WSGIScriptAlias / /path/to/reader_app_wsgi/wsgi.py
    WSGIDaemonProcess luminary python-path=/path/to/reader_app_wsgi
"""

import os
import sys

# Ensure the app directory is on sys.path regardless of where the
# WSGI server's working directory is set.
APP_DIR = os.path.dirname(os.path.abspath(__file__))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

# Change working directory so relative paths inside app.py resolve correctly
os.chdir(APP_DIR)

from app import app

# Standard WSGI callable — used by Gunicorn, Waitress, uWSGI, mod_wsgi
application = app

# Also expose as 'app' for frameworks that look for that name
__all__ = ["application", "app"]
