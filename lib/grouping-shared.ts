// "Group by" on the vault: bucket accounts by their learned group or by one
// axis. Browser-safe (no server imports).
import type { Account } from "./types";

export type Bucket = { label: string; accounts: Account[]; unset?: boolean };
export const GROUP = "group"; // the special "learned group" option; anything else is an axis id

export function bucketAccounts(accounts: Account[], by: string): Bucket[] {
  const unsetLabel = by === GROUP ? "Ungrouped" : "Not set";
  const buckets = new Map<string, Bucket>();
  for (const a of accounts) {
    const raw = (by === GROUP ? a.group : a.signals?.[by])?.trim();
    const key = raw ? raw.toLowerCase() : "\u0000unset";
    const b = buckets.get(key) ?? { label: raw || unsetLabel, accounts: [], unset: !raw || undefined };
    b.accounts.push(a);
    buckets.set(key, b);
  }
  // Biggest buckets first, ties by name; "not set" always last.
  return [...buckets.values()].sort((x, y) =>
    Number(!!x.unset) - Number(!!y.unset) || y.accounts.length - x.accounts.length || x.label.localeCompare(y.label));
}
