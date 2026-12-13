// Daily: permanently delete prospect workspaces past their auto-delete date.
// Safe to call by anyone: it only removes what has already expired.
// (vercel.json schedules it; set CRON_SECRET in Vercel to lock it to Vercel's cron.)
import { purgeExpired } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "not allowed" }, { status: 403 });
  const deleted = await purgeExpired();
  return Response.json({ deleted });
}
