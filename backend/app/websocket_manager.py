"""In-process WebSocket fan-out for traffic and anomaly updates."""

from __future__ import annotations

import logging

from fastapi import WebSocket, WebSocketDisconnect


LOGGER = logging.getLogger(__name__)


class WebSocketManager:
    """Manage connected clients for one event topic in the API process."""

    def __init__(self, topic: str) -> None:
        self.topic = topic
        self._connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._connections.add(websocket)
        LOGGER.info("WebSocket client connected to %s (%d active)", self.topic, len(self._connections))

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.discard(websocket)
        LOGGER.info("WebSocket client disconnected from %s (%d active)", self.topic, len(self._connections))

    async def listen_until_disconnect(self, websocket: WebSocket) -> None:
        """Keep a receive task active so disconnects are observed and cleaned up."""
        try:
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            self.disconnect(websocket)

    async def broadcast(self, message: dict) -> None:
        """Send one JSON-compatible update to every current subscriber."""
        stale: list[WebSocket] = []
        for websocket in tuple(self._connections):
            try:
                await websocket.send_json(message)
            except (WebSocketDisconnect, RuntimeError, OSError):
                stale.append(websocket)
        for websocket in stale:
            self.disconnect(websocket)
