// The pre-send check (review card, extension) and the Monday report. All data here is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { POST as checkRoute, GET as checkGet } from "../app/api/capture/check/route";
import { createCaptureKey } from "../lib/capture";
import { breaks, checkText, missesLine, _test } from "../lib/check";
import { mondayReport, reportEmail } from "../lib/report";
import { correctionsFor } from "../lib/brain";
import type { Run, Workspace } from "../lib/types";
import { realWs, item, account, at, tools } from "./helpers";

const DAY = 86_400_000;
const run = (p: Partial<Run> & Pick<Run, "id">): Run => ({ user: "xander", task: "Write a cold email", taskType: "cold_email", diagnosis: "", used: [], createdAt: new Date().toISOString(), ...p });

function ws0(): Workspace {
  const ws = realWs();
  ws.items = [
    item({ id: "l-price", type: "lesson", title: "Put the price on page 1", source: "card" }),
    item({ id: "l-bang", type: "lesson", title: "Never use exclamation marks", source: "card" }),
    item({ id: "l-90", type: "lesson", title: "Keep cold emails under 90 words", source: "starter-kit" }),
    item({ id: "l-proposal", type: "lesson", title: "Keep proposals to one page", source: "card" }),
  ];
  ws.runs = [];
  ws.accounts = [account("acme-robotics", "Acme Robotics")];
  ws.members = ws.members.map((m) => (m.id === "xander" ? { ...m, email: "owner@northlight.example" } : m));
  return ws;
}

const BAD = `Subject: A pilot for Acme Robotics

Hi Sam,

Congrats on the new plant! Your team loses about six hours a week to manual quoting.
We'd run a two-week pilot on one product line.
Would a 20-minute call on Thursday work?

Best,
Xander`;
const GOOD = `Subject: A pilot for Acme Robotics

Hi Sam,

A two-week pilot on one product line costs $4,000. Your team loses about six hours a week to manual quoting.
Would a 20-minute call on Thursday work?

Best,
Xander`;

test("check: reads the common kinds of lesson and ignores what it can't check", () => {
  const d = _test.read(`Hi Dana,\n\nWe've been at this since 2012! Our timeline is two weeks.\nThe pilot costs $4,000.\nWould Thursday work? Or Friday?\n\nBest,\nSam`);
  assert.equal(breaks("Keep it under 10 words", d), "20 words (limit 10)");
  assert.equal(breaks("Never use exclamation marks", d), "1 exclamation mark");
  assert.equal(breaks("Lead with the pilot price, before the timeline", d), "pilot price comes after timeline");
  assert.equal(breaks("Cut company history", d), "mentions company history");
  assert.equal(breaks("Include a case study", d), "no case study");
  assert.equal(breaks("One ask, near the end", d), "2 questions");
  assert.equal(breaks('Never say "circle back"', d), undefined);
  assert.equal(breaks("Use a softer opener", d), undefined, "taste: left to the AI");
  assert.equal(breaks("Price it as a two-week pilot", d), undefined);
  // The greeting and sign-off don't count as words or sentences.
  assert.equal(d.words, 20);
});

