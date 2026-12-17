// Which account a task is about. Accounts only come from explicit sources:
//  1. The client or project the AI passed (fuzzy-matched: "Acme" finds "Acme Robotics"). A name Persona
//     doesn't know becomes a question, never an account; a name that isn't one ("19", "AI'") is ignored.
//  2. Otherwise an existing account whose whole name appears in the task as whole words, any case.
// Nothing is ever guessed or created from task text: "Email 19 AI' founders" once became two accounts.
import type { Workspace, Account } from "./types";
import { clientSlug, resolveAccount } from "./util";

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

export type Link = { name: string; account?: Account; isNew: boolean } | undefined;

// A name worth asking about: stray punctuation trimmed from both ends ("AI'" -> "AI"), then at least
// 3 characters, at least 2 letters, and not just a number ("19"). Anything else is ignored, not asked.
export function placeName(raw: string | undefined): string | undefined {
  const n = (raw ?? "").trim().replace(/^[^\p{L}\p{N}(]+|[^\p{L}\p{N})]+$/gu, "").replace(/\s+/g, " ");
  if (n.length < 3 || /^[\d\s.,-]+$/.test(n) || n.replace(/[^\p{L}]/gu, "").length < 2) return undefined;
  return n;
}

export function linkAccount(ws: Workspace, task: string, client?: string): Link {
  if (client?.trim()) {
    const asked = placeName(client);
    if (!asked) return undefined;
    const a = fuzzyAccount(ws, asked);
    return { name: a?.name ?? asked, account: a, isNew: !a };
  }
  // An existing account whose whole name is in the task, as whole words (any capitalisation).
  const t = ` ${words(task).join(" ")} `;
  const named = ws.accounts
    .filter((a) => !a.sample || ws.config.demoMode)
    .filter((a) => {
      const n = words(a.name).join(" ");
      return n.length >= 3 && t.includes(` ${n} `);
    })
    .sort((a, b) => b.name.length - a.name.length);
  return named.length ? { name: named[0].name, account: named[0], isNew: false } : undefined;
}
