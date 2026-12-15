// Files from the Chrome extension: links (GitHub, Google Docs, PDFs), pages,
// downloads and screenshots, run against the real /api/capture/file handler.
// No network: Persona's own URL fetcher gets a fake fetch. All data is fictional.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { strToU8 } from "fflate";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { createCaptureKey } from "../lib/capture";
import { POST as filePOST } from "../app/api/capture/file/route";
import { fetchUrl, setUrlFetcher, privateAddress } from "../lib/fetch-url";
import {
  resolveLink, downloadPrompt, uploadFile, saveByUrl, pageIsFile, nameFromTitle, DRAG_INSTEAD, MAX_UPLOAD, type FileFetchLike,
} from "../extension/lib.js";
import { realWs, account } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";
const ADDRESS = "https://persona.example";
after(() => setUrlFetcher(fetchUrl));

// fetch as the extension does it, answered by the real route handler.
const viaRoute: FileFetchLike = async (url, init) => {
  assert.equal(url, `${ADDRESS}/api/capture/file`);
  return pinned(() => filePOST(new Request(url, init as RequestInit)));
};

// The internet, as Persona's server would see it.
const PUBLIC = [{ address: "93.184.216.34" }];
function web(pages: Record<string, { body: string | Uint8Array; type: string; status?: number; headers?: Record<string, string> }>) {
  const seen: string[] = [];
  const fetchImpl = (async (u: string | URL) => {
    const url = String(u);
    seen.push(url);
    const p = pages[url];
    if (!p) return new Response("not found", { status: 404 });
    return new Response(p.body as BodyInit, { status: p.status ?? 200, headers: { "Content-Type": p.type, ...(p.headers ?? {}) } });
  }) as typeof fetch;
  return { seen, deps: { fetchImpl, lookup: async () => PUBLIC } };
}

async function setup() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.accounts.push(account("sparcle", "Sparcle", "Lighting retailer"));
  await writeWorkspace(ws);
  const k = await createCaptureKey("xander", "Chrome");
  return { address: ADDRESS, key: k.key };
}

test("links: GitHub file pages become the raw file, Google Docs a PDF plus text, other links stay", () => {
  assert.deepEqual(resolveLink("https://github.com/acme-example/brand/blob/main/docs/DESIGN.md"), {
    kind: "github", fileUrl: "https://raw.githubusercontent.com/acme-example/brand/main/docs/DESIGN.md", filename: "DESIGN.md", permission: "https://raw.githubusercontent.com/*",
  });
  const doc = resolveLink("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit?tab=t.0");
  assert.equal(doc.fileUrl, "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/export?format=pdf");
  assert.equal(doc.textUrl, "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/export?format=txt");
  assert.equal(doc.permission, "https://docs.google.com/*");
  assert.equal(resolveLink("https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit").fileUrl, "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/export/pdf");
  assert.deepEqual(resolveLink("https://files.example.com/a/report.pdf"), { kind: "file", fileUrl: "https://files.example.com/a/report.pdf" });
  assert.throws(() => resolveLink("javascript:alert(1)"));
  // "Save this page" saves these as the file itself; anything else as text + screenshot.
  assert.equal(pageIsFile("https://files.example.com/a/report.pdf"), true);
  assert.equal(pageIsFile("https://github.com/acme-example/brand/blob/main/README.md"), true);
  assert.equal(pageIsFile("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit"), true);
  assert.equal(pageIsFile("https://claude.ai/public/artifacts/0000-example"), false);
  assert.equal(nameFromTitle("Sparcle pilot plan - Google Docs", ".pdf"), "Sparcle pilot plan.pdf");
});

test("a GitHub blob link → Persona fetches the raw file → Team → Design", async () => {
  const settings = await setup();
  const { seen, deps } = web({
    "https://raw.githubusercontent.com/acme-example/brand/main/DESIGN.md": { body: "# Design system\n\nInk #111, one accent, 8px grid.", type: "text/plain; charset=utf-8" },
  });
  setUrlFetcher((u) => fetchUrl(u, deps));
  const r = await saveByUrl(settings, { url: "https://github.com/acme-example/brand/blob/main/DESIGN.md", source: "extension-link" }, viaRoute);
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(seen, ["https://raw.githubusercontent.com/acme-example/brand/main/DESIGN.md"], "fetched the raw file, not the GitHub page");
  const f = (await pinned(loadWorkspace)).files!.find((x) => x.id === r.id)!;
  assert.equal(f.filename, "DESIGN.md");
  assert.equal(f.destination, "design");
  assert.equal(f.status, "filed");
  assert.equal(f.source, "extension-link");
  assert.equal(f.source_url, "https://github.com/acme-example/brand/blob/main/DESIGN.md");
  assert.equal(r.message, "Filed to Design ✓");
});

