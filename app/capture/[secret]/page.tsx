// Capture setup: /capture/YOUR_SECRET?user=xander. The Chrome extension and the
// Mac shortcut, step by step, with a write-only capture key pre-filled.
import { isValidSecret, cleanSecret, decodeSegment, normalizeUser } from "@/lib/util";
import CaptureView from "./CaptureView";
import { EXTENSION_VERSION } from "@/lib/extension-files.generated";

export const dynamic = "force-dynamic";

export default async function CapturePage({ params, searchParams }: { params: Promise<{ secret: string }>; searchParams: Promise<{ user?: string }> }) {
  const { secret } = await params;
  const { user } = await searchParams;
  if (!isValidSecret(secret)) {
    return <main className="home"><h1>Wrong secret</h1><p className="muted">Open /capture/ followed by the same secret you use for the vault.</p></main>;
  }
  return <CaptureView secret={cleanSecret(decodeSegment(secret))} initialUser={normalizeUser(user ?? "") || "xander"} version={EXTENSION_VERSION} />;
}
