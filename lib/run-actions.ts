// v10: what a person does with a run (answer a card, undo, accept a lesson, pause, take a number), shared by
// the MCP tools and the vault, so both say and store exactly the same thing.
import { loadWorkspace, putItem, putSysRun } from "./repo";
import { canSeeAccount } from "./context";
import { newId, now } from "./util";
import { bump, specToDecision, parseSystem, scrub, THRESHOLD } from "./systems";
import type { Workspace, Item, SystemRun, SystemSpec, CardChoice } from "./types";
import { candidateFor, whyLine, numbersOf } from "./runs";

export class RunRefused extends Error {}
const refuse = (m: string) => new RunRefused(m);

export function visibleSystems(ws: Workspace, user: string): Item[] {
  return ws.items.filter((i) => i.type === "built_system" && i.system && i.status === "active" && (!i.sample || ws.config.demoMode)
    && (i.scope === "team" || (i.scope === "me" && i.owner === user) || (i.scope.startsWith("account:") && canSeeAccount(ws, user, i.scope.slice(8)))));
}
export function findVisibleSystem(ws: Workspace, user: string, ref: string): Item | undefined {
  const r = ref.trim().toLowerCase();
  const all = visibleSystems(ws, user);
  return all.find((i) => i.id === ref.trim()) ?? all.find((i) => i.system!.name.toLowerCase() === r) ?? all.find((i) => i.system!.name.toLowerCase().includes(r));
}
export function visibleRun(ws: Workspace, user: string, runId: string): { run: SystemRun; sys: Item } {
  const run = (ws.sysruns ?? []).find((r) => r.id === runId.trim());
  const sys = run ? visibleSystems(ws, user).find((i) => i.id === run.system) : undefined;
  if (!run || !sys) throw refuse(`no run "${runId}" you can see`);
  return { run, sys };
}

// The v10 parts of a System survive a rebuild or an update (parseSystem builds a fresh object).
export function keepRunState(next: SystemSpec, prev?: SystemSpec): SystemSpec {
  if (!prev) return next;
  const out: SystemSpec = { ...next };
  for (const k of ["run", "goal", "metric", "always_raise", "suppress", "memory"] as const) if (prev[k] !== undefined && out[k] === undefined) (out as Record<string, unknown>)[k] = prev[k];
  out.numbers = numbersOf(out, [], prev.numbers ?? []);
  return out;
}

// Every change to a System: a version bump and a one-line why.
export async function changeSystem(item: Item, next: SystemSpec, diff: string, why: string) {
  const b = bump(next, diff);
  const last = b.changelog[b.changelog.length - 1];
  b.changelog[b.changelog.length - 1] = { ...last, why: why.replace(/^v\d+:\s*/, "").slice(0, 200) };
  await putItem({ ...item, system: b, updatedAt: now() });
  return b;
}

const LABEL: Record<CardChoice, string> = { confirm: "Confirmed", else: "Something else", discard: "Discarded" };

export async function answerCard(user: string, runId: string, cardId: string, choice: CardChoice, text?: string): Promise<string> {
  const ws = await loadWorkspace();
  const { run, sys } = visibleRun(ws, user, runId);
  const card = run.cards.find((c) => c.id === cardId.trim());
  if (!card) throw refuse(`no card "${cardId}" on run ${run.id}`);
  if (card.answer && card.status === "answered") return `Already answered: ${LABEL[card.answer.choice]}.`;
  const at = now();
  const said = text?.trim().slice(0, 300);
  const next: SystemRun = { ...run, cards: run.cards.map((c) => c.id === card.id ? { ...c, status: "answered", answer: { choice, ...(said ? { text: said } : {}), by: user, at } } : c) };
  const cand = candidateFor(sys.system!, sys.id, run, card, choice, said, at);
  if (cand) next.candidates = [...(run.candidates ?? []).filter((x) => x.card !== card.id), cand];
  await putSysRun(next);
  return cand
    ? `${LABEL[choice]}. The next run reads it. Lesson to keep (this System, "${card.kind}" cards only): "${cand.rule}". Show it with Update / Me / Skip (candidate ${cand.id}).`
    : `${LABEL[choice]}. The next run reads it.`;
}

