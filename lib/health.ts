// The /admin health row: is the database connected, when did Persona last write to it, and how many
// keys each workspace holds. Owner-only: users never see variable names or "memory".
import { kv, dbInfo, lastWriteHere, LAST_WRITE_KEY } from "./kv";
import type { DbConfig } from "./db";
import { listWorkspaces } from "./workspaces";
import { prefixOf } from "./scope";

export type DbHealth = {
  connected: boolean;
  mode: "redis" | "memory" | "missing";
  via?: string; // which variables were used
  found: string[]; // storage-like variable names that exist (never values)
  missing: string[];
  problem?: string; // the red banner
  lastWrite?: string;
  workspaces: { id: string; name: string; keys: number }[];
};

export async function dbHealth(c: DbConfig = dbInfo()): Promise<DbHealth> {
  const base = { mode: c.mode, via: c.via, found: c.found, missing: c.missing, workspaces: [] as DbHealth["workspaces"] };
  if (c.mode === "missing") {
    const seen = c.found.length ? ` Storage variables that do exist: ${c.found.join(", ")}.` : " No storage variables exist in this environment.";
    return { ...base, connected: false, problem: `No database: Persona can't save anything. Add ${c.missing.join(" and ")} to this Vercel environment (Settings → Environment Variables), then redeploy.${seen}` };
  }
  try {
    if (!(await kv().ping())) return { ...base, connected: false, problem: `The database didn't answer (${c.via}). Check the store in Vercel → Storage.` };
  } catch (e) {
    return { ...base, connected: false, problem: `The database refused the connection (${c.via}): ${e instanceof Error ? e.message.slice(0, 160) : e}. Check the token, then redeploy.` };
  }
  const saved = await kv().get<string>(LAST_WRITE_KEY).catch(() => null);
  const here = lastWriteHere();
  const lastWrite = [saved ?? undefined, here].filter((x): x is string => !!x).sort().pop();
  const list = await listWorkspaces();
  const workspaces = await Promise.all(list.map(async (w) => ({ id: w.id, name: w.name, keys: (await kv().keys(`${prefixOf(w.id)}:`)).length })));
  return {
    ...base, connected: true, lastWrite, workspaces,
    ...(c.mode === "memory" ? { problem: "Memory mode (PERSONA_MEMORY_MODE=1): fine for local dev, never for real users. Nothing survives a restart." } : {}),
  };
}
