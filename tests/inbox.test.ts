// v6 Phase 2: where things go. Screenshots are their own files (never versions),
// every reply is short and says where it went, and ✓ in the vault Inbox files
// a thing where it then shows. All data is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8 } from "fflate";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { createCaptureKey } from "../lib/capture";
import { screenshotName, shortPlace } from "../lib/files-shared";
import { POST as filePOST } from "../app/api/capture/file/route";
import { POST as vaultPOST } from "../app/api/[secret]/vault/route";
import { realWs, account } from "./helpers";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

process.env.DEMO_SECRET = "master-secret-for-tests";
const ctx = { params: Promise.resolve({ secret: "master-secret-for-tests" }) };
const vault = async (body: object) => (await vaultPOST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), ctx)).json();

async function setup() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.accounts.push(account("sparcle", "Sparcle", "Lighting retailer"));
  await writeWorkspace(ws);
  return (await createCaptureKey("xander")).key;
}

// What the iPhone shortcut sends: the file, an optional note, source=ios-share; ?reply=text for the notification.
const share = (key: string, name: string, bytes: Uint8Array, note = "") => {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: "image/png" }), name);
  form.append("note", note);
  form.append("source", "ios-share");
  return filePOST(new Request("http://localhost/api/capture/file?reply=text", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form }));
};
const png = (n: number) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, n, n + 1]);
const words = (s: string) => s.trim().split(/\s+/).length;
const files = () => pinned(async () => (await loadWorkspace()).files ?? []);

test("two screenshots from the share sheet make 2 files, not 2 versions; named by the note, else the time", async () => {
  const key = await setup();
  const a = await share(key, "Image.png", png(1));
  const b = await share(key, "Image.png", png(2));
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const fs = await files();
  assert.equal(fs.length, 2, "2 files");
  assert.ok(fs.every((f) => f.version === 1 && f.versions.length === 0), "no versions");
  assert.ok(fs.every((f) => /^Screenshot [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M\.png$/.test(f.filename)), fs.map((f) => f.filename).join(", "));

  // With a note: the note's first 5 words.
  await share(key, "IMG_0042.PNG", png(3), "Sparcle's new store layout, second floor");
  assert.ok((await files()).some((f) => f.filename === "Sparcle's new store layout second.png"));
  // The same screenshot twice is one file.
  const again = await share(key, "Image.png", png(1));
  assert.match(await again.text(), /^Already in /);
  assert.equal((await files()).length, 3);

  assert.equal(screenshotName("", "png", new Date("2026-12-15T06:07:00Z"), "America/New_York"), "Screenshot Dec 15, 1:07 AM.png");
});

test("replies are 12 words or fewer, say where it went, and never say 'holding space' or 'version'", async () => {
  const key = await setup();
  const replies: string[] = [];
  replies.push(await (await share(key, "Image.png", png(7))).text());
  replies.push(await (await share(key, "Image.png", png(8), "to: Sparcle\nbooth photo")).text());
  replies.push(await (await share(key, "Image.png", png(9), "booth photo for Sparcle")).text());
  assert.equal(replies[0], "Saved to Inbox ✓ Suggested: My files.");
  assert.equal(replies[1], "Filed to Sparcle ✓");
  assert.match(replies[2], /^Saved to Inbox ✓ Suggested: Sparcle\.$|^Filed to Sparcle ✓$/);
  for (const r of replies) {
    assert.ok(words(r) <= 12, `${words(r)} words: ${r}`);
    assert.doesNotMatch(r, /holding space|version/i);
  }
  // A bad key: plain words and the fix.
  const bad = await share("pcap_not-a-real-key", "Image.png", png(10));
  assert.equal(bad.status, 401);
  assert.equal(await bad.text(), "Key not connected. Open Persona → Capture → Connect.");
  // No user-facing string in the app still says "holding space".
  const hits: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((n) => {
    const p = join(d, n);
    if (statSync(p).isDirectory()) return walk(p);
    if (/\.(ts|tsx)$/.test(n) && /holding space/i.test(readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, ""))) hits.push(p);
  });
  ["app", "lib", "components"].forEach(walk);
  assert.deepEqual(hits, []);
});

test("vault Inbox: ✓ files a screenshot and it shows in its place (You → My files)", async () => {
  const key = await setup();
  await share(key, "Image.png", png(20));
  let f = (await files())[0];
  assert.equal(f.status, "holding");
  assert.equal(f.suggestion?.destination, "me");
  assert.equal(shortPlace({ accounts: [] }, f.suggestion!.destination), "My files");
  await vault({ action: "file.accept", id: f.id, by: "xander" });
  f = (await files())[0];
  assert.deepEqual([f.status, f.destination, f.owner], ["filed", "me", "xander"]);
  // What You → Files lists for xander (filesAt(ws, "me", { owner })):
  const mine = (await files()).filter((x) => x.status === "filed" && x.destination === "me" && x.owner === "xander");
  assert.equal(mine.length, 1);
  // Move it to an account from ⋯.
  await vault({ action: "file.move", id: f.id, destination: "Sparcle", by: "xander" });
  assert.equal((await files())[0].destination, "account:sparcle");
});
