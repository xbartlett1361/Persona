// "Check with Persona" on a Gmail draft (the extension): the draft's text, sent only when
// the user taps. Persona checks it against the lessons this person's AI would get for an email
// and answers with the ones it breaks. Nothing is stored.
// The one exception to "a capture key never reads the vault": the answer names the lessons the
// draft breaks (only those, and only their wording), because that is the whole point of the check.
import { keyWorkspace, findCaptureKey, bearer, INVALID_KEY, WRITE_ONLY } from "@/lib/capture";
import { checkText } from "@/lib/check";
import { accountFor } from "@/lib/learn";
import { loadWorkspace, logError } from "@/lib/repo";
import { inWorkspace } from "@/lib/scope";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: CORS });

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
export const GET = () => guarded(() => getImpl(), CORS);
async function getImpl() {
  return reply(403, { ok: false, message: WRITE_ONLY });
}

export const POST = (req: Request) => guarded(() => postImpl(req), CORS);
async function postImpl(req: Request) {
  const key = await findCaptureKey(bearer(req)).catch(() => undefined);
  if (!key) return reply(401, { ok: false, message: INVALID_KEY });
  return inWorkspace(keyWorkspace(key), async () => {
    try {
      const b = (await req.json().catch(() => ({}))) as { text?: unknown; subject?: unknown; to?: unknown };
      const text = typeof b.text === "string" ? b.text.slice(0, 40_000) : "";
      if (!text.trim()) return reply(400, { ok: false, message: "No draft" });
      const to = Array.isArray(b.to) ? b.to.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
      const ws = await loadWorkspace();
      const subject = typeof b.subject === "string" ? b.subject.slice(0, 300) : "";
      const account = accountFor(ws, `${subject}\n${text}`, to);
      const misses = checkText(ws, key.user, text, account).map((m) => ({ title: m.title, why: m.why }));
      return reply(200, { ok: true, misses, message: misses.length ? `Breaks ${misses.length} lesson${misses.length > 1 ? "s" : ""}` : "All lessons followed" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await logError("capture check", msg);
      return reply(500, { ok: false, message: `Not checked: ${msg}` });
    }
  });
}
