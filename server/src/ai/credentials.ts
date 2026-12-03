import type { Database } from "bun:sqlite";
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";

/** pi-ai credentials (API keys and OAuth tokens) kept in the app database. */
export class SqliteCredentialStore implements CredentialStore {
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(private readonly db: Database) {}

  private serial<T>(providerId: string, operation: () => Promise<T>): Promise<T> {
    const result = (this.chains.get(providerId) ?? Promise.resolve()).then(operation);
    const settled = result.catch(() => undefined);
    this.chains.set(providerId, settled);
    void settled.then(() => {
      if (this.chains.get(providerId) === settled) this.chains.delete(providerId);
    });
    return result;
  }

  private load(providerId: string): Credential | undefined {
    const row = this.db
      .query<{ credential: string }, [string]>("SELECT credential FROM ai_credentials WHERE provider_id = ?")
      .get(providerId);
    return row ? (JSON.parse(row.credential) as Credential) : undefined;
  }

  async read(providerId: string): Promise<Credential | undefined> {
    return this.load(providerId);
  }

  async list(): Promise<readonly CredentialInfo[]> {
    return this.db
      .query<{ provider_id: string; credential: string }, []>("SELECT provider_id, credential FROM ai_credentials")
      .all()
      .map((row) => ({ providerId: row.provider_id, type: (JSON.parse(row.credential) as Credential).type }));
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return this.serial(providerId, async () => {
      const current = this.load(providerId);
      const next = await fn(current);
      if (next === undefined) return current;
      this.db
        .query(
          "INSERT INTO ai_credentials (provider_id, credential) VALUES (?, ?) ON CONFLICT (provider_id) DO UPDATE SET credential = excluded.credential",
        )
        .run(providerId, JSON.stringify(next));
      return next;
    });
  }

  delete(providerId: string): Promise<void> {
    return this.serial(providerId, async () => {
      this.db.query("DELETE FROM ai_credentials WHERE provider_id = ?").run(providerId);
    });
  }
}
