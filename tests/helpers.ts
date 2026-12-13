// Shared test fixtures. All data here is fictional.
import { sampleWorkspace } from "../lib/migrate";
import type { Workspace, Item, Account } from "../lib/types";

export const at = "2026-01-01T00:00:00.000Z";
export const demoWs = (): Workspace => sampleWorkspace(); // demo mode on, sample data visible
export const realWs = (): Workspace => ({ ...sampleWorkspace(), config: { ...sampleWorkspace().config, demoMode: false } });

export function item(p: Partial<Item> & Pick<Item, "id" | "type" | "title">): Item {
  return { scope: "team", owner: "xander", body: "", source: "manual", status: "active", createdAt: at, updatedAt: at, ...p };
}
export function account(slug: string, name: string, brief = "", extra: Partial<Account> = {}): Account {
  return { slug, name, brief, signals: {}, owner: "xander", source: "manual", createdAt: at, updatedAt: at, ...extra };
}
