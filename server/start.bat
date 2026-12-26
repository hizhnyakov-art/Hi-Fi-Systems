@echo off
setlocal
cd /d "%~dp0"
title HI-FI STATION server
chcp 65001 >nul

set "NODE="
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if defined NODE goto run
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if defined NODE goto run

echo First start: downloading Node.js (one time, about 35 MB)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-node.ps1"
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if defined NODE goto run
echo.
echo Could not download Node.js. Check the internet connection and start again.
pause
exit /b 1

:run
set "MUSIC=%USERPROFILE%\Music"
if exist "%~dp0music-folder.txt" for /f "usebackq delims=" %%A in ("%~dp0music-folder.txt") do set "MUSIC=%%A"
if "%MUSIC:~-1%"=="\" set "MUSIC=%MUSIC:~0,-1%"

"%NODE%" "%~dp0server.js" --music "%MUSIC%" --open
echo.
echo Server stopped.
pause
