import { resolve } from "node:path";
import { createApp } from "./app";

const env = process.env;
const { app, close } = await createApp({
  dataDir: resolve(env.WHISMUR_DATA_DIR ?? "/data"),
  engineUrl: (env.WHISMUR_ENGINE_URL ?? "http://127.0.0.1:8001").replace(/\/+$/, ""),
  staticDir: env.WHISMUR_STATIC_DIR ? resolve(env.WHISMUR_STATIC_DIR) : resolve(import.meta.dir, "../../frontend/dist"),
});

const server = Bun.serve({
  hostname: env.WHISMUR_HOST ?? "0.0.0.0",
  port: Number(env.WHISMUR_PORT ?? 8000),
  fetch: app.fetch,
  // Uploads stream to disk, so large media is fine.
  maxRequestBodySize: Number.MAX_SAFE_INTEGER,
  idleTimeout: 120,
});

console.log(`Whismur listening on ${server.url}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.stop().then(close).finally(() => process.exit(0));
  });
}
