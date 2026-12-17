// POST /api/capture/file: save a file to Persona from the Chrome extension, the
// Mac Quick Action, the iPhone share sheet or the chat save box.
//   Authorization: Bearer <capture key>  (write-only, per person)
//     or a save box's upload token (pup_…: write-only, 30 minutes, one person and workspace)
//   multipart/form-data: file, note?, destination?, source?, source_url?, text? (a text twin, e.g. the page behind a screenshot)
//   or JSON: {filename, content (text) | content_base64, mime?, note?, destination?, source?, source_url?}
//   or JSON {url, filename?, note?, destination?, source?}: Persona fetches a public file itself (up to 25 MB)
//   JSON {id, note?, destination?}: change the note or place of a file THIS key just saved ("Add note")
//   JSON {check: true}: test the key, save nothing
//   ?reply=text: a one-line plain-text answer (Shortcuts shows it)
// The key can add files and nothing else: it never reads a file or the vault.
import { keyWorkspace, findCaptureKey, bearer, keyPrint, INVALID_KEY, readUploadToken, EXPIRED_TOKEN } from "@/lib/capture";
import { saveFile, sourceOf, moveFile, updateFile, message } from "@/lib/files";
import { parseDestination, destinationLine } from "@/lib/files-shared";
import { MAX_DIRECT_BYTES, MAX_FILE_BYTES, mb, StorageError, STORAGE_RETRY } from "@/lib/blobstore";
import { loadWorkspace, logError } from "@/lib/repo";
import { inWorkspace } from "@/lib/scope";
import { urlFetcher } from "@/lib/fetch-url";
import type { Destination, FileSource } from "@/lib/types";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};
const READ_REFUSED = "Capture keys can only add files. They can't read files or anything else in Persona.";

function reply(req: Request, status: number, body: { ok: boolean; message: string; [k: string]: unknown }) {
  if (new URL(req.url).searchParams.get("reply") === "text") {
    return new Response(body.message, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });
  }
  return Response.json(body, { status, headers: CORS });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
export const GET = (req: Request) => guarded(() => getImpl(req), CORS);
async function getImpl(req: Request) {
  return reply(req, 403, { ok: false, message: READ_REFUSED });
}

type Parsed = { filename?: string; mime?: string; bytes?: Uint8Array; note?: string; destination?: string; source?: string; source_url?: string; text?: string; id?: string; check?: boolean; url?: string };

const s = (v: unknown) => (typeof v === "string" ? v : undefined);

async function parse(req: Request): Promise<Parsed> {
  const type = req.headers.get("content-type") ?? "";
  if (/multipart\/form-data/i.test(type)) {
    const form = await req.formData().catch(() => {
      throw new Error("couldn't read the upload (is it multipart/form-data with a \"file\" field?)");
    });
    const f = form.get("file");
    const file = f && typeof f === "object" ? (f as File) : undefined;
    return {
      filename: s(form.get("filename")) || file?.name, mime: file?.type, bytes: file ? new Uint8Array(await file.arrayBuffer()) : undefined,
      note: s(form.get("note")), destination: s(form.get("destination")), source: s(form.get("source")), source_url: s(form.get("source_url")), text: s(form.get("text")) || undefined,
      url: s(form.get("url"))?.trim() || undefined,
    };
  }
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(await req.text());
  } catch {
    throw new Error("send the file as multipart/form-data (field \"file\"), or JSON with filename and content");
  }
  const content = s(v.content), b64 = s(v.content_base64);
  return {
    filename: s(v.filename), mime: s(v.mime), note: s(v.note), destination: s(v.destination), source: s(v.source), source_url: s(v.source_url), text: s(v.text),
    bytes: b64 ? new Uint8Array(Buffer.from(b64, "base64")) : content !== undefined ? new TextEncoder().encode(content) : undefined,
    id: s(v.id), check: v.check === true, url: s(v.url),
  };
}

