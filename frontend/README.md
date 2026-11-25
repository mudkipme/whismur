# Whismur Frontend

React + TypeScript + Vite + Tailwind + shadcn/ui UI for the Whismur
transcription service.

## Development

```bash
npm install
npm run dev
```

The Vite dev server runs on http://localhost:5173 and proxies `/api`
(including the `/api/events` SSE stream) to the FastAPI backend on
**http://localhost:8000**. Start the backend first so the proxy targets work.

## Build

```bash
npm run build
```

Outputs a static bundle to `dist/`, which the backend serves same-origin in
production (so no proxy is needed there).

## Notes

- Live task progress is driven by a single `EventSource('/api/events')` SSE
  connection (see `src/hooks/useEventStream.ts`) that updates the TanStack
  Query cache. The Models page also polls every 3s while downloads are active.
- The app defaults to dark mode (`<html class="dark">`).
