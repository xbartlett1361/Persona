// The storage layer. Each collection is a Redis hash: one field per item, so
// saving one item never rewrites another (that was the old overwrite problem).
// Which database, and what happens without one, is decided in db.ts: memory only with
// PERSONA_MEMORY_MODE=1 (local dev); in production every call fails instead, never silently.
import { Redis } from "@upstash/redis";
import { dbConfig, DatabaseUnavailable } from "./db";

export interface KV {
  hgetall<T>(key: string): Promise<Record<string, T>>;
  hget<T>(key: string, field: string): Promise<T | null>;
  hset(key: string, field: string, value: unknown): Promise<void>;
  hsetMany(key: string, fields: Record<string, unknown>): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  del(...keys: string[]): Promise<void>;
  lpush(key: string, value: unknown, keep: number): Promise<void>; // push and keep the newest `keep`
  lrange<T>(key: string, count: number): Promise<T[]>;
  ping(): Promise<boolean>;
  keys(prefix: string): Promise<string[]>; // every key starting with prefix
}

// The last successful write, for the /admin health row: kept in memory, and saved at most once a minute.
export const LAST_WRITE_KEY = "persona:meta:last-write";
let lastWrite = 0, lastSaved = 0;
export const lastWriteHere = () => (lastWrite ? new Date(lastWrite).toISOString() : undefined);

class RedisKV implements KV {
  constructor(private r: Redis) {}
  private wrote() {
    lastWrite = Date.now();
    if (lastWrite - lastSaved > 60_000) { lastSaved = lastWrite; this.r.set(LAST_WRITE_KEY, new Date(lastWrite).toISOString()).catch(() => { lastSaved = 0; }); }
  }
  async hgetall<T>(key: string) {
    return ((await this.r.hgetall<Record<string, T>>(key)) ?? {}) as Record<string, T>;
  }
  async hget<T>(key: string, field: string) {
    return ((await this.r.hget<T>(key, field)) ?? null) as T | null;
  }
  async hset(key: string, field: string, value: unknown) {
    await this.r.hset(key, { [field]: value });
    this.wrote();
  }
  async hsetMany(key: string, fields: Record<string, unknown>) {
    if (Object.keys(fields).length) await this.r.hset(key, fields);
    this.wrote();
  }
  async hdel(key: string, field: string) {
    await this.r.hdel(key, field);
    this.wrote();
  }
  async get<T>(key: string) {
    return (await this.r.get<T>(key)) ?? null;
  }
  async set(key: string, value: unknown) {
    await this.r.set(key, value);
    this.wrote();
  }
  async del(...keys: string[]) {
    if (keys.length) await this.r.del(...keys);
    this.wrote();
  }
  async lpush(key: string, value: unknown, keep: number) {
    await this.r.lpush(key, value);
    await this.r.ltrim(key, 0, keep - 1);
    this.wrote();
  }
  async lrange<T>(key: string, count: number) {
    return (await this.r.lrange<T>(key, 0, count - 1)) ?? [];
  }
  async ping() {
    return (await this.r.ping()) === "PONG";
  }
  async keys(prefix: string) {
    const out: string[] = [];
    let cursor: string | number = 0;
    do {
      const [next, batch]: [string | number, string[]] = await this.r.scan(cursor, { match: `${prefix.replace(/[*?[\]]/g, "\\$&")}*`, count: 500 });
      out.push(...batch);
      cursor = next;
    } while (String(cursor) !== "0");
    return out;
  }
}

// Same behaviour in memory. Values are copied in and out like a real database,
// and every call yields to the event loop so concurrency tests are realistic.
export class MemoryKV implements KV {
  private data = new Map<string, unknown>();
  private tick = () => new Promise((r) => setTimeout(r, 0));
  private copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  async hgetall<T>(key: string) {
    await this.tick();
    return this.copy((this.data.get(key) as Record<string, T>) ?? {});
  }
  async hget<T>(key: string, field: string) {
    await this.tick();
    const h = this.data.get(key) as Record<string, T> | undefined;
    return h && field in h ? this.copy(h[field]) : null;
  }
  async hset(key: string, field: string, value: unknown) {
    await this.tick();
    const h = (this.data.get(key) as Record<string, unknown>) ?? {};
    h[field] = this.copy(value);
    this.data.set(key, h);
  }
  async hsetMany(key: string, fields: Record<string, unknown>) {
    for (const [f, v] of Object.entries(fields)) await this.hset(key, f, v);
  }
  async hdel(key: string, field: string) {
    await this.tick();
    const h = this.data.get(key) as Record<string, unknown> | undefined;
    if (h) delete h[field];
  }
  async get<T>(key: string) {
    await this.tick();
    return this.data.has(key) ? this.copy(this.data.get(key) as T) : null;
  }
  async set(key: string, value: unknown) {
    await this.tick();
    this.data.set(key, this.copy(value));
  }
  async del(...keys: string[]) {
    await this.tick();
    keys.forEach((k) => this.data.delete(k));
  }
  async lpush(key: string, value: unknown, keep: number) {
    await this.tick();
    const l = ((this.data.get(key) as unknown[]) ?? []).slice();
    l.unshift(this.copy(value));
    this.data.set(key, l.slice(0, keep));
  }
  async lrange<T>(key: string, count: number) {
    await this.tick();
    return this.copy(((this.data.get(key) as T[]) ?? []).slice(0, count));
  }
  async ping() {
    return true;
  }
  async keys(prefix: string) {
    await this.tick();
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

// Every call fails with DatabaseUnavailable: production with no database never keeps anything in memory.
export class UnavailableKV implements KV {
  constructor(private missing: string[]) {}
  private no(): never { throw new DatabaseUnavailable(this.missing); }
  async hgetall<T>(..._: unknown[]): Promise<Record<string, T>> { this.no(); }
  async hget<T>(..._: unknown[]): Promise<T | null> { this.no(); }
  async hset(..._: unknown[]) { this.no(); }
  async hsetMany(..._: unknown[]) { this.no(); }
  async hdel(..._: unknown[]) { this.no(); }
  async get<T>(..._: unknown[]): Promise<T | null> { this.no(); }
  async set(..._: unknown[]) { this.no(); }
  async del(..._: unknown[]) { this.no(); }
  async lpush(..._: unknown[]) { this.no(); }
  async lrange<T>(..._: unknown[]): Promise<T[]> { this.no(); }
  async ping(..._: unknown[]) { return false; }
  async keys(..._: unknown[]): Promise<string[]> { this.no(); }
}

const db = dbConfig();
// Which variables were used, or which are missing (names only): for the /admin health row.
export const dbInfo = () => db;
export const storageMode: "redis" | "memory" | "missing" = db.mode;

const g = globalThis as unknown as { __personaKV?: KV };
export function kv(): KV {
  g.__personaKV ??= db.mode === "redis" ? new RedisKV(new Redis({ url: db.url!, token: db.token! })) : db.mode === "memory" ? new MemoryKV() : new UnavailableKV(db.missing);
  return g.__personaKV;
}

// Tests swap in a fresh memory store.
export function useKV(store: KV) {
  g.__personaKV = store;
}
