@echo off
title DocuMind - stopping
echo.
echo   Stopping DocuMind...
for %%P in (8000 5173) do (
    for /f "tokens=5" %%I in ('netstat -ano ^| findstr ":%%P " ^| findstr "LISTENING"') do (
        taskkill /PID %%I /T /F >nul 2>&1
    )
)
rem Close the two server windows the start button opened.
taskkill /FI "WINDOWTITLE eq DocuMind backend*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq DocuMind website*" /T /F >nul 2>&1
echo   [ok] DocuMind is stopped. Your documents are kept.
ping -n 4 127.0.0.1 >nul
