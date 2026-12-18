// v9 lean protocol: what the AI reads about Persona stays small, and the compact shapes lose nothing.
// Every call goes through the real MCP route, so zod validation runs exactly as in production.
// All names here are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { writeWorkspace, loadWorkspace } from "../lib/repo";
import { inWorkspace, MAIN } from "../lib/scope";
import { sampleWorkspace } from "../lib/migrate";
import { SERVER_INSTRUCTIONS } from "../lib/tools";
import { POST as mcpPOST } from "../app/api/[secret]/[user]/mcp/route";
import { account } from "./helpers";

process.env.DEMO_SECRET = "lean-secret-for-tests";
const S = process.env.DEMO_SECRET;

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const res = await mcpPOST(new Request(`http://localhost/api/${S}/xander/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }), { params: Promise.resolve({ secret: S, user: "xander" }) });
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : body);
}
const call = async (name: string, args: Record<string, unknown>) => {
  const r = (await rpc("tools/call", { name, arguments: args })).result;
  return { text: r.content[0].text as string, error: !!r.isError };
};

async function fresh() {
  useKV(new MemoryKV());
  await inWorkspace(MAIN, async () => {
    const ws = sampleWorkspace();
    await writeWorkspace({ ...ws, accounts: [account("lumen-dental", "Lumen Dental (fictional)", "A two-site dental practice.", { group: "high-trust buyers", signals: { trust: "high-stakes" } })], runs: [], config: { ...ws.config, demoMode: false } });
  });
}

test("lean 1. the tool surface stays under budget: no $schema lines, one copy of the spec and System shapes", async () => {
  await fresh();
  const tools = (await rpc("tools/list")).result.tools as { name: string; inputSchema: Record<string, unknown> }[];
  const all = JSON.stringify(tools);
  // Before v9: 66,764 characters (~17.6k tokens) in every chat with Persona on. Budget now: 34,000.
  assert.ok(all.length < 34_000, `tools/list is ${all.length} characters`);
  assert.ok(!all.includes("json-schema.org"), "no $schema line on any tool");
  // The rule spec is spelled out once (review_output); save_lesson and tidy_rules point to it.
  assert.equal(all.split("examples: {fires_on, does_not_fire_on").length - 1, 1);
  assert.equal(all.split("if_reason_absent").length - 1, 2, "the System shape once, plus update_system's own field");
  assert.ok(SERVER_INSTRUCTIONS.length < 800, `instructions are ${SERVER_INSTRUCTIONS.length} characters`);
  // Every tool still has a description, and the cards' tools keep their card.
  for (const t of tools) assert.ok((t as { description?: string }).description, `${t.name} has a description`);
});

test("lean 2. get_context sends only what this run needs: no rationale template, a short how-to", async () => {
  await fresh();
  const plain = await call("get_context", { task: "Write a cold email to a dentist about a pilot" });
  const how = plain.text.match(/## How to use this[\s\S]*?(?=\n## |\n*$)/)![0];
  assert.ok(how.length < 700, `how-to is ${how.length} characters`);
  assert.doesNotMatch(plain.text, /Persona rationale|Account type:/);
  assert.doesNotMatch(how, /Diagnose the account/, "no client: nothing to diagnose");
  const client = await call("get_context", { task: "Write a cold email", client: "Lumen Dental (fictional)" });
  assert.match(client.text, /- Diagnose the account in one line/);
});

test("lean 3. compact shapes still validate and still forgive: strings for lists, a spec sent as JSON text, rationale with only rules_applied", async () => {
  await fresh();
  const ctx = await call("get_context", { task: "Write a cold email", client: "Lumen Dental (fictional)" });
  const id = ctx.text.match(/Run ID: (\S+)/)![1];
  const spec = JSON.stringify({
    why: "Owners read on their phone between patients.",
    applies_when: "cold emails to dental practices",
    never_applies_to: ["build_prompt", "code"],
    checks: [{ type: "word_limit", max: 90 }],
    examples: { fires_on: "a 300-word cold email to a dentist", does_not_fire_on: "a build prompt for Claude Code; a school essay" },
  });
  const r = await call("review_output", {
    run_id: id,
    draft: "Hi Dr. Reyes, [[YOU: how we met]]. A two-week pilot, no setup fee. Worth a call?",
    rationale: { rules_applied: ["Lead with something true about them"] },
    taste_points: ["The opener"],
    next_prompts: ["Make it shorter"],
    proposed_lessons: [{ text: "Keep dentist cold emails under 90 words", suggested_scope: "team", spec }],
    needs_from_you: ["How you met Dr. Reyes"],
    lesson_misses: ["Lead with something true about them"],
    recurrence: "recurring",
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /Keep dentist cold emails under 90 words/);
  const run = (await inWorkspace(MAIN, loadWorkspace)).runs.find((x) => x.id === id)!;
  assert.match(run.review!.rationale!.account_type, /high-trust buyers/, "Persona filled the account type from the run");
  // A wrong type is still refused by the real schema, with Persona's plain message.
  const bad = await rpc("tools/call", { name: "review_output", arguments: { run_id: id, rationale: { rules_applied: "not a list" } } });
  assert.ok(bad.error || bad.result?.isError, JSON.stringify(bad).slice(0, 200));
});

test("lean 4. onboarding still starts with inventory alone, and a System dry run validates in full", async () => {
  await fresh();
  const inv = await call("save_onboarding", { inventory: [{ name: "lumen-proposal.pdf", type: "proposal", account: "Lumen Dental (fictional)" }] });
  assert.equal(inv.error, false, inv.text);
  const dry = await call("dry_run_system", { system: { name: "Dental cold email", job: "A first cold email to one practice owner.", trigger: { task_types: ["cold_email"] }, decisions: [{ rule: "Open with their practice", why: "", applies_when: {}, if_reason_absent: "" }] } });
  assert.match(dry.text, /why|applies_when|human_touch/i, "plain-sentence errors from parseSystem");
});

test("lean 5. v9 fields pass the real route: decisions and answers as plain strings, a handoff", async () => {
  await fresh();
  const ctx = await call("get_context", { task: "Write a cold email to Lumen Dental (fictional)", client: "Lumen Dental (fictional)" });
  const id = ctx.text.match(/Run ID: (r-\S+)/)![1];
  const r = await call("review_output", { run_id: id, draft: "Hi,\n\nA pilot for your second site would take two weeks.\n\nBest", rationale: { rules_applied: [] },
    decisions: ["Lead with the second site"], answers: ["Who exactly is it for? The practice manager."], handoff: "They open the second site in May." });
  assert.equal(r.error, false, r.text.slice(0, 300));
  const run = (await inWorkspace(MAIN, () => loadWorkspace())).runs.find((x) => x.id === id)!;
  assert.equal(run.decisions![0].choice, "Lead with the second site");
  assert.deepEqual(run.answers, [{ q: "Who exactly is it for?", a: "The practice manager." }]);
  assert.match(run.handoff!.text, /second site in May/);
});
