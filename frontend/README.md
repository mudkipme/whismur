# Whismur Frontend

React + TypeScript + Vite + Tailwind + shadcn/ui UI for Whismur. API types
come from the `@whismur/shared` workspace package.

## Development

From the repository root:

```bash
bun install
bun run dev
```

The Vite dev server runs on http://localhost:5173 and proxies `/api`
(including the `/api/events` SSE stream) to the Bun server on
**http://localhost:8000**, which `bun run dev` starts alongside it.

## Build

```bash
bun run build
```

Outputs a static bundle to `dist/`, which the server serves same-origin in
production.

## Notes

- Live task progress is driven by a single `EventSource('/api/events')` SSE
  connection (see `src/hooks/useEventStream.ts`) that updates the TanStack
  Query cache.
