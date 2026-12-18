// v9 P2-P5: Systems hand work to each other, precedents (the why-log), ask before drafting, and the check that
// a draft doesn't repeat the user's past drafts. All names and data here are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { writeWorkspace, loadWorkspace } from "../lib/repo";
import { buildContext } from "../lib/context";
import { installPack } from "../lib/packs";
import { parseSystem } from "../lib/systems";
import { precedents, precedentLine } from "../lib/precedents";
import { askFirst } from "../lib/askfirst";
import { overlapCheck, sentences, flagged } from "../lib/overlap";
import { realWs, account, tools, at } from "./helpers";
import type { Workspace, Run } from "../lib/types";

const NORTH = "Northwind Bakery (fictional)", RIDGE = "Ridgeway Florist (fictional)", ORBIT = "Orbit Freight (fictional)";
const smb = { who_pays: "SMB owner", deal_size: "$5-50K", demand: "not searching", shows_3s: "no", trust: "high", time_to_value: "slow" };

function baseWs(withPack = true): Workspace {
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.accounts = [
    account("northwind-bakery-fictional", NORTH, "A two-shop bakery.", { group: "Owner-led SMB", signals: smb }),
    account("ridgeway-florist-fictional", RIDGE, "A florist with a wedding business.", { group: "Owner-led SMB", signals: smb }),
    account("orbit-freight-fictional", ORBIT, "A freight broker.", { group: "Enterprise buyers", signals: {} }),
  ];
  ws.runs = [];
  if (withPack) ws.items.push(...installPack(ws, "gtm", undefined, "xander").items);
  return ws;
}
async function seed(ws: Workspace) { useKV(new MemoryKV()); await writeWorkspace(ws); }
const runId = (t: string) => t.match(/Run ID: (r-\S+)/)![1];

function run(p: Partial<Run> & Pick<Run, "id">): Run {
  return { user: "xander", task: "Write a cold email", taskType: "cold_email", diagnosis: "", used: [], createdAt: at, ...p };
}

// ---------- P2: handoffs ----------

