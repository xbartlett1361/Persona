// 3.2 The Monday report: one screen, five lines, each with its detail.
//  1. The one number and its trend.  2. What the team learned.  3. Mistakes that didn't repeat.
//  4. Where the AI is weakest.  5. Still manual + stale context.
// Plain arithmetic on the workspace over the last 7 days, like everything in lib/brain.ts.
import type { Workspace, Item, Run } from "./types";
import { metric, trendLabel, isDraft, correctionsFor } from "./brain";
import { repeatedInstructions, evidenceLabel } from "./learn";
import { TASK_TYPES } from "./routing";

const DAY = 86_400_000;
export const STALE_DAYS = 90;

export type ReportRow = { text: string; sub?: string; run?: string; item?: string; account?: string };
export type ReportLine = { key: "number" | "learned" | "avoided" | "weakest" | "manual"; label: string; value: string; detail: ReportRow[] };
export type Report = { from: string; to: string; lines: ReportLine[] };

const NOT_LEARNED = new Set(["starter-kit", "migration", "import"]);
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const taskLabel = (t: string) => TASK_TYPES[t]?.label ?? t;

export function mondayReport(ws: Workspace, at = Date.now()): Report {
  const from = at - 7 * DAY;
  const inWeek = (iso?: string) => !!iso && Date.parse(iso) >= from && Date.parse(iso) <= at;
  const runs = ws.runs.filter((r) => inWeek(r.createdAt));
  // Team and account lessons only: someone's personal lessons stay theirs, even in the owner's report.
  const lessons = ws.items.filter((i) => i.type === "lesson" && !i.sample && i.scope !== "me");
  const shared = new Set(lessons.map((i) => i.id));
  const title = (id: string) => ws.items.find((i) => i.id === id)?.title ?? id;

  // 1. The one number.
  const m = metric(ws);
  const trend = trendLabel(m);
  const number: ReportLine = {
    key: "number", label: "Corrections / draft",
    value: m.value === undefined ? "–" : `${fmt(m.value)}${trend ? ` ${trend}` : ""}`,
    detail: [...m.weeks].reverse().slice(0, 4).map((w) => ({ text: `Week of ${w.week}`, sub: `${fmt(w.avg)} · ${plural(w.corrections, "correction")} · ${plural(w.drafts, "draft")}` })),
  };

  // 2. What the team learned: lessons that became live this week.
  const learnedItems = lessons
    .filter((i) => (i.status === "active" || i.status === "trial") && !NOT_LEARNED.has(i.source) && inWeek(i.createdAt))
    .sort((a, b) => (b.evidence?.length ?? 0) - (a.evidence?.length ?? 0) || b.createdAt.localeCompare(a.createdAt));
  const learned: ReportLine = {
    key: "learned", label: "Learned", value: String(learnedItems.length),
    detail: learnedItems.map((i) => ({ text: i.title, sub: [scopeLabel(ws, i), evidenceLabel(i.evidence)].filter(Boolean).join(" · "), item: i.id })),
  };

  // 3. Mistakes that didn't repeat: past corrections the drafts followed this week.
  const avoidedBy = new Map<string, string[]>();
  for (const r of runs) for (const id of (r.review?.receipt?.avoided ?? []).filter((x) => shared.has(x))) avoidedBy.set(id, [...(avoidedBy.get(id) ?? []), r.id]);
  const avoided: ReportLine = {
    key: "avoided", label: "Didn't repeat", value: String(avoidedBy.size),
    detail: [...avoidedBy.entries()].sort((a, b) => b[1].length - a[1].length).map(([id, rs]) => ({ text: title(id), sub: `${plural(rs.length, "draft")}`, item: id, run: rs[0] })),
  };

  // 4. Where the AI is weakest: the task type with the most corrections this week.
  const byType = new Map<string, { corrections: number; drafts: number; runs: { run: Run; n: number }[] }>();
  for (const r of runs.filter(isDraft)) {
    const n = correctionsFor(ws, r).total;
    const t = byType.get(r.taskType) ?? { corrections: 0, drafts: 0, runs: [] };
    t.corrections += n; t.drafts++; t.runs.push({ run: r, n });
    byType.set(r.taskType, t);
  }
  const worst = [...byType.entries()].filter(([, v]) => v.corrections > 0).sort((a, b) => b[1].corrections - a[1].corrections || b[1].corrections / b[1].drafts - a[1].corrections / a[1].drafts)[0];
  const weakest: ReportLine = {
    key: "weakest", label: "Weakest",
    value: worst ? `${taskLabel(worst[0])} · ${plural(worst[1].corrections, "correction")}` : "–",
    detail: worst ? worst[1].runs.sort((a, b) => b.n - a.n).map(({ run, n }) => ({ text: run.task, sub: `${plural(n, "correction")} · ${run.user}`, run: run.id })) : [],
  };

  // 5. Still manual (the top suggested skill) + stale context (briefs not updated in 90+ days).
  const no = new Set(ws.config.dismissed ?? []);
  const skill = repeatedInstructions(ws).filter((s) => !no.has(s.key))[0];
  const stale = ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && at - Date.parse(a.updatedAt) >= STALE_DAYS * DAY)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const manual: ReportLine = {
    key: "manual", label: "Still manual",
    value: [skill ? `${skill.title} skill` : "", stale.length ? plural(stale.length, "stale brief") : ""].filter(Boolean).join(" · ") || "–",
    detail: [
      ...(skill ? [{ text: `${skill.title} skill`, sub: skill.text }] : []),
      ...stale.map((a) => ({ text: a.name, sub: `brief ${Math.floor((at - Date.parse(a.updatedAt)) / DAY)} days old`, account: a.slug })),
    ],
  };

  return { from: new Date(from).toISOString(), to: new Date(at).toISOString(), lines: [number, learned, avoided, weakest, manual] };
}

function scopeLabel(ws: Workspace, i: Item): string {
  if (i.scope === "team") return "team";
  if (i.scope === "me") return i.owner;
  const slug = i.scope.slice("account:".length);
  return ws.accounts.find((a) => a.slug === slug)?.name ?? slug;
}

// The email: the same five lines, top 3 of each detail. No links (the vault link holds the secret).
export function reportEmail(r: Report, workspace: string): { subject: string; text: string; html: string } {
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const subject = `Persona · ${workspace} · ${day(r.from)}–${day(r.to)}`;
  const text = r.lines.map((l) => [`${l.label}: ${l.value}`, ...l.detail.slice(0, 3).map((d) => `  - ${d.text}${d.sub ? ` (${d.sub})` : ""}`)].join("\n")).join("\n\n");
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<div style="font:17px/1.5 system-ui,sans-serif;color:#000;max-width:560px">${r.lines.map((l) =>
    `<p style="margin:18px 0 4px"><span style="color:#555">${esc(l.label)}</span><br><b style="font-size:28px">${esc(l.value)}</b></p>` +
    (l.detail.length ? `<ul style="margin:0;padding-left:20px;color:#333">${l.detail.slice(0, 3).map((d) => `<li>${esc(d.text)}${d.sub ? ` <span style="color:#777">· ${esc(d.sub)}</span>` : ""}</li>`).join("")}</ul>` : "")).join("")}</div>`;
  return { subject, text, html };
}
