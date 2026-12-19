// 3.1 The pre-send check: does this draft break a lesson the team already learned?
// Rule-based and explainable: each check reads one kind of lesson ("under 90 words", "never use
// exclamation marks", "price before the timeline", "price on page 1", "end with one ask"...) and says
// why the draft breaks it. Lessons it can't read are left to the AI, which reports its own misses.
import type { Workspace, Item, Run, RuleSpec } from "./types";
import { contentWords, norm, sameRule } from "./brain";
import { cleanBody, sentences, TOPICS } from "./learn";
import { canSee } from "./context";
import { specOf, fit, looksLike, verify, verifiable, rank, type RuleCtx } from "./specs";
import { ifScope } from "./audience";

export type Miss = { id: string; title: string; why: string };
// A judgment check: never flagged by keyword match; the AI is asked.
export type Question = { id: string; title: string; test: string };

const live = (l: Item) => l.type === "lesson" && (l.status === "active" || l.status === "trial");

// ---------- reading a draft ----------

// body: without subject, greeting, sign-off and quoted history (word limits count this); raw: as written (shape test).
type Draft = { body: string; raw: string; sents: string[]; words: number; paras: string[] };
function read(text: string): Draft {
  const { body } = cleanBody(text);
  return { body, raw: text, sents: sentences(body), words: body.split(/\s+/).filter((w) => /\w/.test(w)).length, paras: body.split(/\n\s*\n/).filter((p) => p.trim()) };
}

const GENERIC = new Set(["line", "lines", "section", "part", "bit", "thing", "detail", "details", "draft", "email", "proposal", "doc"].map((w) => w.replace(/s$/, "")));
const clean = (x: string) => x.replace(/[.,;:!]+$/, "").replace(/^(the|a|an|their|our|your|any|one)\s+/i, "").trim();

