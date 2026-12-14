// The vault's "Last 30 days" strip: what the team added and how it went, so
// you can show that Persona improves over time. Starter-kit and sample items
// don't count (they weren't learned). Compared with the 30 days before.
import type { Workspace, Item } from "./types";

export type Stat = { id: string; label: string; value: number; prev: number; sub?: string };

const DAY = 86_400_000;
export const WINDOW_DAYS = 30;

export function last30(ws: Workspace, now = Date.now()): Stat[] {
  const start = now - WINDOW_DAYS * DAY;
  const before = start - WINDOW_DAYS * DAY;
  const t = (iso?: string) => (iso ? new Date(iso).getTime() : NaN);
  const inNow = (iso?: string) => t(iso) >= start && t(iso) <= now;
  const inPrev = (iso?: string) => t(iso) >= before && t(iso) < start;
  const learned = (i: Item) => !i.sample && i.source !== "starter-kit" && i.status !== "pending";

  const lessons = ws.items.filter((i) => i.type === "lesson" && learned(i));
  const skills = ws.items.filter((i) => i.type === "skill" && learned(i));
  const outcome = (o: string) => ws.runs.filter((r) => r.outcome === o);
  const notes = ws.notes ?? [];

  const count = <T,>(list: T[], at: (x: T) => string | undefined) => ({
    value: list.filter((x) => inNow(at(x))).length,
    prev: list.filter((x) => inPrev(at(x))).length,
  });

  const l = count(lessons, (i) => i.createdAt);
  const mine = lessons.filter((i) => i.scope === "me" && inNow(i.createdAt)).length;
  return [
    { id: "lessons", label: "Lessons saved", ...l, sub: `${mine} personal · ${l.value - mine} team` },
    { id: "skills", label: "Skills added", ...count(skills, (i) => i.createdAt) },
    { id: "runs", label: "Runs", ...count(ws.runs, (r) => r.createdAt) },
    { id: "meetings", label: "Meetings booked", ...count(outcome("meeting"), (r) => r.outcomeAt ?? r.createdAt) },
    { id: "wins", label: "Wins", ...count(outcome("won"), (r) => r.outcomeAt ?? r.createdAt) },
    { id: "notes", label: "Notes captured", ...count(notes, (n) => n.created_at) },
    { id: "files", label: "Files saved", ...count(ws.files ?? [], (f) => f.created_at) },
  ];
}

// "+4 vs the 30 days before", "Same as the 30 days before", "−2 vs …"
export function delta(s: Stat): string {
  const d = s.value - s.prev;
  if (!d) return s.value ? "Same as the 30 days before" : "None yet";
  return `${d > 0 ? "▲" : "▼"} ${Math.abs(d)} vs the 30 days before`;
}
