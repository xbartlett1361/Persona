// Where Persona's database settings come from: one place, so a renamed variable can't silently drop
// Persona into memory mode (it did: the vault said "No database · memory only" in production).
//
// Read, in order:
//   1. UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN   (Upstash's own names)
//   2. KV_REST_API_URL + KV_REST_API_TOKEN                 (Vercel's Upstash integration)
//   3. <PREFIX>_KV_REST_API_URL + <PREFIX>_KV_REST_API_TOKEN, or <PREFIX>_UPSTASH_REDIS_REST_URL + _TOKEN
//      (Vercel lets you pick a custom prefix when you connect a store, e.g. STORAGE_KV_REST_API_URL)
//   4. An Upstash connection string (KV_URL, REDIS_URL, or <PREFIX>_KV_URL / <PREFIX>_REDIS_URL,
//      rediss://default:TOKEN@HOST.upstash.io:6379): its host and password are the REST URL and token.
// Never the read-only token: Persona writes.
//
// Nothing found: memory only when PERSONA_MEMORY_MODE=1 (local dev and tests). Otherwise "missing":
// every read and write fails with a plain retry message for the user, and /admin names the variables to add.
export type DbEnv = Record<string, string | undefined>;
export type DbConfig = {
  mode: "redis" | "memory" | "missing";
  url?: string;
  token?: string;
  via?: string; // which variables were used, e.g. "KV_REST_API_URL + KV_REST_API_TOKEN"
  missing: string[]; // what to add when nothing was found (or only half a pair)
  found: string[]; // the names of storage-like variables that exist (never their values)
};

const STORAGE_NAME = /(^|_)(KV|REDIS|UPSTASH)(_|$)/;
const val = (env: DbEnv, k: string) => env[k]?.trim() || undefined;

// rediss://default:TOKEN@host.upstash.io:6379 -> https://host.upstash.io + TOKEN. Other Redis hosts have no REST API.
export function fromConnectionString(s: string | undefined): { url: string; token: string } | undefined {
  if (!s) return undefined;
  try {
    const u = new URL(s);
    if (!/^rediss?:$/.test(u.protocol) || !/\.upstash\.io$/i.test(u.hostname) || !u.password) return undefined;
    return { url: `https://${u.hostname}`, token: decodeURIComponent(u.password) };
  } catch { return undefined; }
}

export function dbConfig(env: DbEnv = process.env): DbConfig {
  const found = Object.keys(env).filter((k) => STORAGE_NAME.test(k) && val(env, k)).sort();
  const pairs: [string, string][] = [["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"], ["KV_REST_API_URL", "KV_REST_API_TOKEN"]];
  // Custom prefixes: any X_KV_REST_API_URL or X_UPSTASH_REDIS_REST_URL that exists.
  for (const k of found) {
    const m = k.match(/^(.+)_(KV_REST_API|UPSTASH_REDIS_REST)_URL$/);
    if (m) pairs.push([k, `${m[1]}_${m[2]}_TOKEN`]);
  }
  const half: string[] = [];
  for (const [u, t] of pairs) {
    const url = val(env, u), token = val(env, t);
    if (url && token) return { mode: "redis", url, token, via: `${u} + ${t}`, missing: [], found };
    if (url && !token) half.push(t);
    if (token && !url) half.push(u);
  }
  for (const k of ["KV_URL", "REDIS_URL", ...found.filter((x) => /^.+_(KV|REDIS)_URL$/.test(x))]) {
    const c = fromConnectionString(val(env, k));
    if (c) return { mode: "redis", ...c, via: `${k} (Upstash connection string)`, missing: [], found };
  }
  if (env.PERSONA_MEMORY_MODE === "1") return { mode: "memory", missing: [], found };
  return { mode: "missing", missing: half.length ? half : ["KV_REST_API_URL", "KV_REST_API_TOKEN"], found };
}

// Thrown by every storage call when the database isn't connected in production.
export class DatabaseUnavailable extends Error {
  constructor(public missing: string[]) {
    super(`database not connected (missing ${missing.join(", ")})`);
    this.name = "DatabaseUnavailable";
  }
}
// What a user sees when storage is down: never a variable name, never "memory".
export const RETRY = "Persona couldn't reach its database just now, so nothing was saved. Try again in a minute.";
export const isUnavailable = (e: unknown) => e instanceof DatabaseUnavailable || (e instanceof Error && e.name === "DatabaseUnavailable");

// Route handlers: a database outage becomes a 503 with the plain retry message (in `error` and `message`,
// which is what the vault, the extension and the shortcuts read), never a crash page.
export async function guarded(fn: () => Promise<Response>, headers: Record<string, string> = {}): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (isUnavailable(e)) return Response.json({ ok: false, error: RETRY, message: RETRY }, { status: 503, headers });
    throw e;
  }
}
