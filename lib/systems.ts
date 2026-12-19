// Systems (v7): a repeatable process for one kind of job, built from the user's best work and the
// process behind it. The user's AI does the thinking (persona-build-system); this file supplies the
// starting draft (from process traces, by contrasting runs), validates what the AI compiles, resolves a
// System for one account or project, decides when to suggest one, and exports it as a SKILL.md bundle.
// Pure functions over the workspace: no storage, safe in the browser.
import { audienceFit, ifScope, STAGE_LABEL, type Stage } from "./audience";
import type { Workspace, Item, Account, Run, Scope, RuleCheck, RuleSpec, SystemSpec, SysDecision, SysNeed, ProcessTrace, Attributes } from "./types";
import { TASK_TYPES, NON_CLIENT, classifyTask, shortLabel } from "./routing";
import { toType, alternatives, specOf, verify, wordCount, checkLine, SPEC_TYPES } from "./specs";
import { norm, sameRule, correctionsFor, isDraft } from "./brain";
import { zipSync, strToU8 } from "fflate";

export const MAX_RESEARCH = 12;
export const MAX_DECISIONS = 15;
export const MAX_NEEDS = 7;
const DAY = 86_400_000;

export const typeLabel = (t: string) => { const s = (TASK_TYPES[t]?.label ?? t).split(" / ")[0]; return s.charAt(0).toUpperCase() + s.slice(1); };
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const str = (v: unknown, n = 400) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

// ---------- account and project attributes ----------

// What a decision can be tied to: every signal (by axis id and by axis name), the group, kind and stage.
export function attributesOf(ws: Workspace, a: Account | undefined): Attributes {
  if (!a) return {};
  const out: Attributes = {};
  const axes = ws.config.axes ?? [];
  for (const [k, v] of Object.entries(a.signals ?? {})) {
    if (!v) continue;
    out[k.toLowerCase()] = v;
    const ax = axes.find((x) => x.id === k);
    if (ax) out[norm(ax.name)] = v;
  }
  if (a.group) out.group = a.group;
  out.kind = a.kind === "project" ? "project" : "account";
  out.stage = out.stage ?? (ws.runs.some((r) => r.account === a.slug && isDraft(r)) ? "returning" : "new");
  return out;
}
const attrKey = (k: string) => norm(k).replace(/ /g, "_");
export function readAttr(attrs: Attributes, k: string): string | undefined {
  const key = attrKey(k);
  for (const [x, v] of Object.entries(attrs)) if (attrKey(x) === key || norm(x) === norm(k)) return v;
  return undefined;
}
const sameValue = (have: string, want: string) => want.split("|").some((w) => norm(w) === norm(have));

// ---------- abstraction: no client names or numbers ----------

const CURRENCY = /[$€£]\s?\d(?:[\d,.]*\d)?(?:\s?(?:[kKmM]\b|million\b|thousand\b))?|\b\d[\d,.]*\s?(?:usd|eur|gbp|dollars)\b/gi;
const PERCENT = /\b\d+(?:\.\d+)?\s?%/g;
const UNIT = /^\s*(?:words?|pages?|minutes?|mins?|seconds?|secs?|slides?|sections?|days?|weeks?|months?|hours?|hrs?|steps?|questions?|items?|lines?|sentences?|bullets?|points?|paragraphs?|characters?|chars?)\b/i;
function bigNumbers(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/\b\d{1,3}(?:,\d{3})+\b|\b\d{3,}\b/g)) {
    const after = s.slice((m.index ?? 0) + m[0].length);
    if (!UNIT.test(after)) out.push(m[0]);
  }
  return out;
}
export function clientNames(ws: Workspace): string[] {
  const names = new Set<string>();
  for (const a of ws.accounts) {
    for (const n of [a.name, a.name.replace(/\b(inc|llc|ltd|co|corp)\.?$/i, "").trim()]) if (n.length >= 3) names.add(n);
    const first = a.name.split(/\s+/)[0];
    if (first.length >= 5 && /^[A-Z]/.test(first) && !/^(the|and)$/i.test(first)) names.add(first);
  }
  return [...names].sort((x, y) => y.length - x.length);
}
const nameRe = (n: string) => new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i");
export function scrub(ws: Workspace, s: string): string {
  let out = s;
  for (const n of clientNames(ws)) out = out.replace(new RegExp(nameRe(n).source, "gi"), "$1[the client]$2");
  out = out.replace(CURRENCY, "[$X]").replace(PERCENT, "[X%]");
  for (const n of bigNumbers(out)) out = out.replace(n, "[N]");
  return out;
}
// Every string in a System that someone reads (not provenance or ids), with where it sits.
function readable(sys: SystemSpec): { at: string; text: string }[] {
  const out: { at: string; text: string }[] = [];
  const add = (at: string, text?: string) => { if (text) out.push({ at, text }); };
  add("name", sys.name); add("outcome", sys.outcome); add("job", sys.job); add("style_reference", sys.style_reference); add("handoff", sys.handoff);
  (sys.inputs_from ?? []).forEach((x, i) => add(`inputs_from[${i}].use`, x.use));
  sys.trigger.phrases.forEach((p, i) => add(`trigger.phrases[${i}]`, p));
  sys.ask_first.forEach((q, i) => add(`ask_first[${i}]`, q.question));
  sys.research.forEach((r, i) => { add(`research[${i}].step`, r.step); add(`research[${i}].purpose`, r.purpose); add(`research[${i}].output`, r.output); add(`research[${i}].skip_when`, r.skip_when); });
  sys.decisions.forEach((d, i) => { add(`decisions[${i}].rule`, d.rule); add(`decisions[${i}].why`, d.why); add(`decisions[${i}].if_reason_absent`, d.if_reason_absent); add(`decisions[${i}].audience`, d.applies_when.audience); });
  sys.structure.forEach((x, i) => { add(`structure[${i}].section`, x.section); add(`structure[${i}].purpose`, x.purpose); add(`structure[${i}].test`, x.test); });
  sys.quality_bar.forEach((q, i) => add(`quality_bar[${i}]`, q.text));
  sys.human_touch.forEach((h, i) => { add(`human_touch[${i}].slot`, h.slot); add(`human_touch[${i}].goes_to`, h.goes_to); });
  sys.evals.forEach((e, i) => { add(`evals[${i}].input`, e.input); e.rubric.forEach((r, j) => add(`evals[${i}].rubric[${j}]`, r)); });
  sys.checks.forEach((c, i) => { if (c.type === "judgment") add(`checks[${i}]`, c.test); else if (c.type !== "word_limit" && c.type !== "rule_text") add(`checks[${i}]`, c.pattern); });
  return out;
}

// ---------- validating what the builder compiled ----------

export type SystemInput = Record<string, unknown>;

function parseChecks(v: unknown): RuleCheck[] {
  const out: RuleCheck[] = [];
  for (const c of list<{ type?: string; max?: number; pattern?: string; test?: string }>(v)) {
    if (c?.type === "word_limit" && Number(c.max) > 0) out.push({ type: "word_limit", max: Math.round(Number(c.max)) });
    else if ((c?.type === "must_not_include" || c?.type === "must_include") && str(c.pattern)) out.push({ type: c.type, pattern: alternatives(str(c.pattern, 200)).join("|") });
    else if (c?.type === "judgment" && str(c.test)) out.push({ type: "judgment", test: str(c.test, 300) });
  }
  return out;
}
const types = (v: unknown) => [...new Set(list<string>(v).map((t) => toType(String(t))).filter((t): t is string => !!t))];
const froms = (v: unknown) => list<string>(v).map((x) => String(x).slice(0, 80)).slice(0, 40);

