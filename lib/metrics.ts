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
import type { Workspace } from "./types";
import { weekly, weekOf } from "./brain";

export type WeekRow = { week: string; runs: number; drafts: number; corrections: number; perDraft?: number; reused: number };
export type StageMetrics = { activeWeeks: number; weeks: WeekRow[]; firstCardMinutes?: number };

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
  return { activeWeeks: all.filter((w) => w.runs > 0).length, weeks: all.slice(0, opts.weeks ?? 6), firstCardMinutes };
}
