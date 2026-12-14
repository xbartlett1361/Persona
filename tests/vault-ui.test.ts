// v3 Phase 6: the vault's "Last 30 days" strip and the run detail's buttons.
// All data is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { last30, delta } from "../lib/stats";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace, putRun } from "../lib/repo";
import { POST as vaultPOST } from "../app/api/[secret]/vault/route";
import { realWs, item } from "./helpers";
import type { Run, Workspace } from "../lib/types";

process.env.DEMO_SECRET = "master-secret-for-tests";
const NOW = Date.parse("2026-06-30T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const run = (id: string, at: string, extra: Partial<Run> = {}): Run => ({ id, user: "xander", task: "Draft a proposal", taskType: "proposal", diagnosis: "Enterprise", used: [], createdAt: at, ...extra });

test("last 30 days: counts what was learned and how it went, against the 30 days before", () => {
  const ws: Workspace = {
    ...realWs(), items: [
      item({ id: "l1", type: "lesson", title: "a", scope: "me", createdAt: daysAgo(2) }),
      item({ id: "l2", type: "lesson", title: "b", scope: "team", createdAt: daysAgo(10) }),
      item({ id: "l3", type: "lesson", title: "c", scope: "account:acme", createdAt: daysAgo(29) }),
      item({ id: "l4", type: "lesson", title: "old", scope: "team", createdAt: daysAgo(45) }),
      item({ id: "l5", type: "lesson", title: "pending", scope: "team", status: "pending", createdAt: daysAgo(1) }),
      item({ id: "l6", type: "lesson", title: "kit", scope: "team", source: "starter-kit", createdAt: daysAgo(1) }),
      item({ id: "l7", type: "lesson", title: "sample", scope: "team", sample: true, createdAt: daysAgo(1) }),
      item({ id: "s1", type: "skill", title: "skill", createdAt: daysAgo(3) }),
      item({ id: "s2", type: "skill", title: "kit skill", source: "starter-kit", createdAt: daysAgo(3) }),
    ],
    runs: [
      run("r1", daysAgo(5), { outcome: "meeting", outcomeAt: daysAgo(4) }),
      run("r2", daysAgo(40), { outcome: "won", outcomeAt: daysAgo(1) }), // old run, recent win: counts now
      run("r3", daysAgo(50), { outcome: "meeting", outcomeAt: daysAgo(48) }),
      run("r4", daysAgo(31)),
    ],
    notes: [
      { id: "n1", workspace: "main", user: "xander", text: "x", app: "linkedin", created_at: daysAgo(0.5), status: "unprocessed" },
      { id: "n2", workspace: "main", user: "xander", text: "y", app: "mac", created_at: daysAgo(70), status: "dismissed" },
    ],
  };
  const s = Object.fromEntries(last30(ws, NOW).map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(s), ["lessons", "skills", "runs", "meetings", "wins", "notes", "files"]);
  assert.equal(s.lessons.value, 3);
  assert.equal(s.lessons.prev, 1);
  assert.equal(s.lessons.sub, "1 personal · 2 team");
  assert.equal(s.skills.value, 1);
  assert.equal(s.runs.value, 1);
  assert.equal(s.runs.prev, 3); // 31, 40 and 50 days ago
  assert.equal(s.meetings.value, 1);
  assert.equal(s.meetings.prev, 1);
  assert.equal(s.wins.value, 1);
  assert.equal(s.notes.value, 1);
  assert.equal(delta(s.lessons), "▲ 2 vs the 30 days before");
  assert.equal(delta(s.runs), "▼ 2 vs the 30 days before");
  assert.equal(delta(s.meetings), "Same as the 30 days before");
  assert.equal(delta({ id: "x", label: "x", value: 0, prev: 0 }), "None yet");
});

const post = (body: object) => vaultPOST(
  new Request("http://localhost/api/master-secret-for-tests/vault", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ secret: "master-secret-for-tests" }) },
);

test("run detail: Me / Team save lessons and Build adds a routed skill, like the chat card", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  await putRun(run("r-detail", new Date().toISOString(), { user: "teammate", account: undefined }));

  assert.equal((await post({ action: "lesson.fromRun", runId: "r-detail", text: "Use British spelling", scope: "me" })).status, 200);
  assert.equal((await post({ action: "lesson.fromRun", runId: "r-detail", text: "Quote the pilot as a fixed fee", scope: "team" })).status, 200);
  const r = await post({
    action: "skill.fromRun", runId: "r-detail", title: "Security questionnaire answers", scope: "team",
    what_it_saves: "About an hour per enterprise deal",
    answers: [{ question: "Where do your standard answers live?", answer: "A shared doc" }, { question: "Who signs off?", answer: "" }],
  });
  assert.equal(r.status, 200);

  const ws = await loadWorkspace();
  const me = ws.items.find((i) => i.title === "Use British spelling")!;
  assert.equal(me.scope, "me");
  assert.equal(me.owner, "teammate", "a run's lessons belong to whoever ran it");
  assert.equal(me.runId, "r-detail");
  assert.equal(ws.items.find((i) => i.title === "Quote the pilot as a fixed fee")!.scope, "team");
  const sk = ws.items.find((i) => i.type === "skill" && i.title === "Security questionnaire answers")!;
  assert.equal(sk.id, "sk-security-questionnaire-answers-team");
  assert.equal(sk.scope, "team");
  assert.deepEqual(sk.tasks, ["proposal"]);
  assert.equal(sk.runId, "r-detail");
  assert.match(sk.body, /What it saves: About an hour per enterprise deal/);
  assert.match(sk.body, /- Where do your standard answers live\? A shared doc/);
  assert.match(sk.body, /- Who signs off\? \(not answered yet/);

  const gone = await post({ action: "skill.fromRun", runId: "r-nope", title: "x", scope: "me" });
  assert.equal(gone.status, 500);
  assert.match((await gone.json()).error, /that run no longer exists/);
});
