@echo off
setlocal
cd /d "%~dp0"
title TypeFlow Launcher

echo ==========================================
echo   TypeFlow - Starting Application...
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed on this computer.
  echo Please install Node.js LTS from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Installing dependencies ^(first time only^)...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [2/3] Building TypeFlow UI...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build failed.
    pause
    exit /b 1
  )
) else if not exist "dist-electron\main.js" (
  echo [2/3] Building TypeFlow Electron backend...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build failed.
    pause
    exit /b 1
  )
)

echo [3/3] Launching TypeFlow...
set NODE_ENV=production
call npx electron .

if errorlevel 1 (
  echo.
  echo [ERROR] TypeFlow exited with an error.
  pause
)
