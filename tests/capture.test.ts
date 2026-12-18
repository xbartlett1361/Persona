// v3 Phase 4: captured notes. Capture keys are write-only; notes show in
// get_context (at most 5) until resolved. All data is fictional.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools } from "../lib/tools";
import { pinned } from "../lib/scope";
import { createCaptureKey, revokeCaptureKey } from "../lib/capture";
import { POST as capturePOST, GET as captureGET } from "../app/api/capture/route";
import { GET as vaultGET } from "../app/api/[secret]/vault/route";
import { GET as contextGET } from "../app/api/[secret]/context/route";
import { POST as mcpPOST } from "../app/api/[secret]/[user]/mcp/route";
import { realWs, spec } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";

function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  registerTools({ registerTool: (n: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[n] = cb; } } as never, user);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
    return { text: r.content[0].text, error: !!r.isError };
  };
}

const capture = (key: string | null, body: unknown, type = "application/json", q = "") =>
  capturePOST(new Request(`http://localhost/api/capture${q}`, {
    method: "POST",
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": type },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));

async function setup() {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
}

test("a capture key adds notes (JSON or plain text) and nothing else", async () => {
  await setup();
  const k = await createCaptureKey("xander", "Laptop");
  const r1 = await capture(k.key, { text: "Prospects reply more when the subject names their city", source_url: "https://www.linkedin.com/feed/update/1", source_title: "A post", app: "linkedin", hint: "team" });
  assert.equal(r1.status, 201);
  const j = await r1.json();
  assert.equal(j.ok, true);
  assert.equal(j.message, "Saved to Inbox ✓");
  const r2 = await capture(k.key, "Plain text from the Mac", "text/plain", "?reply=text");
  assert.equal(r2.status, 201);
  assert.equal(await r2.text(), "Saved to Inbox ✓");
  const notes = (await loadWorkspace()).notes!;
  assert.equal(notes.length, 2);
  const li = notes.find((n) => n.app === "linkedin")!;
  assert.equal(li.user, "xander");
  assert.equal(li.status, "unprocessed");
  assert.equal(li.hint, "team");
  assert.equal(li.source_title, "A post");
  assert.ok(!JSON.stringify(notes).includes(k.key), "the key itself is never stored on a note");
  assert.equal(notes.find((n) => n.text === "Plain text from the Mac")!.app, "browser");
});

test("a capture key gets 401 when invalid or revoked, and 403 on every read or vault endpoint", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const bad = await capture("pcap_not-a-real-key-000000000000", { text: "x" });
  assert.equal(bad.status, 401);
  assert.equal((await bad.json()).message, "Key not connected. Open Persona → Capture → Connect.");
  assert.equal((await capture(null, { text: "x" })).status, 401);
  const shortcut = await capture("pcap_nope-nope-nope-nope-nope-nope", { text: "x" }, "application/json", "?reply=text");
  assert.equal(await shortcut.text(), "Key not connected. Open Persona → Capture → Connect.", "the notification says the fix in plain words");

  // Reads: 403 on the capture endpoint, and the key never works as the vault secret.
  const get = await captureGET(new Request("http://localhost/api/capture", { headers: { Authorization: `Bearer ${k.key}` } }));
  assert.equal(get.status, 403);
  const params = (secret: string) => ({ params: Promise.resolve({ secret }) });
  assert.equal((await vaultGET(new Request(`http://localhost/api/${k.key}/vault`, { headers: { Authorization: `Bearer ${k.key}` } }), params(k.key))).status, 403);
  assert.equal((await contextGET(new Request(`http://localhost/api/${k.key}/context?user=xander`, { headers: { Authorization: `Bearer ${k.key}` } }), params(k.key))).status, 403);
  const mcp = await mcpPOST(new Request(`http://localhost/api/${k.key}/xander/mcp`, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${k.key}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_context", arguments: { task: "x" } } }),
  }), { params: Promise.resolve({ secret: k.key, user: "xander" }) });
  assert.equal(mcp.status, 403, "MCP refuses a capture key");

  await revokeCaptureKey(k.key);
  assert.equal((await capture(k.key, { text: "after revoke" })).status, 401);
  assert.equal((await loadWorkspace()).notes!.length, 0);
});

test("the popup can comment on or hint its own last capture, never anyone else's", async () => {
  await setup();
  const mine = await createCaptureKey("xander");
  const other = await createCaptureKey("teammate");
  const { id } = await (await capture(mine.key, { text: "Note one" })).json();
  const ok = await capture(mine.key, { id, comment: "Use this for Acme", hint: "account" });
  assert.equal(ok.status, 200);
  const n = (await loadWorkspace()).notes!.find((x) => x.id === id)!;
  assert.equal(n.comment, "Use this for Acme");
  assert.equal(n.hint, "account");
  const no = await capture(other.key, { id, comment: "hijack" });
  assert.equal(no.status, 400);
  assert.equal((await loadWorkspace()).notes!.find((x) => x.id === id)!.comment, "Use this for Acme");
});

test("unprocessed notes appear in get_context (at most 5, truncated) and a resolved note disappears", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const long = "A very long captured note. ".repeat(30);
  for (let i = 1; i <= 6; i++) await capture(k.key, { text: i === 6 ? long : `Note number ${i}` });
  const t = await createCaptureKey("teammate");
  await capture(t.key, { text: "Teammate's own note" });

  const call = tools("xander");
  const ctx = await call("get_context", { task: "Write a cold email" });
  assert.match(ctx.text, /6 unprocessed notes\. After this task, offer to process them with persona-process-notes\./);
  const block = ctx.text.slice(ctx.text.indexOf("## Captured notes"));
  assert.equal(block.split("\n").filter((l) => l.startsWith("- ")).length, 5, "at most 5 shown");
  assert.ok(!block.includes("Note number 1"), "the oldest is left out");
  assert.ok(block.includes("…"), "long notes are truncated");
  assert.ok(!block.includes("Teammate's own note"), "only this person's notes");

  const list = await call("list_notes", {});
  assert.match(list.text, /6 unprocessed notes for xander/);
  const id = list.text.match(/id (n-\S+) · browser/)![1];
  const lesson = await call("save_lesson", { spec: spec(), rule: "Name their city in the subject line", scope: "team" });
  const lessonId = lesson.text.match(/\(id (l-[^)]+)\)/)![1];
  const res = await call("resolve_note", { id, status: "processed", result_item_id: lessonId });
  assert.match(res.text, /marked processed \(became l-/);
  for (let i = 0; i < 6; i++) {
    const open = (await loadWorkspace()).notes!.filter((n) => n.user === "xander" && n.status === "unprocessed");
    if (!open.length) break;
    await call("resolve_note", { id: open[0].id, status: "dismissed" });
  }
  const after = await call("get_context", { task: "Write a cold email" });
  assert.doesNotMatch(after.text, /Captured notes/);
  assert.equal((await loadWorkspace()).notes!.find((n) => n.id === id)!.result_item_id, lessonId);
});

test("read-only teammate can list notes but not resolve them", async () => {
  await setup();
  const ws = await loadWorkspace();
  ws.members = ws.members.map((m) => (m.id === "teammate" ? { ...m, readOnly: true } : m));
  await writeWorkspace(ws);
  const k = await createCaptureKey("teammate");
  const { id } = await (await capture(k.key, { text: "From ChatGPT side" })).json();
  const call = tools("teammate");
  assert.match((await call("list_notes", {})).text, /From ChatGPT side/);
  assert.equal((await call("resolve_note", { id, status: "dismissed" })).text, "Saving isn't available in this app. Open the vault to save.");
});
