// Hidden rule specs: where a lesson applies, its checks and its self-test. All data here is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { checkRunFull, checkText } from "../lib/check";
import { buildContext } from "../lib/context";
import { parseSpec, selfTest, specOf, appliesTo, fit, type SpecInput } from "../lib/specs";
import { classifyTask } from "../lib/routing";
import type { Item, Run, Workspace } from "../lib/types";
import { realWs, item, account, tools, spec } from "./helpers";

// The rule from the v6 spec, word for word.
const GYM: SpecInput = {
  why: "Gym owners skim on phones; long emails and calendar links read as sales.",
  applies_when: { task_types: ["cold_email"], audience: "gym owners", accounts_or_segments: ["segment: fitness/gyms"], channel: "email" },
  never_applies_to: ["proposal", "build prompt", "code", "internal notes", "school work"],
  checks: [
    { type: "word_limit", max: 80 },
    { type: "must_not_include", pattern: "calendar|cal.com" },
    { type: "judgment", test: "Does the free offer carry the email, with only one proof point?" },
  ],
  strength: "default",
  bends_when: "A warm reply where the owner asked for detail.",
  examples: {
    fires_on: "An 83-word cold email to a gym owner with a calendar link.",
    does_not_fire_on: "A Claude Code build prompt; a proposal PDF; a reply to a gym owner who asked for pricing detail.",
  },
};
const GYM_RULE = "Keep cold emails to gym owners under 80 words: one proof point, no calendar line, let the free offer carry it.";

const words = (n: number) => Array.from({ length: n }, (_, i) => ["members", "class", "floor", "trial", "front", "desk"][i % 6]).join(" ");
// A cold email to a gym owner: greeting, an 83-word body, sign-off (word limits count the body).
const GYM_EMAIL = `Hi Dana,\n\nYour gym ${words(81)}.\n\nBest,\nSam`;
// A build prompt that quotes the rule and is far over 80 words.
const BUILD_PROMPT = `Build this in the Persona repo with Claude Code.\n\nThe check flagged "${GYM_RULE}" on a build prompt. Fix it: every lesson gets a spec, the calendar check only runs on cold emails to gym owners.\n\n${words(400)}`;
const PROPOSAL = `Proposal for Iron Temple Gym\n\n1. Problem\nNew members leave in month two. ${words(300)}\n\n2. Pilot\nA calendar of check-ins for 30 days.`;
const ESSAY = `HIS 319 essay: the gym as a civic space in Victorian London.\n\n${words(500)} The calendar of the season shaped attendance.`;

function gymWs(): { ws: Workspace; lesson: Item } {
  const ws = realWs();
  const parsed = parseSpec(GYM, { source: "run r-1, Dec 2026" });
  assert.ok(parsed.spec, parsed.errors.join("; "));
  const lesson = item({ id: "l-gym", type: "lesson", title: GYM_RULE, source: "card", spec: parsed.spec });
  ws.items = [lesson];
  ws.accounts = [account("iron-temple", "Iron Temple Gym", "A gym with three locations.", { group: "fitness/gyms" }), account("cedar-dental", "Cedar Dental", "A dental clinic.")];
  ws.runs = [];
  return { ws, lesson };
}
const run = (p: Partial<Run> & Pick<Run, "id" | "task" | "taskType">): Run => ({ user: "xander", diagnosis: "", used: [{ id: "l-gym", type: "lesson", title: GYM_RULE, why: "team lesson" }], createdAt: new Date().toISOString(), ...p });

