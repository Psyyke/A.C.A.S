@echo off
setlocal EnableExtensions
cd /d "%~dp0"
if exist "%~dp0.node\node.exe" set "PATH=%~dp0.node;%PATH%"

:: A missing install would otherwise fail on "electron" and restart forever
if not exist "node_modules\.bin\electron.cmd" (
    echo Electron isn't installed yet, so installing dependencies first...
    call npm ci --no-audit --no-fund
    if errorlevel 1 goto fail
    if not exist "node_modules\.bin\electron.cmd" goto fail
)

:loop
call npm start
echo Dev server stopped. Restarting...
timeout /t 1 >nul
goto loop

:fail
echo.
echo Couldn't install the dependencies. The messages above say what went wrong.
pause
exit /b 1