// The schema, normalised. errors: plain sentences the AI can act on (the server rejects on any).
export function parseSystem(input: SystemInput | undefined, ws: Workspace, prev?: SystemSpec): { system?: SystemSpec; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== "object") return { errors: ["no system given"] };
  const name = str(input.name, 60), job = str(input.job, 400);
  if (!name) errors.push("name is missing");
  if (!job) errors.push("job is missing: what it produces, for whom, and what triggers it");
  const trig = (input.trigger ?? {}) as Record<string, unknown>;
  const ttypes = types(trig.task_types).filter((t) => t !== "any");
  if (!ttypes.length) errors.push(`trigger.task_types is missing: use ${Object.keys(TASK_TYPES).join(", ")}`);
  const research = list<Record<string, unknown>>(input.research).map((r, i) => {
    if (!str(r?.step)) errors.push(`research[${i}] has no step`);
    else if (!str(r?.purpose)) errors.push(`research[${i}] ("${clip(str(r.step), 50)}") has no purpose: say why it's done`);
    const byStage = r?.depth_by_stage && typeof r.depth_by_stage === "object" ? Object.fromEntries(Object.entries(r.depth_by_stage as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), str(v, 200)]).filter(([, v]) => v)) : undefined;
    return { step: str(r?.step, 200), purpose: str(r?.purpose, 300), sources: list<string>(r?.sources).map((x) => str(x, 80)).filter(Boolean).slice(0, 8), output: str(r?.output, 200), ...(str(r?.depth) ? { depth: str(r.depth, 200) } : {}), ...(byStage && Object.keys(byStage).length ? { depth_by_stage: byStage } : {}), ...(str(r?.skip_when) ? { skip_when: str(r.skip_when, 200) } : {}), ...(froms(r?.from).length ? { from: froms(r.from) } : {}) };
  });
  if (research.length > MAX_RESEARCH) errors.push(`${research.length} research steps (at most ${MAX_RESEARCH}): split it into two Systems`);
  const decisions: SysDecision[] = list<Record<string, unknown>>(input.decisions).map((d, i) => {
    const aw = (d?.applies_when ?? {}) as Record<string, unknown>;
    const attrs = aw.attributes && typeof aw.attributes === "object" ? Object.fromEntries(Object.entries(aw.attributes as Record<string, unknown>).map(([k, v]) => [attrKey(k), str(v, 80)]).filter(([, v]) => v)) : {};
    const dtypes = types(aw.task_types);
    const rule = str(d?.rule, 300);
    const label = `decisions[${i}]${rule ? ` ("${clip(rule, 50)}")` : ""}`;
    if (!rule) errors.push(`decisions[${i}] has no rule`);
    if (!str(d?.why)) errors.push(`${label} has no why`);
    if (!d?.applies_when || (!dtypes.length && !Object.keys(attrs).length && !str(aw.audience))) errors.push(`${label} has no applies_when: tie it to task types or account attributes (e.g. trust: high)`);
    if (!str(d?.if_reason_absent)) errors.push(`${label} has no if_reason_absent: say how to adapt when its reason doesn't hold`);
    return {
      id: str(d?.id, 40) || `d${i + 1}`, rule, why: str(d?.why, 300),
      applies_when: { task_types: dtypes.length ? dtypes : ttypes, ...(str(aw.audience) ? { audience: str(aw.audience, 80) } : {}), ...(list<string>(aw.accounts_or_segments).length ? { accounts_or_segments: list<string>(aw.accounts_or_segments).map((x) => str(x, 80)) } : {}), ...(Object.keys(attrs).length ? { attributes: attrs } : {}) },
      ...(types(d?.never_applies_to).length ? { never_applies_to: types(d?.never_applies_to) } : {}),
      if_reason_absent: str(d?.if_reason_absent, 300),
      ...(parseChecks(d?.checks).length ? { checks: parseChecks(d?.checks) } : {}),
      ...(d?.strength === "hard" || d?.strength === "soft" ? { strength: d.strength as "hard" | "soft" } : {}),
      ...(froms(d?.from).length ? { from: froms(d.from) } : {}),
    };
  });
  if (decisions.length > MAX_DECISIONS) errors.push(`${decisions.length} decisions (at most ${MAX_DECISIONS}): split it into two Systems`);
  const structure = list<Record<string, unknown>>(input.structure).map((x, i) => {
    if (!str(x?.section)) errors.push(`structure[${i}] has no section`);
    else if (!str(x?.purpose) || !str(x?.test)) errors.push(`structure[${i}] ("${clip(str(x.section), 40)}") needs a purpose and the test it must pass`);
    return { section: str(x?.section, 120), purpose: str(x?.purpose, 300), test: str(x?.test, 300), ...(str(x?.length) ? { length: str(x.length, 80) } : {}), ...(froms(x?.from).length ? { from: froms(x.from) } : {}) };
  });
  const quality_bar = list<unknown>(input.quality_bar).map((q) => (typeof q === "string" ? { text: str(q, 300) } : { text: str((q as Record<string, unknown>)?.text, 300), ...(froms((q as Record<string, unknown>)?.from).length ? { from: froms((q as Record<string, unknown>).from) } : {}) })).filter((q) => q.text);
  if (!quality_bar.length) errors.push("quality_bar is empty: what made the best runs good, as testable criteria");
  const human_touch: SysNeed[] = list<Record<string, unknown>>(input.human_touch).map((h) => ({
    slot: str(h?.slot, 200), kind: (["taste", "relationship", "judgment"].includes(String(h?.kind)) ? h.kind : "judgment") as SysNeed["kind"], goes_to: str(h?.goes_to, 120) || "the draft",
    ...(froms(h?.from).length ? { from: froms(h.from) } : {}),
  })).filter((h) => h.slot);
  if (!human_touch.length) errors.push("human_touch is empty: list what only the user can add (their [[YOU]] lines and the What I need from you items)");
  const evals = list<unknown>(input.evals).map((x) => (typeof x === "string" ? { input: x } : (x ?? {})) as Record<string, unknown>).map((e, i) => ({ name: str(e?.name, 80) || `Case ${i + 1}`, input: str(e?.input, 600), rubric: list<string>(e?.rubric).map((r) => str(r, 200)).filter(Boolean), ...(e?.negative ? { negative: true } : {}) })).filter((e) => e.input);
  if (!evals.length) errors.push("evals is empty: add golden cases (past inputs → rubric)");
  else if (!evals.some((e) => e.negative)) errors.push("evals needs at least one negative case (a job this System must not take, e.g. a build prompt)");
  const ask_first = list<unknown>(input.ask_first).map((q) => (typeof q === "string" ? { question: str(q, 200) } : { question: str((q as Record<string, unknown>)?.question, 200), ...(str((q as Record<string, unknown>)?.unless) ? { unless: str((q as Record<string, unknown>).unless, 60) } : {}) })).filter((q) => q.question);
  const automation_hint = list<Record<string, unknown>>(input.automation_hint).map((a) => ({ step: str(a?.step, 120), mode: (["fixed", "AI", "human"].includes(String(a?.mode)) ? a.mode : "AI") as "fixed" | "AI" | "human" })).filter((a) => a.step);
  // v9: Systems that hand work to each other. inputs_from: the Systems whose latest output for this account this
  // one reads first ("Account research brief"); handoff: what this one passes on. Names, not ids, so a pack works.
  const inputs_from = list<unknown>(input.inputs_from).map((x) => (typeof x === "string" ? { system: str(x, 60), use: "" } : { system: str((x as Record<string, unknown>)?.system, 60), use: str((x as Record<string, unknown>)?.use, 200) })).filter((x) => x.system && norm(x.system) !== norm(name)).slice(0, 4);
  const handoff = str(input.handoff, 200) || prev?.handoff;
  const prov = (input.provenance ?? {}) as Record<string, unknown>;
  const outcome = str(input.outcome, 200) || prev?.outcome;
  const sys: SystemSpec = {
    name, ...(outcome ? { outcome } : {}), job,
    trigger: { task_types: ttypes, phrases: list<string>(trig.phrases).map((p) => str(p, 80)).filter(Boolean).slice(0, 10) },
    version: prev?.version ?? 1,
    context_to_load: list<string>(input.context_to_load).map((c) => str(c, 60)).filter(Boolean).slice(0, 10).length ? list<string>(input.context_to_load).map((c) => str(c, 60)).filter(Boolean).slice(0, 10) : ["voice", "account brief", "signals", "examples"],
    ask_first, research, decisions, structure, quality_bar,
    ...(str(input.style_reference) ? { style_reference: str(input.style_reference, 400) } : {}),
    human_touch, checks: parseChecks(input.checks), evals, automation_hint,
    provenance: { runs: froms(prov.runs), examples: froms(prov.examples), interview: list<Record<string, unknown>>(prov.interview).map((x) => ({ q: str(x?.q, 300), a: str(x?.a, 600) })).filter((x) => x.q).slice(0, 5), ...(froms(prov.migrated_from).length ? { migrated_from: froms(prov.migrated_from) } : {}) },
    changelog: prev?.changelog ?? [{ version: 1, diff: "First version", at: new Date().toISOString() }],
    ...(prev?.uses ? { uses: prev.uses } : {}),
    ...(prev?.tests ? { tests: prev.tests } : {}),
    ...(prev?.pack ? { pack: prev.pack } : {}),
    ...(inputs_from.length ? { inputs_from } : prev?.inputs_from?.length && input.inputs_from === undefined ? { inputs_from: prev.inputs_from } : {}),
    ...(handoff ? { handoff } : {}),
  };
  // No client names or client numbers anywhere a person reads.
  const names = clientNames(ws);
  for (const { at, text } of readable(sys)) {
    const n = names.find((x) => nameRe(x).test(text));
    if (n) { errors.push(`${at} names a client ("${n}"): abstract it ("the client", "a high-trust owner")`); break; }
  }
  for (const { at, text: raw } of readable(sys)) {
    // v10: a threshold in a decision ("when bounce is over 2%") is an operating line, not a client fact; it's
    // tracked in numbers with a source or marked as an assumption. Currency and big figures stay out.
    const text = /^decisions\[\d+\]\.(rule|why)$/.test(at) ? raw.replace(THRESHOLD, "") : raw;
    const num = text.match(CURRENCY)?.[0] ?? text.match(PERCENT)?.[0] ?? bigNumbers(text)[0];
    if (num) { errors.push(`${at} has a client number ("${num.trim()}"): use a placeholder like [$X] or describe it`); break; }
  }
  return errors.length ? { errors } : { system: sys, errors: [] };
}

