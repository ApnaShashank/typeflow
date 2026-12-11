@echo off
setlocal
cd /d "%~dp0"
title TypeFlow - Build Windows EXE

echo ==========================================
echo   Building Standalone Windows .exe
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed on this computer.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo Building production bundle and Windows installer/portable EXE...
call npm run electron:build
if errorlevel 1 (
  echo.
  echo [ERROR] Build failed.
  pause
  exit /b 1
)

echo.
echo [SUCCESS] Check the "release" folder for the Windows .exe files!
pause
