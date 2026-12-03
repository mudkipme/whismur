"""A tiny thread-safe pub/sub broker bridging the worker thread to SSE clients.

The worker runs in a background thread; SSE handlers run on the asyncio loop.
``publish`` is safe to call from any thread — it hands each subscriber queue a
copy of the event via ``loop.call_soon_threadsafe``.
"""
from __future__ import annotations

import asyncio
from typing import Any, Dict, Set


class EventBroker:
    def __init__(self) -> None:
        self._subscribers: Set[asyncio.Queue] = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def subscribe(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=256)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self._subscribers.discard(queue)

    def publish(self, event: Dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            loop.call_soon_threadsafe(self._fan_out, event)
        except RuntimeError:
            pass

    def _fan_out(self, event: Dict[str, Any]) -> None:
        for queue in list(self._subscribers):
            self._safe_put(queue, event)

    @staticmethod
    def _safe_put(queue: asyncio.Queue, event: Dict[str, Any]) -> None:
        try:
            queue.put_nowait(event)
        except asyncio.QueueFull:  # pragma: no cover - slow consumer; drop event
            pass


broker = EventBroker()
