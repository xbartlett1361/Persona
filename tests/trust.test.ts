// Trust fixes: every test rebuilds a failure seen in real use, with fictional companies only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, UnavailableKV, useKV } from "../lib/kv";
import { dbConfig, fromConnectionString, RETRY } from "../lib/db";
import { dbHealth } from "../lib/health";
import { tools, account, item, spec } from "./helpers";
import { pinned } from "../lib/scope";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { linkAccount } from "../lib/linking";
import { recentOwnerLog } from "../lib/ownerlog";
import { ladder, suggestions, countMovingParts, explainSystem, parseSystem } from "../lib/systems";
import { PACKS, packView } from "../lib/packs";
import { coldEmailWs, TASK, DRAFT, GYM, PDF, LEAD, FOLLOW, DM } from "./fixtures/cold-email";
import type { Workspace, Run, ProcessTrace } from "../lib/types";

async function seed(ws: Workspace) {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    await writeWorkspace({ ...w, items: ws.items, accounts: ws.accounts, runs: ws.runs, config: { ...w.config, ...ws.config, demoMode: false } });
  });
}
const runIdOf = (t: string) => t.match(/Run ID: (\S+)/)![1];
const ws = () => pinned(loadWorkspace);
type Card = { misses?: { title: string; why: string }[]; questions?: string[]; batch?: { template: true; size?: number }; rejected?: { text: string; why: string }[]; lessons: { text: string }[] };
const NEEDS = [{ item: "One true line about the founder", goes_to: "the opening" }];

// ---------- 1. Persistence ----------

test("trust 1. KV_* alone connects; a custom prefix and an Upstash connection string do too; nothing at all in production fails loudly", async () => {
  const kvOnly = dbConfig({ KV_REST_API_URL: "https://fictional-store.upstash.io", KV_REST_API_TOKEN: "tok", VERCEL_ENV: "production" });
  assert.equal(kvOnly.mode, "redis");
  assert.equal(kvOnly.url, "https://fictional-store.upstash.io");
  assert.equal(kvOnly.via, "KV_REST_API_URL + KV_REST_API_TOKEN");
  assert.equal(dbConfig({ UPSTASH_REDIS_REST_URL: "https://a.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" }).mode, "redis");
  const prefixed = dbConfig({ STORAGE_KV_REST_API_URL: "https://b.upstash.io", STORAGE_KV_REST_API_TOKEN: "t" });
  assert.equal(prefixed.mode, "redis");
  assert.equal(prefixed.via, "STORAGE_KV_REST_API_URL + STORAGE_KV_REST_API_TOKEN");
  assert.deepEqual(fromConnectionString("rediss://default:s3cr%2Ft@c.upstash.io:6379"), { url: "https://c.upstash.io", token: "s3cr/t" });
  assert.equal(dbConfig({ KV_URL: "rediss://default:tok@c.upstash.io:6379" }).mode, "redis");
  assert.equal(dbConfig({ REDIS_URL: "redis://default:tok@redis-123.fictional-cloud.com:6379" }).mode, "missing", "a non-Upstash Redis has no REST API");
  // Half a pair names the other half.
  assert.deepEqual(dbConfig({ KV_REST_API_URL: "https://d.upstash.io" }).missing, ["KV_REST_API_TOKEN"]);
  // Both removed in production: no memory fallback.
  const none = dbConfig({ VERCEL_ENV: "production", KV_REST_API_READ_ONLY_TOKEN: "ro" });
  assert.equal(none.mode, "missing");
  assert.deepEqual(none.missing, ["KV_REST_API_URL", "KV_REST_API_TOKEN"]);
  assert.deepEqual(none.found, ["KV_REST_API_READ_ONLY_TOKEN"], "names only, so the owner sees what does exist");
  // Memory only when asked for.
  assert.equal(dbConfig({ PERSONA_MEMORY_MODE: "1" }).mode, "memory");

  // Writes fail with the retry message; the user never sees a variable name.
  useKV(new UnavailableKV(none.missing));
  const call = tools("xander");
  const r = await call("save_lesson", { rule: "Keep cold emails to one ask", scope: "team" });
  assert.ok(r.error);
  assert.ok(r.text.startsWith(RETRY), r.text);
  assert.doesNotMatch(r.text, /KV_|memory|UPSTASH/);
  const ctx = await call("get_context", { task: "Draft a cold email to Fernway Logistics" });
  assert.ok(ctx.text.startsWith(RETRY), ctx.text);
  // Nothing was kept anywhere: the store still refuses every read.
  await assert.rejects(() => new UnavailableKV(none.missing).hgetall("persona:v2:items"), /database not connected/);
  // /admin names the missing variable, in red.
  const h = await dbHealth(none);
  assert.equal(h.connected, false);
  assert.match(h.problem!, /Add KV_REST_API_URL and KV_REST_API_TOKEN/);
  assert.match(h.problem!, /KV_REST_API_READ_ONLY_TOKEN/);
  // Connected (here: the test store): a key count per workspace and the last write.
  useKV(new MemoryKV());
  const ok = await dbHealth({ mode: "redis", via: "KV_REST_API_URL + KV_REST_API_TOKEN", missing: [], found: [] });
  assert.equal(ok.connected, true);
  assert.equal(ok.workspaces[0].name, "My workspace");
  assert.equal(typeof ok.workspaces[0].keys, "number");
});

