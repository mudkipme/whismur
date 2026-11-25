"""Server-Sent Events stream for live task/model updates."""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Request
from sse_starlette.sse import EventSourceResponse

from ..events import broker

router = APIRouter(tags=["events"])

_DISCONNECT_CHECK_INTERVAL = 15.0


@router.get("/api/events")
async def events(request: Request) -> EventSourceResponse:
    queue = await broker.subscribe()

    async def generator():
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(
                        queue.get(), timeout=_DISCONNECT_CHECK_INTERVAL
                    )
                except asyncio.TimeoutError:
                    continue
                yield {
                    "event": event.get("event", "message"),
                    "data": json.dumps(event.get("data", {})),
                }
        finally:
            broker.unsubscribe(queue)

    return EventSourceResponse(generator())
