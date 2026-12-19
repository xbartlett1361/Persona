// Reading and writing the workspace. Every item, account, member and run has
// its own key inside a Redis hash, so two saves at the same moment both land.
// (Two edits to the SAME item at the same instant: the later one wins.)
import { kv } from "./kv";
import type { Workspace, Item, Account, Member, Run, Config, Note, FileRecord, SystemRun, SendCheck } from "./types";
import type { Vault } from "./v1";
import { migrateV1, sampleWorkspace } from "./migrate";
import { now } from "./util";
import { delBlobs } from "./blobstore";
import { currentPrefix, prefixOf, MAIN } from "./scope";

// Keys for the current workspace (see scope.ts). "main" keeps the original
// persona:v2:* keys; other workspaces live under persona:w:<id>:*.
export async function keys() {
  const p = await currentPrefix();
  return {
    prefix: p,
    config: `${p}:config`,
    items: `${p}:items`,
    accounts: `${p}:accounts`,
    members: `${p}:members`,
    runs: `${p}:runs`,
    notes: `${p}:notes`,
    files: `${p}:files`,
    sysruns: `${p}:sysruns`, // v10: runs of scheduled Systems
    checks: `${p}:send-checks`, // v10: check_before_send results (kept out of the workspace payload)
    replay: `${p}:replay`, // v10: answers to writes that carried a dedupe_key
    fileText: `${p}:file-text`, // id -> text twin (kept out of the workspace payload)
    fileThumbs: `${p}:file-thumbs`, // id -> page-1 thumbnail (data URL)
    start: `${p}:demo-start`,
    v1: p === prefixOf(MAIN) ? "persona:vault" : `${p}:no-v1`, // the old single document: main only, never deleted
    v1start: p === prefixOf(MAIN) ? "persona:demo-start" : `${p}:no-v1-start`,
  };
}
const ERRORS = "persona:v2:errors";
const EMPTY_V1: Vault = { profiles: {}, team: {}, clients: {}, lessons: [], examples: [] };

// First request after the upgrade: build v2 from the old data (or an empty
// workspace on a fresh install: sample data lives only in the Demo workspace). Config is written last, so a half-finished
// migration simply runs again (IDs are deterministic, so nothing duplicates).
async function ensureConfig(forWrite = false): Promise<Config> {
  const K = await keys();
  const c = await kv().get<Config>(K.config);
  if (c) return c;
  // Prospect workspaces are only ever created by the admin page. No config means
  // it was deleted: reads see it empty, writes refuse (so nothing is recreated).
  if (K.prefix !== prefixOf(MAIN)) {
    if (forWrite) throw new Error("this workspace was deleted. Pick another one on the admin page");
    return { schema: 2, demoMode: false, axes: [], createdAt: now() };
  }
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
  const ws = migrateV1(v1 ?? EMPTY_V1);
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
  const K = await keys();
  const config = await ensureConfig();
  const [items, accounts, members, runs, notes, files, sysruns] = await Promise.all([
    kv().hgetall<Item>(K.items),
    kv().hgetall<Account>(K.accounts),
    kv().hgetall<Member>(K.members),
    kv().hgetall<Run>(K.runs),
    kv().hgetall<Note>(K.notes),
    kv().hgetall<FileRecord>(K.files),
    kv().hgetall<SystemRun>(K.sysruns),
  ]);
  return {
    config,
    items: Object.values(items).sort(byCreated),
    accounts: Object.values(accounts).sort(byCreated),
    members: Object.values(members).sort(byCreated),
    runs: Object.values(runs).sort(byCreated),
    notes: Object.values(notes).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
    files: Object.values(files).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
    sysruns: Object.values(sysruns).sort(byCreated),
  };
}

// Replace everything (reset, clear, import). Files that don't survive lose their
// stored originals, text twins and thumbnails too (nothing is left behind).
export async function writeWorkspace(ws: Workspace): Promise<void> {
  const K = await keys();
  const before = Object.values(await kv().hgetall<FileRecord>(K.files));
  const keep = new Map((ws.files ?? []).map((f) => [f.id, new Set([f.blob, ...f.versions.map((v) => v.blob)])]));
  const goneBlobs = before.flatMap((f) => [f.blob, ...f.versions.map((v) => v.blob)].filter((b) => !keep.get(f.id)?.has(b)));
  const goneIds = before.filter((f) => !keep.has(f.id)).map((f) => f.id);
  if (goneBlobs.length) await delBlobs(goneBlobs).catch((e) => logError("files cleanup", String(e)));
  for (const id of goneIds) {
    await kv().hdel(K.fileText, id);
    await kv().hdel(K.fileThumbs, id);
  }
  await kv().del(K.items, K.accounts, K.members, K.runs, K.notes, K.files, K.sysruns);
  await Promise.all([
    kv().hsetMany(K.items, Object.fromEntries(ws.items.map((i) => [i.id, i]))),
    kv().hsetMany(K.accounts, Object.fromEntries(ws.accounts.map((a) => [a.slug, a]))),
    kv().hsetMany(K.members, Object.fromEntries(ws.members.map((m) => [m.id, m]))),
    kv().hsetMany(K.runs, Object.fromEntries(ws.runs.map((r) => [r.id, r]))),
    kv().hsetMany(K.notes, Object.fromEntries((ws.notes ?? []).map((n) => [n.id, n]))),
    kv().hsetMany(K.files, Object.fromEntries((ws.files ?? []).map((f) => [f.id, f]))),
    kv().hsetMany(K.sysruns, Object.fromEntries((ws.sysruns ?? []).map((r) => [r.id, r]))),
  ]);
  await kv().set(K.config, ws.config);
}