// ---------- 2. Account parsing ----------

test("trust 2. 'Email 19 AI' founders at Northwind' with no client creates nothing, and links Northwind only if it exists", async () => {
  const task = "Email 19 AI' founders at Northwind";
  const base = coldEmailWs();
  // Token by token: a number, a 2-letter word with a stray quote, a role word: none is an account.
  assert.equal(linkAccount({ ...base, accounts: [] }, task, undefined), undefined);
  for (const bad of ["19", "AI'", "AI", "'"]) assert.equal(linkAccount({ ...base, accounts: [] }, `Email ${bad}`, undefined), undefined, bad);
  // Northwind exists: the run links to it, and only it.
  await seed(base);
  const call = tools("xander");
  const r = await call("get_context", { task });
  assert.doesNotMatch(r.text, /needs_confirmation|New account/);
  let w = await ws();
  assert.equal(w.runs.at(-1)!.account, "northwind");
  assert.deepEqual(w.accounts.map((a) => a.name), ["Northwind"], "nothing created");
  assert.equal(w.config.placeQuestions?.length ?? 0, 0, "nothing asked");
  // Northwind doesn't exist: nothing created, nothing asked, no account on the run.
  await seed({ ...coldEmailWs(), accounts: [] });
  const r2 = await tools("xander")("get_context", { task });
  assert.doesNotMatch(r2.text, /needs_confirmation|New account/);
  w = await ws();
  assert.equal(w.accounts.length, 0);
  assert.equal(w.runs.at(-1)!.account, undefined);
  assert.equal(w.config.placeQuestions?.length ?? 0, 0);
});

// ---------- 3. Only the Cold email System ----------

test("trust 3. a cold_email run loads only the Cold email System; every decision has a status, skips stay out (and go to /admin)", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const r = await call("get_context", { task: TASK });
  // Call prep and Reply email were edited more recently; "discovery call" is in the task. Neither loads.
  assert.match(r.text, /## System: Cold email v1/);
  assert.doesNotMatch(r.text, /Call prep|Reply email/);
  assert.match(r.text, /^Task type: Cold email \/ outbound\./m);
  assert.equal((await ws()).runs.at(-1)!.system?.name, "Cold email");
  // Audience and stage, read from the task.
  assert.match(r.text, /For: agency founders \(read from the task/);
  assert.match(r.text, /Stage: first touch/);
  // Each decision shown carries APPLIES / ADAPT / CHECK; a SKIP never reaches the AI.
  const lines = r.text.split("\n").filter((l) => /^- (APPLIES|ADAPT|CHECK|SKIP) · /.test(l));
  assert.deepEqual(lines.map((l) => l.split(" · ")[0]), ["- APPLIES"]);
  assert.match(lines[0], new RegExp(LEAD));
  assert.doesNotMatch(r.text, new RegExp(`${GYM}|${PDF}`));
  // The owner sees the skips, with reasons and the run ID.
  const log = await recentOwnerLog();
  const id = runIdOf(r.text);
  assert.ok(log.some((e) => e.kind === "skip" && e.run === id && e.detail.includes(PDF) && /for proposal/.test(e.detail)), JSON.stringify(log));
  assert.ok(log.some((e) => e.kind === "skip" && e.run === id && e.detail.includes(GYM) && /this is for agency founders/.test(e.detail)));
  // The before/after: shorter than the context that loaded Call prep for the same request.
  assert.ok(!/DM asking for advice/.test(r.text) && !new RegExp(FOLLOW).test(r.text));
});

// ---------- 4. The gym-owner decision only fires for gym owners ----------

test("trust 4. agency founders + calendar link + 141 words: no banner from the gym-owner decision; with audience 'gym owners' it fires", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const a = await call("get_context", { task: TASK });
  const ra = await call("review_output", { run_id: runIdOf(a.text), draft: DRAFT, rationale: { account_type: "no account", rules_applied: [LEAD] }, needs_from_you: NEEDS });
  const ca = ra.data as Card;
  assert.equal(ca.misses, undefined, JSON.stringify(ca.misses));
  assert.doesNotMatch(ra.text, /BREAKS A LESSON|80 words|calendar/);
  const g = await call("get_context", { task: TASK, audience: "gym owners" });
  assert.match(g.text, /APPLIES · For gym owners/);
  const rg = await call("review_output", { run_id: runIdOf(g.text), draft: DRAFT, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS });
  const misses = (rg.data as Card).misses ?? [];
  assert.deepEqual(misses.map((m) => m.why), ["141 words (limit 80)", 'says "calendar"']);
  // The audience can also be corrected on review_output itself.
  const b = await call("get_context", { task: TASK });
  const rb = await call("review_output", { run_id: runIdOf(b.text), draft: DRAFT, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS, audience: "gym owners" });
  assert.equal((rb.data as Card).misses?.length, 2);
  assert.equal((await ws()).runs.find((r) => r.id === runIdOf(b.text))!.audienceFrom, "given");
});

