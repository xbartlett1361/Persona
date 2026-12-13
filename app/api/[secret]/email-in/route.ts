// Email a lesson to Persona. Point an inbound-email service's webhook here:
//   https://YOUR-APP.vercel.app/api/SECRET/email-in
// Works with Postmark inbound (see SETUP.md), or any service that POSTs JSON
// with from / subject / text. Each bullet in the email becomes a PENDING lesson;
// nothing reaches the AI until it's approved in the vault inbox.
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import { loadWorkspace, putItem, logError } from "@/lib/repo";
import { normalizeInbound, inboxItems } from "@/lib/inbox";

import { pinned } from "@/lib/scope";

export const dynamic = "force-dynamic";

async function postImpl(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  if (!isValidSecret((await params).secret)) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  try {
    const email = normalizeInbound(await req.json());
    const items = inboxItems(await loadWorkspace(), email);
    await Promise.all(items.map(putItem));
    // Always 200 so the email service doesn't retry an email that simply had no lessons in it.
    return Response.json({ ok: true, pending: items.length });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError("email-in", msg).catch(() => {});
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
}

// Pinned to the workspace that was active when the request arrived.
export const POST = (req: Request, ctx: { params: Promise<{ secret: string }> }) => pinned(() => postImpl(req, ctx));
