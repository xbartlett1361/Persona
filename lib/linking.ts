// Which account a task is about, so every run links to one.
//  1. The client the AI passed, if any.
//  2. Otherwise an existing account named in the task text.
//  3. Otherwise a company name pulled from the task ("draft a proposal for Acme").
// Names are fuzzy-matched to existing accounts ("Acme" finds "Acme Robotics");
// a name that matches nothing becomes a new account.
import type { Workspace, Account } from "./types";
import { clientSlug, resolveAccount } from "./util";

const NOT_COMPANIES = new Set([
  "me", "my", "us", "our", "them", "it", "this", "that", "the", "a", "an", "i", "you", "your", "we", "him", "her",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "today", "tomorrow", "next", "week",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "linkedin", "gmail", "email", "slack", "persona", "claude", "chatgpt", "google", "docs", "pdf", "q1", "q2", "q3", "q4",
  "client", "clients", "prospect", "prospects", "someone", "everyone", "team", "ceo", "cto", "founder", "founders", "owner",
]);

const words = (s: string) => clientSlug(s).split("-").filter(Boolean);

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// An existing account for a name, allowing for "Acme" vs "Acme Robotics" and small typos.
export function fuzzyAccount(ws: Pick<Workspace, "accounts">, name: string): Account | undefined {
  const exact = resolveAccount(ws, name);
  const hit = ws.accounts.find((a) => a.slug === exact);
  if (hit) return hit;
  const w = words(name);
  if (!w.length) return undefined;
  const joined = w.join("");
  const candidates = ws.accounts.filter((a) => {
    const aw = words(a.name);
    const prefix = (x: string[], y: string[]) => x.length <= y.length && x.every((v, i) => v === y[i]);
    if (joined.length >= 3 && (prefix(w, aw) || prefix(aw, w))) return true; // "acme" ~ "acme robotics"
    const aj = aw.join("");
    return joined.length >= 5 && editDistance(joined, aj) <= (joined.length >= 9 ? 2 : 1); // typos
  });
  return candidates.length === 1 ? candidates[0] : undefined; // ambiguous: don't guess
}

// A company name in free text, e.g. "Write a cold email to Gamma Labs about…" -> "Gamma Labs".
export function companyFromTask(task: string): string | undefined {
  const re = /\b(?:for|to|with|at|about|from|on|pitch|pitching|re)\s+((?:[A-Z0-9][\w&'’.-]*)(?:\s+(?:&|of|and|[A-Z0-9][\w&'’.-]*))*)/g;
  for (const m of task.matchAll(re)) {
    const parts = m[1].replace(/[’']s$/, "").split(/\s+/);
    while (parts.length && /^(&|of|and)$/i.test(parts[parts.length - 1])) parts.pop();
    const name = parts.join(" ").replace(/[.,;:!?]+$/, "");
    // "cold emails to 19 agencies": a number, a count or a time ("20-minute", "3pm") is never a company.
    if (!/[a-z]/i.test(parts[0]) || /^\d+(-|(am|pm|k|m|x|st|nd|rd|th)$)/i.test(parts[0])) continue;
    if (name && !NOT_COMPANIES.has(name.toLowerCase()) && !NOT_COMPANIES.has(parts[0].toLowerCase())) return name;
  }
  return undefined;
}

export type Link = { name: string; account?: Account; isNew: boolean } | undefined;

export function linkAccount(ws: Workspace, task: string, client?: string): Link {
  const asked = client?.trim();
  if (asked) {
    const a = fuzzyAccount(ws, asked);
    return { name: a?.name ?? asked, account: a, isNew: !a };
  }
  // An existing account named anywhere in the task (any capitalisation).
  const t = ` ${words(task).join(" ")} `;
  const named = ws.accounts
    .filter((a) => !a.sample || ws.config.demoMode)
    .filter((a) => {
      const n = words(a.name).join(" ");
      return n.length >= 3 && t.includes(` ${n} `);
    })
    .sort((a, b) => b.name.length - a.name.length);
  if (named.length) return { name: named[0].name, account: named[0], isNew: false };
  const guess = companyFromTask(task);
  if (!guess) return undefined;
  const a = fuzzyAccount(ws, guess);
  return { name: a?.name ?? guess, account: a, isNew: !a };
}
