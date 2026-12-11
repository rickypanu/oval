#!/usr/bin/env bash
# Start the backend on your laptop so a phone on the SAME Wi-Fi can use it (no ngrok needed).
set -e
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
source .venv/bin/activate
pip install -q -r requirements.txt
IP=$(python3 -c "import socket;s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);s.connect(('8.8.8.8',80));print(s.getsockname()[0])" 2>/dev/null || echo "YOUR-LAPTOP-IP")
echo ""
echo "  In the Ovalo app (login screen -> Server -> Change) enter:  http://$IP:8000"
echo ""
uvicorn app.main:app --host 0.0.0.0 --port 8000
