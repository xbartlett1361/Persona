// Hidden rule specs. A lesson is one plain line for the user; behind it a spec says where it applies,
// why, how it's checked, and two examples it must get right. get_context, the pre-send check and the
// vault all read it. Lessons saved before specs existed get a narrow guess until "Tidy my rules" runs.
import type { Item, RuleCheck, RuleSpec, Workspace } from "./types";
import { TASK_TYPES, NON_CLIENT, classifyTask, shortLabel } from "./routing";
import { contentWords, stem } from "./brain";
import { audienceFit, inferStage, OUTREACH, STAGE_LABEL, STAGES, type Stage } from "./audience";

export const PRECEDENCE = "account > segment > team; newer beats older on the same scope";
export const SPEC_TYPES = [...Object.keys(TASK_TYPES), "any"];
const emailish = (t: string) => t === "email" || t === "cold_email";

// ---------- task types in plain words ----------

const ALIAS: [RegExp, string][] = [
  [/\b(dms?|direct messages?|inbound messages?|replies|reply)\b/, "email"],
  [/\b(build[ _-]?prompts?|prompts? for|claude code|system prompts?|agent prompts?)\b/, "build_prompt"],
  [/\b(code|coding|programming|scripts? \(code\))\b/, "code"],
  [/\b(internal|meeting notes|memo|sop|runbook)\b/, "internal_doc"],
  [/\b(school|class|course|essays?|homework|assignments?)\b/, "school"],
  [/\b(personal|private)\b/, "personal"],
  [/^other$/, "other"],
];
// "build prompt" -> build_prompt, "proposals" -> proposal, "cold emails" -> cold_email. undefined if unknown.
export function toType(s: string): string | undefined {
  const raw = s.trim().toLowerCase();
  const k = raw.replace(/[\s-]+/g, "_").replace(/s$/, "");
  if (k === "any" || TASK_TYPES[k]) return k;
  if (TASK_TYPES[raw.replace(/[\s-]+/g, "_")]) return raw.replace(/[\s-]+/g, "_");
  for (const [re, t] of ALIAS) if (re.test(raw)) return t;
  return classifyTask(raw)[0];
}

// ---------- reading and checking text ----------

