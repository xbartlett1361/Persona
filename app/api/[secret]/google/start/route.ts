// Starts the read-only Google import (only when GOOGLE_IMPORT is on).
import { WRONG_SECRET, cleanSecret, decodeSegment, normalizeUser } from "@/lib/util";
import { googleEnabled, startUrl } from "@/lib/google";
import { resolveAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  // Owner only: the import writes into the workspace the master secret opens.
  if (!(await resolveAccess(secret, req))?.owner) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  if (!googleEnabled()) return Response.json({ error: "Google import is off. Set GOOGLE_IMPORT=on, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel (see SETUP.md)." }, { status: 400 });
  const url = new URL(req.url);
  const user = normalizeUser(url.searchParams.get("user") ?? "") || "xander";
  return Response.redirect(await startUrl(url.origin, cleanSecret(decodeSegment(secret)), user), 302);
}
