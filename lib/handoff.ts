// v9 P2: Systems hand work to each other. A run can leave a handoff (review_output's `handoff`): what the next
// job on the same account needs from this one (the brief's trigger and people, the angle a sequence used, what a
// call confirmed). get_context loads the newest one instead of asking the AI to redo the research.
// A System can name the Systems it reads (inputs_from); without that, the newest handoff on the account loads.
// Only runs on the same account or project, which the caller can already see. Pure functions: no storage.
import type { Workspace, Run, SystemSpec, Item } from "./types";
import { norm } from "./brain";
import { typeLabel, visibleSystems } from "./systems";

const DAY = 86_400_000;
export const HANDOFF_DAYS = 90;
export const MAX_HANDOFF = 1500;

export type Found = { run: Run; from: string; use?: string };
export type Handoffs = { found: Found[]; missing: { system: string; use: string }[] };

const producer = (r: Run) => r.system?.name ?? typeLabel(r.taskType);
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function handoffsFor(ws: Workspace, accountSlug: string | undefined, sys?: SystemSpec, now = Date.now()): Handoffs {
  if (!accountSlug) return { found: [], missing: [] };
  const recent = ws.runs
    .filter((r) => r.account === accountSlug && r.handoff?.text?.trim() && now - Date.parse(r.handoff.at) < HANDOFF_DAYS * DAY)
    .sort((a, b) => b.handoff!.at.localeCompare(a.handoff!.at));
  const declared = sys?.inputs_from ?? [];
  if (declared.length) {
    const found: Found[] = [], missing: Handoffs["missing"] = [];
    for (const x of declared) {
      const r = recent.find((y) => y.system && norm(y.system.name) === norm(x.system));
      if (r) found.push({ run: r, from: x.system, ...(x.use ? { use: x.use } : {}) });
      else missing.push(x);
    }
    return { found, missing };
  }
  // Nothing declared: the newest handoff from another job on this account (not this System's own last output).
  const other = recent.find((r) => !sys || !r.system || norm(r.system.name) !== norm(sys.name));
  return { found: other ? [{ run: other, from: producer(other) }] : [], missing: [] };
}

// Should this run leave a handoff? Only for an account or project, and only when something will read it: this
// System says what it passes on, another System reads it, or the job is research (which everything else reuses).
export function handoffAsk(ws: Workspace, user: string, accountSlug: string | undefined, sysItem: Item | undefined, taskTypes: string[]): string | undefined {
  if (!accountSlug) return undefined;
  const sys = sysItem?.system;
  const readers = sys ? visibleSystems(ws, user, accountSlug).filter((i) => i.system!.inputs_from?.some((x) => norm(x.system) === norm(sys.name))) : [];
  if (!sys?.handoff && !readers.length && !taskTypes.includes("research")) return undefined;
  const what = sys?.handoff ?? "what the next job on this account needs from this work: facts found, choices made, open questions";
  return `In review_output, add handoff: ${what} (≤150 words, facts only${readers.length ? `; ${readers.map((i) => i.system!.name).slice(0, 3).join(", ")} read${readers.length === 1 ? "s" : ""} it next` : ""}).`;
}

export function handoffMarkdown(h: Handoffs, clean: (t: string) => string = (t) => t): string[] {
  if (!h.found.length && !h.missing.length) return [];
  const out = ["", "## Handoff from earlier work on this account (reuse it; don't redo it)"];
  for (const f of h.found) {
    out.push(`### ${f.from} · ${shortDate(f.run.handoff!.at)}${f.use ? ` · use: ${f.use}` : ""}`, clean(f.run.handoff!.text.trim()));
  }
  for (const m of h.missing) out.push(`- No ${m.system} output for this account yet${m.use ? ` (it would give: ${m.use})` : ""}. Do that part yourself, briefly.`);
  return out;
}

export const clipHandoff = (s?: string) => (s?.trim() ? s.trim().slice(0, MAX_HANDOFF) : undefined);