// Which sentences mention X? A known topic (price, timeline, proof...) by its pattern; anything else
// when every meaningful word of X is in the sentence. undefined = X can't be recognised in text.
function finder(x: string): ((s: string) => boolean) | undefined {
  const phrase = clean(x);
  const topic = TOPICS.find(([re, name]) => name === phrase.toLowerCase() || re.test(phrase));
  if (topic) return (s) => topic[0].test(s);
  const want = contentWords(phrase).filter((w) => !GENERIC.has(w));
  if (!want.length || want.length > 4) return undefined;
  return (s) => { const have = new Set(contentWords(s)); return want.every((w) => have.has(w)); };
}
const where = (d: Draft, find: (s: string) => boolean) => d.sents.map((s, i) => (find(s) ? i : -1)).filter((i) => i >= 0);
const label = (x: string) => clean(x).toLowerCase();
const quoteIn = (t: string) => t.match(/["“'‘]([^"”'’]{2,60})["”'’]/)?.[1];
const has = (body: string, phrase: string) => new RegExp(`(^|[^a-z0-9])${phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(body.toLowerCase());

// One lesson against one draft, from the rule's own words: why it breaks it, or undefined (follows it,
// or can't tell). Used only for old lessons with no spec yet (check type "rule_text").
export function breaks(title: string, d: Draft): string | undefined {
  const t = title.trim().replace(/\.$/, "");
  const low = t.toLowerCase();
  const neg = /^(never|don'?t|do not|no|avoid|skip|stop|cut|drop|remove)\b/.test(low) || /\b(never|don'?t|do not|avoid)\b/.test(low);

  // Length: "under 90 words", "90 words or less", "one page".
  const lim = low.match(/\b(?:under|below|less than|fewer than|no more than|at most|max(?:imum)?|within|up to)\s+(\d+)\s+words?\b/) ?? low.match(/\b(\d+)\s+words?\s+(?:or less|or fewer|max(?:imum)?)\b/);
  if (lim) { const n = Number(lim[1]); return d.words > n ? `${d.words} words (limit ${n})` : undefined; }
  if (/\b(one|1|single)[- ]page\b|\bto (one|1|a single) page\b/.test(low) && !/page (1|one)\b/.test(low)) return d.words > 550 ? `about ${Math.ceil(d.words / 500)} pages` : undefined;
  if (/\bopen(er|ing)?\b.*\bshort\b|\bshort\b.*\bopen(er|ing)\b/.test(low)) { const n = d.sents[0]?.split(/\s+/).length ?? 0; return n > 20 ? `opener is ${n} words` : undefined; }
  if (/\bone (ask|question|cta|call to action)\b|\bonly one (ask|question)\b|\bsingle (ask|cta)\b/.test(low)) { const q = d.sents.filter((s) => s.includes("?")).length; return q > 1 ? `${q} questions` : undefined; }

  // Things never to do.
  if (neg) {
    if (/exclamation/.test(low)) { const n = (d.body.match(/!/g) ?? []).length; return n ? `${n} exclamation mark${n > 1 ? "s" : ""}` : undefined; }
    if (/bullet/.test(low)) { const n = d.body.split("\n").filter((l) => /^\s*[-*•]\s+/.test(l)).length; return n ? `${n} bullet${n > 1 ? "s" : ""}` : undefined; }
    if (/emoji/.test(low)) return /\p{Extended_Pictographic}/u.test(d.body) ? "has an emoji" : undefined;
    const q = quoteIn(t);
    if (q) return has(d.body, q) ? `says "${q}"` : undefined;
    const word = low.match(/\bthe words?\s+([a-z][\w-]*)/)?.[1];
    if (word) return has(d.body, word) ? `says "${word}"` : undefined;
    const x = low.match(/^(?:never|don'?t|do not|avoid|cut|drop|remove|skip|no)\s+(?:mention(?:ing)?|talk(?:ing)? about|include|including|lead with|open with|use|using|promise|offer|guarantee|claim|quote)?\s*(.+)$/)?.[1];
    if (x && clean(x).split(/\s+/).length <= 4) {
      const f = finder(x);
      const at = f ? where(d, f) : [];
      return at.length ? `mentions ${label(x)}` : undefined;
    }
    return undefined;
  }

  // Order: "price before the timeline" (or after).
  const ord = t.match(/^(?:put|lead with|show|state|give|mention|place|bring)?\s*(.+?),?\s+(before|after|above|below|ahead of)\s+(.+)$/i);
  if (ord) {
    const [, x, rel, y] = ord;
    const fx = finder(x), fy = finder(y);
    if (fx && fy) {
      const ax = where(d, fx), ay = where(d, fy);
      if (!ax.length || !ay.length) return undefined;
      const first = /before|above|ahead/.test(rel.toLowerCase());
      if (first ? ax[0] > ay[0] : ax[0] < ay[0]) return `${label(x)} comes ${first ? "after" : "before"} ${label(y)}`;
    }
    return undefined;
  }

  // Position: "price on page 1", "lead with X", "X earlier", "end with one ask".
  const start = t.match(/^(?:lead|open|start|begin)\s+with\s+(.+)$/i)?.[1];
  const page = t.match(/^(?:put|show|state|keep|have)?\s*(.+?)\s+(?:on|in)\s+(page\s*(?:1|one)|the first (?:page|paragraph|line|sentence))\b/i);
  const early = t.match(/^(?:put|show|state|move|bring|mention)\s+(.+?)\s+(earlier|up front|upfront|early|near the top|at the top|first)$/i);
  const end = t.match(/^(?:end|close|finish|sign off)\s+with\s+(.+)$/i)?.[1];
  const pos = start ? { x: start, n: 2, what: "the opening" } : page ? { x: page[1], ...(/page/i.test(page[2]) ? { words: 400, what: "page 1" } : /paragraph/i.test(page[2]) ? { para: true, what: "the first paragraph" } : { n: 1, what: "the first line" }) }
    : early ? { x: early[1], frac: 1 / 3, what: "the first third" } : undefined;
  if (pos) {
    const f = finder(pos.x);
    if (!f) return undefined;
    const at = where(d, f);
    const name = label(pos.x);
    if (!at.length) return `no ${name} in the draft`;
    if ("n" in pos && pos.n !== undefined && at[0] >= pos.n) return `${name} isn't in ${pos.what}`;
    if ("words" in pos && pos.words !== undefined) {
      const before = d.sents.slice(0, at[0]).join(" ").split(/\s+/).length;
      if (before > pos.words) return `${name} is on page ${Math.floor(before / 500) + 1}`;
    }
    if ("para" in pos && pos.para && d.paras.length && !f(d.paras[0])) return `${name} isn't in ${pos.what}`;
    if ("frac" in pos && pos.frac !== undefined && d.sents.length >= 3 && at[0] >= Math.ceil(d.sents.length * pos.frac)) return `${name} is in sentence ${at[0] + 1} of ${d.sents.length}`;
    return undefined;
  }
  if (end) {
    const f = finder(end);
    if (!f) return undefined;
    const at = where(d, f);
    return !at.length || at[at.length - 1] < d.sents.length - 2 ? `doesn't end with ${label(end)}` : undefined;
  }

  // Must include: "Include case studies", "Always mention their delivery partner".
  const inc = t.match(/^(?:always\s+)?(?:include|mention|add|name|show)\s+(.+)$/i)?.[1];
  if (inc && !/\bwhen\b|\bif\b/i.test(inc)) {
    const q = quoteIn(inc);
    if (q) return has(d.body, q) ? undefined : `no "${q}"`;
    const f = finder(inc);
    if (!f) return undefined;
    return where(d, f).length ? undefined : `no ${label(inc)}`;
  }
  return undefined;
}