export const wordCount = (text: string) => text.split(/\s+/).filter((w) => /\w/.test(w)).length;
// A pattern is literal alternatives ("calendar|cal.com"), never a regex: safe to run on any draft.
export const alternatives = (pattern: string) => pattern.split("|").map((x) => x.trim()).filter(Boolean).slice(0, 20);
const hasPhrase = (text: string, phrase: string) =>
  new RegExp(`(^|[^a-z0-9])${phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(text.toLowerCase());
export const verifiable = (c: RuleCheck) => c.type === "word_limit" || c.type === "must_not_include" || c.type === "must_include";

// One server-verifiable check against a text: why it fails, or undefined.
export function verify(c: RuleCheck, text: string, words = wordCount(text)): string | undefined {
  if (c.type === "word_limit") return words > c.max ? `${words} words (limit ${c.max})` : undefined;
  if (c.type === "must_not_include") {
    const hit = alternatives(c.pattern).find((p) => (/^\W+$/.test(p) ? text.includes(p) : hasPhrase(text, p)));
    return hit ? (hit === "!" ? `${(text.match(/!/g) ?? []).length} exclamation mark(s)` : `says "${hit}"`) : undefined;
  }
  if (c.type === "must_include") return alternatives(c.pattern).some((p) => hasPhrase(text, p)) ? undefined : `no "${alternatives(c.pattern)[0]}"`;
  return undefined;
}

// Does the draft look like the kind of thing the rule is about? An email rule needs email shape:
// a greeting or a sign-off, and under ~300 words. Other rules: no shape test.
export function looksLike(spec: RuleSpec, body: string, words = wordCount(body)): boolean {
  const types = spec.applies_when.task_types;
  const email = /email/i.test(spec.applies_when.channel ?? "") || (types.length > 0 && types.every(emailish));
  if (!email) return true;
  if (words > 300) return false;
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const greet = /^(hi|hey|hello|dear|hiya|morning|good (morning|afternoon|evening))\b|^[A-Z][a-z]+( [A-Z][a-z]+)?,$/i.test(lines[0] ?? "");
  const sign = lines.slice(-4).some((l) => /^(best|thanks|thank you|cheers|regards|warmly|talk soon|speak soon|all the best|sincerely|yours)\b|^[-–—]\s*\w+/i.test(l));
  return greet || sign;
}

// ---------- does a rule apply here? ----------

export type RuleCtx = {
  taskTypes: string[];
  account?: { slug: string; name: string; group?: string; brief?: string; kind?: string };
  text?: string; // the task and/or the draft: audience words are looked for here
  audience?: string; // who the run is for, passed or read from the task ("agency founders")
  stage?: Stage; // outreach only: first_touch, follow_up or reply
};
export type Fit = { fit: "yes" | "maybe" | "no"; why: string };

const PEOPLE = new Set(["owner", "people", "person", "team", "client", "customer", "buyer", "prospect", "lead", "user", "folk", "contact", "company", "business"].map(stem));
const audienceWords = (a: string) => contentWords(a).map(stem).filter((w) => !PEOPLE.has(w) && w.length > 2);
const norm = (s: string) => s.toLowerCase().replace(/^(account|segment|group|project)\s*:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();

function placeHit(spec: RuleSpec, ctx: RuleCtx): boolean {
  const { audience, accounts_or_segments: where = [] } = spec.applies_when;
  const a = ctx.account;
  if (a && where.some((w) => { const n = norm(w); return !!n && (n === norm(a.name) || n === norm(a.slug) || (!!a.group && (n === norm(a.group) || norm(a.group).includes(n)))); })) return true;
  const hay = new Set(contentWords([ctx.text, a?.name, a?.group, a?.brief].filter(Boolean).join(" ")).map(stem));
  const want = [...audienceWords(audience ?? ""), ...where.flatMap((w) => audienceWords(norm(w)))];
  return want.some((w) => hay.has(w));
}

const REPLIES = /\b(repl(?:y|ies|ying)|respond(?:ing)?|inbound|dms?|direct messages?|ask(?:s|ed|ing)?\b|who (?:dm|message|messages|write|writes|wrote|email|emails|emailed|reach(?:es)? out))/i;
export const forReplies = (spec: RuleSpec) => REPLIES.test(`${spec.applies_when.audience ?? ""} ${spec.applies_when.channel ?? ""}`);
// The stages a rule is for: written in its spec, or "reply" for a rule about people who wrote first.
export const stagesOf = (spec: RuleSpec): string[] | undefined => (spec.applies_when.stage?.length ? spec.applies_when.stage : forReplies(spec) ? ["reply"] : undefined);
const stageWords = (st: string[]) => st.map((x) => STAGE_LABEL[x as Stage] ?? x).join(" or ");

// A rule never fires on its own does_not_fire_on situations. At check time the run's task type and stage
// are compared with each example: "a first cold email" keeps a follow-up rule off every first touch.
export function excludedBy(spec: RuleSpec, ctx: RuleCtx): string | undefined {
  const main = ctx.taskTypes.find((t) => t && t !== "unclear");
  if (!main || !ctx.stage) return undefined;
  for (const c of cases(spec.examples.does_not_fire_on)) {
    const types = classifyTask(c);
    if (!types.includes(main)) continue;
    if (inferStage(c, types, true) === ctx.stage) return c;
  }
  return undefined;
}

export function fit(spec: RuleSpec, ctx: RuleCtx): Fit {
  const tt = ctx.taskTypes.filter((t) => t && t !== "unclear");
  const types = spec.applies_when.task_types;
  const never = new Set(spec.never_applies_to);
  if (tt.length) {
    const blocked = tt.find((t) => never.has(t));
    if (blocked) return { fit: "no", why: `never for ${shortLabel(blocked)}` };
    // An email rule covers cold emails (they're emails); a cold-email rule doesn't cover every reply. An email
    // rule for replies to people who wrote first ("founders who DM asking for advice") isn't for a cold first touch.
    const ok = types.includes("any") || tt.some((t) => types.includes(t) || (t === "cold_email" && types.includes("email") && !forReplies(spec)));
    if (!ok) return { fit: "no", why: `for ${types.map(shortLabel).join(", ")}; task is ${shortLabel(tt[0])}` };
  } else if (types.length && !types.includes("any")) {
    return { fit: "no", why: "task type unclear" };
  }
  const ex = excludedBy(spec, ctx);
  if (ex) return { fit: "no", why: `its spec says it doesn't fire on "${ex}"` };
  // Stage: a follow-up rule stays off a first touch; unknown stage makes it a question, not a banner.
  const want = stagesOf(spec);
  if (want && (tt.some((t) => OUTREACH.has(t)) || !tt.length)) {
    if (ctx.stage && !want.includes(ctx.stage)) return { fit: "no", why: `for ${stageWords(want)}; this is ${STAGE_LABEL[ctx.stage]}` };
    if (!ctx.stage) return { fit: "maybe", why: `applies only if this is ${stageWords(want)}` };
  }
  // Audience: known and different -> not loaded; unknown -> a question ("applies only if the audience is gym owners").
  const aud = spec.applies_when.audience?.trim();
  const limited = !!aud || !!spec.applies_when.accounts_or_segments?.length;
  if (limited) {
    if (aud && !forReplies(spec)) {
      const f = audienceFit(aud, ctx.audience);
      if (f === "yes") return { fit: "yes", why: "" };
      if (f === "no" && !placeHitAccount(spec, ctx)) return { fit: "no", why: `for ${aud}; this is for ${ctx.audience}` };
    }
    if (!placeHit(spec, ctx)) return { fit: "maybe", why: aud ? `applies only if the audience is ${aud}` : `for ${appliesTo(spec, { short: true })}` };
  }
  return { fit: "yes", why: "" };
}

