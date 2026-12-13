// Moves the old single-document vault (v1) into the new per-item shape (v2)
// without losing anything. The old document is never deleted: it stays in
// Redis under "persona:vault" as a backup.
//
// IDs are deterministic (same input -> same IDs), so if two requests migrate at
// the same moment they write identical records instead of duplicates.
import type { Vault } from "./v1";
import { seedVault } from "./v1-seed";
import type { Workspace, Item, Account, Member } from "./types";
import { classifySection } from "./routing";
import { slugify, now } from "./util";

export function migrateV1(v: Vault, opts: { demo?: boolean } = {}): Workspace {
  const at = now();
  const seed = seedVault();
  const items: Item[] = [];
  const base = { createdAt: at, updatedAt: at, source: "migration" as const, status: "active" as const };

  // Personal profiles -> "You" sections, always included for their owner.
  for (const [user, sections] of Object.entries(v.profiles ?? {})) {
    for (const [section, body] of Object.entries(sections)) {
      items.push({ ...base, id: `me-${user}-${slugify(section)}`, type: "profile_section", scope: "me", owner: user, title: section, body, always: true });
    }
  }

  // Team sections -> profile sections (voice, design), skills or systems, tagged with the tasks they serve.
  for (const [section, body] of Object.entries(v.team ?? {})) {
    const c = classifySection(section);
    items.push({
      ...base, id: `team-${slugify(section)}`, type: c.type, scope: "team", owner: "team", title: section, body,
      tasks: c.tasks, always: c.always,
      sample: opts.demo || seed.team[section] === body || undefined,
    });
  }

  // Lessons keep their IDs. A team lesson for one client becomes an account lesson.
  for (const l of v.lessons ?? []) {
    items.push({
      ...base, id: l.id, type: "lesson", owner: l.user, title: l.rule, body: "",
      createdAt: l.createdAt, updatedAt: l.createdAt,
      scope: l.scope === "team" ? (l.client ? `account:${l.client}` : "team") : "me",
      account: l.scope === "me" ? l.client : undefined,
      sample: opts.demo || undefined,
    });
  }

  // Examples keep their IDs; a client example belongs to that account.
  for (const e of v.examples ?? []) {
    items.push({
      ...base, id: e.id, type: "example", owner: e.user, title: e.title, body: e.content,
      createdAt: e.createdAt, updatedAt: e.createdAt,
      scope: e.client ? `account:${e.client}` : "team", account: e.client,
      sample: opts.demo || undefined,
    });
  }

  // Client briefs -> Accounts.
  const seedBriefs = new Set(Object.values(seed.clients).map((c) => c.brief));
  const accounts: Account[] = Object.entries(v.clients ?? {}).map(([slug, c]) => ({
    slug, name: c.name, brief: c.brief, signals: {}, owner: "team", createdAt: at, updatedAt: at, source: "migration",
    sample: opts.demo || seedBriefs.has(c.brief) || undefined,
  }));

  // Everyone who appears in the data becomes a member. They keep seeing every
  // account (as before); new members only see accounts assigned to them.
  const users = new Set(["xander", "teammate", ...Object.keys(v.profiles ?? {}), ...(v.lessons ?? []).map((l) => l.user), ...(v.examples ?? []).map((e) => e.user)]);
  const members: Member[] = [...users].map((id) => ({ id, name: id, role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at }));

  return { config: { schema: 2, demoMode: !!opts.demo, axes: [], createdAt: at }, items, accounts, members, runs: [] };
}

// The demo workspace: the old seed file, everything marked SAMPLE, demo mode on.
export function sampleWorkspace(): Workspace {
  return migrateV1(seedVault(), { demo: true });
}
