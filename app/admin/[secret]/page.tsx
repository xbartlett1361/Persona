// Admin: /admin/YOUR_SECRET. Your workspace plus one per prospect; the active one
// is what every connector link and the vault use.
import { isValidSecret, cleanSecret, decodeSegment } from "@/lib/util";
import AdminView from "./AdminView";

export const dynamic = "force-dynamic";

export default async function AdminPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!isValidSecret(secret)) {
    return <main className="home"><h1>Wrong secret</h1><p className="muted">Open /admin/ followed by the same secret you use for the vault.</p></main>;
  }
  return <AdminView secret={cleanSecret(decodeSegment(secret))} />;
}
