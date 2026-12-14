// Capture: notes sent from the browser extension or the Mac shortcut.
// Capture keys are per person and write-only: they can add notes (and add a
// comment or hint to a note they sent), never read anything. The master
// secret never goes into the extension or the shortcut.
import { randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { kv } from "./kv";
import { putNote, loadWorkspace } from "./repo";
import { currentId } from "./scope";
import { newId, now, normalizeUser, expectedSecret as demoSecret } from "./util";
import type { Note, NoteApp } from "./types";

const KEYS = "persona:capture-keys"; // one hash for every workspace: key -> CaptureKey
export const MAX_NOTE = 20_000;

export type CaptureKey = { key: string; user: string; label: string; createdAt: string; lastUsedAt?: string; count?: number };

export const INVALID_KEY = "That capture key isn't valid (it may have been revoked). Make a new one in the Persona vault → You → Capture keys.";
export const WRITE_ONLY = "Capture keys can only add notes. They can't read anything in Persona.";

export function newCaptureKey(): string {
  // 32 characters from a URL-safe alphabet, prefixed so it's easy to recognise.
  return `pcap_${randomBytes(24).toString("base64url").slice(0, 32)}`;
}

export async function createCaptureKey(user: string, label?: string): Promise<CaptureKey> {
  const who = normalizeUser(user);
  if (!who) throw new Error("pick whose capture key this is");
  const k: CaptureKey = { key: newCaptureKey(), user: who, label: label?.trim() || "Capture key", createdAt: now() };
  await kv().hset(KEYS, k.key, k);
  return k;
}

export async function listCaptureKeys(user?: string): Promise<CaptureKey[]> {
  const all = Object.values(await kv().hgetall<CaptureKey>(KEYS));
  return all.filter((k) => !user || k.user === user).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function revokeCaptureKey(key: string) {
  await kv().hdel(KEYS, key);
}

export async function findCaptureKey(key: string | undefined | null): Promise<CaptureKey | undefined> {
  if (!key || !/^pcap_[A-Za-z0-9_-]{20,64}$/.test(key)) return undefined;
  return (await kv().hgetall<CaptureKey>(KEYS))[key];
}

// A short fingerprint of the key that sent a note (never the key itself).
export const keyPrint = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

export function bearer(req: Request): string | undefined {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return m?.[1];
}

const APPS: NoteApp[] = ["browser", "gmail", "linkedin", "mac"];
export type CaptureInput = { text?: unknown; source_url?: unknown; source_title?: unknown; app?: unknown; hint?: unknown };

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

// Which app a note came from: what the sender said, else guessed from the URL.
export function appOf(app: unknown, url?: string): NoteApp {
  const a = typeof app === "string" ? app.toLowerCase().trim() : "";
  if ((APPS as string[]).includes(a)) return a as NoteApp;
  if (a === "web") return "browser";
  if (url && /linkedin\.com/i.test(url)) return "linkedin";
  if (url && /mail\.google\.com/i.test(url)) return "gmail";
  return "browser";
}

export async function captureNote(k: CaptureKey, input: CaptureInput): Promise<Note> {
  const text = str(input.text, MAX_NOTE);
  if (!text) throw new Error("nothing to save: the note's text is empty. Select some text first.");
  const url = str(input.source_url, 2000);
  const safeUrl = url && /^https?:\/\//i.test(url) ? url : undefined;
  const hint = str(input.hint, 10);
  const note: Note = {
    id: newId("n-"), workspace: await currentId(), user: k.user, text,
    source_url: safeUrl, source_title: str(input.source_title, 300), app: appOf(input.app, safeUrl),
    created_at: now(), status: "unprocessed", hint: hint === "me" || hint === "team" || hint === "account" ? hint : undefined,
    key: keyPrint(k.key),
  };
  await putNote(note);
  await kv().hset(KEYS, k.key, { ...k, lastUsedAt: now(), count: (k.count ?? 0) + 1 });
  return note;
}

// From the popup: a comment or a Me / Team / An account hint on a note this key sent.
export async function annotateNote(k: CaptureKey, id: string, patch: { comment?: unknown; hint?: unknown }): Promise<Note> {
  const ws = await loadWorkspace();
  const n = ws.notes?.find((x) => x.id === id);
  // Same answer whether it doesn't exist or isn't yours: a key can't probe for notes.
  if (!n || n.key !== keyPrint(k.key) || n.user !== k.user) throw new Error("that note wasn't sent with this capture key");
  const hint = str(patch.hint, 10);
  const next: Note = {
    ...n,
    comment: patch.comment === undefined ? n.comment : str(patch.comment, 2000),
    hint: hint === "me" || hint === "team" || hint === "account" ? hint : n.hint,
  };
  await putNote(next);
  return next;
}

// Upload tokens: what the in-chat save box (open_save_box) uploads with.
// Short-lived (30 minutes), one person, one workspace, and like capture keys
// they can only add files. Signed with the deployment's secret, so nothing is
// stored and nothing shows up under Capture keys.
export const UPLOAD_TTL_MS = 30 * 60_000;
export type UploadToken = { user: string; ws: string; exp: number };
export const EXPIRED_TOKEN = "This save box has expired (they last 30 minutes). Ask your AI to open a new one.";

const sign = (body: string) => createHmac("sha256", `persona-upload:${demoSecret()}`).update(body).digest("base64url");

export function makeUploadToken(user: string, ws: string, ttlMs = UPLOAD_TTL_MS, at = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: user, w: ws, e: at + ttlMs })).toString("base64url");
  return `pup_${body}.${sign(body)}`;
}

// undefined: not a valid token. "expired": signed by us but too old.
export function readUploadToken(token: string | undefined | null, at = Date.now()): UploadToken | "expired" | undefined {
  const m = token?.match(/^pup_([A-Za-z0-9_-]{10,400})\.([A-Za-z0-9_-]{43})$/);
  if (!m || !demoSecret()) return undefined;
  const want = Buffer.from(sign(m[1]));
  const got = Buffer.from(m[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return undefined;
  try {
    const v = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    if (typeof v.u !== "string" || typeof v.w !== "string" || typeof v.e !== "number") return undefined;
    return v.e < at ? "expired" : { user: v.u, ws: v.w, exp: v.e };
  } catch {
    return undefined;
  }
}
