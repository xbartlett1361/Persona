// Phase 3: runs, the no-copy-paste rule, outcomes and lesson judging.
import { legacyCall } from "../lib/tool-names";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../lib/context";
import { lessonFlags, lessonStats, canPromote } from "../lib/judging";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools } from "../lib/tools";
import type { Workspace, Run, Outcome } from "../lib/types";
import { realWs, item, account, at, spec } from "./helpers";

const SIG = { who_pays: "SMB owner", deal_size: "$5-50K", demand: "not searching", shows_3s: "no", trust: "high", time_to_value: "slow" };

function twoClients(): Workspace {
  const ws = realWs();
  ws.accounts.push(
    account("acme", "Acme Robotics", "ACME-BRIEF-SECRET", { signals: { ...SIG }, group: "Owner-led SMB" }),
    account("bolt", "Bolt Bikes", "Bolt brief", { signals: { ...SIG, trust: "medium" }, group: "Owner-led SMB" }),
  );
  ws.items.push(
    item({
      id: "ex-acme", type: "example", scope: "account:acme", account: "acme", title: "Acme proposal",
      body: "ACME-CONTENT: Dear Acme Robotics team, here is our plan.",
      patternNotes: "Open with the owner's lost hours, price as a pilot, then the case study. Acme Robotics loved it.",
      why: "Owner-led buyers fear long contracts.",
    }),
  );
  return ws;
}

test("Client B gets Client A's pattern notes but never Client A's content or name", () => {
  const ws = twoClients();
  const out = buildContext(ws, { user: "xander", task: "Draft a proposal", account: "Bolt Bikes" }).markdown;
  assert.ok(out.includes("Open with the owner's lost hours"), "pattern notes should travel to a similar account");
  assert.ok(out.includes("Owner-led buyers fear long contracts"));
  assert.ok(!out.includes("ACME-CONTENT"), "Client A's content leaked");
  assert.ok(!out.includes("ACME-BRIEF-SECRET"), "Client A's brief leaked");
  assert.ok(!/acme/i.test(out), "Client A's name leaked");
  assert.match(out, /never reuse their sentences/i);
  // Client A itself gets its own content in full.
  const a = buildContext(ws, { user: "xander", task: "Draft a proposal", account: "Acme Robotics" }).markdown;
  assert.ok(a.includes("ACME-CONTENT"));
});

test("an unlike account gets no pattern notes", () => {
  const ws = twoClients();
  ws.accounts.push(account("corp", "Corp Bank", "", { signals: { who_pays: "Enterprise", deal_size: "$500K+", demand: "searching", shows_3s: "yes", trust: "low", time_to_value: "fast" } }));
  const out = buildContext(ws, { user: "xander", task: "Draft a proposal", account: "Corp Bank" }).markdown;
  assert.ok(!out.includes("lost hours"));
});

test("every get_context makes a run with diagnosis, matched account and the items used, and asks only for rules_applied", () => {
  const ws = twoClients();
  const r = buildContext(ws, { user: "xander", task: "Draft a cold email", account: "Bolt Bikes" });
  assert.match(r.run.id, /^r-/);
  assert.equal(r.run.account, "bolt");
  assert.equal(r.run.taskType, "cold_email");
  assert.equal(r.run.matched?.slug, "acme");
  assert.match(r.run.diagnosis, /Owner-led SMB/);
  assert.ok(r.run.used.some((u) => u.id === "ex-acme" && /signal match/.test(u.why)));
  assert.ok(r.markdown.includes(`Run ID: ${r.run.id}`));
  assert.match(r.markdown, /Diagnose the account/);
  assert.match(r.markdown, /\[\[YOU:/);
  // Lean protocol: no rationale template to echo back; the card fills account type and matched work from the run.
  assert.doesNotMatch(r.markdown, /Persona rationale/);
  assert.match(r.markdown, /rationale\.rules_applied/);
});

const run = (id: string, lesson: string, account: string, outcome?: Outcome): Run => ({
  id, user: "xander", task: "t", taskType: "proposal", account, diagnosis: "", createdAt: at,
  used: [{ id: lesson, type: "lesson", title: "rule", why: "team lesson" }], outcome, outcomeAt: outcome ? at : undefined,
});

test("conflict flag after 3 losses in 4 runs in one group, and Keep hides it until a new loss", () => {
  const ws = twoClients();
  const lesson = item({ id: "L", type: "lesson", title: "Always lead with price" });
  ws.items.push(lesson);
  ws.runs.push(run("r1", "L", "acme", "lost"), run("r2", "L", "bolt", "no_response"), run("r3", "L", "acme", "won"));
  assert.equal(lessonFlags(ws, lesson).length, 0, "2 losses is not enough");
  ws.runs.push(run("r4", "L", "bolt", "lost"));
  const flags = lessonFlags(ws, lesson);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].text, "This rule lost in 3 of 4 accounts like this (Owner-led SMB). Keep, change, or retire?");
  assert.deepEqual(lessonStats(ws, "L").map((s) => [s.group, s.runs, s.wins, s.losses]), [["Owner-led SMB", 4, 1, 3]]);

  const kept = { ...lesson, flagKeptAt: "2026-06-01T00:00:00.000Z" };
  assert.equal(lessonFlags(ws, kept).length, 0, "Keep hides the flag");
  ws.runs.push({ ...run("r5", "L", "acme", "lost"), outcomeAt: "2026-07-01T00:00:00.000Z" });
  assert.equal(lessonFlags(ws, kept).length, 1, "a newer loss brings it back");
});

