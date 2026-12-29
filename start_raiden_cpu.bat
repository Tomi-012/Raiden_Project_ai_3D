@echo off
set RAIDEN_TTS_DEVICE=cpu
cd /d "%~dp0"
call stop_raiden.bat
call start_raiden.bat
