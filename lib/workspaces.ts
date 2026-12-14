// Workspaces: yours ("main") plus one per prospect. The connector links always
// point at the active one, so you never re-add connectors before a call.
import { kv } from "./kv";
import { MAIN, prefixOf, activeId, setActiveId, inWorkspace } from "./scope";
import { loadWorkspace, writeWorkspace, saveAsDemoStart, resetToDemoStart } from "./repo";
import { kitItems } from "./accounts";
import { findKit } from "./kits";
import { newId, now, slugify } from "./util";
import { delBlobs, delWorkspaceBlobs } from "./blobstore";
import type { Workspace, Member, Item } from "./types";

export type WorkspaceMeta = {
  id: string;
  name: string;
  kind: "mine" | "prospect";
  kit?: string;
  owner: string;
  createdAt: string;
  deleteAt?: string; // auto-delete date (prospects: 14 days after creation by default)
};

const REGISTRY = "persona:workspaces";
export const PROSPECT_DAYS = 14;
const PLAYBOOK_TYPES = new Set(["profile_section", "skill", "system", "prompt", "play"]);

const mainMeta = (): WorkspaceMeta => ({ id: MAIN, name: "My workspace", kind: "mine", owner: "xander", createdAt: "2026-01-01T00:00:00.000Z" });

export async function listWorkspaces(): Promise<WorkspaceMeta[]> {
  const reg = await kv().hgetall<WorkspaceMeta>(REGISTRY);
  const list = Object.values(reg);
  if (!list.some((w) => w.id === MAIN)) list.unshift(reg[MAIN] ?? mainMeta());
  return list.sort((a, b) => Number(b.id === MAIN) - Number(a.id === MAIN) || a.createdAt.localeCompare(b.createdAt));
}

export async function getWorkspace(id: string): Promise<WorkspaceMeta | undefined> {
  return (await listWorkspaces()).find((w) => w.id === id);
}

export async function activeWorkspace(): Promise<WorkspaceMeta> {
  const id = await activeId();
  return (await getWorkspace(id)) ?? mainMeta();
}

export async function setActive(id: string) {
  if (!(await getWorkspace(id))) throw new Error("that workspace doesn't exist");
  await setActiveId(id);
}

export async function renameWorkspace(id: string, name: string) {
  const w = await getWorkspace(id);
  if (!w) throw new Error("that workspace doesn't exist");
  await kv().hset(REGISTRY, id, { ...w, name: name.trim() || w.name });
}

export type CreateInput = {
  name: string;
  kind?: "mine" | "prospect";
  from: { kit: string } | { mine: true } | { empty: true };
  owner?: string;
  deleteAfterDays?: number | null; // null = never
};

