// v10: Systems that run. Persona is the brain, not the engine: the user's own AI and scheduler run each
// System; Persona keeps the spec, the run history, the answers and what they taught. Pure logic here
// (no storage), so every rule below is unit-tested.
import type { SystemSpec, RunSpec, RunLands, SysNumber, SysSuppress, SystemRun, RunCard, CardChoice, LessonCandidate, Goal, GoalMetric, Workspace, Item, RuleSpec, Run } from "./types";
import { parseSpec } from "./specs";

export const NEVER_DEFAULTS = ["sends nothing outside, writes drafts only", "never stores pasted messages"];
export const MAX_CARDS = 5;
export const QUIET_AT = 3; // an unanswered item moves to "Still open" on its 3rd run
export const DROP_AT = 5; // and drops on its 5th, unless it's past a deadline
export const UNATTENDED_AFTER = 5; // runs in a row with at most one correction each
export const MISSED_AFTER_MS = 2 * 3600_000;
const LANDS: RunLands[] = ["report", "decisions", "drafts", "tasks"];
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const norm = (s: string) => s.toLowerCase().replace(/[\d.,%$]+/g, " ").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();

// ---------- the schedule: plain words → slots ----------
// "Mondays 8am", "weekdays 9:30am", "daily 14:00", "Sun and Wed at 11", "every Friday at noon", "on_request".
export type Slots = NonNullable<RunSpec["slots"]>;
export function parseSchedule(trigger: string): Slots | "on_request" | undefined {
  const t = trigger.toLowerCase().trim();
  if (!t || /on[_ ]request|when i ask|on demand|manual/.test(t)) return "on_request";
  let days: number[] = [];
  if (/weekday/.test(t)) days = [1, 2, 3, 4, 5];
  else if (/weekend/.test(t)) days = [0, 6];
  else if (/daily|every ?day|each day|every morning|every evening/.test(t)) days = [0, 1, 2, 3, 4, 5, 6];
  else {
    const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    for (const m of t.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/g)) { const d = names.indexOf(m[1]); if (!days.includes(d)) days.push(d); }
  }
  if (!days.length) return undefined;
  let hour = 9, minute = 0;
  const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d%])/);
  if (/\bnoon\b/.test(t)) hour = 12;
  else if (/\bmidnight\b/.test(t)) hour = 0;
  else if (tm) {
    hour = Number(tm[1]); minute = Number(tm[2] ?? 0);
    const ap = tm[3]?.[0];
    if (ap === "p" && hour < 12) hour += 12;
    if (ap === "a" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) return undefined;
  } else if (/morning/.test(t)) hour = 8;
  else if (/evening/.test(t)) hour = 18;
  return { days: days.sort(), hour, minute };
}

// The offset of a time zone at an instant, in ms (no tz library: Intl does it).
function offset(ms: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - ms;
}
function zoned(y: number, m: number, d: number, h: number, min: number, tz: string): number {
  const guess = Date.UTC(y, m, d, h, min);
  const first = guess - offset(guess, tz);
  return guess - offset(first, tz);
}
export function validTz(tz?: string): string {
  if (!tz) return "UTC";
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return "UTC"; }
}

// Every due time between two instants.
export function dueTimes(slots: Slots, tz: string, from: number, to: number): number[] {
  const z = validTz(tz);
  const out: number[] = [];
  for (let t = from - 86_400_000; t <= to + 86_400_000; t += 86_400_000) {
    const local = new Date(t + offset(t, z));
    const due = zoned(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), slots.hour, slots.minute, z);
    const dow = new Date(due + offset(due, z)).getUTCDay();
    if (slots.days.includes(dow) && due >= from && due <= to && !out.includes(due)) out.push(due);
  }
  return out.sort((a, b) => a - b);
}

