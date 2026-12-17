// A one-time invite: /join/TOKEN. Opening the link only shows a button, so a chat app's link preview
// can't spend it. Pressing the button signs this browser in to the workspace (an httpOnly cookie).
import { peekInvite } from "@/lib/access";
import { getWorkspace } from "@/lib/workspaces";
import { Brand } from "@/components/Brand";

export const dynamic = "force-dynamic";

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await peekInvite(decodeURIComponent(token)).catch(() => undefined);
  const meta = invite ? await getWorkspace(invite.ws) : undefined;
  if (!invite || !meta) {
    return (
      <main className="home join">
        <Brand />
        <h1>This link has been used</h1>
        <p>Invite links work once and for 7 days. Ask whoever sent it for a new one.</p>
      </main>
    );
  }
  return (
    <main className="home join">
      <Brand />
      <h1>{meta.name}</h1>
      <p>Persona remembers how you like your work done, so your AI stops repeating the same mistakes. This workspace is yours: nobody else&apos;s data is in it.</p>
      <form method="post" action="/api/join">
        <input type="hidden" name="token" value={token} />
        <button className="btn primary" type="submit" data-testid="join">Open my workspace</button>
      </form>
      <p className="muted">This link works once. After this, use the address on the next page.</p>
    </main>
  );
}