test("a public Google Doc saves as its PDF, with the Doc's text as its text twin", async () => {
  const settings = await setup();
  const base = "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp";
  const { deps } = web({
    [`${base}/export?format=pdf`]: { body: "%PDF-1.4 fake", type: "application/pdf", headers: { "Content-Disposition": `attachment; filename="Sparcle pilot plan.pdf"` } },
    [`${base}/export?format=txt`]: { body: "Sparcle pilot plan. Sparcle stores: 12. Proposal for Q3.", type: "text/plain" },
  });
  setUrlFetcher((u) => fetchUrl(u, deps));
  const r = await saveByUrl(settings, { url: `${base}/edit`, source: "extension-link" }, viaRoute);
  assert.equal(r.ok, true, r.message);
  const f = (await pinned(loadWorkspace)).files!.find((x) => x.id === r.id)!;
  assert.equal(f.filename, "Sparcle pilot plan.pdf");
  assert.equal(f.destination, "account:sparcle");
  assert.match(f.excerpt ?? "", /Sparcle stores: 12/);
});

test("Persona's URL fetcher only fetches public addresses, and says why when it can't", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.10", "172.20.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ["93.184.216.34", "2606:4700::1111"]) assert.equal(privateAddress(ip), false, ip);
  const { deps } = web({});
  await assert.rejects(fetchUrl("http://localhost/x.pdf", deps), /private address/);
  await assert.rejects(fetchUrl("http://169.254.169.254/latest/meta-data", deps), /private address/);
  await assert.rejects(fetchUrl("https://intranet.example/x.pdf", { ...deps, lookup: async () => [{ address: "10.0.0.5" }] }), /private address/);
  await assert.rejects(fetchUrl("https://files.example.com:8443/x.pdf", deps), /unusual port/);
  // A public address that redirects to a private one is refused at the redirect.
  const redirect = (async () => new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/admin" } })) as unknown as typeof fetch;
  await assert.rejects(fetchUrl("https://files.example.com/x.pdf", { fetchImpl: redirect, lookup: async () => PUBLIC }), /private address/);
  // Signed-in only → a clear message, through the route too.
  const settings = await setup();
  setUrlFetcher((u) => fetchUrl(u, web({ "https://files.example.com/private.pdf": { body: "no", type: "text/plain", status: 403 } }).deps));
  const r = await saveByUrl(settings, { url: "https://files.example.com/private.pdf" }, viaRoute);
  assert.equal(r.ok, false);
  assert.match(r.message, /^Not saved: Persona couldn't fetch https:\/\/files\.example\.com\/private\.pdf: files\.example\.com answered 403: it may need you to be signed in/);
});

test("download prompt: an http(s) PDF asks Save / Note in 3 words; a blob download says to drag it in", () => {
  const pdf = { id: 7, state: "complete", filename: "/Users/sam/Downloads/Sparcle proposal.pdf", url: "https://files.example.com/p/Sparcle%20proposal.pdf", mime: "application/pdf" };
  const p = downloadPrompt(pdf);
  assert.ok(p);
  assert.equal(p.kind, "refetch");
  assert.equal(p.title, "Save to Persona?");
  assert.equal(p.message, "Sparcle proposal.pdf");
  assert.deepEqual(p.buttons, ["Save", "Note"]);
  assert.equal(p.url, pdf.url);

  const blob = downloadPrompt({ ...pdf, filename: "C:\\Users\\sam\\Downloads\\export.pdf", url: "blob:https://app.example.com/1234-5678", finalUrl: "blob:https://app.example.com/1234-5678" });
  assert.ok(blob);
  assert.equal(blob.kind, "manual");
  assert.equal(blob.title, "Drag it in");
  assert.ok(blob.message.endsWith(DRAG_INSTEAD), blob.message);
  assert.equal(DRAG_INSTEAD, "Drag it into the vault or the chat save box.");
  assert.deepEqual(blob.buttons, [], "no Save button that would fail silently");
  assert.equal(downloadPrompt({ ...pdf, url: "data:application/pdf;base64,JVBERi0=" })?.kind, "manual");

  // The popup's setting: only PDF, DOCX, MD (default) / every download / off.
  const zip = { ...pdf, filename: "/d/photos.zip", url: "https://files.example.com/photos.zip", mime: "application/zip" };
  assert.equal(downloadPrompt(zip), null);
  assert.equal(downloadPrompt(zip, "all")?.kind, "refetch");
  assert.equal(downloadPrompt({ ...zip, filename: "/d/notes.md", mime: "" })?.kind, "refetch");
  assert.equal(downloadPrompt({ ...zip, filename: "/d/brief.docx" })?.kind, "refetch");
  assert.equal(downloadPrompt(pdf, "off"), null);
  assert.equal(downloadPrompt({ ...pdf, state: "in_progress" }), null);
  assert.equal(downloadPrompt({ ...pdf, byExtensionId: "abc" }, "all", "abc"), null, "never for Persona's own downloads");
});

