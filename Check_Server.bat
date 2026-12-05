@echo off
title YT-DLP Server Check
color 0B
cls

echo ================================================
echo   YT-DLP Server Check
echo ================================================
echo.

echo [1] Testing server on http://127.0.0.1:18080 ...
python -c "import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:18080/health'); print(r.read().decode())" 2>nul
if %errorlevel% equ 0 (
    echo.
    echo [OK] Server is RUNNING and responding!
    echo.
    echo ================================================
    echo   The extension should work now.
    echo ================================================
    goto :end
)

echo [FAIL] Server is NOT responding.
echo.

echo [2] Checking Python...
set "VENV_PYTHON=%~dp0.venv\Scripts\python.exe"
if exist "%VENV_PYTHON%" (
    set "PY_CMD=%VENV_PYTHON%"
    echo [OK] Found virtual environment: .venv
) else (
    set "PY_CMD=python"
)

"%PY_CMD%" --version >nul 2>&1
if %errorlevel% equ 0 (
    for /f "tokens=*" %%a in ('"%PY_CMD%" --version') do echo [OK] %%a
) else (
    echo [FAIL] Python not found in PATH or .venv.
    echo        Reinstall Python and check "Add to PATH".
    goto :end
)

echo.
echo [3] Checking Flask...
"%PY_CMD%" -c "import flask" 2>nul
if %errorlevel% equ 0 (
    echo [OK] Flask is installed.
) else (
    echo [FAIL] Flask is NOT installed.
    echo        Run Start_Server.bat to initialize environment and dependencies.
    echo.
    goto :end
)

echo.
echo [4] Checking yt-dlp...
if exist "%~dp0backend\yt-dlp.exe" (
    echo [OK] Found local backend\yt-dlp.exe
) else (
    "%PY_CMD%" -c "import yt_dlp" 2>nul
    if %errorlevel% equ 0 (
        echo [OK] Found yt-dlp python package.
    ) else (
        echo [WARN] yt-dlp not found. Run Start_Server.bat or Init_Setup.bat.
    )
)

echo.
echo ================================================
echo   Server is NOT running. To fix:
echo.
echo   1. Run:  Start_Server.bat  (visible window, easiest)
echo   2. Or:   Start_Background.bat  (no window)
echo ================================================

:end
echo.
pause
