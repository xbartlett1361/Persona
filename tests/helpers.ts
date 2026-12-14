// Shared test fixtures. All data here is fictional.
import { sampleWorkspace } from "../lib/migrate";
import type { Workspace, Item, Account } from "../lib/types";
import { registerTools } from "../lib/tools";
import { pinned } from "../lib/scope";

export const at = "2026-01-01T00:00:00.000Z";
export const demoWs = (): Workspace => sampleWorkspace(); // demo mode on, sample data visible
export const realWs = (): Workspace => ({ ...sampleWorkspace(), config: { ...sampleWorkspace().config, demoMode: false } });

export function item(p: Partial<Item> & Pick<Item, "id" | "type" | "title">): Item {
  return { scope: "team", owner: "xander", body: "", source: "manual", status: "active", createdAt: at, updatedAt: at, ...p };
}
export function account(slug: string, name: string, brief = "", extra: Partial<Account> = {}): Account {
  return { slug, name, brief, signals: {}, owner: "xander", source: "manual", createdAt: at, updatedAt: at, ...extra };
}

// Call the MCP tools directly, as one user.
type Result = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
export function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<Result>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user, { vault: "https://persona.example/vault/s3cret" });
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => cbs[name](args));
    return { text: r.content[0].text, error: !!r.isError, data: r.structuredContent };
  };
}

