import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import type { AuthEvent, AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import type { AiAuthType, AiLogin, AiLoginEvent } from "@whismur/shared";
import type { EventHub } from "../events";
import type { AiProviders } from "./providers";

const LOGIN_TIMEOUT_MS = 15 * 60_000;
const FINISHED_RETENTION_MS = 5 * 60_000;

interface Session {
  state: AiLogin;
  controller: AbortController;
  answer?: { promptId: string; resolve: (value: string) => void; reject: (error: Error) => void };
}

function toEvent(event: AuthEvent): AiLoginEvent {
  switch (event.type) {
    case "device_code":
      return { type: "device_code", user_code: event.userCode, verification_uri: event.verificationUri };
    case "info":
      return { type: "info", message: event.message, links: event.links?.map((link) => ({ ...link })) };
    default:
      return { ...event };
  }
}

/**
 * Runs pi-ai sign-in flows on the server and relays their prompts and
 * notices to the browser, which answers through `respond()`.
 */
export class LoginManager {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly db: Database,
    private readonly providers: AiProviders,
    private readonly hub: EventHub,
  ) {}

  private deviceId(): string {
    const row = this.db.query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'ai_device_id'").get();
    if (row) return row.value;
    const id = crypto.randomUUID();
    this.db.query("INSERT INTO settings (key, value) VALUES ('ai_device_id', ?)").run(id);
    return id;
  }

  private publish(session: Session): void {
    this.hub.publish({ event: "ai_login", data: structuredClone(session.state) });
  }

  private session(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new HTTPException(404, { message: "Sign-in not found" });
    return session;
  }

  get(id: string): AiLogin {
    return this.session(id).state;
  }

  start(providerId: string, type: AiAuthType): AiLogin {
    const provider = this.providers.provider(providerId);
    const supported = type === "oauth" ? provider.auth.oauth : provider.auth.apiKey?.login;
    if (!supported) throw new HTTPException(400, { message: "This provider does not support that sign-in method." });

    // A flow may hold a fixed callback port, so one sign-in per provider at a time.
    for (const other of this.sessions.values()) {
      if (other.state.provider === providerId && other.state.status === "running") this.finish(other, "cancelled");
    }

    const controller = new AbortController();
    const session: Session = {
      controller,
      state: { id: crypto.randomUUID(), provider: providerId, type, status: "running", error: null, events: [], prompt: null },
    };
    this.sessions.set(session.state.id, session);

    const interaction: AuthInteraction = {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(LOGIN_TIMEOUT_MS)]),
      notify: (event) => {
        session.state.events.push(toEvent(event));
        this.publish(session);
      },
      prompt: (prompt: AuthPrompt) =>
        new Promise<string>((resolve, reject) => {
          const promptId = crypto.randomUUID();
          session.answer = { promptId, resolve, reject };
          session.state.prompt = {
            id: promptId,
            type: prompt.type,
            message: prompt.message,
            placeholder: "placeholder" in prompt ? prompt.placeholder : undefined,
            options: prompt.type === "select" ? prompt.options.map((option) => ({ ...option })) : undefined,
          };
          this.publish(session);
          // A callback server can complete the step before anyone answers.
          prompt.signal?.addEventListener(
            "abort",
            () => {
              if (session.answer?.promptId !== promptId) return;
              session.answer = undefined;
              session.state.prompt = null;
              this.publish(session);
              reject(new Error("Prompt cancelled"));
            },
            { once: true },
          );
        }),
    };

    this.providers.models
      .login(providerId, type, interaction, { getDeviceId: () => this.deviceId(), agentName: "Whismur" })
      .then(
        () => {
          this.finish(session, "done");
          this.hub.publish({ event: "ai_providers", data: {} });
          void this.providers.models.refresh({ providers: [providerId] }).then(
            () => this.hub.publish({ event: "ai_providers", data: {} }),
            () => undefined,
          );
        },
        (error: unknown) => {
          if (session.state.status !== "running") return;
          this.finish(session, "failed", error instanceof Error ? error.message : String(error));
        },
      );

    this.publish(session);
    return session.state;
  }

  respond(id: string, promptId: unknown, value: unknown): void {
    const session = this.session(id);
    if (!session.answer || session.answer.promptId !== promptId) {
      throw new HTTPException(409, { message: "This question is no longer open." });
    }
    if (typeof value !== "string") throw new HTTPException(400, { message: "An answer is required." });
    const { resolve } = session.answer;
    session.answer = undefined;
    session.state.prompt = null;
    this.publish(session);
    resolve(value);
  }

  cancel(id: string): void {
    const session = this.session(id);
    if (session.state.status === "running") this.finish(session, "cancelled");
  }

  private finish(session: Session, status: AiLogin["status"], error: string | null = null): void {
    session.state.status = status;
    session.state.error = error;
    session.state.prompt = null;
    session.answer?.reject(new Error("Sign-in ended"));
    session.answer = undefined;
    session.controller.abort();
    this.publish(session);
    setTimeout(() => this.sessions.delete(session.state.id), FINISHED_RETENTION_MS).unref();
  }

  close(): void {
    for (const session of this.sessions.values()) {
      if (session.state.status === "running") session.controller.abort();
    }
  }
}
