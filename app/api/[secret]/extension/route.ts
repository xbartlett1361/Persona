// GET /api/YOUR_SECRET/extension -> the Persona Chrome extension as a zip, with
// this deployment's address filled in. It contains no secret and no key.
import { isValidSecret } from "@/lib/util";
import { extensionZip, EXTENSION_VERSION } from "@/lib/extension";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!isValidSecret(secret)) return Response.json({ error: "Wrong secret." }, { status: 403 });
  const zip = extensionZip(new URL(req.url).origin);
  return new Response(new Blob([zip as BlobPart]), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="persona-extension-${EXTENSION_VERSION}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
