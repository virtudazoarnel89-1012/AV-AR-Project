@echo off
rem Starts the AR-AV local AI. Keep this window open; close it to stop the AI.
title AR-AV local AI  (close this window to stop)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-ai.ps1"
if errorlevel 1 pause
