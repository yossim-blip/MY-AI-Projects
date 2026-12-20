@echo off
cd /d "%~dp0"
echo =========================================
echo  Stock Analyzer - Backup
echo =========================================
echo.

set SOURCE=C:\Users\ymedina\AI Projects\My-Stock-Anayzer
set BACKUP_DIR=C:\Users\ymedina\AI Projects\___BACKUP
set TEMP_DIR=%BACKUP_DIR%\temp_stockanalyzer

REM ── Timestamp (PowerShell — works on all Windows 10/11 versions) ─────────────
for /f "tokens=*" %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmm"') do set TIMESTAMP=%%I
set ZIPFILE=%BACKUP_DIR%\My-Stock-Anayzer-%TIMESTAMP%.zip

echo Source:  %SOURCE%
echo Dest:    %ZIPFILE%
echo.

REM ── Create backup directory ───────────────────────────────────────────────────
if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"
if exist "%TEMP_DIR%" rd /s /q "%TEMP_DIR%"
mkdir "%TEMP_DIR%"

REM ── Copy files (excluding generated/large folders) ────────────────────────────
echo Copying files...
robocopy "%SOURCE%" "%TEMP_DIR%" /E /NFL /NDL /NJH /NJS ^
    /XD ".venv" "__pycache__" ".git" ^
    /XF "*.pyc" "*.pyo"

REM ── Compress to ZIP ───────────────────────────────────────────────────────────
echo Compressing...
powershell -Command "Compress-Archive -Path '%TEMP_DIR%\*' -DestinationPath '%ZIPFILE%' -Force"

REM ── Cleanup temp ─────────────────────────────────────────────────────────────
rd /s /q "%TEMP_DIR%"

REM ── Show result ───────────────────────────────────────────────────────────────
if exist "%ZIPFILE%" (
    for /f "tokens=*" %%M in ('powershell -NoProfile -Command "[math]::Round((Get-Item ''%ZIPFILE%'').Length/1MB,2)"') do set SIZEMB=%%M
    echo.
    echo [OK] Backup created: %ZIPFILE%
    echo      Size: %SIZEMB% MB
) else (
    echo [ERROR] Backup failed.
)

echo.
pause
