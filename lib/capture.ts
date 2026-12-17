// Capture: notes sent from the browser extension or the Mac shortcut.
// Capture keys are per person and write-only: they can add notes (and add a
// comment or hint to a note they sent), never read anything. The master
// secret never goes into the extension or the shortcut.
import { randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { kv } from "./kv";
import { putNote, loadWorkspace } from "./repo";
import { currentId, MAIN } from "./scope";
import { saveFeedback } from "./learn-store";
import { accountFor } from "./learn";
import { newId, now, normalizeUser, expectedSecret as demoSecret } from "./util";
import type { Note, NoteApp } from "./types";

const KEYS = "persona:capture-keys"; // one hash for every workspace: key -> CaptureKey
export const MAX_NOTE = 20_000;

// ws: the one workspace the key adds to (keys made before workspaces had their own keys belong to My workspace).
export type CaptureKey = { key: string; user: string; ws?: string; label: string; createdAt: string; lastUsedAt?: string; count?: number; pingAt?: string; device?: string };

export const INVALID_KEY = "Key not connected. Open Persona → Capture → Connect.";
export const WRITE_ONLY = "Capture keys can only add notes. They can't read anything in Persona.";

export function newCaptureKey(): string {
  // 32 characters from a URL-safe alphabet, prefixed so it's easy to recognise.
  return `pcap_${randomBytes(24).toString("base64url").slice(0, 32)}`;
}

export async function createCaptureKey(user: string, label?: string): Promise<CaptureKey> {
  const who = normalizeUser(user);
  if (!who) throw new Error("pick whose capture key this is");
  const k: CaptureKey = { key: newCaptureKey(), user: who, ws: await currentId(), label: label?.trim() || "Capture key", createdAt: now() };
  await kv().hset(KEYS, k.key, k);
  return k;
}

// The keys of the workspace this request is in, never another workspace's.
export async function listCaptureKeys(user?: string): Promise<CaptureKey[]> {
  const ws = await currentId();
  return (await captureKeysFor(ws)).filter((k) => !user || k.user === user).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export const keyWorkspace = (k: Pick<CaptureKey, "ws">) => k.ws ?? MAIN;
export async function captureKeysFor(ws: string): Promise<CaptureKey[]> {
  return Object.values(await kv().hgetall<CaptureKey>(KEYS)).filter((k) => k && keyWorkspace(k) === ws);
}
export async function deleteCaptureKeysFor(ws: string): Promise<number> {
  const mine = await captureKeysFor(ws);
  for (const k of mine) await kv().hdel(KEYS, k.key);
  return mine.length;
}

// Only a key of this workspace can be revoked from here.
export async function revokeCaptureKey(key: string) {
  const k = (await kv().hgetall<CaptureKey>(KEYS))[key];
  if (k && keyWorkspace(k) === (await currentId())) await kv().hdel(KEYS, key);
}

export async function findCaptureKey(key: string | undefined | null): Promise<CaptureKey | undefined> {
  if (!key || !/^pcap_[A-Za-z0-9_-]{20,64}$/.test(key)) return undefined;
  return (await kv().hgetall<CaptureKey>(KEYS))[key];
}

export { maskKey } from "./capture-shared";

// The phone's shortcut says hello once, right after Connect.
export async function pingCaptureKey(k: CaptureKey, device = "ios-shortcut"): Promise<CaptureKey> {
  const next = { ...k, pingAt: now(), device: device.slice(0, 40) };
  await kv().hset(KEYS, k.key, next);
  return next;
}

// Connect: /capture opens the shortcut with the key, then /capture/connected
// asks with this one-time code whether the phone's ping arrived. The code says
// only yes or no; it never reveals the key. Lives 15 minutes.
const CONNECTS = "persona:capture-connect";
const CONNECT_MS = 15 * 60_000;
export async function startConnect(key: string): Promise<string> {
  const code = randomBytes(18).toString("base64url");
  const all = await kv().hgetall<{ key: string; at: string }>(CONNECTS);
  for (const [c, v] of Object.entries(all)) if (Date.parse(v.at) < Date.now() - CONNECT_MS) await kv().hdel(CONNECTS, c);
  await kv().hset(CONNECTS, code, { key, at: now() });
  return code;
}
export async function connectStatus(code: string | null | undefined): Promise<"connected" | "waiting" | "unknown"> {
  if (!code || !/^[A-Za-z0-9_-]{20,40}$/.test(code)) return "unknown";
  const c = await kv().hget<{ key: string; at: string }>(CONNECTS, code);
  if (!c || Date.parse(c.at) < Date.now() - CONNECT_MS) return "unknown";
  const k = (await kv().hgetall<CaptureKey>(KEYS))[c.key];
  return k?.pingAt && k.pingAt >= c.at ? "connected" : "waiting";
}

// A short fingerprint of the key that sent a note (never the key itself).
export const keyPrint = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

export function bearer(req: Request): string | undefined {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return m?.[1];
}

const APPS: NoteApp[] = ["browser", "gmail", "linkedin", "mac", "iphone"];
// From the iPhone shortcut: {url | text, note, source: "ios-share"}.
export type CaptureInput = { text?: unknown; source_url?: unknown; source_title?: unknown; app?: unknown; hint?: unknown; url?: unknown; note?: unknown; source?: unknown };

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
  const phone = input.source === "ios-share";
  const said = str(input.note, 2000);
  const shared = str(input.url, 2000);
  // A shared link with no text: the note (or the link itself) is the text.
  const text = str(input.text, MAX_NOTE) ?? (shared ? said ?? shared : undefined);
  if (!text) throw new Error("nothing to save: the note's text is empty. Select some text first.");
  const url = str(input.source_url, 2000) ?? shared;
  const safeUrl = url && /^https?:\/\//i.test(url) ? url : undefined;
  const hint = str(input.hint, 10);
  const note: Note = {
    id: newId("n-"), workspace: await currentId(), user: k.user, text,
    source_url: safeUrl, source_title: str(input.source_title, 300), app: phone ? "iphone" : appOf(input.app, safeUrl),
    comment: said && text !== said ? said : undefined,
    created_at: now(), status: "unprocessed", hint: hint === "me" || hint === "team" || hint === "account" ? hint : undefined,
    key: keyPrint(k.key),
  };
  await putNote(note);
  await kv().hset(KEYS, k.key, { ...k, lastUsedAt: now(), count: (k.count ?? 0) + 1 });
  return (await noteFeedback(note)) ?? note;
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
  return (next.hint === "account" && n.hint !== "account" ? await noteFeedback(next) : undefined) ?? next;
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

// Client feedback captured as a note ("feedback: …" from the Mac or iPhone, or a selection marked
// "An account" in the extension) becomes a lesson for that account, waiting in the vault inbox.
// Gmail captures are only a subject and sender, so they never count.
export async function noteFeedback(n: Note): Promise<Note | undefined> {
  if (n.app === "gmail" || n.status !== "unprocessed") return undefined;
  const flagged = /^\s*(feedback|client( said)?)\s*:/i.test(n.text);
  if (!flagged && n.hint !== "account") return undefined;
  const ws = await loadWorkspace();
  const account = accountFor(ws, [n.source_title ?? "", n.comment ?? "", n.text].join("\n"));
  if (!flagged && !account) return undefined; // "An account" but no account named: leave it for the AI to process
  const it = await saveFeedback({ text: n.text, user: n.user, via: n.app === "mac" ? "shortcut" : "extension", account });
  if (!it) return undefined;
  const done: Note = { ...n, status: "processed", result_item_id: it.id, resolved_at: now() };
  await putNote(done);
  return done;
}
