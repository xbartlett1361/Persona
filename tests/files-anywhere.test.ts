// Files from the Mac (Finder Quick Action, Downloads-folder prompt), the iPhone
// share sheet and email. The Downloads script is run for real (bash + curl)
// against the real /api/capture/file handler, with macOS's dialogs stubbed.
// All data is fictional.
import { legacyCall } from "../lib/tool-names";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile as execFileCb, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const execFile = promisify(execFileCb);
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { createCaptureKey } from "../lib/capture";
import { POST as filePOST } from "../app/api/capture/file/route";
import { POST as emailPOST } from "../app/api/[secret]/email-in/route";
import { POST as vaultPOST } from "../app/api/[secret]/vault/route";
import { fetchUrl, setUrlFetcher } from "../lib/fetch-url";
import { downloadsScript } from "../lib/mac-scripts";
import { realWs, account } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";
const SECRET = "master-secret-for-tests";
after(() => setUrlFetcher(fetchUrl));

async function setup() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.accounts.push(account("sparcle", "Sparcle", "Lighting retailer"));
  ws.members = ws.members.map((m) => (m.id === "teammate" ? { ...m, email: "sam@team.example" } : m));
  await writeWorkspace(ws);
  return (await createCaptureKey("xander", "Mac")).key;
}
const files = async () => (await pinned(loadWorkspace)).files ?? [];

function form(key: string, fields: Record<string, string>, file?: { name: string; type: string; body: string }) {
  const f = new FormData();
  if (file) f.append("file", new Blob([file.body], { type: file.type }), file.name);
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return filePOST(new Request("https://persona.example/api/capture/file?reply=text", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: f }));
}

test("Finder / share sheet: a note's \"to: Sparcle\" line picks the place; a shared link is fetched", async () => {
  const key = await setup();
  let res = await form(key, { note: "signed copy\nto: Sparcle", source: "mac-finder" }, { name: "SOW.pdf", type: "application/pdf", body: "%PDF-1.4 x" });
  assert.equal(res.status, 201);
  assert.equal(await res.text(), "Filed to Sparcle ✓", "one short line for the notification");
  let f = (await files()).find((x) => x.filename === "SOW.pdf")!;
  assert.deepEqual([f.destination, f.status, f.note, f.source], ["account:sparcle", "filed", "signed copy", "mac-finder"]);

  // An unknown place is left in the note, and Persona files it as usual.
  res = await form(key, { note: "to: Sparkle Corp", source: "mac-finder" }, { name: "misc.txt", type: "text/plain", body: "hello" });
  assert.equal(res.status, 201);
  f = (await files()).find((x) => x.filename === "misc.txt")!;
  assert.equal(f.note, "to: Sparkle Corp");
  assert.equal(f.status, "holding");

  // iPhone: a shared URL (JSON body, the "If Type is URL" branch, or a form field).
  setUrlFetcher((u) => fetchUrl(u, {
    lookup: async () => [{ address: "93.184.216.34" }],
    fetchImpl: (async () => new Response("# Onboarding playbook\n\nStep 1.", { headers: { "Content-Type": "text/markdown" } })) as unknown as typeof fetch,
  }));
  res = await form(key, { url: "https://files.example.com/onboarding-playbook.md", note: "", source: "ios-share" });
  assert.equal(res.status, 201, await res.clone().text());
  f = (await files()).find((x) => x.filename === "onboarding-playbook.md")!;
  assert.deepEqual([f.destination, f.source, f.source_url], ["playbook", "ios-share", "https://files.example.com/onboarding-playbook.md"]);
});

test("email-in: each attachment is saved; the text is the note; \"to: Sparcle\" sets the place; no lessons", async () => {
  await setup();
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  const post = (body: unknown) => emailPOST(new Request("https://persona.example/api/x/email-in", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ secret: SECRET }) });
  let res = await post({
    FromFull: { Email: "Sam@team.example", Name: "Sam" }, Subject: "Fwd: Q3 docs",
    TextBody: "Final versions from the call.\nto: Sparcle\n\n-- \nSam",
    Attachments: [
      { Name: "Sparcle pricing.pdf", Content: b64("%PDF-1.4 pricing"), ContentType: "application/pdf", ContentLength: 16 },
      { Name: "rollout notes.md", Content: b64("# Rollout\n\nThree stores."), ContentType: "text/markdown" },
      { Name: "logo.png", Content: b64("png"), ContentType: "image/png", ContentID: "ii_logo" },
    ],
  });
  let body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.files, 2, "the signature logo (inline image) is skipped");
  const fs1 = await files();
  for (const name of ["Sparcle pricing.pdf", "rollout notes.md"]) {
    const f = fs1.find((x) => x.filename === name)!;
    assert.deepEqual([f.destination, f.status, f.source, f.owner, f.note], ["account:sparcle", "filed", "email-in", "teammate", "Final versions from the call."], name);
  }
  assert.ok(!fs1.some((x) => x.filename === "logo.png"));
  assert.equal((await pinned(loadWorkspace)).items.filter((i) => i.status === "pending").length, 0, "attachments don't turn the text into lessons");

  // Unknown place: saved anyway (filed by the rules or held), with a line saying so.
  res = await post({ From: "someone@else.example", Subject: "to: Sparkle Corp", TextBody: "", Attachments: [{ Name: "a.txt", Content: b64("hi"), ContentType: "text/plain" }] });
  body = await res.json();
  const a = (await files()).find((x) => x.filename === "a.txt")!;
  assert.match(a.note ?? "", /\(to: Sparkle Corp isn't a place in Persona\)/);
  assert.equal(a.owner, "inbox", "unknown sender → the team inbox (anyone can file it)");

  // No attachments: still lessons, as before.
  res = await post({ From: "sam@team.example", Subject: "Lessons", TextBody: "- Lead with the pilot price\n- One ask per email" });
  assert.equal((await res.json()).pending, 2);
});

