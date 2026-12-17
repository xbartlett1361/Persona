// GET /api/files/ID with Authorization: Bearer <vault secret>: one stored file,
// streamed from private storage (see lib/file-serve.ts). No secret: 401.
// Capture keys are write-only, so they can't open files here either: 403.
import { isValidSecret } from "@/lib/util";
import { bearer, WRITE_ONLY } from "@/lib/capture";
import { serveFile } from "@/lib/file-serve";
import { pinned } from "@/lib/scope";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: Ctx) => guarded(() => pinned(async () => {
  const token = bearer(req);
  if (!token) return Response.json({ error: "Sign in: send the vault secret as Authorization: Bearer." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  if (token.startsWith("pcap_") || token.startsWith("pup_")) return Response.json({ error: WRITE_ONLY }, { status: 403 });
  if (!isValidSecret(token)) return Response.json({ error: "That secret isn't right." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  return serveFile(req, (await params).id);
}));
