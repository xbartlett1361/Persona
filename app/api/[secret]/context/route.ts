// Read-only context for other tools (scripts, Zapier, Clay, a custom GPT action):
//   GET /api/SECRET/context?task=Draft+a+proposal&account=Acme&user=xander
//   add &format=md for plain markdown; default is JSON.
// Same rules as get_context (assignment, personal items, sample data) but it
// doesn't record a run, because nothing is being written yet.
import { WRONG_SECRET, normalizeUser } from "@/lib/util";
import { loadWorkspace } from "@/lib/repo";
import { buildContext } from "@/lib/context";

import { scoped, currentAccess, denied } from "@/lib/access";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";

async function getImpl(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  if (!currentAccess()) return Response.json({ error: WRONG_SECRET }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const task = q.get("task")?.trim();
  if (!task) return Response.json({ error: "add ?task=… (what you want done, e.g. task=Draft a proposal)" }, { status: 400 });
  const user = normalizeUser(q.get("user") ?? "") || "xander";
  const ws = await loadWorkspace();
  if (ws.members.find((m) => m.id === user)?.status === "left") return Response.json({ error: `${user} has left the team` }, { status: 403 });
  const r = buildContext(ws, { user, task, account: q.get("account") ?? undefined, taskType: q.get("task_type") ?? undefined });
  r.markdown = r.markdown.replace(/^Run ID: .*\n/m, ""); // read-only: no run is recorded
  if (q.get("format") === "md") return new Response(r.markdown, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" } });
  return Response.json(
    { user, task, taskTypes: r.taskTypes, account: r.account ? { name: r.account.name, slug: r.account.slug, group: r.account.group, signals: r.account.signals } : null, diagnosis: r.run.diagnosis, used: r.run.used, markdown: r.markdown },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Pinned to the workspace that was active when the request arrived.
export const GET = (req: Request, ctx: { params: Promise<{ secret: string }> }) => guarded(async () => scoped((await ctx.params).secret, () => getImpl(req, ctx), denied, req));
