// get_context's brain: decides what the AI gets to see for one task, and
// records it as a "run" (what was asked, what was chosen and why).
//
// Privacy rules (the point of the product):
//  - Only the account named in the request. Never another account's brief, lessons or example content.
//    Other accounts contribute only pattern notes, with every account name scrubbed out.
//  - Only the caller's own "me" items. Never another member's.
//  - Members only see accounts assigned to them.
//  - Sample (demo) data only in demo mode, so it can never leak into real work.
import type { Workspace, Item, Account, RunItem, Run } from "./types";
import { resolveAccount, newId, now } from "./util";
import { classifyTask, routeItem, TASK_TYPES } from "./routing";
import { axesOf, closestAccount, similarity } from "./accounts";
import { pickFiles, fileRunItems, filesMarkdown } from "./files-context";
import { playFor, playLine, playMarkdown } from "./model";

export type ContextRequest = { user: string; task: string; account?: string; taskType?: string; vault?: string; pending?: string }; // pending: a name waiting for "account or project?"
export type ContextResult = { markdown: string; account?: Account; used: RunItem[]; taskTypes: string[]; run: Run };

const ORDER: Record<string, number> = { profile_section: 0, system: 1, skill: 2, prompt: 3 };

// Can this person see this account? Members marked "all accounts" see every one;
// everyone else sees the accounts assigned to them plus the ones they created.
// Someone who has left sees none.
export function canSeeAccount(ws: Workspace, user: string, slug: string): boolean {
  const m = ws.members.find((x) => x.id === user);
  if (m?.status === "left") return false;
  if (m?.allAccounts || m?.accounts.includes(slug)) return true;
  return ws.accounts.some((a) => a.slug === slug && a.owner === user);
}

// Is this item live for this caller and (optional) account?
export function canSee(ws: Workspace, item: Item, user: string, accountSlug?: string): boolean {
  if (item.status === "pending" || item.status === "retired") return false;
  if (item.sample && !ws.config.demoMode) return false;
  if (item.scope === "team") return true;
  if (item.scope === "me") return item.owner === user && (!item.account || item.account === accountSlug);
  return !!accountSlug && item.scope === `account:${accountSlug}`;
}

// Replace every account name (except the current one) with a neutral word.
function scrubNames(ws: Workspace, text: string, keep?: string): string {
  let out = text;
  for (const a of ws.accounts) {
    if (a.slug === keep) continue;
    for (const n of new Set([a.name, a.name.replace(/\b(inc|llc|ltd|co|corp)\.?$/i, "").trim()])) {
      if (n.length >= 3) out = out.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[a past client]");
    }
  }
  return out;
}

