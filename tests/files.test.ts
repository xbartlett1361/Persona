// Files: saving from anywhere, text twins, auto-filing, versions, the holding
// space, privacy and deletion. Storage is the in-memory database (no Vercel
// Blob in tests). All data is fictional.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { MemoryKV, useKV, kv } from "../lib/kv";
import { loadWorkspace, writeWorkspace, saveAsDemoStart, resetToDemoStart } from "../lib/repo";
import { registerTools } from "../lib/tools";
import { pinned, inWorkspace, prefixOf } from "../lib/scope";
import { createCaptureKey } from "../lib/capture";
import { classifyFile, parseDestination, destinationLine } from "../lib/files-shared";
import { htmlText, pptxText, textTwin } from "../lib/twin";
import { saveFile } from "../lib/files";
import { createWorkspace, deleteWorkspace, setActive } from "../lib/workspaces";
import { POST as filePOST, GET as fileGET } from "../app/api/capture/file/route";
import { POST as vaultFilesPOST } from "../app/api/[secret]/files/route";
import { GET as rawGET } from "../app/api/[secret]/files/[id]/route";
import { GET as vaultGET, POST as vaultPOST } from "../app/api/[secret]/vault/route";
import { reviewData, reviewText } from "../lib/cards";
import { realWs, account } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";
const SECRET = "master-secret-for-tests";

// A real one-page PDF with a line of text (enough for pdf.js to read).
function pdf(text: string): Uint8Array {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "", // contents, below
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 12 Tf 20 150 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return strToU8(out);
}

function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { type: string; text?: string; data?: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }>> = {};
  const reg = (n: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[n] = cb; };
  registerTools({ registerTool: reg } as never, user, { vault: "https://persona.example/vault/S" });
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
    return { text: r.content.map((c) => c.text ?? "").join("\n"), error: !!r.isError, content: r.content };
  };
}

async function setup() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.accounts.push(account("sparcle", "Sparcle", "Lighting retailer"), account("northwind-dental", "Northwind Dental", "Dental group"));
  await writeWorkspace(ws);
}

const multipart = (key: string | null, fields: Record<string, string>, file?: { name: string; type: string; bytes: Uint8Array }, q = "") => {
  const form = new FormData();
  if (file) form.append("file", new Blob([file.bytes as BlobPart], { type: file.type }), file.name);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return filePOST(new Request(`http://localhost/api/capture/file${q}`, { method: "POST", headers: key ? { Authorization: `Bearer ${key}` } : {}, body: form }));
};
const json = (key: string, body: unknown) =>
  filePOST(new Request("http://localhost/api/capture/file", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const ctx = { params: Promise.resolve({ secret: SECRET }) };
const vault = async (body: object) => (await vaultPOST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), ctx)).json();

test("rules: DESIGN.md → Design, account names → that account, guides → playbook, the rest waits with a suggestion", () => {
  const ws = { accounts: [account("sparcle", "Sparcle"), account("northwind-dental", "Northwind Dental")] };
  assert.equal(classifyFile(ws, { filename: "DESIGN.md" }).destination, "design");
  assert.ok(classifyFile(ws, { filename: "DESIGN.md" }).confidence >= 0.9);
  assert.equal(classifyFile(ws, { filename: "brand-guidelines.pdf" }).destination, "design");
  const p = classifyFile(ws, { filename: "Sparcle proposal v3.pdf" });
  assert.equal(p.destination, "account:sparcle");
  assert.equal(p.role, "deliverable");
  assert.equal(p.best_candidate, true);
  assert.equal(classifyFile(ws, { filename: "call notes.md", note: "research on Northwind Dental" }).role, "research");
  assert.equal(classifyFile(ws, { filename: "q3.pdf", text: "Sparcle wants more stores. Sparcle has 40 staff." }).destination, "account:sparcle");
  assert.ok(classifyFile(ws, { filename: "q3.pdf", text: "Sparcle once." }).confidence < 0.7, "one mention isn't enough to auto-file");
  assert.ok(classifyFile(ws, { filename: "Sparcle vs Northwind Dental.pdf" }).confidence < 0.7, "two accounts: ask, don't guess");
  assert.equal(classifyFile(ws, { filename: "GTM guide.docx" }).destination, "playbook");
  assert.equal(classifyFile(ws, { filename: "cold email SOP.md" }).destination, "playbook");
  const loose = classifyFile(ws, { filename: "IMG_2041.png", image: true });
  assert.equal(loose.destination, "me");
  assert.ok(loose.confidence < 0.7);
  assert.equal(parseDestination(ws, "to: Sparcle"), "account:sparcle");
  assert.equal(parseDestination(ws, "team best work"), "best");
  assert.equal(parseDestination(ws, "northwind"), "account:northwind-dental");
  assert.equal(parseDestination(ws, "nobody"), undefined);
  assert.equal(destinationLine("Hi,\nto: Sparcle\nthanks"), "Sparcle");
});

