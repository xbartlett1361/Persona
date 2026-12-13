// Optional: import recent sent emails (Gmail) and Google Docs (Drive), read-only.
// Off unless GOOGLE_IMPORT=on and GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set.
// The access token is used once for the import and never stored.
import { kv } from "./kv";
import { currentPrefix } from "./scope";
import { newId } from "./util";
import type { Doc } from "./extract";

export const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/drive.readonly"];
const SENT_EMAILS = 40;
const DRIVE_DOCS = 15;

export const googleEnabled = () =>
  /^(on|1|true|yes)$/i.test(process.env.GOOGLE_IMPORT ?? "") && !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;

export const redirectUri = (origin: string) => process.env.GOOGLE_REDIRECT_URI || `${origin}/api/google/callback`;

type State = { secret: string; user: string; origin: string };

export async function startUrl(origin: string, secret: string, user: string): Promise<string> {
  const state = newId("g-");
  await kv().set(`persona:v2:oauth:${state}`, { secret, user, origin } satisfies State);
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(origin), response_type: "code",
    scope: SCOPES.join(" "), access_type: "online", prompt: "consent", include_granted_scopes: "true", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

// Callback: check the state, swap the code for a token, pull the files, park them
// for the onboarding page to pick up. Returns where to send the browser.
export async function finishImport(code: string, stateId: string): Promise<string> {
  const key = `persona:v2:oauth:${stateId}`;
  const st = await kv().get<State>(key);
  if (!st) throw new Error("this Google sign-in link expired or was already used. Start again from the onboarding page.");
  await kv().del(key);
  const tok = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(st.origin), grant_type: "authorization_code",
    }),
  }).then((r) => r.json() as Promise<{ access_token?: string; error_description?: string; error?: string }>);
  if (!tok.access_token) throw new Error(`Google didn't give access: ${tok.error_description ?? tok.error ?? "unknown error"}`);
  const docs = [...(await sentEmails(tok.access_token)), ...(await driveDocs(tok.access_token))];
  const id = newId("imp-");
  await kv().set(`${await currentPrefix()}:import:${id}`, docs); // inside the workspace, so deleting it removes these too
  return `/start/${encodeURIComponent(st.secret)}?user=${encodeURIComponent(st.user)}&import=${id}`;
}

export async function takeImport(id: string): Promise<Doc[]> {
  const key = `${await currentPrefix()}:import:${id}`;
  const docs = await kv().get<Doc[]>(key);
  if (!docs) throw new Error("that Google import is gone (each import can be used once). Connect Google again.");
  await kv().del(key);
  return docs;
}

async function g<T>(token: string, url: string): Promise<T> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google API ${r.status} for ${new URL(url).pathname}`);
  return r.json() as Promise<T>;
}

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
function plain(p: Part): string {
  if (p.mimeType === "text/plain" && p.body?.data) return b64(p.body.data);
  for (const c of p.parts ?? []) { const t = plain(c); if (t) return t; }
  return "";
}

async function sentEmails(token: string): Promise<Doc[]> {
  const list = await g<{ messages?: { id: string }[] }>(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent("in:sent")}&maxResults=${SENT_EMAILS}`);
  const out: Doc[] = [];
  for (const m of list.messages ?? []) {
    const msg = await g<{ payload: Part }>(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`);
    const h = (n: string) => msg.payload.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
    // Only the part above the quoted reply: that's what the user wrote.
    const body = plain(msg.payload).split(/\r?\nOn .{5,120} wrote:\r?\n/)[0].trim();
    if (body) out.push({ name: `Sent email: ${h("subject")}`, kind: "email", text: `To: ${h("to")}\nDate: ${h("date")}\nSubject: ${h("subject")}\n\n${body}` });
  }
  return out;
}

async function driveDocs(token: string): Promise<Doc[]> {
  const q = "'me' in owners and mimeType='application/vnd.google-apps.document' and trashed=false";
  const list = await g<{ files?: { id: string; name: string }[] }>(token, `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=modifiedTime%20desc&pageSize=${DRIVE_DOCS}&fields=files(id,name)`);
  const out: Doc[] = [];
  for (const f of list.files ?? []) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/plain`, { headers: { Authorization: `Bearer ${token}` } });
    if (r.ok) out.push({ name: f.name, kind: "document", text: await r.text() });
  }
  return out;
}