// "Sunday 11am", "Monday 9:30am", in the System's own time zone.
export function dueLabel(ms: number, tz?: string): string {
  const l = new Date(ms + offset(ms, validTz(tz)));
  const h = l.getUTCHours(), m = l.getUTCMinutes();
  const h12 = h % 12 || 12;
  return `${DAY[l.getUTCDay()]} ${h12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

// A due run with no start_run within 2 hours: missed. Counted from when the user said Yes, at most 14 days back.
export function missedRuns(sys: Item, runs: SystemRun[], now: number): { due: string; label: string }[] {
  const r = sys.system?.run;
  if (!r || r.status !== "active" || !r.slots || !r.scheduled_at) return [];
  const from = Math.max(Date.parse(r.scheduled_at), now - 14 * 86_400_000);
  const mine = runs.filter((x) => x.system === sys.id).map((x) => Date.parse(x.startedAt));
  return dueTimes(r.slots, r.tz ?? "UTC", from, now - MISSED_AFTER_MS)
    .filter((due) => !mine.some((s) => s >= due - 30 * 60_000 && s <= due + MISSED_AFTER_MS))
    .map((due) => ({ due: new Date(due).toISOString(), label: dueLabel(due, r.tz) }));
}
export function missedCauses(r: RunSpec): string[] {
  return [
    r.local_only ? "the computer was asleep or the Claude app was closed (it runs only on your computer)" : "the scheduled task was paused, deleted or never saved in your AI app",
    "a connection (like Gmail) needs signing in again",
    "your AI plan hit its usage limit",
  ];
}

// ---------- the run spec ----------
export type RunSpecInput = { trigger?: string; tz?: string; reads?: string[]; does?: string[]; lands?: string; notify?: string; never?: string[]; local_only?: boolean };
export function parseRunSpec(input: RunSpecInput, prev?: RunSpec): { run?: RunSpec; errors: string[] } {
  const errors: string[] = [];
  const trigger = (input.trigger ?? prev?.trigger ?? "").trim();
  const slots = parseSchedule(trigger);
  if (!trigger) errors.push('trigger: missing. Say when in plain words, e.g. "Mondays 8am", or "on_request"');
  else if (!slots) errors.push(`trigger: "${clip(trigger, 40)}" isn't a schedule I can read. Use a day and a time, e.g. "Mondays 8am", "weekdays 9:30am", "daily 14:00", or "on_request"`);
  const tz = input.tz ?? prev?.tz;
  if (tz && validTz(tz) !== tz) errors.push(`tz: "${tz}" isn't a time zone. Use one like "America/New_York"`);
  if (slots && slots !== "on_request" && !tz) errors.push('tz: missing. A schedule needs the user\'s time zone, e.g. "America/New_York"');
  const reads = [...new Set(["Persona", ...(input.reads ?? prev?.reads ?? []).map((x) => x.trim()).filter((x) => x && !/^persona$/i.test(x))])].slice(0, 8);
  const does = (input.does ?? prev?.does ?? []).map((x) => clip(x.trim(), 200)).filter(Boolean).slice(0, 8);
  if (!does.length) errors.push('does: missing. List the steps of one run, e.g. ["Read last week\'s replies", "Draft follow-ups as Gmail drafts"]');
  const lands = (input.lands ?? prev?.lands ?? "").trim().toLowerCase() as RunLands;
  if (!LANDS.includes(lands)) errors.push(`lands: use one of ${LANDS.join(", ")}`);
  const nIn = (input.notify ?? prev?.notify ?? "vault_only").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const notify = nIn === "one_message_when_needed" || nIn === "message" ? "one_message_when_needed" : nIn === "vault_only" ? "vault_only" : undefined;
  if (!notify) errors.push("notify: use vault_only or one_message_when_needed");
  // The two defaults are always there; anything that would loosen them is refused.
  const own = (input.never ?? prev?.never ?? []).map((x) => clip(x.trim(), 160)).filter((x) => x && !NEVER_DEFAULTS.some((d) => d === x));
  const loosens = own.find((x) => /\b(may|can|allowed to|ok to|okay to)\s+(send|post|email|store pasted)/i.test(x));
  if (loosens) errors.push(`never: "${clip(loosens, 60)}" would loosen a limit. Systems send nothing outside and never store pasted messages`);
  if (errors.length) return { errors };
  return {
    errors: [],
    run: {
      trigger, ...(tz ? { tz } : {}), ...(slots !== "on_request" ? { slots: slots as Slots } : {}),
      reads, does, lands, notify: notify!, never: [...NEVER_DEFAULTS, ...own].slice(0, 10),
      ...(input.local_only ?? prev?.local_only ? { local_only: true } : {}),
      status: prev?.status && prev.status !== "draft" ? prev.status : "draft",
      ...(prev?.scheduled_at ? { scheduled_at: prev.scheduled_at } : {}),
      ...(prev?.connectors ? { connectors: prev.connectors } : {}),
    },
  };
}

