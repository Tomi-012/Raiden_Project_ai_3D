@echo off
echo Stopping Raiden servers...
taskkill /FI "WINDOWTITLE eq GPT-SoVITS*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Raiden Web*" /F >nul 2>&1
wmic process where "CommandLine like '%%api_v2.py%%'" delete >nul 2>&1
wmic process where "CommandLine like '%%web_api.py%%'" delete >nul 2>&1
echo Done.
pause