test("text twins: PDF, DOCX, PPTX, HTML and MD become text; images don't", async () => {
  assert.match((await textTwin("a.pdf", "application/pdf", pdf("Hello from page one"))).text, /Hello from page one/);
  const docx = zipSync({ "word/document.xml": strToU8('<w:document><w:body><w:p><w:r><w:t>Scope &amp; price</w:t></w:r></w:p></w:body></w:document>') });
  assert.match((await textTwin("a.docx", "", docx)).text, /Scope & price/);
  const pptx = zipSync({ "ppt/slides/slide2.xml": strToU8("<a:p><a:t>Second</a:t></a:p>"), "ppt/slides/slide1.xml": strToU8("<a:p><a:t>First</a:t></a:p>") });
  assert.equal(pptxText(pptx), "## Slide 1\nFirst\n\n## Slide 2\nSecond");
  const html = htmlText("<html><head><title>GTM guide</title><style>x{}</style></head><body><nav>menu</nav><h1>Steps</h1><p>Call first</p><script>alert(1)</script></body></html>");
  assert.match(html, /# GTM guide/);
  assert.match(html, /Call first/);
  assert.doesNotMatch(html, /alert|menu/);
  assert.equal((await textTwin("a.md", "text/markdown", strToU8("# Hi"))).text, "# Hi");
  assert.equal((await textTwin("a.png", "image/png", new Uint8Array([137, 80, 78, 71]))).text, "");
});

test("a GitHub DESIGN.md saved with a capture key lands in Team → Design", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const r = await multipart(k.key, { source: "extension-link", source_url: "https://github.com/acme/site/blob/main/DESIGN.md" },
    { name: "DESIGN.md", type: "text/markdown", bytes: strToU8("# Design system\n\nColours: ink and paper.") });
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.message, "Filed to Design ✓");
  const f = (await loadWorkspace()).files![0];
  assert.equal(f.destination, "design");
  assert.equal(f.status, "filed");
  assert.equal(f.auto?.by, "rules");
  assert.equal(f.owner, "xander");
  assert.equal(f.source, "extension-link");
});

test("a PDF named for an account goes to its Files; the vault stores its thumbnail", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const r = await multipart(k.key, { source: "mac-finder" }, { name: "Sparcle growth plan.pdf", type: "application/pdf", bytes: pdf("Growth plan for Sparcle") });
  const j = await r.json();
  assert.equal(r.status, 201, j.message);
  const f = (await loadWorkspace()).files![0];
  assert.equal(f.destination, "account:sparcle");
  assert.equal(f.role, "deliverable");
  assert.equal(f.best_candidate, true, "plans are Best work candidates");
  assert.match(f.excerpt ?? "", /Growth plan for Sparcle/);
  // The vault draws page 1 with pdf.js and stores it; the viewer serves it back.
  const thumb = `data:image/jpeg;base64,${Buffer.from("fake-jpeg").toString("base64")}`;
  assert.deepEqual(await vault({ action: "file.thumb", id: f.id, dataUrl: thumb }), { ok: true });
  assert.equal((await loadWorkspace()).files![0].thumb, true);
  const t = await rawGET(new Request(`http://localhost/x?thumb=1`), { params: Promise.resolve({ secret: SECRET, id: f.id }) });
  assert.equal(t.headers.get("content-type"), "image/jpeg");
  assert.equal(Buffer.from(await t.arrayBuffer()).toString(), "fake-jpeg");
  assert.equal((await vault({ action: "file.thumb", id: f.id, dataUrl: "javascript:alert(1)" })).error !== undefined, true);
  // The original comes back inline (PDF) for the viewer.
  const raw = await rawGET(new Request("http://localhost/x"), { params: Promise.resolve({ secret: SECRET, id: f.id }) });
  assert.equal(raw.headers.get("content-type"), "application/pdf");
  assert.match(raw.headers.get("content-disposition") ?? "", /^inline/);
});

