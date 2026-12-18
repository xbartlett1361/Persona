// The vault redesign: stable order, the config safety net, "Group by", and
// the free in-chat onboarding tool.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV, kv } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools } from "../lib/tools";
import { bucketAccounts, GROUP } from "../lib/grouping-shared";
import { buildContext } from "../lib/context";
import { realWs, item, account, at } from "./helpers";

function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await ((c) => cbs[c.name](c.args))(legacyCall(name, args));
    return { text: r.content[0].text, error: !!r.isError };
  };
}

test("records with the same timestamp always come back in the same order", async () => {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.members = [
    { id: "zed", name: "zed", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at },
    { id: "amy", name: "amy", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at },
  ];
  ws.items = [item({ id: "b", type: "lesson", title: "B" }), item({ id: "a", type: "lesson", title: "A" })];
  await writeWorkspace(ws);
  const one = await loadWorkspace();
  assert.deepEqual(one.members.map((m) => m.id), ["amy", "zed"]);
  assert.deepEqual(one.items.map((i) => i.id), ["a", "b"]);
});

test("a missing config never wipes existing data", async () => {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.items.push(item({ id: "keep-me", type: "lesson", title: "Keep me" }));
  await writeWorkspace(ws);
  await kv().del("persona:v2:config");
  const after = await loadWorkspace();
  assert.ok(after.items.some((i) => i.id === "keep-me"), "data survives");
  assert.equal(after.items.length, ws.items.length);
});

test("Group by buckets accounts by learned group or by any axis, 'not set' last", () => {
  const accts = [
    account("a", "A", "", { group: "Owner-led SMB", signals: { who_pays: "SMB" } }),
    account("b", "B", "", { group: "owner-led smb", signals: { who_pays: "Enterprise" } }),
    account("c", "C", "", { signals: { who_pays: "SMB" } }),
    account("d", "D", "", { group: "Enterprise", signals: {} }),
  ];
  const byGroup = bucketAccounts(accts, GROUP);
  assert.deepEqual(byGroup.map((b) => [b.label, b.accounts.length]), [["Owner-led SMB", 2], ["Enterprise", 1], ["Ungrouped", 1]]);
  const byPays = bucketAccounts(accts, "who_pays");
  assert.deepEqual(byPays.map((b) => [b.label, b.accounts.map((a) => a.slug).join("")]), [["SMB", "ac"], ["Enterprise", "b"], ["Not set", "d"]]);
});

test("save_onboarding (free, in chat) saves the five parts and corrections, and get_context uses them", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const call = tools("jordan");
  const r = await call("save_onboarding", {
    voice: { summary: "Short and warm.", rules: ["Open with one line about their news", "Sign off with first name only"], sources: ["sent-emails.mbox"] },
    templates: [{ name: "Pilot proposal", structure: "1. Problem 2. Pilot 3. Price", used_for: "proposals" }],
    research: { summary: "Reads their last 3 posts.", steps: ["Check LinkedIn", "Check press"] },
    past_clients: [{ name: "Fictional Bakery Co", signals: [{ axis: "Who pays", value: "SMB owner" }], what_worked: "A two-week pilot.", pattern: "Start small, price as a pilot." }],
    pipeline: [{ name: "Example Dental", stage: "first call done", next_step: "send proposal", signals: [{ axis: "deal_size", value: "$5-50K" }] }],
    corrections: [{ part: "voice", text: "Never use exclamation marks." }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /3 profile sections, 2 accounts, 1 past-work pattern, 1 lesson/);
  const ws = await loadWorkspace();
  const bakery = ws.accounts.find((a) => a.name === "Fictional Bakery Co");
  assert.equal(bakery?.signals.who_pays, "SMB owner", "axis name mapped to its id");
  assert.equal(ws.accounts.find((a) => a.name === "Example Dental")?.signals.deal_size, "$5-50K");
  const ctx = buildContext(ws, { user: "jordan", task: "Write a cold email to Example Dental", account: "Example Dental" });
  assert.match(ctx.markdown, /Open with one line about their news/);
  assert.match(ctx.markdown, /Never use exclamation marks/);
  const other = buildContext(ws, { user: "xander", task: "Write a cold email" });
  assert.doesNotMatch(other.markdown, /Never use exclamation marks/, "personal lessons stay personal");

  // Partial input is fine, and running it twice doesn't duplicate sections.
  const again = await call("save_onboarding", { voice: { summary: "Short.", rules: [] } });
  assert.equal(again.error, false);
  const ws2 = await loadWorkspace();
  assert.equal(ws2.items.filter((i) => i.id === "me-jordan-learned-voice").length, 1);
});

test("names keep their capitals; links use a lowercase id so it's always the same person", async () => {
  const { userId, displayName } = await import("../lib/names-shared");
  const { normalizeUser } = await import("../lib/util");
  assert.equal(userId("Xander"), "xander");
  assert.equal(userId("  Jordan Lee "), "jordan-lee");
  assert.equal(normalizeUser("Xander"), "xander", "a link typed with capitals reaches the same person");
  assert.equal(normalizeUser("Jordan%20Lee"), "jordan-lee");
  const ws = realWs();
  ws.members = [{ id: "jordan-lee", name: "Jordan Lee", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at }];
  assert.equal(displayName(ws, "jordan-lee"), "Jordan Lee");
  assert.equal(displayName(ws, "someone"), "someone");
});
