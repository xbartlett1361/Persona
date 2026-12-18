// v3 Phase 1: runs link to accounts, grouping suggestions, workspaces (switch,
// clone, delete) and the read-only teammate. All data is fictional.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV, kv } from "../lib/kv";
import { loadWorkspace, writeWorkspace, putAccount } from "../lib/repo";
import { registerTools, READ_ONLY } from "../lib/tools";
import { groupSuggestion } from "../lib/accounts";
import { fuzzyAccount, linkAccount } from "../lib/linking";
import { createWorkspace, deleteWorkspace, setActive, listWorkspaces, purgeExpired } from "../lib/workspaces";
import { inWorkspace, pinned, activeId, MAIN } from "../lib/scope";
import { realWs, item, account, at, spec } from "./helpers";

function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user);
  // Each call is one request, pinned to the active workspace like the real route.
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
    return { text: r.content[0].text, error: !!r.isError };
  };
}

const axes = [
  { id: "who_pays", name: "Who pays" },
  { id: "deal_size", name: "Deal size" },
];

test("client 'Acme' asks before creating Acme, then links the run to it; task text alone never asks", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const call = tools();
  // Task text never creates or proposes an account: only the client/project argument does.
  const bare = await call("get_context", { task: "Draft a proposal for Acme" });
  assert.doesNotMatch(bare.text, /needs_confirmation|New account/);
  assert.equal((await loadWorkspace()).config.placeQuestions?.length ?? 0, 0);
  const r = await call("get_context", { task: "Draft a proposal for Acme", client: "Acme" });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /needs_confirmation: "Acme" isn't in Persona yet/);
  assert.match(r.text, /New account: Acme\? Account \/ Project \/ Neither/);
  let ws = await loadWorkspace();
  assert.ok(!ws.accounts.some((a) => a.name === "Acme"), "nothing created silently");
  assert.equal(ws.runs.at(-1)?.account, undefined);
  assert.equal(ws.config.placeQuestions?.[0]?.name, "Acme", "the question waits in the vault Inbox");
  assert.match((await call("add_place", { name: "Acme", kind: "account" })).text, /Account Acme added/);
  await call("get_context", { task: "Draft a proposal for Acme", client: "Acme" });
  ws = await loadWorkspace();
  const acme = ws.accounts.find((a) => a.name === "Acme");
  assert.ok(acme, "account created after the answer");
  assert.equal(ws.config.placeQuestions?.length, 0);
  assert.equal(ws.runs.at(-1)?.account, acme.slug, "run linked");

  // A second run finds the same account, without creating another.
  const again = await call("get_context", { task: "write a follow-up email to acme after the call" });
  assert.doesNotMatch(again.text, /New account/);
  ws = await loadWorkspace();
  assert.equal(ws.accounts.filter((a) => a.name === "Acme").length, 1);
  assert.equal(ws.runs.at(-1)?.account, acme.slug);
});

test("a short name finds the existing account ('Acme' → 'Acme Robotics'), and ambiguity never guesses", () => {
  const ws = { accounts: [account("acme-robotics", "Acme Robotics"), account("brightline", "Brightline Health")] };
  assert.equal(fuzzyAccount(ws, "Acme")?.slug, "acme-robotics");
  assert.equal(fuzzyAccount(ws, "Brightlne Health")?.slug, "brightline", "small typo");
  const two = { accounts: [account("acme-robotics", "Acme Robotics"), account("acme-foods", "Acme Foods")] };
  assert.equal(fuzzyAccount(two, "Acme"), undefined);
  const full = { ...realWs(), accounts: [account("acme-robotics", "Acme Robotics")] };
  // From the task text, only an existing account's whole name counts; a partial one is never guessed.
  assert.equal(linkAccount(full, "Draft a proposal for Acme Robotics")?.account?.slug, "acme-robotics");
  assert.equal(linkAccount(full, "Draft a proposal for Acme"), undefined);
  assert.equal(linkAccount(full, "Write a cold email to Gamma Labs about their launch"), undefined);
  assert.equal(linkAccount(full, "prep notes", "acme")?.account?.slug, "acme-robotics", "client argument wins");
});

