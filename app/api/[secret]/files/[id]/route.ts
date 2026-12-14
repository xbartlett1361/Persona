// One file, for the vault's viewer:
//   GET                 -> the latest version (shown inline: PDFs and images open in the browser)
//   GET ?v=2            -> an older version
//   GET ?download=1     -> as a download
//   GET ?text=1         -> its text twin (JSON)
//   GET ?thumb=1        -> its page-1 thumbnail, if the vault has made one
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import { fileBytes, fileText } from "@/lib/files";
import { getThumb } from "@/lib/repo";
import { pinned } from "@/lib/scope";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string; id: string }> };

// Only types a browser can't run as a page are shown inline; anything else downloads.
const INLINE = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain|text\/markdown|text\/csv|application\/json)$/;

async function getImpl(req: Request, { params }: Ctx) {
  const { secret, id } = await params;
  if (!isValidSecret(secret)) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  const q = new URL(req.url).searchParams;
  try {
    if (q.get("text")) {
      const { file, text } = await fileText(id);
      return Response.json({ id: file.id, filename: file.filename, text }, { headers: { "Cache-Control": "no-store" } });
    }
    if (q.get("thumb")) {
      const t = await getThumb(id);
      if (!t) return new Response(null, { status: 404 });
      const [, mime, b64] = t.match(/^data:([^;]+);base64,(.*)$/) ?? [];
      if (!b64) return new Response(null, { status: 404 });
      return new Response(Buffer.from(b64, "base64"), { headers: { "Content-Type": mime, "Cache-Control": "private, max-age=300" } });
    }
    const v = Number(q.get("v")) || undefined;
    const { bytes, mime, filename } = await fileBytes(id, v);
    const inline = !q.get("download") && INLINE.test(mime);
    const text = /^text\/|json/.test(mime);
    return new Response(bytes as BodyInit, {
      headers: {
        "Content-Type": text ? `${mime}; charset=utf-8` : mime,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        // A stored file can never run script on this site. (Chrome's PDF viewer won't open under a sandbox, and PDFs can't run page script anyway.)
        ...(mime === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: msg }, { status: /no longer exists|no version|gone/.test(msg) ? 404 : 500 });
  }
}

export const GET = (req: Request, ctx: Ctx) => pinned(() => getImpl(req, ctx));
