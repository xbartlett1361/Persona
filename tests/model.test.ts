// Onboarding Phase 1: the seven objects (standards, formulas, segments, accounts,
// plays, lessons, examples), source links, the account label, and the play in get_context.
// All data is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../lib/context";
import { kitItems } from "../lib/accounts";
import { accountLabel, playFor, segmentsOf, renderFormula } from "../lib/model";
import { MemoryKV, useKV } from "../lib/kv";
import { writeWorkspace, loadWorkspace } from "../lib/repo";
import { realWs, item, account, tools } from "./helpers";
import type { Workspace } from "../lib/types";

function kitWs(): Workspace {
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.accounts = [];
  ws.config.kit = "growth-agency";
  ws.items.push(...kitItems(ws, "growth-agency", "team"));
  return ws;
}

test("a kit adds standards with reasons, starter plays and source links on every item", () => {
  const ws = kitWs();
  const kit = ws.items.filter((i) => i.source === "starter-kit");
  assert.ok(kit.length > 0);
  assert.ok(kit.every((i) => i.sources?.length && i.starter), "every kit item has a source link and is marked starter");
  const voice = ws.items.find((i) => i.area === "voice")!;
  assert.ok(voice.rules!.every((r) => r.reason && r.sources.length), "each standard rule has a reason and a source");
  assert.match(voice.body, /Why: .*Bends: /, "the body says why and when it bends");
  const plays = ws.items.filter((i) => i.type === "play");
  assert.equal(plays.length, 3);
  assert.ok(plays.every((p) => p.play!.formula && p.play!.angle && p.play!.reason));
  assert.deepEqual(plays.find((p) => p.play!.group === "not searching")!.play!.examples, ["kit-growth-agency-example"], "linked to the example that proves it");
  // Running the kit again doesn't duplicate plays.
  assert.equal(kitItems(ws, "growth-agency", "team").filter((i) => i.type === "play").length, 0);
});

test('"Account" is the generic label; the agency kit calls accounts "Client"', () => {
  const ws = realWs();
  assert.equal(accountLabel(ws), "Account");
  ws.config.kit = "growth-agency";
  assert.equal(accountLabel(ws), "Client");
  assert.deepEqual(segmentsOf(ws)?.axes, ["demand", "trust"]);
  assert.ok(segmentsOf(ws)!.axes.length <= 3);
});

test("get_context for an account in a group returns that group's play and keeps it on the run", () => {
  const ws = kitWs();
  ws.accounts.push(account("vault-bank", "Vault Bank (fictional)", "A regional bank.", { group: "high-trust buyers", signals: { trust: "high-stakes" } }));
  const r = buildContext(ws, { user: "xander", task: "Write a cold email to Vault Bank", account: "Vault Bank (fictional)" });
  assert.match(r.markdown, /## Play for this group: high-trust buyers → borrowed-trust intro/);
  assert.match(r.markdown, /- Formula: email/);
  assert.equal(r.run.play, "kit-growth-agency-play-high-trust-buyers");
  assert.ok(r.used.some((u) => u.type === "play"));

  // A play learned from the team's own work beats the starter default.
  ws.items.push(item({ id: "play-learned", type: "play", title: "x", body: "A partner intro got every meeting.", sources: ["intro-to-bank.eml"],
    play: { group: "High-trust buyers", formula: "email", angle: "partner intro", reason: "A partner intro got every meeting.", examples: [] } }));
  assert.match(buildContext(ws, { user: "xander", task: "Write a cold email", account: "Vault Bank (fictional)" }).markdown, /## Play for this group: High-trust buyers → partner intro/);
});

test("an account that fits a group by its signals gets the play, marked as not set; no group, no play", () => {
  const ws = kitWs();
  ws.accounts.push(
    account("quiet-co", "Quiet Co (fictional)", "", { signals: { demand: "Not searching" } }),
    account("plain-co", "Plain Co (fictional)", "", { signals: { demand: "unknown" } }),
  );
  const quiet = buildContext(ws, { user: "xander", task: "Draft a proposal", account: "Quiet Co (fictional)" }).markdown;
  assert.match(quiet, /## Play for this group: not searching → work done up front/);
  assert.match(quiet, /fits by its signals; not set on the account yet/);
  assert.equal(ws.accounts.find((a) => a.slug === "quiet-co")!.group, undefined, "never regroups silently");
  assert.equal(playFor(ws, ws.accounts.find((a) => a.slug === "plain-co")!), undefined);
  assert.doesNotMatch(buildContext(ws, { user: "xander", task: "Draft a proposal", account: "Plain Co (fictional)" }).markdown, /Play:/);
});

test("formulas render inputs, steps, section order, length and what varies, with guesses marked", () => {
  const body = renderFormula({ deliverable: "Proposal", inputs: ["call notes"], steps: ["Diagnose", "Pick the play"], sections: ["Their words", "Diagnosis", "Plan"], length: "4-6 pages", varies: "Enterprise gets a security page.", guessed: ["length"] });
  assert.match(body, /## Inputs\n- call notes/);
  assert.match(body, /## Sections, in order\n1\. Their words\n2\. Diagnosis\n3\. Plan/);
  assert.match(body, /## Length \(guess\)\n4-6 pages/);
  assert.match(body, /## What varies by account\nEnterprise gets a security page\./);
});

test("review_output keeps the play from the run, and the card shows it", async () => {
  useKV(new MemoryKV());
  const ws = kitWs();
  ws.accounts.push(account("vault-bank", "Vault Bank (fictional)", "A regional bank.", { group: "high-trust buyers" }));
  await writeWorkspace(ws);
  const call = tools();
  const ctx = await call("get_context", { task: "Write a cold email", client: "Vault Bank (fictional)" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const r = await call("review_output", { run_id: runId, draft: "Hi, a peer at a similar bank suggested I write.", rationale: { account_type: "high-trust buyers", rules_applied: [] } });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /- Play: high-trust buyers → borrowed-trust intro/);
  assert.equal((await loadWorkspace()).runs.find((x) => x.id === runId)!.review!.rationale!.play, "high-trust buyers → borrowed-trust intro");

  // Lean protocol: the AI sends only rules_applied; the card fills the account type and play from the run.
  const ctx2 = await call("get_context", { task: "Write a follow-up email", client: "Vault Bank (fictional)" });
  const id2 = ctx2.text.match(/Run ID: (\S+)/)![1];
  const lean = await call("review_output", { run_id: id2, draft: "Hi again.", rationale: { rules_applied: ["Keep it short"] } });
  assert.equal(lean.error, false, lean.text);
  const rv = (await loadWorkspace()).runs.find((x) => x.id === id2)!.review!.rationale!;
  assert.equal(rv.account_type, (await loadWorkspace()).runs.find((x) => x.id === id2)!.diagnosis);
  assert.match(rv.account_type, /high-trust buyers/);
  assert.equal(rv.play, "high-trust buyers → borrowed-trust intro");
  assert.match(lean.text, /- Account type: .*high-trust buyers/);
});