test("13. the gym cold-email rule doesn't fire on a build prompt, a proposal or a school essay; it fires on an 83-word cold email to a gym owner", () => {
  const { ws } = gymWs();
  const quiet = [
    { r: run({ id: "r-b", task: "Write a build prompt for Claude Code", taskType: "build_prompt" }), d: BUILD_PROMPT },
    { r: run({ id: "r-p", task: "Draft a proposal for Iron Temple Gym", taskType: "proposal", account: "iron-temple" }), d: PROPOSAL },
    { r: run({ id: "r-s", task: "Write my HIS 319 essay", taskType: "school" }), d: ESSAY },
  ];
  for (const q of quiet) {
    const out = checkRunFull(ws, q.r, q.d);
    assert.deepEqual(out.misses, [], `${q.r.taskType}: ${JSON.stringify(out.misses)}`);
    assert.deepEqual(out.questions, [], `${q.r.taskType}: no judgment questions either`);
  }
  // A cold email to a gym owner: 83 words breaks the 80-word limit; the judgment check is a question, not a flag.
  const cold = checkRunFull(ws, run({ id: "r-c", task: "Write a cold email to Iron Temple Gym", taskType: "cold_email", account: "iron-temple" }), GYM_EMAIL);
  assert.equal(cold.misses.length, 1);
  assert.equal(cold.misses[0].why, "83 words (limit 80)");
  assert.equal(cold.questions.length, 1);
  assert.match(cold.questions[0].test, /free offer/);
  // The same email with no account: the audience ("gym") is in the draft.
  assert.equal(checkRunFull(ws, run({ id: "r-c2", task: "Write a cold email", taskType: "cold_email" }), GYM_EMAIL).misses.length, 1);
  // Hand-written in Gmail (the extension's Check): fires too.
  assert.equal(checkText(ws, "xander", GYM_EMAIL).length, 1);
  // A cold email to a dentist: right type, wrong audience: quiet.
  assert.deepEqual(checkRunFull(ws, run({ id: "r-d", task: "Write a cold email to Cedar Dental", taskType: "cold_email", account: "cedar-dental" }), GYM_EMAIL.replace("gym", "clinic")).misses, []);
  // A long email that isn't email-shaped (no greeting or sign-off): an email rule doesn't run on it.
  assert.deepEqual(checkRunFull(ws, run({ id: "r-n", task: "Write a cold email to Iron Temple Gym", taskType: "cold_email", account: "iron-temple" }), `Notes on the gym\n${words(120)}`).misses, []);
});

test("the spec's own examples: its self-test passes, and a spec whose check fires on its own does-not-fire example is rejected", () => {
  const ok = parseSpec(GYM);
  assert.ok(ok.spec && !selfTest(ok.spec));
  assert.deepEqual(ok.spec!.never_applies_to.sort(), ["build_prompt", "code", "internal_doc", "proposal", "school"]);
  const broad = parseSpec({ ...GYM, applies_when: { task_types: ["any"] }, never_applies_to: ["school"], checks: [{ type: "must_not_include", pattern: "calendar" }], examples: { fires_on: "A cold email with a calendar link.", does_not_fire_on: "A build prompt for the calendar feature" } });
  assert.ok(!broad.spec);
  assert.match(broad.errors[0], /^spec\.examples\.does_not_fire_on: its check fires on its own example \("A build prompt for the calendar feature": says "calendar"\)/);
  // Missing parts get plain answers.
  assert.match(parseSpec(undefined).errors[0], /^spec: missing\./);
  assert.match(parseSpec({ ...GYM, applies_when: { task_types: ["any"] }, never_applies_to: [] }).errors.join(" "), /"any" is everywhere/);
  assert.match(parseSpec({ ...GYM, why: "" }).errors.join(" "), /spec\.why: missing\. Add one line/);
  assert.match(parseSpec({ ...GYM, examples: { fires_on: "x" } }).errors.join(" "), /spec\.examples\.does_not_fire_on: missing\. Add situations it must not fire on, e\.g\. "a thank-you note"\./);
  assert.match(parseSpec({ ...GYM, applies_when: { task_types: ["telegram"] } }).errors.join(" "), /spec\.applies_when\.task_types: unknown "telegram"/);
  assert.equal(appliesTo(ok.spec!), "cold emails to gym owners · fitness/gyms");
});

