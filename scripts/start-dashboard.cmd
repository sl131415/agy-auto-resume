@echo off
setlocal
set "ROOT=%~dp0.."
set "NODE_BIN="
where node >nul 2>nul
if %ERRORLEVEL%==0 (
  set "NODE_BIN=node"
) else if exist "C:\Program Files\nodejs\node.exe" (
  set "NODE_BIN=C:\Program Files\nodejs\node.exe"
) else (
  echo Node.js 18+ is required but was not found on PATH.
  pause
  exit /b 1
)
"%NODE_BIN%" "%ROOT%\bin\agy-resume.mjs" ui --open
