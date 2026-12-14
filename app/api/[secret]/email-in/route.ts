// Email a lesson to Persona. Point an inbound-email service's webhook here:
//   https://YOUR-APP.vercel.app/api/SECRET/email-in
// Works with Postmark inbound (see SETUP.md), or any service that POSTs JSON
// with from / subject / text. Each bullet in the email becomes a PENDING lesson;
// nothing reaches the AI until it's approved in the vault inbox.
// An email with attachments saves each attachment as a file instead: the
// email's text is the note, and a line "to: Sparcle" says where they go.
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import { loadWorkspace, putItem, logError } from "@/lib/repo";
import { normalizeInbound, inboxItems, emailFileNote } from "@/lib/inbox";
import { saveFile } from "@/lib/files";
import { parseDestination, TEAM_INBOX } from "@/lib/files-shared";

import { pinned } from "@/lib/scope";

export const dynamic = "force-dynamic";

async function postImpl(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  if (!isValidSecret((await params).secret)) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  try {
    const email = normalizeInbound(await req.json());
    const ws = await loadWorkspace();
    if (email.attachments?.length) {
      const { note, to } = emailFileNote(email);
      const dest = to ? parseDestination(ws, to) : undefined;
      const member = ws.members.find((m) => m.email && m.email.toLowerCase() === email.from);
      // An unknown sender's files belong to the team inbox (like their lessons): anyone can file them.
      const owner = member?.id ?? TEAM_INBOX;
      const saved: string[] = [];
      const failed: string[] = [];
      for (const a of email.attachments) {
        try {
          const r = await saveFile({
            filename: a.name, mime: a.mime, bytes: new Uint8Array(Buffer.from(a.base64, "base64")), owner, source: "email-in",
            note: to && !dest ? [note, `(to: ${to} isn't a place in Persona)`].filter(Boolean).join("\n") : note, destination: dest,
          });
          saved.push(r.message);
        } catch (e) {
          failed.push(`${a.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (failed.length) await logError("email-in files", failed.join("; ")).catch(() => {});
      // 200 even when one failed, so the email service doesn't resend the others.
      return Response.json({ ok: !failed.length, files: saved.length, saved, failed });
    }
    const items = inboxItems(ws, email);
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
