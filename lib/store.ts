// Storage: reads and writes the single Persona JSON document.
// Uses Upstash Redis when it's connected (Vercel adds the keys automatically).
// With no database connected it falls back to memory, which is only good for
// local testing: the vault page will show a red warning in that case.
import { Redis } from "@upstash/redis";
import type { Vault, Scope } from "./types";
import { seedVault } from "./seed";

const KEY = "persona:vault";
const START_KEY = "persona:demo-start"; // what "Reset demo" restores (set by "Save as demo start")

// Vercel's Upstash integration names its keys KV_REST_API_*; Upstash's own
// docs use UPSTASH_REDIS_REST_*. Accept either.
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const redis = url && token ? new Redis({ url, token }) : null;

export const storageMode: "redis" | "memory" = redis ? "redis" : "memory";

// Memory fallback (local testing only).
const mem = globalThis as unknown as { __personaVault?: Vault; __personaStart?: Vault };

export async function getVault(): Promise<Vault> {
  if (!redis) {
    mem.__personaVault ??= seedVault();
    return mem.__personaVault;
  }
  const v = await redis.get<Vault>(KEY);
  if (v) return fillGaps(v);
  // First run: store the seed data.
  const seed = seedVault();
  await redis.set(KEY, seed);
  return seed;
}

export async function saveVault(v: Vault): Promise<void> {
  if (!redis) {
    mem.__personaVault = v;
    return;
  }
  await redis.set(KEY, v);
}

// Read, change, save, in one step. (Two saves landing in the same instant could
// overwrite each other. Fine for a live demo where one person talks at a time.)
export async function updateVault(change: (v: Vault) => void): Promise<Vault> {
  const v = await getVault();
  change(v);
  await saveVault(v);
  return v;
}

// "Reset demo": restore the saved demo start, or the seed file if none was saved.
export async function resetVault(): Promise<Vault> {
  const start = redis ? await redis.get<Vault>(START_KEY) : mem.__personaStart;
  const v = start ? fillGaps(structuredClone(start)) : seedVault();
  await saveVault(v);
  return v;
}

// "Save as demo start": the current vault becomes what "Reset demo" restores.
export async function saveAsDemoStart(): Promise<Vault> {
  const v = await getVault();
  if (redis) await redis.set(START_KEY, v);
  else mem.__personaStart = structuredClone(v);
  return v;
}

// "Clear all": an empty vault. (The demo start is kept, so "Reset demo" still works.)
export async function clearVault(): Promise<Vault> {
  const empty: Vault = { profiles: {}, team: {}, clients: {}, lessons: [], examples: [] };
  await saveVault(empty);
  return empty;
}

// Guard against a hand-edited document missing a section.
function fillGaps(v: Partial<Vault>): Vault {
  return {
    profiles: v.profiles ?? {},
    team: v.team ?? {},
    clients: v.clients ?? {},
    lessons: v.lessons ?? [],
    examples: v.examples ?? [],
  };
}

// ---------- small helpers used everywhere ----------

// The secret in the URL is the only key. If DEMO_SECRET isn't set, nothing opens.
// Both sides are cleaned the same way before comparing, so a stray space or
// newline pasted into Vercel, or quotes around the value, don't lock you out.
export function isValidSecret(secret: string): boolean {
  const expected = expectedSecret();
  return !!expected && cleanSecret(decodeSegment(secret)) === expected;
}

// DEMO_SECRET as the server sees it, after cleaning.
export function expectedSecret(): string {
  return cleanSecret(process.env.DEMO_SECRET ?? "");
}

// Remove spaces/newlines at either end, and quotes wrapped around the whole value.
export function cleanSecret(s: string): string {
  return s.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}

// URLs encode some characters (e.g. "+" can arrive as "%2B"). Turn them back.
export function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s; // not valid encoding: use it as typed
  }
}

// For the status page: what's wrong with the raw DEMO_SECRET value, if anything.
export function secretWarnings(): string[] {
  const raw = process.env.DEMO_SECRET ?? "";
  const clean = expectedSecret();
  const w: string[] = [];
  if (raw !== raw.trim()) w.push("had spaces or line breaks at the start or end (ignored now, but remove them in Vercel)");
  if (/^\s*(["']).*\1\s*$/.test(raw)) w.push("is wrapped in quotes (ignored now, but remove them in Vercel)");
  if (/[\/?#%&+\s]/.test(clean)) w.push("contains a character that breaks URLs (/ ? # % & + or a space). Pick a new secret with only letters, numbers and dashes");
  return w;
}

// "Xander " -> "xander". Keeps user names URL-safe and consistent.
export function normalizeUser(user: string): string {
  return (
    decodeURIComponent(user)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "")
      .slice(0, 32) || "anonymous"
  );
}

// Company suffixes ignored when matching client names,
// so "Acme", "acme inc" and "The Acme Company" are all the same client: "acme".
const COMPANY_WORDS = new Set([
  "the", "inc", "incorporated", "llc", "ltd", "limited", "co", "corp",
  "corporation", "company", "gmbh", "plc", "group",
]);

export function clientSlug(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const kept = words.filter((w) => !COMPANY_WORDS.has(w));
  return (kept.length ? kept : words).join("-");
}

// Find a client by the name the AI used. Tries the stored key first, then the
// slug of every client's display name, so a client is found by its name even if
// it was stored under a different key (e.g. older data). Returns the stored key,
// or the new slug if the client doesn't exist yet.
export function resolveClient(v: Vault, name: string): string {
  const slug = clientSlug(name);
  if (v.clients[slug]) return slug;
  const match = Object.entries(v.clients).find(([key, c]) => clientSlug(c.name) === slug || clientSlug(key) === slug);
  return match ? match[0] : slug;
}

// Section names like "Email Style " -> "email style".
export function normalizeSection(section: string): string {
  return section.toLowerCase().replace(/\s+/g, " ").trim();
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function clientName(v: Vault, slug?: string): string | undefined {
  if (!slug) return undefined;
  return v.clients[slug]?.name ?? slug;
}

export function scopeLabel(scope: Scope, user: string): string {
  return scope === "team" ? "Team" : `Only ${user}`;
}
