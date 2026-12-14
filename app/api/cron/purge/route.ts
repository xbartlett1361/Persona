// Daily: permanently delete prospect workspaces past their auto-delete date,
// and screenshots older than 30 days that nobody pinned.
// Safe to call by anyone: it only removes what has already expired.
// (vercel.json schedules it; set CRON_SECRET in Vercel to lock it to Vercel's cron.)
import { purgeExpired, listWorkspaces } from "@/lib/workspaces";
import { purgeOldScreenshots } from "@/lib/files";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "not allowed" }, { status: 403 });
  const deleted = await purgeExpired();
  // Screenshots are kept 30 days unless pinned.
  const screenshots = await purgeOldScreenshots((await listWorkspaces()).map((w) => w.id));
  return Response.json({ deleted, screenshots });
}
