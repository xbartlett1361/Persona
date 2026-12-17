// Workspaces: yours ("main") plus one per prospect. The connector links always
// point at the active one, so you never re-add connectors before a call.
import { kv } from "./kv";
import { MAIN, prefixOf, activeId, setActiveId, inWorkspace } from "./scope";
import { loadWorkspace, writeWorkspace, saveAsDemoStart, resetToDemoStart, deleteItem, deleteAccount, deleteRun, setConfig } from "./repo";
import { sampleWorkspace } from "./migrate";
import { newWorkspaceSecret, newInvite, revokeAll, authFor } from "./access";
import { deleteCaptureKeysFor, captureKeysFor } from "./capture";
import { ownerLog } from "./ownerlog";
import { kitItems } from "./accounts";
import { findKit } from "./kits";
import { newId, now, slugify, normalizeUser } from "./util";
import { delBlobs, delWorkspaceBlobs } from "./blobstore";
import type { Workspace, Member, Item } from "./types";

export type WorkspaceMeta = {
  id: string;
  name: string;
  kind: "mine" | "prospect" | "demo";
  kit?: string;
  owner: string;
  createdAt: string;
  deleteAt?: string; // auto-delete date (prospects: 14 days after creation by default)
  guest?: string; // made for someone else ("Create workspace for…"): their user id. Never made active.
  secret?: string; // that person's workspace secret (pw_…), for their connector address. Admin only.
};
export const DEMO = "demo"; // the Demo workspace: every sample and fixture item lives here, never in My workspace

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
  const w = await getWorkspace(id);
  if (!w) throw new Error("that workspace doesn't exist");
  // Someone else's workspace: your connector links would read and write their data. Never.
  if (w.guest) throw new Error(`that workspace belongs to ${w.guest}. Your links can't open it`);
  await setActiveId(id);
}

export async function renameWorkspace(id: string, name: string) {
  const w = await getWorkspace(id);
  if (!w) throw new Error("that workspace doesn't exist");
  await kv().hset(REGISTRY, id, { ...w, name: name.trim() || w.name });
}

export type CreateInput = {
  name: string;
  kind?: "mine" | "prospect" | "demo";
  from: { kit: string } | { mine: true } | { empty: true };
  id?: string; // fixed id (the Demo workspace)
  guest?: string; // made for this person: only they are a member, nothing is copied from My workspace
  owner?: string;
  deleteAfterDays?: number | null; // null = never
};

