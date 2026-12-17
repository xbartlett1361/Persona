// "Learn from this" on Gmail's Sent view (the extension): the body of one sent
// email, sent only when the user taps. Persona finds the run whose draft it was,
// keeps the differences as candidate lessons, and answers with what changed.
// Like every capture-key route, nothing in the vault is returned.
import { keyWorkspace, findCaptureKey, bearer, INVALID_KEY, WRITE_ONLY } from "@/lib/capture";
import { learnFromSent } from "@/lib/learn-store";
import { inWorkspace } from "@/lib/scope";
import { logError } from "@/lib/repo";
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
      if (!text.trim()) return reply(400, { ok: false, message: "No email open. Open the sent email first." });
      const to = Array.isArray(b.to) ? b.to.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
      const r = await learnFromSent({ user: key.user, subject: typeof b.subject === "string" ? b.subject.slice(0, 300) : undefined, to, text }, "extension");
      return reply(200, { ok: r.matched, message: r.message, changes: r.changes.length });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await logError("capture sent", msg);
      return reply(500, { ok: false, message: `Not sent: ${msg}` });
    }
  });
}