// The scheduled task holds only the System's id: an edit changes the next run without touching the task.
export function pointerPrompt(systemId: string): string {
  // Named as the AI sees the tools (system, what "start"), so the text is the same wherever it's shown.
  return `Run my Persona System ${systemId}. Call system (what "start") first and system (what "finish") last.`;
}
export function cronOf(r: RunSpec): string | undefined {
  return r.slots ? `${r.slots.minute} ${r.slots.hour} * * ${r.slots.days.length === 7 ? "*" : r.slots.days.join(",")}` : undefined;
}

export function runSpecLines(r: RunSpec): string[] {
  return [
    `When: ${r.trigger}${r.tz ? ` (${r.tz})` : ""}${r.local_only ? " · only on your computer" : ""}`,
    `Reads: ${r.reads.join(", ")}`,
    `Does: ${r.does.map((d, i) => `${i + 1}. ${d}`).join(" ")}`,
    `Lands as: ${r.lands}${r.lands === "decisions" ? ` (at most ${MAX_CARDS} cards a run)` : ""}`,
    `Tells you: ${r.notify === "vault_only" ? "nothing; it's in the vault" : "one message, only when something needs you"}`,
    `Never: ${r.never.join("; ")}`,
  ];
}

// What each missing connector blocks, in words: "Without Gmail, this System can't draft follow-ups".
export function blocksOf(r: RunSpec, name: string): string {
  const n = name.toLowerCase();
  const step = r.does.find((d) => d.toLowerCase().includes(n)) ?? r.does.find((d) => /draft|read|check|pull|send/i.test(d)) ?? r.does[0];
  return `Without ${name}, this System can't ${step ? step.charAt(0).toLowerCase() + step.slice(1).replace(/\.$/, "") : "run"}`;
}

