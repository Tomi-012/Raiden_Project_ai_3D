@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe py -3.13 -m venv .venv
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe -m pip install -r requirements-web.lock.txt
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe -B server\check_installation.py
pause
