// The phone says hello.
//   POST, Authorization: Bearer <capture key>  → "Connected ✓" (the shortcut shows it). Saves nothing.
//   GET ?c=<connect code>                       → {status: "connected" | "waiting" | "unknown"}
// /capture/connected asks with the one-time code from Connect, so it shows
// "Phone connected ✓" only once this ping has arrived. The code reveals nothing else.
import { findCaptureKey, bearer, pingCaptureKey, connectStatus, INVALID_KEY } from "@/lib/capture";

export const dynamic = "force-dynamic";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" };
const text = (status: number, body: string) => new Response(body, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(req: Request) {
  const key = await findCaptureKey(bearer(req)).catch(() => undefined);
  if (!key) return text(401, INVALID_KEY);
  let device = "ios-shortcut";
  try { const b = await req.json(); if (typeof b?.source === "string") device = b.source; } catch { /* no body */ }
  await pingCaptureKey(key, device);
  return text(200, "Connected ✓");
}

export async function GET(req: Request) {
  const status = await connectStatus(new URL(req.url).searchParams.get("c"));
  return Response.json({ status }, { headers: { "Cache-Control": "no-store" } });
}
