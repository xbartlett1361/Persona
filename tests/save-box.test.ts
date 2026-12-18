// Saving files from chat: the save box card (open_save_box, uploading straight
// to Persona with a short-lived write-only token) and save_text_file. All data
// is fictional.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools, SERVER_INSTRUCTIONS } from "../lib/tools";
import { mcpHandler } from "../lib/mcp";
import { pinned, inWorkspace } from "../lib/scope";
import { makeUploadToken, readUploadToken, UPLOAD_TTL_MS } from "../lib/capture";
import { createWorkspace, setActive } from "../lib/workspaces";
import { POST as filePOST, GET as fileGET } from "../app/api/capture/file/route";
import { GET as vaultGET } from "../app/api/[secret]/vault/route";
import type { SaveData } from "../lib/cards";
import { realWs, account, at } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";
const VAULT = "https://persona.example/vault/s3cret";

type Result = { content: { text?: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<Result>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user, { vault: VAULT });
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
    return { text: r.content.map((c) => c.text ?? "").join("\n"), error: !!r.isError, data: r.structuredContent };
  };
}

async function rpc(method: string, params: Record<string, unknown>) {
  const res = await mcpHandler("xander", { vault: VAULT })(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : body);
}

async function setup() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.accounts.push(account("sparcle", "Sparcle", "Lighting retailer"));
  await writeWorkspace(ws);
}

// What the card does: a multipart POST to the endpoint with the token.
function upload(token: string, file: { name: string; type: string; body: string }, fields: Record<string, string> = {}) {
  const form = new FormData();
  form.append("file", new Blob([file.body], { type: file.type }), file.name);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return filePOST(new Request("https://persona.example/api/capture/file", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }));
}

test("open_save_box is an MCP Apps card that may connect only to this Persona", async () => {
  await setup();
  const list = await rpc("tools/list", {});
  const byName = Object.fromEntries(list.result.tools.map((t: { name: string }) => [t.name, t]));
  assert.match(byName.open_save_box._meta.ui.resourceUri, /^ui:\/\/persona\/[0-9a-f]{10}\/save\.html$/);
  assert.match(byName.save.description, /file: filename, content/, "save (what \"file\") listed");
  assert.deepEqual(byName.save_upload._meta.ui.visibility, ["app"], "the card's fallback is hidden from the model");
  const res = await rpc("resources/read", { uri: byName.open_save_box._meta.ui.resourceUri });
  const c = res.result.contents[0];
  assert.match(c.text, /data-card="save"/);
  assert.deepEqual(c._meta.ui.csp.connectDomains, ["https://persona.example"], "the Persona domain is the card's only connect domain");
  assert.equal(c._meta.ui.domain, undefined, "no custom UI domain");
  // The other cards connect nowhere.
  const review = (await rpc("resources/read", { uri: "ui://persona/review.html" })).result.contents[0];
  assert.equal(review._meta?.ui?.csp, undefined);
  assert.match(SERVER_INSTRUCTIONS, /When you make the user a file, offer to save it \(save \(what "file"\); open_save_box for PDFs and images\)\./);
});

test("the save box uploads straight to Persona with a write-only, 30-minute token", async () => {
  await setup();
  const call = tools();
  const r = await call("open_save_box", { suggested_destination: "Sparcle", note: "the signed SOW" });
  assert.equal(r.error, false);
  const d = r.data as unknown as SaveData;
  assert.equal(d.kind, "save");
  assert.equal(d.endpoint, "https://persona.example/api/capture/file");
  assert.equal(d.suggested, "account:sparcle");
  assert.equal(d.note, "the signed SOW");
  assert.ok(d.places.some((p) => p.id === "account:sparcle") && d.places[0].id === "auto");
  assert.match(d.token, /^pup_/);
  assert.ok(Math.abs(Date.parse(d.expires) - (Date.now() + UPLOAD_TTL_MS)) < 5000);
  assert.ok(!r.text.includes(d.token), "the token isn't in the text the AI reads");

  // The card's upload: a PDF named for an account, auto-filed.
  const res = await upload(d.token, { name: "Sparcle SOW.pdf", type: "application/pdf", body: "%PDF-1.4 fake" }, { note: "the signed SOW", source: "extension-link" });
  const body = await res.json();
  assert.equal(res.status, 201, body.message);
  assert.equal(body.message, "Filed to Sparcle ✓");
  const f = (await pinned(loadWorkspace)).files!.find((x) => x.id === body.id)!;
  assert.deepEqual([f.owner, f.source, f.note], ["xander", "chat-card", "the signed SOW"], "source is always chat-card for a save box");

  // It can't read anything.
  const get = await fileGET(new Request("https://persona.example/api/capture/file", { headers: { Authorization: `Bearer ${d.token}` } }));
  assert.equal(get.status, 403);
  const vault = await vaultGET(new Request("https://persona.example/api/x/vault", { headers: { Authorization: `Bearer ${d.token}` } }), { params: Promise.resolve({ secret: d.token }) });
  assert.equal(vault.status, 403);

  // Expired, tampered, or another deployment's: refused with a clear message.
  const old = makeUploadToken("xander", "main", UPLOAD_TTL_MS, Date.now() - UPLOAD_TTL_MS - 1000);
  const exp = await upload(old, { name: "x.md", type: "text/markdown", body: "# x" });
  assert.equal(exp.status, 401);
  assert.match((await exp.json()).message, /This save box has expired \(they last 30 minutes\)\. Ask your AI to open a new one\./);
  const [head, sig] = d.token.split(".");
  const forged = `${head.slice(0, -2)}AA.${sig}`;
  assert.equal(readUploadToken(forged), undefined);
  assert.equal((await upload(forged, { name: "x.md", type: "text/markdown", body: "# x" })).status, 401);
  process.env.DEMO_SECRET = "another-deployment";
  assert.equal(readUploadToken(d.token), undefined, "signed with this deployment's secret");
  process.env.DEMO_SECRET = "master-secret-for-tests";
});