// ---------- numbers: sourced, or marked as assumptions ----------
const STOP = new Set(["is", "are", "was", "the", "a", "an", "of", "at", "when", "if", "over", "above", "below", "under", "than", "more", "less", "to", "by", "and", "or", "for", "it", "its", "with", "on", "in", "greater", "fewer", "least", "most", "about", "around", "only", "keep", "stay", "hits", "reaches", "drops", "goes", "gets", "falls", "rises", "be", "any", "each", "every"]);
export function numbersIn(text: string): { value: number; unit?: string; name: string; text: string }[] {
  const out: { value: number; unit?: string; name: string; text: string }[] = [];
  for (const m of text.matchAll(/(?<![\w.$-])(\d+(?:\.\d+)?)\s?(%|percent|x\b|days?\b|hours?\b|words?\b|emails?\b|sends?\b|touches\b|minutes?\b|weeks?\b)?/gi)) {
    const value = Number(m[1]);
    if (!Number.isFinite(value) || (/^(19|20)\d\d$/.test(m[1]) && !m[2])) continue;
    // The words just before it, past "is over": "when reply rate is above 3%" → "reply rate".
    const words = text.slice(0, m.index).toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean);
    const before: string[] = [];
    for (let k = words.length - 1; k >= 0 && before.length < 2; k--) { if (STOP.has(words[k])) { if (before.length) break; } else before.unshift(words[k]); }
    const unit = m[2] ? (m[2].toLowerCase() === "percent" ? "%" : m[2].toLowerCase().replace(/s$/, "")) : undefined;
    const name = unit && unit !== "%" && unit !== "x" ? unit : before.slice(-2).join(" ") || "value";
    out.push({ value, unit, name, text: m[0].trim() });
  }
  return out;
}
export type NumberSource = { name?: string; value?: number; text?: string; source: string };
export function numbersOf(sys: SystemSpec, given: NumberSource[] = [], prev: SysNumber[] = []): SysNumber[] {
  const out: SysNumber[] = [];
  for (const d of sys.decisions) {
    for (const n of numbersIn(d.rule)) {
      const g = given.find((x) => (x.text && d.rule.includes(x.text)) || (x.value === n.value && (!x.name || n.name.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(n.name))));
      const p = prev.find((x) => x.where === d.id && x.value === n.value);
      const source = g?.source?.trim() || p?.source;
      out.push({ id: `n${out.length + 1}`, text: n.text, value: n.value, ...(n.unit ? { unit: n.unit } : {}), name: n.name, where: d.id, ...(source ? { source: clip(source, 160) } : {}), assumption: !source, ...(p?.proposed && !source ? { proposed: p.proposed } : {}) });
    }
  }
  return out.slice(0, 30);
}
// After 4 runs that report the number's metric, propose what the user's own runs show (the median).
const keyOf = (s: string) => s.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
export function observed(n: SysNumber, runs: SystemRun[]): { value: number; runs: number } | undefined {
  const name = keyOf(n.name);
  const vals = runs.flatMap((r) => Object.entries(r.metrics ?? {}).filter(([k]) => { const kk = keyOf(k); return kk === name || kk.includes(name) || name.includes(kk); }).map(([, v]) => v)).filter((v) => Number.isFinite(v));
  if (vals.length < 4) return undefined;
  const s = [...vals].sort((a, b) => a - b);
  const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { value: Math.round(mid * 10) / 10, runs: vals.length };
}
export function proposeNumbers(sys: SystemSpec, runs: SystemRun[], at: string): SysNumber[] {
  return (sys.numbers ?? []).map((n) => {
    if (!n.assumption) return n;
    const o = observed(n, runs);
    return o && o.value !== n.value ? { ...n, proposed: { ...o, at } } : n;
  });
}

// ---------- no pasted messages ----------
// Summaries, memory and cards refuse text that looks like a pasted email or chat.
export function looksPasted(text: string): string | undefined {
  const t = text ?? "";
  const lines = t.split(/\r?\n/);
  const headers = lines.filter((l) => /^\s*(from|to|cc|subject|date|sent|reply-to):\s+\S/i.test(l)).length;
  if (headers >= 2) return "it has email header lines (From:, Subject:)";
  if (/\bOn .{4,80}wrote:\s*$/m.test(t)) return 'it has a quoted reply ("On … wrote:")';
  if (lines.filter((l) => /^\s*>/.test(l)).length >= 3) return "it has quoted lines (>)";
  if (lines.filter((l) => /^\s*\[?\d{1,2}:\d{2}(\s?[ap]m)?\]?\s*[-–]?\s*[A-Z][\w .]{0,30}:\s/i.test(l) || /^\s*[A-Z][\w .]{0,30}\s*\[?\d{1,2}:\d{2}(\s?[ap]m)?\]?\s*$/i.test(l)).length >= 2) return "it has timestamped chat lines";
  if (/^\s*sent from my (iphone|ipad|android|phone)/im.test(t)) return 'it has "Sent from my iPhone"';
  return undefined;
}
export const PASTED_FIX = "Store a one-line summary plus where it lives ({source: \"Gmail\", ref: \"thread id\"}) instead of the message itself.";

// ---------- cards ----------
export type CardInput = {
  key?: string; kind: string; title: string; facts?: string[]; goal_effect?: string; reversible?: boolean; account?: string; big_account?: boolean;
  deadline?: string; numbers?: { name: string; value: number; normal?: number[] }[]; based_on?: string[];
};
export const cardKey = (kind: string, title: string) => `${norm(kind)}|${norm(title)}`.slice(0, 160);

