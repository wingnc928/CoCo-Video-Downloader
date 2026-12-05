@echo off
title CoCo-Video-Downloader Server
color 0B
cls

echo ================================================
echo      CoCo-Video-Downloader Server
echo ================================================
echo.

cd /d "%~dp0"

set "VENV_PYTHON=%~dp0.venv\Scripts\python.exe"

if not exist "%VENV_PYTHON%" (
    echo [Setup] Virtual environment not found. Creating .venv ...
    python -m venv .venv
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment. Ensure Python is installed and added to PATH.
        pause
        exit /b 1
    )
    echo [Setup] Virtual environment created successfully.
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

echo [Check] Ensuring Flask is installed...
"%VENV_PYTHON%" -c "import flask" 2>nul
if %errorlevel% neq 0 (
    echo [Install] Flask not found. Installing dependencies from requirements.txt...
    "%VENV_PYTHON%" -m pip install -r requirements.txt
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to install dependencies from requirements.txt
        pause
        exit /b 1
    )
)
echo [OK] Flask ready.
echo.

echo [Launch] Starting server on http://127.0.0.1:18080
echo [Info] Keep this window open while using the extension.
echo.

"%VENV_PYTHON%" yt-dlp-bridge.py

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Server crashed with code %errorlevel%.
    pause
)
