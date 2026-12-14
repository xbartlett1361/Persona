// Where file originals live. With BLOB_READ_WRITE_TOKEN set (Vercel → Storage →
// Blob), in Vercel Blob as private blobs, one folder per workspace. Without it,
// small files go into the database so everything still works before Blob is set
// up (and in tests).
import { kv } from "./kv";
import { prefixOf } from "./scope";

import { MAX_FILE_BYTES, MAX_DIRECT_BYTES } from "./files-shared";
export { MAX_FILE_BYTES, MAX_DIRECT_BYTES };
export const MAX_DB_BYTES = 750_000; // database fallback: Upstash refuses requests over 1 MB

export const blobMode = (): "vercel" | "database" => (process.env.BLOB_READ_WRITE_TOKEN?.trim() ? "vercel" : "database");

export const NO_BLOB_BIG = (size: number) =>
  `this file is ${mb(size)}, and files over ${mb(MAX_DB_BYTES)} need Vercel Blob. In Vercel: Storage → Create → Blob → connect it to this project, then redeploy.`;
export const TOO_BIG = (size: number) => `this file is ${mb(size)}. The limit is ${mb(MAX_FILE_BYTES)}.`;
export const mb = (n: number) => (n >= 1_000_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const safeName = (s: string) => s.replace(/[^\w.\-]+/g, "_").slice(-80) || "file";
export const blobFolder = (workspace: string) => `persona/${workspace}/`;

// Store one version of a file. Returns a reference: "vb:<url>" (private Vercel
// blob), "vbp:<url>" (public blob, if the store only allows public) or "kv:<key>".
export async function putBlob(workspace: string, fileId: string, version: number, filename: string, bytes: Uint8Array, mime: string): Promise<string> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(TOO_BIG(bytes.byteLength));
  if (blobMode() === "vercel") {
    const { put } = await import("@vercel/blob");
    const path = `${blobFolder(workspace)}${fileId}/v${version}/${safeName(filename)}`;
    try {
      const r = await put(path, Buffer.from(bytes), { access: "private", contentType: mime, addRandomSuffix: true });
      return `vb:${r.url}`;
    } catch (e) {
      // A store created as public-only refuses private blobs: fall back to an unguessable public URL.
      if (!/private|access/i.test(String(e))) throw e;
      const r = await put(path, Buffer.from(bytes), { access: "public", contentType: mime, addRandomSuffix: true });
      return `vbp:${r.url}`;
    }
  }
  if (bytes.byteLength > MAX_DB_BYTES) throw new Error(NO_BLOB_BIG(bytes.byteLength));
  const key = `${prefixOf(workspace)}:blob:${fileId}:v${version}`;
  await kv().set(key, { b: Buffer.from(bytes).toString("base64") });
  return `kv:${key}`;
}

export async function getBlob(ref: string): Promise<Uint8Array> {
  if (ref.startsWith("kv:")) {
    const b64 = (await kv().get<{ b: string }>(ref.slice(3)))?.b;
    if (!b64) throw new Error("this file's contents are gone (it was deleted)");
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  if (ref.startsWith("vb:") || ref.startsWith("vbp:")) {
    const pub = ref.startsWith("vbp:");
    const url = ref.slice(pub ? 4 : 3);
    const { get } = await import("@vercel/blob");
    const r = await get(url, { access: pub ? "public" : "private" });
    if (!r || r.statusCode !== 200) throw new Error("this file's contents are gone (it was deleted from Vercel Blob)");
    return new Uint8Array(await new Response(r.stream).arrayBuffer());
  }
  throw new Error("unknown file reference");
}

export async function delBlobs(refs: string[]) {
  const keys = refs.filter((r) => r.startsWith("kv:")).map((r) => r.slice(3));
  const urls = refs.filter((r) => r.startsWith("vb:") || r.startsWith("vbp:")).map((r) => r.slice(r.indexOf(":") + 1));
  if (keys.length) await kv().del(...keys);
  if (urls.length && blobMode() === "vercel") {
    const { del } = await import("@vercel/blob");
    await del(urls);
  }
}

// Workspace delete: every blob in its folder, whatever the records say.
export async function delWorkspaceBlobs(workspace: string): Promise<number> {
  if (blobMode() !== "vercel") return 0; // database blobs go with the workspace's keys
  const { list, del } = await import("@vercel/blob");
  let cursor: string | undefined;
  let n = 0;
  do {
    const page = await list({ prefix: blobFolder(workspace), cursor, limit: 1000 });
    if (page.blobs.length) await del(page.blobs.map((b) => b.url));
    n += page.blobs.length;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return n;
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
