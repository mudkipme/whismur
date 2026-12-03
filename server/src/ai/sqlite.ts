import { Database } from "bun:sqlite";
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "@earendil-works/pi-durable/storage/sqlite";

type Params = SqliteValue[];

class Executor implements SqliteExecutor {
  constructor(
    protected readonly db: Database,
    private readonly check: () => void = () => {},
  ) {}

  async exec(sql: string): Promise<void> {
    this.check();
    this.db.exec(sql);
  }

  async run(sql: string, ...params: Params): Promise<void> {
    this.check();
    this.db.query(sql).run(...(params as never[]));
  }

  async runCounted(sql: string, ...params: Params): Promise<number> {
    this.check();
    return this.db.query(sql).run(...(params as never[])).changes;
  }

  async get<T extends object>(sql: string, ...params: Params): Promise<T | undefined> {
    this.check();
    return (this.db.query(sql).get(...(params as never[])) as T | null) ?? undefined;
  }

  async all<T extends object>(sql: string, ...params: Params): Promise<T[]> {
    this.check();
    return this.db.query(sql).all(...(params as never[])) as T[];
  }
}

/**
 * pi-durable's portable SQLite facade over bun:sqlite. Operations run one at a
 * time in call order, and a transaction holds the line until it settles.
 */
export class BunSqliteDatabase extends Executor implements SqliteDatabase {
  private tail: Promise<unknown> = Promise.resolve();

  static open(path: string): BunSqliteDatabase {
    const db = new Database(path, { create: true });
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
    return new BunSqliteDatabase(db);
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.catch(() => undefined);
    return result;
  }

  override exec(sql: string) {
    return this.serial(() => super.exec(sql));
  }

  override run(sql: string, ...params: Params) {
    return this.serial(() => super.run(sql, ...params));
  }

  override runCounted(sql: string, ...params: Params) {
    return this.serial(() => super.runCounted(sql, ...params));
  }

  override get<T extends object>(sql: string, ...params: Params) {
    return this.serial(() => super.get<T>(sql, ...params));
  }

  override all<T extends object>(sql: string, ...params: Params) {
    return this.serial(() => super.all<T>(sql, ...params));
  }

  transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T> {
    return this.serial(async () => {
      this.db.exec("BEGIN IMMEDIATE");
      let active = true;
      const handle = new Executor(this.db, () => {
        if (!active) throw new Error("SQLite transaction handle is no longer active");
      });
      try {
        const result = await callback(handle);
        active = false;
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        active = false;
        try {
          this.db.exec("ROLLBACK");
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], "SQLite transaction failed and rollback failed");
        }
        throw error;
      }
    });
  }

  close(): Promise<void> {
    return this.serial(async () => {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      this.db.close();
    });
  }
}
