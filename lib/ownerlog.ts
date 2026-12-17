// Owner-only log, shown on /admin and never to users: decisions a run skipped (and why), and every
// input Persona fixed up (coerced) or turned down (rejected), each with its run ID.
import { kv } from "./kv";
import { now } from "./util";

export type OwnerLogEntry = { at: string; kind: "skip" | "coerced" | "rejected" | "migrated"; run?: string; tool?: string; detail: string };
export const OWNER_LOG = "persona:owner-log";
const KEEP = 200;

export async function ownerLog(entries: Omit<OwnerLogEntry, "at">[]) {
  try {
    for (const e of entries.slice(0, 40)) await kv().lpush(OWNER_LOG, { at: now(), ...e, detail: e.detail.slice(0, 300) }, KEEP);
  } catch {
    // logging never breaks the tool call
  }
}
export const recentOwnerLog = (n = 60) => kv().lrange<OwnerLogEntry>(OWNER_LOG, n).catch(() => [] as OwnerLogEntry[]);
