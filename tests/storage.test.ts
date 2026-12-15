// v6 Phase 0: screenshots never fail on size, storage trouble is the owner's
// to see, and files are private (served only after the vault secret is checked).
// All data is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { createCaptureKey } from "../lib/capture";
import { setBlobDriver, STORAGE_RETRY, OWNER_STORAGE_LINE, type BlobDriver } from "../lib/blobstore";
import { shrinkImage } from "../lib/shrink";
import { POST as capturePOST } from "../app/api/capture/file/route";
import { POST as vaultFilesPOST } from "../app/api/[secret]/files/route";
import { GET as filesGET } from "../app/api/files/[id]/route";
import { GET as adminGET } from "../app/api/[secret]/admin/route";
import { realWs } from "./helpers";

process.env.DEMO_SECRET = "storage-secret-for-tests";
const SECRET = "storage-secret-for-tests";

// A dense "email" screenshot at iPhone size (1179 x 2556), with a photo-like
// noisy band sized so the PNG lands near the target size.
async function emailShot(target: number, tag = ""): Promise<Buffer> {
  const lines = Array.from({ length: 70 }, (_, i) => `<text x="40" y="${120 + i * 34}" font-family="sans-serif" font-size="26" fill="#111">Line ${i + 1}: the pilot starts Monday, owners get the report by Friday at noon.</text>`).join("");
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1179" height="2556"><rect width="1179" height="2556" fill="#fff"/><text x="40" y="70" font-family="sans-serif" font-size="40" font-weight="bold" fill="#000">Re: Pilot for Example Gyms${tag}</text>${lines}</svg>`);
  let band = 10;
  for (let i = 0; i < 12; i++) {
    const noise = Buffer.alloc(1179 * band * 3);
    for (let j = 0; j < noise.length; j++) noise[j] = (j * 2654435761) >>> 24 ^ (j % 251);
    const png = await sharp(svg).composite([{ input: noise, raw: { width: 1179, height: band, channels: 3 }, top: 2556 - band - 20, left: 0 }]).png().toBuffer();
    if (Math.abs(png.byteLength - target) < target * 0.12) return png;
    band = Math.max(4, Math.min(2400, Math.round(band * (target / png.byteLength) ** 1.1)));
  }
  throw new Error("couldn't make a test screenshot of that size");
}

async function setup(blob: "off" | "on" | "failing") {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const stored = new Map<string, Uint8Array>();
  if (blob === "off") {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    setBlobDriver(undefined);
  } else {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_fake";
    const d: BlobDriver = {
      async put(path, bytes) {
        if (blob === "failing") throw new Error("store unavailable");
        const url = `https://fake.private.blob.vercel-storage.com/${path}`;
        stored.set(url, new Uint8Array(bytes));
        return url;
      },
      async get(url) { return stored.get(url); },
      async del(urls) { for (const u of urls) stored.delete(u); },
      async list(prefix) { return [...stored.keys()].filter((u) => u.includes(prefix)); },
    };
    setBlobDriver(d);
  }
  return stored;
}

const viaShareSheet = (key: string, png: Buffer, name = "Image.png") => {
  const form = new FormData();
  form.append("file", new Blob([png as BlobPart], { type: "image/png" }), name);
  form.append("source", "ios-share");
  return capturePOST(new Request("http://localhost/api/capture/file?reply=text", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form }));
};
const viaSaveSheet = (png: Buffer, name = "Screenshot.png") => {
  const form = new FormData();
  form.append("file", new Blob([png as BlobPart], { type: "image/png" }), name);
  form.append("owner", "xander");
  return vaultFilesPOST(new Request("http://localhost/x", { method: "POST", body: form }), { params: Promise.resolve({ secret: SECRET }) });
};
const open = (id: string, auth?: string) =>
  filesGET(new Request(`http://localhost/api/files/${id}`, { headers: auth ? { Authorization: auth } : {} }), { params: Promise.resolve({ id }) });

test("a 764 KB and a 3 MB iPhone screenshot save from the share sheet and the Save sheet, with Blob off and on, and stay readable", async () => {
  // Two different screenshots per size: the same bytes twice would be one file ("Already in Inbox ✓").
  const shots = { "764 KB": [await emailShot(764_000), await emailShot(764_000, " (2)")], "3 MB": [await emailShot(3_000_000), await emailShot(3_000_000, " (2)")] };
  for (const blob of ["off", "on"] as const) {
    for (const [label, [png, png2]] of Object.entries(shots)) {
      const stored = await setup(blob);
      const k = await createCaptureKey("xander");
      const a = await viaShareSheet(k.key, png);
      assert.equal(a.status, 201, `${label}, Blob ${blob}, share sheet: ${await a.clone().text()}`);
      const b = await viaSaveSheet(png2);
      assert.equal(b.status, 200, `${label}, Blob ${blob}, Save sheet`);
      const files = await pinned(async () => (await loadWorkspace()).files ?? []);
      assert.equal(files.length, 2);
      for (const f of files) {
        assert.equal(f.mime, "image/jpeg", "shrunk to JPEG");
        assert.ok(f.size < 700_000, `${label}: stored ${f.size} bytes`);
        assert.ok(blob === "on" ? f.blob.startsWith("vb:") : f.blob.startsWith("kvc:"));
        // It opens, and it's still a phone-width screenshot: 2556 → 2000 tall, 1179 → 922 wide.
        const r = await pinned(() => open(f.id, `Bearer ${SECRET}`));
        assert.equal(r.status, 200);
        const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
        assert.equal(meta.height, 2000);
        assert.ok(meta.width! >= 900, `width ${meta.width}`);
      }
      if (blob === "on") assert.equal(stored.size, 2, "both went to private Blob");
    }
  }
  setBlobDriver(undefined);
  delete process.env.BLOB_READ_WRITE_TOKEN;
});

