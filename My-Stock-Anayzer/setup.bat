@echo off
cd /d "%~dp0"
echo =========================================
echo  Stock Analyzer - Setup
echo =========================================
echo.

REM ── Find Python ──────────────────────────────────────────────────────────────
set PYTHON=

if exist "%APPDATA%\uv\python\cpython-3.14-windows-x86_64-none\python.exe" (
    set PYTHON=%APPDATA%\uv\python\cpython-3.14-windows-x86_64-none\python.exe
    goto :found_python
)
if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" (
    set PYTHON=%LOCALAPPDATA%\Programs\Python\Python313\python.exe
    goto :found_python
)
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
    set PYTHON=%LOCALAPPDATA%\Programs\Python\Python312\python.exe
    goto :found_python
)
if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" (
    set PYTHON=%LOCALAPPDATA%\Programs\Python\Python311\python.exe
    goto :found_python
)
if exist "%LOCALAPPDATA%\Programs\Python\Python310\python.exe" (
    set PYTHON=%LOCALAPPDATA%\Programs\Python\Python310\python.exe
    goto :found_python
)

REM Try py launcher as fallback
where py >nul 2>&1
if not errorlevel 1 (
    set PYTHON=py
    goto :found_python
)

where python >nul 2>&1
if not errorlevel 1 (
    set PYTHON=python
    goto :found_python
)

echo [ERROR] Python not found. Please install Python 3.10+
pause
exit /b 1

:found_python
echo [OK] Found Python: %PYTHON%

REM ── Create virtual environment ────────────────────────────────────────────────
if exist "backend\.venv\Scripts\python.exe" (
    echo [OK] Virtual environment already exists.
) else (
    echo Creating virtual environment...
    "%PYTHON%" -m venv backend\.venv
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment.
        pause
        exit /b 1
    )
    echo [OK] Virtual environment created.
)

REM ── Upgrade pip first (old pip often fails to find pre-built wheels) ──────────
echo Upgrading pip...
backend\.venv\Scripts\python.exe -m pip install --upgrade pip --quiet

REM ── Install dependencies ──────────────────────────────────────────────────────
echo Installing / updating dependencies...
backend\.venv\Scripts\pip install -r backend\requirements.txt --prefer-binary --quiet
if errorlevel 1 (
    echo.
    echo [ERROR] Failed to install dependencies.
    echo Tip: Make sure you have an internet connection and try again.
    echo If the error mentions a specific package, check requirements.txt.
    pause
    exit /b 1
)
echo [OK] Dependencies installed.

echo.
echo =========================================
echo  Setup complete! Run start.bat to launch.
echo =========================================
echo.
pause
