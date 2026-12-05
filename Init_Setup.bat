@echo off
title CoCo Video Downloader Setup
color 0F
cls

echo ========================================================
echo   CoCo Video Downloader Setup Tool
echo ========================================================
echo.
echo Checking Python installation...
python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed or not added to PATH.
    echo.
    echo Opening Python download page...
    start https://www.python.org/downloads/
    echo.
    echo Install Tip: Please check "Add Python to PATH" during installation!
    echo.
    pause
    exit /b 1
)

cd /d "%~dp0"

set "VENV_PYTHON=%~dp0.venv\Scripts\python.exe"

if not exist "%VENV_PYTHON%" (
    echo [Setup] Creating virtual environment (.venv)...
    python -m venv .venv
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment.
        pause
        exit /b 1
    )
    echo [Setup] Virtual environment created successfully.
    echo.
)

echo Python environment ready. Starting initialization script...
"%VENV_PYTHON%" init_setup.py
if errorlevel 1 (
    echo.
    echo [ERROR] Setup failed.
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   [OK] Setup completed successfully!
echo   Steps to use:
echo   1. Run Start_Server.bat to start Flask server.
echo   2. Load the 'extension' folder in browser extensions.
echo ========================================================
echo.
pause
