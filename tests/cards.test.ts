// v3 Phase 2: Persona cards (MCP Apps). Every card tool returns complete plain
// text, the card's buttons call save_lesson / create_skill with the right scope,
// and new skills are routed on the next get_context. All data is fictional.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools } from "../lib/tools";
import { mcpHandler } from "../lib/mcp";
import { pinned } from "../lib/scope";
import { realWs, item, account, at, spec } from "./helpers";

type Result = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<Result>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user, { vault: "https://persona.example/vault/s3cret" });
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
    return { text: r.content[0].text, error: !!r.isError, data: r.structuredContent };
  };
}

async function rpc(method: string, params: Record<string, unknown>) {
  const res = await mcpHandler("xander", { vault: "https://persona.example/vault/s3cret" })(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : body);
}

async function setup() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.config.axes = [{ id: "who_pays", name: "Who pays" }, { id: "deal_size", name: "Deal size" }];
  ws.accounts = [account("acme", "Acme", "Makes robots.", { signals: { who_pays: "Enterprise" } })];
  await writeWorkspace(ws);
}

const fullReview = (run_id: string) => ({
  run_id,
  account: "Acme",
  rationale: { account_type: "Enterprise buyer · Deal size: $50K+", matched_past_work: "a past account in Enterprise", rules_applied: ["One ask per email"] },
  taste_points: ["The opening line about their launch"],
  next_prompts: ["Make it shorter", "Write the follow-up for day 3"],
  proposed_lessons: [
    { text: "Lead with the pilot price", suggested_scope: "me", why: "You moved the price up.", spec: spec() },
    { text: "Mention their security review", suggested_scope: "account", why: "Acme asked about it.", spec: spec() },
  ],
  automation_ideas: [{ title: "Prospect research brief", what_it_saves: "20 minutes of tab-hopping per prospect", setup_questions: ["Which sources do you trust?"] }],
});

test("the card tools are MCP Apps tools linked to ui://persona resources, served as MCP Apps HTML", async () => {
  await setup();
  const list = await rpc("tools/list", {});
  const byName = Object.fromEntries(list.result.tools.map((t: { name: string }) => [t.name, t]));
  for (const name of ["review_output", "show_learned_profile", "save", "system", "get_context"]) assert.ok(byName[name], `${name} listed`);
  // The address carries the card's version, so apps that cache cards by address fetch a new card after an update.
  const reviewUri = byName.review_output._meta.ui.resourceUri;
  assert.match(reviewUri, /^ui:\/\/persona\/[0-9a-f]{10}\/review\.html$/);
  assert.equal(byName.show_learned_profile._meta.ui.resourceUri, reviewUri.replace("review.html", "profile.html"));
  assert.equal(byName.review_output.annotations.readOnlyHint, true);
  assert.match(byName.review_output.description, /REQUIRED after every draft/);
  const res = await rpc("resources/read", { uri: reviewUri });
  const c = res.result.contents[0];
  // The old fixed address still answers, with the same current card.
  assert.equal((await rpc("resources/read", { uri: "ui://persona/review.html" })).result.contents[0].text, c.text);
  assert.equal(c.mimeType, "text/html;profile=mcp-app");
  assert.match(c.text, /<script>/);
  assert.match(c.text, /data-card="review"/);
  assert.ok(!/_meta[^]*domain/.test(JSON.stringify(c._meta ?? {})), "no custom UI domain");
});

