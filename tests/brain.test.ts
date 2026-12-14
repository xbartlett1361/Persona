// The promise made visible: the receipt line on every review card, and
// corrections per draft (the one number). All data here is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { registerTools } from "../lib/tools";
import { pinned } from "../lib/scope";
import { receipt, weekly, metric, trendLabel, correctionsFor, weekOf, isDraft } from "../lib/brain";
import type { Run, Workspace } from "../lib/types";
import { realWs, item, account, at } from "./helpers";

type Result = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
export function tools(user = "xander") {
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<Result>> = {};
  const fake = { registerTool: (name: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[name] = cb; } };
  registerTools(fake as never, user, { vault: "https://persona.example/vault/s3cret" });
  return async (name: string, args: Record<string, unknown>) => {
    const r = await pinned(() => cbs[name](args));
    return { text: r.content[0].text, error: !!r.isError, data: r.structuredContent };
  };
}

const run = (p: Partial<Run> & Pick<Run, "id">): Run => ({ user: "xander", task: "Write a cold email", taskType: "cold_email", diagnosis: "", used: [], createdAt: at, ...p });

function brainWs(): Workspace {
  const ws = realWs();
  ws.items = [];
  ws.runs = [];
  ws.accounts = [
    account("acme", "Acme Robotics", "", { group: "Owner-led SMB" }),
    account("bolt", "Bolt Bikes", "", { group: "Owner-led SMB" }),
    account("delta", "Delta Freight", "", { group: "Enterprise" }),
  ];
  // A correction made on a cold email for Bolt (a similar account), a starter rule, and a personal correction on research.
  ws.runs.push(run({ id: "r-old", account: "bolt", group: "Owner-led SMB", createdAt: "2026-11-02T10:00:00.000Z", review: { taste_points: [], next_prompts: [], lessons: [{ text: "Put pricing before the timeline", suggested_scope: "team" }], automations: [], updatedAt: at } }));
  ws.runs.push(run({ id: "r-research", taskType: "research", account: "delta", createdAt: "2026-11-03T10:00:00.000Z" }));
  ws.items.push(
    item({ id: "l-price", type: "lesson", title: "Put pricing before the timeline", runId: "r-old", source: "card" }),
    item({ id: "l-90", type: "lesson", title: "Keep cold emails under 90 words", source: "starter-kit" }),
    item({ id: "l-mine", type: "lesson", title: "Sign off with my first name only", scope: "me", runId: "r-research", source: "card" }),
  );
  return ws;
}

test("receipt: counts the lessons the draft followed and the past corrections among them", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(brainWs());
  const call = tools();
  const ctx = await call("get_context", { task: "Write a cold email to Acme Robotics", client: "Acme Robotics" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const r = await call("review_output", {
    run_id: runId,
    rationale: { account_type: "Owner-led SMB", rules_applied: ["Put pricing before the timeline.", "keep cold emails under 90 words", "Open with their news (playbook)"] },
    draft: "Subject: a pilot\n\nHi Sam, ...",
  });
  // 2 lessons followed (the playbook line isn't a lesson); 1 came from a correction on a similar account.
  assert.equal(r.data?.receipt, "Applied 2 team lessons · avoided 1 past correction.");
  assert.equal(r.text.split("\n")[0], "Applied 2 team lessons · avoided 1 past correction.", "the plain text starts with the receipt line");
  const saved = (await pinned(loadWorkspace)).runs.find((x) => x.id === runId)!;
  assert.deepEqual(saved.review?.receipt?.applied.sort(), ["l-90", "l-price"]);
  assert.deepEqual(saved.review?.receipt?.avoided, ["l-price"]);
  assert.equal(saved.drafts, 1);
  assert.match(saved.output ?? "", /Hi Sam/);
});

test("receipt: a personal correction from another kind of task isn't a past correction here; no line when nothing applied", async () => {
  const ws = brainWs();
  const r = run({ id: "r-now", account: "acme", group: "Owner-led SMB", used: ws.items.map((i) => ({ id: i.id, type: i.type, title: i.title, why: "" })) });
  ws.runs.push(r);
  const mine = receipt(ws, r, ["Sign off with my first name only"]);
  assert.equal(mine.text, "Applied 1 lesson.", "personal lesson: no 'team', and no 'avoided 0'");
  assert.deepEqual(receipt(ws, r, []), { applied: [], avoided: [] });
  assert.equal(receipt(ws, r, ["Something not in context"]).text, undefined, "0 applied → no line at all");
});

test("receipt: hidden on the card and in the plain text when no lesson was applied", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(brainWs());
  const call = tools();
  const ctx = await call("get_context", { task: "Write a cold email to Acme Robotics", client: "Acme Robotics" });
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const r = await call("review_output", { run_id: runId, rationale: { account_type: "Owner-led SMB", rules_applied: [] } });
  assert.equal(r.data?.receipt, undefined);
  assert.match(r.text.split("\n")[0], /^Persona card/);
  assert.ok(!/Applied 0|avoided 0/.test(r.text));
});

