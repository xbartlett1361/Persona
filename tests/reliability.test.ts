// Phase 1: sample data stays out of real work, migration loses nothing, saves don't collide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../lib/context";
import { migrateV1 } from "../lib/migrate";
import { seedVault } from "../lib/v1-seed";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, putItem, putAccount } from "../lib/repo";
import type { Vault } from "../lib/v1";
import { demoWs, realWs, item, account } from "./helpers";

test("sample items never appear in get_context outside demo mode", () => {
  const ws = realWs();
  ws.items.push(item({ id: "real", type: "skill", title: "real skill", body: "REAL-SKILL" }));
  const out = buildContext(ws, { user: "xander", task: "Draft a proposal", account: "Brightwater Outdoors" }).markdown;
  assert.ok(!out.includes("Northlight"), "sample team voice leaked");
  assert.ok(!out.includes("DTC outdoor gear"), "sample account brief leaked");
  assert.match(out, /No brief saved for "Brightwater Outdoors"/);
  assert.ok(out.includes("REAL-SKILL"));
  // ...but they do in demo mode
  assert.ok(buildContext(demoWs(), { user: "xander", task: "x", account: "Brightwater Outdoors" }).markdown.includes("Northlight"));
});

test("migration keeps every section, lesson, example and brief, and marks only untouched seed data as sample", () => {
  const v: Vault = seedVault();
  v.team.voice = "Our real voice."; // edited -> real
  v.team["gtm diagnostic"] = "Run the map first.";
  v.profiles.xander = { "about xander": "Facts." };
  v.clients.acme = { name: "Acme", brief: "Real client." };
  v.lessons.push(
    { id: "l1", rule: "Team rule", scope: "team", user: "xander", createdAt: "2026-01-01" },
    { id: "l2", rule: "Acme rule", scope: "team", user: "xander", client: "acme", createdAt: "2026-01-01" },
    { id: "l3", rule: "My Acme rule", scope: "me", user: "xander", client: "acme", createdAt: "2026-01-01" },
  );
  v.examples.push({ id: "e1", title: "Acme plan", content: "Plan text", client: "acme", user: "xander", createdAt: "2026-01-01" });
  const ws = migrateV1(v);
  const byId = (id: string) => ws.items.find((i) => i.id === id)!;

  assert.equal(ws.config.demoMode, false);
  assert.equal(byId("team-voice").body, "Our real voice.");
  assert.ok(!byId("team-voice").sample, "edited seed section must not be sample");
  assert.ok(byId("team-voice").always);
  assert.ok(byId("team-proposal").sample, "untouched seed section is sample");
  assert.equal(byId("team-gtm-diagnostic").type, "system");
  assert.equal(byId("me-xander-about-xander").scope, "me");
  assert.equal(byId("l1").scope, "team");
  assert.equal(byId("l2").scope, "account:acme");
  assert.equal(byId("l3").scope, "me");
  assert.equal(byId("l3").account, "acme");
  assert.equal(byId("e1").scope, "account:acme");
  assert.equal(ws.accounts.find((a) => a.slug === "acme")!.brief, "Real client.");
  assert.ok(ws.accounts.find((a) => a.name === "Brightwater Outdoors")!.sample);
  const sections = Object.keys(v.team).length + 1, lessons = v.lessons.length, examples = v.examples.length;
  assert.equal(ws.items.length, sections + lessons + examples, "nothing lost");
  assert.deepEqual(migrateV1(v).items.map((i) => i.id), ws.items.map((i) => i.id), "IDs are deterministic");
});

test("two simultaneous saves both persist", async () => {
  useKV(new MemoryKV());
  await loadWorkspace(); // fresh install -> sample workspace
  await Promise.all([
    putItem(item({ id: "a", type: "lesson", title: "Lesson A" })),
    putItem(item({ id: "b", type: "lesson", title: "Lesson B" })),
    putAccount(account("x", "X Corp", "brief X")),
    putAccount(account("y", "Y Corp", "brief Y")),
  ]);
  const ws = await loadWorkspace();
  assert.ok(ws.items.some((i) => i.id === "a") && ws.items.some((i) => i.id === "b"));
  assert.ok(ws.accounts.some((a) => a.slug === "x") && ws.accounts.some((a) => a.slug === "y"));
});

test("first load migrates the old document and leaves it in place", async () => {
  const store = new MemoryKV();
  useKV(store);
  const v = seedVault();
  v.team.voice = "Real voice";
  await store.set("persona:vault", v);
  const ws = await loadWorkspace();
  assert.equal(ws.items.find((i) => i.id === "team-voice")!.body, "Real voice");
  assert.ok(await store.get("persona:vault"), "old document kept as backup");
});