test("review_output returns complete plain text plus card data, and keeps the review on the run", async () => {
  await setup();
  const call = tools();
  const ctx = await call("get_context", { task: "Write a cold email to Acme" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  assert.match(ctx.text, /call review_output\("r-/);
  const r = await call("review_output", fullReview(runId));
  assert.equal(r.error, false, r.text);
  // Plain text has every section, so the demo works if the card doesn't render.
  for (const s of ["WHY IT LOOKS LIKE THIS", "Enterprise buyer", "Where your taste matters", "Try next", "LESSONS", "Lead with the pilot price", "Show the Persona card"]) {
    assert.ok(r.text.includes(s), `text has "${s}"`);
  }
  const d = r.data as { kind: string; lessons: unknown[]; automations: unknown[]; task_types: string[]; account: { name: string; url: string }; work: { tier: string } };
  assert.equal(d.kind, "review");
  assert.equal(d.lessons.length, 2);
  // v8: a first cold email is on the lessons rung: the AI's automation ideas are held back.
  assert.equal(d.work.tier, "lessons");
  assert.equal(d.automations.length, 0);
  assert.doesNotMatch(r.text, /YOUR 30%/);
  assert.deepEqual(d.task_types, ["cold_email"]);
  assert.equal(d.account.url, "https://persona.example/vault/s3cret?account=acme");
  const run = (await loadWorkspace()).runs.find((x) => x.id === runId)!;
  assert.equal(run.review?.lessons.length, 2);
  assert.equal(run.review?.rationale?.account_type, "Enterprise buyer · Deal size: $50K+");

  // A later correction: new lessons only, added to the same run.
  const again = await call("review_output", { run_id: runId, proposed_lessons: [{ text: "Never use exclamation marks", suggested_scope: "team", spec: spec() }] });
  assert.match(again.text, /NEW LESSONS FROM YOUR CORRECTION/);
  assert.doesNotMatch(again.text, /WHY IT LOOKS LIKE THIS|YOUR 30%/);
  assert.equal((again.data as { lessons_only: boolean }).lessons_only, true);
  const run2 = (await loadWorkspace()).runs.find((x) => x.id === runId)!;
  assert.equal(run2.review?.lessons.length, 3);
  assert.equal(run2.review?.rationale?.account_type, "Enterprise buyer · Deal size: $50K+", "earlier sections kept");

  // "Find my 30%" asks for automation ideas on purpose: they're kept.
  const audit = (await call("get_context", { task: "Find my 30%: what can be automated" })).text.match(/Run ID: (\S+)/)![1];
  const a = await call("review_output", fullReview(audit));
  for (const s of ["YOUR 30%", "Prospect research brief", "Which sources do you trust?"]) assert.ok(a.text.includes(s), `audit text has "${s}"`);
});

test("the card's buttons save lessons and skills with the right scope", async () => {
  await setup();
  const call = tools();
  const runId = (await call("get_context", { task: "Draft a proposal for Acme" })).text.match(/Run ID: (\S+)/)![1];
  // What the card sends for Me, Team (account-suggested) and Build for team.
  await call("save_lesson", { spec: spec(), rule: "Lead with the pilot price", scope: "me", run_id: runId });
  await call("save_lesson", { spec: spec(), rule: "Mention their security review", scope: "team", client: "Acme", run_id: runId });
  const sk = await call("create_skill", {
    title: "Prospect research brief", scope: "team", task_types: ["proposal"], run_id: runId,
    body_markdown: "What it saves: 20 minutes\n\n## Setup\n- Which sources do you trust? Their blog and LinkedIn",
    answers: [{ question: "Which sources do you trust?", answer: "Their blog and LinkedIn" }],
  });
  assert.match(sk.text, /Skill added for the team: "Prospect research brief"\. Persona loads it for: Proposal/);
  const ws = await loadWorkspace();
  const me = ws.items.find((i) => i.title === "Lead with the pilot price")!;
  assert.equal(me.scope, "me");
  assert.equal(me.owner, "xander");
  assert.equal(me.runId, runId);
  assert.equal(me.source, "card");
  assert.equal(ws.items.find((i) => i.title === "Mention their security review")?.scope, "account:acme");
  const skill = ws.items.find((i) => i.type === "skill" && i.title === "Prospect research brief")!;
  assert.equal(skill.scope, "team");
  assert.deepEqual(skill.tasks, ["proposal"]);
});

test("create_skill items are routed on the next get_context (team and personal)", async () => {
  await setup();
  const call = tools();
  await call("create_skill", { title: "Pilot proposal formula", scope: "team", task_types: ["proposal"], body_markdown: "1. Problem 2. Pilot 3. Price" });
  await call("create_skill", { title: "My cold email opener", scope: "me", task_types: ["cold email"], body_markdown: "Open with their news." });
  const proposal = await call("get_context", { task: "Draft a proposal for Acme" });
  assert.match(proposal.text, /Pilot proposal formula/);
  assert.doesNotMatch(proposal.text, /My cold email opener/);
  const email = await call("get_context", { task: "Write a cold email to Acme" });
  assert.match(email.text, /My cold email opener/);
  assert.doesNotMatch(email.text, /Pilot proposal formula/);
  // Personal skills stay personal.
  const other = await tools("teammate")("get_context", { task: "Write a cold email to Acme" });
  assert.doesNotMatch(other.text, /My cold email opener/);
});

test("show_learned_profile shows formulas, voice, segments, plays and conflicts; Correct saves a lesson under that part", async () => {
  await setup();
  const ws = await loadWorkspace();
  ws.items.push(
    item({ id: "me-xander-learned-voice", type: "profile_section", scope: "me", owner: "xander", title: "voice (learned from my files)", body: "Short and warm.\n\n- Open with their news\n- Sign off with first name", always: true }),
    item({ id: "me-xander-learned-research", type: "profile_section", scope: "me", owner: "xander", title: "how I research", body: "- Read their last 3 posts" }),
    item({ id: "sk-pilot", type: "skill", scope: "me", owner: "xander", title: "Pilot proposal", body: "1. Problem\n2. Pilot\n3. Price", tasks: ["proposal"] }),
  );
  ws.accounts.push(
    account("b1", "Bakery One", "", { group: "Owner-led SMB", signals: { who_pays: "SMB owner" } }),
    account("b2", "Bakery Two", "", { group: "Owner-led SMB", signals: { who_pays: "SMB owner" } }),
    account("dental", "Example Dental", "Open pipeline. Stage: first call done. Next step: send proposal"),
  );
  await writeWorkspace(ws);
  const call = tools();
  const r = await call("show_learned_profile", {});
  assert.equal(r.error, false, r.text);
  for (const s of ["FORMULAS", "Pilot proposal: Problem → Pilot → Price", "VOICE", "Open with their news", "SEGMENTS", "Owner-led SMB (2): who pays SMB owner"]) {
    assert.ok(r.text.includes(s), `text has "${s}"`);
  }
  assert.deepEqual((r.data as { parts: { key: string }[] }).parts.map((p) => p.key), ["formulas", "voice", "segments"], "only the teach-back sections, in order");
  const fix = await call("correct_profile", { part: "voice", label: "Voice", text: "I never use exclamation marks" });
  assert.match(fix.text, /Saved as a personal lesson/);
  const after = await call("show_learned_profile", {});
  const voice = (after.data as { parts: { key: string; corrections: string[] }[] }).parts.find((p) => p.key === "voice")!;
  assert.deepEqual(voice.corrections, ["I never use exclamation marks"]);
  assert.match((await call("get_context", { task: "Write an email" })).text, /I never use exclamation marks/, "the correction is a hard rule from now on");
});

test("read-only teammate: the card shows, and its save buttons get the friendly message", async () => {
  await setup();
  const ws = await loadWorkspace();
  ws.members = [...ws.members.filter((m) => m.id !== "teammate"), { id: "teammate", name: "teammate", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: at, readOnly: true }];
  await writeWorkspace(ws);
  const call = tools("teammate");
  const runId = (await call("get_context", { task: "Draft a proposal for Acme" })).text.match(/Run ID: (\S+)/)![1];
  const r = await call("review_output", fullReview(runId));
  assert.equal(r.error, false);
  assert.ok(r.data);
  for (const [name, args] of [
    ["save_lesson", { spec: spec(), rule: "x", scope: "me" }],
    ["create_skill", { title: "x", scope: "me", task_types: [], body_markdown: "x" }],
    ["correct_profile", { part: "voice", text: "x" }],
  ] as const) {
    assert.equal((await call(name, args as Record<string, unknown>)).text, "Saving isn't available in this app. Open the vault to save.");
  }
});
