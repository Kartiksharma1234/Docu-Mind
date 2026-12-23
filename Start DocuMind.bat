@echo off
setlocal
title DocuMind - starting
cd /d "%~dp0"

rem The C: drive is full on this machine, so temporary files go to E:.
set "TEMP=E:\tmp\documind\tmp"
set "TMP=E:\tmp\documind\tmp"
set "npm_config_cache=E:\tmp\documind\npm-cache"
set "PYTHONIOENCODING=utf-8"
set "HF_HUB_DISABLE_SYMLINKS_WARNING=1"
if not exist "%TEMP%" mkdir "%TEMP%"

echo.
echo   DocuMind is starting...
echo.

rem ---------------------------------------------------------------- backend (port 8000)
netstat -ano | findstr ":8000 " | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo   [ok] Backend is already running.
) else (
    if not exist "backend\.venv\Scripts\python.exe" (
        echo   [!] backend\.venv is missing. Set up the backend first ^(see README^).
        pause
        exit /b 1
    )
    echo   [..] Starting the backend...
    pushd backend
    .venv\Scripts\python -m alembic upgrade head >nul 2>&1
    start "DocuMind backend (keep open)" /min cmd /k ".venv\Scripts\python -m uvicorn app.main:app --port 8000"
    popd
)

rem ---------------------------------------------------------------- website (port 5173)
netstat -ano | findstr ":5173 " | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo   [ok] Website is already running.
) else (
    if not exist "frontend\node_modules" (
        echo   [!] frontend\node_modules is missing. Run "npm install" in the frontend folder first.
        pause
        exit /b 1
    )
    echo   [..] Starting the website...
    pushd frontend
    start "DocuMind website (keep open)" /min cmd /k "npm run dev"
    popd
)

rem ---------------------------------------------------------------- wait until both answer
echo   [..] Waiting for DocuMind to be ready (up to a minute)...
set /a tries=0
:wait
set /a tries+=1
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:8000/ready).StatusCode; (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:5173/).StatusCode; exit 0 } catch { exit 1 }" >nul 2>&1
if %errorlevel%==0 goto ready
if %tries% geq 60 goto slow
ping -n 2 127.0.0.1 >nul
goto wait

:slow
echo   [!] DocuMind is taking longer than usual. Check the two minimised windows for errors.
pause
exit /b 1

:ready
echo   [ok] DocuMind is ready: http://localhost:5173
if not defined DOCUMIND_NO_BROWSER start "" "http://localhost:5173/library"
echo.
echo   Keep the two minimised "DocuMind" windows open while you use the app.
echo   To stop, double-click "Stop DocuMind.bat".
ping -n 6 127.0.0.1 >nul
exit /b 0
