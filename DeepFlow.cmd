@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "DFPY=python"
if exist "src\dailyImporter\.venv\Scripts\python.exe" set "DFPY=src\dailyImporter\.venv\Scripts\python.exe"
if exist ".venv\Scripts\python.exe" set "DFPY=.venv\Scripts\python.exe"
"%DFPY%" -m backend.run --workspace %*
if errorlevel 1 pause
