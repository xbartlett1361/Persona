// The vault page: /vault/YOUR_SECRET.
// Wrong secret: shows the length and first 3 characters of what YOU typed
// (never the real secret), so you can compare it with the status page.
import { cleanSecret, decodeSegment } from "@/lib/util";
import { pageAccess, ME } from "@/lib/access";
import VaultView from "./VaultView";

export const dynamic = "force-dynamic";

export default async function VaultPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const p = await pageAccess(secret);
  if (!p && cleanSecret(decodeSegment(secret)) === ME) {
    return (
      <main className="home">
        <h1>Open your invite link first</h1>
        <p>This browser isn&apos;t signed in to a Persona workspace yet. Open the invite link you were sent, on this device, and press the button.</p>
        <p className="muted">Link already used? Ask whoever sent it for a new one.</p>
      </main>
    );
  }
  if (!p) {
    const typed = cleanSecret(decodeSegment(secret));
    return (
      <main className="home">
        <h1>Wrong secret</h1>
        <p>
          The address you opened has <b>{typed.length} characters</b> after <code>/vault/</code>, starting with{" "}
          <code>{typed.slice(0, 3)}</code>.
        </p>
        <p className="muted">
          Compare with the home page (/), which shows the length and first 3 characters of DEMO_SECRET on this deployment.
        </p>
      </main>
    );
  }
  return <VaultView secret={p.secret} owner={p.access.owner} />;
}