test("the extension uploads a file with a note and a place; a page screenshot keeps the page's text", async () => {
  const settings = await setup();
  const md = new Blob(["# Discovery call guide\n\nAsk about budget first."], { type: "text/markdown" });
  let r = await uploadFile(settings, { blob: md, filename: "call-guide.md", note: "for new reps", destination: "playbook", source: "extension-download", source_url: "https://files.example.com/call-guide.md" }, viaRoute);
  assert.equal(r.ok, true, r.message);
  let f = (await pinned(loadWorkspace)).files!.find((x) => x.id === r.id)!;
  assert.deepEqual([f.destination, f.status, f.note, f.source], ["playbook", "filed", "for new reps", "extension-download"]);

  // A screenshot of a page (say, a Claude artifact) with its readable text as the twin.
  const png = new Blob([strToU8("\x89PNG\r\n\x1a\nfake")], { type: "image/png" });
  r = await uploadFile(settings, { blob: png, filename: "Sparcle launch plan 2026-12-14 09.30.png", text: "# Sparcle launch plan\n\nSparcle opens 3 stores. Sparcle budget: 40k.", source: "extension-page", source_url: "https://claude.ai/public/artifacts/0000-example" }, viaRoute);
  assert.equal(r.ok, true, r.message);
  f = (await pinned(loadWorkspace)).files!.find((x) => x.id === r.id)!;
  assert.equal(f.mime, "image/png");
  assert.equal(f.destination, "account:sparcle", "filed by the page's text");
  assert.match(f.excerpt ?? "", /Sparcle opens 3 stores/);

  // A region screenshot defaults to the Inbox (the sheet sends "inbox").
  const shot = new Blob([strToU8("\x89PNG\r\n\x1a\nregion")], { type: "image/png" });
  r = await uploadFile(settings, { blob: shot, filename: "Screenshot.png", destination: "inbox", source: "extension-screenshot" }, viaRoute);
  f = (await pinned(loadWorkspace)).files!.find((x) => x.id === r.id)!;
  assert.deepEqual([f.status, f.source], ["holding", "extension-screenshot"]);

  // Too big for one request: a clear message, nothing sent.
  let sent = false;
  const big = new Blob([new Uint8Array(MAX_UPLOAD + 1)], { type: "application/pdf" });
  r = await uploadFile(settings, { blob: big, filename: "huge.pdf" }, (async () => { sent = true; return new Response(); }) as FileFetchLike);
  assert.equal(r.ok, false);
  assert.equal(sent, false);
  assert.match(r.message, /^Not saved: huge\.pdf is 4\.2 MB, and Chrome can send at most 4\.2 MB\. Drag it into the vault or the chat save box\./);

  // A typo'd account: told, not dropped somewhere else.
  r = await uploadFile(settings, { blob: md, filename: "x.md", destination: "Sparkle Corp" }, viaRoute);
  assert.equal(r.ok, false);
  assert.match(r.message, /"Sparkle Corp" isn't a place in Persona/);

  // Not set up: never silent.
  r = await uploadFile({}, { blob: md, filename: "x.md" }, viaRoute);
  assert.match(r.message, /isn't set up yet/);
});