test("v9 P2. research leaves a handoff; the next System on the same account loads it instead of redoing the research", async () => {
  await seed(baseWs());
  const call = tools("xander");
  const r1 = await call("get_context", { task: `Research ${NORTH}: a dossier on the owner and the trigger`, client: NORTH });
  assert.match(r1.text, /System: Account research brief/);
  assert.match(r1.text, /add handoff: the brief: the trigger/, "the research System says what to pass on");
  assert.match(r1.text, /Outbound sequence.*read.* it next/);
  const id1 = runId(r1.text);
  const rv = await call("review_output", { run_id: id1, draft: "In one line: a bakery opening a second shop.", rationale: { rules_applied: [] }, handoff: "Trigger: opened a second shop in March. Decides: the owner. Pain: weekend staffing. First move: email about the second shop." });
  assert.equal(rv.error, false);
  const saved = (await loadWorkspace()).runs.find((r) => r.id === id1)!;
  assert.match(saved.handoff!.text, /second shop/);

  const r2 = await call("get_context", { task: `Write an outbound sequence for ${NORTH}`, client: NORTH });
  assert.match(r2.text, /System: Outbound sequence/);
  assert.match(r2.text, /## Handoff from earlier work on this account/);
  assert.match(r2.text, /### Account research brief · .* use: the trigger and the person/);
  assert.match(r2.text, /second shop in March/);
  assert.match(r2.text, /the Account research brief handoff above covers what it found: only fill gaps/);
  const run2 = (await loadWorkspace()).runs.find((r) => r.id === runId(r2.text))!;
  assert.ok(run2.used.some((u) => u.type === "handoff" && u.id === id1), "the run records which handoff it reused");

  // Never another account's handoff.
  const r3 = await call("get_context", { task: `Write an outbound sequence for ${RIDGE}`, client: RIDGE });
  assert.doesNotMatch(r3.text, /second shop/);
  assert.match(r3.text, /No Account research brief output for this account yet/);
});

test("v9 P2. without a System, the newest handoff on the account loads; Systems keep inputs_from and handoff, and client names are refused there", async () => {
  const ws = baseWs(false);
  ws.runs = [run({ id: "r-h1", account: "northwind-bakery-fictional", taskType: "research", handoff: { text: "They prefer short emails on Mondays.", at: new Date().toISOString() } })];
  const ctx = buildContext(ws, { user: "xander", task: `Write a proposal for ${NORTH}`, account: NORTH });
  assert.match(ctx.markdown, /Handoff from earlier work[\s\S]*short emails on Mondays/);
  const old = baseWs(false);
  old.runs = [run({ id: "r-h0", account: "northwind-bakery-fictional", handoff: { text: "Stale fact.", at: "2020-01-01T00:00:00.000Z" } })];
  assert.doesNotMatch(buildContext(old, { user: "xander", task: `Write a proposal for ${NORTH}`, account: NORTH }).markdown, /Stale fact/, "older than 90 days: not loaded");

  const base = { name: "Renewal email", job: "Writes a renewal email.", trigger: { task_types: ["email"] }, decisions: [{ rule: "Lead with results", why: "They renew on results", applies_when: { task_types: ["email"] }, if_reason_absent: "Lead with the plan" }], quality_bar: ["Specific"], human_touch: [{ slot: "The result", goes_to: "line 1" }], evals: [{ input: "x" }, { input: "A build prompt", negative: true }] };
  const ok = parseSystem({ ...base, inputs_from: ["Monthly client report", { system: "Renewal email", use: "self" }], handoff: "what they renewed and why" }, ws);
  assert.deepEqual(ok.system!.inputs_from, [{ system: "Monthly client report", use: "" }], "a System can't read itself");
  assert.equal(ok.system!.handoff, "what they renewed and why");
  const bad = parseSystem({ ...base, inputs_from: [{ system: "Monthly client report", use: `what ${NORTH} liked` }] }, ws);
  assert.match(bad.errors.join(" "), /inputs_from\[0\]\.use names a client/);
});

// ---------- P3: precedents ----------

test("v9 P3. decisions across runs become precedents for the same group and job, with outcomes and why, scrubbed of client names", () => {
  const ws = baseWs(false);
  const d = { choice: "Lead with a two-week pilot", over: "an annual contract", because: "owners fear long contracts" };
  ws.runs = [
    run({ id: "r-p1", account: "northwind-bakery-fictional", group: "Owner-led SMB", decisions: [d], outcome: "replied" }),
    run({ id: "r-p2", account: "ridgeway-florist-fictional", group: "Owner-led SMB", decisions: [{ ...d, choice: "Lead with a 2-week pilot" }], outcome: "meeting" }),
    run({ id: "r-p3", account: "ridgeway-florist-fictional", group: "Owner-led SMB", process: { inputs_used: [], research_steps: [], user_instructions: [], corrections: [], decisions: [{ choice: "Lead with a two-week pilot", alternatives: ["an annual contract"], reason: "owners fear long contracts" }], human_inputs: [], effort: {}, at }, outcome: "lost" }),
    run({ id: "r-p4", account: "orbit-freight-fictional", group: "Enterprise buyers", decisions: [{ choice: `Mention ${NORTH}'s results`, because: "proof" }, { choice: "Ask for a security review first", because: "procurement" }], outcome: "won" }),
  ];
  const all = precedents(ws);
  const pilot = all.find((p) => /pilot/.test(p.choice))!;
  assert.equal(pilot.runs.length, 3, "a v9 decision, a reworded one and a process trace's decision are one precedent");
  assert.match(precedentLine(ws, pilot), /^For Owner-led SMB, cold email: Lead with a (two|2)-week pilot over an annual contract, 3 times → 1 replied, 1 meeting, 1 lost\. Why: owners fear long contracts\.$/);
  const named = all.find((p) => /results/.test(p.choice))!;
  assert.doesNotMatch(precedentLine(ws, named), /Northwind/, "client names never travel in a precedent");

  const ctx = buildContext(ws, { user: "xander", task: `Write a cold email to ${NORTH}`, account: NORTH });
  assert.match(ctx.markdown, /## Precedents \(how this team decided before, and how it went\)\n- For Owner-led SMB, cold email: Lead with a/);
  assert.doesNotMatch(ctx.markdown, /security review/, "another group's precedent stays out");
  assert.ok(ctx.used.some((u) => u.type === "precedent"));
  assert.match(ctx.markdown, /decisions \(1-3 \{choice, over, because\}\)/, "client work asks for the why-log");
  assert.doesNotMatch(buildContext(ws, { user: "xander", task: "Write a build prompt for Claude Code to fix the login page" }).markdown, /decisions \(1-3/, "not for non-client work");
});

test("v9 P3. review_output keeps the decisions on the run (strings accepted) and shows them on the card", async () => {
  await seed(baseWs(false));
  const call = tools("xander");
  const id = runId((await call("get_context", { task: `Write a cold email to ${NORTH}`, client: NORTH })).text);
  const rv = await call("review_output", { run_id: id, draft: "Hi there,\n\nA two-week pilot for your second shop.\n\nBest,\nXander", rationale: { rules_applied: [] }, decisions: [{ choice: "Lead with a two-week pilot", over: "an annual contract", because: "owners fear long contracts" }, "Keep it under 90 words"] });
  assert.equal(rv.error, false);
  const r = (await loadWorkspace()).runs.find((x) => x.id === id)!;
  assert.deepEqual(r.decisions, [{ choice: "Lead with a two-week pilot", over: "an annual contract", because: "owners fear long contracts" }, { choice: "Keep it under 90 words", because: "" }]);
  assert.equal((rv.data as { decisions: unknown[] }).decisions.length, 2);
});

// ---------- P4: ask before drafting ----------

test("v9 P4. get_context asks the 1-3 things only the user knows; answers are kept and never asked again", async () => {
  const ws = baseWs(false);
  const qs = askFirst(ws, { account: ws.accounts[2], taskTypes: ["cold_email"], clientWork: true });
  assert.deepEqual(qs.length, 2);
  assert.match(qs[0], /Who exactly is it for/);
  assert.match(qs[1], /^What's their /, "one missing signal");
  assert.deepEqual(askFirst(ws, { account: ws.accounts[2], taskTypes: ["build_prompt"], clientWork: false }), [], "not for non-client work");

  await seed(ws);
  const call = tools("xander");
  const c1 = await call("get_context", { task: `Write an email to ${ORBIT}`, client: ORBIT });
  assert.match(c1.text, /## Ask first \(one short message, before drafting\)\n- Who exactly is it for/);
  assert.doesNotMatch(c1.text, /Missing signals:/, "the ask replaces the old missing-signals line");
  const id = runId(c1.text);
  assert.equal((await loadWorkspace()).runs.find((r) => r.id === id)!.asked!.length, 2);
  await call("review_output", { run_id: id, draft: "Hi,\n\nShort note.\n\nBest", rationale: { rules_applied: [] }, answers: [{ q: "Who exactly is it for (their role and the kind of company)?", a: "The head of operations at a mid-size freight broker." }, "What's their who pays? The enterprise."] });
  const c2 = await call("get_context", { task: `Write a follow-up email to ${ORBIT}`, client: ORBIT });
  assert.doesNotMatch(c2.text, /## Ask first/, "answered once, not asked again");
  assert.match(c2.text, /## Already answered for this account\n- Who exactly is it for .* The head of operations/);
});

// ---------- P5: no two drafts alike ----------

const D1 = "Subject: a pilot for your shop\n\nHi Dana,\n\nYour second shop opened in March and weekends look busy from the street. We run a two-week staffing pilot for owner-led bakeries with no contract. Would a short call on Thursday be useful to see if it fits?\n\nBest,\nXander";
const D2 = "Subject: quick idea\n\nHi Sam,\n\nYour second shop opened in March and weekends look busy from the street. We run a two-week staffing pilot for owner-led bakeries with no contract. Flowers for weddings are a different rhythm, so the pilot starts on Fridays.\n\nBest,\nXander";

test("v9 P5. a draft that reuses the opener and sentences of a past draft is flagged; templates, other people and redrafts aren't", async () => {
  assert.equal(sentences("Hi Dana,\n\nShort.\n\nThis line has more than six words in it.\n\nBest,\nXander").length, 1, "greetings, sign-offs and short lines don't count");
  await seed(baseWs(false));
  const call = tools("xander");
  const a = runId((await call("get_context", { task: `Write a cold email to ${NORTH}`, client: NORTH })).text);
  const first = await call("review_output", { run_id: a, draft: D1, rationale: { rules_applied: [] } });
  assert.equal((first.data as { overlap?: unknown }).overlap, undefined, "nothing to repeat yet");
  const b = runId((await call("get_context", { task: `Write a cold email to ${RIDGE}`, client: RIDGE })).text);
  const second = await call("review_output", { run_id: b, draft: D2, rationale: { rules_applied: [] } });
  const ov = (second.data as { overlap: { line: string; reused: string[]; opener: boolean } }).overlap;
  assert.ok(ov.opener);
  assert.equal(ov.reused.length, 2);
  assert.match(ov.line, /^the opener and 2 sentences · \d+% overlaps your .* draft$/);
  assert.doesNotMatch(ov.line, /this account/, "another account's draft: no name, no 'this account'");
  assert.match(second.text, /SOUNDS REUSED: [\s\S]*If the user replies "fix": rewrite those lines/);
  assert.doesNotMatch(second.text, /Dana/, "only this draft's own lines are shown, never the past draft's");
  const stored = (await loadWorkspace()).runs.find((r) => r.id === b)!;
  assert.ok(stored.overlap!.opener && stored.overlap!.sentences === 2 && stored.overlap!.max > 0.3);

  const ws = await loadWorkspace();
  const other = { id: "r-x", user: "teammate", regenOf: undefined, account: undefined, batch: undefined };
  assert.ok(!flagged(overlapCheck(ws, other, D1)), "a teammate's drafts are theirs");
  assert.equal(overlapCheck(ws, { ...other, user: "xander" }, D1.replace("Hi Dana,", "Hi [First],")), undefined, "a template isn't checked");
  const onlyFirst = { ...ws, runs: ws.runs.filter((r) => r.id === a) };
  assert.ok(flagged(overlapCheck(onlyFirst, { id: "r-new", user: "xander" }, D1)), "the same draft on a new job is flagged");
  assert.ok(!flagged(overlapCheck(onlyFirst, { id: "r-re", user: "xander", regenOf: a }, D1)), "a redraft of the same job isn't compared with itself");
});

test("v9 measures on /admin: handoffs reused, precedents and asked-first runs, with fixes per draft on each side, and flagged drafts", async () => {
  const { v9Metrics } = await import("../lib/metrics");
  const ws = baseWs(false);
  const review = { taste_points: [], next_prompts: [], lessons: [], automations: [], updatedAt: at, rationale: { account_type: "", rules_applied: [] } };
  ws.runs = [
    run({ id: "r-m1", review: { ...review, lessons: [{ text: "Cut the first line", suggested_scope: "team" }] }, used: [{ id: "r-x", type: "precedent", title: "p", why: "" }], asked: ["Who?"] }),
    run({ id: "r-m2", review, used: [{ id: "r-y", type: "handoff", title: "h", why: "" }], overlap: { max: 0.5, sentences: 0 } }),
    run({ id: "r-m3" }),
  ];
  const m = v9Metrics(ws);
  assert.deepEqual(m, { handoffs: 1, precedents: 1, asked: 1, drafts: 2, flagged: 1, byPrecedent: { with: 1, without: 0 }, byAsk: { with: 1, without: 0 } });
});
