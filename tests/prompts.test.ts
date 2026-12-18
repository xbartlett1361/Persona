// v3 Phase 3: MCP prompts (built-in and added in the vault) and the
// persona-setup save (formulas, axes, groups, starter lessons). Fictional data.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools } from "../lib/tools";
import { mcpHandler } from "../lib/mcp";
import { pinned } from "../lib/scope";
import { PERSONA_PROMPTS } from "../lib/prompt-library";
import { realWs, item, account } from "./helpers";

async function rpc(user: string, method: string, params: Record<string, unknown>) {
  const res = await pinned(() => mcpHandler(user)(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  ));
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : body);
}

function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  registerTools({ registerTool: (n: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[n] = cb; } } as never, user);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => ((c) => cbs[c.name](c.args))(legacyCall(name, args)));
    return { text: r.content[0].text, error: !!r.isError };
  };
}

test("the five built-in prompts and vault-added prompts are in the connector's prompt menu", async () => {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.items.push(
    item({ id: "p-team", type: "prompt", title: "Weekly pipeline review", description: "Reviews open deals", body: "Review my open pipeline." }),
    item({ id: "p-mine", type: "prompt", scope: "me", owner: "xander", title: "My opener check", body: "Check my opener." }),
  );
  await writeWorkspace(ws);
  const names = (await rpc("xander", "prompts/list", {})).result.prompts.map((p: { name: string }) => p.name);
  for (const id of ["persona-setup", "persona-research-client", "persona-process-notes", "persona-find-my-30", "persona-new-hire-test"]) assert.ok(names.includes(id), id);
  assert.ok(names.includes("team-weekly-pipeline-review"));
  assert.ok(names.includes("my-my-opener-check"));
  const teammate = (await rpc("teammate", "prompts/list", {})).result.prompts.map((p: { name: string }) => p.name);
  assert.ok(teammate.includes("team-weekly-pipeline-review"));
  assert.ok(!teammate.includes("my-my-opener-check"), "personal prompts stay personal");

  const got = await rpc("xander", "prompts/get", { name: "persona-research-client", arguments: { client: "Gamma Labs" } });
  const text = got.result.messages[0].content.text as string;
  assert.match(text, /Research Gamma Labs for Persona/);
  assert.match(text, /save \(what "brief"\)/);
  assert.match(text, /vault \(what "diagnosis"\)/);
  assert.match(text, /closest past account/);
  const hire = await rpc("xander", "prompts/get", { name: "persona-new-hire-test", arguments: { deliverable: "a proposal", client: "Client B" } });
  assert.match(hire.result.messages[0].content.text, /You're new on this team\. Draft a proposal for Client B\. Use only what Persona gives you\./);
  assert.match(hire.result.messages[0].content.text, /review_output/);
});

test("every built-in prompt names the tools it relies on and never asks to invent facts", () => {
  const byId = Object.fromEntries(PERSONA_PROMPTS.map((p) => [p.id, p.text({})]));
  assert.match(byId["persona-setup"], /save_onboarding[^]*show_learned_profile[^]*Who are you working on this week\?/);
  assert.match(byId["persona-setup"], /Never invent facts\. Mark anything you inferred as \(guess\)/);
  assert.match(byId["persona-setup"], /defaults with reasons/);
  assert.match(byId["persona-process-notes"], /vault \(what "notes"\)[^]*save \(what "note_status"\)[^]*review_output[^]*save \(what "note_status"\)/);
  assert.match(byId["persona-find-my-30"], /up to 3[^]*review_output[^]*automation_ideas/);
  assert.match(byId["persona-research-client"], /\[client\]/, "placeholder in the vault copy");
});

test("persona-setup save: formulas become routed team skills, new axes, groups only fill ungrouped accounts", async () => {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.config.axes = [{ id: "who_pays", name: "Who pays" }];
  ws.accounts = [account("old-co", "Old Co", "", { group: "Keep me", signals: { who_pays: "SMB" } })];
  await writeWorkspace(ws);
  const r = await tools("xander")("save_onboarding", {
    share: "team",
    voice: { summary: "Short and warm.", rules: ["Default: no exclamation marks, because they read as salesy"], sources: ["sent-emails.mbox"] },
    research: { summary: "Reads their last posts.", steps: ["LinkedIn", "Press"] },
    formulas: [{ deliverable: "Pilot proposal", task_types: ["proposal"], inputs: ["call notes"], steps: ["Problem", "Pilot", "Price"], rules: ["One page for owners"], varies_by_client: "Enterprise gets a security section.", sources: ["pilot-proposal.docx"] }],
    axes: [{ name: "Industry", hint: "food / health / retail" }],
    past_clients: [{ name: "Fictional Bakery Co", signals: [{ axis: "Industry", value: "food" }, { axis: "Who pays", value: "SMB owner" }], what_worked: "A pilot." }],
    groups: [{ label: "Owner-led SMB", accounts: ["Fictional Bakery Co", "Old Co"] }],
    starter_lessons: [{ text: "Put the price before the timeline", scope: "team", sources: ["pilot-proposal.docx"] }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /Saved for the team/);
  assert.match(r.text, /1 formula \(as skills\)/);
  assert.match(r.text, /1 new axis/);
  assert.match(r.text, /show_learned_profile/);
  const after = await loadWorkspace();
  assert.deepEqual(after.config.axes.map((a) => a.id), ["who_pays", "industry"]);
  const bakery = after.accounts.find((a) => a.name === "Fictional Bakery Co")!;
  assert.equal(bakery.signals.industry, "food", "signal on the new axis kept");
  assert.equal(bakery.group, "Owner-led SMB");
  assert.equal(after.accounts.find((a) => a.slug === "old-co")!.group, "Keep me", "never regroups an account silently");
  const skill = after.items.find((i) => i.type === "skill" && i.title === "Pilot proposal")!;
  assert.equal(skill.scope, "team");
  assert.deepEqual(skill.tasks, ["proposal"]);
  assert.match(skill.body, /## What changes between clients, and why/);
  assert.ok(after.items.some((i) => i.id === "team-learned-voice" && i.scope === "team"));
  // The new hire (teammate) gets the team's formula and voice.
  const hire = await tools("teammate")("get_context", { task: "Draft a proposal for Client B" });
  assert.match(hire.text, /Pilot proposal/);
  assert.match(hire.text, /no exclamation marks/);
  assert.match(hire.text, /Put the price before the timeline/);
});
