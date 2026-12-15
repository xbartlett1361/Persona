// Where file originals live. With BLOB_READ_WRITE_TOKEN set (Vercel → Storage →
// Blob), in Vercel Blob as PRIVATE blobs, one folder per workspace: nothing is
// ever public, and files are only served through Persona's own routes, which
// check the vault secret. Without Blob (or while Blob is failing), files go
// into the database in chunks, so a save never fails on size up to the upload
// limit. Owner-only setup text (Blob, Vercel, redeploy) never reaches a user:
// see OWNER_STORAGE_LINE, shown only in /admin.
import { kv } from "./kv";
import { prefixOf } from "./scope";

import { MAX_FILE_BYTES, MAX_DIRECT_BYTES } from "./files-shared";
export { MAX_FILE_BYTES, MAX_DIRECT_BYTES };
// The database fallback: anything one request can carry, stored in chunks
// (Upstash refuses single requests over 1 MB).
export const MAX_DB_BYTES = MAX_DIRECT_BYTES;
const CHUNK = 600_000;

export const blobMode = (): "vercel" | "database" => (process.env.BLOB_READ_WRITE_TOKEN?.trim() ? "vercel" : "database");

// What a user sees when storage itself is the problem. Never names the provider.
export const STORAGE_RETRY = "Couldn't save. Persona will retry.";
// What the owner sees, in /admin only.
export const OWNER_STORAGE_LINE = "Connect file storage: Vercel → Storage → Blob → Connect → Redeploy";
export const TOO_BIG = (size: number) => `this file is ${mb(size)}. The limit is ${mb(MAX_FILE_BYTES)}.`;
export const mb = (n: number) => (n >= 1_000_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// Errors whose text is only for the owner: callers swap them for STORAGE_RETRY.
export class StorageError extends Error {}

const safeName = (s: string) => s.replace(/[^\w.\-]+/g, "_").slice(-80) || "file";
export const blobFolder = (workspace: string) => `persona/${workspace}/`;

// The Blob calls, swappable in tests.
export type BlobDriver = {
  put(path: string, bytes: Buffer, mime: string): Promise<string>; // → url
  get(url: string, pub: boolean): Promise<Uint8Array | undefined>;
  del(urls: string[]): Promise<void>;
  list(prefix: string): Promise<string[]>;
};
const vercelDriver: BlobDriver = {
  async put(path, bytes, mime) {
    const { put } = await import("@vercel/blob");
    return (await put(path, bytes, { access: "private", contentType: mime, addRandomSuffix: true })).url;
  },
  async get(url, pub) {
    const { get } = await import("@vercel/blob");
    const r = await get(url, { access: pub ? "public" : "private" });
    if (!r || r.statusCode !== 200) return undefined;
    return new Uint8Array(await new Response(r.stream).arrayBuffer());
  },
  async del(urls) {
    const { del } = await import("@vercel/blob");
    await del(urls);
  },
  async list(prefix) {
    const { list } = await import("@vercel/blob");
    const out: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      out.push(...page.blobs.map((b) => b.url));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  },
};
let driver: BlobDriver = vercelDriver;
export function setBlobDriver(d: BlobDriver | undefined) {
  driver = d ?? vercelDriver;
}

async function putChunks(key: string, bytes: Uint8Array): Promise<string> {
  const n = Math.max(1, Math.ceil(bytes.byteLength / CHUNK));
  for (let i = 0; i < n; i++) await kv().set(`${key}:${i}`, { b: Buffer.from(bytes.subarray(i * CHUNK, (i + 1) * CHUNK)).toString("base64") });
  return `kvc:${n}:${key}`;
}

// Store one version of a file. Returns a reference: "vb:<url>" (a private
// Vercel blob) or "kvc:<chunks>:<key>" (the database). Old references
// ("kv:<key>", "vbp:<url>") still read.
export async function putBlob(workspace: string, fileId: string, version: number, filename: string, bytes: Uint8Array, mime: string): Promise<string> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(TOO_BIG(bytes.byteLength));
  const key = `${prefixOf(workspace)}:blob:${fileId}:v${version}`;
  if (blobMode() === "vercel") {
    try {
      return `vb:${await driver.put(`${blobFolder(workspace)}${fileId}/v${version}/${safeName(filename)}`, Buffer.from(bytes), mime)}`;
    } catch (e) {
      // Blob is failing (outage, a store that refuses private files): keep the
      // file in the database instead, never as a public blob. Owners see the cause in /admin.
      if (bytes.byteLength > MAX_DB_BYTES) throw new StorageError(`file storage refused the upload: ${e instanceof Error ? e.message : String(e)}`);
      await kv().lpush("persona:storage-errors", { at: new Date().toISOString(), error: String(e).slice(0, 300) }, 20);
      return putChunks(key, bytes);
    }
  }
  if (bytes.byteLength > MAX_DB_BYTES) throw new StorageError(`files over ${mb(MAX_DB_BYTES)} need file storage`);
  return putChunks(key, bytes);
}