test("corrections per draft: per run = proposed lessons + sent edits + regenerations", () => {
  const ws = brainWs();
  ws.runs = [
    run({ id: "a", drafts: 1, review: { taste_points: [], next_prompts: [], lessons: [{ text: "Cut the history", suggested_scope: "team" }, { text: "Softer opener", suggested_scope: "me" }], automations: [], updatedAt: at },
      sent: { at, via: "bcc", changes: [{ kind: "moved", summary: "moved price up" }] }, regenerations: 1 }),
    run({ id: "a2", regenOf: "a", drafts: 1, review: { taste_points: [], next_prompts: [], lessons: [{ text: "cut the history.", suggested_scope: "team" }, { text: "Name the owner", suggested_scope: "team" }], automations: [], updatedAt: at } }),
  ];
  // the same lesson saved from the run isn't counted twice
  ws.items.push(item({ id: "l-x", type: "lesson", title: "Cut the history", runId: "a", source: "card" }));
  assert.deepEqual(correctionsFor(ws, ws.runs[0]), { run: "a", lessons: 3, edits: 1, regenerations: 1, total: 5 });
  assert.ok(isDraft(ws.runs[0]) && !isDraft(ws.runs[1]), "a regeneration isn't a separate draft");
});

test("corrections per draft: weekly averages per team and per person, trend from week 1, and the source runs", () => {
  const ws = brainWs();
  const RULES = ["Lead with the pilot", "Cut company history", "Name the owner's lost hours", "One ask per email"];
  const L = (n: number) => ({ taste_points: [], next_prompts: [], lessons: RULES.slice(0, n).map((text) => ({ text, suggested_scope: "team" as const })), automations: [], updatedAt: at });
  ws.runs = [
    // week of Mon 30 Nov: 3 drafts, 4 + 2 + 0 = 6 corrections → 2.0
    run({ id: "w1a", createdAt: "2026-11-30T09:00:00.000Z", drafts: 1, review: L(4) }),
    run({ id: "w1b", createdAt: "2026-12-02T09:00:00.000Z", drafts: 1, review: L(2), user: "sam" }),
    run({ id: "w1c", createdAt: "2026-12-06T22:00:00.000Z", drafts: 1, review: L(0) }),
    // not a draft (research, no card): ignored
    run({ id: "w1r", createdAt: "2026-12-01T09:00:00.000Z" }),
    // week of Mon 7 Dec: 2 drafts, 1 + (0 lessons, 0 edits, 0 regens) = 1 → 0.5
    run({ id: "w2a", createdAt: "2026-12-07T00:30:00.000Z", drafts: 1, review: L(1) }),
    run({ id: "w2b", createdAt: "2026-12-09T09:00:00.000Z", drafts: 1, review: L(0), user: "sam" }),
  ];
  assert.equal(weekOf("2026-12-06T22:00:00.000Z"), "2026-11-30", "Sunday belongs to the week that started Monday");
  assert.equal(weekOf("2026-12-07T00:30:00.000Z"), "2026-12-07");
  const w = weekly(ws);
  assert.deepEqual(w.map((x) => [x.week, x.drafts, x.corrections, x.avg]), [["2026-11-30", 3, 6, 2], ["2026-12-07", 2, 1, 0.5]]);
  assert.deepEqual(w[0].runs.map((r) => [r.run, r.total]), [["w1a", 4], ["w1b", 2], ["w1c", 0]], "the detail lists the runs behind the number");
  const m = metric(ws);
  assert.equal(m.value, 0.5);
  assert.equal(m.first, 2);
  assert.equal(m.change, -75);
  assert.equal(trendLabel(m), "↓ 75%");
  // per person: sam 2 → 0
  const sam = metric(ws, { user: "sam" });
  assert.deepEqual(sam.weeks.map((x) => x.avg), [2, 0]);
  assert.equal(trendLabel(sam), "↓ 100%");
  // one week only: no trend shown
  assert.equal(trendLabel(metric({ ...ws, runs: ws.runs.slice(0, 3) })), "");
});

test("regenerations: asking for the same task again counts on the first run; a second full card is a redraft, a Fix revision isn't", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(brainWs());
  const call = tools();
  const id = async () => (await call("get_context", { task: "Write a cold email to Acme Robotics about the pilot", client: "Acme Robotics" })).text.match(/Run ID: (\S+)/)![1];
  const first = await id();
  const second = await id();
  let ws = await pinned(loadWorkspace);
  assert.equal(ws.runs.find((r) => r.id === second)?.regenOf, first);
  assert.equal(ws.runs.find((r) => r.id === first)?.regenerations, 1);
  const card = { account_type: "SMB", rules_applied: [] };
  await call("review_output", { run_id: first, rationale: card });
  await call("review_output", { run_id: first, rationale: card }); // redraft
  await call("review_output", { run_id: first, rationale: card, fixed: true }); // Persona's Fix: not a correction
  await call("review_output", { run_id: first, proposed_lessons: [{ text: "Say pilot, not trial", suggested_scope: "team" }] }); // lessons only
  ws = await pinned(loadWorkspace);
  const r = ws.runs.find((x) => x.id === first)!;
  assert.equal(r.drafts, 3);
  assert.equal(r.regenerations, 2);
  assert.deepEqual(correctionsFor(ws, r), { run: first, lessons: 1, edits: 0, regenerations: 2, total: 3 });
  assert.equal(weekly(ws).reduce((n, w) => n + w.drafts, 0), 1, "the regeneration run isn't a second draft");
});
