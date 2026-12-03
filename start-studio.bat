@echo off
title Radeon ComfyUI Studio
cd /d "c:\AI Project\ComfyUI\webapp"
echo Starting Radeon ComfyUI Studio WebApp on http://127.0.0.1:3000 ...
start "" "http://127.0.0.1:3000"
node server.js
pause