export const THRESHOLD = /\b(over|above|under|below|at least|at most|more than|less than|greater than|fewer than|exceeds?|tops?|reaches|hits)\s*\d+(\.\d+)?\s?%/gi;

// ---------- visible Systems, and the one for a task ----------

export function visibleSystems(ws: Workspace, user: string, accountSlug?: string): Item[] {
  return ws.items.filter((i) => i.type === "built_system" && i.system && i.status === "active" && (!i.sample || ws.config.demoMode)
    && (i.scope === "team" || (i.scope === "me" && i.owner === user) || (!!accountSlug && i.scope === `account:${accountSlug}`)));
}

// The System for this job: by the run's main task type only, so a cold email gets the Cold email System and
// nothing else (a cold email that mentions a discovery call once loaded Call prep). A trigger phrase or the
// System's name only picks one when the task's type is unclear. Never for non-client work it wasn't built for.
// Account > yours > team, then the newest.
export function systemFor(ws: Workspace, user: string, taskTypes: string[], task: string, accountSlug?: string): Item | undefined {
  const low = task.toLowerCase();
  const main = taskTypes.find((t) => t && t !== "unclear");
  const rank = (i: Item) => (i.scope.startsWith("account:") ? 3 : i.scope === "me" ? 2 : 1);
  return visibleSystems(ws, user, accountSlug)
    .filter((i) => {
      const s = i.system!;
      if (main) return s.trigger.task_types.includes(main);
      return [...s.trigger.phrases, s.name].some((p) => p.trim().length >= 4 && low.includes(p.toLowerCase()));
    })
    .sort((a, b) => rank(b) - rank(a) || b.updatedAt.localeCompare(a.updatedAt))[0];
}

// ---------- resolving a System for one account or project ----------

// Each decision gets one status for this run, with a reason:
//   applies  - its applies_when matches (task type, audience, stage, account attributes)
//   adapted  - its reason doesn't hold here (an attribute differs or isn't known): the adaptation is stated
//   skip     - not for this run (another task type, audience or stage): shown on /admin only, never in get_context
//   check    - it depends on something Persona can't tell (the audience): "applies only if the audience is gym owners"
export type DecisionState = { d: SysDecision; status: "applies" | "adapted" | "skip" | "check"; because: string; adapt?: string };
export type Resolved = {
  diagnosis: string;
  stage: string;
  decisions: DecisionState[];
  research: { step: string; purpose: string; sources: string[]; output: string; depth?: string; skip_when?: string }[];
  ask: string[];
  needs: SysNeed[];
};
export type RunScope = { audience?: string; stage?: Stage; text?: string };

const ALWAYS = "always for this job";
const stageWords = (st: string[]) => st.map((x) => STAGE_LABEL[x as Stage] ?? x).join(" or ");
export function resolveDecision(d: SysDecision, attrs: Attributes, taskTypes: string[], known: boolean, run: RunScope = {}): DecisionState {
  const tt = taskTypes.filter((t) => t !== "unclear");
  const types = d.applies_when.task_types ?? [];
  // Decisions written for another task type never load: a plan-PDF decision on a cold email is a SKIP, not a CHECK.
  if (tt.length && types.length && !types.includes("any") && !tt.some((t) => types.includes(t))) return { d, status: "skip", because: `for ${types.map(shortLabel).join(", ")}, not ${shortLabel(tt[0])}` };
  const never = tt.find((t) => d.never_applies_to?.includes(t));
  if (never) return { d, status: "skip", because: `never for ${shortLabel(never)}` };
  const hit: string[] = [];
  // Stage (outreach): a follow-up decision skips a first touch; unknown stage is a question.
  const st = d.applies_when.stage;
  if (st?.length) {
    if (run.stage && !st.includes(run.stage)) return { d, status: "skip", because: `for ${stageWords(st)}; this is ${STAGE_LABEL[run.stage]}` };
    if (!run.stage) return { d, status: "check", because: `applies only if this is ${stageWords(st)}` };
    hit.push(STAGE_LABEL[run.stage]);
  }
  // Audience: known and different -> skip; unknown -> check.
  const aud = d.applies_when.audience?.trim();
  if (aud) {
    const f = audienceFit(aud, run.audience);
    if (f === "no") return { d, status: "skip", because: `for ${aud}; this is for ${run.audience}` };
    if (f === "unknown") return { d, status: "check", because: `applies only if the audience is ${aud}` };
    hit.push(`audience: ${run.audience}`);
  }
  const want = Object.entries(d.applies_when.attributes ?? {});
  const miss: string[] = [], unknown: string[] = [];
  for (const [k, v] of want) {
    const have = readAttr(attrs, k);
    if (have === undefined) unknown.push(k.replace(/_/g, " "));
    else if (!sameValue(have, v)) miss.push(`${k.replace(/_/g, " ")} is ${have}, not ${/\s/.test(v) ? `“${v}”` : v}`);
    else hit.push(`${k.replace(/_/g, " ")}: ${have}`);
  }
  if (miss.length) return { d, status: "adapted", because: miss.join("; "), adapt: d.if_reason_absent };
  if (unknown.length) return { d, status: "adapted", because: `${unknown.join(", ")} not known${known ? " for this account" : " (no account)"}: ask first`, adapt: d.if_reason_absent };
  return { d, status: "applies", because: hit.length ? hit.join("; ") : ALWAYS };
}

export function resolveSystem(ws: Workspace, sys: SystemSpec, ctx: { account?: Account; taskTypes: string[] } & RunScope): Resolved {
  const attrs = attributesOf(ws, ctx.account);
  const axes = ws.config.axes ?? [];
  const sig = ctx.account && ctx.account.kind !== "project" ? axes.filter((a) => ctx.account!.signals?.[a.id]).map((a) => `${a.name}: ${ctx.account!.signals[a.id]}`) : [];
  const stage = attrs.stage ?? "new";
  const decisions = sys.decisions.map((d) => resolveDecision(d, attrs, ctx.taskTypes, !!ctx.account, ctx));
  const ask: string[] = [];
  for (const q of sys.ask_first) {
    const u = q.unless?.toLowerCase();
    if (u?.startsWith("signal:") && readAttr(attrs, u.slice(7)) !== undefined) continue;
    if (u === "brief" && ctx.account?.brief?.trim()) continue;
    ask.push(q.question);
  }
  // Attributes a decision depends on that nobody has recorded yet: ask for them, once each.
  const missing = new Set<string>();
  for (const s of decisions) if (s.status === "adapted" && /not known/.test(s.because)) for (const k of Object.keys(s.d.applies_when.attributes ?? {})) if (readAttr(attrs, k) === undefined) missing.add(k.replace(/_/g, " "));
  for (const k of missing) ask.push(`What's their ${k}? (decides: ${decisions.filter((s) => Object.keys(s.d.applies_when.attributes ?? {}).some((x) => x.replace(/_/g, " ") === k)).map((s) => clip(s.d.rule, 50)).join("; ")})`);
  return {
    diagnosis: ctx.account ? (ctx.account.kind === "project" ? `${ctx.account.name} (project)` : `${sig.join(" · ") || "no signals yet"}${ctx.account.group ? ` · Group: ${ctx.account.group}` : ""} · stage: ${stage}`) : "no account",
    stage,
    decisions,
    research: sys.research.map((r) => ({ step: r.step, purpose: r.purpose, sources: r.sources, output: r.output, depth: r.depth_by_stage?.[stage] ?? r.depth, skip_when: r.skip_when })),
    ask: ask.slice(0, 5),
    needs: sys.human_touch.slice(0, MAX_NEEDS),
  };
}