test("14. save_lesson without applies_when is rejected; a spec that fails its self-test is rejected; a good one saves", async () => {
  useKV(new MemoryKV());
  await pinned(async () => {
    const ws = await loadWorkspace();
    ws.items = []; ws.runs = [];
    await writeWorkspace(ws);
  });
  const call = tools("xander");
  const none = await call("save_lesson", { rule: "Keep cold emails short", scope: "team" });
  assert.ok(none.error);
  assert.match(none.text, /^Rejected: a lesson needs its spec with applies_when/);
  const noWhere = await call("save_lesson", { rule: "Keep cold emails short", scope: "team", spec: { why: "Owners skim.", checks: [{ type: "word_limit", max: 90 }], examples: { fires_on: "a", does_not_fire_on: "b" } } });
  assert.ok(noWhere.error && /spec\.applies_when: missing/.test(noWhere.text));
  const selfFail = await call("save_lesson", { rule: "Never mention the calendar", scope: "team", spec: { ...GYM, applies_when: { task_types: ["any"] }, never_applies_to: ["school"], checks: [{ type: "must_not_include", pattern: "calendar" }], examples: { fires_on: "A cold email with a calendar link.", does_not_fire_on: "A build prompt for the calendar feature" } } });
  assert.ok(selfFail.error);
  assert.match(selfFail.text, /^Rejected: spec\.examples\.does_not_fire_on: its check fires on its own example/);
  const good = await call("save_lesson", { rule: GYM_RULE, scope: "team", spec: GYM });
  assert.ok(!good.error, good.text);
  assert.match(good.text, /Applies to: cold emails to gym owners/);
  const saved = await pinned(loadWorkspace);
  const l = saved.items.find((i) => i.title === GYM_RULE)!;
  assert.equal(l.spec!.applies_when.audience, "gym owners");
  assert.equal(saved.items.filter((i) => i.type === "lesson").length, 1, "rejected lessons weren't saved");
});

function mixedWs(): Workspace {
  const { ws, lesson } = gymWs();
  const p = (x: SpecInput) => parseSpec(x).spec!;
  ws.items = [
    lesson,
    item({ id: "l-mail", type: "lesson", title: "Sign off with first name only", spec: p({ ...spec(["email"]), why: "Feels personal." }) }),
    item({ id: "l-prop", type: "lesson", title: "Put the price on page 1 of proposals", spec: p({ ...spec(["proposal"]), checks: [{ type: "judgment", test: "Is the price on page 1?" }] }) }),
    item({ id: "l-ad", type: "lesson", title: "Show the product in the first 3 seconds of ads", spec: p(spec(["ad_plan"])) }),
    item({ id: "l-old", type: "lesson", title: "Keep cold emails under 90 words" }), // no spec yet: Persona guesses
    item({ id: "l-bang", type: "lesson", title: "Never use exclamation marks" }), // no spec, no task named
    item({ id: "l-voice", type: "profile_section", title: "voice", body: "Short, warm, specific.", always: true }),
  ];
  return ws;
}

