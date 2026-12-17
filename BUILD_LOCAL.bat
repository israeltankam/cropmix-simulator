@echo off
setlocal
cd /d "%~dp0"
echo Local validation and build (optional; GitHub also performs these checks).
where node >nul 2>nul || (echo Install Node.js 22 or later from https://nodejs.org/ & pause & exit /b 1)
where python >nul 2>nul || (echo Install Python 3.12 or later from https://python.org/ & pause & exit /b 1)
node tests\test-bridge.cjs || goto fail
node tests\test-python.cjs || goto fail
python engine\prepare_release.py || goto fail
python scripts\verify_release.py || goto fail
echo.
echo Build verified. Run PUBLISH_CROPMIX.bat to publish.
pause
exit /b 0
:fail
echo.
echo Validation failed. Review the error above.
pause
exit /b 1