export const STATUS = { applies: "APPLIES", adapted: "ADAPT", skip: "SKIP", check: "CHECK" } as const;
const WORD = { applies: "Applies", adapted: "Adapt", skip: "Skip", check: "Check" } as const;
// One line per decision, for the System card's dry run: "Applies: rule (because)".
export const decisionLine = (x: DecisionState) =>
  `${WORD[x.status]}: ${x.d.rule} (${x.because})${x.status === "adapted" && x.adapt ? `. How: ${x.adapt}` : x.status === "check" && x.d.if_reason_absent ? `. If not: ${x.d.if_reason_absent}` : ""}`;
export const decisionCounts = (r: Resolved) => {
  const n = (s: DecisionState["status"]) => r.decisions.filter((x) => x.status === s).length;
  return `${n("applies")} apply · ${n("adapted")} adapt · ${n("check")} check · ${n("skip")} skip`;
};
// A sentence without its closing mark, so "… problem." + ". Why:" doesn't read "problem.. Why:".
const bare = (t: string) => t.trim().replace(/[.;:,]+$/, "");

// What get_context shows: the System resolved for this account or project.
// withDiagnosis: false when the account's diagnosis is already printed above it (get_context).
export function systemMarkdown(item: Item, r: Resolved, withDiagnosis = true, covered: string[] = [], askShown = false): string[] {
  const s = item.system!;
  const out = ["", `## System: ${s.name} v${s.version} (follow it for this task)`, `Job: ${s.job}`, withDiagnosis ? `Diagnosis: ${r.diagnosis}` : `Account stage: ${r.stage}`];
  if (r.ask.length && !askShown) out.push("### Ask first (only what Persona doesn't know)", ...r.ask.map((q) => `- ${q}`));
  if (r.research.length) {
    out.push(`### Research (sized for a ${r.stage} account${covered.length ? `; the ${covered.join(" and ")} handoff above covers what it found: only fill gaps` : ""})`);
    r.research.forEach((x, i) => out.push(`${i + 1}. ${bare(x.step)}. Why: ${bare(x.purpose)}${x.sources.length ? ` · Sources: ${x.sources.join(", ")}` : ""}${x.output ? ` · Output: ${x.output}` : ""}${x.depth ? ` · Depth: ${x.depth}` : ""}${x.skip_when ? ` · Skip when: ${x.skip_when}` : ""}`));
  }
  // Skipped decisions stay out of get_context (they're for another job, audience or stage); /admin lists them.
  const shown = r.decisions.filter((x) => x.status !== "skip");
  if (shown.length) {
    out.push("### Decisions (each marked for this run: APPLIES, ADAPT as stated, or CHECK first)");
    for (const x of shown) {
      out.push(`- ${STATUS[x.status]} · ${bare(x.d.rule)} (${x.because === ALWAYS ? "always for this job" : x.because}). Why: ${x.d.why}`);
      if (x.status === "adapted" && x.adapt) out.push(`  Adapt: ${x.adapt}`);
      if (x.status === "check") out.push(`  If it doesn't apply: ${x.d.if_reason_absent}`);
    }
  }
  if (s.structure.length) {
    out.push("### Structure");
    s.structure.forEach((x, i) => out.push(`${i + 1}. ${x.section}: ${bare(x.purpose)}. Must pass: ${x.test}${x.length ? ` · Length: ${x.length}` : ""}`));
  }
  if (s.quality_bar.length) out.push("### Quality bar (match the quality, not the look)", ...s.quality_bar.map((q) => `- ${q.text}`));
  if (s.style_reference) out.push(`Style reference (optional; never copy the look): ${s.style_reference}`);
  if (s.checks.length) out.push(`Checks: ${s.checks.map(checkLine).join("; ")}`);
  out.push(`### What I need from you (for the user in chat, never inside the draft): send these as review_output's needs_from_you, at most ${MAX_NEEDS}, each saying where it goes`, ...r.needs.map((n) => `- ${n.slot} → ${n.goes_to}`));
  return out;
}

// ---------- process traces ----------

// What the AI reasonably sends is accepted: a plain string in a list whose items need one text field becomes that
// item ("Searched their site" -> {step: "Searched their site"}). Each fix-up is noted (for /admin) in `notes`.
const ONE_FIELD: Record<string, string> = { inputs_used: "what", research_steps: "step", user_instructions: "text", human_inputs: "what" };
export function parseProcess(v: unknown, notes: string[] = []): ProcessTrace | undefined {
  if (!v || typeof v !== "object") return undefined;
  const p = v as Record<string, unknown>;
  const e = (p.effort ?? {}) as Record<string, unknown>;
  const n = (x: unknown) => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Math.min(100000, Math.round(Number(x))) : undefined);
  const items = (k: string): Record<string, unknown>[] => list<unknown>(p[k]).map((x, i) => {
    if (typeof x !== "string") return (x ?? {}) as Record<string, unknown>;
    if (ONE_FIELD[k]) notes.push(`process.${k}[${i}]: a plain string, stored as {${ONE_FIELD[k]}}`);
    return ONE_FIELD[k] ? { [ONE_FIELD[k]]: x } : {};
  });
  const t: ProcessTrace = {
    inputs_used: items("inputs_used").map((x) => ({ what: str(x?.what, 200), source: str(x?.source, 200) || "unknown" })).filter((x) => x.what).slice(0, 30),
    research_steps: items("research_steps").map((x) => ({ step: str(x?.step, 200), ...(str(x?.tool) ? { tool: str(x.tool, 60) } : {}), why: str(x?.why, 300), ...(str(x?.found) ? { found: str(x.found, 400) } : {}) })).filter((x) => x.step).slice(0, 30),
    user_instructions: items("user_instructions").map((x) => ({ text: str(x?.text, 600), why: str(x?.why, 300) || "(guess)" })).filter((x) => x.text).slice(0, 30),
    corrections: items("corrections").map((x) => ({ before: str(x?.before, 300), after: str(x?.after, 300), why: str(x?.why, 300) || "(guess)" })).filter((x) => x.before || x.after).slice(0, 30),
    decisions: items("decisions").map((x) => ({ choice: str(x?.choice, 300), ...(list<string>(x?.alternatives).length ? { alternatives: list<string>(x.alternatives).map((a) => str(a, 120)).slice(0, 5) } : {}), reason: str(x?.reason, 300), ...(str(x?.attribute) ? { attribute: str(x.attribute, 60) } : {}) })).filter((x) => x.choice).slice(0, 30),
    human_inputs: items("human_inputs").map((x) => ({ what: str(x?.what, 300), ...(str(x?.why) ? { why: str(x.why, 200) } : {}) })).filter((x) => x.what).slice(0, 20),
    effort: { ...(n(e.turns) !== undefined ? { turns: n(e.turns) } : {}), ...(n(e.tool_calls) !== undefined ? { tool_calls: n(e.tool_calls) } : {}), ...(n(e.files) !== undefined ? { files: n(e.files) } : {}), ...(n(e.minutes) !== undefined ? { minutes: n(e.minutes) } : {}) },
    at: new Date().toISOString(),
  };
  const empty = !t.inputs_used.length && !t.research_steps.length && !t.user_instructions.length && !t.corrections.length && !t.decisions.length && !t.human_inputs.length && !Object.keys(t.effort).length;
  return empty ? undefined : t;
}

// The first draft of a task type for this person needs a trace.
export function needsProcess(ws: Workspace, run: Run): boolean {
  if (!run.taskType || run.taskType === "unclear") return false;
  return !ws.runs.some((r) => r.id !== run.id && r.user === run.user && r.taskType === run.taskType && r.process);
}

