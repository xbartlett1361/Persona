// Capture setup: /capture/YOUR_SECRET?user=xander. iPhone and Mac: add the
// prebuilt shortcut and Connect. Chrome: the extension. Keys shown masked.
import { isValidSecret, cleanSecret, decodeSegment, normalizeUser } from "@/lib/util";
import CaptureView from "./CaptureView";
import { EXTENSION_VERSION } from "@/lib/extension-files.generated";
import { SIGNED_SHORTCUT } from "@/lib/shortcut.generated";
import { SIGNED_PATH } from "@/lib/capture-shared";

export const dynamic = "force-dynamic";

export default async function CapturePage({ params, searchParams }: { params: Promise<{ secret: string }>; searchParams: Promise<{ user?: string }> }) {
  const { secret } = await params;
  const { user } = await searchParams;
  if (!isValidSecret(secret)) {
    return <main className="home"><h1>Wrong secret</h1><p className="muted">Open /capture/ followed by the same secret you use for the vault.</p></main>;
  }
  // One-tap install: the owner's iCloud link if set, else the signed shortcut file once it's in /public.
  const ios = process.env.IOS_SHORTCUT_URL?.trim() || (SIGNED_SHORTCUT ? SIGNED_PATH : undefined);
  const mac = process.env.MAC_SHORTCUT_URL?.trim() || (SIGNED_SHORTCUT ? SIGNED_PATH : undefined);
  return <CaptureView secret={cleanSecret(decodeSegment(secret))} initialUser={normalizeUser(user ?? "") || "xander"} version={EXTENSION_VERSION} install={{ ios, mac }} />;
}
