// Mondays: email the Monday report to each workspace owner (see lib/report-send.ts).
// Only Vercel's cron may call it: with CRON_SECRET set, its Bearer header; without, Vercel's cron user agent.
import { sendReports } from "@/lib/report-send";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const ok = secret ? req.headers.get("authorization") === `Bearer ${secret}` : /vercel-cron/i.test(req.headers.get("user-agent") ?? "");
  if (!ok) return Response.json({ error: "not allowed" }, { status: 403 });
  return Response.json({ results: await sendReports() });
}
