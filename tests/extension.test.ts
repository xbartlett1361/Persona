// v3 Phase 5: the Chrome extension's logic (extension/lib.js), run against the
// real /api/capture handler. Pages are fake DOMs; all data is fictional.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { unzipSync, strFromU8 } from "fflate";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { createCaptureKey, revokeCaptureKey } from "../lib/capture";
import { POST as capturePOST } from "../app/api/capture/route";
import { GET as extensionGET } from "../app/api/[secret]/extension/route";
import { grabPage, buildPayload, sendCapture, normalizeAddress, checkKey, pageFromTab, NOT_SET_UP, type FetchLike } from "../extension/lib.js";
import { realWs } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";
const ADDRESS = "https://persona.example";

// fetch as the extension does it, answered by the real route handler.
const viaRoute: FetchLike = async (url, init) => {
  assert.equal(url, `${ADDRESS}/api/capture`);
  return capturePOST(new Request(url, { method: init.method, headers: init.headers, body: init.body }));
};

const g = globalThis as Record<string, unknown>;
const saved = { document: g.document, location: g.location, window: g.window };
after(() => Object.assign(g, saved));

// Load a fake page as if the extension had injected grabPage() into it.
function onPage(url: string, html: string, selection = "") {
  const { document } = parseHTML(html);
  g.document = document;
  g.location = new URL(url);
  g.window = { getSelection: () => ({ toString: () => selection }) };
  return grabPage();
}

async function setup() {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  return createCaptureKey("xander", "Chrome");
}

test("extension: a valid key saves the selection, URL, title and app (LinkedIn)", async () => {
  const k = await setup();
  const page = onPage(
    "https://www.linkedin.com/in/sam-example/",
    "<html><head><title>(3) Sam Example | LinkedIn</title></head><body><p>Sam runs ops at a 40-person firm.</p></body></html>",
    "  Sam runs ops at a 40-person firm.\n\n\n\nHiring a second ops lead.  ",
  );
  assert.equal(page.app, "linkedin");
  const built = buildPayload(page);
  assert.ok(built.payload);
  assert.deepEqual(built.payload, {
    text: "Sam runs ops at a 40-person firm.\n\nHiring a second ops lead.",
    source_url: "https://www.linkedin.com/in/sam-example/",
    source_title: "Sam Example | LinkedIn",
    app: "linkedin",
  });

  // "Save and test" in the popup
  const check = await pinned(() => sendCapture({ address: ADDRESS, key: k.key }, { check: true }, viaRoute));
  assert.equal(check.ok, true);
  assert.equal(check.message, "Connected: notes go to xander's Persona inbox.");
  assert.equal((await loadWorkspace()).notes?.length ?? 0, 0, "the check saves nothing");

  const r = await pinned(() => sendCapture({ address: ADDRESS, key: k.key }, built.payload, viaRoute));
  assert.equal(r.ok, true);
  assert.equal(r.message, "Saved to Inbox ✓");
  const n = (await loadWorkspace()).notes!.find((x) => x.id === r.id)!;
  assert.equal(n.app, "linkedin");
  assert.equal(n.user, "xander");
  assert.equal(n.source_url, "https://www.linkedin.com/in/sam-example/");
  assert.equal(n.source_title, "Sam Example | LinkedIn");
  assert.equal(n.status, "unprocessed");

  // The popup's note box and "Team" button on the last capture.
  const upd = await pinned(() => sendCapture({ address: ADDRESS, key: k.key }, { id: r.id, comment: "Use in the Client B opener", hint: "team" }, viaRoute));
  assert.equal(upd.ok, true);
  const n2 = (await loadWorkspace()).notes!.find((x) => x.id === r.id)!;
  assert.equal(n2.comment, "Use in the Client B opener");
  assert.equal(n2.hint, "team");

  // Any other page: "web" (stored as browser); nothing selected saves the page itself.
  const web = buildPayload(onPage("https://news.example/story", "<html><head><title>Funding round</title></head><body></body></html>", ""));
  assert.deepEqual(web.payload, { text: "Page: Funding round", source_url: "https://news.example/story", source_title: "Funding round", app: "web" });
  const r2 = await pinned(() => sendCapture({ address: ADDRESS, key: k.key }, web.payload, viaRoute));
  assert.equal((await loadWorkspace()).notes!.find((x) => x.id === r2.id)!.app, "browser");
});

