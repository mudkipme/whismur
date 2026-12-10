import { Hono } from "hono";
import type { AiAuthType, ChatInput, CreateMindmap, CreateSummary, CustomProviderInput, SummaryTemplateInput } from "@whismur/shared";
import type { Services } from "../app";

async function body<T>(request: { json<J>(): Promise<J> }): Promise<Partial<T> | null> {
  return request.json<Partial<T>>().catch(() => null);
}

export function aiRoutes({ providers, logins, templates, hub }: Services) {
  const app = new Hono();
  const changed = () => hub.publish({ event: "ai_providers", data: {} });

  app.get("/providers", async (c) => c.json(await providers.list()));

  app.post("/providers", async (c) => {
    const id = await providers.addCustom(await body<CustomProviderInput>(c.req));
    changed();
    return c.json({ id }, 201);
  });

  app.delete("/providers/:id", async (c) => {
    await providers.removeCustom(c.req.param("id"));
    changed();
    return c.json({ message: "Endpoint removed" });
  });

  app.patch("/providers/:id", async (c) => {
    const input = await body<{ local: boolean }>(c.req);
    providers.setLocal(c.req.param("id"), input?.local === true);
    changed();
    return c.json({ message: "Endpoint updated" });
  });

  app.post("/providers/:id/refresh", async (c) => {
    await providers.refresh(c.req.param("id"));
    changed();
    return c.json({ message: "Models refreshed" });
  });

  app.delete("/providers/:id/credential", async (c) => {
    await providers.logout(c.req.param("id"));
    changed();
    return c.json({ message: "Disconnected" });
  });

  app.get("/models", async (c) => c.json(await providers.available()));
  app.get("/recent-models", async (c) => c.json(await providers.recent()));

  app.post("/logins", async (c) => {
    const input = await body<{ provider: string; type: AiAuthType }>(c.req);
    const type = input?.type === "oauth" ? "oauth" : "api_key";
    return c.json(logins.start(String(input?.provider ?? ""), type), 201);
  });

  app.get("/logins/:id", (c) => c.json(logins.get(c.req.param("id"))));

  app.post("/logins/:id/respond", async (c) => {
    const input = await body<{ prompt_id: string; value: string }>(c.req);
    logins.respond(c.req.param("id"), input?.prompt_id, input?.value);
    return c.json({ message: "ok" });
  });

  app.delete("/logins/:id", (c) => {
    logins.cancel(c.req.param("id"));
    return c.json({ message: "Sign-in cancelled" });
  });

  app.get("/templates", (c) => c.json(templates.list()));
  app.post("/templates", async (c) => c.json(templates.create(await body<SummaryTemplateInput>(c.req)), 201));
  app.put("/templates/:id", async (c) => c.json(templates.update(c.req.param("id"), await body<SummaryTemplateInput>(c.req))));
  app.delete("/templates/:id", (c) => {
    templates.delete(c.req.param("id"));
    return c.json({ message: "Template deleted" });
  });

  return app;
}

export function summaryRoutes({ summaries }: Services) {
  const app = new Hono();

  app.get("/tasks/:id/summaries", (c) => c.json(summaries.list(c.req.param("id"))));

  app.post("/tasks/:id/summaries", async (c) => {
    const input = await c.req.json<Partial<CreateSummary>>().catch(() => null);
    return c.json(await summaries.create(c.req.param("id"), input), 201);
  });

  app.post("/summaries/:id/cancel", async (c) => {
    await summaries.cancel(c.req.param("id"));
    return c.json({ message: "Summary cancelled" });
  });

  app.delete("/summaries/:id", async (c) => {
    await summaries.delete(c.req.param("id"));
    return c.json({ message: "Summary deleted" });
  });

  return app;
}

export function chatRoutes({ chats }: Services) {
  const app = new Hono();

  app.get("/tasks/:id/chats", (c) => c.json(chats.list(c.req.param("id"))));
  app.post("/tasks/:id/chats", async (c) => c.json(await chats.create(c.req.param("id"), await body<ChatInput>(c.req)), 201));
  app.get("/chats/:id/messages", async (c) => c.json(await chats.messages(c.req.param("id"))));
  app.post("/chats/:id/messages", async (c) => c.json(await chats.send(c.req.param("id"), await body<ChatInput>(c.req))));

  app.post("/chats/:id/stop", async (c) => {
    await chats.stop(c.req.param("id"));
    return c.json({ message: "Stopped" });
  });

  app.delete("/chats/:id", async (c) => {
    await chats.delete(c.req.param("id"));
    return c.json({ message: "Chat deleted" });
  });

  return app;
}

export function mindmapRoutes({ mindmaps }: Services) {
  const app = new Hono();

  app.get("/tasks/:id/mindmaps", (c) => c.json(mindmaps.list(c.req.param("id"))));
  app.post("/tasks/:id/mindmaps", async (c) => c.json(await mindmaps.create(c.req.param("id"), await body<CreateMindmap>(c.req)), 201));

  app.post("/mindmaps/:id/cancel", async (c) => {
    await mindmaps.cancel(c.req.param("id"));
    return c.json({ message: "Mind map cancelled" });
  });

  app.delete("/mindmaps/:id", async (c) => {
    await mindmaps.delete(c.req.param("id"));
    return c.json({ message: "Mind map deleted" });
  });

  return app;
}
