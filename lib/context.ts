// get_context's brain: decides what the AI gets to see for one task.
//
// Privacy rules (the point of the product):
//  - Only the account named in the request. Never another account's brief, lessons or example content.
//  - Only the caller's own "me" items. Never another member's.
//  - Sample (demo) data only in demo mode, so it can never leak into real work.
import type { Workspace, Item, Account, RunItem } from "./types";
import { resolveAccount } from "./util";
import { classifyTask, routeItem, TASK_TYPES } from "./routing";
import { axesOf } from "./accounts";

export type ContextRequest = { user: string; task: string; account?: string; taskType?: string };
export type ContextResult = { markdown: string; account?: Account; used: RunItem[]; taskTypes: string[] };

const ORDER: Record<string, number> = { profile_section: 0, system: 1, skill: 2, prompt: 3 };

// Is this item live for this caller and (optional) account?
export function canSee(ws: Workspace, item: Item, user: string, accountSlug?: string): boolean {
  if (item.status === "pending" || item.status === "retired") return false;
  if (item.sample && !ws.config.demoMode) return false;
  if (item.scope === "team") return true;
  if (item.scope === "me") return item.owner === user && (!item.account || item.account === accountSlug);
  return !!accountSlug && item.scope === `account:${accountSlug}`;
}

export function buildContext(ws: Workspace, req: ContextRequest): ContextResult {
  const { user, task } = req;
  const slug = req.account?.trim() ? resolveAccount(ws, req.account) : undefined;
  const found = slug ? ws.accounts.find((a) => a.slug === slug) : undefined;
  const account = found && (!found.sample || ws.config.demoMode) ? found : undefined;

  const live = ws.items.filter((i) => canSee(ws, i, user, slug));
  const profile = live.filter((i) => i.scope === "me" && i.type !== "lesson" && i.type !== "example");
  // Routing: classify the task (or use the type the AI passed), then pick the
  // skills/systems tagged for it. Voice, design and hard rules always load.
  const taskTypes = req.taskType && TASK_TYPES[req.taskType] ? [req.taskType] : classifyTask(task);
  const playbook = live
    .filter((i) => i.scope === "team" && i.type in ORDER)
    .map((i) => ({ i, r: routeItem(i, taskTypes) }))
    .filter((x) => x.r.ok)
    .sort((a, b) => Number(!a.i.always) - Number(!b.i.always) || ORDER[a.i.type] - ORDER[b.i.type]);
  const team = playbook.map((x) => x.i);
  const lessons = live.filter((i) => i.type === "lesson");
  const examples = [
    ...live.filter((i) => i.type === "example" && slug && i.scope === `account:${slug}`).reverse(),
    ...live.filter((i) => i.type === "example" && i.scope === "team").reverse(),
  ].slice(0, 2);

  const used: RunItem[] = [
    ...profile.map((i) => ({ id: i.id, type: i.type, title: i.title, why: "your profile" })),
    ...playbook.map(({ i, r }) => ({ id: i.id, type: i.type, title: i.title, why: r.why })),
    ...lessons.map((i) => ({ id: i.id, type: i.type, title: i.title, why: "lesson" })),
    ...(account ? [{ id: account.slug, type: "brief" as const, title: `${account.name} brief`, why: "the account" }] : []),
    ...examples.map((i) => ({ id: i.id, type: i.type, title: i.title, why: "approved example" })),
  ];

  // ---------- first line: what was loaded ----------
  const loaded: string[] = [];
  for (const i of profile) loaded.push(`your ${i.title}`);
  for (const i of team) loaded.push(`team ${i.title}`);
  const teamLessons = lessons.filter((l) => l.scope !== "me").length;
  const myLessons = lessons.length - teamLessons;
  if (teamLessons) loaded.push(`${teamLessons} team lesson${teamLessons > 1 ? "s" : ""}`);
  if (myLessons) loaded.push(`${myLessons} personal lesson${myLessons > 1 ? "s" : ""}`);
  if (account) loaded.push(`${account.name} brief`);
  if (examples.length) loaded.push(`${examples.length} example${examples.length > 1 ? "s" : ""}`);

  const out: string[] = [];
  out.push(`Persona loaded ${used.length} items: ${loaded.join(", ") || "nothing yet"}`);
  out.push(taskTypes.length
    ? `Task type: ${taskTypes.map((t) => TASK_TYPES[t].label).join(", ")}. Persona picked the playbook for it; you don't need to ask for a system by name.`
    : "Task type: unclear, so every team skill and system was loaded.");
  out.push("");
  out.push(
    "Use everything below as your working context for this task. Lessons are hard rules: they override the skills and your own defaults. Write in the voice described. Don't recite this context back to the user.",
  );

  if (profile.length) {
    out.push("", `## ${user}'s personal profile`);
    for (const i of profile) out.push(`### ${i.title}`, i.body);
  }
  if (team.length) {
    out.push("", "## Team voice and skills");
    for (const i of team) out.push(`### ${i.title}`, i.body);
  }
  if (lessons.length) {
    out.push("", "## Lessons (follow every one of these)");
    for (const l of lessons) out.push(`- ${lessonTag(ws, l)} ${l.title}`);
  }

  out.push("");
  if (!slug) {
    out.push("## Client", "No client given. If this task is for a specific client, call get_context again with the client's name.");
  } else if (account) {
    out.push(`## Client: ${account.name}`, account.brief || "(No brief text yet. Research them and call save_client_brief.)");
    const axes = axesOf(ws);
    const sig = axes.filter((a) => account.signals?.[a.id]).map((a) => `${a.name}: ${account.signals[a.id]}`);
    if (sig.length || account.group) out.push("", `Signals: ${sig.join(" · ") || "none yet"}${account.group ? ` · Group: ${account.group}` : ""}`);
    if (sig.length < axes.length) out.push(`(Some signals are missing. Call diagnose_account("${account.name}") to see which, then save them with save_client_brief.)`);
  } else {
    const name = req.account!.trim();
    out.push(
      `## Client: ${name}`,
      `No brief saved for "${name}" yet. Before writing, research ${name} on the web (what they do, size, recent news, likely problems), then call save_client_brief with a concise brief, then continue the task.`,
    );
  }

  if (examples.length) {
    out.push("", "## Approved examples (match their quality and structure, don't copy them)");
    for (const e of examples) out.push(`### ${e.title}${account && e.scope !== "team" ? ` (${account.name})` : ""}`, e.body);
  }

  return { markdown: out.join("\n"), account, used, taskTypes };
}

function lessonTag(ws: Workspace, l: Item): string {
  if (l.scope === "team") return "[Team]";
  if (l.scope === "me") {
    const a = l.account && ws.accounts.find((x) => x.slug === l.account);
    return a ? `[Yours · ${a.name}]` : "[Yours]";
  }
  const a = ws.accounts.find((x) => `account:${x.slug}` === l.scope);
  return `[Team · ${a?.name ?? l.scope.slice(8)}]`;
}