test("extension: an invalid key gives a clear error, never a silent failure", async () => {
  const k = await setup();
  const payload = { text: "Something worth keeping", app: "web" };

  const bad = await pinned(() => sendCapture({ address: ADDRESS, key: "pcap_" + "x".repeat(32) }, payload, viaRoute));
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  assert.equal(bad.message, "Key not connected. Open Persona → Capture → Connect.");

  await revokeCaptureKey(k.key);
  const revoked = await pinned(() => sendCapture({ address: ADDRESS, key: k.key }, { check: true }, viaRoute));
  assert.equal(revoked.ok, false);
  assert.match(revoked.message, /Key not connected/);
  assert.equal((await loadWorkspace()).notes?.length ?? 0, 0);

  // Not set up, unreachable, not Persona, timed out: each says what to fix.
  assert.equal((await sendCapture({}, payload, viaRoute)).message, NOT_SET_UP);
  const down = await sendCapture({ address: ADDRESS, key: k.key }, payload, async () => { throw new TypeError("Failed to fetch"); });
  assert.equal(down.ok, false);
  assert.match(down.message, /^Not saved: couldn't reach Persona at https:\/\/persona\.example\. Check your internet connection/);
  const html = await sendCapture({ address: ADDRESS, key: k.key }, payload, async () => new Response("<html>Not found</html>", { status: 404 }));
  assert.match(html.message, /doesn't look like a Persona address \(it answered 404\)/);
  const crash = await sendCapture({ address: ADDRESS, key: k.key }, payload, async () => new Response("oops", { status: 502 }));
  assert.match(crash.message, /Persona had a problem \(502\)/);
  const slow = await sendCapture({ address: ADDRESS, key: k.key }, payload, (_u, init) => new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))), 30);
  assert.match(slow.message, /didn't answer within/);

  // Settings are checked before anything is stored.
  assert.match(checkKey("hunter2").error!, /isn't a capture key/);
  assert.equal(checkKey(`Bearer ${k.key}`).key, k.key);
  assert.deepEqual(normalizeAddress("https://persona.example/vault/master-secret-for-tests?tab=team"), { address: "https://persona.example", trimmed: true });
  assert.match(normalizeAddress("http://persona.example").error!, /https/);
  assert.equal(normalizeAddress("http://localhost:3456").address, "http://localhost:3456");
});

test("extension: on Gmail it sends the subject and sender, never the thread", async () => {
  const k = await setup();
  const BODY = "CONFIDENTIAL: our board approved the budget, call me";
  const QUOTED = "Earlier message in the thread with private numbers";
  const gmail = `<html><head><title>Re: Pilot pricing - me.myself@example.com - Gmail</title></head><body>
    <h2 class="hP" data-thread-perm-id="thread-f:1">Re: Pilot pricing</h2>
    <div class="gs"><span class="gD" email="dana@client.example" name="Dana Client">Dana Client</span><div class="a3s">${QUOTED}</div></div>
    <div class="gs"><span class="gD" email="me.myself@example.com" name="Me">Me</span><div class="a3s">${BODY}</div></div>
  </body></html>`;
  const page = onPage("https://mail.google.com/mail/u/0/#inbox/FMfcgzExample", gmail, BODY);
  assert.deepEqual(page, {
    app: "gmail",
    url: "https://mail.google.com/mail/u/0/#inbox/FMfcgzExample",
    subject: "Re: Pilot pricing",
    sender: "Dana Client <dana@client.example>", // the other person, not the user's own account
  });

  // Even if Chrome hands over a selection from the email, it's ignored.
  const built = buildPayload(page, { selectionText: BODY });
  const wire = JSON.stringify(built.payload);
  assert.equal(built.payload!.text, "Email from Dana Client <dana@client.example>: “Re: Pilot pricing”");
  assert.equal(built.payload!.source_title, "Re: Pilot pricing");
  for (const secret of [BODY, QUOTED, "CONFIDENTIAL", "private numbers", "me.myself@example.com"]) {
    assert.ok(!wire.includes(secret), `payload must not contain "${secret}"`);
  }

  const r = await pinned(() => sendCapture({ address: ADDRESS, key: k.key }, built.payload, viaRoute));
  assert.equal(r.ok, true);
  const n = (await loadWorkspace()).notes!.find((x) => x.id === r.id)!;
  assert.equal(n.app, "gmail");
  assert.ok(!JSON.stringify(n).includes("CONFIDENTIAL") && !JSON.stringify(n).includes("private numbers"));

  // The inbox list (no email open) refuses, clearly; so does a tab the extension couldn't read.
  const list = buildPayload(onPage("https://mail.google.com/mail/u/0/#inbox", "<html><head><title>Inbox (4) - me.myself@example.com - Gmail</title></head><body><div class='a3s'>x</div></body></html>", BODY), { selectionText: BODY });
  assert.match(list.error!, /^Not saved: open an email first\. On Gmail, Persona saves only the subject and sender, never the email itself\.$/);
  const locked = buildPayload(pageFromTab({ url: "https://mail.google.com/mail/u/0/#inbox/x", title: "Re: Pilot pricing - me.myself@example.com - Gmail" }), { selectionText: BODY });
  assert.ok(locked.error && !JSON.stringify(locked).includes("CONFIDENTIAL"));
});

test("extension zip: this deployment's address only, no secret, versions match", async () => {
  const res = await extensionGET(new Request("https://persona.example/api/master-secret-for-tests/extension"), { params: Promise.resolve({ secret: "master-secret-for-tests" }) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition")!, /persona-extension-\d+\.\d+\.\d+\.zip/);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const manifest = JSON.parse(strFromU8(files["persona-extension/manifest.json"]));
  assert.deepEqual(manifest.host_permissions, ["https://persona.example/*"]);
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "contextMenus", "scripting", "storage"]);
  assert.equal(manifest.commands["save-to-persona"].suggested_key.default, "Alt+Shift+S");
  assert.match(strFromU8(files["persona-extension/config.js"]), /DEFAULT_ADDRESS = "https:\/\/persona\.example";/);
  for (const [name, bytes] of Object.entries(files)) {
    if (!/\.png$/.test(name)) assert.ok(!strFromU8(bytes).includes("master-secret-for-tests"), `${name} must not contain the secret`);
  }
  assert.ok(files["persona-extension/icons/icon128.png"]?.length > 100);
  assert.ok(!files["persona-extension/lib.d.ts"]);
  const readme = readFileSync("extension/README.md", "utf8");
  assert.ok(readme.includes(`v${manifest.version}`), "README states the manifest's version");

  const wrong = await extensionGET(new Request("https://persona.example/api/nope/extension"), { params: Promise.resolve({ secret: "nope" }) });
  assert.equal(wrong.status, 403);
});

test("Chrome Web Store kit: a root-level zip with no key or secret, the listing files, a public privacy page, and only store links are kept", async () => {
  const res = await extensionGET(new Request("https://persona.example/api/master-secret-for-tests/extension?store=1"), { params: Promise.resolve({ secret: "master-secret-for-tests" }) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition")!, /persona-extension-\d+\.\d+\.\d+-store\.zip/);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  assert.ok(files["manifest.json"], "manifest.json at the zip's root");
  assert.ok(!Object.keys(files).some((n) => n.startsWith("persona-extension/")));
  assert.ok(!files["README.md"], "only the extension");
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  assert.deepEqual(manifest.host_permissions, ["https://persona.example/*"]);
  assert.ok(manifest.description.length <= 132, "store summary limit");
  assert.ok(files["icons/icon128.png"]?.length > 100);
  for (const [name, bytes] of Object.entries(files)) {
    if (/\.png$/.test(name)) continue;
    const t = strFromU8(bytes);
    assert.ok(!t.includes("master-secret-for-tests"), `${name}: no secret`);
    assert.ok(!/pcap_[A-Za-z0-9_-]{10,}/.test(t), `${name}: no capture key`);
  }
  // The listing: every permission is justified, the privacy page is linked, the images exist at store sizes.
  const listing = readFileSync("store/chrome/LISTING.md", "utf8");
  for (const p of [...manifest.permissions, ...manifest.optional_permissions]) assert.ok(listing.includes(`\`${p}\``), `justifies ${p}`);
  assert.match(listing, /Unlisted/);
  assert.match(listing, /\/privacy/);
  assert.match(listing, /\$5/);
  const sharp = (await import("sharp")).default;
  assert.deepEqual(await sharp("store/chrome/screenshot-1280x800.png").metadata().then((m) => [m.width, m.height]), [1280, 800]);
  assert.deepEqual(await sharp("store/chrome/promo-440x280.png").metadata().then((m) => [m.width, m.height]), [440, 280]);
  assert.deepEqual(await sharp("store/chrome/icon-128.png").metadata().then((m) => [m.width, m.height]), [128, 128]);
  // The privacy page says what's sent, and that the thread and private chats never are.
  const { default: Privacy } = await import("../app/privacy/page");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const html = renderToStaticMarkup(Privacy());
  assert.match(html, /subject and sender when you save it, never the thread/);
  assert.match(html, /Personal accounts and private chats/);
  assert.match(html, /can&#x27;t read anything back/);

  // Only a Chrome Web Store link is kept as the "Add to Chrome" link.
  const { POST: vaultPOST } = await import("../app/api/[secret]/vault/route");
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const save = (chrome: string) => vaultPOST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ action: "shortcuts", chrome }) }), { params: Promise.resolve({ secret: "master-secret-for-tests" }) });
  const bad = await save("https://evil.example/detail/x");
  assert.notEqual(bad.status, 200);
  assert.match((await bad.json()).error, /isn't a Chrome Web Store link/);
  const ok = await save("https://chromewebstore.google.com/detail/persona-capture/abcdefghijklmnopabcdefghijklmnop");
  assert.equal(ok.status, 200);
  assert.equal((await pinned(loadWorkspace)).config.shortcutLinks?.chrome, "https://chromewebstore.google.com/detail/persona-capture/abcdefghijklmnopabcdefghijklmnop");
});
