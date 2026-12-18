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
import { classifyTask, routeItem, TASK_TYPES, NON_CLIENT, shortLabel } from "./routing";
import { specOf, fit, checkLine, verifiable, type RuleCtx } from "./specs";
import { axesOf, closestAccount, similarity } from "./accounts";
import { pickFiles, fileRunItems, filesMarkdown } from "./files-context";
import { playFor, playLine, playMarkdown } from "./model";
import { systemFor, resolveSystem, systemMarkdown, visibleSystems, scrub } from "./systems";
import { inferAudience, inferStage, OUTREACH, STAGE_LABEL, type Stage } from "./audience";
import { handoffsFor, handoffAsk, handoffMarkdown, shortDate } from "./handoff";
import { precedentsFor, precedentsMarkdown } from "./precedents";
import { askFirst, askMarkdown, knownAnswers } from "./askfirst";

export type ContextRequest = { user: string; task: string; account?: string; taskType?: string; vault?: string; pending?: string; audience?: string; stage?: Stage }; // pending: a name waiting for "account or project?"
export type ContextResult = { markdown: string; account?: Account; used: RunItem[]; taskTypes: string[]; run: Run; skipped: { rule: string; because: string }[] };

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

// The run's audience and stage: given > the task text > the account (its group, then its brief).
export function runScope(req: { task: string; audience?: string; stage?: Stage }, taskTypes: string[], account?: Account) {
  const given = req.audience?.trim();
  const fromTask = given ? undefined : inferAudience(req.task);
  const fromAcct = given || fromTask || !account || account.kind === "project" ? undefined : (account.group && inferAudience(`for ${account.group}`)) || (account.brief ? inferAudience(account.brief) : undefined);
  const audience = given || fromTask || fromAcct;
  const audienceFrom = given ? "given" as const : fromTask ? "task" as const : fromAcct ? "account" as const : undefined;
  const stage = req.stage && OUTREACH_TYPES(taskTypes) ? req.stage : inferStage(req.task, taskTypes);
  const stageFrom = req.stage && OUTREACH_TYPES(taskTypes) ? "given" as const : stage ? "task" as const : undefined;
  return { audience, audienceFrom, stage, stageFrom };
}
const OUTREACH_TYPES = (t: string[]) => t.some((x) => OUTREACH.has(x)) || !t.length;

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

  const live = ws.items.filter((i) => canSee(ws, i, user, accountSlug) && i.type !== "built_system");
  // Routing: classify the task (or use the type the AI passed), then pick the
  // skills/systems tagged for it. Voice, design and hard rules always load.
  const taskTypes = req.taskType && TASK_TYPES[req.taskType] ? [req.taskType] : classifyTask(task);
  // A System for this job (v7): it carries the playbook sections and lessons it was built from, so those don't load twice.
  const sysItem = systemFor(ws, user, taskTypes, task, accountSlug);
  // When a System runs, old playbook sections that any System was migrated from stay out too: the migration put
  // what applies to this job into this System. Jobs no System covers still get the old text.
  const migrated = sysItem ? ws.items.filter((i) => i.type === "built_system" && i.status === "active").flatMap((i) => i.system?.provenance.migrated_from ?? []) : [];
  const folded = new Set(sysItem ? [...migrated, ...sysItem.system!.decisions.flatMap((d) => d.from ?? [])] : []);
  // Personal profile: sections and prompts always; personal skills/systems routed like the team's.
  const profile = live.filter((i) => i.scope === "me" && i.type !== "lesson" && i.type !== "example")
    .filter((i) => (i.type !== "skill" && i.type !== "system") || routeItem(i, taskTypes).ok)
    .filter((i) => !folded.has(i.id));
  const playbook = live
    .filter((i) => i.scope === "team" && i.type in ORDER && !folded.has(i.id))
    .map((i) => ({ i, r: routeItem(i, taskTypes) }))
    .filter((x) => x.r.ok)
    .sort((a, b) => Number(!a.i.always) - Number(!b.i.always) || ORDER[a.i.type] - ORDER[b.i.type]);
  // Rules: each lesson's spec says where it applies. Only the ones for this task load; the ones that
  // might (right type, another audience) are named; the rest are counted.
  // Who it's for and where it sits: passed by the AI, else read from the task, else from the account.
  const scope = runScope(req, taskTypes, account);
  const ruleCtx: RuleCtx = { taskTypes, account: account ? { slug: account.slug, name: account.name, group: account.group, brief: account.brief, kind: account.kind } : undefined, text: task, audience: scope.audience, stage: scope.stage };
  const rated = live.filter((i) => i.type === "lesson" && !folded.has(i.id)).map((l) => { const spec = specOf(ws, l); return { l, spec, f: fit(spec, ruleCtx) }; });
  const lessons = rated.filter((r) => r.f.fit === "yes").map((r) => r.l);
  const maybeRules = rated.filter((r) => r.f.fit === "maybe");
  const leftOut = rated.filter((r) => r.f.fit === "no");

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
  const resolved = sysItem ? resolveSystem(ws, sysItem.system!, { account, taskTypes, audience: scope.audience, stage: scope.stage, text: task }) : undefined;
  // v9: earlier work on this account that this job can reuse (a research brief, the angle a sequence used).
  const hand = handoffsFor(ws, account?.slug, sysItem?.system);
  const handAsk = handoffAsk(ws, user, account?.slug, sysItem, taskTypes);
  // v9: precedents. How this team decided the same kind of job for the same group before, and how it went.
  const clientWork = taskTypes.some((t) => !NON_CLIENT.has(t));
  // v9: ask first. The 1-3 things only the user knows, skipped when the account or an earlier answer covers them.
  const askQs = askFirst(ws, { account, taskTypes, audience: scope.audience, systemAsk: resolved?.ask, clientWork });
  const known = knownAnswers(ws, account?.slug);
  const prec = clientWork && taskTypes[0] ? precedentsFor(ws, { id: "", taskType: taskTypes[0], group: project ? undefined : account?.group, audience: scope.audience }, project ? undefined : account) : [];
  const used: RunItem[] = [
    ...(sysItem ? [{ id: sysItem.id, type: sysItem.type, title: `${sysItem.system!.name} v${sysItem.system!.version}`, why: "the System for this job" }] : []),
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
    ...prec.map((p) => ({ id: p.runs[p.runs.length - 1], type: "precedent" as const, title: scrub(ws, p.choice).slice(0, 80), why: `precedent: ${p.runs.length} past run${p.runs.length === 1 ? "" : "s"}` })),
    ...hand.found.map((f) => ({ id: f.run.id, type: "handoff" as const, title: `${f.from} handoff (${shortDate(f.run.handoff!.at)})`, why: "earlier work on this account" })),
  ];

  const run: Run = {
    id: newId("r-"), user, task, taskType: taskTypes[0] ?? "unclear", account: account?.slug, group: account?.group,
    diagnosis, used, createdAt: now(), play: play?.play.id,
    ...(scope.audience ? { audience: scope.audience, audienceFrom: scope.audienceFrom } : {}),
    ...(scope.stage ? { stage: scope.stage, stageFrom: scope.stageFrom } : {}),
    ...(maybeRules.length ? { maybe: maybeRules.map((r) => r.l.id) } : {}),
    ...(sysItem ? { system: { id: sysItem.id, version: sysItem.system!.version, name: sysItem.system!.name } } : {}),
    ...(askQs.length ? { asked: askQs } : {}),
    matched: match ? { slug: match.account.slug, name: match.account.name, score: match.score } : undefined,
  };

  // ---------- first lines: what was loaded ----------
  const loaded: string[] = [];
  if (sysItem) loaded.push(`System: ${sysItem.system!.name} v${sysItem.system!.version}`);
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
  for (const f of hand.found) loaded.push(`the ${f.from} handoff`);
  if (prec.length) loaded.push(`${prec.length} precedent${prec.length > 1 ? "s" : ""}`);

  const out: string[] = [];
  out.push(`Persona loaded ${used.length} items: ${loaded.join(", ") || "nothing yet"}`);
  out.push(taskTypes.length
    ? `Task type: ${taskTypes.map((t) => TASK_TYPES[t].label).join(", ")}. Persona loaded what applies; don't ask which System.${taskTypes.every((t) => NON_CLIENT.has(t)) ? " This isn't client work: client rules (emails, proposals, ads) don't apply." : ""}`
    : `Task type: unclear. Persona loaded only voice, hard rules and rules with no task-type limit. Before drafting, call get_context again with task_type (one of: ${Object.keys(TASK_TYPES).join(", ")}).`);
  // v8: the Systems this person has (installed from a pack or built), by name, so the AI can use or tune them.
  const mine = sysItem ? [] : visibleSystems(ws, user, accountSlug).sort((a, b) => a.system!.name.localeCompare(b.system!.name)).slice(0, 10);
  if (mine.length) out.push(`Your Systems (each loads by itself for its job; tune one with update_system): ${mine.map((i) => `${i.system!.name} (${i.system!.trigger.task_types.map((t) => TASK_TYPES[t]?.label.split(" / ")[0].toLowerCase() ?? t).join(", ")})`).join(", ")}.`);
  const scopeLine = [
    scope.audience ? `For: ${scope.audience}${scope.audienceFrom === "given" ? "" : ` (read from the ${scope.audienceFrom}; pass audience if that's wrong)`}` : taskTypes.some((t) => OUTREACH.has(t)) ? "For: audience unknown (pass audience to get_context and review_output so audience rules apply or skip)" : "",
    scope.stage ? `Stage: ${STAGE_LABEL[scope.stage].replace(/^a /, "")}${scope.stageFrom === "given" ? "" : " (read from the task)"}` : "",
  ].filter(Boolean).join(" · ");
  if (scopeLine) out.push(scopeLine);
  out.push(`Run ID: ${run.id}`);
  // The lean protocol: only what this run needs, once. The account type, matched work and play go back to
  // the card from the run itself, so the AI no longer fills a rationale template.
  out.push(
    "",
    "## How to use this",
    ...(project ? ["- A project: no signals or plays. Use its brief, files and lessons."] : account ? ["- Diagnose the account in one line (signals, group) before drafting."] : []),
    "- The rules below override skills and your defaults; follow (trial) ones unless they clearly don't fit, and say so. Other accounts' notes are reasoning only: never their sentences or names.",
    ...(play ? ["- Use the play's formula and angle."] : []),
    "- Mark lines only the user can write as [[YOU: what goes here]].",
    ...(handAsk ? [`- ${handAsk}`] : []),
    `- Then call review_output("${run.id}") with the draft, rationale.rules_applied (the lessons you followed, as worded here), ${clientWork ? "decisions (1-3 {choice, over, because}), " : ""}taste_points, next_prompts, proposed_lessons and recurrence. Don't recite this context.`,
    `- If you create the email in Gmail, end its HTML with <!-- persona:${run.id} --> (never in text the user copies).`,
  );

  out.push(...askMarkdown(askQs, known));
  if (profile.length) {
    out.push("", `## ${user}'s personal profile`);
    for (const i of profile) out.push(`### ${i.title}`, i.body);
  }
  if (playbook.length) {
    out.push("", "## Team voice and playbook");
    for (const { i } of playbook) out.push(`### ${i.title}`, i.body);
  }
  out.push(...rulesMarkdown(ws, rated.filter((r) => r.f.fit === "yes"), maybeRules.map((r) => r.l), leftOut, taskTypes));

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
    if (sig.length < axes.length && !askQs.length) out.push(`(Missing signals: ${axes.filter((a) => !account.signals?.[a.id]).map((a) => a.name.toLowerCase()).join(", ")}. Save them with save_client_brief when known.)`);
  } else {
    out.push(
      `## Client: ${asked}`,
      `No brief saved for "${asked}" yet. Before writing, research ${asked} on the web (what they do, size, recent news, likely problems) and call save_client_brief with a concise brief and its signals (${axes.map((a) => a.id).join(", ")}), then continue the task.`,
    );
  }

  out.push(...handoffMarkdown(hand, (t) => scrubNames(ws, t, account?.slug)));
  if (play) out.push("", ...playMarkdown(ws, play.play, play.group, play.how));
  out.push(...precedentsMarkdown(ws, prec));
  if (sysItem && resolved) out.push(...systemMarkdown(sysItem, resolved, !account, hand.found.map((f) => f.from), true));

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

  const skipped = (resolved?.decisions ?? []).filter((x) => x.status === "skip").map((x) => ({ rule: x.d.rule, because: x.because }));
  return { markdown: out.join("\n"), account, used, taskTypes, run, skipped };
}