// Undo a decided-for-you card: that kind is always raised from now on, saved as a lesson, and the card reopens.
export async function undoAuto(user: string, runId: string, cardId: string): Promise<string> {
  const ws = await loadWorkspace();
  const { run, sys } = visibleRun(ws, user, runId);
  const card = run.cards.find((c) => c.id === cardId.trim());
  if (!card) throw refuse(`no card "${cardId}" on run ${run.id}`);
  if (card.status === "undone") return `Already undone: "${card.kind}" cards are always raised.`;
  if (card.status !== "auto") throw refuse("that card wasn't decided for you");
  await putSysRun({ ...run, cards: run.cards.map((c) => c.id === card.id ? { ...c, status: "undone" } : c) });
  const s = sys.system!;
  const raise = [...new Set([...(s.always_raise ?? []), card.kind])];
  const b = await changeSystem(sys, { ...s, always_raise: raise }, `+ always raise "${card.kind}" cards`, `you undid an automatic "${card.kind}" decision, so these are always raised`);
  const at = now();
  await putItem({
    id: newId("l-"), type: "lesson", scope: "me", owner: user, title: `In ${s.name}, always show me "${card.kind}" cards; don't decide them for me`, body: "",
    source: "card", status: "active", createdAt: at, updatedAt: at,
    spec: { why: `You undid an automatic "${card.kind}" decision on ${at.slice(0, 10)}`, applies_when: { task_types: s.trigger.task_types }, never_applies_to: [], checks: [{ type: "judgment", test: `Is this a "${card.kind}" card in ${s.name}?` }], strength: "hard", examples: { fires_on: `a "${card.kind}" card in ${s.name}`, does_not_fire_on: "cards of other kinds" }, source: `${s.name} run ${run.id}` },
  } as Item);
  return `Undone. "${card.kind}" cards are always raised now (${s.name} v${b.version}). The card is back in To review.`;
}

// A lesson candidate: Update folds it into the System, Me keeps it for this person, Skip drops it.
export async function decideCandidate(user: string, runId: string, candId: string, choice: "update" | "me" | "skip"): Promise<string> {
  const ws = await loadWorkspace();
  const { run, sys } = visibleRun(ws, user, runId);
  const c = (run.candidates ?? []).find((x) => x.id === candId.trim());
  if (!c) throw refuse(`no lesson "${candId}" on run ${run.id}`);
  if (c.status !== "open") return `Already done: ${c.status}.`;
  const mark = (status: "updated" | "me" | "skipped") => putSysRun({ ...run, candidates: (run.candidates ?? []).map((x) => x.id === c.id ? { ...x, status } : x) });
  if (choice === "skip") { await mark("skipped"); return "Skipped. Nothing changed."; }
  const s = sys.system!;
  if (choice === "me") {
    const at = now();
    await putItem({ id: newId("l-"), type: "lesson", scope: "me", owner: user, title: c.rule, body: "", source: "card", status: "active", createdAt: at, updatedAt: at, spec: c.spec } as Item);
    await mark("me");
    return `Saved for you only: "${c.rule}".`;
  }
  // A System holds no client names or figures: scrub them, keeping thresholds ("over 2%") the rule is about.
  const clean = (x: string) => { const kept: string[] = []; return scrub(ws, x.replace(THRESHOLD, (m) => `\u0000${kept.push(m) - 1}\u0000`)).replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[Number(i)]); };
  const { decision } = specToDecision(clean(c.rule), { ...c.spec, why: clean(c.spec.why) }, s);
  decision.from = [run.id];
  const withDecision = bump(s, "", { decision });
  const v = parseSystem(withDecision as unknown as Record<string, unknown>, ws, withDecision);
  if (!v.system) throw refuse(v.errors.join("; "));
  const version = s.version + 1;
  const suppress = c.suppress ? [...(s.suppress ?? []), { ...c.suppress, version }] : s.suppress;
  const next = keepRunState({ ...v.system, version: s.version, changelog: s.changelog, ...(suppress ? { suppress } : {}) }, s);
  const why = whyLine(version, ws.sysruns ?? [], sys.id, c);
  const b = await changeSystem(sys, next, `+ ${c.rule}`, why);
  await mark("updated");
  return `Updated: ${s.name} v${b.version}. ${why}. The next run won't raise it under the same conditions.`;
}

