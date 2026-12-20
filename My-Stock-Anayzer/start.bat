@echo off
cd /d "%~dp0"
echo =========================================
echo  Stock Analyzer - Starting
echo =========================================
echo.

REM â”€â”€ Check virtual environment â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
if not exist "backend\.venv\Scripts\python.exe" (
    echo Virtual environment not found. Running setup first...
    call setup.bat
    if errorlevel 1 exit /b 1
)

set VENV_PYTHON=backend\.venv\Scripts\python.exe
set VENV_PIP=backend\.venv\Scripts\pip.exe
set PORT=8088

REM â”€â”€ Update dependencies (quick, uses cache) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
echo Checking dependencies...
"%VENV_PIP%" install -r backend\requirements.txt --prefer-binary --quiet

REM â”€â”€ Kill any process already on port 8088 â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
echo Checking port %PORT%...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT% "') do (
    echo Killing process %%a on port %PORT%...
    taskkill /PID %%a /T /F >nul 2>&1
)

REM â”€â”€ Clear stale Python bytecode cache â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
if exist "backend\__pycache__" rd /s /q "backend\__pycache__"

REM â”€â”€ Start backend server â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
echo Starting backend on port %PORT%...
cd backend
start "Stock Analyzer - Backend" /min ..\backend\.venv\Scripts\python.exe -B -m uvicorn main:app --host 0.0.0.0 --port %PORT% --reload
cd ..

REM â”€â”€ Wait for server to be ready â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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

REM â”€â”€ Open browser â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
start http://localhost:%PORT%

echo Press any key to STOP the server...
pause >nul

REM â”€â”€ Stop server â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
echo Stopping server...
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT% "') do (
    taskkill /PID %%a /T /F >nul 2>&1
)
echo Server stopped.
