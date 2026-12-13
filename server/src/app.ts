import { mkdirSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { openDatabase, TaskStore } from "./db";
import { EngineClient } from "./engine";
import { EventHub } from "./events";
import { GpuLock } from "./gpu";
import { Pipeline } from "./pipeline";
import { SqliteCredentialStore } from "./ai/credentials";
import { AgentRuntime } from "./ai/agent";
import { ChatService } from "./ai/chats";
import { LoginManager } from "./ai/logins";
import { MindmapService } from "./ai/mindmaps";
import { AiProviders } from "./ai/providers";
import { SummaryService } from "./ai/summaries";
import { TemplateStore } from "./ai/templates";
import { aiRoutes, chatRoutes, mindmapRoutes, summaryRoutes } from "./routes/ai";
import { handleMcp } from "./mcp";
import { taskRoutes } from "./routes/tasks";

export interface AppOptions {
  dataDir: string;
  engineUrl: string;
  staticDir?: string;
}

export interface Services {
  store: TaskStore;
  engine: EngineClient;
  pipeline: Pipeline;
  hub: EventHub;
  mediaDir: string;
  providers: AiProviders;
  logins: LoginManager;
  templates: TemplateStore;
  summaries: SummaryService;
  chats: ChatService;
  mindmaps: MindmapService;
}

const SSE_PING_MS = 15_000;

export async function createApp({ dataDir, engineUrl, staticDir }: AppOptions) {
  const mediaDir = join(dataDir, "media");
  mkdirSync(mediaDir, { recursive: true });
  const db = openDatabase(join(dataDir, "whismur.db"));
  const store = new TaskStore(db);
  store.failInterrupted();
  const hub = new EventHub();
  const engine = new EngineClient(engineUrl);
  const gpu = new GpuLock(() => engine.releaseVram());
  const pipeline = new Pipeline(store, engine, hub, mediaDir, gpu);
  const stopWatching = engine.watchModels(() => hub.publish({ event: "models", data: {} }));
  const providers = new AiProviders(db, new SqliteCredentialStore(db), gpu);
  const logins = new LoginManager(db, providers, hub);
  const templates = new TemplateStore(db);
  const agent = await AgentRuntime.open({ db, store, providers, gpu, dataDir });
  const summaries = new SummaryService(db, store, templates, providers, hub, agent);
  const chats = new ChatService(db, store, providers, hub, agent);
  const mindmaps = new MindmapService(db, store, providers, hub, agent);
  let closing = false;
  // A resumed run needs its model, and custom endpoints list theirs asynchronously.
  void providers.ready.then(() => {
    if (closing) return;
    agent.harness.resume();
    summaries.resume();
    chats.resume();
    mindmaps.resume();
  });
  const services: Services = { store, engine, pipeline, hub, mediaDir, providers, logins, templates, summaries, chats, mindmaps };

  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return c.json({ detail: error.message }, error.status);
    }
    console.error(error);
    return c.json({ detail: "Internal server error" }, 500);
  });

  app.get("/api/system/health", (c) => c.json({ status: "ok" }));
  app.get("/api/system/gpu", () => engine.proxy("/system/gpu"));

  app.get("/api/models", () => engine.proxy("/models"));
  app.post("/api/models/:name/download", (c) =>
    engine.proxy(`/models/${encodeURIComponent(c.req.param("name"))}/download`, "POST"),
  );
  app.delete("/api/models/:name", (c) => engine.proxy(`/models/${encodeURIComponent(c.req.param("name"))}`, "DELETE"));

  const tasks = taskRoutes(services);
  app.route("/api/tasks", tasks.app);
  app.post("/mcp", (c) => handleMcp(c.req.raw, services, tasks.createUrl));
  app.all("/mcp", (c) => c.body(null, 405, { Allow: "POST" }));
  app.route("/api/ai", aiRoutes(services));
  app.route("/api", summaryRoutes(services));
  app.route("/api", chatRoutes(services));
  app.route("/api", mindmapRoutes(services));

  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      const unsubscribe = hub.subscribe((event) => {
        stream.writeSSE({ event: event.event, data: JSON.stringify(event.data) }).catch(() => undefined);
      });
      stream.onAbort(unsubscribe);
      while (!stream.aborted) {
        await stream.sleep(SSE_PING_MS);
        await stream.write(": ping\n\n").catch(() => undefined);
      }
      unsubscribe();
    }),
  );

  app.all("/api/*", (c) => c.json({ detail: "Not found" }, 404));

  if (staticDir) {
    const root = normalize(staticDir);
    const index = join(root, "index.html");
    const isFile = (path: string) => {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    };
    if (isFile(index)) {
      app.get("*", (c) => {
        let path = "";
        try {
          path = normalize(join(root, decodeURIComponent(c.req.path)));
        } catch {
          // Malformed escape; serve the app shell.
        }
        if (path.startsWith(root + sep) && isFile(path)) {
          const immutable = path.startsWith(join(root, "assets") + sep);
          return new Response(Bun.file(path), {
            headers: immutable ? { "cache-control": "public, max-age=31536000, immutable" } : {},
          });
        }
        return new Response(Bun.file(index), { headers: { "cache-control": "no-cache" } });
      });
    }
  }

  return {
    app,
    services,
    async close() {
      stopWatching();
      logins.close();
      closing = true;
      summaries.close();
      chats.close();
      mindmaps.close();
      await agent.close();
      db.close();
    },
  };
}