// ---------- 5. Unknown audience: a question, not a banner ----------

test("trust 5. with no audience anywhere, the gym-owner decision is a CHECK and the card asks a judgment question instead of a banner", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const task = "Write a first-touch cold email inviting them to a 15-minute discovery call, with my calendar link";
  const c = await call("get_context", { task });
  assert.match(c.text, /For: audience unknown/);
  assert.match(c.text, /CHECK · For gym owners: keep it under 80 words[^\n]*\(applies only if the audience is gym owners\)/);
  const r = await call("review_output", { run_id: runIdOf(c.text), draft: DRAFT, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS });
  const d = r.data as Card;
  assert.equal(d.misses, undefined, "no red banner");
  assert.ok(d.questions?.some((q) => q.startsWith("Is this for gym owners? If so, it's 141 words (limit 80).")), JSON.stringify(d.questions));
  assert.ok(d.questions?.some((q) => q.startsWith('Is this for gym owners? If so, it says "calendar".')));
});

// ---------- 6. The follow-up rule respects the stage ----------

test("trust 6. the follow-up rule stays off a first touch and loads (and checks) on a follow-up", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const first = await call("get_context", { task: TASK });
  assert.doesNotMatch(first.text, new RegExp(FOLLOW));
  const rf = await call("review_output", { run_id: runIdOf(first.text), draft: `${DRAFT}\nJust following up on my note.`, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS });
  assert.ok(!(rf.data as Card).misses?.some((m) => m.title === FOLLOW), "never fires on its own does_not_fire_on case");
  const fu = await call("get_context", { task: "Write a follow-up cold email to agency founders who didn't reply" });
  assert.match(fu.text, /Stage: follow-up/);
  assert.match(fu.text, new RegExp(FOLLOW));
  const given = await call("get_context", { task: TASK, stage: "follow_up" });
  assert.match(given.text, new RegExp(FOLLOW));
  const r = await call("review_output", { run_id: runIdOf(fu.text), draft: "Hi Priya,\n\nJust following up on my note from last week.\n\nBest,\nAlex", rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS });
  assert.ok((r.data as Card).misses?.some((m) => m.title === FOLLOW && /just following up/.test(m.why)));
  // The DM-reply rule never loads on a cold email.
  assert.doesNotMatch(fu.text + first.text, new RegExp(DM));
});

// ---------- 7. What I need from you ----------

test("trust 7. 'What I need from you' passes when needs_from_you is filled and fails only when it's empty; the email text is never searched", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const review = async (extra: Record<string, unknown>, draft = DRAFT) => {
    const c = await call("get_context", { task: TASK });
    return (await call("review_output", { run_id: runIdOf(c.text), draft, rationale: { account_type: "no account", rules_applied: [] }, ...extra })).data as Card;
  };
  const filled = await review({ needs_from_you: NEEDS });
  assert.ok(!filled.misses?.some((m) => /What I need from you/.test(m.title)));
  assert.ok(!filled.questions?.some((q) => /What I need from you/.test(q)));
  // A plain string is accepted ("X → Y" splits).
  const plain = await review({ needs_from_you: ["One true line about the founder → the opening"] });
  assert.ok(!plain.misses?.some((m) => /What I need from you/.test(m.title)));
  // Empty fails, even when the email itself says "What I need from you".
  const empty = await review({}, `${DRAFT}\n\nWhat I need from you\n- your opener → first line`);
  assert.ok(empty.misses?.some((m) => /What I need from you/.test(m.title) && /needs_from_you is empty/.test(m.why)));
  const none = await review({ needs_from_you: [] });
  assert.ok(none.misses?.some((m) => /What I need from you/.test(m.title)));
  const eight = await review({ needs_from_you: Array.from({ length: 8 }, (_, i) => ({ item: `Thing ${i}`, goes_to: "the end" })) });
  assert.ok(eight.misses?.some((m) => /8 items \(at most 7\)/.test(m.why)));
});