test("pre-send check: the card lists the broken lesson on top, and Fix asks for a revision that isn't counted as a redraft", async () => {
  useKV(new MemoryKV());
  await pinned(() => writeWorkspace(ws0()));
  const call = tools();
  const id = (await call("get_context", { task: "Write a cold email to Acme Robotics", client: "Acme Robotics" })).text.match(/Run ID: (\S+)/)![1];
  const r = await call("review_output", {
    run_id: id, draft: BAD,
    rationale: { account_type: "Owner-led SMB", rules_applied: ["Keep cold emails under 90 words"] },
    lesson_misses: [{ lesson: "Never use exclamation marks", why: "one in the opener" }],
  });
  const misses = r.data?.misses as { id: string; title: string; why: string }[];
  assert.deepEqual(misses.map((m) => m.id).sort(), ["l-bang", "l-price"], "no price at all breaks 'price on page 1'; the AI's own miss is merged, not doubled; the proposal lesson doesn't apply to an email");
  assert.equal(misses.find((m) => m.id === "l-price")?.why, "no price in the draft");
  assert.equal(r.data?.misses_line, "Breaks 2 lessons: never use exclamation marks; price on page 1. Fix?");
  const lines = r.text.split("\n");
  assert.equal(lines[0], "Applied 1 team lesson.");
  assert.match(lines[1], /^Breaks 2 lessons: never use exclamation marks; price on page 1\. Reply "fix"/, "plain text: misses right under the receipt");
  const fix = r.data?.fix as string;
  assert.match(fix, /Put the price on page 1 \(now: no price in the draft\)/);
  assert.match(fix, new RegExp(`run_id "${id}", fixed: true`));
  let w = await pinned(loadWorkspace);
  let saved = w.runs.find((x) => x.id === id)!;
  assert.equal(saved.checks, 1);
  assert.equal(saved.review?.misses?.length, 2);

  // The AI follows Fix: the revision passes, and isn't a correction.
  const r2 = await call("review_output", { run_id: id, draft: GOOD, fixed: true, rationale: { account_type: "Owner-led SMB", rules_applied: ["Keep cold emails under 90 words", "Put the price on page 1", "Never use exclamation marks"] } });
  assert.equal(r2.data?.misses, undefined);
  assert.equal(r2.text.split("\n")[0], "Applied 3 team lessons.");
  w = await pinned(loadWorkspace);
  saved = w.runs.find((x) => x.id === id)!;
  assert.equal(saved.drafts, 2);
  assert.equal(saved.regenerations ?? 0, 0, "a Fix isn't a redraft");
  assert.deepEqual(saved.review?.misses, []);
  assert.equal(correctionsFor(w, saved).total, 0);
});

