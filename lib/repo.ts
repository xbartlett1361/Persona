// Reading and writing the workspace. Every item, account, member and run has
// its own key inside a Redis hash, so two saves at the same moment both land.
// (Two edits to the SAME item at the same instant: the later one wins.)
import { kv } from "./kv";
import type { Workspace, Item, Account, Member, Run, Config } from "./types";
import type { Vault } from "./v1";
import { migrateV1, sampleWorkspace } from "./migrate";
import { now } from "./util";

const K = {
  config: "persona:v2:config",
  items: "persona:v2:items",
  accounts: "persona:v2:accounts",
  members: "persona:v2:members",
  runs: "persona:v2:runs",
  errors: "persona:v2:errors",
  start: "persona:v2:demo-start",
  v1: "persona:vault", // the old single document: read once for migration, never deleted
  v1start: "persona:demo-start",
};

// First request after the upgrade: build v2 from the old data (or the sample
// workspace on a fresh install). Config is written last, so a half-finished
// migration simply runs again (IDs are deterministic, so nothing duplicates).
async function ensureConfig(): Promise<Config> {
  const c = await kv().get<Config>(K.config);
  if (c) return c;
  // Safety: if v2 data already exists, the config read just came back empty
  // (a blip, or it was deleted). Recreate the config only; never wipe the data.
  const existing = await kv().hgetall<Item>(K.items);
  if (Object.keys(existing).length) {
    const fresh = sampleWorkspace().config;
    const config: Config = { ...fresh, demoMode: Object.values(existing).some((i) => i.sample) };
    await kv().set(K.config, config);
    return config;
  }
  const v1 = await kv().get<Vault>(K.v1);
  const ws = v1 ? migrateV1(v1) : sampleWorkspace();
  await writeWorkspace(ws);
  return ws.config;
}

// Ties (e.g. everything from one migration shares a timestamp) break on the id,
// so the order never changes between refreshes. The database returns hash
// fields in no fixed order.
const idOf = (x: object) => String((x as { id?: string; slug?: string }).id ?? (x as { slug?: string }).slug ?? "");
const byCreated = <T extends { createdAt: string }>(a: T, b: T) =>
  a.createdAt.localeCompare(b.createdAt) || idOf(a).localeCompare(idOf(b));

export async function loadWorkspace(): Promise<Workspace> {
  const config = await ensureConfig();
  const [items, accounts, members, runs] = await Promise.all([
    kv().hgetall<Item>(K.items),
    kv().hgetall<Account>(K.accounts),
    kv().hgetall<Member>(K.members),
    kv().hgetall<Run>(K.runs),
  ]);
  return {
    config,
    items: Object.values(items).sort(byCreated),
    accounts: Object.values(accounts).sort(byCreated),
    members: Object.values(members).sort(byCreated),
    runs: Object.values(runs).sort(byCreated),
  };
}

// Replace everything (reset, clear, import).
export async function writeWorkspace(ws: Workspace): Promise<void> {
  await kv().del(K.items, K.accounts, K.members, K.runs);
  await Promise.all([
    kv().hsetMany(K.items, Object.fromEntries(ws.items.map((i) => [i.id, i]))),
    kv().hsetMany(K.accounts, Object.fromEntries(ws.accounts.map((a) => [a.slug, a]))),
    kv().hsetMany(K.members, Object.fromEntries(ws.members.map((m) => [m.id, m]))),
    kv().hsetMany(K.runs, Object.fromEntries(ws.runs.map((r) => [r.id, r]))),
  ]);
  await kv().set(K.config, ws.config);
}

// ---------- single records ----------

export async function putItem(item: Item) {
  await ensureConfig();
  await kv().hset(K.items, item.id, { ...item, updatedAt: now() });
}
export async function deleteItem(id: string) {
  await kv().hdel(K.items, id);
}
export async function putAccount(a: Account) {
  await ensureConfig();
  await kv().hset(K.accounts, a.slug, { ...a, updatedAt: now() });
}
export async function deleteAccount(slug: string) {
  await kv().hdel(K.accounts, slug);
}
export async function putMember(m: Member) {
  await ensureConfig();
  await kv().hset(K.members, m.id, m);
}
export async function deleteMember(id: string) {
  await kv().hdel(K.members, id);
}
export async function putRun(r: Run) {
  await ensureConfig();
  await kv().hset(K.runs, r.id, r);
}
export async function setConfig(patch: Partial<Config>) {
  const c = await ensureConfig();
  await kv().set(K.config, { ...c, ...patch });
}

// ---------- demo controls ----------

export async function saveAsDemoStart() {
  const ws = await loadWorkspace();
  await kv().set(K.start, ws);
  return ws;
}

// Restore the saved demo start; else the old v1 demo start; else the sample workspace.
export async function resetToDemoStart() {
  const start = await kv().get<Workspace>(K.start);
  const v1start = start ? null : await kv().get<Vault>(K.v1start);
  const ws = start ?? (v1start ? migrateV1(v1start) : sampleWorkspace());
  await writeWorkspace(ws);
  return ws;
}

// Empty the vault: items, accounts and runs go; members and settings stay.
export async function clearAll() {
  const ws = await loadWorkspace();
  const empty: Workspace = { ...ws, items: [], accounts: [], runs: [] };
  await writeWorkspace(empty);
  return empty;
}

// ---------- errors (for the health page) ----------

export type LoggedError = { at: string; where: string; message: string };

export async function logError(where: string, message: string) {
  try {
    await kv().lpush(K.errors, { at: now(), where, message: message.slice(0, 300) }, 20);
  } catch {
    // the database itself may be what failed; nothing more to do
  }
}
export async function recentErrors(n = 5): Promise<LoggedError[]> {
  return kv().lrange<LoggedError>(K.errors, n);
}
