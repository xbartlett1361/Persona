// GET /api/files/ID with Authorization: Bearer <vault secret or workspace secret>: one stored file,
// streamed from private storage (see lib/file-serve.ts). No secret: 401.
// Capture keys are write-only, so they can't open files here either: 403.
import { bearer, WRITE_ONLY } from "@/lib/capture";
import { serveFile } from "@/lib/file-serve";
import { scoped } from "@/lib/access";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: Ctx) => guarded(async () => {
  const token = bearer(req);
  if (!token) return Response.json({ error: "Sign in: send the vault secret as Authorization: Bearer." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  if (token.startsWith("pcap_") || token.startsWith("pup_")) return Response.json({ error: WRITE_ONLY }, { status: 403 });
  const id = (await params).id;
  return scoped(token, () => serveFile(req, id), () => Response.json({ error: "That secret isn't right." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } }), req);
});