// A Discard reason like "bounce over 2%" → {metric: "bounce", op: ">", value: 2}.
export function parseCondition(reason: string): { metric?: string; op?: ">" | "<"; value?: number } {
  const m = reason.toLowerCase().match(/([a-z][a-z ]{0,30}?)\s*(?:is|was|rate is|rate was)?\s*(over|above|more than|greater than|higher than|>|under|below|less than|lower than|<)\s*(\d+(?:\.\d+)?)/);
  if (!m) return {};
  const metric = m[1].split(/\s+/).filter((w) => !STOP.has(w) && !["when", "because", "if", "the"].includes(w)).slice(-2).join(" ");
  return metric ? { metric, op: /over|above|more|greater|higher|>/.test(m[2]) ? ">" : "<", value: Number(m[3]) } : {};
}
const metricMatch = (a: string, b: string) => { const x = keyOf(a), y = keyOf(b); return x === y || x.includes(y) || y.includes(x); };
export function suppressedBy(card: Pick<RunCard, "kind" | "title" | "facts" | "numbers">, rules: SysSuppress[] = []): SysSuppress | undefined {
  return rules.find((s) => {
    if (norm(s.kind) !== norm(card.kind)) return false;
    if (s.metric && s.op && s.value !== undefined) {
      const n = card.numbers?.find((x) => metricMatch(x.name, s.metric!));
      return !!n && (s.op === ">" ? n.value > s.value : n.value < s.value);
    }
    // No number in the reason: the reason's words must be in the card.
    const words = norm(s.when).split(" ").filter((w) => w.length > 3 && !STOP.has(w));
    const hay = norm([card.title, ...(card.facts ?? [])].join(" "));
    return words.length > 0 && words.filter((w) => hay.includes(w)).length / words.length >= 0.6;
  });
}

// Why a card can't be decided alone, or nothing.
export function unusual(c: Pick<RunCard, "big_account" | "deadline" | "numbers">, now: number): string | undefined {
  if (c.big_account) return "big account";
  if (c.deadline) {
    const d = Date.parse(c.deadline);
    if (Number.isFinite(d) && d - now < 7 * 86_400_000) return d < now ? "past its deadline" : "deadline this week";
  }
  const out = c.numbers?.find((n) => n.normal && (n.value < n.normal[0] || n.value > n.normal[1]));
  if (out) return `${out.name} ${out.value} is outside its normal ${out.normal![0]}-${out.normal![1]}`;
  return undefined;
}

