// One file, for the vault's viewer and thumbnails (see lib/file-serve.ts).
import { serveFile } from "@/lib/file-serve";
import { scoped, denied } from "@/lib/access";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string; id: string }> };

// Only the workspace this secret (or the session cookie, for "me") opens: another workspace's file id is not found.
export const GET = (req: Request, { params }: Ctx) => guarded(async () => {
  const { secret, id } = await params;
  return scoped(secret, () => serveFile(req, id), denied, req);
});