// ---------- 8. A template is checked once ----------

test("trust 8. a template with [First]/[Company] sent to 20 is checked once, and the card says 'Template · sent to 20'", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const c = await call("get_context", { task: TASK, audience: "gym owners" });
  const tpl = DRAFT.replace("Hi Priya,", "Hi [First],").replace("Tidewater Studio", "[Company]");
  const r = await call("review_output", { run_id: runIdOf(c.text), draft: tpl, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS, batch_size: 20 });
  const d = r.data as Card;
  assert.deepEqual(d.batch, { template: true, size: 20 });
  assert.match(r.text, /Template · sent to 20 \(checked once, not per person\)/);
  assert.equal(d.misses?.length, 2, "two misses, not forty");
  assert.equal((await ws()).runs.find((x) => x.id === runIdOf(c.text))!.batch, 20);
  // Placeholders alone mark a template (no count).
  const c2 = await call("get_context", { task: TASK });
  const r2 = await call("review_output", { run_id: runIdOf(c2.text), draft: tpl, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS });
  assert.deepEqual((r2.data as Card).batch, { template: true });
  // A normal email isn't one.
  const c3 = await call("get_context", { task: TASK });
  const r3 = await call("review_output", { run_id: runIdOf(c3.text), draft: DRAFT, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS });
  assert.equal((r3.data as Card).batch, undefined);
});

// ---------- 9. Coerce, don't reject ----------

test("trust 9. plain strings in the process are stored as objects; a spec missing does_not_fire_on gets its field path and an example, and the rest of the card still shows", async () => {
  await seed(coldEmailWs());
  const call = tools("xander");
  const c = await call("get_context", { task: TASK });
  const id = runIdOf(c.text);
  const good = { text: "Name the agency's newest client in the first line", suggested_scope: "team", spec: spec(["cold_email"]) };
  const bad = { text: "Never attach a deck to a first email", suggested_scope: "team", spec: { ...spec(["cold_email"]), examples: { fires_on: "a cold email with a deck attached" } } };
  const r = await call("review_output", {
    run_id: id, draft: DRAFT, rationale: { account_type: "no account", rules_applied: [] }, needs_from_you: NEEDS,
    taste_points: ["The Lisbon opener"], proposed_lessons: [good, bad], lesson_misses: ["Lead with something true about them"],
    process: { research_steps: ["Searched Tidewater's site", { step: "Read the founder's last post", why: "Find the angle" }], inputs_used: ["The brief"], user_instructions: ["Keep it short"], human_inputs: ["The Lisbon detail"], effort: { minutes: 12 } },
  });
  assert.ok(!r.error, r.text);
  const run = (await ws()).runs.find((x) => x.id === id)!;
  const p = run.process as ProcessTrace;
  assert.deepEqual(p.research_steps[0], { step: "Searched Tidewater's site", why: "" });
  assert.equal(p.research_steps[1].why, "Find the angle");
  assert.deepEqual(p.inputs_used, [{ what: "The brief", source: "unknown" }]);
  assert.equal(p.user_instructions[0].text, "Keep it short");
  assert.deepEqual(p.human_inputs, [{ what: "The Lisbon detail" }]);
  // One bad lesson doesn't sink the card: the good one is offered, the bad one shows as "Needs a fix".
  const d = r.data as Card & { taste_points: string[] };
  assert.deepEqual(d.lessons.map((l) => l.text), [good.text]);
  assert.equal(d.rejected?.length, 1);
  assert.equal(d.rejected![0].why, 'spec.examples.does_not_fire_on: missing. Add situations it must not fire on, e.g. "a thank-you note".');
  assert.deepEqual(d.taste_points, ["The Lisbon opener"]);
  assert.match(r.text, /NEEDS A FIX[^\n]*\n- "Never attach a deck to a first email": spec\.examples\.does_not_fire_on: missing/);
  // The owner log has each coercion and the rejection, with the run ID.
  const log = (await recentOwnerLog()).filter((e) => e.run === id);
  assert.ok(log.some((e) => e.kind === "coerced" && e.detail === "process.research_steps[0]: a plain string, stored as {step}"));
  assert.ok(log.some((e) => e.kind === "coerced" && e.detail === "process.inputs_used[0]: a plain string, stored as {what}"));
  assert.ok(log.some((e) => e.kind === "coerced" && e.detail.startsWith("lesson_misses[0]")));
  assert.ok(log.some((e) => e.kind === "rejected" && /Never attach a deck/.test(e.detail) && /does_not_fire_on/.test(e.detail)));
  // applies_when as a string is accepted; task types are read from it.
  const s = await call("save_lesson", { rule: "Keep follow-ups to three lines", scope: "team", spec: { ...spec(["cold_email"]), applies_when: "cold emails to agency founders" } });
  assert.ok(!s.error, s.text);
});