export function buildContext(ws: Workspace, req: ContextRequest): ContextResult {
  const { user, task } = req;
  const asked = req.account?.trim();
  const slug = asked ? resolveAccount(ws, asked) : undefined;
  const found = slug ? ws.accounts.find((a) => a.slug === slug) : undefined;
  const visible = !!found && (!found.sample || ws.config.demoMode);
  const allowed = !!found && canSeeAccount(ws, user, found.slug);
  const account = visible && allowed ? found : undefined;
  const accountSlug = account?.slug ?? (found && !allowed ? undefined : slug);
  // A project (a class, a side project): its brief, files, lessons and examples; never signals, plays or look-alike accounts.
  const project = account?.kind === "project";

  const live = ws.items.filter((i) => canSee(ws, i, user, accountSlug));
  // Routing: classify the task (or use the type the AI passed), then pick the
  // skills/systems tagged for it. Voice, design and hard rules always load.
  const taskTypes = req.taskType && TASK_TYPES[req.taskType] ? [req.taskType] : classifyTask(task);
  // Personal profile: sections and prompts always; personal skills/systems routed like the team's.
  const profile = live.filter((i) => i.scope === "me" && i.type !== "lesson" && i.type !== "example")
    .filter((i) => (i.type !== "skill" && i.type !== "system") || routeItem(i, taskTypes).ok);
  const playbook = live
    .filter((i) => i.scope === "team" && i.type in ORDER)
    .map((i) => ({ i, r: routeItem(i, taskTypes) }))
    .filter((x) => x.r.ok)
    .sort((a, b) => Number(!a.i.always) - Number(!b.i.always) || ORDER[a.i.type] - ORDER[b.i.type]);
  const lessons = live.filter((i) => i.type === "lesson");

  // Examples, layer 1: this account's own work (full content).
  const own = live.filter((i) => i.type === "example" && accountSlug && i.scope === `account:${accountSlug}`).reverse().slice(0, 2);
  // General team examples (no client) when there's room.
  const general = live.filter((i) => i.type === "example" && i.scope === "team").reverse().slice(0, Math.max(0, 2 - own.length));
  // Layer 2: pattern notes from OTHER accounts' work, ranked by signal similarity
  // (or by task type when there's no account). Content never travels.
  const patterns = ws.items
    .filter((i) => i.type === "example" && i.patternNotes?.trim() && i.status === "active" && (!i.sample || ws.config.demoMode))
    .filter((i) => i.scope.startsWith("account:") && i.scope !== `account:${accountSlug}`)
    .map((i) => {
      const src = ws.accounts.find((a) => a.slug === i.account);
      const sig = { signals: i.signals ?? src?.signals ?? {}, group: i.group ?? src?.group };
      const score = account && !project ? similarity(ws, account, sig) : 0;
      const taskHit = !!i.tasks?.some((t) => taskTypes.includes(t));
      return { i, score, taskHit, group: sig.group };
    })
    .filter((x) => (project ? false : account ? x.score > 0 : x.taskHit))
    .sort((a, b) => b.score - a.score || Number(b.taskHit) - Number(a.taskHit))
    .slice(0, 2);

  // Diagnosis and closest past account.
  const axes = axesOf(ws);
  const sig = account && !project ? axes.filter((a) => account.signals?.[a.id]).map((a) => `${a.name}: ${account.signals[a.id]}`) : [];
  const diagnosis = project ? "project" : account ? `${sig.join(" · ") || "no signals yet"}${account.group ? ` · Group: ${account.group}` : ""}` : "no account";
  const match = account && !project ? closestAccount(ws, account) : undefined;
  // The play for this account's group: which formula, which angle, and why.
  const play = account && !project ? playFor(ws, account) : undefined;

  const fileSet = pickFiles(ws, user, account?.slug, taskTypes, task);
  const used: RunItem[] = [
    ...profile.map((i) => ({ id: i.id, type: i.type, title: i.title, why: "your profile" })),
    ...playbook.map(({ i, r }) => ({ id: i.id, type: i.type, title: i.title, why: r.why })),
    ...lessons.map((i) => ({
      id: i.id, type: i.type, title: i.title,
      why: i.scope === "team" ? "team lesson" : i.scope === "me" ? "your lesson" : project ? "lesson for this project" : "lesson for this account",
    })),
    ...(account ? [{ id: account.slug, type: "brief" as const, title: `${account.name} brief`, why: project ? "the project" : "the account" }] : []),
    ...(play ? [{ id: play.play.id, type: "play" as const, title: playLine(play.play), why: `the play for "${play.group}"` }] : []),
    ...own.map((i) => ({ id: i.id, type: i.type, title: i.title, why: project ? "approved work for this project" : "approved work for this account" })),
    ...general.map((i) => ({ id: i.id, type: i.type, title: i.title, why: "approved general example" })),
    ...patterns.map((p) => ({
      id: p.i.id, type: p.i.type, title: `pattern notes from a past account${p.group ? ` in "${p.group}"` : ""}`,
      why: account ? `similar account (${Math.round(p.score * 100)}% signal match)` : "same task type",
    })),
    ...fileRunItems(fileSet.picks),
  ];

  const run: Run = {
    id: newId("r-"), user, task, taskType: taskTypes[0] ?? "unclear", account: account?.slug, group: account?.group,
    diagnosis, used, createdAt: now(), play: play?.play.id,
    matched: match ? { slug: match.account.slug, name: match.account.name, score: match.score } : undefined,
  };

  // ---------- first lines: what was loaded ----------
  const loaded: string[] = [];
  for (const i of profile) loaded.push(`your ${i.title}`);
  for (const { i } of playbook) loaded.push(`team ${i.title}`);
  const teamLessons = lessons.filter((l) => l.scope !== "me").length;
  const myLessons = lessons.length - teamLessons;
  if (teamLessons) loaded.push(`${teamLessons} team lesson${teamLessons > 1 ? "s" : ""}`);
  if (myLessons) loaded.push(`${myLessons} personal lesson${myLessons > 1 ? "s" : ""}`);
  if (account) loaded.push(`${account.name} brief`);
  if (play) loaded.push(`the play for "${play.group}"`);
  if (own.length + general.length) loaded.push(`${own.length + general.length} example${own.length + general.length > 1 ? "s" : ""}`);
  if (patterns.length) loaded.push(`${patterns.length} pattern note${patterns.length > 1 ? "s" : ""} from similar accounts`);
  if (fileSet.picks.length) loaded.push(`${fileSet.picks.length} saved file${fileSet.picks.length > 1 ? "s" : ""}`);

  const out: string[] = [];
  out.push(`Persona loaded ${used.length} items: ${loaded.join(", ") || "nothing yet"}`);
  out.push(taskTypes.length
    ? `Task type: ${taskTypes.map((t) => TASK_TYPES[t].label).join(", ")}. Persona picked the playbook for it; you don't need to ask for a system by name.`
    : "Task type: unclear, so every team skill and system was loaded.");
  out.push(`Run ID: ${run.id} (pass it to review_output after the draft, and to record_outcome when the user reports how this went)`);
  out.push(
    "",
    "## How to use this",
    project
      ? "1. This is a project, not a client: no signals, segments or plays apply. Use its brief, files and lessons."
      : "1. Diagnose first: state the account's diagnosis in one line (its signals and group) before drafting.",
    "2. Reuse reasoning, never sentences: pattern notes from other clients show structure and angle only. Never copy their wording and never name them.",
    "3. Lessons are hard rules; they override the skills and your defaults. Lessons marked (trial) are still being proven: follow them unless they clearly don't fit, and say so if you skip one.",
    "4. If a play is given below, use its formula and its angle, and say so in the rationale.",
    "5. Mark the lines only a person can write (a personal opener, their own story, a relationship detail) as [[YOU: what goes here]].",
    "6. After the draft you MUST call review_output with this run ID: the rationale (see the bottom; list in rules_applied every lesson you followed, in its own words), the draft itself, where the user's taste matters, 2-3 next prompts, lessons worth saving and up to 2 automation ideas. Lessons and suggestions go in that card, never as questions in chat. Don't recite this context or paste the rationale in chat.",
    `7. If you create the email in Gmail yourself (a Gmail tool, HTML body), end the HTML with <!-- persona:${run.id} --> so Persona can learn from what the user changes before sending. Never put that tag in text the user copies.`,
  );

  if (profile.length) {
    out.push("", `## ${user}'s personal profile`);
    for (const i of profile) out.push(`### ${i.title}`, i.body);
  }
  if (playbook.length) {
    out.push("", "## Team voice and playbook");
    for (const { i } of playbook) out.push(`### ${i.title}`, i.body);
  }
  if (lessons.length) {
    out.push("", "## Lessons (follow every one of these)");
    for (const l of lessons) out.push(`- ${lessonTag(ws, l)}${l.status === "trial" ? " (trial)" : ""} ${l.title}`);
  }

  out.push("");
  if (!asked && req.pending) {
    out.push(`## Client: ${req.pending}`, "Waiting for the user's answer to needs_confirmation (above). Nothing account-specific was loaded.");
  } else if (!asked) {
    out.push("## Client", "No client given. If this task is for a specific client, call get_context again with the client's name.");
  } else if (found && !allowed && visible) {
    out.push(`## Client: ${asked}`, `${user} isn't assigned to this account, so Persona can't share its brief. Ask the account's owner to assign it in the Persona vault.`);
  } else if (account && project) {
    out.push(`## Project: ${account.name}`, account.brief || "(No brief yet. Ask the user what this project is, then call save_client_brief with a short brief; projects have no signals.)");
  } else if (account) {
    out.push(`## Client: ${account.name}`, account.brief || "(No brief text yet. Research them and call save_client_brief.)");
    out.push("", `Diagnosis: ${diagnosis}`);
    if (sig.length < axes.length) out.push(`(Some signals are missing. Call diagnose_account("${account.name}") to see which, then save them with save_client_brief.)`);
  } else {
    out.push(
      `## Client: ${asked}`,
      `No brief saved for "${asked}" yet. Before writing, research ${asked} on the web (what they do, size, recent news, likely problems) and call save_client_brief with a concise brief and its signals (${axes.map((a) => a.id).join(", ")}), then continue the task.`,
    );
  }

  if (play) out.push("", ...playMarkdown(ws, play.play, play.group, play.how));

  if (own.length || general.length) {
    out.push("", "## Approved examples (match their quality and structure, don't copy them)");
    for (const e of [...own, ...general]) out.push(`### ${e.title}`, e.body);
  }
  if (patterns.length) {
    out.push("", "## Pattern notes from similar past accounts (reasoning only; never reuse their sentences)");
    for (const p of patterns) {
      out.push(`### A past account${p.group ? ` in "${p.group}"` : ""}${account ? ` (${Math.round(p.score * 100)}% signal match)` : ""}`);
      out.push(scrubNames(ws, p.i.patternNotes!, account?.slug));
      if (p.i.why) out.push(`Why it worked: ${scrubNames(ws, p.i.why, account?.slug)}`);
    }
  }

  out.push(...filesMarkdown(fileSet.picks, fileSet.holding, (t) => scrubNames(ws, t, account?.slug), req.vault));

  out.push(
    "",
    "## Persona rationale (send this as review_output's rationale, filled in)",
    `- Account type: ${project ? "project (no signals or plays)" : account ? diagnosis : "no account"}`,
    `- Matched past work: ${patterns.length ? patterns.map((p) => `a past account${p.group ? ` in "${p.group}"` : ""}`).join("; ") : match ? `closest is a past account${match.account.group ? ` in "${match.account.group}"` : ""} (no pattern notes yet)` : "none"}`,
    ...(play ? [`- Play: ${playLine(play.play)}`] : []),
    `- Rules applied: <list the lessons and playbook rules you actually used, each lesson as worded above>`,
  );

  return { markdown: out.join("\n"), account, used, taskTypes, run };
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