test("a save box saves into the workspace it was opened in, even after a switch", async () => {
  await setup();
  const call = tools();
  const d = (await call("open_save_box", {})).data as unknown as SaveData;
  const other = await createWorkspace({ name: "Prospect", from: { empty: true } });
  await setActive(other.id);
  const res = await upload(d.token, { name: "notes.md", type: "text/markdown", body: "# Call notes" });
  assert.equal(res.status, 201);
  const id = (await res.json()).id;
  assert.ok((await inWorkspace("main", loadWorkspace)).files!.some((f) => f.id === id), "in the workspace the box was opened in");
  assert.ok(!(await inWorkspace(other.id, loadWorkspace)).files?.some((f) => f.id === id), "not in the newly active one");
});

test("save_text_file saves a Markdown file without an upload, and files it", async () => {
  await setup();
  const call = tools();
  let r = await call("save_text_file", { filename: "sparcle-pilot-plan.md", content: "# Sparcle pilot plan\n\nSparcle opens 3 stores in Q3. Sparcle's budget: 40k.", note: "v1 for Dana" });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /^Filed to Sparcle ✓/);
  assert.match(r.text, /Open it: https:\/\/persona\.example\/vault\/s3cret\?file=/);
  let f = (await pinned(loadWorkspace)).files!.find((x) => x.filename === "sparcle-pilot-plan.md")!;
  assert.deepEqual([f.source, f.mime, f.note, f.destination], ["chat-text", "text/markdown", "v1 for Dana", "account:sparcle"]);

  r = await call("save_text_file", { filename: "Discovery call guide", content: "# Discovery call guide\n\n1. Ask about budget first.", destination: "playbook" });
  assert.match(r.text, /^Filed to Playbook ✓/, "explicit place");
  assert.ok((await pinned(loadWorkspace)).files!.some((x) => x.filename === "Discovery call guide.md"), "adds .md");

  // Same name, same place → version 2.
  r = await call("save_text_file", { filename: "Discovery call guide.md", content: "# Discovery call guide\n\n1. Ask about timing first.", destination: "playbook" });
  assert.match(r.text, /^Filed to Playbook ✓ Version 2\./);

  // Unmatched → waits in the Inbox with a suggestion.
  r = await call("save_text_file", { filename: "ideas.txt", content: "random thoughts" });
  assert.match(r.text, /^Saved to Inbox ✓ Suggested:/);

  r = await call("save_text_file", { filename: "x.md", content: "# x", destination: "Sparkle Corp" });
  assert.equal(r.error, true);
  assert.match(r.text, /"Sparkle Corp" isn't a place in Persona\. Use auto, inbox, me, playbook, best, design, or one of: .*Sparcle/);
  f = (await pinned(loadWorkspace)).files!.find((x) => x.filename === "x.md")!;
  assert.equal(f, undefined);
});

test("the card's fallback (save_upload) saves through the chat app; read-only members can't save", async () => {
  await setup();
  const call = tools();
  const r = await call("save_upload", { filename: "logo.png", content_base64: Buffer.from("\x89PNG fake").toString("base64"), mime: "image/png", destination: "design" });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /^Filed to Design ✓/);

  const ws = await pinned(loadWorkspace);
  ws.members = [...ws.members.filter((m) => m.id !== "teammate"), { id: "teammate", name: "teammate", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at, readOnly: true }];
  await writeWorkspace(ws);
  const ro = tools("teammate");
  for (const [name, args] of [["open_save_box", {}], ["save_text_file", { filename: "a.md", content: "# a" }], ["save_upload", { filename: "a.md", content_base64: "IyBh" }]] as const) {
    const out = await ro(name, args);
    assert.equal(out.text, "Saving isn't available in this app. Open the vault to save.", name);
    assert.equal(out.data, undefined, `${name}: no card, no token`);
  }
});