test("with 3+ accounts a grouping suggestion appears, and nothing regroups until it's accepted", async () => {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.config.axes = axes;
  ws.accounts = [
    account("a", "Alpha", "", { signals: { who_pays: "SMB", deal_size: "$5-50K" } }),
    account("b", "Beta", "", { signals: { who_pays: "SMB", deal_size: "$5-50K" } }),
  ];
  await writeWorkspace(ws);
  assert.equal(groupSuggestion(await loadWorkspace()), null, "2 accounts: no suggestion yet");

  await putAccount(account("c", "Gamma", "", { signals: { who_pays: "Enterprise", deal_size: "$50K+" } }));
  await putAccount(account("d", "Delta", "", { signals: { who_pays: "Enterprise", deal_size: "$50K+" } }));
  const s = groupSuggestion(await loadWorkspace());
  assert.ok(s, "suggestion appears");
  assert.ok(s.groups.length >= 2);
  const before = await loadWorkspace();
  assert.ok(before.accounts.every((a) => !a.group), "nothing regrouped");

  // Accepting applies it; then the suggestion goes away.
  for (const g of s.groups) for (const slug of g.accounts) {
    const a = before.accounts.find((x) => x.slug === slug)!;
    await putAccount({ ...a, group: g.label });
  }
  assert.equal(groupSuggestion(await loadWorkspace()), null);

  // A rejected suggestion stays hidden.
  const ws2 = await loadWorkspace();
  for (const a of ws2.accounts) await putAccount({ ...a, group: undefined });
  const s2 = groupSuggestion(await loadWorkspace())!;
  const after = await loadWorkspace();
  await writeWorkspace({ ...after, config: { ...after.config, dismissedGroupings: [s2.key] } });
  assert.equal(groupSuggestion(await loadWorkspace()), null);
});

test("switching the active workspace changes what both connector links return", async () => {
  useKV(new MemoryKV());
  const mine = realWs();
  mine.items.push(item({ id: "my-rule", type: "lesson", title: "MAIN-WORKSPACE-RULE" }));
  await writeWorkspace(mine);
  const w = await createWorkspace({ name: "Northwind demo", kind: "prospect", from: { empty: true } });
  await inWorkspace(w.id, async () => {
    const ws = await loadWorkspace();
    await writeWorkspace({ ...ws, items: [item({ id: "their-rule", type: "lesson", title: "PROSPECT-WORKSPACE-RULE" })] });
  });

  const xander = tools("xander");
  const teammate = tools("teammate");
  for (const call of [xander, teammate]) {
    const r = await call("get_context", { task: "Write a cold email" });
    assert.match(r.text, /MAIN-WORKSPACE-RULE/);
    assert.doesNotMatch(r.text, /PROSPECT-WORKSPACE-RULE/);
  }
  await setActive(w.id);
  for (const call of [xander, teammate]) {
    const r = await call("get_context", { task: "Write a cold email" });
    assert.equal(r.error, false, r.text);
    assert.match(r.text, /PROSPECT-WORKSPACE-RULE/);
    assert.doesNotMatch(r.text, /MAIN-WORKSPACE-RULE/);
  }
  // Saves land in the active workspace only.
  await xander("save_lesson", { spec: spec(), rule: "Lead with the pilot price", scope: "me" });
  assert.ok((await loadWorkspace()).items.some((i) => i.body.includes("pilot price") || i.title.includes("pilot price")));
  assert.ok(!(await inWorkspace(MAIN, loadWorkspace)).items.some((i) => i.body.includes("pilot price") || i.title.includes("pilot price")));
});

