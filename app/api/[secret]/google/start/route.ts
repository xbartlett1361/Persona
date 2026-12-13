// Starts the read-only Google import (only when GOOGLE_IMPORT is on).
import { isValidSecret, WRONG_SECRET, cleanSecret, decodeSegment, normalizeUser } from "@/lib/util";
import { googleEnabled, startUrl } from "@/lib/google";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!isValidSecret(secret)) return Response.json({ error: WRONG_SECRET }, { status: 404 });
  if (!googleEnabled()) return Response.json({ error: "Google import is off. Set GOOGLE_IMPORT=on, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel (see SETUP.md)." }, { status: 400 });
  const url = new URL(req.url);
  const user = normalizeUser(url.searchParams.get("user") ?? "") || "xander";
  return Response.redirect(await startUrl(url.origin, cleanSecret(decodeSegment(secret)), user), 302);
}