export async function getBlob(ref: string): Promise<Uint8Array> {
  if (ref.startsWith("kvc:")) {
    const m = ref.match(/^kvc:(\d+):(.+)$/);
    if (!m) throw new Error("unknown file reference");
    const parts: Buffer[] = [];
    for (let i = 0; i < Number(m[1]); i++) {
      const b64 = (await kv().get<{ b: string }>(`${m[2]}:${i}`))?.b;
      if (!b64) throw new Error("this file's contents are gone (it was deleted)");
      parts.push(Buffer.from(b64, "base64"));
    }
    return new Uint8Array(Buffer.concat(parts));
  }
  if (ref.startsWith("kv:")) {
    const b64 = (await kv().get<{ b: string }>(ref.slice(3)))?.b;
    if (!b64) throw new Error("this file's contents are gone (it was deleted)");
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  if (ref.startsWith("vb:") || ref.startsWith("vbp:")) {
    const pub = ref.startsWith("vbp:");
    const got = await driver.get(ref.slice(pub ? 4 : 3), pub);
    if (!got) throw new Error("this file's contents are gone (it was deleted)");
    return got;
  }
  throw new Error("unknown file reference");
}

export async function delBlobs(refs: string[]) {
  const keys = refs.filter((r) => r.startsWith("kv:")).map((r) => r.slice(3));
  for (const r of refs) {
    const m = r.match(/^kvc:(\d+):(.+)$/);
    if (m) for (let i = 0; i < Number(m[1]); i++) keys.push(`${m[2]}:${i}`);
  }
  const urls = refs.filter((r) => r.startsWith("vb:") || r.startsWith("vbp:")).map((r) => r.slice(r.indexOf(":") + 1));
  if (keys.length) await kv().del(...keys);
  if (urls.length && blobMode() === "vercel") await driver.del(urls);
}

// Workspace delete: every blob in its folder, whatever the records say.
export async function delWorkspaceBlobs(workspace: string): Promise<number> {
  if (blobMode() !== "vercel") return 0; // database blobs go with the workspace's keys
  const urls = await driver.list(blobFolder(workspace));
  for (let i = 0; i < urls.length; i += 1000) await driver.del(urls.slice(i, i + 1000));
  return urls.length;
}

// Big uploads from the vault go straight from the browser to Vercel Blob (a
// function can't receive more than 4.5 MB). Only uploads into this workspace's
// folder are allowed, and the finished blob must be in it.
export const isOwnBlobUrl = (workspace: string, url: string) => {
  try {
    const u = new URL(url);
    return /\.blob\.vercel-storage\.com$/.test(u.hostname) && decodeURIComponent(u.pathname).startsWith(`/${blobFolder(workspace)}`);
  } catch {
    return false;
  }
};
