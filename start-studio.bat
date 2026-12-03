@echo off
title Restart ComfyUI Studio
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\restart-studio.ps1"
if errorlevel 1 (
  echo.
  echo Studio restart failed. Check webapp\data\studio-error.log.
  pause
  exit /b 1
)
exit /b 0
