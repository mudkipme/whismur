import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import {
  type Api,
  type AssistantMessageEventStream,
  clampThinkingLevel,
  createProvider,
  getSupportedThinkingLevels,
  lazyStream,
  type Model,
  type MutableModels,
  type Provider,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { setBedrockProviderModule } from "@earendil-works/pi-ai/api/bedrock-converse-stream.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { bedrockProviderModule } from "@earendil-works/pi-ai/bedrock-provider";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { type AiModel, type AiModelChoice, type AiProvider, type CustomProviderInput, THINKING_LEVELS, type ThinkingLevel } from "@whismur/shared";
import type { GpuLock } from "../gpu";
import type { SqliteCredentialStore } from "./credentials";

// Embedded statically so the single-file server bundle carries every provider.
registerBunOAuthFlows();
setBedrockProviderModule(bedrockProviderModule);

const CUSTOM_PREFIX = "custom-";
const CUSTOM_CONTEXT_WINDOW = 128_000;
const CUSTOM_MAX_TOKENS = 8192;
const RECENT_LIMIT = 5;

interface CustomProviderRow {
  id: string;
  name: string;
  base_url: string;
  local: number;
}

interface ListedModel {
  id: string;
  context_length?: number;
  max_model_len?: number;
}

/** Run each request only while the GPU is not transcribing, when `isLocal` says the endpoint shares it. */
function gpuGated(api: ProviderStreams, gpu: GpuLock, isLocal: () => boolean): ProviderStreams {
  const gate = (model: Model<Api>, signal: AbortSignal | undefined, start: () => AssistantMessageEventStream) =>
    lazyStream(
      model,
      async () => {
        const hold = isLocal() ? await gpu.acquire("llm", signal) : undefined;
        const inner = start();
        if (hold) void inner.result().finally(() => hold.release());
        return inner;
      },
      undefined,
      signal,
    );
  return {
    stream: (model, context, options) => gate(model, options?.signal, () => api.stream(model, context, options)),
    streamSimple: (model, context, options) => gate(model, options?.signal, () => api.streamSimple(model, context, options)),
  };
}

function customProvider({ id, name, base_url: baseUrl }: CustomProviderRow, api: ProviderStreams): Provider {
  const model = (entry: ListedModel): Model<"openai-completions"> => ({
    id: entry.id,
    name: entry.id,
    api: "openai-completions",
    provider: id,
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: entry.context_length ?? entry.max_model_len ?? CUSTOM_CONTEXT_WINDOW,
    maxTokens: CUSTOM_MAX_TOKENS,
    compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
  });

  return createProvider({
    id,
    name,
    baseUrl,
    auth: {
      apiKey: {
        name: "API key",
        login: async (interaction) => {
          const key = await interaction.prompt({ type: "secret", message: "API key (leave empty if the endpoint needs none)" });
          return { type: "api_key", key: key.trim() || undefined };
        },
        resolve: async ({ credential }) => ({
          auth: { apiKey: credential?.key || "none" },
          source: credential?.key ? "API key" : "No key",
        }),
      },
    },
    models: [],
    fetchModels: async ({ credential, signal }) => {
      const key = credential?.type === "api_key" ? credential.key : undefined;
      const response = await fetch(`${baseUrl}/models`, {
        headers: key ? { authorization: `Bearer ${key}` } : {},
        signal,
      });
      if (!response.ok) throw new Error(`${baseUrl}/models answered ${response.status}`);
      const body = (await response.json()) as { data?: ListedModel[] };
      return (body.data ?? []).filter((entry) => typeof entry?.id === "string").map(model);
    },
    api,
  });
}

export class AiProviders {
  readonly models: MutableModels;
  /** Settles once dynamic catalogs (custom endpoints, Radius) have loaded or timed out. */
  readonly ready: Promise<void>;

  constructor(
    private readonly db: Database,
    private readonly credentials: SqliteCredentialStore,
    private readonly gpu: GpuLock,
  ) {
    this.models = builtinModels({ credentials });
    for (const row of this.customRows()) this.models.setProvider(this.customProvider(row));
    this.ready = this.models.refresh({ signal: AbortSignal.timeout(15_000) }).then(
      () => undefined,
      () => undefined,
    );
  }

  private customRows(): CustomProviderRow[] {
    return this.db.query<CustomProviderRow, []>("SELECT id, name, base_url, local FROM ai_custom_providers ORDER BY created_at").all();
  }

  private customRow(id: string): CustomProviderRow | null {
    return this.db.query<CustomProviderRow, [string]>("SELECT id, name, base_url, local FROM ai_custom_providers WHERE id = ?").get(id);
  }

  private customProvider(row: CustomProviderRow): Provider {
    return customProvider(row, gpuGated(openAICompletionsApi(), this.gpu, () => this.isLocal(row.id)));
  }

  /** Whether the provider is a local LLM that shares the GPU with transcriptions. */
  isLocal(id: string): boolean {
    return Boolean(this.customRow(id)?.local);
  }

  setLocal(id: string, local: boolean): void {
    if (!this.customRow(id)) throw new HTTPException(404, { message: "Only added endpoints can be local." });
    this.db.query("UPDATE ai_custom_providers SET local = ? WHERE id = ?").run(local ? 1 : 0, id);
  }

  provider(id: string): Provider {
    const provider = this.models.getProvider(id);
    if (!provider) throw new HTTPException(404, { message: "Provider not found" });
    return provider;
  }

  async list(): Promise<AiProvider[]> {
    const stored = new Set((await this.credentials.list()).map((info) => info.providerId));
    const custom = new Map(this.customRows().map((row) => [row.id, row]));
    const providers = this.models
      .getProviders()
      .filter((provider) => custom.has(provider.id) || this.models.getModels(provider.id).length > 0);
    return Promise.all(
      providers.map(async (provider): Promise<AiProvider> => {
        const check = await this.models.checkAuth(provider.id).catch(() => undefined);
        const { apiKey, oauth } = provider.auth;
        const methods: AiProvider["methods"] = [];
        if (oauth) methods.push({ type: "oauth", label: oauth.loginLabel ?? `Sign in with ${oauth.name}` });
        if (apiKey?.login) methods.push({ type: "api_key", label: apiKey.name });
        return {
          id: provider.id,
          name: provider.name,
          methods,
          configured: check ? { type: check.type, source: check.source ?? null, stored: stored.has(provider.id) } : null,
          model_count: this.models.getModels(provider.id).length,
          base_url: custom.get(provider.id)?.base_url ?? null,
          local: Boolean(custom.get(provider.id)?.local),
        };
      }),
    );
  }

  /** Check that a model exists and its provider is connected, and fit the effort to what the model accepts. */
  async choose(input: Partial<AiModelChoice> | null): Promise<AiModelChoice> {
    const provider = String(input?.provider ?? "");
    const modelId = String(input?.model ?? "");
    const model = this.models.getModel(provider, modelId);
    if (!model) throw new HTTPException(400, { message: "Choose an available model." });
    if (!(await this.models.checkAuth(provider).catch(() => undefined))) {
      throw new HTTPException(400, { message: `Connect ${this.provider(provider).name} first.` });
    }
    const level = input?.thinking_level ?? "off";
    if (!THINKING_LEVELS.includes(level)) throw new HTTPException(400, { message: "Unknown reasoning effort." });
    return { provider, model: modelId, thinking_level: clampThinkingLevel(model, level) };
  }

  /** Put a choice first among the recent ones. */
  remember({ provider, model, thinking_level }: AiModelChoice): void {
    this.db
      .query(
        `INSERT INTO ai_recent_models (provider, model, thinking_level, used_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (provider, model) DO UPDATE SET thinking_level = excluded.thinking_level, used_at = excluded.used_at`,
      )
      .run(provider, model, thinking_level, new Date().toISOString());
  }

  /** The latest choices whose model is still available, newest first. */
  async recent(): Promise<AiModelChoice[]> {
    const available = new Map((await this.models.getAvailable()).map((model) => [`${model.provider}/${model.id}`, model]));
    return this.db
      .query<AiModelChoice, []>("SELECT provider, model, thinking_level FROM ai_recent_models ORDER BY used_at DESC")
      .all()
      .flatMap((row) => {
        const model = available.get(`${row.provider}/${row.model}`);
        return model ? [{ ...row, thinking_level: clampThinkingLevel(model, row.thinking_level as ThinkingLevel) }] : [];
      })
      .slice(0, RECENT_LIMIT);
  }

  async available(): Promise<AiModel[]> {
    const models = await this.models.getAvailable();
    return models.map((model) => ({
      provider: model.provider,
      provider_name: this.models.getProvider(model.provider)?.name ?? model.provider,
      id: model.id,
      name: model.name,
      reasoning: model.reasoning,
      thinking_levels: getSupportedThinkingLevels(model),
      context_window: model.contextWindow,
    }));
  }

  async logout(id: string): Promise<void> {
    this.provider(id);
    await this.models.logout(id);
  }

  async refresh(id: string): Promise<void> {
    this.provider(id);
    const result = await this.models.refresh({ providers: [id], force: true, signal: AbortSignal.timeout(15_000) });
    const error = result.errors.get(id);
    if (error) throw new HTTPException(502, { message: `Could not list models: ${error.message}` });
  }

  async addCustom(input: Partial<CustomProviderInput> | null): Promise<string> {
    const name = typeof input?.name === "string" ? input.name.trim().slice(0, 100) : "";
    const baseUrl = typeof input?.base_url === "string" ? input.base_url.trim().replace(/\/+$/, "") : "";
    const apiKey = typeof input?.api_key === "string" ? input.api_key.trim() : "";
    const local = input?.local === true;
    if (!name) throw new HTTPException(400, { message: "A name is required." });
    if (!/^https?:\/\/[^\s/]+/i.test(baseUrl)) throw new HTTPException(400, { message: "An http(s) base URL is required." });

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "endpoint";
    let id = `${CUSTOM_PREFIX}${slug}`;
    for (let n = 2; this.models.getProvider(id); n++) id = `${CUSTOM_PREFIX}${slug}-${n}`;

    const row = { id, name, base_url: baseUrl, local: local ? 1 : 0 };
    this.db
      .query("INSERT INTO ai_custom_providers (id, name, base_url, local, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, name, baseUrl, row.local, new Date().toISOString());
    if (apiKey) await this.credentials.modify(id, async () => ({ type: "api_key", key: apiKey }));
    this.models.setProvider(this.customProvider(row));
    await this.models.refresh({ providers: [id], force: true, signal: AbortSignal.timeout(15_000) });
    return id;
  }

  async removeCustom(id: string): Promise<void> {
    if (!this.customRow(id)) throw new HTTPException(404, { message: "Only added endpoints can be removed." });
    this.db.query("DELETE FROM ai_custom_providers WHERE id = ?").run(id);
    await this.credentials.delete(id);
    this.models.deleteProvider(id);
  }
}
