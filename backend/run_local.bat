@echo off
REM Start the backend on your laptop so a phone on the SAME Wi-Fi can use it (no ngrok needed).
cd /d %~dp0
if not exist .venv python -m venv .venv
call .venv\Scripts\activate
pip install -q -r requirements.txt
echo.
echo   Find your laptop IP below (IPv4 Address of your Wi-Fi), then in the Ovalo app
echo   login screen -^> Server -^> Change enter:  http://THAT-IP:8000
echo.
ipconfig | findstr /i "IPv4"
echo.
uvicorn app.main:app --host 0.0.0.0 --port 8000
