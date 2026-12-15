// Phase 2: automatic routing, starter kits, axes and groupings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../lib/context";
import { kitItems, diagnoseText, proposeGroupings, normalizeSignals, closestAccount } from "../lib/accounts";
import { realWs, item, account, at } from "./helpers";
import type { Workspace } from "../lib/types";

// A real-looking workspace: the growth kit applied, no sample data.
function kitWs(): Workspace {
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.accounts = [];
  ws.items.push(...kitItems(ws, "growth-agency", "team"));
  return ws;
}
const headings = (out: string) => [...out.matchAll(/^### (.+)$/gm)].map((m) => m[1]);

test('"draft a proposal for X" includes the proposal skill and the design section without being asked', () => {
  const h = headings(buildContext(kitWs(), { user: "xander", task: "Draft a proposal for Acme", account: "Acme" }).markdown);
  for (const t of ["proposal", "design", "voice rules", "hard rules", "gtm diagnostic"]) assert.ok(h.includes(t), `missing ${t}`);
  assert.ok(!h.includes("email"), "email skill shouldn't load for a proposal");
});

test('"write a cold email" includes the email skill and the outbound system', () => {
  const h = headings(buildContext(kitWs(), { user: "xander", task: "Write a cold email to the head of growth at Acme" }).markdown);
  for (const t of ["email", "outbound system", "design", "hard rules"]) assert.ok(h.includes(t), `missing ${t}`);
  assert.ok(!h.includes("meta ads system"), "ads system shouldn't load for a cold email");
});

test("task_type overrides the keyword rules; unclear never loads everything: voice and hard rules only, then it asks", () => {
  const ws = kitWs();
  const forced = headings(buildContext(ws, { user: "xander", task: "Help with Acme", taskType: "ad_plan" }).markdown);
  assert.ok(forced.includes("meta ads system") && !forced.includes("email"));
  const unclear = buildContext(ws, { user: "xander", task: "Help me with Acme" });
  assert.match(unclear.markdown, /Task type: unclear\. Persona loaded only voice, hard rules and rules with no task-type limit\. Before drafting, call get_context again with task_type/);
  const h = headings(unclear.markdown);
  assert.ok(!h.includes("meta ads system") && !h.includes("email") && h.includes("design"), JSON.stringify(h));
});

test("the run log says why each item was chosen", () => {
  const r = buildContext(kitWs(), { user: "xander", task: "Draft a proposal" });
  assert.match(r.used.find((u) => u.title === "proposal")!.why, /proposal/);
  assert.match(r.used.find((u) => u.title === "design")!.why, /always/);
});

test("a kit never overwrites the user's own section, and its items are marked starter-kit", () => {
  const ws = realWs();
  ws.items.push(item({ id: "mine", type: "system", title: "outbound system", body: "MY OWN OUTBOUND" }));
  const added = kitItems(ws, "growth-agency", "team");
  assert.ok(!added.some((i) => i.title === "outbound system"));
  assert.ok(added.every((i) => i.source === "starter-kit"));
  assert.ok(added.some((i) => i.type === "example" && i.patternNotes));
});

test("diagnose_account lists missing signals and asks for them to be saved", () => {
  const ws = kitWs();
  const a = account("acme", "Acme", "brief", { signals: { who_pays: "SMB", deal_size: "$5–50K" } });
  ws.accounts.push(a);
  const out = diagnoseText(ws, a, "Acme");
  assert.match(out, /Who pays: SMB/);
  assert.match(out, /Missing signals: .*Demand/);
  assert.match(out, /save_client_brief/);
  assert.match(diagnoseText(ws, undefined, "Globex"), /No account called "Globex"/);
});

test("signals accept axis names or ids", () => {
  assert.deepEqual(normalizeSignals(kitWs(), { "Deal size": "$50K+", who_pays: "enterprise", "Practice area": "IP" }), {
    deal_size: "$50K+", who_pays: "enterprise", practice_area: "IP",
  });
});

test("closest account is found by signals and never names itself", () => {
  const ws = kitWs();
  const sig = { who_pays: "SMB", deal_size: "$5–50K", demand: "not searching" };
  ws.accounts.push(account("a", "A", "", { signals: sig }), account("b", "B", "", { signals: { ...sig, demand: "searching" } }), account("c", "C", "", { signals: { who_pays: "enterprise" } }));
  const t = account("t", "T", "", { signals: sig });
  assert.equal(closestAccount(ws, t)!.account.slug, "a");
});

test("propose groupings: wins split by the axis that separates them; never applied automatically", () => {
  const ws = kitWs();
  const mk = (slug: string, deal: string, demand: string) => account(slug, slug.toUpperCase(), "", { signals: { deal_size: deal, demand, who_pays: "SMB" } });
  ws.accounts.push(mk("a", "$5–50K", "searching"), mk("b", "$5–50K", "searching"), mk("c", "$50K+", "not searching"), mk("d", "$50K+", "searching"));
  const run = (slug: string, outcome: "won" | "lost") => ({ id: slug + outcome, user: "xander", task: "t", taskType: "proposal", account: slug, diagnosis: "", used: [], createdAt: at, outcome });
  ws.runs.push(run("a", "won"), run("b", "won"), run("c", "lost"), run("d", "lost"));
  const p = proposeGroupings(ws)!;
  assert.equal(p.axes[0], "deal_size");
  assert.match(p.explanation, /wins split by deal size/);
  assert.ok(ws.accounts.every((a) => !a.group), "proposal must not change accounts");
});
