// Google sends the browser back here after the user allows read-only access.
// (Fixed path, because Google needs the exact redirect URL registered.)
import { finishImport, googleEnabled } from "@/lib/google";
import { logError } from "@/lib/repo";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const page = (msg: string) =>
    new Response(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font-family:system-ui;padding:24px"><h2>Google import didn't work</h2><p>${msg.replace(/</g, "&lt;")}</p><p>Go back to the onboarding page and try again, or upload files instead.</p>`, { status: 400, headers: { "Content-Type": "text/html" } });
  if (!googleEnabled()) return page("Google import is turned off.");
  if (url.searchParams.get("error")) return page(`Google said: ${url.searchParams.get("error")}`);
  try {
    const to = await finishImport(url.searchParams.get("code") ?? "", url.searchParams.get("state") ?? "");
    return Response.redirect(new URL(to, url.origin).toString(), 302);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError("google import", msg).catch(() => {});
    return page(msg);
  }
}