// ---------- single records ----------

export async function putItem(item: Item) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.items, item.id, { ...item, updatedAt: now() });
}
export async function deleteItem(id: string) {
  const K = await keys();
  await kv().hdel(K.items, id);
}
export async function putAccount(a: Account) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.accounts, a.slug, { ...a, updatedAt: now() });
}
export async function deleteAccount(slug: string) {
  const K = await keys();
  await kv().hdel(K.accounts, slug);
}
export async function deleteRun(id: string) {
  const K = await keys();
  await kv().hdel(K.runs, id);
}
export async function putMember(m: Member) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.members, m.id, m);
}
export async function deleteMember(id: string) {
  const K = await keys();
  await kv().hdel(K.members, id);
}
export async function putNote(n: Note) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.notes, n.id, n);
}
export async function putFile(f: FileRecord) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.files, f.id, { ...f, updated_at: now() });
}
export async function deleteFileRecord(id: string) {
  const K = await keys();
  await Promise.all([kv().hdel(K.files, id), kv().hdel(K.fileText, id), kv().hdel(K.fileThumbs, id)]);
}
export async function getFileText(id: string): Promise<string> {
  const K = await keys();
  return (await kv().hget<{ t: string }>(K.fileText, id))?.t ?? "";
}
export async function putFileText(id: string, text: string) {
  const K = await keys();
  await kv().hset(K.fileText, id, { t: text }); // wrapped: the database would turn text like "123" into a number
}
export async function getThumb(id: string): Promise<string | undefined> {
  const K = await keys();
  return (await kv().hget<{ t: string }>(K.fileThumbs, id))?.t;
}
export async function dropThumb(id: string) {
  const K = await keys();
  await kv().hdel(K.fileThumbs, id);
}
export async function putThumb(id: string, dataUrl: string) {
  const K = await keys();
  await kv().hset(K.fileThumbs, id, { t: dataUrl });
}
export async function putRun(r: Run) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.runs, r.id, r);
}
export async function putSysRun(r: SystemRun) {
  const K = await keys();
  await ensureConfig(true);
  await kv().hset(K.sysruns, r.id, r);
}
export async function putSendCheck(c: SendCheck) {
  const K = await keys();
  await kv().hset(K.checks, c.id, c);
}
export async function getSendCheck(id: string): Promise<SendCheck | null> {
  const K = await keys();
  return kv().hget<SendCheck>(K.checks, id);
}
// A write that carried a dedupe_key: its answer, so a retry replays instead of saving twice.
export async function getReplay(key: string): Promise<unknown | null> {
  const K = await keys();
  return kv().hget(K.replay, key);
}
export async function putReplay(key: string, value: unknown) {
  const K = await keys();
  await kv().hset(K.replay, key, value);
}
export async function setConfig(patch: Partial<Config>) {
  const K = await keys();
  const c = await ensureConfig(true);
  await kv().set(K.config, { ...c, ...patch });
}

// ---------- demo controls ----------

export async function saveAsDemoStart() {
  const K = await keys();
  const ws = await loadWorkspace();
  await kv().set(K.start, ws);
  return ws;
}

// Restore the saved demo start; else the old v1 demo start; else the sample workspace.
export async function resetToDemoStart() {
  const K = await keys();
  // My workspace never gets demo data back. "Reset demo" lives in the Demo workspace.
  if (K.prefix === prefixOf(MAIN)) throw new Error("My workspace has no demo to reset. Switch to the Demo workspace on /admin");
  const start = await kv().get<Workspace>(K.start);
  if (!start && K.prefix !== prefixOf(MAIN)) throw new Error("this workspace has no demo start saved yet");
  const v1start = start ? null : await kv().get<Vault>(K.v1start);
  const ws = start ?? (v1start ? migrateV1(v1start) : sampleWorkspace());
  await writeWorkspace(ws);
  return ws;
}

// Empty the vault: items, accounts and runs go; members and settings stay.
export async function clearAll() {
  const ws = await loadWorkspace();
  const empty: Workspace = { ...ws, items: [], accounts: [], runs: [], notes: [], files: [] };
  await writeWorkspace(empty);
  return empty;
}

// ---------- errors (for the health page) ----------

export type LoggedError = { at: string; where: string; message: string };

export async function logError(where: string, message: string) {
  try {
    await kv().lpush(ERRORS, { at: now(), where, message: message.slice(0, 300) }, 20);
  } catch {
    // the database itself may be what failed; nothing more to do
  }
}
export async function recentErrors(n = 5): Promise<LoggedError[]> {
  return kv().lrange<LoggedError>(ERRORS, n);
}
