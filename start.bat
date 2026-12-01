@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem Doi cong o day: 80 neu chay thang ten mien, 3000 neu dung Cloudflare Tunnel / web khac da chiem cong 80
set PORT=80
title PRO SCRIM YUMEO - cong %PORT%
:loop
node server.js
echo.
echo May chu dung, tu khoi dong lai sau 3 giay... (dong cua so nay de tat han)
timeout /t 3 >nul
goto loop
