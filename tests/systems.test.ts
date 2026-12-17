// v7 Systems: process traces, suggestions, the schema, contrast, resolution, updates, export and migration.
// All companies, people and numbers here are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { buildContext } from "../lib/context";
import { unzipSync, strFromU8 } from "fflate";
import {
  parseSystem, draftSystem, resolveSystem, resolveDecision, attributesOf, suggestions, exportSkill, skillName, skillDescription, ladder,
  systemFor, scrub, MAX_NEEDS, exportZip,
  countMovingParts,
} from "../lib/systems";
import type { Item, Run, Workspace, SystemSpec, ProcessTrace, Account } from "../lib/types";
import { realWs, item, account, tools, spec } from "./helpers";

const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();

const trace = (p: Partial<ProcessTrace> = {}): ProcessTrace => ({
  inputs_used: [{ what: "Discovery call notes", source: "the user's notes" }],
  research_steps: [{ step: "Read their last three posts", why: "Find what the owner cares about this month" }],
  user_instructions: [], corrections: [],
  decisions: [{ choice: "Open with the problem they named on the call", reason: "Owners trust their own words over ours" }],
  human_inputs: [{ what: "The personal opener about the owner's first shop" }],
  effort: { turns: 6, minutes: 110 }, at: ago(1), ...p,
});
const run = (p: Partial<Run> & Pick<Run, "id">): Run => ({
  user: "xander", task: "Draft a proposal", taskType: "proposal", diagnosis: "", used: [], createdAt: ago(2), drafts: 1, output: "## Problem\nx\n## Plan\ny\n## Price\nz", ...p,
});

// Four fictional accounts: two that got different work, and two new ones to resolve on.
const ACCTS: Account[] = [
  account("harbor-lane", "Harbor Lane Bakery", "A family bakery chain.", { signals: { trust: "high", deal_size: "$5–50K" } }),
  account("quarry-tools", "Quarry Tools", "A hardware supplier.", { signals: { trust: "low", deal_size: "$5–50K" } }),
  account("juniper-clinic", "Juniper Clinic", "A physio clinic.", { signals: { trust: "high" } }),
  account("kestrel-freight", "Kestrel Freight", "A regional freight broker.", { signals: { trust: "low" } }),
];
const DINNER = "Invite the owner to a founders' dinner before sending the plan";
const AUDIT = "Send a cold email with a free audit before asking for a call";

function trustWs(): Workspace {
  const ws = realWs();
  ws.items = [item({ id: "voice", type: "profile_section", title: "voice", body: "Short, warm, specific.", always: true })];
  ws.accounts = ACCTS.map((a) => ({ ...a }));
  ws.runs = [
    run({ id: "r-a", account: "harbor-lane", task: "Draft a proposal for Harbor Lane Bakery", outcome: "won", createdAt: ago(10),
      process: trace({ decisions: [{ choice: DINNER, reason: "They buy on relationships: a dinner earns trust faster than a pitch", attribute: "trust" }] }) }),
    run({ id: "r-b", account: "quarry-tools", task: "Draft a proposal for Quarry Tools", outcome: "meeting", createdAt: ago(5),
      process: trace({ decisions: [{ choice: AUDIT, reason: "No relationship yet: a free audit proves value before asking for time", attribute: "trust" }] }) }),
  ];
  return ws;
}

// A complete, valid System, as the builder would compile it.
const SYS = (p: Partial<Record<string, unknown>> = {}) => ({
  name: "Proposal PDF",
  job: "A growth plan PDF for an owner-led business, after a discovery call.",
  trigger: { task_types: ["proposal"], phrases: ["growth plan"] },
  ask_first: [{ question: "What did they say on the call?", unless: "brief" }],
  research: [{ step: "Read their last three posts", purpose: "Find what the owner cares about this month", sources: ["web"], output: "3 quotes", depth_by_stage: { new: "full", returning: "only what changed" } }],
  decisions: [
    { rule: DINNER, why: "High-trust buyers buy on relationships", applies_when: { attributes: { trust: "high" } }, if_reason_absent: "When trust is low: send a cold email with a free audit first" },
    { rule: "Put the price on page 1", why: "Owners decide on price first", applies_when: { task_types: ["proposal"] }, if_reason_absent: "Skip it when they asked for scope first" },
  ],
  structure: [{ section: "Problem", purpose: "Show we listened", test: "Uses their own words from the call" }, { section: "Plan", purpose: "Three steps", test: "Each step has an owner and a date" }],
  quality_bar: ["Every claim ties to something they said"],
  human_touch: [{ slot: "The personal opener", kind: "relationship", goes_to: "the first line" }],
  checks: [{ type: "word_limit", max: 900 }],
  evals: [{ name: "Bakery", input: "Proposal for a high-trust family bakery", rubric: ["Dinner invite first"] }, { name: "Not this job", input: "A build prompt for Claude Code", rubric: ["Doesn't load"], negative: true }],
  automation_hint: [{ step: "Research", mode: "AI" }],
  ...p,
});