// The AI's own report ("lessons this draft doesn't follow"), matched to the lessons it had.
function fromAI(lessons: Item[], ai: { lesson: string; why?: string }[] = []): Miss[] {
  return ai.filter((m) => m.lesson?.trim()).map((m) => {
    const l = lessons.find((x) => sameRule(x.title, m.lesson));
    return { id: l?.id ?? "", title: l?.title ?? m.lesson.trim(), why: (m.why ?? "").trim().slice(0, 140) || "the AI says the draft doesn't follow it" };
  });
}

// Run every rule that applies: applies_when matches (task type, account or segment, audience), the draft
// looks like that kind of thing, and the task isn't in never_applies_to. Server checks run here; judgment
// checks come back as questions for the AI.
export function check(ws: Workspace, lessons: Item[], text: string, ctx: RuleCtx, ai?: { lesson: string; why?: string }[]): { misses: Miss[]; questions: Question[] } {
  const d = read(text ?? "");
  const out: Miss[] = [];
  const questions: Question[] = [];
  if (d.body.trim()) {
    const rated = lessons.map((l) => ({ l, spec: specOf(ws, l) }))
      .map((x) => ({ ...x, f: fit(x.spec, { ...ctx, text: [ctx.text, d.body].filter(Boolean).join("\n") }) }))
      .filter(({ spec }) => looksLike(spec, d.raw, d.words));
    const on = rated.filter((x) => x.f.fit === "yes");
    // Scope Persona can't tell (audience or stage unknown): a failing check becomes a question, never a banner.
    // "Is this for gym owners? If so, it's 141 words (limit 80)."
    for (const { l, spec, f } of rated.filter((x) => x.f.fit === "maybe")) {
      const why = runChecks(l, spec, d, true);
      if (why) questions.push({ id: l.id, title: l.title, test: `${ifScope(f.why)} If so, ${because(why)}.` });
    }
    // Two word limits: the most specific rule wins (account > segment > team), then the newer one.
    const limits = on.filter(({ spec }) => spec.checks.some((c) => c.type === "word_limit"))
      .sort((a, b) => rank(b.l, b.spec) - rank(a.l, a.spec) || b.l.createdAt.localeCompare(a.l.createdAt));
    const limitFrom = limits[0]?.l.id;
    for (const { l, spec } of on) {
      const why = runChecks(l, spec, d, l.id === limitFrom || !limits.length);
      if (why) out.push({ id: l.id, title: l.title, why });
      for (const c of spec.checks) if (c.type === "judgment") questions.push({ id: l.id, title: l.title, test: c.test });
    }
  }
  for (const m of fromAI(lessons, ai)) if (!out.some((x) => (m.id && x.id === m.id) || sameRule(x.title, m.title))) out.push(m);
  return { misses: out, questions };
}