test("Mac Downloads prompt: the script asks, uploads with curl, and shows Persona's answer", async () => {
  const key = await setup();
  // Persona, over HTTP, answered by the real route.
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await filePOST(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const dir = mkdtempSync(join(tmpdir(), "persona-mac-"));
    const script = join(dir, "save.sh");
    writeFileSync(script, downloadsScript(`http://127.0.0.1:${port}/api/capture/file`, key));
    // macOS's osascript, stubbed: the dialog answers $CHOICE, the note dialog $NOTE; notifications are logged.
    const bin = join(dir, "bin");
    execFileSync("mkdir", ["-p", bin]);
    writeFileSync(join(bin, "osascript"), `#!/bin/bash
in=$(cat)
if printf '%s' "$in" | grep -q 'display notification'; then printf '%s\\n' "$2" >> "$NOTIFY"; exit 0; fi
if printf '%s' "$in" | grep -q 'default answer'; then printf '%s' "$NOTE"; exit 0; fi
printf '%s' "$CHOICE"
`);
    chmodSync(join(bin, "osascript"), 0o755);
    const notify = join(dir, "notify.log");
    // Async, so this process's HTTP server can answer curl.
    const run = (choice: string, note: string, ...paths: string[]) =>
      execFile("bash", [script, ...paths], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CHOICE: choice, NOTE: note, NOTIFY: notify }, encoding: "utf8", timeout: 30_000 });
    const write = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, body); return p; };

    await run("Save", "", write("Sparcle, final proposal.pdf", "%PDF-1.4 proposal"));
    let f = (await files()).find((x) => x.filename === "Sparcle, final proposal.pdf");
    assert.ok(f, "saved (a comma in the name is fine)");
    assert.deepEqual([f!.source, f!.destination], ["mac-downloads", "account:sparcle"]);
    assert.match(readFileSync(notify, "utf8"), /^Filed to Sparcle ✓/m);

    await run("Add note", "for new reps\nto: playbook", write("call guide.MD", "# Call guide"));
    f = (await files()).find((x) => x.filename === "call guide.MD");
    assert.deepEqual([f!.destination, f!.note], ["playbook", "for new reps"]);

    const before = (await files()).length;
    await run("Skip", "", write("skip me.pdf", "%PDF-1.4"));
    await run("Save", "", write("photos.zip", "PK"));
    assert.equal((await files()).length, before, "Skip and non-documents save nothing");
    assert.ok(existsSync(notify));

    // A revoked or wrong key: the notification says so.
    writeFileSync(script, downloadsScript(`http://127.0.0.1:${port}/api/capture/file`, "pcap_" + "x".repeat(32)));
    await run("Save", "", write("x.pdf", "%PDF-1.4"));
    assert.match(readFileSync(notify, "utf8").trim().split("\n").pop()!, /^Key not connected\. Open Persona → Capture → Connect\.$/);
  } finally {
    server.close();
  }
});

test("install links: only iCloud shortcut links are kept", async () => {
  await setup();
  const post = (body: unknown) => vaultPOST(new Request("https://persona.example/api/x/vault", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ secret: SECRET }) });
  let res = await post({ action: "shortcuts", ios: "https://evil.example/shortcuts/abc" });
  assert.equal(res.ok, false);
  assert.match((await res.json()).error, /isn't an iCloud shortcut link/);
  assert.equal((await pinned(loadWorkspace)).config.shortcutLinks, undefined, "nothing kept");
  res = await post({ action: "shortcuts", ios: "https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef" });
  assert.equal(res.status, 200);
  assert.equal((await pinned(loadWorkspace)).config.shortcutLinks?.ios, "https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef");
});

test("team-inbox files (unknown senders) can be read and filed by anyone; other people's waiting files can't", async () => {
  await setup();
  const { registerTools } = await import("../lib/tools");
  const tools = (user: string) => {
    const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text?: string }[]; isError?: boolean }>> = {};
    registerTools({ registerTool: (n: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[n] = cb; } } as never, user, {});
    return async (name: string, args: Record<string, unknown>) => {
      const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
      return { text: r.content.map((c) => c.text ?? "").join("\n"), error: !!r.isError };
    };
  };
  const { saveFile } = await import("../lib/files");
  const team = await pinned(() => saveFile({ filename: "from-outside.txt", bytes: new TextEncoder().encode("hello"), owner: "inbox", source: "email-in", destination: "inbox" }));
  const own = await pinned(() => saveFile({ filename: "xander-only.txt", bytes: new TextEncoder().encode("mine"), owner: "xander", source: "vault-upload", destination: "inbox" }));
  const sam = tools("teammate");
  assert.match((await sam("list_notes", {})).text, /from-outside\.txt/);
  assert.doesNotMatch((await sam("list_notes", {})).text, /xander-only\.txt/);
  assert.equal((await sam("read_file", { file_id: own.file.id })).error, true);
  assert.equal((await sam("file_to", { file_id: own.file.id, destination: "me" })).error, true, "can't take someone else's waiting file");
  const r = await sam("file_to", { file_id: team.file.id, destination: "me" });
  assert.match(r.text, /^Filed from-outside\.txt in You → My files/);
  const f = (await files()).find((x) => x.id === team.file.id)!;
  assert.equal(f.owner, "teammate", "filed under Me → it's theirs now");
});
