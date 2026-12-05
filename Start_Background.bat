@echo off
title CoCo-Video-Downloader Background Server
color 0B
cls

echo ========================================================
echo   Starting CoCo-Video-Downloader Server in Background
echo ========================================================
echo.

cd /d "%~dp0"

set "VENV_PYTHON=%~dp0.venv\Scripts\python.exe"
set "VENV_PYTHONW=%~dp0.venv\Scripts\pythonw.exe"

if not exist "%VENV_PYTHON%" (
    echo [Setup] Virtual environment not found. Creating .venv ...
    python -m venv .venv
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment. Ensure Python is installed.
        pause
        exit /b 1
    )
    echo [Setup] Virtual environment created.
    echo.
)

echo [Auto-Update 1] Checking project updates via Git...
set "GIT_BEHIND=0"
git fetch --quiet 2>nul
if errorlevel 1 (
    echo [Skip] Unable to reach remote repository. Skipping project update.
    goto :git_update_done
)
for /f %%i in ('git rev-list --count HEAD..@{u} 2^>nul') do set "GIT_BEHIND=%%i"
if "%GIT_BEHIND%"=="0" (
    echo [OK] Project is already up to date. No update needed.
    goto :git_update_done
)
echo [Update] %GIT_BEHIND% new commit^(s^) found. Pulling updates...
git pull 2>nul
echo [OK] Project code updated.
:git_update_done
echo.

echo [Auto-Update 2] Checking yt-dlp updates (yt-dlp -U)...
if exist "%~dp0backend\yt-dlp.exe" (
    "%~dp0backend\yt-dlp.exe" -U 2>nul
)
"%VENV_PYTHON%" -m pip install -U yt-dlp --no-warn-script-location 2>nul
echo [OK] yt-dlp update check finished.
echo.

cd /d "%~dp0backend"

echo [Step 1] Checking Flask...
"%VENV_PYTHON%" -c "import flask" 2>nul
if %errorlevel% neq 0 (
    echo [Install] Flask missing. Installing dependencies...
    "%VENV_PYTHON%" -m pip install -r requirements.txt
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to install dependencies from requirements.txt
        pause
        exit /b 1
    )
)
echo [OK] Flask ready.
echo.

echo [Step 2] Finding pythonw.exe...
if exist "%VENV_PYTHONW%" (
    set "PY_EXE=%VENV_PYTHONW%"
    echo [OK] Found pythonw.exe in virtual environment.
) else (
    set "PY_EXE=%VENV_PYTHON%"
    echo [Note] Using python.exe with hidden window.
)

echo.
echo [Step 3] Starting server...

taskkill /F /IM python.exe /FI "WINDOWTITLE eq CoCo-Video-Downloader Server" >nul 2>&1
taskkill /F /IM pythonw.exe >nul 2>&1
timeout /t 1 /nobreak >nul

if "%PY_EXE%"=="%VENV_PYTHON%" (
    start /min "" "%PY_EXE%" yt-dlp-bridge.py
) else (
    start "" "%PY_EXE%" yt-dlp-bridge.py
)

echo [OK] Server process launched.
echo.

echo [Step 4] Verifying server is up...
timeout /t 2 /nobreak >nul
"%VENV_PYTHON%" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:18080/health').read()" 2>nul
if %errorlevel% equ 0 (
    echo [OK] Server is RUNNING on http://127.0.0.1:18080
    echo.
    echo ================================================
    echo   SUCCESS! You can now use the extension.
    echo ================================================
) else (
    echo [WARN] Server still starting. Wait 3 seconds and try again.
    echo        Or run Start_Server.bat for visible window.
)

echo.
echo Press any key to exit...
pause >nul