// "141 words (limit 80)" -> "it's 141 words (limit 80)"; 'says "calendar"' -> 'it says "calendar"'.
const because = (why: string) => /^\d/.test(why) ? `it's ${why}` : /^(says|no )/.test(why) ? `it ${why.startsWith("no ") ? `has ${why}` : why}` : why;

function runChecks(l: Item, spec: RuleSpec, d: Draft, withLimit: boolean): string | undefined {
  for (const c of spec.checks) {
    if (c.type === "word_limit" && !withLimit) continue;
    const why = c.type === "rule_text" ? breaks(l.title, d) : verifiable(c) ? verify(c, d.body, d.words) : undefined;
    if (why) return why;
  }
  return undefined;
}

function ctxFor(ws: Workspace, run: Run): RuleCtx {
  const a = run.account ? ws.accounts.find((x) => x.slug === run.account) : undefined;
  return { taskTypes: run.taskType && run.taskType !== "unclear" ? [run.taskType] : [], account: a ? { slug: a.slug, name: a.name, group: a.group, brief: a.brief, kind: a.kind } : undefined, text: run.task, audience: run.audience, stage: run.stage };
}

// After a draft: the lessons that were in this run's context.
export function checkRun(ws: Workspace, run: Run | undefined, draft: string | undefined, ai?: { lesson: string; why?: string }[]): Miss[] {
  return checkRunFull(ws, run, draft, ai).misses;
}
export function checkRunFull(ws: Workspace, run: Run | undefined, draft: string | undefined, ai?: { lesson: string; why?: string }[]): { misses: Miss[]; questions: Question[] } {
  if (!run) return { misses: [], questions: [] };
  const ids = new Set([...run.used.filter((u) => u.type === "lesson").map((u) => u.id), ...(run.maybe ?? [])]);
  const lessons = ws.items.filter((i) => ids.has(i.id) && live(i));
  return check(ws, lessons, draft ?? "", ctxFor(ws, run), ai);
}

// A draft someone wrote by hand (the extension's Check): the lessons this person would get for an email.
export function checkText(ws: Workspace, user: string, text: string, account?: string): Miss[] {
  const lessons = ws.items.filter((i) => live(i) && canSee(ws, i, user, account));
  const a = account ? ws.accounts.find((x) => x.slug === account) : undefined;
  return check(ws, lessons, text, { taskTypes: ["cold_email", "email"], account: a ? { slug: a.slug, name: a.name, group: a.group, brief: a.brief, kind: a.kind } : undefined }).misses;
}

// v10 check_before_send: the lessons this person would get for the System's kind of job, scoped by applies_when.
export function checkForSystem(ws: Workspace, user: string, text: string, taskTypes: string[], account?: string): Miss[] {
  const lessons = ws.items.filter((i) => live(i) && canSee(ws, i, user, account));
  const a = account ? ws.accounts.find((x) => x.slug === account) : undefined;
  return check(ws, lessons, text, { taskTypes, account: a ? { slug: a.slug, name: a.name, group: a.group, brief: a.brief, kind: a.kind } : undefined }).misses;
}

// "Breaks 1 lesson: price on page 1. Fix?"
export function short(title: string): string {
  const s = title.trim().replace(/\.$/, "").replace(/^(put|keep|always|make sure to|make sure|remember to)\s+/i, "").replace(/^(the)\s+/i, "");
  return /^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
}
export function missesLine(m: Miss[]): string | undefined {
  if (!m.length) return undefined;
  return `Breaks ${m.length} lesson${m.length > 1 ? "s" : ""}: ${m.slice(0, 3).map((x) => short(x.title)).join("; ")}${m.length > 3 ? `; +${m.length - 3}` : ""}. Fix?`;
}
// What Fix asks the AI to do.
export function fixPrompt(runId: string, m: Miss[]): string {
  return [
    "Fix the draft so it follows these Persona lessons:",
    ...m.map((x) => `- ${x.title} (now: ${x.why})`),
    `Change only what these need. Then show the new draft and call review_output again with run_id "${runId}", fixed: true and the new draft.`,
  ].join("\n");
}

export const _test = { read, norm };
