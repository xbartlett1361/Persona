// POST /api/join (form: token): spends a one-time invite, sets the session cookie, opens /welcome.
import { redeemInvite, SESSION_COOKIE, SESSION_DAYS } from "@/lib/access";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

export const POST = (req: Request) => guarded(async () => {
  const form = await req.formData().catch(() => null);
  const token = String(form?.get("token") ?? "");
  const r = await redeemInvite(decodeURIComponent(token));
  const origin = new URL(req.url).origin;
  if (!r) return Response.redirect(`${origin}/join/${encodeURIComponent(token || "used")}`, 303);
  const cookie = `${SESSION_COOKIE}=${r.session}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`;
  return new Response(null, { status: 303, headers: { Location: `${origin}/welcome`, "Set-Cookie": cookie, "Cache-Control": "no-store" } });
});