// Call the real MCP tools against an in-memory database.
function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await ((c) => cbs[c.name](c.args))(legacyCall(name, args));
    return { text: r.content[0].text, error: !!r.isError };
  };
}

test("get_context stores a run; record_outcome judges the lessons it used; a win proves the trial lessons it used", async () => {
  useKV(new MemoryKV());
  const ws = twoClients();
  ws.accounts.push(account("newco", "NewCo", "A new kind of client", { signals: { who_pays: "Enterprise" } }));
  await writeWorkspace(ws);
  const call = tools();

  const saved = await call("save_lesson", { spec: spec(), rule: "Lead with a pilot", scope: "team", client: "NewCo" });
  assert.match(saved.text, /trial/);
  const standing = await call("save_lesson", { spec: spec(), rule: "No jargon", scope: "team", client: "NewCo", standing: true });
  assert.doesNotMatch(standing.text, /trial/);
  let w = await loadWorkspace();
  const trial = w.items.find((i) => i.title === "Lead with a pilot")!;
  assert.equal(trial.status, "trial");
  assert.equal(w.items.find((i) => i.title === "No jargon")!.status, "active");

  const ctx = await call("get_context", { task: "Draft a proposal", client: "NewCo" });
  assert.match(ctx.text, /\(trial\) Lead with a pilot/);
  const runId = ctx.text.match(/Run ID: (r-\S+)/)![1];
  w = await loadWorkspace();
  assert.equal(w.runs.length, 1);
  assert.ok(w.runs[0].used.some((u) => u.id === trial.id));
  assert.equal(canPromote(w, trial), false);

  const rec = await call("record_outcome", { run_id: runId, outcome: "won", note: "signed a pilot" });
  assert.match(rec.text, /Recorded: Won for NewCo/);
  w = await loadWorkspace();
  assert.equal(w.runs[0].outcome, "won");
  assert.equal(w.runs[0].outcomeNote, "signed a pilot");
  // Proven: a win promotes the trial lesson it used (trial → active), no click needed.
  assert.equal(w.items.find((i) => i.id === trial.id)!.status, "active");
  assert.match(rec.text, /Proven by this win/);

  const bad = await call("record_outcome", { run_id: "r-nope", outcome: "lost" });
  assert.ok(bad.error);
  assert.match(bad.text, /no run with ID/);
});

test("save_example stores pattern notes and snapshots the account's signals", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(twoClients());
  const call = tools();
  await call("save_example", { title: "Bolt plan", content: "Full text", client: "Bolt Bikes", pattern_notes: "Lead with time saved", why_it_worked: "Owner cares about hours" });
  const e = (await loadWorkspace()).items.find((i) => i.title === "Bolt plan")!;
  assert.equal(e.scope, "account:bolt");
  assert.equal(e.patternNotes, "Lead with time saved");
  assert.equal(e.signals?.trust, "medium");
  assert.equal(e.group, "Owner-led SMB");
});
