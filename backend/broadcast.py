from __future__ import annotations

import asyncio
from typing import Any

from fastapi import WebSocket


class Broadcaster:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def register(self, ws: WebSocket) -> None:
        await ws.accept()
        async with self._lock:
            self.clients.add(ws)

    async def unregister(self, ws: WebSocket) -> None:
        async with self._lock:
            self.clients.discard(ws)

    async def send(self, payload: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    self.clients.discard(ws)

    async def agent_message(self, agent: str, title: str, body: str | None = None,
                            level: str = "info", data: dict | None = None) -> None:
        await self.send({
            "type": "agent_message",
            "message": {"agent": agent, "title": title, "body": body, "level": level, "data": data},
        })


BUS = Broadcaster()