test("extension check: a capture key gets the lessons a hand-written draft breaks, and nothing else", async () => {
  useKV(new MemoryKV());
  await pinned(() => writeWorkspace(ws0()));
  const k = await createCaptureKey("xander", "test");
  const post = (body: unknown, key = k.key) => checkRoute(new Request("http://x/api/capture/check", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const res = await post({ subject: "A pilot", text: BAD, to: ["sam@acmerobotics.example"] });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(body.misses.map((m: { title: string }) => m.title).sort(), ["Never use exclamation marks", "Put the price on page 1"]);
  assert.equal(body.message, "Breaks 2 lessons");
  assert.ok(!JSON.stringify(body).includes("one page"), "lessons the draft follows (or that don't apply) aren't returned");
  const ok = await (await post({ text: GOOD })).json();
  assert.deepEqual(ok.misses, []);
  assert.equal(ok.message, "All lessons followed");
  const w = await pinned(loadWorkspace);
  assert.equal(w.runs.length, 0, "nothing stored");
  assert.equal((await post({ text: BAD }, "pcap_nope")).status, 401);
  assert.equal((await checkGet()).status, 403);
  // A personal lesson only checks that person's drafts.
  const ws = ws0();
  ws.items.push(item({ id: "l-me", type: "lesson", title: 'Never say "Congrats"', scope: "me", owner: "teammate" }));
  assert.ok(!checkText(ws, "xander", BAD).some((m) => m.id === "l-me"));
  assert.ok(checkText(ws, "teammate", BAD).some((m) => m.id === "l-me"));
  assert.equal(missesLine([]), undefined);
});

test("Monday report: five lines with the right numbers, each with its detail", () => {
  const now = Date.parse("2026-12-14T09:00:00.000Z");
  const ago = (d: number) => new Date(now - d * DAY).toISOString();
  const ws = ws0();
  ws.accounts = ws.accounts.map((a) => ({ ...a, updatedAt: ago(10) }));
  ws.accounts.push(account("old-co", "Old Co", "a brief", { updatedAt: ago(120) }), account("fresh", "Fresh Co", "", { updatedAt: ago(5) }));
  ws.items.push(
    item({ id: "l-new1", type: "lesson", title: "Name their lost hours in line one", source: "learned", createdAt: ago(2), evidence: [{ kind: "sent", user: "xander", at: ago(2) }, { kind: "proposed", user: "sam", at: ago(3) }] }),
    item({ id: "l-new2", type: "lesson", title: "Cut company history", source: "card", status: "trial", createdAt: ago(1) }),
    item({ id: "l-wait", type: "lesson", title: "Waiting lesson", source: "learned", status: "pending", createdAt: ago(1) }),
    item({ id: "l-kit", type: "lesson", title: "Starter rule", source: "starter-kit", createdAt: ago(1) }),
    item({ id: "l-private", type: "lesson", title: "My private sign-off", scope: "me", owner: "teammate", source: "card", createdAt: ago(1) }),
  );
  const rev = (lessons: string[], avoided: string[] = []) => ({ rationale: { account_type: "", rules_applied: [] }, taste_points: [], next_prompts: [], lessons: lessons.map((text) => ({ text, suggested_scope: "team" as const })), automations: [], receipt: { applied: avoided, avoided }, updatedAt: at });
  // Week 1 (a month ago): 2 drafts, 4 corrections. This week: 3 drafts.
  ws.runs.push(
    run({ id: "r-w1a", createdAt: ago(28), review: rev(["A", "B", "C"]) }),
    run({ id: "r-w1b", createdAt: ago(27), review: rev(["D"]) }),
    run({ id: "r-p1", task: "Write a proposal for Acme", taskType: "proposal", createdAt: ago(3), review: rev(["Price on page 1", "Shorter intro"], ["l-price"]), regenerations: 1 }),
    run({ id: "r-p2", task: "Write a proposal for Bolt", taskType: "proposal", createdAt: ago(2), review: rev([], ["l-price", "l-bang", "l-private"]) }),
    run({ id: "r-c1", createdAt: ago(1), review: rev(["Short opener"], []), sent: { at: ago(1), via: "bcc", changes: [{ kind: "cut", summary: "cut company history" }] } }),
  );
  // Repeated instructions → the top suggested skill.
  const long = "Format the proposal PDF with our logo top left, a one line summary, the price table on page one, then the timeline, then the team, in Inter 11pt with wide margins please";
  for (const [i, d] of [10, 9, 8].entries()) ws.runs.push(run({ id: `r-i${i}`, taskType: "proposal", createdAt: ago(d + 20), instructions: long }));

  const r = mondayReport(ws, now);
  assert.deepEqual(r.lines.map((l) => l.key), ["number", "learned", "avoided", "weakest", "manual"]);
  const [num, learned, avoided, weakest, manual] = r.lines;
  // This week (Monday Dec 14) has no drafts yet, so the number is the week of Dec 7:
  // r-p1 = 2 lessons + 1 regen = 3; r-p2 = 0; r-c1 = 1 lesson + 1 edit = 2 → 5 / 3 drafts = 1.67. Week 1 = 4 / 2 = 2 → ↓ 17%.
  assert.equal(num.value, "1.7 ↓ 17%");
  assert.equal(num.detail[0].sub, "1.7 · 5 corrections · 3 drafts");
  assert.equal(learned.value, "2", "learned this week: not pending, not starter kit, not someone's personal lesson");
  assert.equal(learned.detail[0].text, "Name their lost hours in line one", "most evidence first");
  assert.equal(learned.detail[0].sub, "team · seen 2× · 2 people");
  assert.equal(avoided.value, "2");
  assert.deepEqual(avoided.detail.map((d) => [d.text, d.sub]), [["Put the price on page 1", "2 drafts"], ["Never use exclamation marks", "1 draft"]]);
  assert.equal(weakest.value, "Proposal / plan · 3 corrections");
  assert.deepEqual(weakest.detail.map((d) => d.run), ["r-p1", "r-p2"]);
  assert.equal(manual.value, "Proposal format skill · 1 stale brief");
  assert.equal(manual.detail[1].text, "Old Co");
  assert.equal(manual.detail[1].sub, "brief 120 days old");
  const mail = reportEmail(r, "My workspace");
  assert.equal(mail.subject, "Persona · My workspace · Dec 7–Dec 14");
  assert.equal(mail.text.split("\n\n").length, 5);
  assert.ok(!mail.text.includes("/vault/"), "no secret link in the email");
});