export async function setRunStatus(user: string, systemId: string, action: "pause" | "resume" | "retire" | "keep", localOnly?: boolean): Promise<string> {
  const ws = await loadWorkspace();
  const sys = findVisibleSystem(ws, user, systemId);
  if (!sys) throw refuse(`no System "${systemId}" you can see`);
  const s = sys.system!;
  if (!s.run) throw refuse(`${s.name} isn't runnable yet: make it runnable first`);
  const status = action === "keep" ? s.run.status : action === "pause" ? "paused" : action === "retire" ? "retired" : "active";
  const local = localOnly ?? s.run.local_only;
  if (s.run.status === status && !!local === !!s.run.local_only) return `${s.name} is already ${status}.`;
  const run = { ...s.run, status, ...(local ? { local_only: true } : { local_only: undefined }), ...(status === "active" && !s.run.scheduled_at ? { scheduled_at: now() } : {}) } as typeof s.run;
  const what = status !== s.run.status ? status : local ? "runs only on your computer" : "runs in the cloud";
  const b = await changeSystem(sys, { ...s, run }, `~ ${what}`, `you set it to ${what}`);
  const note = local !== s.run.local_only ? ` Move the scheduled task to ${local ? "the desktop app" : "a cloud task"}; its prompt stays the same.` : "";
  return `${s.name}: ${what} (v${b.version}). Takes effect on the next run.${note}`;
}

// An assumed number: take what the user's runs show, keep it, or give its source.
export async function decideNumber(user: string, systemId: string, numberId: string, action: "use_observed" | "keep" | "source", source?: string): Promise<string> {
  const ws = await loadWorkspace();
  const sys = findVisibleSystem(ws, user, systemId);
  if (!sys) throw refuse(`no System "${systemId}" you can see`);
  const s = sys.system!;
  const n = (s.numbers ?? []).find((x) => x.id === numberId.trim());
  if (!n) throw refuse(`no number "${numberId}" in ${s.name}`);
  if (action === "keep") {
    await putItem({ ...sys, system: { ...s, numbers: s.numbers!.map((x) => x.id === n.id ? { ...x, proposed: undefined } : x) } });
    return `Kept ${n.text} as an assumption. Persona proposes again after 4 more runs.`;
  }
  if (action === "source") {
    if (!source?.trim()) throw refuse("source: say where the number comes from, e.g. \"last quarter's sends\"");
    const b = await changeSystem(sys, { ...s, numbers: s.numbers!.map((x) => x.id === n.id ? { ...x, source: source.trim().slice(0, 160), assumption: false, proposed: undefined } : x) }, `~ ${n.text}: sourced`, `you gave ${n.text} a source: ${source.trim().slice(0, 80)}`);
    return `Sourced: ${n.text} (${source.trim()}). ${s.name} v${b.version}.`;
  }
  if (!n.proposed) throw refuse(`no observed value for ${n.text} yet: it needs 4 runs that report ${n.name}`);
  const val = `${n.proposed.value}${n.unit === "%" ? "%" : n.unit ? ` ${n.unit}` : ""}`;
  const decisions = s.decisions.map((d) => d.id === n.where ? { ...d, rule: d.rule.replace(n.text, val) } : d);
  const numbers = s.numbers!.map((x) => x.id === n.id ? { ...x, value: n.proposed!.value, text: val, source: `your runs (median of ${n.proposed!.runs})`, assumption: false, proposed: undefined } : x);
  const b = await changeSystem(sys, { ...s, decisions, numbers }, `~ ${n.text} → ${val}`, `your ${n.proposed.runs} runs show ${n.name} at ${val}, not the ${n.text} assumed`);
  return `Updated: ${s.name} v${b.version} uses ${val} (your runs), not the assumed ${n.text}.`;
}