// The user's own answers to cards of one kind in one System, newest first (decided-for-you ones don't count).
export function answersFor(runs: SystemRun[], system: string, kind: string): { choice: CardChoice; at: string }[] {
  return runs.filter((r) => r.system === system).flatMap((r) => r.cards)
    .filter((c) => norm(c.kind) === norm(kind) && c.answer && c.status === "answered")
    .map((c) => ({ choice: c.answer!.choice, at: c.answer!.at }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

const CHOICE: Record<CardChoice, string> = { confirm: "Confirm", else: "Something else", discard: "Discard" };
// Decided for you only when all three hold: reversible, the last 3 answers went the same way, nothing unusual.
export function autoDecision(sys: SystemSpec, systemId: string, c: Pick<RunCard, "kind" | "reversible" | "big_account" | "deadline" | "numbers">, runs: SystemRun[], now: number): { choice?: CardChoice; basis?: string; raised?: string } {
  if (!c.reversible) return {};
  if ((sys.always_raise ?? []).some((k) => norm(k) === norm(c.kind))) return { raised: "you asked to always see these" };
  const last = answersFor(runs, systemId, c.kind).slice(0, 3);
  if (last.length < 3 || !last.every((a) => a.choice === last[0].choice) || last[0].choice === "else") return {};
  const why = unusual(c, now);
  if (why) return { raised: why };
  return { choice: last[0].choice, basis: `You chose ${CHOICE[last[0].choice]} the last 3 times for "${c.kind}"; it can be undone; nothing unusual` };
}

// The cards of a finished run: capped, decayed, suppressed, decided alone when earned.
export function prepareCards(ws: Workspace, sysItem: Item, input: CardInput[], runs: SystemRun[], now: number): { cards: RunCard[]; capped: number } {
  const sys = sysItem.system!;
  const mine = runs.filter((r) => r.system === sysItem.id && r.finishedAt).sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
  const prev = mine[0];
  const assumed = new Set((sys.numbers ?? []).filter((n) => n.assumption).map((n) => n.where));
  const assumedNames = (sys.numbers ?? []).filter((n) => n.assumption).map((n) => n.name);
  const at = new Date(now).toISOString();
  const cards: RunCard[] = [];
  for (const [i, x] of input.entries()) {
    const title = clip(String(x.title ?? "").trim(), 140);
    const kind = clip(String(x.kind ?? "").trim().toLowerCase(), 40) || "other";
    if (!title) continue;
    const account = x.account?.trim();
    const big = !!x.big_account || !!(account && ws.accounts.find((a) => a.slug === account || a.name.toLowerCase() === account.toLowerCase())?.big);
    const numbers = (x.numbers ?? []).filter((n) => n && n.name && Number.isFinite(Number(n.value))).slice(0, 6)
      .map((n) => ({ name: String(n.name), value: Number(n.value), ...(Array.isArray(n.normal) && n.normal.length === 2 ? { normal: [Number(n.normal[0]), Number(n.normal[1])] as [number, number] } : {}) }));
    const key = x.key?.trim() ? x.key.trim().slice(0, 160) : cardKey(kind, title);
    const c: RunCard = {
      id: `c${i + 1}`, key, kind, title,
      facts: (x.facts ?? []).map((f) => clip(String(f).trim(), 160)).filter(Boolean).slice(0, 3),
      ...(x.goal_effect?.trim() ? { goal_effect: clip(x.goal_effect.trim(), 140) } : {}),
      reversible: !!x.reversible,
      ...(account ? { account } : {}), ...(big ? { big_account: true } : {}),
      ...(x.deadline && Number.isFinite(Date.parse(x.deadline)) ? { deadline: x.deadline.slice(0, 10) } : {}),
      ...(numbers.length ? { numbers } : {}),
      ...(x.based_on?.length ? { based_on: x.based_on.slice(0, 5) } : {}),
      age: 1, status: "open",
    };
    if (c.based_on?.some((d) => assumed.has(d)) || c.numbers?.some((n) => assumedNames.some((a) => metricMatch(a, n.name)))) c.assumption = true;
    // Decay: the same unanswered item on the run before grows older.
    const before = prev?.cards.find((p) => p.key === c.key && (p.status === "open" || p.status === "quiet"));
    if (before) c.age = before.age + 1;
    const pastDeadline = c.deadline ? Date.parse(c.deadline) < now : false;
    if (suppressedBy(c, sys.suppress)) c.status = "suppressed";
    else if (c.age >= DROP_AT && !pastDeadline) c.status = "dropped";
    else if (c.age >= QUIET_AT && !pastDeadline) c.status = "quiet";
    else {
      const a = autoDecision(sys, sysItem.id, c, runs, now);
      if (a.choice) { c.status = "auto"; c.auto = { choice: a.choice, basis: a.basis!, at }; }
      else if (a.raised) c.raised = a.raised;
    }
    cards.push(c);
  }
  // At most 5 cards a run ask for an answer; the rest wait quietly.
  let open = 0, capped = 0;
  for (const c of cards) if (c.status === "open" && ++open > MAX_CARDS) { c.status = "quiet"; capped++; }
  return { cards, capped };
}

export function decayNeeds(input: string[], prev?: SystemRun, now?: number): SystemRun["needs_you"] {
  void now;
  return input.map((t) => clip(String(t).trim(), 200)).filter(Boolean).slice(0, 5).map((text) => {
    const key = norm(text).slice(0, 120);
    const before = prev?.needs_you.find((n) => n.key === key && (n.status === "open" || n.status === "quiet"));
    const age = before ? before.age + 1 : 1;
    return { text, key, age, status: age >= DROP_AT ? "dropped" : age >= QUIET_AT ? "quiet" : "open" };
  });
}

// A run that went well: nothing to answer, nothing sent unchecked, no question.
export function isQuiet(r: Pick<SystemRun, "cards" | "needs_you" | "ask_kind" | "sent_unchecked">): boolean {
  return !r.cards.some((c) => c.status === "open") && !r.needs_you.some((n) => n.status === "open") && (!r.ask_kind || r.ask_kind === "report") && !r.sent_unchecked;
}
export function shouldNotify(spec: RunSpec | undefined, r: Pick<SystemRun, "cards" | "needs_you" | "ask_kind" | "sent_unchecked">): boolean {
  return spec?.notify === "one_message_when_needed" && !isQuiet(r);
}

// ---------- answers become lesson candidates, scoped to this System and this card kind ----------
export function candidateFor(sys: SystemSpec, sysId: string, run: SystemRun, card: RunCard, choice: CardChoice, text: string | undefined, at: string): LessonCandidate | undefined {
  if (choice === "confirm") return undefined;
  const said = text?.trim() ? clip(text.trim(), 200) : "";
  const cond = choice === "discard" && said ? parseCondition(said) : {};
  const rule = choice === "discard"
    ? `In ${sys.name}, don't raise "${card.kind}" cards ${said ? `when ${said.replace(/^(when|because|if)\s+/i, "")}` : `like "${clip(card.title, 60)}"`}`
    : `In ${sys.name}, for "${card.kind}" cards: ${said || `don't do "${clip(card.title, 60)}" as proposed; ask what to do instead`}`;
  const types = sys.trigger.task_types.length ? sys.trigger.task_types : ["other"];
  const { spec } = parseSpec({
    why: `You chose ${CHOICE[choice]} on a "${card.kind}" card in ${sys.name}${said ? `: "${said}"` : ""}`,
    applies_when: { task_types: types },
    checks: [{ type: "judgment", test: `Is this a "${card.kind}" card in the ${sys.name} System${cond.metric ? ` with ${cond.metric} ${cond.op} ${cond.value}` : ""}?` }],
    examples: { fires_on: `a "${card.kind}" card in ${sys.name}: ${clip(card.title, 80)}`, does_not_fire_on: `a card of another kind; a "${card.kind}" card in another System` },
    strength: "default",
  } as never, { source: `${sys.name} run ${run.id}` });
  if (!spec) return undefined;
  return {
    id: `lc-${run.id.slice(-6)}-${card.id}`, card: card.id, kind: card.kind, choice, rule: clip(rule, 240), spec: spec as RuleSpec,
    ...(choice === "discard" ? { suppress: { kind: card.kind, when: clip(said || card.title, 120), ...cond } } : {}),
    status: "open", at,
  };
}

// "v4: you discarded 3 'raise volume' cards when bounce was over 2%"
export function whyLine(version: number, runs: SystemRun[], sysId: string, c: LessonCandidate): string {
  const same = runs.filter((r) => r.system === sysId).flatMap((r) => r.cards).filter((x) => norm(x.kind) === norm(c.kind) && x.answer?.choice === c.choice).length || 1;
  const verb = c.choice === "discard" ? "discarded" : "answered Something else on";
  const when = c.suppress?.metric ? ` when ${c.suppress.metric} was ${c.suppress.op === ">" ? "over" : "under"} ${c.suppress.value}${/rate|bounce|%/.test(c.suppress.when) ? "%" : ""}` : c.suppress?.when ? ` (${clip(c.suppress.when, 60)})` : "";
  return `v${version}: you ${verb} ${same} "${c.kind}" card${same > 1 ? "s" : ""}${when}`;
}

// ---------- earned autonomy: the unattended streak ----------
export const corrections = (r: SystemRun) => r.cards.filter((c) => c.answer?.choice === "else" || c.status === "undone").length;
export function streak(runs: SystemRun[], sysId: string): { streak: number; eligible: boolean } {
  const mine = runs.filter((r) => r.system === sysId && r.finishedAt).sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
  let n = 0;
  for (const r of mine) { if (corrections(r) <= 1 && !r.sent_unchecked) n++; else break; }
  return { streak: n, eligible: n >= UNATTENDED_AFTER };
}

// ---------- goals ----------
// General benchmarks, never the user's data. Ranges per send, as a percent.
export const BENCH: Record<Exclude<GoalMetric, "runs">, { low: number; high: number; of: string; label: string }> = {
  replies: { low: 1, high: 5, of: "cold sends", label: "replied" },
  meetings: { low: 1, high: 3, of: "cold sends", label: "booked" },
  wins: { low: 0.1, high: 0.5, of: "cold sends", label: "won" },
};
export type GoalInput = { name: string; metric: string; target: number; by: string; from?: number; from_what?: string };
export function goalMath(g: GoalInput, now: number): { ok: boolean; line: string; push?: string } {
  const by = Date.parse(g.by);
  if (!Number.isFinite(by)) return { ok: false, line: `by: "${g.by}" isn't a date. Use one like "2027-03-31"` };
  if (by <= now) return { ok: false, line: `by: ${g.by} is already past. Pick a date ahead` };
  if (!(g.target > 0)) return { ok: false, line: "target: needs a number above 0" };
  const weeks = Math.max(1, Math.round((by - now) / (7 * 86_400_000)));
  const pace = `${g.target} by ${g.by.slice(0, 10)} is about ${Math.ceil(g.target / weeks * 10) / 10} a week for ${weeks} weeks`;
  const b = BENCH[g.metric as keyof typeof BENCH];
  if (!b || !g.from) return { ok: true, line: `${pace}.` };
  const rate = (g.target / g.from) * 100;
  const r = Math.round(rate * 10) / 10;
  const line = `${g.target} ${g.metric} from ${g.from.toLocaleString("en-US")} ${g.from_what ?? "sends"} needs about ${r}% ${b.label}; typical is ${b.low}-${b.high}% of ${b.of} (a general benchmark, not your data). ${pace}.`;
  if (rate > b.high) {
    const need = Math.ceil(g.target / (((b.low + b.high) / 2) / 100));
    return { ok: true, line, push: `That's above the usual range. At a typical ${(b.low + b.high) / 2}% you'd need about ${need.toLocaleString("en-US")} ${g.from_what ?? "sends"}, or a target near ${Math.floor(g.from * b.high / 100)}.` };
  }
  return { ok: true, line };
}

// How far along a goal is: replies count replied|meeting|won, meetings count meeting|won, wins count won.
const COUNTS: Record<GoalMetric, string[]> = { replies: ["replied", "meeting", "won"], meetings: ["meeting", "won"], wins: ["won"], runs: [] };
export function goalActual(g: Goal, runs: Run[], sysruns: SystemRun[], systems: Item[]): number {
  const start = Date.parse(g.start);
  if (g.metric === "runs") {
    const ids = new Set(systems.filter((s) => s.system?.goal === g.id).map((s) => s.id));
    return sysruns.filter((r) => ids.has(r.system) && r.finishedAt && Date.parse(r.finishedAt) >= start).length;
  }
  return runs.filter((r) => r.outcome && COUNTS[g.metric].includes(r.outcome) && Date.parse(r.outcomeAt ?? r.createdAt) >= start && (r.user === g.owner || !g.owner)).length;
}
export function goalStatus(g: Goal, actual: number, now: number): { status: "on_track" | "at_risk"; expected: number; line: string } {
  const start = Date.parse(g.start), by = Date.parse(g.by);
  const frac = Math.min(1, Math.max(0, (now - start) / Math.max(1, by - start)));
  const expected = Math.round(g.target * frac * 10) / 10;
  const status = frac >= 0.2 && actual < 0.7 * expected ? "at_risk" : "on_track";
  return { status, expected, line: `${g.name}: ${actual} of ${g.target} ${g.metric} (expected about ${Math.round(expected)} by now) · ${status === "at_risk" ? "at risk" : "on track"}` };
}

// ---------- the brief start_run returns ----------
export function answeredSince(runs: SystemRun[], sysId: string, since?: string): { run: string; card: RunCard }[] {
  return runs.filter((r) => r.system === sysId).flatMap((r) => r.cards.map((card) => ({ run: r.id, card })))
    .filter(({ card }) => card.answer && (!since || card.answer.at > since));
}

export function headlineWithGoal(headline: string, goal?: { status: "on_track" | "at_risk"; name: string }): string {
  const h = clip(headline.trim().replace(/\s+/g, " "), 140);
  return goal ? `${h} · ${goal.name} ${goal.status === "at_risk" ? "at risk" : "on track"}` : h;
}