test("15. a build_prompt task loads no email, proposal or ad rules, and says how many it left out and why", () => {
  const ws = mixedWs();
  assert.deepEqual(classifyTask("Write a build prompt for Claude Code to fix the email check"), ["build_prompt", "code"]);
  const r = buildContext(ws, { user: "xander", task: "Write a build prompt for Claude Code to fix the email check" });
  assert.equal(r.run.taskType, "build_prompt");
  assert.ok(!r.used.some((u) => u.type === "lesson"), JSON.stringify(r.used));
  assert.doesNotMatch(r.markdown, /under 80 words|Sign off with|price on page 1|first 3 seconds|under 90 words|exclamation/);
  assert.match(r.markdown, /This isn't client work: client rules \(emails, proposals, ads\) don't apply/);
  assert.match(r.markdown, /^2 cold email, 1 email, 1 proposal, 1 ad plan and 1 general rules not loaded: task is build prompt\.$/m);
  assert.match(r.markdown, /### voice/, "voice still loads");
});

test("get_context groups rules: checks Persona verifies, judgment rules with why and an example, and the ones probably not for this task", () => {
  const ws = mixedWs();
  const gym = buildContext(ws, { user: "xander", task: "Write a cold email to Iron Temple Gym", account: "Iron Temple Gym" }).markdown;
  assert.match(gym, /### Checks Persona will verify on the draft\n- \[Team\] Keep cold emails to gym owners under 80 words.* → ≤80 words; never "calendar" or "cal\.com"/);
  assert.match(gym, /### Judgment rules[^\n]*\n(.*\n)*- \[Team\] Keep cold emails to gym owners[^\n]*\n  Test: Does the free offer carry the email, with only one proof point\? · Why: Gym owners skim on phones; long emails and calendar links read as sales\. · Bends when: A warm reply where the owner asked for detail\.\n  Fires on: An 83-word cold email to a gym owner with a calendar link\. · Doesn't fire on: A Claude Code build prompt/);
  assert.match(gym, /- \[Team\] Keep cold emails under 90 words → ≤90 words/, "an old lesson's guessed spec still checks its number");
  assert.match(gym, /1 proposal and 1 ad plan rules not loaded: task is cold email\./);
  // A dentist: the gym rule is named, not applied.
  const dental = buildContext(ws, { user: "xander", task: "Write a cold email to Cedar Dental", account: "Cedar Dental" });
  assert.match(dental.markdown, /### Loaded but probably not for this task \(don't apply these unless the user asks\)\n- Keep cold emails to gym owners under 80 words/);
  assert.ok(!dental.used.some((u) => u.id === "l-gym"));
  // Unclear: voice, hard rules and rules with no task-type limit, then it asks for the type.
  const unclear = buildContext(ws, { user: "xander", task: "Help me with Iron Temple Gym", account: "Iron Temple Gym" });
  assert.match(unclear.markdown, /Task type: unclear\. Persona loaded only voice, hard rules and rules with no task-type limit\. Before drafting, call get_context again with task_type \(one of: build_prompt, code,/);
  assert.deepEqual(unclear.used.filter((u) => u.type === "lesson").map((u) => u.id), ["l-bang"]);
  assert.match(unclear.markdown, /rules not loaded: task type unclear\./);
});

test("old lessons get a narrow guess: their task type, never prompts, code, school or personal work; project lessons cover the project's work", () => {
  const ws = mixedWs();
  const old = specOf(ws, ws.items.find((i) => i.id === "l-old")!);
  assert.ok(old.derived);
  assert.deepEqual(old.applies_when.task_types, ["cold_email"]); // a cold email is a first touch, not a reply
  assert.ok(old.never_applies_to.includes("build_prompt") && old.never_applies_to.includes("school"));
  assert.deepEqual(old.checks, [{ type: "word_limit", max: 90 }]);
  assert.equal(specOf(ws, item({ id: "l-2p", type: "lesson", title: "Keep proposals to two pages" })).applies_when.audience, undefined, "a length isn't an audience");
  assert.equal(specOf(ws, item({ id: "l-go", type: "lesson", title: "Keep cold emails to gym owners short" })).applies_when.audience, "gym owners");
  ws.accounts.push(account("his-319", "HIS 319", "", { kind: "project" }));
  const proj = specOf(ws, item({ id: "l-p", type: "lesson", title: "Cite primary sources in Chicago style", scope: "account:his-319" }));
  assert.deepEqual(proj.never_applies_to, []);
  assert.equal(fit(proj, { taskTypes: ["school"], account: { slug: "his-319", name: "HIS 319" } }).fit, "yes");
});

test("review_output: a proposed lesson without a spec isn't proposed; judgment checks come back as questions; the card passes the spec to save_lesson", async () => {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    const { ws } = gymWs();
    await writeWorkspace({ ...w, items: ws.items, accounts: ws.accounts, runs: [] });
  });
  const call = tools("xander");
  const ctx = await call("get_context", { task: "Write a cold email to Iron Temple Gym", client: "Iron Temple Gym" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const card = await call("review_output", {
    run_id: runId, draft: GYM_EMAIL,
    rationale: { account_type: "gym", rules_applied: [GYM_RULE] },
    proposed_lessons: [
      { text: "Name the class they run at 6am", suggested_scope: "team" },
      { text: "Open with their member count", suggested_scope: "team", spec: { ...GYM, checks: [{ type: "judgment", test: "Does line one name their member count?" }] } },
    ],
  });
  assert.ok(!card.error, card.text);
  assert.match(card.text, /Breaks 1 lesson/);
  assert.match(card.text, /CHECK YOURSELF[^\n]*\n- Does the free offer carry the email, with only one proof point\?/);
  assert.match(card.text, /NEEDS A FIX[^\n]*\n- "Name the class they run at 6am": spec: missing\./);
  const data = card.data as { lessons: { text: string; spec?: unknown }[] };
  assert.deepEqual(data.lessons.map((l) => l.text), ["Open with their member count"]);
  assert.ok(data.lessons[0].spec);
  // Me / Team on the card sends the spec along.
  const saved = await call("save_lesson", { rule: "Open with their member count", scope: "team", run_id: runId, spec: data.lessons[0].spec });
  assert.ok(!saved.error, saved.text);
  // Answered in chat without the spec: the one proposed on this run's card is used.
  const card2 = await call("review_output", { run_id: runId, proposed_lessons: [{ text: "Mention their parking", suggested_scope: "team", spec: GYM }] });
  assert.ok(!card2.error);
  const chat = await call("save_lesson", { rule: "Mention their parking", scope: "team", run_id: runId });
  assert.ok(!chat.error, chat.text);
});

test("Tidy my rules: list_rules shows lessons without a spec and Persona's guess; tidy_rules saves specs, rejects a failing one, and lists only scopes that changed", async () => {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    await writeWorkspace({ ...w, items: mixedWs().items, accounts: mixedWs().accounts, runs: [] });
  });
  const call = tools("xander");
  const list = await call("list_rules", {});
  assert.match(list.text, /^2 lessons without a written spec \(of 6\)/);
  assert.match(list.text, /id l-old · \[team\] Keep cold emails under 90 words\n  Now applies to: cold emails \(Persona's guess\)/);
  const res = await call("tidy_rules", { specs: [
    { lesson_id: "l-old", spec: { ...spec(["cold_email"], { applies_when: { task_types: ["cold_email"], audience: "gym owners" } }), checks: [{ type: "word_limit", max: 90 }] } },
    { lesson_id: "l-bang", spec: { ...spec(["any"]), never_applies_to: ["school"], checks: [{ type: "must_not_include", pattern: "!" }], examples: { fires_on: "A cold email that says Hi!", does_not_fire_on: "A build prompt that says Done!" } } },
  ] });
  assert.ok(!res.error, res.text);
  const d = res.data as { kind: string; saved: number; changed: { rule: string; before: string; after: string }[]; rejected: { rule: string; why: string }[]; left: number };
  assert.equal(d.kind, "rules");
  assert.equal(d.saved, 1);
  assert.deepEqual(d.changed, [{ rule: "Keep cold emails under 90 words", before: "cold emails", after: "cold emails to gym owners" }]);
  assert.equal(d.rejected.length, 1);
  assert.match(d.rejected[0].why, /spec\.examples\.does_not_fire_on: its check fires on its own example/);
  assert.equal(d.left, 1);
  assert.match(res.text, /SCOPE CHANGED\n- Keep cold emails under 90 words: cold emails → cold emails to gym owners/);
  // Fixed and sent again: nothing left.
  const again = await call("tidy_rules", { specs: [{ lesson_id: "l-bang", spec: { ...spec(["any"]), never_applies_to: ["build_prompt", "code", "school"], checks: [{ type: "must_not_include", pattern: "!" }], examples: { fires_on: "A cold email that says Hi!", does_not_fire_on: "A build prompt that says Done!" } } }] });
  assert.equal((again.data as { left: number }).left, 0);
  assert.match((await call("list_rules", {})).text, /All 6 lessons have a spec/);
});

test("the pre-send check stays quiet on a build prompt that quotes email rules", async () => {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    await writeWorkspace({ ...w, items: mixedWs().items, accounts: mixedWs().accounts, runs: [] });
  });
  const call = tools("xander");
  const ctx = await call("get_context", { task: "Write a build prompt for Claude Code: make rules legible to the AI" });
  assert.match(ctx.text, /Task type: Build prompt/);
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const prompt = `${BUILD_PROMPT}\n\nNever use exclamation marks in emails! Keep cold emails under 90 words. Put the price on page 1 of proposals.`;
  const card = await call("review_output", { run_id: runId, draft: prompt, rationale: { account_type: "no account", rules_applied: [] } });
  assert.doesNotMatch(card.text, /Breaks \d lesson|CHECK YOURSELF/);
});

test("every stored spec passes its own self-test (CI re-runs them all)", () => {
  const all = [GYM, spec(), spec(["email"]), spec(["proposal"]), spec(["ad_plan"])];
  for (const s of all) {
    const r = parseSpec(s);
    assert.ok(r.spec, r.errors.join("; "));
    assert.equal(selfTest(r.spec!), undefined);
  }
  for (const l of mixedWs().items.filter((i) => i.spec)) assert.equal(selfTest(l.spec!), undefined, l.title);
});