test("an unmatched file waits in the Inbox with a suggestion; Accept files it; Undo un-files an auto-filed one", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const r = await multipart(k.key, { note: "random screenshot" }, { name: "IMG_2041.png", type: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) });
  const j = await r.json();
  assert.equal(j.message, "Saved to Inbox ✓ Suggested: My files.");
  assert.ok(j.message.split(/\s+/).length <= 12);
  let f = (await loadWorkspace()).files![0];
  assert.equal(f.status, "holding");
  assert.equal(f.suggestion?.destination, "me");
  await vault({ action: "file.accept", id: f.id });
  f = (await loadWorkspace()).files![0];
  assert.equal(f.status, "filed");
  assert.equal(f.destination, "me");
  assert.equal(f.suggestion, undefined);
  // Change: Move to… an account.
  await vault({ action: "file.move", id: f.id, destination: "Northwind Dental" });
  assert.equal((await loadWorkspace()).files![0].destination, "account:northwind-dental");
  // Undo an auto-filed file: back to holding, with where it was as the suggestion.
  const s = await pinned(() => saveFile({ filename: "DESIGN.md", bytes: strToU8("# Design"), owner: "xander", source: "vault-upload" }));
  assert.ok(s.file.auto);
  await vault({ action: "file.undo", id: s.file.id });
  const u = (await loadWorkspace()).files!.find((x) => x.id === s.file.id)!;
  assert.equal(u.status, "holding");
  assert.equal(u.suggestion?.destination, "design");
  assert.equal(u.auto, undefined);
});

test("saving the same URL (or the same name to the same place) again makes version 2, not a duplicate", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const url = "https://docs.google.com/document/d/abc/edit";
  await multipart(k.key, { source: "extension-link", source_url: url }, { name: "GTM guide.txt", type: "text/plain", bytes: strToU8("v1 text") });
  const r = await multipart(k.key, { source: "extension-link", source_url: url }, { name: "GTM guide.txt", type: "text/plain", bytes: strToU8("v2 text, longer") });
  assert.equal((await r.json()).message, "Filed to Playbook ✓ Version 2.");
  let files = (await loadWorkspace()).files!;
  assert.equal(files.length, 1);
  assert.equal(files[0].version, 2);
  assert.equal(files[0].versions.length, 1);
  assert.equal(files[0].excerpt, "v2 text, longer");
  const old = await rawGET(new Request("http://localhost/x?v=1"), { params: Promise.resolve({ secret: SECRET, id: files[0].id }) });
  assert.equal(await old.text(), "v1 text");
  // Same name, same explicit place → version; same name, another place → a separate file.
  await pinned(() => saveFile({ filename: "notes.md", bytes: strToU8("a"), owner: "xander", source: "vault-upload", destination: "me" }));
  await pinned(() => saveFile({ filename: "notes.md", bytes: strToU8("b"), owner: "xander", source: "vault-upload", destination: "me" }));
  await pinned(() => saveFile({ filename: "notes.md", bytes: strToU8("c"), owner: "xander", source: "vault-upload", destination: "playbook" }));
  files = (await loadWorkspace()).files!.filter((f) => f.filename === "notes.md");
  assert.deepEqual(files.map((f) => [f.destination, f.version]).sort(), [["me", 2], ["playbook", 1]]);
});