type Rated = { l: Item; spec: ReturnType<typeof specOf> };

// The rules, grouped for the AI: what the server will verify, what's judgment (with why, when it bends,
// one example each), what's loaded but probably not for this task (names only), and what was left out.
function rulesMarkdown(ws: Workspace, on: Rated[], maybe: Item[], off: Rated[], taskTypes: string[]): string[] {
  const out: string[] = [];
  const tag = (l: Item) => `${lessonTag(ws, l)}${l.status === "trial" ? " (trial)" : ""}`;
  const checked = on.filter((r) => r.spec.checks.some(verifiable));
  const judged = on.filter((r) => !r.spec.checks.some(verifiable) || r.spec.checks.some((c) => c.type === "judgment"));
  if (on.length || maybe.length || off.length) out.push("", "## Rules for this task");
  if (checked.length) {
    out.push("### Checks Persona will verify on the draft");
    for (const { l, spec } of checked) out.push(`- ${tag(l)} ${l.title} → ${spec.checks.filter(verifiable).map(checkLine).join("; ")}`);
  }
  if (judged.length) {
    out.push("### Judgment rules (follow these; Persona asks you about them after the draft)");
    for (const { l, spec } of judged) {
      out.push(`- ${tag(l)} ${l.title}`);
      const q = spec.checks.filter((c) => c.type === "judgment").map((c) => checkLine(c));
      const detail = [q.length ? `Test: ${q.join(" ")}` : "", spec.why ? `Why: ${spec.why}` : "", spec.bends_when ? `Bends when: ${spec.bends_when}` : ""].filter(Boolean).join(" · ");
      if (detail) out.push(`  ${detail}`);
      const ex = [spec.examples.fires_on ? `Fires on: ${spec.examples.fires_on.split(";")[0].trim()}` : "", spec.examples.does_not_fire_on ? `Doesn't fire on: ${spec.examples.does_not_fire_on.split(";")[0].trim()}` : ""].filter(Boolean).join(" · ");
      if (ex) out.push(`  ${ex}`);
    }
  }
  if (maybe.length) {
    out.push("### Loaded but probably not for this task (don't apply these unless the user asks)");
    for (const l of maybe) out.push(`- ${l.title}`);
  }
  if (off.length) {
    const by = new Map<string, number>();
    for (const { spec } of off) {
      const t = spec.applies_when.task_types;
      const k = t.includes("any") || !t.length ? "general" : shortLabel(t[0]);
      by.set(k, (by.get(k) ?? 0) + 1);
    }
    const parts = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`);
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
    out.push(`${list} rule${off.length > 1 ? "s" : ""} not loaded: ${taskTypes.length ? `task is ${shortLabel(taskTypes[0])}` : "task type unclear"}.`);
  }
  return out;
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
