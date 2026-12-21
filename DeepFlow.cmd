@echo off
setlocal
cd /d "%~dp0src\dailyImporter"
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" run.py --workspace
) else (
  python run.py --workspace
)
if errorlevel 1 pause
