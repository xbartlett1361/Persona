// One file, for the vault's viewer and thumbnails (see lib/file-serve.ts).
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import { serveFile } from "@/lib/file-serve";
import { pinned } from "@/lib/scope";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string; id: string }> };

export const GET = (req: Request, { params }: Ctx) => pinned(async () => {
  const { secret, id } = await params;
  if (!isValidSecret(secret)) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  return serveFile(req, id);
});
