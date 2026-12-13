// The vault page: /vault/YOUR_SECRET.
// Wrong secret: shows the length and first 3 characters of what YOU typed
// (never the real secret), so you can compare it with the status page.
import { isValidSecret, cleanSecret, decodeSegment } from "@/lib/util";
const DEFAULT_USERS = ["xander", "teammate"];
import VaultView from "./VaultView";

export const dynamic = "force-dynamic";

export default async function VaultPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!isValidSecret(secret)) {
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
  return <VaultView secret={cleanSecret(decodeSegment(secret))} defaultUsers={DEFAULT_USERS} />;
}