// The rule names this account or its segment outright.
function placeHitAccount(spec: RuleSpec, ctx: RuleCtx): boolean {
  const a = ctx.account;
  return !!a && (spec.applies_when.accounts_or_segments ?? []).some((w) => { const n = norm(w); return !!n && (n === norm(a.name) || n === norm(a.slug) || (!!a.group && n === norm(a.group))); });
}

// ---------- the guess for a lesson with no spec yet (narrow by default) ----------

const LIMIT = /\b(?:under|below|less than|fewer than|no more than|at most|max(?:imum)?|within|up to)\s+(\d+)\s+words?\b|\b(\d+)\s+words?\s+(?:or less|or fewer|max(?:imum)?)\b/i;
const AUDIENCE = /\b(?:e-?mails?|proposals?|messages?|outreach|decks?|notes?|posts?|ads?|scripts?)\s+(?:to|for)\s+([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2}?)(?=\s+(?:under|in|with|about|that|who|should|must|is|are|at|on|before|after|short|shorter|brief|simple|concise|clear|tight|casual|formal|friendly|plain|warm|specific|focused)\b|[,.;:]|$)/i;

export function deriveSpec(ws: Workspace, l: Item): RuleSpec {
  const title = l.title.trim();
  const low = title.toLowerCase();
  const account = l.scope.startsWith("account:") ? l.scope.slice(8) : l.account;
  const place = account ? ws.accounts.find((a) => a.slug === account) : undefined;
  const project = place?.kind === "project";
  const named = [...new Set([...(l.tasks ?? []), ...classifyTask(title)])];
  const types = named.length ? named : ["any"];
  const checks: RuleCheck[] = [];
  const lim = title.match(LIMIT);
  if (lim) checks.push({ type: "word_limit", max: Number(lim[1] ?? lim[2]) });
  const neg = /^(never|don'?t|do not|no|avoid)\b/.test(low);
  const quote = title.match(/["“'‘]([^"”'’]{2,60})["”'’]/)?.[1];
  if (neg && /exclamation/.test(low)) checks.push({ type: "must_not_include", pattern: "!" });
  else if (neg && quote) checks.push({ type: "must_not_include", pattern: quote });
  if (!checks.length) checks.push({ type: "rule_text" });
  // "to gym owners" is an audience; "to two pages" or "to 90 words" is a length.
  const who = named.length ? title.match(AUDIENCE)?.[1]?.trim() : undefined;
  const audience = who && !/^(\d|one|two|three|four|five|six|seven|eight|nine|ten|a|an|the|half)\b/i.test(who) && !/\b(pages?|words?|lines?|sentences?|paragraphs?|minutes?|slides?|bullets?|points?)\b/i.test(who) ? who : undefined;
  return {
    why: "",
    applies_when: { task_types: types, ...(audience ? { audience } : {}), ...(place ? { accounts_or_segments: [`${project ? "project" : "account"}: ${place.name}`] } : {}) },
    // Narrow by default: a client rule never reaches prompts, code, internal docs, school or personal work.
    never_applies_to: project ? [] : [...NON_CLIENT].filter((t) => !named.includes(t) && t !== "other"),
    checks, strength: l.status === "trial" ? "soft" : "default",
    examples: { fires_on: "", does_not_fire_on: "" },
    derived: true,
  };
}

export const specOf = (ws: Workspace, l: Item): RuleSpec => l.spec ?? deriveSpec(ws, l);

// ---------- writing a spec: checks and the self-test ----------

export type SpecInput = {
  why?: string;
  applies_when?: { task_types?: string[]; audience?: string; accounts_or_segments?: string[]; channel?: string; stage?: string[] | string };
  never_applies_to?: string[];
  checks?: { type: string; max?: number; pattern?: string; test?: string }[];
  strength?: string;
  bends_when?: string;
  examples?: { fires_on?: string; does_not_fire_on?: string };
};

const cases = (s: string) => s.split(/;|\n/).map((x) => x.trim()).filter(Boolean);

// Run the rule on one example the way the pre-send check would (the example stands in for task and draft).
export function firesOn(spec: RuleSpec, example: string): string | undefined {
  const tt = classifyTask(example);
  const f = fit(spec, { taskTypes: tt, text: example, stage: inferStage(example, tt) });
  if (f.fit !== "yes") return undefined;
  for (const c of spec.checks) { const why = verify(c, example); if (why) return why; }
  return undefined;
}

// The self-test: the rule must not fire on its own "does not fire" examples.
export function selfTest(spec: RuleSpec): string | undefined {
  for (const c of cases(spec.examples.does_not_fire_on)) {
    const why = firesOn(spec, c);
    if (why) return `spec.examples.does_not_fire_on: its check fires on its own example ("${c.slice(0, 80)}": ${why}). Narrow applies_when or add to never_applies_to`;
  }
  return undefined;
}

// AIs send specs in many shapes: the whole spec as a JSON string, applies_when as a sentence ("cold emails to
// agency founders"), task_types as one string, or task_types and audience at the top level. Read them all.
const asList = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : typeof v === "string" && v.trim() ? v.split(/[,;|]/).map((x) => x.trim()).filter(Boolean) : [];
export function normalizeSpec(input: unknown): SpecInput | undefined {
  let x: unknown = input;
  if (typeof x === "string") { try { x = JSON.parse(x); } catch { return undefined; } }
  if (!x || typeof x !== "object") return undefined;
  const o = x as Record<string, unknown>;
  let aw: unknown = o.applies_when ?? o.appliesWhen ?? o.scope_of_rule ?? o.where;
  if (typeof aw === "string") {
    try { aw = JSON.parse(aw); } catch {
      const text = aw as string;
      const to = text.match(/\bto\s+(.+)$/i)?.[1]?.trim();
      aw = { task_types: classifyTask(text), ...(to ? { audience: to } : {}) };
    }
  }
  const a = (aw && typeof aw === "object" ? aw : {}) as Record<string, unknown>;
  const pick = (k: string) => a[k] ?? o[k];
  const out: SpecInput["applies_when"] = {
    task_types: asList(pick("task_types") ?? pick("taskTypes") ?? pick("task_type")),
    ...(typeof pick("audience") === "string" ? { audience: pick("audience") as string } : {}),
    accounts_or_segments: asList(pick("accounts_or_segments") ?? pick("accounts") ?? pick("segments")),
    ...(typeof pick("channel") === "string" ? { channel: pick("channel") as string } : {}),
    ...(asList(pick("stage") ?? pick("stages")).length ? { stage: asList(pick("stage") ?? pick("stages")) } : {}),
  };
  const any = out.task_types!.length || out.audience || out.accounts_or_segments!.length || out.channel;
  return { ...(o as SpecInput), never_applies_to: asList(o.never_applies_to), applies_when: any ? out : undefined };
}

// Validate and normalise what the AI wrote. Errors are plain sentences the AI can act on.
// runTypes: the task type of the run the lesson came from, used when applies_when names no task type.
export function parseSpec(given: SpecInput | string | undefined, opts: { source?: string; runTypes?: string[] } = {}): { spec?: RuleSpec; errors: string[] } {
  const errors: string[] = [];
  const input = normalizeSpec(given);
  const aw = input?.applies_when;
  if (!input) return { errors: [given === undefined ? 'spec: missing. Send the lesson\'s spec: why, applies_when, checks and examples, e.g. {why: "…", applies_when: {task_types: ["cold_email"]}, checks: [{type: "judgment", test: "…"}], examples: {fires_on: "…", does_not_fire_on: "…"}}.' : 'spec: couldn\'t be read. Send it as an object, e.g. {why: "…", applies_when: {task_types: ["cold_email"]}, checks: […], examples: {…}}.'] };
  if (!aw) return { errors: ['spec.applies_when: missing. Add where it applies, e.g. {task_types: ["cold_email"], audience: "gym owners"}; if you can\'t tell, use the task type of the run it came from, never everywhere.'] };
  // No task type named: the channel or audience may name one ("DMs", "cold emails"), else the run's own type.
  if (!aw.task_types?.length && !aw.accounts_or_segments?.length) {
    const guess = [...new Set([aw.channel, aw.audience].map((x) => x?.trim() ? toType(x) : undefined).filter((t): t is string => !!t && t !== "any"))];
    const run = (opts.runTypes ?? []).filter((t) => t && t !== "unclear");
    aw.task_types = guess.length ? guess : run;
  }
  const raw = (aw.task_types ?? []).map((t) => String(t));
  const types = [...new Set(raw.map(toType).filter((t): t is string => !!t))];
  const unknown = raw.filter((t) => !toType(t));
  if (unknown.length) errors.push(`spec.applies_when.task_types: unknown ${unknown.map((u) => `"${u}"`).join(", ")}. Use ${SPEC_TYPES.join(", ")}, e.g. ["cold_email"].`);
  const where = (aw.accounts_or_segments ?? []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
  const audience = aw.audience?.trim() || undefined;
  const stageIn = asList(aw.stage);
  const stages = [...new Set(stageIn.map((x) => x.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/^(first|cold)$/, "first_touch").replace(/^followup$/, "follow_up")).filter((x) => (STAGES as readonly string[]).includes(x)))];
  if (stageIn.length && stages.length < stageIn.length) errors.push(`spec.applies_when.stage: ${stageIn.map((x) => `"${x}"`).join(", ")} isn't a stage. Use ${STAGES.join(", ")}, e.g. ["follow_up"].`);
  if (!types.length && !where.length) errors.push(`spec.applies_when.task_types: missing (it had ${[aw.audience ? `audience "${aw.audience}"` : "", aw.channel ? `channel "${aw.channel}"` : ""].filter(Boolean).join(" and ") || "nothing"}). Add task types, e.g. ["cold_email"].`);
  const never = [...new Set((input.never_applies_to ?? []).map(toType).filter((t): t is string => !!t && t !== "any"))];
  if (types.includes("any") && !never.length && !where.length && !audience) errors.push('spec.applies_when.task_types: "any" is everywhere. Name the task types, e.g. ["cold_email", "email"], or add never_applies_to, e.g. ["build_prompt", "code", "school"].');
  const why = input.why?.trim();
  if (!why) errors.push('spec.why: missing. Add one line on why the rule exists, e.g. "Gym owners read on their phone between classes".');
  const checks: RuleCheck[] = [];
  for (const [i, c] of (input.checks ?? []).entries()) {
    if (c.type === "word_limit" && Number.isFinite(c.max) && c.max! > 0 && c.max! <= 20000) checks.push({ type: "word_limit", max: Math.round(c.max!) });
    else if ((c.type === "must_not_include" || c.type === "must_include") && c.pattern?.trim() && alternatives(c.pattern).length) checks.push({ type: c.type, pattern: alternatives(c.pattern.slice(0, 200)).join("|") });
    else if (c.type === "judgment" && c.test?.trim()) checks.push({ type: "judgment", test: c.test.trim().slice(0, 300) });
    else errors.push(`spec.checks[${i}]: ${JSON.stringify(c).slice(0, 60)} isn't valid. word_limit needs max, must_not_include and must_include need pattern, judgment needs test, e.g. {type: "word_limit", max: 80}.`);
  }
  if (!checks.length && !(input.checks ?? []).length) errors.push('spec.checks: missing. Add at least one, e.g. {type: "judgment", test: "Does it open with something true about them?"}.');
  const fires = input.examples?.fires_on?.trim(), not = input.examples?.does_not_fire_on?.trim();
  if (!fires) errors.push('spec.examples.fires_on: missing. Add a situation it fires on, e.g. "a first cold email to a gym owner".');
  if (!not) errors.push('spec.examples.does_not_fire_on: missing. Add situations it must not fire on, e.g. "a thank-you note".');
  if (errors.length) return { errors };
  const strength = input.strength === "hard" || input.strength === "soft" ? input.strength : "default";
  const spec: RuleSpec = {
    why: why!.slice(0, 300),
    applies_when: { task_types: types, ...(audience ? { audience: audience.slice(0, 80) } : {}), ...(stages.length ? { stage: stages } : {}), ...(where.length ? { accounts_or_segments: where } : {}), ...(aw.channel?.trim() ? { channel: aw.channel.trim().slice(0, 40) } : {}) },
    never_applies_to: never,
    checks, strength,
    ...(input.bends_when?.trim() ? { bends_when: input.bends_when.trim().slice(0, 300) } : {}),
    examples: { fires_on: fires!.slice(0, 400), does_not_fire_on: not!.slice(0, 400) },
    ...(opts.source ? { source: opts.source } : {}),
  };
  const failed = selfTest(spec);
  return failed ? { errors: [failed] } : { spec, errors: [] };
}

// ---------- plain words for people ----------

const plural = (t: string) => { const s = shortLabel(t); return /s$/.test(s) ? s : /(email|proposal|post|deck|one-pager|battlecard|call script|ad plan|launch plan|build prompt|internal doc|exec briefing)$/.test(s) ? `${s}s` : s; };

// "cold emails to gym owners" / "proposals · Acme" / "any client work"
export function appliesTo(spec: RuleSpec, opts: { short?: boolean } = {}): string {
  const types = spec.applies_when.task_types;
  const what = types.includes("any") ? (spec.never_applies_to.some((t) => NON_CLIENT.has(t)) ? "any client work" : "any work") : types.map(plural).join(", ");
  const who = spec.applies_when.audience ? ` to ${spec.applies_when.audience}` : "";
  const where = spec.applies_when.accounts_or_segments?.length ? ` · ${spec.applies_when.accounts_or_segments.map((w) => w.replace(/^(account|segment|project)\s*:\s*/i, "")).join(", ")}` : "";
  return opts.short ? `${what}${who}${where}`.trim() : `${what}${who}${where}`;
}

// What the server checks, in a few words: "≤80 words; never "calendar""
export function checkLine(c: RuleCheck): string {
  if (c.type === "word_limit") return `≤${c.max} words`;
  if (c.type === "must_not_include") return c.pattern === "!" ? "no exclamation marks" : `never ${alternatives(c.pattern).map((p) => `"${p}"`).join(" or ")}`;
  if (c.type === "must_include") return `includes ${alternatives(c.pattern).map((p) => `"${p}"`).join(" or ")}`;
  if (c.type === "judgment") return c.test;
  return "read from the rule's words";
}

// Rank for precedence: account > segment > team (and personal); newer wins a tie.
export function rank(l: Item, spec: RuleSpec): number {
  if (l.scope.startsWith("account:") || l.account || spec.applies_when.accounts_or_segments?.some((w) => /^(account|project)\s*:/i.test(w))) return 3;
  if (spec.applies_when.accounts_or_segments?.length || spec.applies_when.audience) return 2;
  return l.scope === "me" ? 1 : 0;
}