// A new workspace. From a starter kit, or from your own playbook (team voice,
// skills, systems, prompts and grouping axes only: never accounts, examples,
// lessons, runs or anyone's personal items).
export async function createWorkspace(input: CreateInput): Promise<WorkspaceMeta> {
  const name = input.name.trim();
  if (!name) throw new Error("give the workspace a name");
  const id = input.id ?? `${slugify(name).slice(0, 24)}-${newId().slice(0, 5)}`;
  if (input.guest && "mine" in input.from) throw new Error("a workspace for someone else never copies your playbook. Start it empty or from a starter kit");
  const kind = input.kind ?? "prospect";
  const at = now();
  const days = input.deleteAfterDays === undefined ? (kind === "prospect" ? PROSPECT_DAYS : null) : input.deleteAfterDays;
  const owner = input.owner ?? "xander";

  const mine = await inWorkspace(MAIN, loadWorkspace);
  // The people who can connect: the same member ids, so the same connector links
  // work here. Their account assignments don't carry over (accounts don't).
  // A workspace for someone else has only them: none of your teammates' names or emails.
  const members: Member[] = input.guest ? [] : mine.members
    .filter((m) => m.status === "active")
    .map((m) => ({ ...m, accounts: [], createdAt: at }));
  if (!input.guest && !members.some((m) => m.id === "teammate")) members.push({ id: "teammate", name: "teammate", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at });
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
    id, name, kind, kit, owner, createdAt: at, guest: input.guest,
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
export async function deleteWorkspace(id: string): Promise<{ removedKeys: number; removedBlobs: number; left: number }> {
  if (id === MAIN) throw new Error("your own workspace can't be deleted here");
  if (!(await getWorkspace(id))) throw new Error("that workspace doesn't exist");
  const files = (await inWorkspace(id, loadWorkspace)).files ?? [];
  const start = (await kv().get<Workspace>(`${prefixOf(id)}:demo-start`))?.files ?? [];
  const refs = [...files, ...start].flatMap((f) => [f.blob, ...f.versions.map((v) => v.blob)]);
  if (refs.length) await delBlobs([...new Set(refs)]);
  const removedBlobs = await delWorkspaceBlobs(id); // anything the records missed
  const keys = await kv().keys(`${prefixOf(id)}:`);
  if (keys.length) await kv().del(...keys);
  const creds = await revokeAll(id); // its secret, invite links and sessions
  const capture = await deleteCaptureKeysFor(id);
  await kv().hdel(REGISTRY, id);
  if ((await activeId()) === id) await setActiveId(MAIN);
  return { removedKeys: keys.length + creds + capture + 1, removedBlobs: Math.max(removedBlobs, refs.length), left: await keyCount(id) };
}

// Everything stored for a workspace: its own keys, its credentials, its capture keys and its registry entry.
// After a delete this is 0.
export async function keyCount(id: string): Promise<number> {
  const own = id === MAIN ? 0 : (await kv().keys(`${prefixOf(id)}:`)).length;
  const reg = (await kv().hgetall<WorkspaceMeta>(REGISTRY))[id] ? 1 : 0;
  return own + (await authFor(id)).length + (await captureKeysFor(id)).length + reg;
}

// ---------- a workspace for someone else ----------

// /admin "Create workspace for…": an empty (or starter-kit) workspace with only that person in it,
// its own secret for their connector, and a one-time link that opens their vault.
export async function createFor(person: string, from: CreateInput["from"] = { empty: true }): Promise<{ meta: WorkspaceMeta; invite: string }> {
  const name = person.trim();
  if (!name) throw new Error("who is it for? Type their name");
  const guest = normalizeUser(name);
  const meta = await createWorkspace({ name: `${name}'s workspace`, kind: "prospect", from, owner: guest, guest, deleteAfterDays: null });
  const secret = await newWorkspaceSecret(meta.id);
  const full = { ...meta, secret };
  await kv().hset(REGISTRY, meta.id, full);
  return { meta: full, invite: await newInvite(meta.id, guest) };
}
export async function newInviteFor(id: string): Promise<string> {
  const w = await getWorkspace(id);
  if (!w?.guest) throw new Error("invite links are only for a workspace made for someone");
  return newInvite(id, w.guest);
}

// ---------- the Demo workspace ----------

export type DemoMove = {
  moved: { items: string[]; accounts: string[]; runs: string[] };
  kept: string[]; // fixture records kept in My workspace, and why
  before: { items: number; accounts: number; runs: number };
  after: { items: number; accounts: number; runs: number };
  demoCreated: boolean;
};

// The Demo workspace, made once from the sample data.
export async function ensureDemo(): Promise<boolean> {
  if (await getWorkspace(DEMO)) return false;
  const at = now();
  const ws = sampleWorkspace(); // demo mode on, everything marked sample
  await inWorkspace(DEMO, async () => { await writeWorkspace(ws); await saveAsDemoStart(); });
  await kv().hset(REGISTRY, DEMO, { id: DEMO, name: "Demo", kind: "demo", owner: "xander", createdAt: at } satisfies WorkspaceMeta);
  return true;
}

// One-time move: every sample/fixture record leaves My workspace for Demo. Nothing you created moves:
// only records marked sample (the seed data and anything only it refers to). A sample account that your
// own work refers to stays, and is listed under "kept". Run with dryRun to see the diff first.
export async function moveDemoOut(opts: { dryRun?: boolean } = {}): Promise<DemoMove> {
  const main = await inWorkspace(MAIN, loadWorkspace);
  const count = (w: { items: unknown[]; accounts: unknown[]; runs: unknown[] }) => ({ items: w.items.length, accounts: w.accounts.length, runs: w.runs.length });
  const before = count(main);
  const items = main.items.filter((i) => i.sample);
  const mineItems = main.items.filter((i) => !i.sample);
  const sampleSlugs = new Set(main.accounts.filter((a) => a.sample).map((a) => a.slug));
  const refersTo = (slug: string) =>
    mineItems.some((i) => i.account === slug || i.scope === `account:${slug}`) || main.runs.some((r) => !runIsSample(r, sampleSlugs) && r.account === slug);
  const kept: string[] = [];
  const accounts = main.accounts.filter((a) => {
    if (!a.sample) return false;
    if (refersTo(a.slug)) { kept.push(`${a.name}: your own work refers to it`); return false; }
    return true;
  });
  const movedSlugs = new Set(accounts.map((a) => a.slug));
  const runs = main.runs.filter((r) => runIsSample(r, movedSlugs));
  const starter = main.items.filter((i) => i.starter && !i.sample).length;
  if (starter) kept.push(`${starter} starter-kit item${starter === 1 ? "" : "s"}: the kit you picked, not demo data`);
  const after = { items: before.items - items.length, accounts: before.accounts - accounts.length, runs: before.runs - runs.length };
  const result: DemoMove = {
    moved: { items: items.map((i) => i.title), accounts: accounts.map((a) => a.name), runs: runs.map((r) => r.id) },
    kept, before, after, demoCreated: false,
  };
  if (opts.dryRun) return result;

  result.demoCreated = await ensureDemo();
  // Copy into Demo first (by id, so a second run never duplicates), then remove from My workspace.
  await inWorkspace(DEMO, async () => {
    const demo = await loadWorkspace();
    const has = { items: new Set(demo.items.map((i) => i.id)), accounts: new Set(demo.accounts.map((a) => a.slug)), runs: new Set(demo.runs.map((r) => r.id)) };
    await writeWorkspace({
      ...demo,
      items: [...demo.items, ...items.filter((i) => !has.items.has(i.id))],
      accounts: [...demo.accounts, ...accounts.filter((a) => !has.accounts.has(a.slug))],
      runs: [...demo.runs, ...runs.filter((r) => !has.runs.has(r.id))],
    });
  });
  await inWorkspace(MAIN, async () => {
    for (const i of items) await deleteItem(i.id);
    for (const a of accounts) await deleteAccount(a.slug);
    for (const r of runs) await deleteRun(r.id);
    await setConfig({ demoMode: false });
  });
  await ownerLog([{ kind: "migrated", detail: `Moved to Demo: ${items.length} items, ${accounts.length} accounts, ${runs.length} runs.${kept.length ? ` Kept: ${kept.join("; ")}.` : ""}` }]);
  return result;
}
const runIsSample = (r: { account?: string; sample?: boolean }, slugs: Set<string>) => !!r.sample || (!!r.account && slugs.has(r.account));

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
