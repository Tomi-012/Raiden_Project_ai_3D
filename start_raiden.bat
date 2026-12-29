@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist .venv\Scripts\python.exe (
  .venv\Scripts\python.exe -B server\launcher.py start
) else (
  py -B server\launcher.py start
)
if errorlevel 1 pause