async function seed(ws: Workspace) {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    await writeWorkspace({ ...w, items: ws.items, accounts: ws.accounts, runs: ws.runs, config: { ...w.config, ...ws.config, demoMode: false } });
  });
}
const sysItem = (sys: SystemSpec, p: Partial<Item> = {}): Item => item({ id: "sys-1", type: "built_system", title: sys.name, system: sys, tasks: sys.trigger.task_types, ...p });

test("v7 1. a first draft of a kind of job without process gets a nudge; the trace is stored; the next one isn't nudged", async () => {
  const ws = trustWs();
  ws.runs = [];
  await seed(ws);
  const call = tools("xander");
  const ctx = await call("get_context", { task: "Draft a proposal for Juniper Clinic", client: "Juniper Clinic" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const card = await call("review_output", { run_id: runId, rationale: { account_type: "trust: high", rules_applied: [] }, draft: "## Problem\nx" });
  assert.match(card.text, /PROCESS TRACE NEEDED: this is the first proposal Persona has seen from xander/);
  assert.equal((card.data as { process_nudge?: string }).process_nudge?.startsWith("PROCESS TRACE NEEDED"), true);
  const saved = await call("review_output", { run_id: runId, process: trace() });
  assert.ok(!saved.error, saved.text);
  assert.match(saved.text, /Process saved on run/);
  const r = (await pinned(loadWorkspace)).runs.find((x) => x.id === runId)!;
  assert.equal(r.process?.decisions[0].choice, "Open with the problem they named on the call");
  assert.equal(r.drafts, 1, "the process-only call isn't a second draft");
  // The second proposal: optional now.
  const ctx2 = await call("get_context", { task: "Draft a proposal for Kestrel Freight", client: "Kestrel Freight" });
  const card2 = await call("review_output", { run_id: ctx2.text.match(/Run ID: (\S+)/)![1], rationale: { account_type: "trust: low", rules_applied: [] }, draft: "## Plan\ny" });
  assert.doesNotMatch(card2.text, /PROCESS TRACE NEEDED/);
});

// A third proposal: three runs averaging 110 measured minutes, and 4 moving parts (countMovingParts: 1 input +
// 2 research steps + 1 file produced).
const third = (p: Partial<Run> = {}) => run({ id: "r-c3", account: "juniper-clinic", task: "Draft a proposal for Juniper Clinic", createdAt: ago(3),
  process: trace({ research_steps: [{ step: "Check their reviews", why: "Patients name the problem the owner won't" }, { step: "Read their booking page", why: "See what they sell first" }], effort: { turns: 6, minutes: 110, files: 1 }, decisions: [{ choice: "Put the price on page 1", reason: "Owners decide on price first" }] }), ...p });

test("v8 1. the work ladder: one-off, lessons or System, from repetition, time and moving parts", () => {
  const ws = trustWs();
  // Two proposals: client work that hasn't repeated enough → lessons, no System.
  let l = ladder(ws, "proposal");
  assert.equal(l.tier, "lessons");
  assert.equal(l.line, "Lessons only: 2 runs in 60 days");
  assert.deepEqual(suggestions(ws, "xander"), []);
  // A third, slow, with 4 moving parts that change per account → System.
  ws.runs.push(third());
  l = ladder(ws, "proposal");
  assert.equal(l.tier, "system");
  assert.equal(l.line, "3 runs in 60 days · ~2 hrs avg of 3 runs · 4 moving parts · changes per account");
  assert.equal(l.parts, countMovingParts(third()), "the threshold and the card use the same count");
  const s = suggestions(ws, "xander");
  assert.equal(s.length, 1);
  assert.equal(s[0].line, "Make this a system? Proposal");
  assert.equal(s[0].reason, l.line);
  assert.match(s[0].preview.outcome, /^One proposal for one account/);
  assert.equal(s[0].preview.when, "When you ask for a proposal");
  assert.deepEqual(s[0].preview.steps.map((x) => x.label), ["It researches", "It decides", "It writes", "You add", "It checks"]);
  assert.equal(s[0].preview.steps[1].line, "2 choices, 1 that changes per account");
  // Only the job asked about: a card for a cold email never carries the proposal suggestion.
  assert.deepEqual(suggestions(ws, "xander", Date.now(), "cold_email"), []);
  assert.equal(suggestions(ws, "xander", Date.now(), "proposal").length, 1);
  // The AI calls one of them a one-off: it doesn't count, so it's back to lessons.
  const off = { ...ws, runs: ws.runs.map((r) => (r.id === "r-c3" ? { ...r, recurrence: "one_off" as const } : r)) };
  assert.equal(ladder(off, "proposal").tier, "lessons");
  // ...unless the AI says the job recurs: then 2 are enough.
  const rec = { ...off, runs: off.runs.map((r) => (r.id === "r-a" ? { ...r, recurrence: "recurring" as const } : r)) };
  assert.equal(ladder(rec, "proposal").tier, "system");
  // Older than 60 days doesn't count.
  const old = { ...ws, runs: ws.runs.map((r) => ({ ...r, createdAt: ago(90) })) };
  assert.equal(ladder(old, "proposal").tier, "lessons");
  // This run, marked one-off by the AI → one-off, whatever came before.
  assert.equal(ladder(ws, "proposal", Date.now(), { ...third({ id: "r-new" }), recurrence: "one_off" }).tier, "one_off");
});

test("v8 2. heavy alone isn't enough; internal and personal work is a one-off until it repeats, and never a System unless asked", () => {
  const ws = trustWs();
  // One cold email with 20 turns: heavy, but once.
  ws.runs.push(run({ id: "r-heavy", taskType: "cold_email", task: "Write a cold email", process: trace({ effort: { turns: 20, tool_calls: 30 } }) }));
  assert.equal(ladder(ws, "cold_email").tier, "lessons");
  assert.ok(!suggestions(ws, "xander").some((x) => x.task_type === "cold_email"));
  // A widget build (code) and a trip plan (personal): one-offs.
  ws.runs.push(run({ id: "r-widget", taskType: "code", task: "Build a home-screen widget", process: trace({ effort: { turns: 40, files: 6, minutes: 180 } }) }));
  ws.runs.push(run({ id: "r-trip", taskType: "personal", task: "Plan a weekend trip", process: trace({ effort: { minutes: 60 } }) }));
  assert.equal(ladder(ws, "code").tier, "one_off");
  assert.equal(ladder(ws, "personal").tier, "one_off");
  assert.equal(ladder(ws, "unclear").tier, "one_off");
  // Three code runs in 60 days: lessons, still no System.
  ws.runs.push(run({ id: "r-w2", taskType: "code", task: "Fix the widget", createdAt: ago(4), process: trace({ effort: { minutes: 90 } }) }));
  ws.runs.push(run({ id: "r-w3", taskType: "code", task: "Add a setting", createdAt: ago(6), process: trace({ effort: { minutes: 90 } }) }));
  assert.equal(ladder(ws, "code").tier, "lessons");
  assert.ok(!suggestions(ws, "xander").some((x) => x.task_type === "code" || x.task_type === "personal"));
  // Asked for one: then it is.
  ws.runs.push(run({ id: "r-w4", taskType: "code", task: "Build another widget, I'll do this every week", wantsSystem: true }));
  assert.equal(ladder(ws, "code").tier, "system");
});

test("v8 3. an existing System is improved, not re-suggested; hidden without a decision and a need; a skip holds for 2 more runs", () => {
  const ws = trustWs();
  ws.runs.push(third());
  const sys = parseSystem(SYS(), ws).system!;
  ws.items.push(sysItem(sys));
  assert.ok(!suggestions(ws, "xander").some((x) => x.task_type === "proposal"));
  // No decision with a why or no need: hidden.
  const bare = trustWs();
  bare.runs.push(third());
  bare.runs = bare.runs.map((r) => ({ ...r, process: trace({ decisions: [], human_inputs: [] }) }));
  assert.deepEqual(suggestions(bare, "xander"), []);
  // A skip holds until 2 more runs.
  const sk = trustWs();
  sk.runs.push(third());
  sk.config = { ...sk.config, systemSkips: { proposal: { at: ago(0), runs: 3 } } };
  assert.deepEqual(suggestions(sk, "xander"), [], "skipped");
  sk.runs.push(run({ id: "r-3", createdAt: ago(1), process: trace() }));
  assert.deepEqual(suggestions(sk, "xander"), [], "1 more run: still held");
  sk.runs.push(run({ id: "r-4", createdAt: ago(0), process: trace() }));
  assert.equal(suggestions(sk, "xander").length, 1, "2 more runs: back");
});

test("v8 4. the review card: one suggestion, for this job only, explained; a widget card is a one-off with no System, automations or trace nudge", async () => {
  const ws = trustWs();
  ws.runs.push(third());
  ws.runs.push(run({ id: "r-heavy", taskType: "cold_email", task: "Write a cold email", process: trace({ effort: { turns: 20 } }) }));
  await seed(ws);
  const call = tools("xander");
  const ctx = await call("get_context", { task: "Draft a proposal for Kestrel Freight", client: "Kestrel Freight" });
  const card = await call("review_output", { run_id: ctx.text.match(/Run ID: (\S+)/)![1], rationale: { account_type: "trust: low", rules_applied: [] }, draft: "## Problem\nx", recurrence: "recurring" });
  const sug = (card.data as { suggestions: { task_type: string; line: string; reason: string; preview: { outcome: string; when: string; steps: unknown[] } }[] }).suggestions;
  assert.equal(sug.length, 1, "only the job just done");
  assert.equal(sug[0].task_type, "proposal");
  assert.match(sug[0].reason, /^4 runs in 60 days · ~2 hrs avg of 3 runs · 4 moving parts/);
  assert.deepEqual(Object.keys(sug[0].preview), ["outcome", "when", "steps", "foot"]);
  assert.match(card.text, /MAKE THIS A SYSTEM\?[^]*Every time: One proposal[^]*1\. It researches/);
  // The widget: one-off. A code-only lesson is dropped; a general one is kept (one at most); no automations.
  const w = await call("get_context", { task: "Build me a home-screen widget", task_type: "code" });
  const wid = w.text.match(/Run ID: (\S+)/)![1];
  const wc = await call("review_output", {
    run_id: wid, rationale: { account_type: "none", rules_applied: [] }, draft: "const widget = 1;", recurrence: "one_off",
    proposed_lessons: [
      { text: "Use SwiftUI previews for widgets", suggested_scope: "me", spec: spec(["code"]) },
      { text: "Never use em dashes", suggested_scope: "me", spec: spec(["any"]) },
      { text: "Name files in kebab case", suggested_scope: "me", spec: spec(["any"]) },
    ],
    automation_ideas: [{ title: "Widget builder", what_it_saves: "an hour", setup_questions: [] }],
  });
  const wd = wc.data as { work: { tier: string }; suggestions?: unknown[]; automations: unknown[]; lessons: { text: string }[]; process_nudge?: string };
  assert.equal(wd.work.tier, "one_off");
  assert.equal(wd.suggestions, undefined);
  assert.equal(wd.automations.length, 0);
  assert.deepEqual(wd.lessons.map((l) => l.text), ["Never use em dashes"]);
  assert.equal(wd.process_nudge, undefined);
  assert.match(wc.text, /ONE-OFF/);
  // A correction afterwards is always kept.
  const fix = await call("review_output", { run_id: wid, proposed_lessons: [{ text: "Keep widget code in one file", suggested_scope: "me", spec: spec(["code"]) }] });
  assert.deepEqual((fix.data as { lessons: { text: string }[] }).lessons.map((l) => l.text), ["Keep widget code in one file"]);
  // Stored on the run.
  assert.equal((await pinned(loadWorkspace)).runs.find((r) => r.id === wid)!.recurrence, "one_off");
});

test("v7 3. the schema: a valid System passes; no why, no applies_when, a client name, a client number, an empty human_touch are each rejected", () => {
  const ws = trustWs();
  const ok = parseSystem(SYS(), ws);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.system!.decisions[0].applies_when.attributes?.trust, "high");
  const d0 = SYS().decisions[0];
  const bad = (p: Record<string, unknown>) => parseSystem(SYS(p), ws).errors.join("; ");
  assert.match(bad({ decisions: [{ ...d0, why: "" }] }), /decisions\[0\] .* has no why/);
  assert.match(bad({ decisions: [{ rule: d0.rule, why: d0.why, if_reason_absent: "x" }] }), /has no applies_when/);
  assert.match(bad({ decisions: [{ ...d0, if_reason_absent: "" }] }), /has no if_reason_absent/);
  assert.match(bad({ quality_bar: ["Like the plan we sent Harbor Lane Bakery"] }), /names a client \("Harbor Lane Bakery"\)/);
  assert.match(bad({ quality_bar: ["Quote the $12,500 retainer"] }), /client number \("\$12,500"\)/);
  assert.match(bad({ human_touch: [] }), /human_touch is empty/);
  assert.match(bad({ research: [{ step: "Read their posts" }] }), /has no purpose/);
  assert.match(bad({ research: Array.from({ length: 13 }, (_, i) => ({ step: `Step ${i}`, purpose: "p" })) }), /13 research steps \(at most 12\)/);
  assert.match(bad({ decisions: Array.from({ length: 16 }, (_, i) => ({ ...d0, rule: `Rule ${i}` })) }), /16 decisions \(at most 15\)/);
  assert.match(bad({ evals: [{ input: "x", rubric: [] }] }), /at least one negative/);
  // Lengths and counts aren't client numbers.
  assert.deepEqual(parseSystem(SYS({ quality_bar: ["Under 900 words, 3 pages, 12 slides"] }), ws).errors, []);
});

test("v7 4. the key test: A (high trust) got dinner invites, B (low trust) got a cold email with a free audit; the builder ties the decision to trust; a high-trust account applies it, a low-trust one adapts it", async () => {
  const ws = trustWs();
  const draft = draftSystem(ws, "proposal");
  const d = draft.decisions.find((x) => x.applies_when.attributes?.trust)!;
  assert.ok(d, "a decision tied to trust");
  assert.equal(d.rule, DINNER, "the primary comes from the run that won");
  assert.equal(d.applies_when.attributes!.trust, "high");
  assert.match(d.why, /relationships/);
  assert.doesNotMatch(d.why, /\(guess\)/, "two runs to contrast: not a guess");
  assert.match(d.if_reason_absent, /When trust is low: Send a cold email with a free audit/);
  assert.deepEqual(d.from!.sort(), ["r-a", "r-b"]);
  // A third, high-trust account: applies. A low-trust one: adapted, with the adaptation stated.
  const attrs = (slug: string) => attributesOf(ws, ws.accounts.find((a) => a.slug === slug));
  const hi = resolveDecision(d, attrs("juniper-clinic"), ["proposal"], true);
  assert.equal(hi.status, "applies");
  assert.match(hi.because, /trust: high/);
  const lo = resolveDecision(d, attrs("kestrel-freight"), ["proposal"], true);
  assert.equal(lo.status, "adapted");
  assert.match(lo.because, /trust is low, not high/);
  assert.match(lo.adapt!, /free audit/);
  // Unknown trust: adapted, and get_context asks for it.
  const blank = { ...ACCTS[2], slug: "nova", name: "Nova Studio", signals: {} };
  const r = resolveSystem(ws, draft, { account: blank, taskTypes: ["proposal"] });
  assert.equal(r.decisions.find((x) => x.d.id === d.id)!.status, "adapted");
  assert.ok(r.ask.some((q) => /What's their trust\?/.test(q)));
  // With one run only, every why is a guess.
  const one = trustWs();
  one.runs = one.runs.slice(0, 1);
  const g = draftSystem(one, "proposal").decisions.find((x) => x.applies_when.attributes?.trust)!;
  assert.match(g.why, /\(guess\)/);
  assert.match(g.if_reason_absent, /Not seen yet when trust isn't high: ask the user/);
  // Through the tools: the dry run on the low-trust account shows the adaptation.
  await seed(ws);
  const call = tools("xander");
  const dry = await call("dry_run_system", { system: SYS(), account: "Kestrel Freight" });
  assert.ok(!dry.error, dry.text);
  const card = (dry.data as { drafts: { draft_id: string; dry: { lines: string[]; counts: string; needs: string[] } }[] }).drafts[0];
  assert.ok(card.dry.lines.some((l) => l.startsWith(`Adapt: ${DINNER} (trust is low, not high). How: When trust is low: send a cold email with a free audit first`)), card.dry.lines.join("\n"));
  assert.equal(card.dry.counts, "1 apply · 1 adapt · 0 check · 0 skip");
  assert.deepEqual(card.dry.needs, ["The personal opener → the first line"]);
  // Saving needs the dry run.
  assert.match((await call("save_system", { draft_id: "sd-nope" })).text, /^Rejected: no dry run/);
  const saved = await call("save_system", { draft_id: card.draft_id });
  assert.match(saved.text, /^Saved: Proposal PDF v1 · Team/);
});

test("v7 5. get_context returns the System resolved for the account, and nothing for a build prompt or a school essay", () => {
  const ws = trustWs();
  const sys = parseSystem(SYS(), ws).system!;
  const proposalSection = item({ id: "sec-prop", type: "skill", title: "Proposal", tasks: ["proposal"], body: "- Put the price on page 1\n- Three steps in the plan" });
  ws.items.push(sysItem({ ...sys, provenance: { ...sys.provenance, migrated_from: ["sec-prop"] } }), proposalSection);
  const hi = buildContext(ws, { user: "xander", task: "Draft a proposal for Juniper Clinic", account: "Juniper Clinic" });
  assert.match(hi.markdown, /## System: Proposal PDF v1 \(follow it for this task\)/);
  assert.match(hi.markdown, new RegExp(`APPLIES · ${DINNER} \\(trust: high\\)`));
  assert.match(hi.markdown, /### What I need from you \(for the user in chat, never inside the draft\): send these as review_output's needs_from_you, at most 7/);
  assert.match(hi.markdown, /- The personal opener → the first line/);
  assert.doesNotMatch(hi.markdown, /### Proposal\n- Put the price/, "the section it came from doesn't load twice");
  assert.deepEqual(hi.run.system, { id: "sys-1", version: 1, name: "Proposal PDF" });
  assert.match(hi.markdown.split("\n")[0], /System: Proposal PDF v1/);
  const lo = buildContext(ws, { user: "xander", task: "Draft a proposal for Kestrel Freight", account: "Kestrel Freight" });
  assert.match(lo.markdown, new RegExp(`ADAPT · ${DINNER} \\(trust is low, not high\\)`));
  assert.match(lo.markdown, /Adapt: When trust is low: send a cold email with a free audit first/);
  // The brief is known: "ask first … unless brief" is dropped.
  assert.doesNotMatch(lo.markdown, /What did they say on the call\?/);
  // A trigger phrase matches too.
  assert.equal(systemFor(ws, "xander", [], "Make a growth plan for Juniper"), ws.items.find((i) => i.id === "sys-1"));
  for (const task of ["Write a build prompt for Claude Code to add a proposal page", "Write my HIS 319 essay", "Write my essay on why proposals fail for my class"]) {
    const c = buildContext(ws, { user: "xander", task });
    assert.doesNotMatch(c.markdown, /## System:/, task);
    assert.equal(c.run.system, undefined, task);
  }
});

test("v7 6. a correction on a System run proposes an update: one-line diff and a version bump", async () => {
  const ws = trustWs();
  const sys = parseSystem(SYS(), ws).system!;
  ws.items.push(sysItem(sys));
  await seed(ws);
  const call = tools("xander");
  const ctx = await call("get_context", { task: "Draft a proposal for Juniper Clinic", client: "Juniper Clinic" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const card = await call("review_output", {
    run_id: runId, rationale: { account_type: "trust: high", rules_applied: [] }, draft: "## Problem\nx\n\nWhat I need from you\n- opener → first line",
    proposed_lessons: [{ text: "Lead with the ROI table for low-trust buyers", suggested_scope: "team", spec: spec(["proposal"]) }],
  });
  const d = card.data as { receipt: string; lessons: { fold?: string }[]; system: { id: string } };
  assert.equal(d.receipt, "System: Proposal PDF v1");
  assert.equal(d.lessons[0].fold, "Proposal PDF v1 → v2: + Lead with the ROI table for low-trust buyers");
  assert.match(card.text, /Reply with the number and Update \(the System\), Me or Skip/);
  const up = await call("update_system", { system_id: d.system.id, rule: "Lead with the ROI table for low-trust buyers", spec: spec(["proposal"]), attributes: { trust: "low" }, run_id: runId });
  assert.ok(!up.error, up.text);
  assert.equal(up.text, "Updated: Proposal PDF v2 · + Lead with the ROI table for low-trust buyers (when trust: low)");
  const s2 = (await pinned(loadWorkspace)).items.find((i) => i.id === "sys-1")!.system!;
  assert.equal(s2.version, 2);
  assert.equal(s2.decisions.length, 3);
  assert.equal(s2.changelog.at(-1)!.diff.split("\n").length, 1);
  // A client name in an update is refused.
  const named = await call("update_system", { system_id: "sys-1", rule: "Mention Harbor Lane Bakery as proof", why: "Social proof" });
  assert.match(named.text, /^Rejected: .*names a client/);
});

test("v7 7. export: SKILL.md with valid frontmatter and references", () => {
  const ws = trustWs();
  const sys = parseSystem(SYS(), ws).system!;
  const files = exportSkill(sys);
  const name = skillName(sys);
  assert.equal(name, "proposal-pdf-system");
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(name.length <= 64);
  const md = files[`${name}/SKILL.md`];
  const fm = md.match(/^---\nname: (.+)\ndescription: "(.+)"\n---\n/);
  assert.ok(fm, md.slice(0, 200));
  assert.equal(fm![1], name);
  assert.ok(fm![2].length > 0 && fm![2].length <= 1024);
  assert.equal(skillDescription(sys), fm![2]);
  for (const ref of ["research", "decisions", "structure", "quality", "needs", "evals"]) {
    assert.ok(files[`${name}/references/${ref}.md`], ref);
    if (ref !== "evals") assert.ok(md.includes(`references/${ref}.md`), `SKILL.md links ${ref}`);
  }
  assert.match(files[`${name}/references/decisions.md`], /If the reason doesn't hold: When trust is low/);
  // v8: it says what you get every time, when it runs, and how, in numbered steps.
  const withOutcome = exportSkill(parseSystem(SYS({ outcome: "A growth-plan PDF for one owner-led business" }), ws).system!)[`${name}/SKILL.md`];
  assert.match(withOutcome, /\*\*Every time:\*\* A growth-plan PDF for one owner-led business\./);
  assert.match(withOutcome, /\*\*Runs:\*\* when you ask for a proposal or "growth plan"\./);
  assert.match(withOutcome, /## How it works\n\n1\. \*\*You give\*\*: What did they say on the call\?\n2\. \*\*It researches\*\*/);
  assert.match(md, /\*\*Every time:\*\* A growth plan PDF for an owner-led business, after a discovery call\./, "no outcome: the job's first sentence");
  // A very long name and description stay within the limits.
  const long = { ...sys, name: "A".repeat(80), job: "x ".repeat(700) };
  assert.ok(skillName(long).length <= 64 && skillDescription(long).length <= 1024);
  // The zip holds every file under the skill folder.
  const zip = unzipSync(exportZip(sys));
  assert.deepEqual(Object.keys(zip).sort(), Object.keys(files).sort());
  assert.equal(strFromU8(zip[`${name}/SKILL.md`]), md);
});

test("v7 8. migration: every section converted with zero rules lost; a lost line is rejected; approve saves and keeps the old text read-only", async () => {
  const ws = trustWs();
  ws.items.push(
    item({ id: "sec-prop", type: "skill", title: "Proposal", tasks: ["proposal"], body: "## Proposal\n- Put the price on page 1\n- Three steps in the plan, each with an owner\n- End with what we need from them" }),
    item({ id: "sec-res", type: "skill", title: "Research", tasks: ["research", "proposal"], body: "1. Read their last three posts\n2. Find the owner's own words about the problem" }),
    item({ id: "l-roi", type: "lesson", title: "Lead with the ROI table in proposals", spec: { ...spec(["proposal"]), never_applies_to: ["code"], strength: "default", checks: [{ type: "judgment", test: "ROI first?" }], examples: { fires_on: "a", does_not_fire_on: "b" } } as never }),
  );
  await seed(ws);
  const call = tools("xander");
  const list = await call("playbook_sections", {});
  assert.match(list.text, /S1\.R1 Put the price on page 1/);
  assert.match(list.text, /S2\.R2 Find the owner's own words about the problem/);
  const full = SYS({
    decisions: [{ ...SYS().decisions[1], from: ["S1.R1"] }],
    research: [{ step: "Read their last three posts", purpose: "Hear the owner", from: ["S2.R1"] }, { step: "Find the owner's own words", purpose: "Use their words", from: ["S2.R2"] }],
    structure: [{ section: "Plan", purpose: "Three steps", test: "Each step has an owner", from: ["S1.R2"] }],
    human_touch: [{ slot: "What we need from them", goes_to: "the last section", from: ["S1.R3"] }],
  });
  const missing = await call("migrate_playbook", { systems: [{ system: { ...full, human_touch: [{ slot: "x", goes_to: "y" }] }, sections: ["sec-prop", "sec-res"] }] });
  assert.ok(missing.error);
  assert.match(missing.text, /1 rule lost: S1\.R3 "End with what we need from them"/);
  const ok = await call("migrate_playbook", { systems: [{ system: full, sections: ["sec-prop", "sec-res"] }] });
  assert.ok(!ok.error, ok.text);
  assert.match(ok.text, /Rules checked: 5, lost 0\. Lessons linked: 1\./);
  const data = ok.data as { migration: { sections: number; lost: number }; drafts: { draft_id: string; preview: { steps: { key: string; items: string[] }[] } }[] };
  assert.deepEqual(data.migration, { sections: 2, rules: 5, lost: 0 });
  assert.ok(data.drafts[0].preview.steps.find((x) => x.key === "decide")!.items.some((x) => x.startsWith("Lead with the ROI table")), "the lesson is linked into a decision");
  // Nothing changed before Approve.
  assert.equal((await pinned(loadWorkspace)).items.filter((i) => i.type === "built_system").length, 0);
  const ap = await call("approve_systems", { draft_ids: data.drafts.map((x) => x.draft_id) });
  assert.match(ap.text, /^Saved 1 Systems: Proposal PDF v1\. 2 old sections kept read-only/);
  const after = await pinned(loadWorkspace);
  assert.ok(after.items.find((i) => i.id === "sec-prop")!.readOnly && after.items.find((i) => i.id === "sec-res")!.readOnly);
  // The proposal context now uses the System, not the old text and not the linked lesson twice.
  const c = buildContext(after, { user: "xander", task: "Draft a proposal for Juniper Clinic", account: "Juniper Clinic" });
  assert.match(c.markdown, /## System: Proposal PDF v1/);
  assert.doesNotMatch(c.markdown, /### Proposal\n/);
  assert.doesNotMatch(c.markdown, /## Rules for this task[\s\S]*Lead with the ROI table/);
});

test("v7 8b. once a System runs, sections migrated into other Systems stay out; a job no System covers still gets them", async () => {
  const ws = trustWs();
  ws.items.push(
    item({ id: "sec-prop", type: "skill", title: "Proposal", tasks: ["proposal"], body: "- Put the price on page 1" }),
    item({ id: "sec-out", type: "skill", title: "Outbound", tasks: ["cold_email", "proposal", "deck"], body: "- Offer beats copy every single time" }),
  );
  await seed(ws);
  const call = tools("xander");
  const prop = SYS({ decisions: [{ ...SYS().decisions[1], from: ["S1.R1"] }] });
  const out = SYS({ name: "Outbound", trigger: { task_types: ["cold_email"], phrases: [] }, decisions: [{ rule: "Offer beats copy", why: "The offer does the work", applies_when: { task_types: ["cold_email"] }, if_reason_absent: "Ask first", from: ["S2.R1"] }],
    evals: [{ name: "Cold", input: "A cold email", rubric: ["Offer first"] }, { name: "Not this job", input: "A build prompt for Claude Code", rubric: ["Doesn't load"], negative: true }] });
  const m = await call("migrate_playbook", { systems: [{ system: prop, sections: ["sec-prop"] }, { system: out, sections: ["sec-out"] }] });
  assert.ok(!m.error, m.text);
  await call("approve_systems", { draft_ids: (m.data as { drafts: { draft_id: string }[] }).drafts.map((d) => d.draft_id) });
  const after = await pinned(loadWorkspace);
  const c = buildContext(after, { user: "xander", task: "Draft a proposal for Juniper Clinic", account: "Juniper Clinic" });
  assert.match(c.markdown, /## System: Proposal PDF v1/);
  assert.doesNotMatch(c.markdown, /Offer beats copy every single time/, "the Outbound section was migrated; the Proposal System runs alone");
  assert.doesNotMatch(c.markdown, /\.\. (Why|Must pass)/);
  const deck = buildContext(after, { user: "xander", task: "Make a pitch deck for Juniper Clinic", account: "Juniper Clinic", taskType: "deck" });
  assert.doesNotMatch(deck.markdown, /## System:/);
  assert.match(deck.markdown, /Offer beats copy every single time/, "no System for decks, so the old text still loads");
});

test("v7 8c. two migration cards: the newer replaces the older for the same sections; the older's Approve says why and saves nothing", async () => {
  const ws = trustWs();
  ws.items.push(item({ id: "sec-prop", type: "skill", title: "Proposal", tasks: ["proposal"], body: "- Put the price on page 1" }));
  await seed(ws);
  const call = tools("xander");
  const sys = SYS({ decisions: [{ ...SYS().decisions[1], from: ["S1.R1"] }] });
  const ids = async (r: { data?: unknown }) => (r.data as { drafts: { draft_id: string }[] }).drafts.map((d) => d.draft_id);
  const older = await ids(await call("migrate_playbook", { systems: [{ system: sys, sections: ["sec-prop"] }] }));
  const newer = await ids(await call("migrate_playbook", { systems: [{ system: { ...sys, name: "Proposal build" }, sections: ["sec-prop"] }] }));
  const stale = await call("approve_systems", { draft_ids: older });
  assert.ok(stale.error);
  assert.match(stale.text, /replaced by the newer card below: tap that one\. Nothing was saved/);
  assert.equal((await pinned(loadWorkspace)).items.filter((i) => i.type === "built_system").length, 0);
  const ok = await call("approve_systems", { draft_ids: newer });
  assert.match(ok.text, /^Saved 1 Systems: Proposal build v1/);
  // Tapped twice: done, not an error. The older card still says why.
  const twice = await call("approve_systems", { draft_ids: newer });
  assert.ok(!twice.error, twice.text);
  assert.match(twice.text, /^Already saved: Proposal build v1/);
  assert.match((await call("approve_systems", { draft_ids: older })).text, /replaced/);
  assert.equal((await pinned(loadWorkspace)).items.filter((i) => i.type === "built_system").length, 1, "no duplicate System");
  // Approving one card retires an older one that overlaps it, with its own reason.
  const a = await ids(await call("dry_run_system", { system: { ...sys, name: "Cold build" } }));
  const b = await ids(await call("dry_run_system", { system: { ...sys, name: "Cold build", job: "A cold email plan." } }));
  assert.match((await call("save_system", { draft_id: a[0] })).text, /replaced by the newer card/);
  assert.match((await call("save_system", { draft_id: b[0] })).text, /^Saved: Cold build v1/);
  assert.match((await call("save_system", { draft_id: b[0] })).text, /already/);
});

test("v7 2c. no suggestion for a quick job that only repeats", () => {
  const ws = trustWs();
  ws.runs = [1, 2, 3].map((k) => run({ id: `r-q${k}`, taskType: "email", task: "Reply to a founder", createdAt: ago(k), process: trace({ effort: { minutes: 5 } }) }));
  assert.equal(suggestions(ws, "xander").filter((x) => x.task_type === "email").length, 0);
  ws.runs[0] = { ...ws.runs[0], wantsSystem: true };
  assert.equal(suggestions(ws, "xander").filter((x) => x.task_type === "email").length, 1, "asked for one: it's suggested");
});

test("scrub: client names and money become placeholders", () => {
  const ws = trustWs();
  assert.equal(scrub(ws, "Harbor Lane Bakery paid $12,500 for a 20% lift"), "[the client] paid [$X] for a [X%] lift");
  assert.equal(MAX_NEEDS, 7);
});
