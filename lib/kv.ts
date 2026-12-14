// The storage layer. Each collection is a Redis hash: one field per item, so
// saving one item never rewrites another (that was the old overwrite problem).
// With no database connected it uses memory (local testing only).
import { Redis } from "@upstash/redis";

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

class RedisKV implements KV {
  constructor(private r: Redis) {}
  async hgetall<T>(key: string) {
    return ((await this.r.hgetall<Record<string, T>>(key)) ?? {}) as Record<string, T>;
  }
  async hget<T>(key: string, field: string) {
    return ((await this.r.hget<T>(key, field)) ?? null) as T | null;
  }
  async hset(key: string, field: string, value: unknown) {
    await this.r.hset(key, { [field]: value });
  }
  async hsetMany(key: string, fields: Record<string, unknown>) {
    if (Object.keys(fields).length) await this.r.hset(key, fields);
  }
  async hdel(key: string, field: string) {
    await this.r.hdel(key, field);
  }
  async get<T>(key: string) {
    return (await this.r.get<T>(key)) ?? null;
  }
  async set(key: string, value: unknown) {
    await this.r.set(key, value);
  }
  async del(...keys: string[]) {
    if (keys.length) await this.r.del(...keys);
  }
  async lpush(key: string, value: unknown, keep: number) {
    await this.r.lpush(key, value);
    await this.r.ltrim(key, 0, keep - 1);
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

// Vercel's Upstash integration names its keys KV_REST_API_*; Upstash's docs use UPSTASH_REDIS_REST_*.
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const storageMode: "redis" | "memory" = url && token ? "redis" : "memory";

const g = globalThis as unknown as { __personaKV?: KV };
export function kv(): KV {
  g.__personaKV ??= url && token ? new RedisKV(new Redis({ url, token })) : new MemoryKV();
  return g.__personaKV;
}

// Tests swap in a fresh memory store.
export function useKV(store: KV) {
  g.__personaKV = store;
}
