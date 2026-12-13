// Onboarding: /start/YOUR_SECRET. Upload or paste your work, see what Persona
// learned, correct it, then draft for this week's prospect.
import { isValidSecret, cleanSecret, decodeSegment, normalizeUser } from "@/lib/util";
import { hasKey, NO_KEY } from "@/lib/llm";
import { googleEnabled } from "@/lib/google";
import StartView from "./StartView";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ secret: string }>; searchParams: Promise<Record<string, string | undefined>> };

export default async function StartPage({ params, searchParams }: Props) {
  const { secret } = await params;
  const q = await searchParams;
  if (!isValidSecret(secret)) {
    return (
      <main className="home">
        <h1>Wrong secret</h1>
        <p className="muted">Open /start/ followed by the same secret you use for the vault.</p>
      </main>
    );
  }
  return (
    <StartView
      secret={cleanSecret(decodeSegment(secret))}
      initialUser={normalizeUser(q.user ?? "") || "xander"}
      importId={q.import}
      google={googleEnabled()}
      keyMissing={hasKey() ? undefined : NO_KEY}
    />
  );
}