test("shrinking keeps text readable: the headline's dark pixels survive at the same place", async () => {
  const png = await emailShot(3_000_000);
  const small = await shrinkImage(new Uint8Array(png), "image/png", "Image.png");
  assert.ok(small.shrunk);
  assert.equal(small.filename, "Image.jpg");
  // The bold 40px headline (y 40-75 of 2556) is still dark and sharp at 2000 tall.
  const k = 2000 / 2556;
  const { data, info } = await sharp(Buffer.from(small.bytes)).extract({ left: 30, top: Math.round(35 * k), width: 600, height: Math.round(45 * k) }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const dark = [...data].filter((v) => v < 80).length / (info.width * info.height);
  assert.ok(dark > 0.08, `headline ink ${dark.toFixed(3)}`);
  // Small images are stored as they came.
  const tiny = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#fff" } }).png().toBuffer();
  assert.equal((await shrinkImage(new Uint8Array(tiny), "image/png", "x.png")).shrunk, false);
});

test("storage trouble: users get a plain line, never Blob/Vercel/redeploy; the owner sees how to fix it in /admin", async () => {
  // Blob failing: the screenshot still saves (into the database), and the reply is plain.
  await setup("failing");
  const k = await createCaptureKey("xander");
  const r = await viaShareSheet(k.key, await emailShot(764_000));
  assert.equal(r.status, 201);
  const text = await r.text();
  assert.doesNotMatch(text, /Blob|Vercel|redeploy/i);
  const f = (await pinned(loadWorkspace)).files![0];
  assert.ok(f.blob.startsWith("kvc:"), "kept in the database, never a public blob");
  // Blob not set up: a file too big for the database gets the plain retry line.
  await setup("off");
  const big = await vaultFilesPOST(new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "blob.generate-client-token", payload: {} }) }), { params: Promise.resolve({ secret: SECRET }) });
  const bj = await big.json();
  assert.equal(bj.error, STORAGE_RETRY);
  assert.doesNotMatch(JSON.stringify(bj), /Blob|Vercel|redeploy/i);
  // The owner's line, only in /admin.
  const admin = await (await adminGET(new Request("http://localhost/x"), { params: Promise.resolve({ secret: SECRET }) })).json();
  assert.equal(admin.storage, OWNER_STORAGE_LINE);
  // No user-facing screen or the extension says it either (string literals and JSX text, comments aside).
  const files = [
    ...readdirSync("app/vault/[secret]").map((n) => join("app/vault/[secret]", n)),
    ...readdirSync("app/capture/[secret]").map((n) => join("app/capture/[secret]", n)),
    "cards/card.ts", "lib/files.ts", "lib/files-shared.ts", "app/api/capture/file/route.ts", "app/api/capture/route.ts", "app/api/[secret]/files/route.ts",
    ...readdirSync("extension").filter((n) => n.endsWith(".js") || n.endsWith(".html")).map((n) => join("extension", n)),
  ].filter((p) => /\.(tsx?|js|html)$/.test(p));
  for (const p of files) {
    const code = readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1").replace(/@vercel\/blob[\w/]*/g, "");
    assert.doesNotMatch(code, /Vercel Blob|Vercel →|redeploy|need Vercel/i, p);
  }
});

test("files are private: /api/files/ID opens with the vault secret, 401 without, 403 with a write-only capture key", async () => {
  await setup("on");
  const k = await createCaptureKey("xander");
  const r = await viaShareSheet(k.key, await sharp({ create: { width: 30, height: 30, channels: 3, background: "#123456" } }).png().toBuffer(), "logo.png");
  assert.equal(r.status, 201);
  const f = (await pinned(loadWorkspace)).files![0];
  assert.equal((await pinned(() => open(f.id))).status, 401);
  assert.equal((await pinned(() => open(f.id, "Bearer not-the-secret"))).status, 401);
  assert.equal((await pinned(() => open(f.id, `Bearer ${k.key}`))).status, 403);
  const ok = await pinned(() => open(f.id, `Bearer ${SECRET}`));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Cache-Control"), "private, no-store");
  setBlobDriver(undefined);
  delete process.env.BLOB_READ_WRITE_TOKEN;
});
