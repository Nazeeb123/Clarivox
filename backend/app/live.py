"""Live voice and face interviews. The browser streams microphone audio here, this server relays it to
Gemini Live, and the interviewer's voice comes back the same way. The API key stays on the server.
The first message from the browser carries the login token and the interview scope.
"""

import asyncio
import json

import jwt
import websockets
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session as DBSession

from app.config import settings
from app.db import get_db
from app.interview import LIVE_RULES, build_scope
from app.models import User

router = APIRouter(prefix="/api/live")

GEMINI_URL = (
    "wss://generativelanguage.googleapis.com/ws/"
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
)


def _user_from_token(token: str, db: DBSession) -> User | None:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
        return db.get(User, int(payload["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        return None


@router.websocket("/ws")
async def live_interview(websocket: WebSocket, db: DBSession = Depends(get_db)):
    # Token, topics and resume choice come in the first message, not the URL, so they stay out of logs.
    await websocket.accept()
    try:
        first = json.loads(await asyncio.wait_for(websocket.receive_text(), timeout=10))
    except Exception:
        await websocket.close(code=4401)
        return
    user = _user_from_token(str(first.get("token", "")), db)
    if user is None or not settings.gemini_api_key:
        await websocket.close(code=4401)
        return
    try:
        scope = build_scope(
            db,
            user,
            [str(t) for t in first.get("topics", [])],
            bool(first.get("use_resume", False)),
        )
    except HTTPException as exc:
        await websocket.send_json({"error": str(exc.detail)})
        await websocket.close()
        return

    setup = {
        "setup": {
            "model": f"models/{settings.live_model}",
            "generationConfig": {"responseModalities": ["AUDIO"]},
            "systemInstruction": {"parts": [{"text": f"{LIVE_RULES}\n\n{scope}"}]},
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
        }
    }
    try:
        async with websockets.connect(f"{GEMINI_URL}?key={settings.gemini_api_key}", max_size=None) as upstream:
            await upstream.send(json.dumps(setup))
            await upstream.recv()  # setupComplete
            await websocket.send_json({"ready": True})

            async def from_browser() -> None:
                while True:
                    msg = json.loads(await websocket.receive_text())
                    if "audio" in msg:
                        await upstream.send(
                            json.dumps(
                                {
                                    "realtimeInput": {
                                        "audio": {"data": msg["audio"], "mimeType": "audio/pcm;rate=16000"}
                                    }
                                }
                            )
                        )

            async def from_gemini() -> None:
                async for raw in upstream:
                    content = json.loads(raw).get("serverContent", {})
                    for part in content.get("modelTurn", {}).get("parts", []):
                        audio = part.get("inlineData", {}).get("data")
                        if audio:
                            await websocket.send_json({"audio": audio})
                    heard = content.get("inputTranscription", {}).get("text")
                    if heard:
                        await websocket.send_json({"transcript": {"role": "user", "text": heard}})
                    said = content.get("outputTranscription", {}).get("text")
                    if said:
                        await websocket.send_json({"transcript": {"role": "assistant", "text": said}})

            tasks = [asyncio.create_task(from_browser()), asyncio.create_task(from_gemini())]
            done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            for task in done:
                task.result()  # raises if the browser disconnected or Gemini failed
            await websocket.send_json({"ended": True})
    except WebSocketDisconnect:
        return
    except Exception as exc:  # network or Gemini errors: tell the browser, then close
        try:
            await websocket.send_json({"error": f"Live interview stopped: {exc}"})
            await websocket.close()
        except Exception:
            pass