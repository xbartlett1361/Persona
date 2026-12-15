// Learning from everywhere: what was actually sent, repeated instructions,
// client feedback, the same fix from two people, redrafts, evidence and
// thresholds, and contradictions. All data here is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { POST as emailIn } from "../app/api/[secret]/email-in/route";
import { POST as sentRoute } from "../app/api/capture/sent/route";
import { createCaptureKey } from "../lib/capture";
import { diffDraft, cleanBody, shown, evidenceLabel, contradicts, repeatedInstructions, teamMerges, gaps, suggestions, addCandidate } from "../lib/learn";
import { correctionsFor } from "../lib/brain";
import type { Run, Workspace } from "../lib/types";
import { realWs, item, account, at, tools, spec } from "./helpers";

process.env.DEMO_SECRET = "s3cret";
const params = { params: Promise.resolve({ secret: "s3cret" }) };
const run = (p: Partial<Run> & Pick<Run, "id">): Run => ({ user: "xander", task: "Write a cold email", taskType: "cold_email", diagnosis: "", used: [], createdAt: new Date().toISOString(), ...p });

const DRAFT = `Subject: A pilot for Acme Robotics

Hi Sam,

We were founded in 2009 and have spent fifteen years building growth programs for owner-led firms.
Your team loses about six hours a week to manual quoting.
We'd run a two-week pilot on one product line.
The pilot costs $4,000, paid at the end.
Would a 20-minute call on Thursday work?

Best,
Xander
Northlight Studio | +1 555 0100`;

// What the user actually sent: price moved up, company history cut; greeting, spacing and signature changed too.
const SENT = `Hey Sam -

The pilot costs $4,000, paid at the end.
Your team loses about six hours a week to manual quoting.
We'd run a two-week   pilot on one product line.

Would a 20-minute call on Thursday work?

Thanks!
X
--
Sent from my phone`;

function ws0(): Workspace {
  const ws = realWs();
  ws.items = [];
  ws.runs = [];
  ws.accounts = [account("acme-robotics", "Acme Robotics", "", { group: "Owner-led SMB" })];
  ws.members = [
    { id: "xander", name: "Xander", role: "owner", accounts: [], allAccounts: true, status: "active", email: "xander@northlight.example", createdAt: at },
    { id: "sam", name: "Sam", role: "member", accounts: [], allAccounts: true, status: "active", email: "sam@northlight.example", createdAt: at },
  ];
  return ws;
}

const postmark = (p: Record<string, unknown>) =>
  emailIn(new Request("http://x/api/s3cret/email-in", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }), params);

test("diff: real edits become short summaries; whitespace, greeting and signature changes are ignored", () => {
  const changes = diffDraft(DRAFT, SENT);
  const summaries = changes.map((c) => c.summary);
  assert.ok(summaries.includes("moved price up"), summaries.join(" | "));
  assert.ok(summaries.includes("cut company history"), summaries.join(" | "));
  assert.ok(!summaries.some((s) => /greeting|Hey|Thanks|Sent from|signature|Xander/i.test(s)), summaries.join(" | "));
  assert.ok(changes.length <= 5);
  // Same text with only cosmetic changes: nothing to learn.
  const cosmetic = DRAFT.replace("Hi Sam,", "Hello Sam!").replace(/\n/g, "\n\n").replace("Best,\nXander\nNorthlight Studio | +1 555 0100", "Cheers,\nX");
  assert.deepEqual(diffDraft(DRAFT, cosmetic), []);
  assert.equal(cleanBody(DRAFT).subject, "A pilot for Acme Robotics");
});

