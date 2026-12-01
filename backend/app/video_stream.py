"""In-memory fan-out for the latest annotated JPEG frames from each camera."""

from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass, field


LOGGER = logging.getLogger(__name__)


@dataclass(eq=False)
class FrameSubscriber:
    """A bounded latest-frame queue tied to the event loop that owns it."""

    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[bytes] = field(default_factory=lambda: asyncio.Queue(maxsize=1))


class VideoStreamHub:
    """Keep one latest frame per camera and fan it out without accumulating latency."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._latest: dict[int, bytes] = {}
        self._subscribers: dict[int, set[FrameSubscriber]] = {}

    def subscribe(self, camera_id: int, loop: asyncio.AbstractEventLoop) -> FrameSubscriber:
        subscriber = FrameSubscriber(loop=loop)
        with self._lock:
            self._subscribers.setdefault(camera_id, set()).add(subscriber)
            latest = self._latest.get(camera_id)
        if latest is not None:
            subscriber.queue.put_nowait(latest)
        return subscriber

    def unsubscribe(self, camera_id: int, subscriber: FrameSubscriber) -> None:
        with self._lock:
            subscribers = self._subscribers.get(camera_id)
            if subscribers is not None:
                subscribers.discard(subscriber)
                if not subscribers:
                    self._subscribers.pop(camera_id, None)

    def publish(self, camera_id: int, frame: bytes) -> None:
        """Replace the cached image and schedule delivery of the newest frame only."""
        with self._lock:
            self._latest[camera_id] = frame
            subscribers = tuple(self._subscribers.get(camera_id, ()))
        for subscriber in subscribers:
            try:
                subscriber.loop.call_soon_threadsafe(self._offer_latest, subscriber, frame)
            except RuntimeError:
                LOGGER.debug("Video stream subscriber loop is already closed")

    @staticmethod
    def _offer_latest(subscriber: FrameSubscriber, frame: bytes) -> None:
        if subscriber.queue.full():
            try:
                subscriber.queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            subscriber.queue.put_nowait(frame)
        except asyncio.QueueFull:
            # A competing frame callback won the race; the next frame will replace it.
            pass


video_stream_hub = VideoStreamHub()
