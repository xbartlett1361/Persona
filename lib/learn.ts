// Learning from everywhere: Persona catches lessons nobody points out.
//  - What was actually sent vs the AI's draft (bcc to the email-in address, or the extension on Gmail's Sent view).
//  - Redrafts and abandoned drafts (a lesson is missing for that kind of task).
//  - The same long instruction typed again and again (make it a skill).
//  - Client feedback forwarded in (an account lesson).
//  - The same personal fix made by two or more people (a team lesson).
// Every candidate keeps its evidence and only shows once it crosses the threshold.
// Pure functions: the callers load and save.
import type { Workspace, Item, Run, Evidence, SentChange, Scope, RuleSpec } from "./types";
import { norm, words, contentWords, similarity, sameRule, isDraft } from "./brain";
import { newId, now } from "./util";
import { TASK_TYPES } from "./routing";

// ---------- 2.1 the sent version ----------

const SIGN_OFF = /^(best|thanks|thank you|thanks again|many thanks|cheers|regards|kind regards|best regards|warm regards|warmly|all the best|talk soon|speak soon|sincerely|yours|take care|best wishes)[\s,.!]*$/i;
const GREETING = /^(hi|hey|hello|dear|good (morning|afternoon|evening)|morning|hiya|yo)\b[^.!?\n]{0,40}[,!:.]?\s*$/i;

