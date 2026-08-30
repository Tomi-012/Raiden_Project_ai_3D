@echo off
chcp 65001 >nul
title Raiden AI Waifu - Launcher

echo [1/3] Starting GPT-SoVITS (voice engine)...
set PYTHONUTF8=1
set PATH=C:\Users\ibust\Downloads\GPT-SoVITS\venv\Scripts;%PATH%
start "GPT-SoVITS" /min cmd /c "cd /d C:\Users\ibust\Downloads\GPT-SoVITS && venv\Scripts\python.exe api_v2.py -a 127.0.0.1 -p 9880"

echo [2/3] Waiting voice engine to load models (40s)...
timeout /t 40 /nobreak >nul

echo [3/3] Starting Raiden web server...
cd /d C:\Users\ibust\Downloads\riko_project-main
start "Raiden Web" /min cmd /c "py server\web_api.py"
timeout /t 6 /nobreak >nul

start http://127.0.0.1:8000
echo.
echo Raiden siap! Browser akan terbuka otomatis.
echo Tekan tombol apa saja untuk menutup launcher ini (server tetap jalan).
pause >nul