test("a capture key can upload files but can't read files or the vault", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  const up = await multipart(k.key, { destination: "Team playbook" }, { name: "SOP.md", type: "text/markdown", bytes: strToU8("# SOP\nSecret pricing 4,200") });
  assert.equal(up.status, 201);
  const id = (await up.json()).id as string;
  // No read through the capture endpoint, with or without the key.
  const g = await fileGET(new Request("http://localhost/api/capture/file", { headers: { Authorization: `Bearer ${k.key}` } }));
  assert.equal(g.status, 403);
  assert.match((await g.json()).message, /can only add files/);
  // The key isn't the vault secret: the vault, the file viewer and its text all refuse it.
  for (const r of [
    await vaultGET(new Request("http://localhost/x"), { params: Promise.resolve({ secret: k.key }) }),
    await rawGET(new Request("http://localhost/x"), { params: Promise.resolve({ secret: k.key, id }) }),
    await rawGET(new Request("http://localhost/x?text=1"), { params: Promise.resolve({ secret: k.key, id }) }),
  ]) assert.equal(r.status, 403);
  // Its answers never echo the file's text or its storage reference.
  const again = await (await multipart(k.key, {}, { name: "x.md", type: "text/markdown", bytes: strToU8("Secret pricing 4,200") })).text();
  assert.doesNotMatch(again, /4,200|kv:|blob/);
  // "Add note" only works on a file this key sent.
  const other = await createCaptureKey("xander");
  assert.equal((await json(other.key, { id, note: "mine now" })).status, 404);
  const ok = await json(k.key, { id, note: "the current SOP" });
  assert.equal(ok.status, 200);
  assert.equal((await loadWorkspace()).files!.find((f) => f.id === id)!.note, "the current SOP");
  // Bad key, bad place, too big: clear errors.
  assert.equal((await multipart("pcap_wrongwrongwrongwrongwrongwrong", {}, { name: "a.md", type: "text/plain", bytes: strToU8("x") })).status, 401);
  const bad = await multipart(k.key, { destination: "Atlantis" }, { name: "a.md", type: "text/plain", bytes: strToU8("x") }, "?reply=text");
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /"Atlantis" isn't a place in Persona/);
  // Over 1 MB with no file storage: stored in the database in chunks, never refused on size.
  const big = await multipart(k.key, {}, { name: "big.pdf", type: "application/pdf", bytes: new Uint8Array(1_300_000).fill(7) });
  assert.equal(big.status, 201);
  const bigId = (await big.json()).id;
  const back = await rawGET(new Request(`http://localhost/x/${bigId}`), { params: Promise.resolve({ secret: SECRET, id: bigId }) });
  assert.equal((await back.arrayBuffer()).byteLength, 1_300_000);
  const empty = await multipart(k.key, {}, { name: "a.md", type: "text/plain", bytes: new Uint8Array(0) });
  assert.equal(empty.status, 400);
});

test("get_context gets text twins and links, never binaries; other clients' files never travel", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  await multipart(k.key, {}, { name: "Sparcle proposal.pdf", type: "application/pdf", bytes: pdf("Sparcle pays per store") });
  await multipart(k.key, {}, { name: "Northwind Dental proposal.pdf", type: "application/pdf", bytes: pdf("Northwind chairs are booked") });
  await multipart(k.key, {}, { name: "DESIGN.md", type: "text/markdown", bytes: strToU8("# Design\nUse two colours.") });
  await multipart(k.key, { note: "whiteboard photo" }, { name: "IMG_1.png", type: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 9]) });
  const call = tools();
  const r = await call("get_context", { task: "Draft a proposal for Sparcle", client: "Sparcle" });
  assert.match(r.text, /## Saved files/);
  assert.match(r.text, /Sparcle pays per store/);
  assert.match(r.text, /Use two colours/, "design reference loads for a proposal");
  assert.match(r.text, /https:\/\/persona\.example\/vault\/S\?file=f-/);
  assert.match(r.text, /saved file/);
  assert.doesNotMatch(r.text, /Northwind|chairs/i, "another account's file never appears");
  assert.doesNotMatch(r.text, /%PDF|base64|kv:/);
  assert.match(r.text, /Files waiting in the Inbox/);
  assert.doesNotMatch(r.text, /holding space/);
  const run = (await loadWorkspace()).runs.at(-1)!;
  assert.ok(run.used.some((u) => u.type === "file" && u.title === "Sparcle proposal.pdf"));
  // read_file: text in parts; images as images; others' private files refused.
  const sp = (await loadWorkspace()).files!.find((f) => f.filename === "Sparcle proposal.pdf")!;
  assert.match((await call("read_file", { file_id: sp.id })).text, /Sparcle pays per store/);
  const img = (await loadWorkspace()).files!.find((f) => f.filename === "whiteboard photo.png")!;
  const ir = await call("read_file", { file_id: img.id });
  assert.equal(ir.content[1].type, "image");
  assert.equal((await tools("teammate")("read_file", { file_id: img.id })).error, true, "someone else's holding file");
});

