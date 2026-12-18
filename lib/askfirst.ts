// v9 P4: prompts that ask for more. Before drafting, the AI asks the 1-3 things only the user knows (who exactly
// it's for, a signal a decision depends on, the System's own ask_first), in one short message. Anything already
// known is skipped: the account's signals and brief, and answers the user gave on earlier runs for this account.
// The answers come back on review_output (answers) and are kept on the run, so the same question isn't asked twice.
import type { Workspace, Account, Run } from "./types";
import { sameRule } from "./brain";
import { OUTREACH } from "./audience";
import { axesOf } from "./accounts";

export const MAX_ASK = 3;
const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

// Answers the user already gave for this account (newest first).
export function knownAnswers(ws: Workspace, accountSlug?: string): { q: string; a: string }[] {
  if (!accountSlug) return [];
  return ws.runs.filter((r) => r.account === accountSlug && r.answers?.length).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).flatMap((r) => r.answers!);
}

export function askFirst(ws: Workspace, ctx: { account?: Account; taskTypes: string[]; audience?: string; systemAsk?: string[]; clientWork: boolean }): string[] {
  if (!ctx.clientWork) return [];
  const qs: string[] = [...(ctx.systemAsk ?? [])];
  const acct = ctx.account && ctx.account.kind !== "project" ? ctx.account : undefined;
  // Outreach with no idea who it's for: the one question that changes every line.
  if (!ctx.audience && ctx.taskTypes.some((t) => OUTREACH.has(t))) qs.push("Who exactly is it for (their role and the kind of company)?");
  // One missing signal when no System asked for its own (the play and look-alike accounts hang on signals).
  if (acct && !ctx.systemAsk?.length) {
    const ax = axesOf(ws).find((a) => !acct.signals?.[a.id]);
    if (ax) qs.push(`${axisQuestion(ax.name)}${ax.hint ? ` (${ax.hint})` : ""}`);
  }
  const known = knownAnswers(ws, acct?.slug ?? ctx.account?.slug);
  const out: string[] = [];
  // Compare questions without their hints: "Who pays? (consumer / SMB …)" was answered as "Who pays?".
  const stem = (q: string) => q.replace(/\s*\([^)]*\)/g, "").trim().toLowerCase();
  const same = (a: string, b: string) => stem(a) === stem(b) || sameRule(stem(a), stem(b));
  for (const q of qs) {
    if (known.some((k) => same(k.q, q))) continue;
    if (out.some((x) => same(x, q))) continue;
    out.push(q);
  }
  return out.slice(0, MAX_ASK);
}

export function askMarkdown(qs: string[], known: { q: string; a: string }[] = []): string[] {
  const out: string[] = [];
  if (qs.length) out.push("", "## Ask first (one short message, before drafting)", ...qs.map((q) => `- ${q}`),
    "If the user says \"just draft\", draft with [[YOU: …]] for what's missing. Send their answers as review_output's answers [{q, a}].");
  if (known.length) out.push("", "## Already answered for this account", ...known.slice(0, 5).map((k) => `- ${k.q} ${k.a}`));
  return out;
}

export function parseAnswers(v: unknown, notes: string[] = []): Run["answers"] {
  if (!Array.isArray(v)) return undefined;
  const out: { q: string; a: string }[] = [];
  v.forEach((x, i) => {
    if (typeof x === "string") {
      const m = x.match(/^(.*?\?)\s*(.+)$/s);
      if (m) { out.push({ q: m[1].trim().slice(0, 200), a: m[2].trim().slice(0, 400) }); notes.push(`answers[${i}]: a plain string, split at the question mark`); }
      return;
    }
    const o = (x ?? {}) as Record<string, unknown>;
    const q = str(o.q ?? o.question, 200), a = str(o.a ?? o.answer, 400);
    if (q && a) out.push({ q, a });
  });
  return out.length ? out.slice(0, 6) : undefined;
}

// "Who pays" → "Who pays?"; "Deal size" → "What's their deal size?"
export const axisQuestion = (name: string) =>
  /^(who|what|how|when|where|why|which|does|do|is|are|can)\b/i.test(name.trim()) ? `${name.trim()}?` : `What's their ${name.trim().toLowerCase()}?`;
