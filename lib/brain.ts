// The promise made visible: "your team never makes the same correction twice."
//  - receipt(): the one line on top of every review card ("Applied 4 team lessons · avoided 2 past corrections").
//  - corrections per draft: the number we sell on, per run, per week, per person and for the team.
// Everything here is plain arithmetic on the workspace, so every number can be explained run by run.
import type { Workspace, Item, Run } from "./types";

// ---------- text matching (shared by the learning code) ----------

const STOP = new Set(
  "a an the and or but of to in on for with at by from as is are was were be been it its this that these those you your we our i me my they them their he she his her not no do does don't dont never always use using put keep make than then so if into about over under up out".split(" "),
);
export const norm = (s: string) =>
  s.toLowerCase().replace(/[’‘']/g, "'").replace(/[^a-z0-9$%'\s]/g, " ").replace(/(^|\s)'+|'+(?=\s|$)/g, "$1").replace(/\s+/g, " ").trim();
export const words = (s: string) => norm(s).split(" ").filter(Boolean);
export const contentWords = (s: string) => words(s).filter((w) => !STOP.has(w) && w.length > 1).map(stem);
export function stem(w: string) {
  return w.replace(/(ing|ed|es|s)$/, "").replace(/(.)\1$/, "$1") || w;
}
// Overlap of content words (0..1). Order-free, forgiving of small rewording.
export function similarity(a: string, b: string): number {
  const A = new Set(contentWords(a)), B = new Set(contentWords(b));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}
// Is this text the same rule, said again? (exact, contained, or mostly the same words)
export function sameRule(a: string, b: string): boolean {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 12 && y.length >= 12 && (x.includes(y) || y.includes(x))) return true;
  return similarity(a, b) >= 0.6;
}

// ---------- which lessons came from a correction ----------

// A lesson "came from a correction" when someone fixed a draft: it was proposed on a run's card,
// found in what was actually sent, or forwarded as client feedback. Starter-kit and onboarding rules weren't.
const CORRECTION_KINDS = new Set(["proposed", "sent", "feedback", "fix", "regen"]);
export function isCorrection(l: Item): boolean {
  return l.type === "lesson" && (!!l.runId || !!l.evidence?.some((e) => CORRECTION_KINDS.has(e.kind)));
}
const groupOf = (ws: Workspace, slug?: string) => (slug ? ws.accounts.find((a) => a.slug === slug)?.group : undefined);

// The runs a correction lesson came from.
export function originRuns(ws: Workspace, l: Item): Run[] {
  const ids = new Set([l.runId, ...(l.evidence ?? []).map((e) => e.run)].filter(Boolean) as string[]);
  return ws.runs.filter((r) => ids.has(r.id));
}

// Was this correction first made on a similar account or the same kind of task (and not this very run)?
export function pastCorrectionFor(ws: Workspace, l: Item, run: Run): boolean {
  if (!isCorrection(l)) return false;
  const from = originRuns(ws, l).filter((r) => r.id !== run.id && r.regenOf !== run.id && run.regenOf !== r.id);
  if (from.length) {
    return from.some((r) =>
      (r.taskType !== "unclear" && r.taskType === run.taskType) ||
      (!!r.account && r.account === run.account) ||
      (!!run.group && (r.group ?? groupOf(ws, r.account)) === run.group));
  }
  // No origin run left (deleted, or evidence without one): fall back to what the lesson is for.
  if (l.runId && !ws.runs.some((r) => r.id === l.runId)) {
    return (!!l.account && l.account === run.account) || l.scope === `account:${run.account}` || !!l.tasks?.includes(run.taskType);
  }
  return false;
}

// ---------- 1.1 the receipt line ----------

export type Receipt = { applied: string[]; avoided: string[]; text?: string };

// The lessons in this run's context that the draft followed (the AI lists them in rules_applied),
// and of those, the ones that were once a correction on a similar account or task type.
export function receipt(ws: Workspace, run: Run | undefined, rulesApplied: string[] = []): Receipt {
  if (!run || !rulesApplied.length) return { applied: [], avoided: [] };
  const inContext = run.used.filter((u) => u.type === "lesson").map((u) => ws.items.find((i) => i.id === u.id)).filter(Boolean) as Item[];
  const applied = inContext.filter((l) => rulesApplied.some((r) => sameRule(r, l.title)));
  const avoided = applied.filter((l) => pastCorrectionFor(ws, l, run));
  return { applied: applied.map((l) => l.id), avoided: avoided.map((l) => l.id), text: receiptText(ws, applied, avoided.length) };
}

export function receiptText(ws: Workspace, applied: Item[], avoided: number): string | undefined {
  if (!applied.length) return undefined; // never show a 0
  const team = applied.every((l) => l.scope !== "me");
  const a = `Applied ${applied.length} ${team ? "team " : ""}lesson${applied.length === 1 ? "" : "s"}`;
  return avoided ? `${a} · avoided ${avoided} past correction${avoided === 1 ? "" : "s"}.` : `${a}.`;
}

// ---------- 1.2 corrections per draft ----------

// A draft = a run the AI wrote something for (it showed the review card, or Persona has the draft or the
// sent version). A regeneration of an earlier run is part of that run, not a new draft.
export function isDraft(r: Run): boolean {
  return !r.regenOf && (!!r.review?.rationale || (r.drafts ?? 0) > 0 || !!r.output || !!r.sent);
}

export type RunCorrections = { run: string; lessons: number; edits: number; regenerations: number; total: number };

export function correctionsFor(ws: Workspace, run: Run): RunCorrections {
  const family = new Set([run.id, ...ws.runs.filter((r) => r.regenOf === run.id).map((r) => r.id)]);
  // Lessons proposed from the run (on its card, or saved from it), each counted once.
  const texts: string[] = [];
  const add = (t: string) => { if (t.trim() && !texts.some((x) => sameRule(x, t))) texts.push(t); };
  for (const r of ws.runs) if (family.has(r.id)) for (const l of r.review?.lessons ?? []) add(l.text);
  for (const i of ws.items) if (i.type === "lesson" && i.runId && family.has(i.runId) && i.source !== "migration") add(i.title);
  const edits = ws.runs.filter((r) => family.has(r.id)).reduce((n, r) => n + (r.sent?.changes.length ?? 0), 0);
  const regenerations = run.regenerations ?? 0;
  return { run: run.id, lessons: texts.length, edits, regenerations, total: texts.length + edits + regenerations };
}

const DAY = 86_400_000;
// Weeks start on Monday (UTC). Returns the Monday's date, e.g. "2026-12-07".
export function weekOf(iso: string): string {
  const d = new Date(iso);
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - dow * DAY).toISOString().slice(0, 10);
}

