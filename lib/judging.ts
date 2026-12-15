// Lessons judged by outcomes. Every run records which lessons it used; when a
// run gets an outcome, each of those lessons gets a data point, split by the
// account group the run was for. Persona flags; the user decides.
import type { Workspace, Item, Outcome } from "./types";

export const POSITIVE: Outcome[] = ["replied", "meeting", "won"];
export const NEGATIVE: Outcome[] = ["lost", "no_response"];
export const OUTCOME_LABEL: Record<Outcome, string> = {
  replied: "Replied", meeting: "Meeting booked", won: "Won", lost: "Lost", no_response: "No response",
};

export type GroupStats = { group: string; runs: number; judged: number; wins: number; losses: number; won: number };
export type LessonFlag = { lessonId: string; group: string; losses: number; judged: number; text: string };

const groupOf = (ws: Workspace, run: { group?: string; account?: string }) =>
  run.group || ws.accounts.find((a) => a.slug === run.account)?.group || "ungrouped";

export function lessonStats(ws: Workspace, lessonId: string): GroupStats[] {
  const by = new Map<string, GroupStats>();
  for (const r of ws.runs) {
    if (!r.used.some((u) => u.id === lessonId)) continue;
    const g = groupOf(ws, r);
    const s = by.get(g) ?? { group: g, runs: 0, judged: 0, wins: 0, losses: 0, won: 0 };
    s.runs++;
    if (r.outcome) {
      s.judged++;
      if (POSITIVE.includes(r.outcome)) s.wins++;
      if (NEGATIVE.includes(r.outcome)) s.losses++;
      if (r.outcome === "won") s.won++;
    }
    by.set(g, s);
  }
  return [...by.values()];
}

// "This rule lost in 3 of 4 accounts like this." Flag when, within one group,
// at least 3 judged runs lost and losses are 75%+ of the judged runs.
// "Keep" hides the flag until a newer loss arrives.
export function lessonFlags(ws: Workspace, lesson: Item): LessonFlag[] {
  if (lesson.status === "retired") return [];
  const keptAt = lesson.flagKeptAt ?? "";
  const newLossSinceKeep = (g: string) =>
    ws.runs.some((r) => r.used.some((u) => u.id === lesson.id) && groupOf(ws, r) === g && r.outcome && NEGATIVE.includes(r.outcome) && (r.outcomeAt ?? "") > keptAt);
  return lessonStats(ws, lesson.id)
    .filter((s) => s.losses >= 3 && s.losses / s.judged >= 0.75 && (!keptAt || newLossSinceKeep(s.group)))
    .map((s) => ({
      lessonId: lesson.id, group: s.group, losses: s.losses, judged: s.judged,
      text: `This rule lost in ${s.losses} of ${s.judged} accounts like this (${s.group}). Keep, change, or retire?`,
    }));
}

// A trial lesson with a win in its group can be promoted with one click.
export function canPromote(ws: Workspace, lesson: Item): boolean {
  return lesson.status === "trial" && lessonStats(ws, lesson.id).some((s) => s.won > 0);
}

// New lessons for a new kind of account start as trial: the lesson is tied to an
// account that has no group yet, or is the only account in its group.
// Lessons the user explicitly approves as standing rules start active.
export function initialLessonStatus(ws: Workspace, accountSlug: string | undefined, standing: boolean): "active" | "trial" {
  if (standing || !accountSlug) return "active";
  const a = ws.accounts.find((x) => x.slug === accountSlug);
  if (a?.kind === "project") return "active"; // projects have no groups to prove a rule across
  if (!a?.group) return "trial";
  return ws.accounts.some((x) => x.slug !== a.slug && x.group === a.group) ? "active" : "trial";
}

// Proven: a trial lesson used in a run that was won gets promoted (in that run's group). Returns the lessons to save.
export function promotedByWin(ws: Workspace, runId: string): Item[] {
  const run = ws.runs.find((r) => r.id === runId);
  if (!run || run.outcome !== "won") return [];
  return ws.items
    .filter((i) => i.type === "lesson" && i.status === "trial" && run.used.some((u) => u.id === i.id))
    .filter((i) => !run.review?.receipt || run.review.receipt.applied.includes(i.id))
    .map((i) => ({ ...i, status: "active" as const }));
}