test("deleting a workspace leaves no keys behind, and the active link falls back to yours", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const w = await createWorkspace({ name: "Delete me", from: { kit: "growth-agency" } });
  await setActive(w.id);
  await tools()("get_context", { task: "Draft a proposal for Initech" });
  const prefix = `persona:w:${w.id}:`;
  assert.ok((await kv().keys(prefix)).length > 0, "it had data");
  await deleteWorkspace(w.id);
  assert.deepEqual(await kv().keys(prefix), []);
  assert.ok(!(await listWorkspaces()).some((x) => x.id === w.id));
  assert.equal(await activeId(), MAIN);
  assert.ok((await loadWorkspace()).items.length > 0, "your own workspace untouched");
});

test("prospect workspaces auto-delete after 14 days; yours never does", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const w = await createWorkspace({ name: "Expiring", from: { empty: true } });
  assert.ok(w.deleteAt);
  const days = (Date.parse(w.deleteAt!) - Date.parse(w.createdAt)) / 86_400_000;
  assert.ok(Math.abs(days - 14) < 0.01);
  assert.deepEqual(await purgeExpired(Date.now()), []);
  assert.deepEqual(await purgeExpired(Date.now() + 15 * 86_400_000), ["Expiring"]);
  assert.deepEqual((await listWorkspaces()).map((x) => x.id), [MAIN]);
});

test("cloning from my workspace copies the playbook only, never accounts, examples or lessons", async () => {
  useKV(new MemoryKV());
  const mine = realWs();
  mine.config.axes = axes;
  mine.accounts = [account("client-x", "Client X", "secret brief")];
  mine.items = [
    item({ id: "voice", type: "profile_section", title: "Voice", body: "Short and warm." }),
    item({ id: "skill", type: "skill", title: "Pilot proposal", body: "1. Problem 2. Pilot" }),
    item({ id: "ex", type: "example", title: "Client X proposal", body: "client text", account: "client-x" }),
    item({ id: "acct-lesson", type: "lesson", title: "Client X likes bullets", scope: "account:client-x" }),
    item({ id: "team-lesson", type: "lesson", title: "Team lesson" }),
    item({ id: "personal", type: "profile_section", title: "My notes", scope: "me", owner: "xander" }),
  ];
  await writeWorkspace(mine);
  const w = await createWorkspace({ name: "Clone", from: { mine: true } });
  const clone = await inWorkspace(w.id, loadWorkspace);
  assert.deepEqual(clone.items.map((i) => i.id).sort(), ["skill", "voice"]);
  assert.equal(clone.accounts.length, 0);
  assert.equal(clone.runs.length, 0);
  assert.deepEqual(clone.config.axes.map((a) => a.id), ["who_pays", "deal_size"]);
  assert.ok(clone.members.some((m) => m.id === "teammate"), "teammate link works there too");
});

test("teammate (ChatGPT): reading works, and a refused save returns the friendly message", async () => {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.members = [
    ...ws.members.filter((m) => m.id !== "teammate"),
    { id: "teammate", name: "teammate", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at, readOnly: true },
  ];
  await writeWorkspace(ws);
  const call = tools("teammate");
  const r = await call("get_context", { task: "Draft a proposal for Umbrella Labs" });
  assert.equal(r.error, false);
  assert.match(r.text, /Run ID:/);
  assert.doesNotMatch(r.text, /New account/, "read-only is never asked (it can't answer)");
  assert.ok(!(await loadWorkspace()).accounts.some((a) => a.name === "Umbrella Labs"), "read-only never creates accounts");
  const before = (await loadWorkspace()).items.length;
  const save = await call("save_lesson", { spec: spec(), rule: "Always lead with price", scope: "team" });
  assert.equal(save.text, READ_ONLY);
  assert.equal(READ_ONLY, "Saving isn't available in this app. Open the vault to save.");
  assert.equal((await loadWorkspace()).items.length, before);
});
