// Email a lesson to Persona. Point an inbound-email service's webhook here:
//   https://YOUR-APP.vercel.app/api/SECRET/email-in
// Works with Postmark inbound (see SETUP.md), or any service that POSTs JSON
// with from / subject / text. Each bullet in the email becomes a PENDING lesson;
// nothing reaches the AI until it's approved in the vault inbox.
// An email with attachments saves each attachment as a file instead: the
// email's text is the note, and a line "to: Sparcle" says where they go.
// A sent email a member bcc'd here is compared with the AI's draft (nothing else is kept),
// and a forwarded client email becomes a feedback lesson for that account.
import { WRONG_SECRET } from "@/lib/util";
import { loadWorkspace, putItem, logError } from "@/lib/repo";
import { normalizeInbound, inboxItems, emailFileNote } from "@/lib/inbox";
import { saveFile } from "@/lib/files";
import { parseDestination, TEAM_INBOX } from "@/lib/files-shared";

import { scoped, currentAccess, denied } from "@/lib/access";
import { guarded } from "@/lib/db";
import { learnFromSent, saveFeedback } from "@/lib/learn-store";
import { runTag } from "@/lib/learn";

export const dynamic = "force-dynamic";

async function postImpl(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  if (!currentAccess()) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  try {
    const email = normalizeInbound(await req.json());
    const ws = await loadWorkspace();
    const member = ws.members.find((m) => m.email && m.email.toLowerCase() === email.from);
    // 1. A sent email (bcc'd here, or carrying a run tag): learn from what changed. Never stored as lessons or files.
    if (member && (email.bcc || runTag(`${email.html ?? ""}\n${email.text}`))) {
      const r = await learnFromSent({ user: member.id, subject: email.subject, to: email.to, text: email.text, html: email.html }, "bcc");
      return Response.json({ ok: true, sent: r });
    }
    // 2. A forwarded client email: feedback for that account.
    if (member && email.forwarded && !email.attachments?.length) {
      const forwardedFrom = (email.text.match(/From:.*?([\w.+-]+@[\w.-]+\.\w+)/i) ?? [])[1];
      const it = await saveFeedback({ text: forwardedBody(email.text), user: member.id, via: "email", emails: forwardedFrom ? [forwardedFrom] : [] });
      return Response.json({ ok: true, feedback: it ? 1 : 0 });
    }
    if (email.attachments?.length) {
      const { note, to } = emailFileNote(email);
      const dest = to ? parseDestination(ws, to) : undefined;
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
export const POST = (req: Request, ctx: { params: Promise<{ secret: string }> }) => guarded(async () => scoped((await ctx.params).secret, () => postImpl(req, ctx), denied, req));

// The forwarded part of an email (after the "Forwarded message" header block), else the whole text.
function forwardedBody(text: string): string {
  const parts = text.split(/-{5,}\s*Forwarded message\s*-{5,}|Begin forwarded message:/i);
  if (parts.length < 2) return text;
  const lines = parts[1].split("\n");
  // drop the From/Date/Subject/To header lines
  let i = 0;
  while (i < lines.length && (/^\s*(from|date|sent|subject|to|cc)\s*:/i.test(lines[i]) || !lines[i].trim())) i++;
  return lines.slice(i).join("\n").trim(); // the client's words, not the note above the forward
}