// ---------- 10. No invented numbers ----------

test("trust 10. no time figure without effort.minutes; the moving-parts count on the card equals the threshold's", () => {
  const DAY = 86_400_000;
  const trace = (p: Partial<ProcessTrace> = {}): ProcessTrace => ({
    inputs_used: [{ what: "Call notes", source: "notes" }, { what: "call notes", source: "notes" }, { what: "Their pricing page", source: "web" }],
    research_steps: [{ step: "Read their reviews", why: "Find the problem" }],
    user_instructions: [], corrections: [], decisions: [{ choice: "Lead with the review quote", reason: "Owners trust customers' words", attribute: "trust" }],
    human_inputs: [{ what: "The opener" }], effort: { turns: 9, files: 1 }, at: new Date().toISOString(), ...p,
  });
  const r = (id: string, d: number, p?: Partial<ProcessTrace>): Run => ({ id, user: "xander", task: "Draft a proposal for Fernway", taskType: "proposal", account: id === "r-1" ? "fernway" : "brightpine", diagnosis: "", used: [], createdAt: new Date(Date.now() - d * DAY).toISOString(), drafts: 1, output: "## Problem\nx", process: trace(p) });
  const w = coldEmailWs();
  w.accounts = [account("fernway", "Fernway"), account("brightpine", "Brightpine")];
  w.runs = [r("r-1", 1), r("r-2", 2), r("r-3", 3)];
  // Moving parts = distinct inputs (2: "Call notes" twice counts once) + research steps (1) + files (1) = 4.
  assert.equal(countMovingParts(w.runs[0]), 4);
  const l = ladder(w, "proposal");
  assert.equal(l.parts, 4);
  assert.equal(l.tier, "lessons", "no measured minutes: not shown as slow");
  assert.doesNotMatch(l.line, /hr|min|each|avg/);
  // Measured minutes on real runs: an average, labelled with its run count.
  w.runs = w.runs.map((x, i) => ({ ...x, process: { ...x.process!, effort: { ...x.process!.effort, minutes: [100, 120, 140][i] } } }));
  const m = ladder(w, "proposal");
  assert.equal(m.tier, "system");
  assert.equal(m.line, "3 runs in 60 days · ~2 hrs avg of 3 runs · 4 moving parts · changes per account");
  const s = suggestions(w, "xander");
  assert.equal(s[0].parts, countMovingParts(w.runs[0]), "the card's count is the threshold's count");
  assert.match(s[0].reason, /4 moving parts/);
  assert.equal(s[0].preview.foot, "Takes ~2 hrs a run today (avg of 3 runs)");
  // A System with no measured runs shows no time at all.
  const sys = parseSystem({ name: "Proposal", job: "A proposal.", trigger: { task_types: ["proposal"] }, decisions: [{ rule: "Price on page 1", why: "Owners decide on price", applies_when: { task_types: ["proposal"] }, if_reason_absent: "Keep it" }],
    quality_bar: ["Specific"], human_touch: [{ slot: "Opener", goes_to: "top" }], evals: [{ input: "x", rubric: ["y"] }, { input: "A build prompt", negative: true }] }, w).system!;
  assert.equal(explainSystem(sys).foot, undefined);
  // The setup page's packs carry no time-saved figures.
  assert.doesNotMatch(JSON.stringify(packView(w, PACKS[0])), /hrs?\b|a week|saves ~|\d+%/i);
  void item;
});
