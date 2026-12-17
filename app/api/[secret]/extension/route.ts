// GET /api/YOUR_SECRET/extension -> the Persona Chrome extension as a zip, with
// this deployment's address filled in. It contains no secret and no key.
// ?store=1 -> the same, laid out for the Chrome Web Store (manifest at the root).
import { resolveAccess } from "@/lib/access";
import { extensionZip, EXTENSION_VERSION } from "@/lib/extension";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!(await resolveAccess(secret, req))) return Response.json({ error: "Wrong secret." }, { status: 403 });
  const url = new URL(req.url);
  const store = url.searchParams.get("store") === "1";
  const zip = extensionZip(url.origin, { store });
  return new Response(new Blob([zip as BlobPart]), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="persona-extension-${EXTENSION_VERSION}${store ? "-store" : ""}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
