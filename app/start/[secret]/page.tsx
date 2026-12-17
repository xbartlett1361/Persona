// Onboarding: /start/YOUR_SECRET. Upload or paste your work, see what Persona
// learned, correct it, then draft for this week's prospect.
import { normalizeUser } from "@/lib/util";
import { pageAccess } from "@/lib/access";
import { inWorkspace } from "@/lib/scope";
import { hasKey, NO_KEY } from "@/lib/llm";
import { googleEnabled } from "@/lib/google";
import { loadWorkspace } from "@/lib/repo";
import { displayName } from "@/lib/names-shared";
import StartView from "./StartView";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ secret: string }>; searchParams: Promise<Record<string, string | undefined>> };

export default async function StartPage({ params, searchParams }: Props) {
  const { secret } = await params;
  const q = await searchParams;
  const p = await pageAccess(secret);
  if (!p) {
    return (
      <main className="home">
        <h1>Wrong secret</h1>
        <p className="muted">Open /start/ followed by the same secret you use for the vault.</p>
      </main>
    );
  }
  const id = normalizeUser(q.user ?? "") || p.user;
  const ws = await inWorkspace(p.access.ws, loadWorkspace).catch(() => null);
  return (
    <StartView
      secret={p.secret}
      initialUser={ws ? displayName(ws, id) : id}
      importId={q.import}
      google={googleEnabled()}
      keyMissing={hasKey() ? undefined : NO_KEY}
    />
  );
}