test("bcc: a sent email is matched to its run by recipient and subject, and becomes candidate lessons from the real edits", async () => {
  useKV(new MemoryKV());
  const ws = ws0();
  ws.runs = [
    run({ id: "r-acme", account: "acme-robotics", output: DRAFT, drafts: 1 }),
    run({ id: "r-other", output: "Subject: Hiring update\n\nHi team, the new ops lead starts Monday. Please make them welcome.", drafts: 1 }),
  ];
  await pinned(() => writeWorkspace(ws));
  const res = await (await postmark({
    FromFull: { Email: "xander@northlight.example" }, ToFull: [{ Email: "sam@acmerobotics.example" }], OriginalRecipient: "abc123@inbound.postmarkapp.example",
    Subject: "A pilot for Acme Robotics", TextBody: SENT,
  })).json();
  assert.equal(res.ok, true);
  assert.equal(res.sent.matched, true);
  assert.equal(res.sent.run, "r-acme");
  const after = await pinned(loadWorkspace);
  const r = after.runs.find((x) => x.id === "r-acme")!;
  assert.equal(r.sent?.via, "bcc");
  assert.ok(r.sent!.changes.some((c) => c.summary === "moved price up"));
  const cands = after.items.filter((i) => i.status === "pending" && i.source === "learned");
  assert.deepEqual(cands.map((c) => c.title).sort(), ["Cut company history", "Put the price earlier"]);
  for (const c of cands) {
    assert.ok(shown(c), "once from a sent-version difference is enough to show");
    assert.equal(c.evidence?.[0].kind, "sent");
    assert.equal(c.evidence?.[0].run, "r-acme");
    assert.equal(c.evidence?.[0].account, "acme-robotics");
  }
  assert.ok(!after.items.some((i) => /Sam|quoting|Thursday/.test(i.title)), "the sent email's text isn't stored as lessons");
  // the edits count as corrections on that draft
  assert.equal(correctionsFor(after, r).edits, r.sent!.changes.length);
});

test("bcc: an unmatched sent email keeps nothing; a run tag matches directly", async () => {
  useKV(new MemoryKV());
  const ws = ws0();
  ws.runs = [run({ id: "r-tag1", output: DRAFT, drafts: 1 })];
  await pinned(() => writeWorkspace(ws));
  const none = await (await postmark({ From: "Xander <xander@northlight.example>", To: "dana@else.example", OriginalRecipient: "in@inbound.example", Subject: "Dinner", TextBody: "Are we still on for dinner on Friday at eight? I booked the place by the river." })).json();
  assert.equal(none.sent.matched, false);
  assert.equal((await pinned(loadWorkspace)).items.length, 0, "nothing stored from an unmatched sent email");
  const tagged = await (await postmark({ From: "xander@northlight.example", To: "sam@acme.example", Subject: "quick one", TextBody: "Totally different words here about the pilot.", HtmlBody: "<p>Totally different words here about the pilot.</p><!-- persona:r-tag1 -->" })).json();
  assert.equal(tagged.sent.run, "r-tag1");
  assert.equal(tagged.sent.how, "tag");
});