// A new workspace. From a starter kit, or from your own playbook (team voice,
// skills, systems, prompts and grouping axes only: never accounts, examples,
// lessons, runs or anyone's personal items).
export async function createWorkspace(input: CreateInput): Promise<WorkspaceMeta> {
  const name = input.name.trim();
  if (!name) throw new Error("give the workspace a name");
  const id = `${slugify(name).slice(0, 24)}-${newId().slice(0, 5)}`;
  const kind = input.kind ?? "prospect";
  const at = now();
  const days = input.deleteAfterDays === undefined ? (kind === "prospect" ? PROSPECT_DAYS : null) : input.deleteAfterDays;
  const owner = input.owner ?? "xander";

  const mine = await inWorkspace(MAIN, loadWorkspace);
  // The people who can connect: the same member ids, so the same connector links
  // work here. Their account assignments don't carry over (accounts don't).
  const members: Member[] = mine.members
    .filter((m) => m.status === "active")
    .map((m) => ({ ...m, accounts: [], createdAt: at }));
  if (!members.some((m) => m.id === "teammate")) members.push({ id: "teammate", name: "teammate", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at });
  if (!members.some((m) => m.id === owner)) members.unshift({ id: owner, name: owner, role: "owner", accounts: [], allAccounts: true, status: "active", createdAt: at });

  let ws: Workspace = { config: { schema: 2, demoMode: false, axes: [], createdAt: at }, items: [], accounts: [], members, runs: [] };
  let kit: string | undefined;
  if ("kit" in input.from) {
    const k = findKit(input.from.kit);
    if (!k) throw new Error(`no starter kit called "${input.from.kit}"`);
    kit = k.id;
    ws = { ...ws, config: { ...ws.config, kit: k.id, axes: k.axes }, items: kitItems(ws, k.id, owner) };
  } else if ("mine" in input.from) {
    const playbook: Item[] = mine.items
      .filter((i) => i.scope === "team" && PLAYBOOK_TYPES.has(i.type) && !i.sample && i.status !== "pending" && i.status !== "retired")
      .map((i) => ({ ...i, account: undefined, runId: undefined, createdAt: at, updatedAt: at }));
    kit = mine.config.kit;
    ws = { ...ws, config: { ...ws.config, kit: mine.config.kit, axes: mine.config.axes }, items: playbook };
  }

  const meta: WorkspaceMeta = {
    id, name, kind, kit, owner, createdAt: at,
    deleteAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : undefined,
  };
  await inWorkspace(id, async () => {
    await writeWorkspace(ws);
    await saveAsDemoStart(); // "Reset demo" brings it back to exactly this
  });
  await kv().hset(REGISTRY, id, meta);
  return meta;
}

// Delete permanently: every stored file (originals in Vercel Blob, every
// version), then every key under the workspace (items, accounts, members, runs,
// notes, files, text twins, thumbnails, demo start, uploaded-file text) and its
// registry entry.
export async function deleteWorkspace(id: string): Promise<{ removedKeys: number; removedBlobs: number }> {
  if (id === MAIN) throw new Error("your own workspace can't be deleted here");
  const files = (await inWorkspace(id, loadWorkspace)).files ?? [];
  const start = (await kv().get<Workspace>(`${prefixOf(id)}:demo-start`))?.files ?? [];
  const refs = [...files, ...start].flatMap((f) => [f.blob, ...f.versions.map((v) => v.blob)]);
  if (refs.length) await delBlobs([...new Set(refs)]);
  const removedBlobs = await delWorkspaceBlobs(id); // anything the records missed
  const keys = await kv().keys(`${prefixOf(id)}:`);
  if (keys.length) await kv().del(...keys);
  await kv().hdel(REGISTRY, id);
  if ((await activeId()) === id) await setActiveId(MAIN);
  return { removedKeys: keys.length, removedBlobs: Math.max(removedBlobs, refs.length) };
}

export async function resetWorkspace(id: string) {
  await inWorkspace(id, resetToDemoStart);
}
export async function saveWorkspaceStart(id: string) {
  await inWorkspace(id, saveAsDemoStart);
}

// Prospect workspaces past their delete date are removed. Runs from the daily
// cron and whenever the admin page loads.
export async function purgeExpired(at = Date.now()): Promise<string[]> {
  const gone: string[] = [];
  for (const w of await listWorkspaces()) {
    if (w.id !== MAIN && w.deleteAt && Date.parse(w.deleteAt) <= at) {
      await deleteWorkspace(w.id);
      gone.push(w.name);
    }
  }
  return gone;
}

// Counts for the admin list.
export async function workspaceStats(id: string) {
  const ws = await inWorkspace(id, loadWorkspace);
  return {
    accounts: ws.accounts.length,
    lessons: ws.items.filter((i) => i.type === "lesson").length,
    runs: ws.runs.length,
  };
}

export async function setExpiry(id: string, days: number | null) {
  const w = await getWorkspace(id);
  if (!w) throw new Error("that workspace doesn't exist");
  if (id === MAIN && days) throw new Error("your own workspace never auto-deletes");
  await kv().hset(REGISTRY, id, { ...w, deleteAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : undefined });
}
