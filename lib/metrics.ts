// /admin only: the first-stage numbers, per workspace and per week, from what Persona already stores.
//
//   Active week          a week (Monday start, UTC) with at least one get_context call (one call = one run).
//   Corrections / draft  lessons proposed from a draft's review cards (first card and follow-ups) + edits
//                        between the draft and what was sent + redrafts, divided by drafts (lib/brain.ts).
//   Lessons reused       team lessons that loaded in a run by someone other than their author
//                        (distinct lessons per week).
//   Minutes to first card  workspace created → the run that first showed a review card (its get_context
//                        call: the card follows in the same reply). Not shown for My workspace, whose
//                        start date predates workspaces.
//   v9 (per workspace, all time):
//   Handoffs reused      runs that loaded earlier work on the same account instead of redoing it.
//   Precedents           runs that loaded at least one precedent; fixes per draft with one vs without.
//   Asked first          runs where get_context asked before drafting; fixes per draft asked vs not.
//   Reused lines         drafts flagged for repeating a past draft (opener, 2+ sentences or 30%+).
import type { Workspace, Run } from "./types";
import { weekly, weekOf, correctionsFor, isDraft } from "./brain";

export type WeekRow = { week: string; runs: number; drafts: number; corrections: number; perDraft?: number; reused: number };
export type Split = { with?: number; without?: number }; // fixes per draft, each side only when it has a draft
export type V9Metrics = { handoffs: number; precedents: number; asked: number; drafts: number; flagged: number; byPrecedent: Split; byAsk: Split };
export type StageMetrics = { activeWeeks: number; weeks: WeekRow[]; firstCardMinutes?: number; v9: V9Metrics };

const avg = (ws: Workspace, runs: Run[]) => (runs.length ? Math.round((runs.reduce((n, r) => n + correctionsFor(ws, r).total, 0) / runs.length) * 10) / 10 : undefined);
function split(ws: Workspace, drafts: Run[], has: (r: Run) => boolean): Split {
  const a = drafts.filter(has), b = drafts.filter((r) => !has(r));
  return { ...(a.length ? { with: avg(ws, a) } : {}), ...(b.length ? { without: avg(ws, b) } : {}) };
}
export function v9Metrics(ws: Workspace): V9Metrics {
  const usedPrec = (r: Run) => r.used?.some((u) => u.type === "precedent") ?? false;
  const drafts = ws.runs.filter(isDraft);
  return {
    handoffs: ws.runs.filter((r) => r.used?.some((u) => u.type === "handoff")).length,
    precedents: ws.runs.filter(usedPrec).length,
    asked: ws.runs.filter((r) => r.asked?.length).length,
    drafts: drafts.length,
    flagged: drafts.filter((r) => r.overlap && (r.overlap.opener || r.overlap.sentences >= 2 || r.overlap.max >= 0.3)).length,
    byPrecedent: split(ws, drafts, usedPrec),
    byAsk: split(ws, drafts, (r) => !!r.asked?.length),
  };
}

export function stageMetrics(ws: Workspace, meta: { createdAt: string; kind: string }, opts: { weeks?: number } = {}): StageMetrics {
  const runs = ws.runs.filter((r) => r.createdAt);
  const rows = new Map<string, WeekRow>();
  const row = (week: string) => rows.get(week) ?? rows.set(week, { week, runs: 0, drafts: 0, corrections: 0, reused: 0 }).get(week)!;
  for (const r of runs) row(weekOf(r.createdAt)).runs++;
  for (const w of weekly(ws)) Object.assign(row(w.week), { drafts: w.drafts, corrections: w.corrections, perDraft: w.avg });

  // Lessons reused by someone other than their author.
  const lessons = new Map(ws.items.filter((i) => i.type === "lesson" && i.scope === "team" && !i.sample).map((i) => [i.id, i]));
  const reused = new Map<string, Set<string>>();
  for (const r of runs) {
    for (const u of r.used ?? []) {
      const l = lessons.get(u.id);
      if (!l || !l.owner || l.owner === "team" || l.owner === r.user) continue;
      const w = weekOf(r.createdAt);
      reused.set(w, (reused.get(w) ?? new Set()).add(l.id));
    }
  }
  for (const [w, ids] of reused) row(w).reused = ids.size;

  const first = runs.filter((r) => r.review || (r.drafts ?? 0) > 0).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  const firstCardMinutes = first && meta.kind !== "mine" ? Math.max(0, Math.round((Date.parse(first.createdAt) - Date.parse(meta.createdAt)) / 60_000)) : undefined;
  const all = [...rows.values()].sort((a, b) => b.week.localeCompare(a.week));
  return { activeWeeks: all.filter((w) => w.runs > 0).length, weeks: all.slice(0, opts.weeks ?? 6), firstCardMinutes, v9: v9Metrics(ws) };
}