test("extension: Learn from this sends one sent email with a capture key and gets back what changed (never vault content)", async () => {
  useKV(new MemoryKV());
  const ws = ws0();
  ws.runs = [run({ id: "r-ext", account: "acme-robotics", output: DRAFT, drafts: 1 })];
  await pinned(() => writeWorkspace(ws));
  const k = await createCaptureKey("xander", "test");
  const res = await sentRoute(new Request("http://x/api/capture/sent", { method: "POST", headers: { Authorization: `Bearer ${k.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ subject: "A pilot for Acme Robotics", to: ["sam@acmerobotics.example"], text: SENT }) }));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.match(body.message, /^Learned \d changes?: .*moved price up/);
  assert.ok(!/Acme|Sam|\$4,000/.test(body.message), "no vault content in the answer");
  assert.equal((await pinned(loadWorkspace)).runs[0].sent?.via, "extension");
  const bad = await sentRoute(new Request("http://x/api/capture/sent", { method: "POST", headers: { Authorization: "Bearer pcap_nope" }, body: "{}" }));
  assert.equal(bad.status, 401);
});

test("threshold: a candidate stays hidden after one sighting and shows its evidence after two", async () => {
  useKV(new MemoryKV());
  const ws = ws0();
  ws.accounts.push(account("bolt-bikes", "Bolt Bikes"));
  await pinned(() => writeWorkspace(ws));
  const x = tools("xander"), s = tools("sam");
  const card = async (call: ReturnType<typeof tools>, client: string) => {
    const id = (await call("get_context", { task: `Write a cold email to ${client}`, client })).text.match(/Run ID: (\S+)/)![1];
    await call("review_output", { run_id: id, proposed_lessons: [{ text: "Name the owner's lost hours in line one", suggested_scope: "team", spec: spec() }] });
  };
  await card(x, "Acme Robotics");
  let w = await pinned(loadWorkspace);
  const c1 = w.items.find((i) => i.source === "learned")!;
  assert.equal(c1.status, "pending");
  assert.equal(shown(c1), false, "seen once (proposed, not saved): hidden");
  await card(s, "Bolt Bikes");
  w = await pinned(loadWorkspace);
  const learned = w.items.filter((i) => i.source === "learned");
  assert.equal(learned.length, 1, "the second sighting joins the same candidate");
  assert.equal(shown(learned[0]), true);
  assert.equal(evidenceLabel(learned[0].evidence), "seen 2× · 2 people · 2 accounts");
  // Saving it from a card turns the candidate into the lesson, keeping its evidence.
  await x("save_lesson", { spec: spec(), rule: "Name the owner's lost hours in line one", scope: "team", run_id: learned[0].evidence![0].run });
  w = await pinned(loadWorkspace);
  assert.equal(w.items.filter((i) => i.status === "pending").length, 0);
  assert.equal(w.items.find((i) => i.title === "Name the owner's lost hours in line one")!.evidence?.length, 2);
});

test("contradiction: a candidate that conflicts with an active lesson is flagged with it", () => {
  const ws = ws0();
  ws.items = [item({ id: "l-end", type: "lesson", title: "Put the price at the end" }), item({ id: "l-short", type: "lesson", title: "Keep cold emails under 90 words" })];
  assert.equal(contradicts("Put the price at the end", "Put the price earlier"), true);
  assert.equal(contradicts("Put the price at the end", "Put the price on page 1"), true);
  assert.equal(contradicts("Never use bullet points", "Use bullet points for the plan"), true);
  assert.equal(contradicts("Put the price at the end", "Cut company history"), false);
  assert.equal(contradicts("Keep cold emails under 90 words", "Keep cold emails short"), false);
  const c = addCandidate(ws, { text: "Put the price earlier", scope: "team", owner: "xander", evidence: { kind: "sent", user: "xander", at } })!;
  assert.deepEqual(c.conflict?.with, "l-end");
  const ok = addCandidate(ws, { text: "Cut company history", scope: "team", owner: "xander", evidence: { kind: "sent", user: "xander", at } })!;
  assert.equal(ok.conflict, undefined);
});

test("repeated instructions: the same long instruction in 3 runs is one skill suggestion, not three", () => {
  const ws = ws0();
  const base = "Make the PDF one page, black and white only, with a bold title in 28pt, three sections called Problem, Pilot and Price, no bullet points, and our logo bottom right at 40px wide please";
  ws.runs = [
    run({ id: "i1", instructions: base, createdAt: "2026-12-01T09:00:00Z" }),
    run({ id: "i2", instructions: base.replace("please", "thanks").replace("28pt", "30pt"), createdAt: "2026-12-02T09:00:00Z" }),
    run({ id: "i3", instructions: `As always: ${base}`, createdAt: "2026-12-03T09:00:00Z" }),
    run({ id: "i4", instructions: "Short note", createdAt: "2026-12-03T10:00:00Z" }),
    run({ id: "i5", instructions: "Research the company's last three press releases and their CEO's LinkedIn posts from this quarter, then list five specific pains they mention in their own words with links to each source", createdAt: "2026-12-04T09:00:00Z" }),
  ];
  const two = repeatedInstructions({ ...ws, runs: ws.runs.slice(0, 2) });
  assert.equal(two.length, 0, "twice isn't enough");
  const s = repeatedInstructions(ws);
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].runs, ["i1", "i2", "i3"]);
  assert.equal(s[0].text, "You've explained your PDF format 3 times. Make it a skill?");
  ws.runs.push(run({ id: "i6", instructions: base, createdAt: "2026-12-05T09:00:00Z" }));
  assert.equal(repeatedInstructions(ws).length, 1, "a fourth time updates the same suggestion");
  assert.equal(repeatedInstructions(ws)[0].text, "You've explained your PDF format 4 times. Make it a skill?");
  // built (a skill from one of its runs) or dismissed: gone
  assert.equal(repeatedInstructions({ ...ws, items: [item({ id: "sk", type: "skill", title: "PDF format", runId: "i2" })] }).length, 0);
  assert.equal(suggestions({ ...ws, config: { ...ws.config, dismissed: [s[0].key] } }, () => []).filter((x) => x.kind === "repeat").length, 0);
});

test("review card: a repeated instruction shows up as a Build idea on the next card", async () => {
  useKV(new MemoryKV());
  await pinned(() => writeWorkspace(ws0()));
  const call = tools();
  const ins = "Format the proposal as a one page PDF with the price in a box on the right, the timeline as three numbered weeks, no bullet points and the client's logo top left, always";
  let id = "";
  for (let k = 0; k < 3; k++) id = (await call("get_context", { task: `Draft a proposal for client ${k}`, user_instructions: ins })).text.match(/Run ID: (\S+)/)![1];
  const r = await call("review_output", { run_id: id, rationale: { account_type: "x", rules_applied: [] } });
  const ideas = (r.data as { automations: { title: string; what_it_saves: string; body?: string }[] }).automations;
  assert.equal(ideas[0].title, "Proposal format skill");
  assert.equal(ideas[0].what_it_saves, "You've explained your proposal format 3 times. Make it a skill?");
  assert.equal(ideas[0].body, ins);
});

test("same fix from 2 people: one team-lesson suggestion; gaps: redrafts and abandoned drafts flag a missing lesson", () => {
  const ws = ws0();
  ws.items = [
    item({ id: "m1", type: "lesson", scope: "me", owner: "xander", title: "Never open with 'I hope you're well'" }),
    item({ id: "m2", type: "lesson", scope: "me", owner: "sam", title: "never open with I hope you're well" }),
    item({ id: "m3", type: "lesson", scope: "me", owner: "sam", title: "Sign off with my first name" }),
  ];
  const m = teamMerges(ws);
  assert.equal(m.length, 1);
  assert.deepEqual(m[0].items?.sort(), ["m1", "m2"]);
  assert.equal(evidenceLabel(m[0].evidence), "seen 2× · 2 people");
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  const card = { taste_points: [], next_prompts: [], lessons: [], automations: [], updatedAt: at, rationale: { account_type: "x", rules_applied: [] } };
  ws.runs = [
    run({ id: "g1", taskType: "proposal", createdAt: old, review: card, drafts: 1 }), // abandoned: no outcome, nothing saved, 10 days old
    run({ id: "g2", taskType: "cold_email", review: card, drafts: 4, regenerations: 3 }), // 3 redrafts
    run({ id: "g3", taskType: "proposal", createdAt: new Date().toISOString(), review: card, drafts: 1 }), // too recent to be abandoned
  ];
  const g = gaps(ws);
  assert.deepEqual(g.map((x) => [x.taskType, x.evidence.length]), [["cold_email", 3]], "one abandoned proposal is below the threshold");
  ws.runs.push(run({ id: "g4", taskType: "proposal", createdAt: old, review: card, drafts: 1, outcome: undefined }));
  assert.deepEqual(gaps(ws).map((x) => x.taskType).sort(), ["cold_email", "proposal"]);
});

test("client feedback: a forwarded client email becomes a pending lesson for that account", async () => {
  useKV(new MemoryKV());
  await pinned(() => writeWorkspace(ws0()));
  const res = await (await postmark({
    From: "sam@northlight.example", To: "lessons@inbound.example", OriginalRecipient: "lessons@inbound.example", Subject: "Fwd: Re: pilot proposal",
    TextBody: "FYI\n\n---------- Forwarded message ---------\nFrom: Dana Lee <dana@acmerobotics.example>\nDate: Mon, Dec 7\nSubject: Re: pilot proposal\nTo: Sam <sam@northlight.example>\n\nThe price came too late in the doc. We almost stopped reading before we found it.\n\nDana",
  })).json();
  assert.equal(res.feedback, 1);
  const c = (await pinned(loadWorkspace)).items.find((i) => i.source === "learned")!;
  assert.equal(c.scope, "account:acme-robotics");
  assert.match(c.title, /^Acme Robotics: “The price came too late in the doc\./);
  assert.equal(c.evidence?.[0].kind, "feedback");
  assert.ok(shown(c));
});
