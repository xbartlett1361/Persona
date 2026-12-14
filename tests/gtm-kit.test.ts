// Onboarding Phase 3: the Founding GTM team kit, and picking a kit from the upload. Fictional data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { detectKit } from "../lib/setup";
import { findKit } from "../lib/kits";
import { segmentsOf, accountLabel } from "../lib/model";
import { realWs, tools } from "./helpers";

async function fresh() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.accounts = [];
  await writeWorkspace(ws);
  return tools("xander");
}

test("the Founding GTM team kit: label, five formulas, default axes, three starter plays and its hard rules", () => {
  const k = findKit("founding-gtm")!;
  assert.equal(k.label, "Account");
  assert.deepEqual(k.items.filter((i) => i.formula).map((i) => i.title), ["outbound sequence", "battlecard", "exec briefing", "launch plan", "first-call prep"]);
  assert.deepEqual(k.active, ["industry", "buying_committee", "incumbent"]);
  for (const id of ["who_pays", "deal_size", "demand", "shows_3s", "trust", "time_to_value"]) assert.ok(k.axes.some((a) => a.id === id), `stores ${id} as a fact`);
  assert.equal(k.plays.length, 3);
  assert.ok(k.plays.every((p) => p.reason.trim() && k.groups.some((g) => g.label === p.group)));
  const hard = k.items.find((i) => i.area === "hard_rules")!.rules!.map((r) => r.text).join(" ");
  assert.match(hard, /Never invent customer logos or results/);
  assert.match(hard, /competitive claims to public facts/);
});

test("uploading sequences and a battlecard selects the founding GTM kit", async () => {
  assert.equal(detectKit([{ name: "Q3 outbound.docx", type: "sequence" }, { name: "vs Rival.pdf", type: "battlecard" }])?.id, "founding-gtm");
  assert.equal(detectKit([{ name: "Plan.pdf", type: "proposal" }])?.id, "growth-agency");
  assert.equal(detectKit([{ name: "notes.txt", type: "notes" }]), undefined);

  const call = await fresh();
  const r = await call("save_onboarding", { inventory: [
    { name: "Fintech sequence.docx", type: "outbound sequence", account: "Ledgerly" },
    { name: "Health sequence.docx", type: "outbound sequence", account: "Carewise" },
    { name: "Battlecard - Rival AI.pdf", type: "battlecard" },
  ] });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /Starter kit: Founding GTM team \(accounts are called "Account"\), picked from what was uploaded/);
  assert.match(r.text, /Step 1: ask the user only for 1 more outbound sequence/);
  const ws = await loadWorkspace();
  assert.equal(ws.config.kit, "founding-gtm");
  assert.equal(accountLabel(ws), "Account");
  assert.deepEqual(segmentsOf(ws)?.axes, ["industry", "buying_committee", "incumbent"]);
  assert.ok(ws.config.axes.some((a) => a.id === "incumbent") && ws.config.axes.some((a) => a.id === "time_to_value"));
  const plays = ws.items.filter((i) => i.type === "play");
  assert.equal(plays.length, 3);
  assert.ok(plays.every((p) => p.starter && p.source === "starter-kit"), "clearly marked as starter defaults");
  assert.ok(ws.items.some((i) => i.id === "kit-founding-gtm-battlecard" && i.formula));

  // The battlecard formula loads for a battlecard task.
  const ctx = await call("get_context", { task: "Write a battlecard against Rival AI" });
  assert.match(ctx.text, /### battlecard/);
  assert.doesNotMatch(ctx.text, /### outbound sequence/);
});

test("the user can switch kits: starter items swap, what the team learned stays", async () => {
  const call = await fresh();
  await call("save_onboarding", { inventory: [{ name: "a.docx", type: "sequence" }, { name: "b.pdf", type: "battlecard" }] });
  await call("save_onboarding", { share: "team", standards: [{ area: "hard_rules", text: "Never send on Fridays.", sources: ["ops notes.txt"] }] });
  const r = await call("save_onboarding", { kit: "growth-agency" });
  assert.match(r.text, /Starter kit: Growth agency/);
  const ws = await loadWorkspace();
  assert.equal(ws.config.kit, "growth-agency");
  assert.ok(!ws.items.some((i) => i.id.startsWith("kit-founding-gtm-")), "the old kit's starter items are gone");
  assert.ok(ws.items.some((i) => i.id === "kit-growth-agency-proposal"));
  assert.ok(ws.items.some((i) => /Never send on Fridays/.test(i.body)), "learned standards stay");
  assert.ok(!ws.config.axes.some((a) => a.id === "incumbent"), "the old kit's axes go");
  assert.equal(accountLabel(ws), "Client");
});
