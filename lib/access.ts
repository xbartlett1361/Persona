// Who a request is, and which ONE workspace it may touch.
//
//   - The master secret (DEMO_SECRET): the owner. It follows the workspace marked active on /admin
//     (My workspace, Demo, or a prospect demo), never a workspace made for someone else.
//   - A workspace secret (pw_…): made by "Create workspace for…" on /admin. It opens that workspace
//     and nothing else, in every URL the master secret works in except /admin.
//   - "me" plus the session cookie: set by a one-time invite link (/join/…), so the vault opens
//     without a secret in the address bar.
//
// Every route resolves the secret first and runs inside that workspace (inWorkspace), so a request
// can never read or write another workspace's keys. Lookups are by SHA-256 of the secret, token or
// cookie: the auth hash never holds them in plain text.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, createHash } from "node:crypto";
import { kv } from "./kv";
import { activeId, inWorkspace, MAIN } from "./scope";
import { isValidSecret, cleanSecret, decodeSegment, WRONG_SECRET } from "./util";

export type Access = { ws: string; owner: boolean; via: "master" | "secret" | "session" };

const AUTH = "persona:auth"; // field -> AuthEntry. k:<sha(secret)>, s:<sha(session)>, i:<sha(invite)>
export type AuthEntry = { ws: string; kind: "secret" | "session" | "invite"; at: string; exp?: string; user?: string };

export const SESSION_COOKIE = "persona_session";
export const ME = "me"; // /vault/me, /api/me/vault: the session cookie says which workspace
export const INVITE_DAYS = 7;
export const SESSION_DAYS = 180;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const token = (prefix: string, bytes = 24) => `${prefix}${randomBytes(bytes).toString("base64url").slice(0, 32)}`;
const isWsSecret = (s: string) => /^pw_[A-Za-z0-9_-]{32}$/.test(s);
const live = (e: AuthEntry | null | undefined, at = Date.now()) => !!e && (!e.exp || Date.parse(e.exp) > at);

// Workspaces made for someone else (they have a guest). Imported lazily to avoid a cycle with workspaces.ts.
async function guestOf(ws: string): Promise<string | undefined> {
  const { getWorkspace } = await import("./workspaces");
  return (await getWorkspace(ws))?.guest;
}
async function exists(ws: string): Promise<boolean> {
  const { getWorkspace } = await import("./workspaces");
  return !!(await getWorkspace(ws));
}

// The cookie, from a request (route handlers) or from next/headers (pages). Never throws.
export async function sessionToken(req?: Request): Promise<string | undefined> {
  if (req) {
    const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : undefined;
  }
  try {
    const { cookies } = await import("next/headers");
    return (await cookies()).get(SESSION_COOKIE)?.value;
  } catch {
    return undefined; // outside a request (tests)
  }
}

export async function resolveAccess(segment: string, req?: Request): Promise<Access | null> {
  const s = cleanSecret(decodeSegment(segment ?? ""));
  if (!s) return null;
  if (isValidSecret(s)) {
    const active = await activeId();
    // The owner's links never land in someone else's workspace, even if it was marked active somehow.
    const ws = active === MAIN || !(await guestOf(active).catch(() => undefined)) ? active : MAIN;
    return { ws, owner: true, via: "master" };
  }
  if (s === ME) {
    const t = await sessionToken(req);
    if (!t || !/^ps_[A-Za-z0-9_-]{32}$/.test(t)) return null;
    const e = await kv().hget<AuthEntry>(AUTH, `s:${sha(t)}`);
    return live(e) && e!.kind === "session" && (await exists(e!.ws)) ? { ws: e!.ws, owner: false, via: "session" } : null;
  }
  if (!isWsSecret(s)) return null;
  const e = await kv().hget<AuthEntry>(AUTH, `k:${sha(s)}`);
  return live(e) && e!.kind === "secret" && (await exists(e!.ws)) ? { ws: e!.ws, owner: false, via: "secret" } : null;
}

// Run fn inside the one workspace this secret opens, or answer with deny().
const als = new AsyncLocalStorage<Access>();
export async function scoped<T>(segment: string, fn: (a: Access) => Promise<T>, deny: () => T | Promise<T>, req?: Request): Promise<T> {
  const a = await resolveAccess(segment, req);
  if (!a) return deny();
  return als.run(a, () => inWorkspace(a.ws, () => fn(a)));
}
export const currentAccess = () => als.getStore();

// ---------- creating and removing credentials (admin only) ----------

export async function newWorkspaceSecret(ws: string): Promise<string> {
  const s = token("pw_");
  await kv().hset(AUTH, `k:${sha(s)}`, { ws, kind: "secret", at: new Date().toISOString() } satisfies AuthEntry);
  return s;
}

// A one-time link: opening it (and pressing the button) sets the session cookie once, then the link is spent.
export async function newInvite(ws: string, user: string, days = INVITE_DAYS): Promise<string> {
  const t = token("pi_");
  await kv().hset(AUTH, `i:${sha(t)}`, { ws, user, kind: "invite", at: new Date().toISOString(), exp: new Date(Date.now() + days * 86_400_000).toISOString() } satisfies AuthEntry);
  return t;
}
export async function peekInvite(t: string): Promise<AuthEntry | undefined> {
  if (!/^pi_[A-Za-z0-9_-]{32}$/.test(t ?? "")) return undefined;
  const e = await kv().hget<AuthEntry>(AUTH, `i:${sha(t)}`);
  return live(e) && e!.kind === "invite" && (await exists(e!.ws)) ? e! : undefined;
}
// Spend the invite and start a session. Returns the session token for the cookie.
export async function redeemInvite(t: string): Promise<{ ws: string; user?: string; session: string } | undefined> {
  const e = await peekInvite(t);
  if (!e) return undefined;
  await kv().hdel(AUTH, `i:${sha(t)}`);
  const session = token("ps_");
  await kv().hset(AUTH, `s:${sha(session)}`, { ws: e.ws, user: e.user, kind: "session", at: new Date().toISOString(), exp: new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString() } satisfies AuthEntry);
  return { ws: e.ws, user: e.user, session };
}

// Every credential for a workspace (deleting it removes them all).
export async function authFor(ws: string): Promise<string[]> {
  return Object.entries(await kv().hgetall<AuthEntry>(AUTH)).filter(([, e]) => e?.ws === ws).map(([f]) => f);
}
export async function revokeAll(ws: string): Promise<number> {
  const fields = await authFor(ws);
  for (const f of fields) await kv().hdel(AUTH, f);
  return fields.length;
}

// The answer every secret route gives when the secret opens nothing.
export const denied = () => Response.json({ error: WRONG_SECRET }, { status: 403 });

// Pages: who this is, and the secret the page's links and API calls should carry. "me" (the session
// cookie) becomes that workspace's own secret, so connector links shown on the page work in a chat app.
// user: whose name the page starts with (the owner's own pages: xander; a workspace made for someone: them).
export async function pageAccess(segment: string): Promise<{ access: Access; secret: string; user: string } | null> {
  const a = await resolveAccess(segment).catch(() => null);
  if (!a) return null;
  const { getWorkspace } = await import("./workspaces");
  const meta = await getWorkspace(a.ws).catch(() => undefined);
  const user = (!a.owner && meta?.guest) || "xander";
  if (a.via !== "session") return { access: a, secret: cleanSecret(decodeSegment(segment)), user };
  return meta?.secret ? { access: a, secret: meta.secret, user } : null;
}
