#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-web.lock.txt
.venv/bin/python -B server/check_installation.py
