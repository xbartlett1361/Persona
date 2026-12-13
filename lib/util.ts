// Small helpers with no database access (safe to use anywhere, including tests).
import type { Workspace } from "./types";

// ---------- the secret ----------

// The secret in the URL is the only key. Both sides are cleaned the same way
// before comparing, so stray spaces/newlines or wrapping quotes don't lock you out.
export function isValidSecret(secret: string): boolean {
  const expected = expectedSecret();
  return !!expected && cleanSecret(decodeSegment(secret)) === expected;
}

export function expectedSecret(): string {
  return cleanSecret(process.env.DEMO_SECRET ?? "");
}

export function cleanSecret(s: string): string {
  return s.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}

export function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function secretWarnings(): string[] {
  const raw = process.env.DEMO_SECRET ?? "";
  const clean = expectedSecret();
  const w: string[] = [];
  if (raw !== raw.trim()) w.push("had spaces or line breaks at the start or end (ignored now, but remove them in Vercel)");
  if (/^\s*(["']).*\1\s*$/.test(raw)) w.push("is wrapped in quotes (ignored now, but remove them in Vercel)");
  if (/[\/?#%&+\s]/.test(clean)) w.push("contains a character that breaks URLs (/ ? # % & + or a space). Pick a new secret with only letters, numbers and dashes");
  return w;
}

// The message every endpoint gives for a wrong secret.
export const WRONG_SECRET =
  "The secret in this URL doesn't match DEMO_SECRET on this deployment. Open the home page of this site: it shows the length and first 3 characters of DEMO_SECRET so you can compare.";

// ---------- names ----------

export function normalizeUser(user: string): string {
  return decodeSegment(user).toLowerCase().replace(/[^a-z0-9-]+/g, "").slice(0, 32) || "anonymous";
}

const COMPANY_WORDS = new Set([
  "the", "inc", "incorporated", "llc", "ltd", "limited", "co", "corp",
  "corporation", "company", "gmbh", "plc", "group",
]);

// "Acme", "acme inc" and "The Acme Company" -> "acme"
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

// Find an account by the name the AI used: stored key first, then every account's
// display name. Returns the stored slug, or the new slug if it doesn't exist yet.
export function resolveAccount(ws: Pick<Workspace, "accounts">, name: string): string {
  const slug = clientSlug(name);
  if (ws.accounts.some((a) => a.slug === slug)) return slug;
  const hit = ws.accounts.find((a) => clientSlug(a.name) === slug || clientSlug(a.slug) === slug);
  return hit ? hit.slug : slug;
}

export function normalizeSection(section: string): string {
  return section.toLowerCase().replace(/\s+/g, " ").trim();
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
}

export function newId(prefix = ""): string {
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
}

export const now = () => new Date().toISOString();
