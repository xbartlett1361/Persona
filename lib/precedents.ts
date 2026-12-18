// v9 P3: why decisions were made, from a high vantage point. Each draft can carry the 1-3 choices that shaped
// it (review_output's `decisions`: choice, the alternative, because); v7 process traces carry the same. Summed
// across runs, they become precedents: "For Owner-led SMB, cold emails: Lead with a pilot over an annual
// contract, 4 times → 3 replied. Why: owners fear long contracts." get_context shows 1-3 that fit this run.
// Precedents are patterns, not content: client names and numbers are scrubbed, like other accounts' notes.
import type { Workspace, Run, RunDecision, Account, Outcome } from "./types";
import { sameRule, norm } from "./brain";
import { scrub, typeLabel } from "./systems";
import { shortLabel } from "./routing";

const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
export const MAX_DECISIONS_PER_RUN = 3;

// What the AI sends, accepted loosely: a plain string is a choice with no reason yet.
export function parseDecisions(v: unknown, notes: string[] = []): RunDecision[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: RunDecision[] = [];
  v.forEach((x, i) => {
    if (typeof x === "string") { if (x.trim()) { out.push({ choice: str(x, 200), because: "" }); notes.push(`decisions[${i}]: a plain string, stored as {choice}`); } return; }
    const o = (x ?? {}) as Record<string, unknown>;
    const choice = str(o.choice, 200);
    if (!choice) return;
    out.push({ choice, ...(str(o.over, 160) ? { over: str(o.over, 160) } : {}), because: str(o.because ?? o.reason, 300), ...(str(o.attribute, 60) ? { attribute: str(o.attribute, 60) } : {}) });
  });
  return out.length ? out.slice(0, MAX_DECISIONS_PER_RUN) : undefined;
}

// Every decision on a run: the v9 field first, then a v7 process trace's.
export function decisionsOf(r: Run): RunDecision[] {
  const own = r.decisions ?? [];
  const traced = (r.process?.decisions ?? []).map((d) => ({ choice: d.choice, ...(d.alternatives?.[0] ? { over: d.alternatives[0] } : {}), because: d.reason, ...(d.attribute ? { attribute: d.attribute } : {}) }));
  return [...own, ...traced.filter((t) => !own.some((o) => sameRule(o.choice, t.choice)))];
}

const GOOD: Outcome[] = ["replied", "meeting", "won"];
const WORD: Record<Outcome, string> = { replied: "replied", meeting: "meeting", won: "won", lost: "lost", no_response: "no reply" };

export type Precedent = {
  choice: string; over?: string; because?: string; where: string; taskType: string;
  runs: string[]; outcomes: Partial<Record<Outcome, number>>; last: string; score: number;
};

// Where a run sat: its group (the account's learned group at the time), else its audience, else nothing.
const whereOf = (r: Run) => r.group?.trim() || r.audience?.trim() || "";

// All precedents in the workspace, by task type and where. Two runs or more, or one with a good outcome.
export function precedents(ws: Workspace): Precedent[] {
  const out: Precedent[] = [];
  for (const r of ws.runs) {
    if (r.regenOf) continue;
    for (const d of decisionsOf(r)) {
      const where = whereOf(r);
      const hit = out.find((p) => p.taskType === r.taskType && norm(p.where) === norm(where) && sameRule(p.choice, d.choice));
      if (hit) {
        if (hit.runs.includes(r.id)) continue;
        hit.runs.push(r.id);
        if (r.outcome) hit.outcomes[r.outcome] = (hit.outcomes[r.outcome] ?? 0) + 1;
        if (r.createdAt > hit.last) { hit.last = r.createdAt; if (d.because) hit.because = d.because; if (d.over) hit.over = d.over; }
        else { hit.because = hit.because || d.because; hit.over = hit.over || d.over; }
      } else {
        out.push({ choice: d.choice, ...(d.over ? { over: d.over } : {}), ...(d.because ? { because: d.because } : {}), where, taskType: r.taskType, runs: [r.id], outcomes: r.outcome ? { [r.outcome]: 1 } : {}, last: r.createdAt, score: 0 });
      }
    }
  }
  for (const p of out) {
    const good = GOOD.reduce((n, o) => n + (p.outcomes[o] ?? 0), 0);
    p.score = p.runs.length + 2 * good - (p.outcomes.lost ?? 0) - 0.5 * (p.outcomes.no_response ?? 0);
  }
  return out.filter((p) => p.runs.length >= 2 || GOOD.some((o) => p.outcomes[o])).sort((a, b) => b.score - a.score || b.last.localeCompare(a.last));
}

// The 1-3 that fit this run: same kind of job, and the same group or audience (or none on either side).
export function precedentsFor(ws: Workspace, run: Pick<Run, "id" | "taskType" | "group" | "audience">, account?: Account, n = 3): Precedent[] {
  const where = norm(account?.group?.trim() || run.audience?.trim() || "");
  return precedents(ws)
    .filter((p) => p.taskType === run.taskType && !p.runs.includes(run.id))
    .filter((p) => norm(p.where) === where || (!!where && !p.where))
    .slice(0, n);
}

export function outcomeWords(p: Precedent): string {
  const parts = (Object.entries(p.outcomes) as [Outcome, number][]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([o, n]) => `${n} ${WORD[o]}`);
  return parts.length ? parts.join(", ") : "no outcomes yet";
}

export function precedentLine(ws: Workspace, p: Precedent): string {
  const head = `${p.where ? `For ${p.where}, ` : ""}${shortLabel(p.taskType)}`;
  const body = `${p.choice.replace(/[.;]+$/, "")}${p.over ? ` over ${p.over.replace(/[.;]+$/, "")}` : ""}`;
  return scrub(ws, `${head}: ${body}, ${p.runs.length} time${p.runs.length === 1 ? "" : "s"} → ${outcomeWords(p)}.${p.because ? ` Why: ${p.because.replace(/[.;]+$/, "")}.` : ""}`);
}

export function precedentsMarkdown(ws: Workspace, list: Precedent[]): string[] {
  if (!list.length) return [];
  return ["", "## Precedents (how this team decided before, and how it went)", ...list.map((p) => `- ${precedentLine(ws, p)}`),
    "Follow a precedent unless this account differs; if you break one, say why in decisions."];
}

// For the vault: every precedent, newest first, with its job label.
export function precedentRows(ws: Workspace): { line: string; job: string; runs: number; outcomes: string; last: string }[] {
  return precedents(ws).map((p) => ({ line: precedentLine(ws, p), job: typeLabel(p.taskType), runs: p.runs.length, outcomes: outcomeWords(p), last: p.last }));
}
