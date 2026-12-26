@echo off
title Build Reality Forge Installer
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or not in PATH.
  echo Download Node.js LTS from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

if not exist "node_modules\react" goto do_install
if not exist "node_modules\@vitejs\plugin-react" goto do_install
if not exist "node_modules\@tailwindcss\vite" goto do_install
if not exist "node_modules\express" goto do_install
goto deps_ready

:do_install
echo Installing build dependencies...
call npm install
if errorlevel 1 (
  pause
  exit /b 1
)

:deps_ready

node "blockbench clone\build-standalone.mjs" --win
if errorlevel 1 (
  echo.
  echo Installer build failed.
  pause
  exit /b 1
)

echo.
echo Installer ready inside the "release" folder!
explorer "%cd%\release"
pause
