@echo off
setlocal
cd /d "%~dp0"
echo.
echo Cropmix Simulator ^| GitHub Pages publisher
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\publish.ps1"
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" echo Publication stopped. Read the message above before retrying.
pause
exit /b %RC%
