import json

from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import HTTPException

from ..core.security import decode_token

router = APIRouter(tags=["live"])


@router.get("/live/now")
async def live_now(request: Request):
    """Public teaser: how many people are on the ground right now (no positions)."""
    return {"runners_count": len(await request.app.state.hub.positions())}


@router.websocket("/ws/live")
async def live_ws(ws: WebSocket, token: str = ""):
    """Viewers connect here. Positions are only sent while the viewer's own
    location (sent as {"type": "viewer_location", ...}) is at the ground."""
    try:
        user = decode_token(token)
    except HTTPException:
        await ws.close(code=4401)
        return
    hub = ws.app.state.hub
    await hub.connect(ws, user["id"])
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            reply = hub.handle_message(ws, msg)
            if reply:
                await ws.send_text(json.dumps(reply))
    except WebSocketDisconnect:
        pass
    finally:
        hub.disconnect(ws)
