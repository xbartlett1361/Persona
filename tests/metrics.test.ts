// Trust Phase 7 (test 13): the /admin first-stage numbers match hand-computed values. Fictional data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stageMetrics } from "../lib/metrics";
import type { Run, Workspace } from "../lib/types";
import { realWs, item } from "./helpers";

const run = (p: Partial<Run> & Pick<Run, "id" | "user" | "createdAt">): Run =>
  ({ task: "Write a cold email to Harbor Mint", taskType: "cold_email", diagnosis: "", used: [], ...p });
const review = (lessons: string[]) => ({ taste_points: [], next_prompts: [], automations: [], updatedAt: "2026-11-02T10:05:00.000Z", lessons: lessons.map((text) => ({ text, suggested_scope: "team" as const })) });
const used = (...ids: string[]) => ids.map((id) => ({ id, type: "lesson" as const, title: id, why: "" }));

function fixture(): Workspace {
  const ws = realWs();
  ws.items = [
    item({ id: "L1", type: "lesson", title: "Open with their trigger event", owner: "avery", scope: "team" }),
    item({ id: "L2", type: "lesson", title: "One ask per email", owner: "blake", scope: "team" }),
    item({ id: "L3", type: "lesson", title: "No exclamation marks", owner: "avery", scope: "me" }),
  ];
  ws.runs = [
    // Week of 2 Nov: Avery's first card 8 minutes after the workspace was made.
    run({ id: "r1", user: "avery", createdAt: "2026-11-02T10:00:00.000Z", drafts: 1, review: review(["Shorter subject", "Name the gym"]), used: used("L1") }),
    run({ id: "r2", user: "blake", createdAt: "2026-11-03T15:00:00.000Z", drafts: 1, review: review(["Cut the PS"]), used: used("L1", "L3"),
      sent: { at: "2026-11-03T16:00:00.000Z", via: "bcc", changes: [{ kind: "cut", summary: "Cut the second paragraph" }] } }),
    // Week of 9 Nov: Avery uses Blake's lesson; one redraft.
    run({ id: "r3", user: "avery", createdAt: "2026-11-10T09:00:00.000Z", drafts: 1, regenerations: 1, review: review([]), used: used("L1", "L2") }),
    run({ id: "r4", user: "avery", createdAt: "2026-11-10T09:20:00.000Z", regenOf: "r3", used: used("L1", "L2") }),
    // Week of 23 Nov: Blake uses only his own lesson, no card.
    run({ id: "r5", user: "blake", createdAt: "2026-11-24T11:00:00.000Z", used: used("L2") }),
  ];
  return ws;
}

test("trust 13: active weeks, corrections per draft, lessons reused and minutes to first card match by hand", () => {
  const m = stageMetrics(fixture(), { createdAt: "2026-11-02T09:52:00.000Z", kind: "prospect" });
  assert.equal(m.activeWeeks, 3, "2 Nov, 9 Nov and 23 Nov had get_context calls; 16 Nov had none");
  assert.equal(m.firstCardMinutes, 8);
  assert.deepEqual(m.weeks.map((w) => w.week), ["2026-11-23", "2026-11-09", "2026-11-02"]);
  const [w23, w9, w2] = m.weeks;
  // 2 Nov: r1 = 2 lessons; r2 = 1 lesson + 1 edit. 4 corrections / 2 drafts. Blake loaded Avery's L1 (L3 is personal).
  assert.deepEqual({ runs: w2.runs, drafts: w2.drafts, corrections: w2.corrections, perDraft: w2.perDraft, reused: w2.reused }, { runs: 2, drafts: 2, corrections: 4, perDraft: 2, reused: 1 });
  // 9 Nov: r3 = 0 lessons + 1 redraft; r4 is that redraft (not a new draft). Avery loaded Blake's L2.
  assert.deepEqual({ runs: w9.runs, drafts: w9.drafts, corrections: w9.corrections, perDraft: w9.perDraft, reused: w9.reused }, { runs: 2, drafts: 1, corrections: 1, perDraft: 1, reused: 1 });
  // 23 Nov: one run, no draft, Blake's own lesson only.
  assert.deepEqual({ runs: w23.runs, drafts: w23.drafts, reused: w23.reused, perDraft: w23.perDraft }, { runs: 1, drafts: 0, reused: 0, perDraft: undefined });
});

test("My workspace shows no minutes-to-first-card (its start date predates workspaces); no runs, no weeks", () => {
  assert.equal(stageMetrics(fixture(), { createdAt: "2026-01-01T00:00:00.000Z", kind: "mine" }).firstCardMinutes, undefined);
  const empty = stageMetrics({ ...fixture(), runs: [] }, { createdAt: "2026-11-02T09:52:00.000Z", kind: "prospect" });
  assert.deepEqual(empty, { activeWeeks: 0, weeks: [], firstCardMinutes: undefined, v9: { handoffs: 0, precedents: 0, asked: 0, drafts: 0, flagged: 0, byPrecedent: {}, byAsk: {} }, v10: { systems: 0, runs: 0, quiet: 0, auto: 0, undone: 0, unchecked: 0, missed: 0 } });
});