// The body that matters: no subject line, greeting, sign-off, signature, quoted reply or run tag.
export function cleanBody(text: string): { subject?: string; body: string } {
  let t = text.replace(/\r/g, "").replace(/<!--\s*persona:[^>]*-->/gi, "").replace(/\bpersona:r-[a-z0-9-]+\b/gi, "");
  let subject: string | undefined;
  const sm = t.match(/^\s*subject\s*:\s*(.+)$/im);
  if (sm && t.indexOf(sm[0]) < 200) { subject = sm[1].trim(); t = t.replace(sm[0], ""); }
  // quoted replies and forwarded history
  t = t.split(/\n\s*On .{5,200}wrote:\s*\n|\n-{2,}\s*Original Message\s*-{2,}|\n-{5,} Forwarded message -{5,}/i)[0];
  const lines = t.split("\n").filter((l) => !/^\s*>/.test(l));
  // signature: "-- " line, or a sign-off line near the end and everything after it
  let end = lines.length;
  const dash = lines.findIndex((l) => /^--\s?$/.test(l));
  if (dash >= 0) end = dash;
  for (let i = Math.max(0, end - 8); i < end; i++) if (SIGN_OFF.test(lines[i].trim())) { end = i; break; }
  const kept = lines.slice(0, end);
  const first = kept.findIndex((l) => l.trim());
  if (first >= 0 && GREETING.test(kept[first].trim())) kept.splice(first, 1);
  return { subject, body: kept.join("\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() };
}

export function sentences(body: string): string[] {
  return body
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"“$])/)
    .map((s) => s.replace(/^\s*[-*•]\s*/, "").trim())
    .filter((s) => words(s).length > 0);
}

// What a sentence is about, for the one-line summary.
export const TOPICS: [RegExp, string][] = [
  [/(\$\s?\d|\bprice|\bpricing|\bcosts?\b|\bfees?\b|\binvestment\b|\bper month\b|\bbudget\b)/i, "price"],
  [/\b(founded|since \d{4}|our (company|story|history|team has)|we('ve| have) been|years of experience|our mission|established)\b/i, "company history"],
  [/\b(case study|for example|clients? like|results? for|we helped|helped \w+)\b/i, "proof"],
  [/\b(timeline|week \d|weeks|phase \d|schedule|kick-?off)\b/i, "timeline"],
  [/\b(call|chat|meeting|calendar|book|15 minutes|20 minutes|30 minutes|worth a|open to)\b/i, "the ask"],
  [/\b(guarantee|promise|definitely|100%)\b/i, "promises"],
];
export function topicOf(s: string): string {
  for (const [re, t] of TOPICS) if (re.test(s)) return t;
  const w = s.replace(/\s+/g, " ").trim().split(" ");
  return `"${w.slice(0, 6).join(" ")}${w.length > 6 ? "…" : ""}"`;
}
const quoted = (t: string) => t.startsWith('"');

const STRONG = /\b(must|need to|have to|guarantee|definitely|immediately|asap|urgent|!)|!/i;

// Compare the AI's draft with what was sent. Small and meaningful: whitespace, greeting and signature changes are ignored.
export function diffDraft(draft: string, sent: string): SentChange[] {
  const A = sentences(cleanBody(draft).body), B = sentences(cleanBody(sent).body);
  if (!A.length || !B.length) return [];
  // Pair each draft sentence with its best match in the sent version.
  const usedB = new Set<number>();
  const pair = A.map((a) => {
    let best = -1, score = 0;
    B.forEach((b, j) => {
      if (usedB.has(j)) return;
      const s = norm(a) === norm(b) ? 1 : similarity(a, b);
      if (s > score) { score = s; best = j; }
    });
    if (best >= 0 && score >= 0.5) { usedB.add(best); return { j: best, score }; }
    return undefined;
  });
  const changes: SentChange[] = [];
  // Moved: matched sentences whose order changed (not part of the longest in-order run).
  const matched = pair.map((p, i) => (p ? { i, j: p.j } : undefined)).filter(Boolean) as { i: number; j: number }[];
  const keep = lis(matched.map((m) => m.j));
  // When two sentences swap, either could be "the one that moved": name the one with a clear topic (the price).
  matched.forEach((m, k) => {
    if (keep.has(k) || !quoted(topicOf(A[m.i]))) return;
    const q = matched.findIndex((x, n) => keep.has(n) && !quoted(topicOf(A[x.i])) && (x.i < m.i) !== (x.j < m.j));
    if (q >= 0) { keep.delete(q); keep.add(k); }
  });
  matched.forEach((m, k) => {
    if (keep.has(k)) return;
    const dir = matched.some((x, q) => keep.has(q) && x.i < m.i && x.j > m.j) ? "up" : "down";
    const t = topicOf(A[m.i]);
    changes.push({ kind: "moved", summary: `moved ${t} ${dir}`, before: A[m.i] });
  });
  // Cut: draft sentences with no match (merged by topic).
  const cuts = A.filter((_, i) => !pair[i]);
  for (const t of [...new Set(cuts.map(topicOf))]) {
    const s = cuts.filter((c) => topicOf(c) === t);
    changes.push({ kind: "cut", summary: `cut ${t}`, before: s.join(" ").slice(0, 240) });
  }
  // Added: sent sentences that weren't in the draft.
  const adds = B.filter((_, j) => !usedB.has(j));
  for (const t of [...new Set(adds.map(topicOf))]) {
    const s = adds.filter((c) => topicOf(c) === t);
    changes.push({ kind: "added", summary: `added ${t}`, after: s.join(" ").slice(0, 240) });
  }
  // Rewrote: matched but meaningfully different (numbers changed, or under 80% the same words).
  pair.forEach((p, i) => {
    if (!p) return;
    const a = A[i], b = B[p.j];
    if (norm(a) === norm(b)) return;
    const nums = (s: string) => (s.match(/\d[\d,.]*/g) ?? []).join(" ");
    if (p.score >= 0.8 && nums(a) === nums(b)) return;
    if (i === 0) {
      const shorter = words(b).length < words(a).length * 0.7;
      const softer = STRONG.test(a) && !STRONG.test(b);
      changes.push({ kind: "rewrote", summary: softer ? "softer opener" : shorter ? "shorter opener" : "rewrote opener", before: a, after: b });
    } else {
      changes.push({ kind: "rewrote", summary: `rewrote ${topicOf(a)}`, before: a, after: b });
    }
  });
  // Overall length, when it changed a lot.
  const wa = words(A.join(" ")).length, wb = words(B.join(" ")).length;
  if (wb <= wa * 0.75 && wa - wb >= 8) changes.push({ kind: "shorter", summary: `${Math.round((1 - wb / wa) * 100)}% shorter` });
  else if (wb >= wa * 1.33 && wb - wa >= 8) changes.push({ kind: "longer", summary: `${Math.round((wb / wa - 1) * 100)}% longer` });
  const order: SentChange["kind"][] = ["moved", "cut", "rewrote", "added", "shorter", "longer"];
  return changes.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind)).slice(0, 5);
}

// Longest increasing subsequence (indexes into the list) — the sentences that kept their order.
function lis(a: number[]): Set<number> {
  const prev: number[] = [], tails: number[] = [];
  a.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[tails[m]] < v) lo = m + 1; else hi = m; }
    prev[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const out = new Set<number>();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.add(k);
  return out;
}

// A change, as a rule worth keeping. Plain rewrites of one sentence stay as edits only (too specific to be a rule).
export function ruleFor(c: SentChange): string | undefined {
  const m = c.summary.match(/^(moved|cut|added) (.+?)(?: (up|down))?$/);
  if (c.kind === "moved" && m) return m[2] === "price" ? (m[3] === "up" ? "Put the price earlier" : "Put the price later") : quoted(m[2]) ? undefined : `${m[3] === "up" ? "Bring" : "Move"} ${m[2]} ${m[3] === "up" ? "earlier" : "later"}`;
  if (c.kind === "cut" && m) return quoted(m[2]) ? `Cut lines like ${m[2]}` : `Cut ${m[2]}`;
  if (c.kind === "added" && m) return quoted(m[2]) ? undefined : `Include ${m[2]}`;
  if (c.summary === "softer opener") return "Use a softer opener";
  if (c.summary === "shorter opener") return "Keep the opener short";
  if (c.kind === "shorter") return `Keep it shorter (people cut about ${c.summary.replace(" shorter", "")})`;
  return undefined;
}

// ---------- matching a sent email to its run ----------

export type SentEmail = { user?: string; subject?: string; to?: string[]; text: string; html?: string };
const MATCH_DAYS = 30;

export function runTag(s: string): string | undefined {
  return s.match(/persona:(r-[a-z0-9-]+)/i)?.[1];
}

export function matchSentToRun(ws: Workspace, e: SentEmail, at = Date.now()): { run: Run; how: "tag" | "match"; score: number } | undefined {
  const tag = runTag(`${e.html ?? ""}\n${e.text}`);
  const tagged = tag ? ws.runs.find((r) => r.id === tag) : undefined;
  if (tagged && (!e.user || tagged.user === e.user)) return { run: tagged, how: "tag", score: 1 };
  const sent = cleanBody(e.text);
  const subject = e.subject?.replace(/^(re|fwd?|fw):\s*/i, "") ?? sent.subject ?? "";
  const domains = (e.to ?? []).map((t) => t.split("@")[1]?.split(".").slice(-2, -1)[0] ?? "").filter(Boolean);
  let best: { run: Run; how: "match"; score: number } | undefined;
  for (const r of ws.runs) {
    if (!r.output || (e.user && r.user !== e.user) || r.regenOf) continue;
    if (at - Date.parse(r.createdAt) > MATCH_DAYS * 86_400_000) continue;
    const draft = cleanBody(r.output);
    const body = similarity(draft.body, sent.body);
    if (body < 0.25) continue;
    const subj = subject && draft.subject ? similarity(subject, draft.subject) : 0;
    const acct = ws.accounts.find((a) => a.slug === r.account);
    const toAcct = acct && domains.some((d) => d.length >= 3 && norm(acct.name).replace(/\s/g, "").includes(d.replace(/-/g, ""))) ? 1 : 0;
    const score = body * 0.6 + subj * 0.25 + toAcct * 0.15;
    if (score >= 0.3 && (!best || score > best.score)) best = { run: r, how: "match", score };
  }
  return best;
}

// ---------- candidates and evidence (2.3) ----------

export const THRESHOLD = 2; // sightings before a candidate shows
const ONCE_IS_ENOUGH = new Set<Evidence["kind"]>(["sent", "email", "feedback"]); // seen in what was actually sent, or sent in on purpose

export function shown(l: Item, threshold = THRESHOLD): boolean {
  if (l.status !== "pending") return true;
  if (!l.evidence?.length) return true; // emailed lessons from before evidence existed
  return l.evidence.some((e) => ONCE_IS_ENOUGH.has(e.kind)) || l.evidence.length >= threshold;
}

// "seen 3× · 2 people · 4 accounts" (no zero parts).
export function evidenceLabel(ev: Evidence[] = []): string {
  if (!ev.length) return "";
  const people = new Set(ev.map((e) => e.user)).size;
  const accounts = new Set(ev.map((e) => e.account).filter(Boolean)).size;
  return [`seen ${ev.length}×`, people > 1 ? `${people} people` : "", accounts ? `${accounts} account${accounts === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
}

// Does this rule contradict that one? Same subject, opposite direction.
const NEG = /\b(never|don't|dont|do not|no|avoid|stop|without|skip|remove|drop|cut|not)\b/i;
const POLES: [RegExp, RegExp][] = [
  [/\b(before|first|earlier|early|up|top|lead|leads|open|opens|start|page 1|upfront|front)\b/i, /\b(after|last|later|late|down|bottom|end|close|closing|finish|appendix)\b/i],
  [/\b(short|shorter|brief|briefer|fewer|less|concise|tight)\b/i, /\b(long|longer|detailed|more|expand|thorough)\b/i],
  [/\b(formal)\b/i, /\b(casual|informal|relaxed)\b/i],
  [/\b(soft|softer|gentle)\b/i, /\b(direct|bold|harder|strong)\b/i],
];
const SIDE_WORDS = /\b(never|dont|don't|do|not|no|avoid|stop|without|skip|remove|drop|cut|before|first|earlier|early|up|top|lead|leads|open|opens|start|page|1|upfront|front|after|last|later|late|down|bottom|end|close|closing|finish|appendix|short|shorter|brief|briefer|fewer|less|concise|tight|long|longer|detailed|more|expand|thorough|formal|casual|informal|relaxed|soft|softer|gentle|direct|bold|harder|strong|put|keep|use|always|move|bring|include|mention|add)\b/gi;

export function contradicts(a: string, b: string): boolean {
  const topic = (s: string) => new Set(contentWords(s.replace(SIDE_WORDS, " ")));
  const A = topic(a), B = topic(b);
  const shared = [...A].filter((w) => B.has(w)).length;
  if (!shared || shared / Math.min(A.size, B.size) < 0.5) return false;
  if (sameRule(a, b) && NEG.test(a) === NEG.test(b)) return false;
  if (NEG.test(a) !== NEG.test(b)) return true;
  return POLES.some(([x, y]) => (x.test(a) && y.test(b) && !y.test(a) && !x.test(b)) || (y.test(a) && x.test(b) && !x.test(a) && !y.test(b)));
}

const live = (l: Item) => l.type === "lesson" && (l.status === "active" || l.status === "trial");

// Add one sighting. Returns the records to save: a new or updated candidate, or the existing lesson seen again.
export function addCandidate(ws: Workspace, c: { text: string; scope: Scope; owner: string; account?: string; tasks?: string[]; evidence: Evidence; body?: string; spec?: RuleSpec }): Item | undefined {
  const text = c.text.trim().replace(/\s+/g, " ").slice(0, 300);
  if (!text) return undefined;
  const lessons = ws.items.filter((i) => i.type === "lesson" && (!i.sample || ws.config.demoMode));
  const sameScope = (i: Item) => i.scope === c.scope || (c.scope === "team" && i.scope.startsWith("account:")) || (c.scope.startsWith("account:") && i.scope === "team");
  // Already a rule: the same correction was made again. Keep the sighting on that lesson.
  const known = lessons.find((i) => live(i) && sameScope(i) && sameRule(i.title, text));
  if (known) return { ...known, evidence: [...(known.evidence ?? []), c.evidence].slice(-50) };
  const open = lessons.find((i) => i.status === "pending" && i.source === "learned" && sameRule(i.title, text));
  if (open) return { ...open, evidence: [...(open.evidence ?? []), c.evidence].slice(-50), ...(c.spec ? { spec: c.spec } : {}) };
  const clash = lessons.find((i) => live(i) && contradicts(i.title, text));
  return {
    id: newId("l-"), type: "lesson", scope: c.scope, owner: c.owner, title: text, body: c.body ?? "", source: "learned", status: "pending",
    account: undefined, tasks: c.tasks, evidence: [c.evidence], createdAt: now(), updatedAt: now(),
    ...(clash ? { conflict: { with: clash.id, at: now() } } : {}),
    ...(c.spec ? { spec: c.spec } : {}),
  };
}

// The candidates from one sent version: one per change that reads as a rule.
export function sentCandidates(ws: Workspace, run: Run, changes: SentChange[], via: "bcc" | "extension"): Item[] {
  const out: Item[] = [];
  let cur = ws;
  const cut = changes.some((c) => c.kind === "cut");
  for (const ch of changes) {
    if (ch.kind === "shorter" && cut) continue; // already explained by what was cut
    const rule = ruleFor(ch);
    if (!rule) continue;
    const scope: Scope = run.account && /^(Include|Cut lines like)/.test(rule) ? `account:${run.account}` : "team";
    const it = addCandidate(cur, {
      text: rule, scope, owner: run.user, tasks: run.taskType !== "unclear" ? [run.taskType] : undefined,
      body: `From what was sent (${via === "bcc" ? "bcc" : "Gmail"}): ${ch.summary}.`,
      evidence: { kind: "sent", run: run.id, user: run.user, account: run.account, at: now(), detail: ch.summary },
    });
    if (!it) continue;
    out.push(it);
    cur = { ...cur, items: [...cur.items.filter((i) => i.id !== it.id), it] };
  }
  return out;
}

// ---------- client feedback (email-in, extension, phone) ----------

export function feedbackCandidate(ws: Workspace, f: { text: string; user: string; account?: string; via: string }): Item | undefined {
  const quote = feedbackQuote(f.text);
  if (!quote) return undefined;
  const acct = f.account ? ws.accounts.find((a) => a.slug === f.account) : undefined;
  return addCandidate(ws, {
    text: acct ? `${acct.name}: “${quote}”` : `Client feedback: “${quote}”`,
    scope: acct ? `account:${acct.slug}` : "team", owner: f.user,
    body: `Client feedback (${f.via}). Edit it into a rule before approving.`,
    evidence: { kind: "feedback", user: f.user, account: acct?.slug, at: now(), detail: f.via },
  });
}

export function feedbackQuote(text: string): string {
  const body = cleanBody(text.replace(/^\s*(feedback|client( said)?)\s*:\s*/i, "")).body;
  const s = sentences(body).filter((x) => words(x).length >= 3).slice(0, 2).join(" ");
  return s.length > 220 ? `${s.slice(0, 219).trimEnd()}…` : s;
}

// Which account an email or note is about: a "to:" line, a name in the text, or the sender's domain.
export function accountFor(ws: Workspace, text: string, emails: string[] = []): string | undefined {
  const accts = ws.accounts.filter((a) => !a.sample || ws.config.demoMode);
  const to = text.match(/^\s*to\s*:\s*(.+?)\s*$/im)?.[1];
  const byName = (n: string) => accts.find((a) => norm(a.name) === norm(n) || norm(n).includes(norm(a.name)));
  if (to) { const a = byName(to); if (a) return a.slug; }
  const t = ` ${norm(text)} `;
  const named = accts.filter((a) => norm(a.name).length >= 3 && t.includes(` ${norm(a.name)} `)).sort((a, b) => b.name.length - a.name.length)[0];
  if (named) return named.slug;
  for (const e of emails) {
    const d = e.split("@")[1]?.split(".").slice(-2, -1)[0]?.replace(/-/g, "");
    const a = d && d.length >= 3 ? accts.find((x) => norm(x.name).replace(/\s/g, "") === d || norm(x.name).replace(/\s/g, "").startsWith(d)) : undefined;
    if (a) return a.slug;
  }
  return undefined;
}

// ---------- 2.2 signals computed from the runs ----------

const DAY = 86_400_000;
export type Suggestion = {
  key: string; // stable, for dismissing
  kind: "gap" | "repeat" | "merge" | "retire";
  text: string; // what the vault shows
  evidence: Evidence[];
  runs?: string[];
  items?: string[];
  taskType?: string;
  body?: string; // repeat: the instruction to turn into a skill
  title?: string;
  owner?: string;
};

// Regenerations and abandoned drafts: a lesson is missing for that kind of task.
export function gaps(ws: Workspace, at = Date.now()): Suggestion[] {
  const by = new Map<string, Evidence[]>();
  for (const r of ws.runs) {
    if (!isDraft(r) || r.taskType === "unclear") continue;
    const regens = r.regenerations ?? 0;
    const saved = ws.items.some((i) => i.runId === r.id);
    const abandoned = !r.outcome && !r.sent && !saved && at - Date.parse(r.createdAt) > 7 * DAY;
    const ev: Evidence[] = [];
    if (regens >= 3) for (let k = 0; k < regens; k++) ev.push({ kind: "regen", run: r.id, user: r.user, account: r.account, at: r.createdAt, detail: "redraft" });
    else if (abandoned) ev.push({ kind: "regen", run: r.id, user: r.user, account: r.account, at: r.createdAt, detail: "abandoned" });
    if (ev.length) by.set(r.taskType, [...(by.get(r.taskType) ?? []), ...ev]);
  }
  return [...by.entries()]
    .filter(([, ev]) => ev.length >= THRESHOLD)
    .map(([t, ev]) => ({
      key: `gap:${t}`, kind: "gap" as const, taskType: t, evidence: ev, runs: [...new Set(ev.map((e) => e.run!))],
      text: `Missing lesson: ${(TASK_TYPES[t]?.label ?? t).toLowerCase()}`,
    }));
}

// The same long instruction (25+ words, similar wording) in 3+ runs: one skill suggestion per instruction.
export const REPEAT_WORDS = 25;
export const REPEAT_RUNS = 3;
const TOPIC_WORDS: [RegExp, string][] = [
  [/\bpdf\b/i, "PDF format"], [/\b(deck|slides?)\b/i, "deck format"], [/\bproposals?\b/i, "proposal format"],
  [/\b(cold )?e-?mails?\b/i, "email format"], [/\b(tone|voice)\b/i, "tone"], [/\bresearch\b/i, "research steps"],
  [/\b(format|formatting|layout|structure)\b/i, "format"],
];
export function instructionTopic(text: string): string {
  // The topic mentioned first ("Format the proposal as a PDF" is about the proposal).
  const hits = TOPIC_WORDS.map(([re, t]) => ({ t, at: text.search(re) })).filter((h) => h.at >= 0)
    .sort((a, b) => Number(a.t === "format") - Number(b.t === "format") || a.at - b.at); // plain "format" only as a last resort
  if (hits.length) return hits[0].t;
  return contentWords(text).slice(0, 3).join(" ") || "instructions";
}

export function repeatedInstructions(ws: Workspace): Suggestion[] {
  const clusters: { runs: Run[]; text: string }[] = [];
  for (const r of [...ws.runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const t = r.instructions?.trim();
    if (!t || words(t).length < REPEAT_WORDS) continue;
    const c = clusters.find((x) => similarity(x.text, t) >= 0.45 || x.runs.some((y) => similarity(y.instructions!, t) >= 0.45));
    if (c) { c.runs.push(r); if (t.length > c.text.length) c.text = t; } else clusters.push({ runs: [r], text: t });
  }
  return clusters
    .filter((c) => c.runs.length >= REPEAT_RUNS)
    .map((c) => {
      const topic = instructionTopic(c.text);
      const users = [...new Set(c.runs.map((r) => r.user))];
      return {
        key: `repeat:${c.runs[0].id}`, kind: "repeat" as const, runs: c.runs.map((r) => r.id), body: c.text, owner: users.length === 1 ? users[0] : undefined,
        title: topic[0].toUpperCase() + topic.slice(1),
        evidence: c.runs.map((r) => ({ kind: "regen" as const, run: r.id, user: r.user, account: r.account, at: r.createdAt, detail: "instruction" })),
        text: `You've explained your ${topic} ${c.runs.length} times. Make it a skill?`,
      };
    })
    .filter((s) => !ws.items.some((i) => i.type === "skill" && i.runId && s.runs.includes(i.runId)));
}

