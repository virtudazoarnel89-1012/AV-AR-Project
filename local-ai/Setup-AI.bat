@echo off
rem One-time setup of the AR-AV local AI (downloads about 2.3 GB, checksum-verified).
title AR-AV local AI - setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-ai.ps1"
echo.
pause
