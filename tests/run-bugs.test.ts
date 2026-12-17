// Bugs from a real outreach run, reproduced with fictional data:
// 1. a cold email loaded a Call prep System/skill and rules for replying to founder DMs;
// 2. "19" in "cold emails to 19 agencies" was taken for an account;
// 3. a lesson with a spec was refused as having no scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { buildContext } from "../lib/context";
import { classifyTask } from "../lib/routing";
import { linkAccount, placeName } from "../lib/linking";
import { parseSpec } from "../lib/specs";
import type { Workspace } from "../lib/types";
import { realWs, item, tools, spec } from "./helpers";

const TASK = "Draft cold emails to 19 agencies. I'm researching how agencies keep client knowledge from getting lost, so ask each founder for a 20-minute call; the ones with a Barcelona office get a coffee offer.";

async function seed(ws: Workspace) {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    await writeWorkspace({ ...w, items: ws.items, accounts: ws.accounts, runs: ws.runs, config: { ...w.config, ...ws.config, demoMode: false } });
  });
}

test("bug 1. a cold email is a cold email: no reply rules, no Call prep skill or System", async () => {
  assert.deepEqual(classifyTask(TASK), ["cold_email"]);
  assert.deepEqual(classifyTask("Research Quarry Tools before Tuesday"), ["research"], "research on its own is still research");
  assert.deepEqual(classifyTask("Reply to this founder's DM"), ["email"]);
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.items.push(
    item({ id: "l-dm", type: "lesson", scope: "me", title: "In replies to inbound advice requests from founders, give one concrete idea before any offer",
      spec: { ...spec(["email"]), applies_when: { task_types: ["email"], audience: "founders who DM asking for growth advice" } } as never }),
    item({ id: "l-cold", type: "lesson", title: "Keep cold emails under 120 words", spec: spec(["cold_email"]) as never }),
    item({ id: "sk-call", type: "skill", scope: "me", title: "Call prep", body: "Before a call: three questions, their last post, one objection." }),
    item({ id: "sys-call", type: "built_system", title: "Call prep", tasks: ["call_script", "research"], system: {
      name: "Call prep", job: "Prep for a discovery call", trigger: { task_types: ["call_script", "research"], phrases: ["call"] }, version: 1,
      context_to_load: [], ask_first: [], research: [], decisions: [], structure: [], quality_bar: [], human_touch: [], checks: [], evals: [], automation_hint: [],
      provenance: { runs: [], examples: [], interview: [] }, changelog: [],
    } }),
  );
  await seed(ws);
  const c = buildContext(await pinned(loadWorkspace), { user: "xander", task: TASK });
  assert.match(c.markdown, /Keep cold emails under 120 words/);
  assert.doesNotMatch(c.markdown, /inbound advice requests/, "reply rules stay out of a cold first touch");
  assert.doesNotMatch(c.markdown, /### Call prep|## System: Call prep/, "neither the Call prep skill nor the System loads");
  // A real call-prep task still gets both.
  const prep = buildContext(await pinned(loadWorkspace), { user: "xander", task: "Call prep for my discovery call with Quarry Tools" });
  assert.match(prep.markdown, /## System: Call prep v1/);
});

test("bug 2. a number in the task is never an account", async () => {
  // Accounts come only from the client argument or an existing account's whole name: never guessed from text.
  assert.equal(linkAccount(realWs(), "Write cold emails to 19 agencies"), undefined);
  assert.equal(linkAccount(realWs(), "Book a call at 3pm with Juniper Clinic"), undefined, "an unknown name in the text is never a question either");
  assert.equal(placeName("19"), undefined);
  assert.equal(placeName("AI'"), undefined);
  assert.equal(placeName("37signals"), "37signals");
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample); ws.accounts = [];
  await seed(ws);
  const r = await tools("xander")("get_context", { task: TASK });
  assert.ok(!r.error, r.text);
  assert.doesNotMatch(r.text, /needs_confirmation|"19"|New account: 19/);
});

test("bug 3. a lesson's spec is read however it's sent; a refusal says what's missing", async () => {
  const base = { why: "Founders skim.", checks: [{ type: "word_limit", max: 120 }], examples: { fires_on: "A 300-word cold email", does_not_fire_on: "A build prompt for Claude Code" } };
  // As a JSON string.
  assert.deepEqual(parseSpec(JSON.stringify({ ...base, applies_when: { task_types: ["cold_email"] } })).spec?.applies_when.task_types, ["cold_email"]);
  // applies_when as a sentence.
  const s = parseSpec({ ...base, applies_when: "cold emails to agency founders" } as never).spec;
  assert.deepEqual(s?.applies_when, { task_types: ["cold_email"], audience: "agency founders" });
  // task_types as one string, or at the top level.
  assert.deepEqual(parseSpec({ ...base, applies_when: { task_types: "cold_email" } } as never).spec?.applies_when.task_types, ["cold_email"]);
  assert.deepEqual(parseSpec({ ...base, task_types: ["cold_email"], audience: "agency founders" } as never).spec?.applies_when, { task_types: ["cold_email"], audience: "agency founders" });
  // Audience only: the run's task type fills in, as the tool description tells the AI to do.
  assert.deepEqual(parseSpec({ ...base, applies_when: { audience: "agency founders" } }, { runTypes: ["cold_email"] }).spec?.applies_when.task_types, ["cold_email"]);
  // "DMs" is a channel Persona knows.
  assert.deepEqual(parseSpec({ ...base, checks: [{ type: "judgment", test: "One idea first?" }], applies_when: { channel: "LinkedIn DMs" } }).spec?.applies_when.task_types, ["email"]);
  // Nothing at all: the error says so, plainly.
  assert.match(parseSpec({ ...base, applies_when: { audience: "agency founders" } }).errors.join(), /spec\.applies_when\.task_types: missing \(it had audience "agency founders"\)\. Add task types, e\.g\. \["cold_email"\]/);
  assert.match(parseSpec({ ...base }).errors.join(), /spec\.applies_when: missing\. Add where it applies, e\.g\./);
  assert.match(parseSpec(undefined).errors.join(), /^spec: missing\./);
  // Through the tool, with the spec as a string and the run's type.
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.runs = [{ id: "r-1", user: "xander", task: TASK, taskType: "cold_email", diagnosis: "", used: [], createdAt: new Date().toISOString(), drafts: 1 } as never];
  await seed(ws);
  const r = await tools("xander")("save_lesson", { rule: "Offer coffee only to agencies with a Barcelona office", scope: "me", run_id: "r-1",
    spec: JSON.stringify({ ...base, checks: [{ type: "judgment", test: "Coffee only for Barcelona?" }], applies_when: { audience: "agency founders" } }) });
  assert.ok(!r.error, r.text);
  const saved = (await pinned(loadWorkspace)).items.find((i) => i.title.startsWith("Offer coffee"));
  assert.deepEqual(saved?.spec?.applies_when.task_types, ["cold_email"]);
});
