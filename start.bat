@echo off
cd /d "%~dp0"
echo =========================================
echo  Stock Analyzer - Starting
echo =========================================
echo.

REM ── Check virtual environment ─────────────────────────────────────────────────
if not exist "backend\.venv\Scripts\python.exe" (
    echo Virtual environment not found. Running setup first...
    call setup.bat
    if errorlevel 1 exit /b 1
)

set VENV_PYTHON=backend\.venv\Scripts\python.exe
set VENV_PIP=backend\.venv\Scripts\pip.exe
set PORT=8088

REM ── Update dependencies (quick, uses cache) ───────────────────────────────────
echo Checking dependencies...
"%VENV_PIP%" install -r backend\requirements.txt --prefer-binary --quiet

REM ── Kill any process already on port 8088 ────────────────────────────────────
echo Checking port %PORT%...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT% "') do (
    echo Killing process %%a on port %PORT%...
    taskkill /PID %%a /F >nul 2>&1
)

REM ── Clear stale Python bytecode cache ───────────────────────────────────────
if exist "backend\__pycache__" rd /s /q "backend\__pycache__"

REM ── Start backend server ──────────────────────────────────────────────────────
echo Starting backend on port %PORT%...
cd backend
start "Stock Analyzer - Backend" /min ..\backend\.venv\Scripts\python.exe -B -m uvicorn main:app --host 0.0.0.0 --port %PORT% --reload
cd ..

REM ── Wait for server to be ready ───────────────────────────────────────────────
echo Waiting for server...
:wait_loop
timeout /t 1 /nobreak >nul
curl -s http://localhost:%PORT%/api/stocks >nul 2>&1
if errorlevel 1 goto :wait_loop

echo.
echo =========================================
echo  Server running at:
echo  http://localhost:%PORT%
echo  Local network: http://%COMPUTERNAME%:%PORT%
echo =========================================
echo.

REM ── Open browser ─────────────────────────────────────────────────────────────
start http://localhost:%PORT%

echo Press any key to STOP the server...
pause >nul

REM ── Stop server ──────────────────────────────────────────────────────────────
echo Stopping server...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT% "') do (
    taskkill /PID %%a /F >nul 2>&1
)
echo Server stopped.