const WANTS = /\b(i'?ll (do|need) this again|(do|run) this (again|every)|every (week|month|day|time|client)|for (every|each) (client|account|customer)|make (this|it) a system|weekly|recurring)\b/i;
export const wantsSystem = (...texts: (string | undefined)[]) => texts.some((t) => !!t && WANTS.test(t));

export function heavy(ws: Workspace, r: Run): boolean {
  const e = r.process?.effort ?? {};
  const corrections = Math.max(r.process?.corrections.length ?? 0, correctionsFor(ws, r).total);
  return (e.turns ?? 0) >= 15 || (e.tool_calls ?? 0) >= 10 || corrections >= 3 || (e.files ?? 0) >= 2;
}

// ---------- the starting draft: contrast runs to find the whys ----------

const OUTCOME_RANK: Record<string, number> = { won: 4, meeting: 3, replied: 2, no_response: 1, lost: 0 };
const kindOfNeed = (s: string): SysNeed["kind"] => (/relationship|met |dinner|call|personal|friend|intro/i.test(s) ? "relationship" : /line|opener|tone|design|look|word|headline/i.test(s) ? "taste" : "judgment");

export function tracedRuns(ws: Workspace, taskType: string): Run[] {
  return ws.runs.filter((r) => r.taskType === taskType && isDraft(r) && (!r.regenOf)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
}

// A draft System from every trace of this task type. The builder (the user's AI) refines it with the
// interview; the dry run on it decides whether to suggest a System at all.
export function draftSystem(ws: Workspace, taskType: string): SystemSpec {
  const runs = tracedRuns(ws, taskType);
  const traced = runs.filter((r) => r.process);
  const acct = (r: Run) => ws.accounts.find((a) => a.slug === r.account);
  const sx = (s: string) => scrub(ws, s);
  const guess = traced.length < 2 ? " (guess)" : "";
  const decisions: SysDecision[] = [];
  // Group the traces' decisions by the attribute that drove them; where accounts differ on it, the
  // contrast is the why (account A got X because trust was high; B got Y because it was low).
  const byAttr = new Map<string, { value: string; choice: string; reason: string; run: Run }[]>();
  for (const r of traced) {
    const attrs = attributesOf(ws, acct(r));
    for (const d of r.process!.decisions) {
      if (d.attribute) {
        const key = attrKey(d.attribute);
        const value = readAttr(attrs, d.attribute);
        if (value) { byAttr.set(key, [...(byAttr.get(key) ?? []), { value, choice: d.choice, reason: d.reason, run: r }]); continue; }
      }
      if (decisions.some((x) => sameRule(x.rule, sx(d.choice)))) continue;
      decisions.push({ id: `d${decisions.length + 1}`, rule: sx(d.choice), why: `${sx(d.reason) || "Not stated"}${guess}`, applies_when: { task_types: [taskType] }, if_reason_absent: d.alternatives?.length ? `Consider instead: ${d.alternatives.map(sx).join("; ")}` : "Use judgment, and say why in the rationale.", from: [r.id] });
    }
  }
  for (const [key, seen] of byAttr) {
    const values = [...new Set(seen.map((s) => norm(s.value)))];
    const best = [...seen].sort((a, b) => (OUTCOME_RANK[b.run.outcome ?? ""] ?? -1) - (OUTCOME_RANK[a.run.outcome ?? ""] ?? -1) || b.run.createdAt.localeCompare(a.run.createdAt))[0];
    const others = seen.filter((s) => norm(s.value) !== norm(best.value));
    const label = key.replace(/_/g, " ");
    decisions.push({
      id: `d${decisions.length + 1}`, rule: sx(best.choice),
      why: `${sx(best.reason)}${values.length > 1 ? "" : guess}`,
      applies_when: { task_types: [taskType], attributes: { [key]: best.value } },
      if_reason_absent: others.length
        ? [...new Map(others.map((o) => [norm(o.value), o])).values()].map((o) => `When ${label} is ${o.value}: ${sx(o.choice)} (${sx(o.reason)})`).join(" ")
        : `Not seen yet when ${label} isn't ${best.value}: ask the user before using it.`,
      from: [...new Set(seen.map((s) => s.run.id))],
    });
  }
  // Lessons already learned for this task type become decisions too (their v6 spec is the why).
  for (const l of ws.items.filter((i) => i.type === "lesson" && (i.status === "active" || i.status === "trial") && (!i.sample || ws.config.demoMode))) {
    const sp = specOf(ws, l);
    if (!sp.applies_when.task_types.includes(taskType) || decisions.length >= MAX_DECISIONS) continue;
    if (decisions.some((d) => sameRule(d.rule, l.title))) continue;
    decisions.push({ id: `d${decisions.length + 1}`, rule: sx(l.title), why: sx(sp.why) || "(guess) learned from a correction", applies_when: { ...sp.applies_when, task_types: [taskType] }, ...(sp.never_applies_to.length ? { never_applies_to: sp.never_applies_to } : {}), if_reason_absent: sx(sp.bends_when ?? "") || "Skip it and say why in the rationale.", ...(sp.checks.some((c) => c.type !== "rule_text") ? { checks: sp.checks.filter((c) => c.type !== "rule_text") } : {}), from: [l.id] });
  }
  const research: SystemSpec["research"] = [];
  for (const r of traced) for (const s of r.process!.research_steps) {
    if (research.length >= MAX_RESEARCH || research.some((x) => sameRule(x.step, s.step))) continue;
    research.push({ step: sx(s.step), purpose: sx(s.why) || "(guess) context for the draft", sources: s.tool ? [s.tool] : [], output: s.found ? "notes for the draft" : "", from: [r.id] });
  }
  const needs: SysNeed[] = [];
  const ask: SystemSpec["ask_first"] = [];
  for (const r of traced) for (const h of r.process!.human_inputs) {
    const what = sx(h.what);
    if (/notes?|call|meeting|said|budget|number|price|date|deadline/i.test(what)) { if (!ask.some((q) => sameRule(q.question, what))) ask.push({ question: what.endsWith("?") ? what : `${what}?`, from: [r.id] }); }
    if (!needs.some((n) => sameRule(n.slot, what))) needs.push({ slot: what, kind: kindOfNeed(what), goes_to: "the [[YOU]] line it fills", from: [r.id] });
  }
  // Structure: the formula for this deliverable, or the headings of the latest draft.
  const formula = ws.items.find((i) => i.formula && (i.tasks ?? []).includes(taskType) && i.status === "active");
  const heads = (runs.find((r) => r.output)?.output ?? "").split("\n").map((l) => l.match(/^#{1,3}\s+(.+)$/)?.[1]?.trim()).filter((h): h is string => !!h);
  const sections = formula?.formula?.sections.length ? formula.formula.sections : heads;
  const structure = sections.slice(0, 10).map((s) => ({ section: sx(s), purpose: "", test: "" }));
  const examples = ws.items.filter((i) => i.type === "example" && (i.tasks ?? []).includes(taskType) && i.status === "active");
  const quality_bar = [
    ...examples.filter((e) => e.why).map((e) => ({ text: sx(e.why!), from: [e.id] })),
    ...runs.filter((r) => r.outcome === "won" || r.outcome === "meeting").map((r) => ({ text: `Like the run that got a ${r.outcome === "won" ? "win" : "meeting"}: ${sx(r.review?.rationale?.account_type ?? r.task)}`, from: [r.id] })),
  ].slice(0, 8);
  const checks: RuleCheck[] = [];
  for (const d of decisions) for (const c of d.checks ?? []) if (c.type !== "judgment" && !checks.some((x) => JSON.stringify(x) === JSON.stringify(c))) checks.push(c);
  const label = typeLabel(taskType);
  return {
    name: label,
    outcome: `One ${label.toLowerCase()} for one account, in your voice, ready for your last touch.`,
    job: `Produce a ${label.toLowerCase()} for one account, the way this team does its best ones${traced.length ? `, from ${traced.length} traced run${traced.length > 1 ? "s" : ""}` : ""}.`,
    trigger: { task_types: [taskType], phrases: [] },
    version: 1,
    context_to_load: ["voice", "account brief", "signals", "examples"],
    ask_first: ask.slice(0, 5),
    research, decisions: decisions.slice(0, MAX_DECISIONS), structure, quality_bar,
    human_touch: needs.slice(0, MAX_NEEDS),
    checks,
    evals: [
      ...runs.filter((r) => r.output).slice(0, 3).map((r) => ({ name: `Past run ${r.createdAt.slice(0, 10)}`, input: sx(`${r.task} · ${Object.entries(attributesOf(ws, acct(r))).map(([k, v]) => `${k}: ${v}`).join(", ")}`), rubric: quality_bar.map((q) => q.text) })),
      { name: "Not this job", input: "A build prompt for Claude Code", rubric: ["The System doesn't load"], negative: true },
    ],
    automation_hint: [
      ...research.map((r) => ({ step: r.step, mode: (/crm|sheet|export|format|template|copy/i.test(r.sources.join(" ") + r.step) ? "fixed" : "AI") as "fixed" | "AI" })),
      ...needs.map((n) => ({ step: n.slot, mode: "human" as const })),
    ],
    provenance: { runs: runs.map((r) => r.id), examples: examples.map((e) => e.id), interview: [] },
    changelog: [],
  };
}

// Ready to suggest? The quick dry run must show a real decision with a why, and something only the user can add.
export function ready(sys: SystemSpec): boolean {
  return sys.decisions.some((d) => d.why && !/^not stated/i.test(d.why)) && sys.human_touch.length > 0;
}

// ---------- when to suggest a System ----------

export type Suggestion = { task_type: string; label: string; runs: number; parts: number; each?: string; line: string; reason: string; why: "asked" | "repeats"; preview: Preview };

// ---------- v8: a System explains itself ----------
// What you get every time (outcome), when it runs, and how, in numbered steps: You give · It researches ·
// It decides · It writes · You add · It checks. Used by the suggestion preview, the dry-run card, the vault
// and SKILL.md, so a System reads the same everywhere.
export type ExplainStep = { key: "give" | "research" | "decide" | "write" | "add" | "check"; label: string; line: string; items: string[] };
export type Preview = { outcome: string; when: string; steps: ExplainStep[]; foot?: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const firstSentence = (s: string) => (s.match(/^.*?[.!?](\s|$)/)?.[0] ?? s).trim();
export function outcomeOf(sys: SystemSpec): string {
  const o = sys.outcome?.trim() || firstSentence(sys.job);
  return /[.!?]$/.test(o) ? o : `${o}.`;
}
export function whenOf(sys: SystemSpec): string {
  const article = (x: string) => (/^(research|code|school|personal|other)/.test(x) ? x : /^(one|use|uni|eu)/.test(x) ? `a ${x}` : /^[aeiou]/.test(x) ? `an ${x}` : `a ${x}`);
  const kinds = sys.trigger.task_types.map((t) => article(typeLabel(t).toLowerCase()));
  const said = sys.trigger.phrases.map((p) => `"${p}"`);
  return `When you ask for ${[...kinds, ...said].join(" or ") || "this job"}`;
}
// "~1 hr", "~1.5 hrs", "~45 min": every time label in Persona, to the half hour or 5 minutes.
export function timeLabel(m: number): string {
  if (m < 60) return `~${Math.max(5, Math.round(m / 5) * 5)} min`;
  const h = Math.round(m / 30) / 2;
  return `~${h} hr${h === 1 ? "" : "s"}`;
}
// minutes: the average of `timed` real runs' process.effort.minutes. Without it, no time is shown.
export function explainSystem(sys: SystemSpec, minutes?: number, timed = 0): Preview {
  const steps: ExplainStep[] = [];
  const add = (key: ExplainStep["key"], label: string, line: string, items: string[]) => steps.push({ key, label, line, items });
  const when = (d: SysDecision) => Object.entries(d.applies_when.attributes ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`).join(", ");
  if (sys.ask_first.length) add("give", "You give", sys.ask_first[0].question, sys.ask_first.map((q) => q.question));
  if (sys.research.length) add("research", "It researches", sys.research.length === 1 ? sys.research[0].step : `${plural(sys.research.length, "step")}: ${sys.research.map((r) => r.step).join(" · ")}`,
    sys.research.map((r) => `${r.step}: ${r.purpose}${r.depth_by_stage ? ` (${Object.entries(r.depth_by_stage).map(([k, v]) => `${k}: ${v}`).join("; ")})` : ""}`));
  if (sys.decisions.length) {
    const varies = sys.decisions.filter((d) => d.applies_when.attributes).length;
    add("decide", "It decides", `${plural(sys.decisions.length, "choice")}${varies ? `, ${varies} that change${varies === 1 ? "s" : ""} per account` : ""}`,
      sys.decisions.map((d) => `${d.rule}${when(d) ? ` (when ${when(d)})` : ""}. Why: ${d.why}${d.applies_when.attributes ? ` Otherwise: ${d.if_reason_absent}` : ""}`));
  }
  add("write", "It writes", sys.structure.length ? sys.structure.map((x) => x.section).join(" → ") : "One draft, in your voice",
    sys.structure.map((x) => `${x.section}${x.purpose ? `: ${x.purpose}` : ""}${x.test ? ` (must: ${x.test})` : ""}`));
  if (sys.human_touch.length) add("add", "You add", sys.human_touch.map((n) => n.slot).join(" · "), sys.human_touch.map((n) => `${n.slot} → ${n.goes_to}`));
  const checks = [...sys.quality_bar.map((q) => q.text), ...sys.checks.map(checkLine)];
  if (checks.length) add("check", "It checks", `${plural(checks.length, "check")} before you see it`, checks);
  const foot = minutes && timed ? `Takes ${timeLabel(minutes)} a run today (avg of ${timed} run${timed === 1 ? "" : "s"})` : undefined;
  return { outcome: outcomeOf(sys), when: whenOf(sys), steps, ...(foot ? { foot } : {}) };
}
export const previewOf = (sys: SystemSpec): Preview => explainSystem(sys);

// Time is only ever what the AI measured on a real run (process.effort.minutes); nothing is estimated.
const minutesOf = (r: Run): number | undefined => (r.process?.effort.minutes ? r.process.effort.minutes : undefined);
const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : undefined);
// "~1 hr avg of 3 runs"
export const avgLabel = (m: number | undefined, n: number) => (m === undefined || !n ? undefined : `${timeLabel(m)} avg of ${n} run${n === 1 ? "" : "s"}`);

// Moving parts of one run = distinct inputs used + research steps + files produced (process.effort.files).
// The one count behind both the System threshold (LADDER.parts) and the number on the card, so they always agree.
export function countMovingParts(run: Run): number {
  const p = run.process;
  if (!p) return 0;
  const inputs = new Set(p.inputs_used.map((x) => norm(x.what)).filter(Boolean)).size;
  return inputs + p.research_steps.length + (p.effort.files ?? 0);
}

// ---------- v8: the work ladder ----------
// What a piece of work deserves, from two questions: will it happen again (repetition), and does it have
// moving parts (research, choices with a reason, something only the user adds)?
//   one_off  a widget, a fix, a single internal doc: nothing kept (at most one general lesson), no System, no automations.
//   lessons  repeats but simple, or client work that hasn't repeated enough yet: lessons, every day.
//   system   asked for, or repeats (3+ in 60 days) and slow (typical run 20+ min) and has 3+ moving parts.
export type Tier = "one_off" | "lessons" | "system";
export type Ladder = { tier: Tier; task_type: string; label: string; runs: number; minutes?: number; timed: number; parts: number; varies: boolean; asked: boolean; line: string };
export const LADDER = { days: 60, runs: 3, minutes: 20, parts: 3 } as const;

export function ladder(ws: Workspace, taskType: string | undefined, now = Date.now(), run?: Run): Ladder {
  const t = taskType && TASK_TYPES[taskType] ? taskType : "unclear";
  const label = t === "unclear" ? "This job" : typeLabel(t);
  const inWindow = (r: Run) => now - Date.parse(r.createdAt) <= LADDER.days * DAY;
  const recent = ws.runs.filter((r) => r.taskType === t && r.id !== run?.id && isDraft(r) && inWindow(r));
  if (run && !run.regenOf && run.taskType === t) recent.push(run);
  // A run the AI called a one-off doesn't count toward repetition.
  const counted = recent.filter((r) => r.recurrence !== "one_off");
  const recurring = recent.some((r) => r.recurrence === "recurring");
  const asked = !!run?.wantsSystem || ws.runs.some((r) => r.taskType === t && r.wantsSystem);
  const times = recent.map(minutesOf).filter((m): m is number => !!m);
  const minutes = mean(times);
  const base = { task_type: t, label, runs: counted.length, ...(minutes !== undefined ? { minutes } : {}), timed: times.length, asked };
  const oneOff = (line: string): Ladder => ({ ...base, tier: "one_off", parts: 0, varies: false, line });
  // The AI said this one won't come back, and nobody asked for a System.
  if (run?.recurrence === "one_off" && !asked) return oneOff("One-off: nothing to keep");
  if (t === "unclear") return recurring ? { ...base, tier: "lessons", parts: 0, varies: false, line: "Lessons only" } : oneOff("One-off: nothing to keep");
  const internal = NON_CLIENT.has(t);
  if (internal && !asked) {
    // Internal work (code, a build prompt, an internal doc, school, personal) is a one-off until it repeats.
    return counted.length >= LADDER.runs || recurring
      ? { ...base, tier: "lessons", parts: 0, varies: false, line: `Lessons only: ${counted.length} runs in ${LADDER.days} days` }
      : oneOff("One-off: nothing to keep");
  }
  const draft = draftSystem(ws, t);
  // The most moving parts any recent run of this job had (countMovingParts: the same number the card shows).
  const parts = Math.max(0, ...recent.map(countMovingParts));
  const accounts = new Set(recent.map((r) => r.account).filter(Boolean)).size;
  const varies = accounts >= 2 || draft.decisions.some((d) => !!d.applies_when.attributes);
  const repeats = counted.length >= LADDER.runs || (counted.length >= 2 && recurring);
  const slow = minutes !== undefined ? minutes >= LADDER.minutes : recent.some((r) => heavy(ws, r));
  const complex = parts >= LADDER.parts && ready(draft);
  const facts = [
    asked ? "You asked for one" : `${counted.length} run${counted.length === 1 ? "" : "s"} in ${LADDER.days} days`,
    avgLabel(minutes, times.length),
    parts ? `${parts} moving parts` : "",
    varies ? "changes per account" : "",
  ].filter(Boolean).join(" · ");
  if ((asked && ready(draft)) || (repeats && slow && complex)) return { ...base, tier: "system", parts, varies, line: facts };
  // Why it stays on lessons, in the words the vault shows.
  const short = !repeats ? `${counted.length} run${counted.length === 1 ? "" : "s"} in ${LADDER.days} days` : !slow ? (minutes === undefined ? `${counted.length} runs, time not measured` : "quick each time") : "few moving parts";
  return { ...base, tier: "lessons", parts, varies, line: `Lessons only: ${short}` };
}

// System suggestions. On a review card: only the job just done (only = its task type), never another one.
// In the vault: every job on the System rung. Never for a job that already has a System; a skip holds for 2
// more runs; only when the starting draft is ready (a decision with a why and something only the user adds).
export function suggestions(ws: Workspace, user: string, now = Date.now(), only?: string, run?: Run): Suggestion[] {
  const out: Suggestion[] = [];
  const has = new Set(visibleSystems(ws, user).flatMap((i) => i.system!.trigger.task_types));
  const kinds = only ? [only] : [...new Set(ws.runs.filter((r) => r.taskType && r.taskType !== "unclear" && isDraft(r)).map((r) => r.taskType))];
  for (const t of kinds) {
    if (!t || t === "unclear" || !TASK_TYPES[t] || has.has(t)) continue;
    const l = ladder(ws, t, now, run?.taskType === t ? run : undefined);
    if (l.tier !== "system") continue;
    const all = ws.runs.filter((r) => r.taskType === t && isDraft(r));
    const skip = ws.config.systemSkips?.[t];
    if (skip && all.length < skip.runs + 2 && !all.some((r) => r.wantsSystem && Date.parse(r.createdAt) > Date.parse(skip.at))) continue;
    const draft = draftSystem(ws, t);
    const e = avgLabel(l.minutes, l.timed);
    out.push({ task_type: t, label: l.label, runs: l.runs, parts: l.parts, ...(e ? { each: e } : {}), line: `Make this a system? ${l.label}`, reason: l.line, why: l.asked ? "asked" : "repeats", preview: explainSystem(draft, l.minutes, l.timed) });
  }
  return out;
}

// "Skip" on Make this a system?: held until 2 more runs of that kind of job (the tool and the vault share it).
export function skipEntry(ws: Workspace, taskType: string, at: string) {
  const runs = ws.runs.filter((r) => r.taskType === taskType && !r.regenOf && (r.review?.rationale || r.drafts || r.output || r.sent)).length;
  return { ...(ws.config.systemSkips ?? {}), [taskType]: { at, runs } };
}

// ---------- changing a System ----------

// A lesson proposed on a run that used a System becomes a decision; line is the one-line diff.
export function specToDecision(rule: string, spec: RuleSpec, sys: SystemSpec, attributes?: Record<string, string>): { decision: SysDecision; line: string } {
  const types = spec.applies_when.task_types.filter((t) => t !== "any");
  const n = sys.decisions.length + 1;
  const ids = new Set(sys.decisions.map((d) => d.id));
  let id = `d${n}`;
  for (let k = n; ids.has(id); k++) id = `d${k + 1}`;
  const decision: SysDecision = {
    id, rule, why: spec.why || "(guess) from a correction",
    applies_when: { task_types: types.length ? types : sys.trigger.task_types, ...(spec.applies_when.audience ? { audience: spec.applies_when.audience } : {}), ...(attributes && Object.keys(attributes).length ? { attributes } : {}) },
    ...(spec.never_applies_to.length ? { never_applies_to: spec.never_applies_to } : {}),
    if_reason_absent: spec.bends_when || "Skip it and say why in the rationale.",
    ...(spec.checks.some((c) => c.type !== "rule_text") ? { checks: spec.checks.filter((c) => c.type !== "rule_text") } : {}),
    ...(spec.strength !== "default" ? { strength: spec.strength } : {}),
  };
  const when = [spec.applies_when.audience, ...Object.entries(attributes ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`)].filter(Boolean).join(", ");
  return { decision, line: `${clip(rule, 90)}${when ? ` (when ${when})` : ""}` };
}

export function bump(sys: SystemSpec, diff: string, change?: { decision?: SysDecision }): SystemSpec {
  const version = sys.version + 1;
  const decisions = change?.decision ? [...sys.decisions.filter((d) => d.id !== change.decision!.id && !sameRule(d.rule, change.decision!.rule)), change.decision] : sys.decisions;
  return { ...sys, version, decisions: decisions.slice(0, MAX_DECISIONS), changelog: [...sys.changelog, { version, diff: clip(diff.replace(/\s+/g, " ").trim(), 200), at: new Date().toISOString() }].slice(-50) };
}

// Score a draft against the System, resolved for this run: the System's own checks and the checks of decisions
// that APPLY are verified; a CHECK decision (audience or stage unknown) with a failing check becomes a question
// ("Is this for gym owners? If so, it's 141 words (limit 80)."); ADAPT and SKIP decisions don't fire.
// "What I need from you" is verified on review_output's needs_from_you field, never searched for in the email.
export function scoreDraft(ws: Workspace, sys: SystemSpec, draft: string, run?: Pick<Run, "account" | "taskType" | "audience" | "stage" | "task">, needs?: { item: string; goes_to: string }[]): { misses: { title: string; why: string }[]; questions: string[] } {
  const misses: { title: string; why: string }[] = [], questions: string[] = [];
  const words = wordCount(draft);
  const account = run?.account ? ws.accounts.find((a) => a.slug === run.account) : undefined;
  const r = resolveSystem(ws, sys, { account, taskTypes: run?.taskType && run.taskType !== "unclear" ? [run.taskType] : sys.trigger.task_types.slice(0, 1), audience: run?.audience, stage: run?.stage as Stage | undefined, text: run?.task });
  const verifyAll = (cs: RuleCheck[], onFail: (c: RuleCheck, why: string) => void) => {
    for (const c of cs) if (c.type !== "judgment" && c.type !== "rule_text") { const why = verify(c, draft, words); if (why) onFail(c, why); }
  };
  verifyAll(sys.checks, (c, why) => misses.push({ title: `${sys.name}: ${checkLine(c)}`, why }));
  for (const c of sys.checks) if (c.type === "judgment") questions.push(c.test);
  for (const x of r.decisions) {
    const cs = x.d.checks ?? [];
    if (x.status === "applies") {
      verifyAll(cs, (c, why) => misses.push({ title: `${sys.name}: ${checkLine(c)}`, why }));
      for (const c of cs) if (c.type === "judgment") questions.push(c.test);
    } else if (x.status === "check") {
      verifyAll(cs, (_c, why) => questions.push(`${ifScope(x.because)} If so, ${/^\d/.test(why) ? `it's ${why}` : `it ${why}`}.`));
    }
  }
  if (sys.human_touch.length) {
    const n = (needs ?? []).filter((x) => x.item?.trim()).length;
    if (!n) misses.push({ title: `${sys.name}: What I need from you`, why: "needs_from_you is empty: list what only the user can add, each with where it goes" });
    else if (n > MAX_NEEDS) misses.push({ title: `${sys.name}: What I need from you`, why: `${n} items (at most ${MAX_NEEDS})` });
  }
  return { misses, questions: [...new Set(questions)] };
}

// ---------- the dry run ----------

// A fictional account for a dry run when the user names none: every attribute the System depends on, set
// to the less common value, so adaptations show.
export function fixtureAccount(sys: SystemSpec): Account {
  const signals: Record<string, string> = {};
  for (const d of sys.decisions) for (const [k, v] of Object.entries(d.applies_when.attributes ?? {})) if (!signals[k]) signals[k] = /^high$/i.test(v) ? "low" : /^low$/i.test(v) ? "high" : `not ${v}`;
  const at = new Date().toISOString();
  return { slug: "fixture-brightline", name: "Brightline Dental (fictional)", brief: "A fictional three-location dental group used for dry runs.", signals, owner: "persona", source: "manual", createdAt: at, updatedAt: at };
}

export function dryRunText(ws: Workspace, sys: SystemSpec, account: Account, taskTypes = sys.trigger.task_types): { text: string; resolved: Resolved } {
  const r = resolveSystem(ws, sys, { account, taskTypes });
  const n = (s: DecisionState["status"]) => r.decisions.filter((x) => x.status === s).length;
  const out = [
    `Dry run: ${sys.name} for ${account.name}`,
    `Diagnosis: ${r.diagnosis}`,
    `Decisions: ${n("applies")} apply · ${n("adapted")} adapt · ${n("check")} check · ${n("skip")} skip`,
    ...r.decisions.map((x) => `- ${STATUS[x.status]} · ${x.d.rule} (${x.because})${x.status === "adapted" && x.adapt ? `\n  Adapt: ${x.adapt}` : ""}`),
    ...(r.research.length ? ["Research:", ...r.research.map((x, i) => `${i + 1}. ${x.step}${x.depth ? ` (${x.depth})` : ""}: ${x.purpose}`)] : []),
    ...(r.ask.length ? ["Ask first:", ...r.ask.map((q) => `- ${q}`)] : []),
    `What I need from you (${r.needs.length}):`,
    ...r.needs.map((x) => `- ${x.slot} → ${x.goes_to}`),
  ];
  return { text: out.join("\n"), resolved: r };
}

// ---------- export: a SKILL.md bundle (Agent Skills format) ----------

// Agent Skills: name is lowercase letters, numbers and single hyphens (≤64); description ≤1024, says what and when.
export function skillName(sys: SystemSpec): string {
  const s = `${sys.name}-system`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return s.slice(0, 64).replace(/-$/, "") || "persona-system";
}
export function skillDescription(sys: SystemSpec): string {
  const when = [...sys.trigger.task_types.map((t) => typeLabel(t).toLowerCase()), ...sys.trigger.phrases].join(", ");
  return clip(`${sys.job.replace(/\s+/g, " ")} Use when asked for: ${when}.`, 1024);
}
export function exportSkill(sys: SystemSpec): Record<string, string> {
  const name = skillName(sys);
  const desc = skillDescription(sys).replace(/"/g, "'");
  const md = (title: string, lines: string[]) => [`# ${title}`, "", ...lines, ""].join("\n");
  const decisions = sys.decisions.map((d) => [
    `## ${d.rule}`,
    `- Why: ${d.why}`,
    `- Applies when: ${[...(d.applies_when.task_types ?? []).map(typeLabel), ...Object.entries(d.applies_when.attributes ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")} is ${v}`), d.applies_when.audience].filter(Boolean).join("; ")}`,
    `- If the reason doesn't hold: ${d.if_reason_absent}`,
    ...(d.checks?.length ? [`- Checks: ${d.checks.map(checkLine).join("; ")}`] : []),
    "",
  ].join("\n"));
  const files: Record<string, string> = {
    [`${name}/SKILL.md`]: [
      "---", `name: ${name}`, `description: "${desc}"`, "---", "",
      `# ${sys.name} (v${sys.version})`, "", `**Every time:** ${outcomeOf(sys)}`, "", `**Runs:** ${whenOf(sys).replace(/^When/, "when")}.`, "", sys.job, "",
      "## How it works", "", ...explainSystem(sys).steps.map((x, i) => `${i + 1}. **${x.label}**: ${x.line}`), "",
      "## Steps for the AI", "",
      `1. Load context: ${sys.context_to_load.join(", ")}.`,
      ...(sys.ask_first.length ? [`2. Ask first, only what you can't find: ${sys.ask_first.map((q) => q.question).join(" ")}`] : ["2. Ask nothing you can find yourself."]),
      "3. Research: follow [references/research.md](references/research.md), sized to the account's stage.",
      "4. Decide: for each decision in [references/decisions.md](references/decisions.md), say whether it applies, is adapted (and how), needs a check (what would decide it) or is skipped (why). Never drop one silently.",
      "5. Write to [references/structure.md](references/structure.md). Match the quality bar in [references/quality.md](references/quality.md), not the look.",
      `6. End with "What I need from you" (at most ${MAX_NEEDS} items, each saying where it goes): see [references/needs.md](references/needs.md).`,
      "",
    ].join("\n"),
    [`${name}/references/research.md`]: md("Research", sys.research.map((r, i) => `${i + 1}. **${r.step}**. Why: ${r.purpose}.${r.sources.length ? ` Sources: ${r.sources.join(", ")}.` : ""}${r.output ? ` Output: ${r.output}.` : ""}${r.depth ? ` Depth: ${r.depth}.` : ""}${r.depth_by_stage ? ` By stage: ${Object.entries(r.depth_by_stage).map(([k, v]) => `${k}: ${v}`).join("; ")}.` : ""}${r.skip_when ? ` Skip when: ${r.skip_when}.` : ""}`)),
    [`${name}/references/decisions.md`]: md("Decisions", decisions),
    [`${name}/references/structure.md`]: md("Structure", sys.structure.map((x, i) => `${i + 1}. **${x.section}**: ${x.purpose}. Must pass: ${x.test}.${x.length ? ` Length: ${x.length}.` : ""}`)),
    [`${name}/references/quality.md`]: md("Quality bar", [...sys.quality_bar.map((q) => `- ${q.text}`), ...(sys.checks.length ? ["", "## Checks", ...sys.checks.map((c) => `- ${checkLine(c)}`)] : []), ...(sys.style_reference ? ["", "## Style reference (match the quality, not the look)", sys.style_reference] : [])]),
    [`${name}/references/needs.md`]: md("What I need from you", sys.human_touch.map((h) => `- ${h.slot} (${h.kind}) → ${h.goes_to}`)),
    [`${name}/references/evals.md`]: md("Evals", sys.evals.map((e) => `## ${e.name}${e.negative ? " (negative: must not run)" : ""}\n- Input: ${e.input}\n${e.rubric.map((r) => `- [ ] ${r}`).join("\n")}\n`)),
  };
  return files;
}

export function exportZip(sys: SystemSpec): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(exportSkill(sys)).map(([k, v]) => [k, strToU8(v)])));
}

// ---------- seeding from the hand-written playbook ----------

// Each rule line in a section, numbered so the migration can prove none were lost: "S2.R5".
export function ruleLines(section: Item, n: number): { id: string; text: string }[] {
  const lines = section.body.split("\n").map((l) => l.trim()).filter((l) => l && !/^#{1,6}\s/.test(l) && !/^[-=*_]{3,}$/.test(l));
  const out: { id: string; text: string }[] = [];
  for (const l of lines) {
    const t = l.replace(/^([-*•]|\d+[.)])\s+/, "").trim();
    if (t.split(/\s+/).length < 3 || /:$/.test(t)) continue;
    out.push({ id: `S${n}.R${out.length + 1}`, text: t });
  }
  return out;
}
// Hand-written sections the migration converts (team playbook text, not already a System's reference).
export function playbookSections(ws: Workspace): Item[] {
  return ws.items.filter((i) => i.scope === "team" && ["profile_section", "skill", "system"].includes(i.type) && !i.readOnly && i.body.trim() && i.status === "active" && (!i.sample || ws.config.demoMode));
}
// Every element's provenance in one set.
export function fromIds(sys: SystemSpec): Set<string> {
  return new Set([
    ...sys.decisions.flatMap((d) => d.from ?? []), ...sys.research.flatMap((r) => r.from ?? []), ...sys.structure.flatMap((s) => s.from ?? []),
    ...sys.quality_bar.flatMap((q) => q.from ?? []), ...sys.human_touch.flatMap((h) => h.from ?? []), ...sys.ask_first.flatMap((q) => q.from ?? []),
  ]);
}
// Before/after: the rule lines of the given sections that no element of the Systems carries (have = their from ids).
export function lostRules(ws: Workspace, have: Set<string>, sectionIds: string[]): { id: string; text: string }[] {
  const sections = playbookSections(ws);
  const lost: { id: string; text: string }[] = [];
  for (const id of sectionIds) {
    const i = sections.findIndex((s) => s.id === id);
    if (i < 0) continue;
    for (const r of ruleLines(sections[i], i + 1)) if (!have.has(r.id)) lost.push(r);
  }
  return lost;
}

export const scopeLabel = (ws: Workspace, scope: Scope) => scope === "team" ? "Team" : scope === "me" ? "You" : ws.accounts.find((a) => `account:${a.slug}` === scope)?.name ?? scope;
export { classifyTask, SPEC_TYPES };
