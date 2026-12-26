@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "team.local.json" (
  echo Configure team.local.json using team.example.json first.
  echo See docs\operations\team-server.md
  pause
  exit /b 1
)
call DeepFlow.cmd --team-config "team.local.json"