test("Process my notes: list_notes shows holding files, the card proposes where they go, file_to files them", async () => {
  await setup();
  const k = await createCaptureKey("xander");
  await multipart(k.key, { note: "from the conference" }, { name: "IMG_9.png", type: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 7]) });
  const call = tools();
  const list = await call("list_notes", {});
  assert.match(list.text, /1 file waiting in the Inbox/);
  const f = (await loadWorkspace()).files![0];
  assert.match(list.text, new RegExp(f.id));
  const ws = await loadWorkspace();
  const d = reviewData(ws, undefined, { run_id: "r-x", file_proposals: [{ file_id: f.id, destination: "Sparcle", summary: "Sparcle's booth photo" }] }, undefined, "xander");
  assert.equal(d.files?.[0].destination, "account:sparcle");
  assert.ok(d.places?.some((p) => p.id === "design"));
  assert.match(reviewText(d), /FILES TO FILE[\s\S]*1\. from the conference\.png → Sparcle → Files\. Sparcle's booth photo/);
  const r = await call("file_to", { file_id: f.id, destination: "Sparcle", summary: "Sparcle's booth photo" });
  assert.match(r.text, /Filed from the conference\.png in Sparcle → Files/);
  const after = (await loadWorkspace()).files![0];
  assert.equal(after.status, "filed");
  assert.equal(after.summary, "Sparcle's booth photo");
  assert.equal((await call("file_to", { file_id: f.id, destination: "Atlantis" })).error, true);
});

test("the vault upload (drag and drop) saves with a note and a destination", async () => {
  await setup();
  const form = new FormData();
  form.append("file", new Blob([strToU8("# Cold email SOP")], { type: "text/markdown" }), "outreach.md");
  form.append("owner", "xander");
  form.append("note", "our best opener");
  form.append("destination", "playbook");
  const r = await pinned(() => vaultFilesPOST(new Request("http://localhost/x", { method: "POST", body: form }), ctx));
  const j = await r.json();
  assert.equal(j.ok, true, j.error);
  assert.equal(j.file.destination, "playbook");
  assert.equal(j.file.note, "our best opener");
  const wrong = await vaultFilesPOST(new Request("http://localhost/x", { method: "POST", body: form }), { params: Promise.resolve({ secret: "nope" }) });
  assert.equal(wrong.status, 403);
});

test("deleting a workspace deletes its stored files; reset and delete leave nothing behind", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const w = await createWorkspace({ name: "Prospect", from: { empty: true } });
  await setActive(w.id);
  const k = await createCaptureKey("xander");
  await multipart(k.key, {}, { name: "deck.pdf", type: "application/pdf", bytes: pdf("Deck") });
  await inWorkspace(w.id, saveAsDemoStart);
  await multipart(k.key, {}, { name: "later.md", type: "text/markdown", bytes: strToU8("added after the demo start") });
  const blobKeys = async () => (await kv().keys(`${prefixOf(w.id)}:blob:`)).length;
  assert.equal(await blobKeys(), 2);
  // Reset to the demo start drops the later file, its blob and its text.
  await inWorkspace(w.id, resetToDemoStart);
  assert.equal(await blobKeys(), 1);
  assert.deepEqual((await inWorkspace(w.id, loadWorkspace)).files!.map((f) => f.filename), ["deck.pdf"]);
  // Delete: every key and blob under the workspace.
  const r = await deleteWorkspace(w.id);
  assert.ok(r.removedBlobs >= 1);
  assert.equal((await kv().keys(`${prefixOf(w.id)}:`)).length, 0);
});
