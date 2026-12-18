// v9 P5: every output unique. Each draft is compared with the same person's recent drafts (kept on their runs):
// a reused opener, reused sentences, and how much of it repeats any one past draft (5-word overlap). Greetings,
// sign-offs, subject lines, placeholders and short lines don't count. Templates sent to many aren't checked.
// Only the current draft's own sentences are shown back; nothing from another account's draft travels.
import type { Workspace, Run } from "./types";
import { norm } from "./brain";
import { shortDate } from "./handoff";

// A template: placeholders like [First], [Company], {{first_name}}. Checked once, however many it goes to.
const PLACEHOLDER = /\[(first|first ?name|name|last ?name|company|company ?name|title|role|city)\]|\{\{\s*\w+\s*\}\}/i;
export const isTemplate = (draft?: string, size?: number) => (size ?? 0) > 1 || PLACEHOLDER.test(draft ?? "");

const K = 5;
export const PAST_DRAFTS = 30;
const GREETING = /^(hi|hey|hello|dear|good (morning|afternoon|evening))\b/i;
const SIGNOFF = /^(best|thanks|thank you|cheers|regards|kind regards|warmly|talk soon|all the best|sincerely)\b/i;

// Body sentences: no subject line, greeting, sign-off, [[YOU]] slot or line under 6 words.
export function sentences(text: string): { raw: string; key: string }[] {
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^subject:/i.test(l) && !(GREETING.test(l) && l.split(/\s+/).length <= 6) && !SIGNOFF.test(l));
  const out: { raw: string; key: string }[] = [];
  for (const l of lines) {
    for (const s of l.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/)) {
      const raw = s.trim();
      if (!raw || /\[\[YOU/i.test(raw)) continue;
      const key = norm(raw);
      if (key.split(" ").length >= 6) out.push({ raw, key });
    }
  }
  return out;
}

export function shingles(text: string): Set<string> {
  const w = sentences(text).map((s) => s.key).join(" ").split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + K <= w.length; i++) out.add(w.slice(i, i + K).join(" "));
  return out;
}

export type Overlap = { max: number; opener: boolean; reused: string[]; from?: { run: string; date: string; sameAccount: boolean } };

const root = (r: Pick<Run, "id" | "regenOf">) => r.regenOf ?? r.id;

export function overlapCheck(ws: Workspace, run: Pick<Run, "id" | "user" | "regenOf" | "account" | "batch">, draft: string | undefined): Overlap | undefined {
  if (!draft?.trim() || isTemplate(draft, run.batch)) return undefined;
  const mine = sentences(draft);
  const grams = shingles(draft);
  if (!mine.length || !grams.size) return undefined;
  const past = ws.runs
    .filter((r) => r.user === run.user && r.output?.trim() && root(r) !== root(run) && !isTemplate(r.output, r.batch))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, PAST_DRAFTS);
  let best: { r: Run; share: number } | undefined;
  let opener = false;
  const reused = new Set<string>();
  for (const r of past) {
    const theirs = sentences(r.output!);
    const keys = new Set(theirs.map((s) => s.key));
    if (theirs[0] && mine[0].key === theirs[0].key) opener = true;
    for (const s of mine) if (keys.has(s.key)) reused.add(s.raw);
    const g = shingles(r.output!);
    let hit = 0;
    for (const x of grams) if (g.has(x)) hit++;
    const share = hit / grams.size;
    if (!best || share > best.share) best = { r, share };
  }
  if (!best) return undefined;
  return {
    max: Math.round(best.share * 100) / 100, opener, reused: [...reused].slice(0, 5),
    ...(best.share > 0 ? { from: { run: best.r.id, date: shortDate(best.r.createdAt), sameAccount: !!run.account && best.r.account === run.account } } : {}),
  };
}

// Worth flagging: the opener, two sentences or more, or 30% of the draft repeats one past draft.
export const flagged = (o?: Overlap) => !!o && (o.opener || o.reused.length >= 2 || o.max >= 0.3);

export function overlapLine(o: Overlap): string {
  const where = o.from ? `your ${o.from.date} draft${o.from.sameAccount ? " for this account" : ""}` : "a past draft";
  const parts = [o.opener ? "the opener" : "", o.reused.length ? `${o.reused.length} sentence${o.reused.length === 1 ? "" : "s"}` : ""].filter(Boolean);
  return `${parts.length ? parts.join(" and ") : "much of it"}${o.max >= 0.1 ? ` · ${Math.round(o.max * 100)}% overlaps ${where}` : ""}`;
}