// The same personal fix saved by 2+ people: suggest it for the team.
export function teamMerges(ws: Workspace): Suggestion[] {
  const mine = ws.items.filter((i) => live(i) && i.scope === "me" && (!i.sample || ws.config.demoMode));
  const groups: Item[][] = [];
  for (const l of mine) {
    const g = groups.find((x) => x.some((y) => sameRule(y.title, l.title)));
    if (g) g.push(l); else groups.push([l]);
  }
  return groups
    .filter((g) => new Set(g.map((l) => l.owner)).size >= 2)
    .filter((g) => !ws.items.some((i) => live(i) && i.scope !== "me" && g.some((l) => sameRule(i.title, l.title))))
    .map((g) => {
      const text = [...g].sort((a, b) => a.title.length - b.title.length)[0].title;
      return {
        key: `merge:${[...g.map((l) => l.id)].sort().join(",")}`, kind: "merge" as const, items: g.map((l) => l.id), title: text,
        evidence: g.map((l) => ({ kind: "fix" as const, run: l.runId, user: l.owner, account: l.account, at: l.createdAt })),
        text: `${new Set(g.map((l) => l.owner)).size} people made this fix: “${text}”. Make it a team lesson?`,
      };
    });
}

// Lessons to retire: losing in their group, or not followed in 90 days (asks; the user confirms).
export function retireSuggestions(ws: Workspace, flagsFor: (l: Item) => { text: string }[], at = Date.now()): Suggestion[] {
  const since = at - 90 * DAY;
  const recent = ws.runs.filter((r) => Date.parse(r.createdAt) >= since && r.review?.receipt);
  const followed = new Set(recent.flatMap((r) => r.review!.receipt!.applied));
  const out: Suggestion[] = [];
  for (const l of ws.items.filter((i) => live(i) && (!i.sample || ws.config.demoMode))) {
    const flags = flagsFor(l);
    if (flags.length) { out.push({ key: `retire:${l.id}:${flags.length}`, kind: "retire", items: [l.id], evidence: [], text: flags[0].text }); continue; }
    if (recent.length && Date.parse(l.createdAt) < since && !followed.has(l.id) && !(l.flagKeptAt && Date.parse(l.flagKeptAt) >= since)) {
      out.push({ key: `retire:${l.id}:unused`, kind: "retire", items: [l.id], evidence: [], text: "Not followed in 90 days. Retire?" });
    }
  }
  return out;
}

export function suggestions(ws: Workspace, flagsFor: (l: Item) => { text: string }[], at = Date.now()): Suggestion[] {
  const no = new Set(ws.config.dismissed ?? []);
  return [...teamMerges(ws), ...repeatedInstructions(ws), ...gaps(ws, at), ...retireSuggestions(ws, flagsFor, at)].filter((s) => !no.has(s.key));
}

// ---------- outcomes: winning and losing runs ----------

export function outcomeTally(ws: Workspace, itemId: string): { won: number; lost: number } {
  let won = 0, lost = 0;
  for (const r of ws.runs) {
    if (!r.outcome || !r.used.some((u) => u.id === itemId)) continue;
    const applied = r.review?.receipt?.applied;
    if (applied && ws.items.find((i) => i.id === itemId)?.type === "lesson" && !applied.includes(itemId)) continue;
    if (r.outcome === "won" || r.outcome === "meeting" || r.outcome === "replied") won++;
    else lost++;
  }
  return { won, lost };
}