export type Week = { week: string; drafts: number; corrections: number; avg: number; runs: RunCorrections[] };

export function weekly(ws: Workspace, opts: { user?: string } = {}): Week[] {
  const by = new Map<string, Week>();
  for (const r of ws.runs) {
    if (!isDraft(r) || (opts.user && r.user !== opts.user)) continue;
    const k = weekOf(r.createdAt);
    const w = by.get(k) ?? { week: k, drafts: 0, corrections: 0, avg: 0, runs: [] };
    const c = correctionsFor(ws, r);
    w.drafts++;
    w.corrections += c.total;
    w.runs.push(c);
    by.set(k, w);
  }
  return [...by.values()].map((w) => ({ ...w, avg: round(w.corrections / w.drafts) })).sort((a, b) => a.week.localeCompare(b.week));
}
const round = (n: number) => Math.round(n * 100) / 100;

export type Metric = {
  value?: number; // this week's corrections per draft (the latest week with drafts)
  week?: string;
  first?: number; // week 1
  firstWeek?: string;
  change?: number; // percent, negative = fewer corrections (better)
  weeks: Week[];
};

export function metric(ws: Workspace, opts: { user?: string } = {}): Metric {
  const weeks = weekly(ws, opts);
  if (!weeks.length) return { weeks };
  const last = weeks[weeks.length - 1], first = weeks[0];
  const change = weeks.length > 1 && first.avg > 0 ? Math.round(((last.avg - first.avg) / first.avg) * 100) : undefined;
  return { value: last.avg, week: last.week, first: first.avg, firstWeek: first.week, change, weeks };
}

// "↓ 62%" (fewer corrections), "↑ 20%", or "" when there's nothing to compare.
export function trendLabel(m: Metric): string {
  if (m.change === undefined || m.weeks.length < 2) return "";
  if (m.change === 0) return "= week 1";
  return `${m.change < 0 ? "↓" : "↑"} ${Math.abs(m.change)}%`;
}

// Per person, for the detail view.
export function perUser(ws: Workspace): { user: string; metric: Metric }[] {
  const users = [...new Set(ws.runs.filter(isDraft).map((r) => r.user))].sort();
  return users.map((user) => ({ user, metric: metric(ws, { user }) }));
}

// ---------- regenerations ----------

// The same person asking for the same task again soon after = a regeneration of the earlier run.
const REGEN_WINDOW = 12 * 3600_000;
export function regenerationOf(ws: Workspace, run: Pick<Run, "user" | "task" | "taskType" | "account" | "createdAt">): Run | undefined {
  const at = Date.parse(run.createdAt);
  const prev = [...ws.runs]
    .filter((r) => r.user === run.user && (r.account ?? "") === (run.account ?? "") && r.taskType === run.taskType)
    .filter((r) => at - Date.parse(r.createdAt) >= 0 && at - Date.parse(r.createdAt) <= REGEN_WINDOW)
    .filter((r) => norm(r.task) === norm(run.task) || similarity(r.task, run.task) >= 0.7)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!prev) return undefined;
  return prev.regenOf ? ws.runs.find((r) => r.id === prev.regenOf) ?? prev : prev;
}
