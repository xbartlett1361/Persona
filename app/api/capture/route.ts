// POST /api/capture: add a note from the browser extension or the Mac shortcut.
//   Authorization: Bearer <capture key>
//   Body: JSON {text, source_url?, source_title?, app?, hint?} or plain text.
//   Body {check: true}: tests the key and saves nothing (the extension's "Save and test").
//   Add ?reply=text to get a one-line plain-text answer (the Mac shortcut shows it).
// A capture key is write-only: every read gets 403. Notes go to the key's own workspace.
import { keyWorkspace, findCaptureKey, captureNote, annotateNote, bearer, INVALID_KEY, WRITE_ONLY, type CaptureInput } from "@/lib/capture";
import { inWorkspace } from "@/lib/scope";
import { logError } from "@/lib/repo";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};

function reply(req: Request, status: number, body: { ok: boolean; message: string; [k: string]: unknown }) {
  if (new URL(req.url).searchParams.get("reply") === "text") {
    return new Response(body.message, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });
  }
  return Response.json(body, { status, headers: CORS });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

// Reads are never allowed with a capture key.
export const GET = (req: Request) => guarded(() => getImpl(req), CORS);
async function getImpl(req: Request) {
  return reply(req, 403, { ok: false, message: WRITE_ONLY });
}

async function readBody(req: Request): Promise<CaptureInput & { id?: unknown; comment?: unknown }> {
  const type = req.headers.get("content-type") ?? "";
  const raw = await req.text();
  if (/json/i.test(type) || /^\s*\{/.test(raw)) {
    try {
      const v = JSON.parse(raw);
      if (v && typeof v === "object") return v;
    } catch {
      if (/json/i.test(type)) throw new Error("the body isn't valid JSON");
    }
  }
  return { text: raw };
}

export const POST = (req: Request) => guarded(() => postImpl(req), CORS);
async function postImpl(req: Request) {
  const key = await findCaptureKey(bearer(req)).catch(() => undefined);
  if (!key) return reply(req, 401, { ok: false, message: INVALID_KEY });
  return inWorkspace(keyWorkspace(key), async () => {
    try {
      const body = await readBody(req);
      // The extension's "Save and test": says the key works, saves nothing.
      if ((body as { check?: unknown }).check === true && body.text === undefined) {
        return reply(req, 200, { ok: true, message: `Connected: notes go to ${key.user}'s Persona inbox.`, user: key.user });
      }
      // Popup follow-up on the last capture: {id, comment?, hint?}
      if (typeof body.id === "string" && (body.comment !== undefined || body.hint !== undefined) && body.text === undefined) {
        const n = await annotateNote(key, body.id, { comment: body.comment, hint: body.hint });
        return reply(req, 200, { ok: true, message: "Updated in Persona", id: n.id, status: n.status });
      }
      const n = await captureNote(key, body);
      return reply(req, 201, { ok: true, message: "Saved to Inbox ✓", id: n.id, status: n.status });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const bad = /empty|JSON|wasn't sent/.test(msg);
      if (!bad) await logError("capture", msg);
      return reply(req, bad ? 400 : 500, { ok: false, message: `Not saved: ${msg}` });
    }
  });
}
