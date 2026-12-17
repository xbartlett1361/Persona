// The vault's file uploads (drag and drop anywhere, or the save sheet).
//   multipart/form-data: file, owner, note?, destination?  (up to 4.4 MB: one request to a Vercel function)
//   Bigger files (up to 25 MB) go from the browser straight to Vercel Blob (private):
//     1. the browser's upload() asks this route for a one-time token (JSON {type: "blob.generate-client-token"})
//     2. then posts JSON {finish: {url, filename, mime, size, owner, note?, destination?}} so Persona reads and files it.
import { WRONG_SECRET, normalizeUser } from "@/lib/util";
import { saveFile } from "@/lib/files";
import { parseDestination } from "@/lib/files-shared";
import { blobFolder, blobMode, getBlob, isOwnBlobUrl, MAX_FILE_BYTES, delBlobs, StorageError, STORAGE_RETRY } from "@/lib/blobstore";
import { loadWorkspace, logError } from "@/lib/repo";
import { currentId } from "@/lib/scope";
import { scoped, currentAccess, denied } from "@/lib/access";
import { guarded } from "@/lib/db";
import type { Choice } from "@/lib/files-shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ secret: string }> };

async function postImpl(req: Request, { params }: Ctx) {
  if (!currentAccess()) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  const workspace = await currentId();
  try {
    const type = req.headers.get("content-type") ?? "";
    const ws = await loadWorkspace();
    const dest = (raw: unknown): Choice | undefined => {
      if (typeof raw !== "string" || !raw.trim() || raw === "auto") return undefined;
      const d = parseDestination(ws, raw);
      if (!d) throw new Error(`"${raw}" isn't a place in the vault`);
      return d;
    };

    if (/multipart\/form-data/i.test(type)) {
      const form = await req.formData();
      const f = form.get("file");
      if (!f || typeof f !== "object") throw new Error("no file came through");
      const file = f as File;
      const r = await saveFile({
        filename: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()), owner: normalizeUser(String(form.get("owner") ?? "xander")),
        source: "vault-upload", note: String(form.get("note") ?? ""), destination: dest(form.get("destination")),
      });
      return Response.json({ ok: true, message: r.message, file: r.file, newVersion: r.newVersion });
    }

    const body = await req.json();
    // Step 1 of a big upload: Vercel Blob's browser upload asks for a token.
    if (body?.type === "blob.generate-client-token" || body?.type === "blob.upload-completed") {
      if (blobMode() !== "vercel") throw new StorageError("big files need file storage");
      const { handleUpload } = await import("@vercel/blob/client");
      const out = await handleUpload({
        body, request: req,
        onBeforeGenerateToken: async (pathname) => {
          if (!pathname.startsWith(blobFolder(workspace))) throw new Error("uploads must go into the active workspace's folder");
          return { maximumSizeInBytes: MAX_FILE_BYTES, addRandomSuffix: true };
        },
        onUploadCompleted: async () => {},
      });
      return Response.json(out);
    }
    // Step 2: read what the browser uploaded and file it.
    if (body?.finish) {
      const f = body.finish as { url: string; filename: string; mime?: string; owner?: string; note?: string; destination?: string };
      if (!isOwnBlobUrl(workspace, f.url)) throw new Error("that upload isn't in this workspace's storage");
      const ref = `vb:${f.url}`;
      try {
        const bytes = await getBlob(ref);
        const r = await saveFile({
          filename: f.filename, mime: f.mime, bytes, owner: normalizeUser(f.owner ?? "xander"), source: "vault-upload",
          note: f.note, destination: dest(f.destination), stored: ref,
        });
        return Response.json({ ok: true, message: r.message, file: r.file, newVersion: r.newVersion });
      } catch (e) {
        await delBlobs([ref]).catch(() => {});
        throw e;
      }
    }
    throw new Error("send a file (multipart/form-data)");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof StorageError) {
      await logError("file storage", msg);
      return Response.json({ ok: false, error: STORAGE_RETRY, retry: true }, { status: 503 });
    }
    if (!/isn't a place|no file|limit is|empty/.test(msg)) await logError("vault upload", msg);
    return Response.json({ ok: false, error: `Not saved: ${msg}` }, { status: /limit is/.test(msg) ? 413 : 400 });
  }
}

export const POST = (req: Request, ctx: Ctx) => guarded(async () => scoped((await ctx.params).secret, () => postImpl(req, ctx), denied, req));