export const POST = (req: Request) => guarded(() => postImpl(req), CORS);
async function postImpl(req: Request) {
  const token = bearer(req);
  const upload = token?.startsWith("pup_") ? readUploadToken(token) : undefined;
  if (upload === "expired") return reply(req, 401, { ok: false, message: `Not saved. ${EXPIRED_TOKEN}` });
  const key = upload ? { key: token!, user: upload.user, ws: upload.ws } : await findCaptureKey(token).catch(() => undefined);
  if (!key) return reply(req, 401, { ok: false, message: INVALID_KEY });
  // A save box's token is tied to the workspace it was opened in; a capture key to the workspace it was made in.
  const scoped = <T,>(fn: () => Promise<T>) => inWorkspace(keyWorkspace(key), fn);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_DIRECT_BYTES + 200_000) {
    return reply(req, 413, { ok: false, message: `Not saved: this file is ${mb(len)}. Uploads from here are limited to ${mb(MAX_DIRECT_BYTES)}; drag bigger files (up to ${mb(MAX_FILE_BYTES)}) into the vault.` });
  }
  return scoped(async () => {
    try {
      const p = await parse(req);
      if (p.check) return reply(req, 200, { ok: true, message: `Connected: files go to ${key.user}'s Persona.`, user: key.user });
      const ws = await loadWorkspace();
      // No place given: a "to: Sparcle" line in the note picks it (Mac and iPhone shortcuts, email).
      if (!p.destination?.trim() && p.note) {
        const line = destinationLine(p.note);
        if (line && parseDestination(ws, line)) {
          p.destination = line;
          p.note = p.note.split(/\r?\n/).filter((l) => !/^\s*to\s*:/i.test(l)).join("\n").trim() || undefined;
        }
      }
      const dest = p.destination?.trim() ? parseDestination(ws, p.destination) : undefined;
      if (p.destination?.trim() && !dest) {
        return reply(req, 400, { ok: false, message: `Not saved: "${p.destination}" isn't a place in Persona. Use Auto, Inbox, Me, Team playbook, Team best work, Design, or an account's name.` });
      }

      // "Add note" / change the place of a file this key just saved.
      if (p.id && !p.bytes) {
        const f = ws.files?.find((x) => x.id === p.id);
        // Same answer whether it doesn't exist or isn't yours: a key can't probe for files.
        if (!f || f.key !== keyPrint(key.key)) return reply(req, 404, { ok: false, message: "Not updated: that file wasn't saved with this capture key." });
        let next = p.note !== undefined ? await updateFile(f.id, { note: p.note }) : f;
        if (dest && dest !== "auto") next = await moveFile(f.id, dest as Destination);
        return reply(req, 200, { ok: true, message: "Updated ✓", id: next.id, status: next.status });
      }

      // A link: Persona fetches it (public files; GitHub pages become the raw file).
      if (p.url && !p.bytes) {
        let got;
        try {
          got = await urlFetcher()(p.url);
        } catch (e) {
          return reply(req, 400, { ok: false, message: `Not saved: Persona couldn't fetch ${p.url.slice(0, 200)}: ${e instanceof Error ? e.message : String(e)}.` });
        }
        p.bytes = got.bytes;
        p.mime = got.mime;
        p.filename = p.filename?.trim() || got.filename;
        p.text = p.text ?? got.text;
        p.source_url = p.source_url || p.url;
      }
      if (!p.bytes?.byteLength) return reply(req, 400, { ok: false, message: "Not saved: no file came through (the \"file\" field is empty)." });
      if (!p.filename?.trim()) return reply(req, 400, { ok: false, message: "Not saved: the file has no name." });
      const r = await saveFile({
        filename: p.filename, mime: p.mime, bytes: p.bytes, owner: key.user, source: upload ? "chat-card" : sourceOf(p.source, "extension-link" as FileSource),
        source_url: p.source_url, note: p.note, destination: dest, key: keyPrint(key.key), text: p.text,
      });
      return reply(req, 201, {
        ok: true, message: r.message, id: r.file.id, status: r.file.status, version: r.file.version, destination: r.file.destination,
        auto: !!r.file.auto, suggestion: r.file.suggestion?.destination,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Storage trouble is the owner's to fix (shown in /admin); the user sees one plain line.
      if (e instanceof StorageError) {
        await logError("file storage", msg);
        return reply(req, 503, { ok: false, message: STORAGE_RETRY, retry: true });
      }
      const big = /limit is/.test(msg);
      const bad = big || /empty|multipart|JSON|no name|isn't a place/.test(msg);
      if (!bad) await logError("capture file", msg);
      return reply(req, big ? 413 : bad ? 400 : 500, { ok: false, message: `Not saved: ${msg}` });
    }
  });
}
