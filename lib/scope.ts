// Which workspace a request reads and writes. Every connector link and the vault
// follow the workspace marked active on the admin page; admin actions can target
// any workspace explicitly with inWorkspace().
import { AsyncLocalStorage } from "node:async_hooks";
import { kv } from "./kv";
import { isUnavailable } from "./db";

export const MAIN = "main"; // your own workspace: keeps the original storage keys
const ACTIVE_KEY = "persona:active";
const als = new AsyncLocalStorage<string>();

// Storage prefix for a workspace. "main" keeps the keys it always had, so the
// existing data is simply "my workspace" with nothing to migrate.
export const prefixOf = (id: string) => (id === MAIN ? "persona:v2" : `persona:w:${id}`);

export async function activeId(): Promise<string> {
  // No database: carry on as "main" so the request fails at its first real read with the plain retry message.
  try { return (await kv().get<string>(ACTIVE_KEY)) ?? MAIN; } catch (e) { if (isUnavailable(e)) return MAIN; throw e; }
}
export async function setActiveId(id: string) {
  await kv().set(ACTIVE_KEY, id);
}

// The workspace this code is working on: an explicit inWorkspace() wins, else the active one.
export async function currentId(): Promise<string> {
  return als.getStore() ?? (await activeId());
}
export async function currentPrefix(): Promise<string> {
  return prefixOf(await currentId());
}

export function inWorkspace<T>(id: string, fn: () => Promise<T>): Promise<T> {
  return als.run(id, fn);
}

// Pin a whole request to the workspace that was active when it arrived, so a
// switch on the admin page mid-request can't split its reads and writes.
export async function pinned<T>(fn: () => Promise<T>): Promise<T> {
  return als.getStore() ? fn() : inWorkspace(await activeId(), fn);
}
