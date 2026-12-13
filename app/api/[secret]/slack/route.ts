// Slack: placeholder only. The Slack app isn't built yet.
// TODO(slack): create a Slack app with a message shortcut ("Save to Persona") and
// the Events API; verify requests with SLACK_SIGNING_SECRET; turn the message
// text into pending lessons with inboxItems(ws, {from, subject: "", text}, "slack"),
// exactly like email-in; reply in a thread with a link to the vault inbox.
import { isValidSecret, WRONG_SECRET } from "@/lib/util";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  if (!isValidSecret((await params).secret)) return Response.json({ error: WRONG_SECRET }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  // Slack checks the URL once with a challenge; answering it is harmless.
  if (body?.type === "url_verification") return Response.json({ challenge: body.challenge });
  return Response.json({ error: "The Slack integration isn't built yet. Email lessons to Persona instead (see SETUP.md)." }, { status: 501 });
}
