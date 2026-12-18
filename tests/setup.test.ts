// Onboarding Phase 2: the persona-setup run and the checks save_onboarding enforces.
// All companies, files and people here are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { detectLevel, divergentAxes, dirty, missingAsk } from "../lib/setup";
import { realWs, tools } from "./helpers";

async function fresh() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.accounts = [];
  await writeWorkspace(ws);
  return tools("xander");
}

const proposals = [
  { name: "Proposal - Fernway Dental.docx", type: "proposal", account: "Fernway Dental" },
  { name: "Proposal - Brightloop Labs.pdf", type: "proposal", account: "Brightloop Labs" },
  { name: "Proposal - Copperfield Legal.docx", type: "proposal", account: "Copperfield Legal" },
];
const proposalFormula = {
  deliverable: "Proposal", task_types: ["proposal"],
  inputs: ["discovery call notes", "their site"], steps: ["Quote what they said", "Diagnose", "Pick one play"],
  sections: ["Their words", "Diagnosis", "Plan", "Timeline", "Asks"], length: "5-7 pages", varies: "High-trust buyers get a reference page.",
  guessed: ["length"], sources: proposals.map((p) => p.name),
};

test("3 agency proposals in: a formula with source links, at least one play, and a draft at the end", async () => {
  const call = await fresh();
  // Step 1: inventory only. Level and kit come back, and nothing is missing (3 of one type).
  const s1 = await call("save_onboarding", { inventory: proposals });
  assert.equal(s1.error, false, s1.text);
  assert.match(s1.text, /Level 1: scattered work/);
  assert.match(s1.text, /Starter kit: Growth agency/);
  assert.match(s1.text, /accounts are called "Client"/);
  assert.match(s1.text, /Step 1 done/);
  // Steps 2-6.
  const r = await call("save_onboarding", {
    inventory: proposals, share: "team",
    standards: [{ area: "voice", text: "Open with what they said, quoted.", reason: "It proves we listened.", bends: "Cold outreach.", sources: [proposals[0].name, proposals[1].name] }],
    formulas: [proposalFormula],
    past_clients: [
      { name: "Fernway Dental", signals: [{ axis: "trust", value: "high-stakes" }, { axis: "demand", value: "not searching", guess: true }], what_worked: "A reference call first.", deliverable: "Proposal", angle: "reference first", sources: [proposals[0].name] },
      { name: "Brightloop Labs", signals: [{ axis: "trust", value: "considered" }], what_worked: "Ran their data.", deliverable: "Proposal", angle: "work done up front", sources: [proposals[1].name] },
      { name: "Copperfield Legal", signals: [{ axis: "trust", value: "high-stakes" }], what_worked: "A peer intro.", deliverable: "Proposal", angle: "reference first", sources: [proposals[2].name] },
    ],
    segments: { axes: [{ name: "Trust needed" }], groups: [{ label: "high-trust buyers", when: { trust: "high-stakes" } }] },
    plays: [{ group: "high-trust buyers", formula: "Proposal", angle: "reference first", reason: "They need proof from a peer.", examples: ["Fernway Dental"], sources: [proposals[0].name] }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /1 formula \(as skills\)/);
  assert.match(r.text, /3 accounts: fewer than 5, so Persona uses the starter kit's axes and plays/);
  assert.match(r.text, /show_learned_profile/);
  assert.match(r.text, /Who are you working on this week\?/);
  const ws = await loadWorkspace();
  const f = ws.items.find((i) => i.type === "skill" && i.title === "Proposal")!;
  assert.deepEqual(f.sources, proposals.map((p) => p.name), "the formula keeps its source links");
  assert.match(f.body, /## Sections, in order\n1\. Their words/);
  assert.match(f.body, /## Length \(guess\)/);
  assert.ok(ws.items.filter((i) => i.type === "play" && i.status === "active").length >= 1, "at least one play");
  const fernway = ws.accounts.find((a) => a.name === "Fernway Dental")!;
  assert.deepEqual(fernway.sources, [proposals[0].name]);
  assert.deepEqual(fernway.guessed, ["demand"], "signals are marked known or guessed");
  assert.equal(fernway.group, "high-trust buyers", "setup fills in the group from the starter segments");
  assert.equal(ws.config.segments?.from, "kit");
  assert.equal(ws.config.kit, "growth-agency");

  // Step 8: this week's account, researched, drafted with the play.
  await call("add_place", { name: "Northgate Clinics", kind: "account" });
  await call("save_client_brief", { client: "Northgate Clinics", content: "A fictional clinic group.", signals: { trust: "high-stakes", demand: "searching" }, guessed: ["demand"], sources: ["northgate.example/about"] });
  const ctx = await call("get_context", { task: "Draft a proposal for Northgate Clinics", client: "Northgate Clinics" });
  assert.match(ctx.text, /## Play for this group: high-trust buyers → borrowed-trust intro/);
  const runId = ctx.text.match(/Run ID: (\S+)/)![1];
  const draft = await call("review_output", { run_id: runId, draft: "[[YOU: opener]] A peer clinic suggested we talk.", rationale: { account_type: "high-trust buyers", rules_applied: ["Open with what they said, quoted."] } });
  assert.equal(draft.error, false, draft.text);
  assert.match(draft.text, /- Play: high-trust buyers → borrowed-trust intro/);
  const run = (await loadWorkspace()).runs.find((x) => x.id === runId)!;
  assert.match(run.output!, /A peer clinic suggested/, "a draft at the end");
  assert.equal((await loadWorkspace()).accounts.find((a) => a.name === "Northgate Clinics")!.guessed?.join(), "demand");
});

test("a rule with no source link is rejected, and the rest still saves", async () => {
  const call = await fresh();
  const r = await call("save_onboarding", {
    share: "team",
    standards: [
      { area: "voice", text: "Short sentences.", reason: "Owners skim." },
      { area: "hard_rules", text: "Never promise a result.", sources: ["playbook.pdf"] },
    ],
    starter_lessons: [{ text: "Price before timeline", scope: "team" }],
    formulas: [{ ...proposalFormula, sources: [] }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /Rejected 3/);
  assert.match(r.text, /voice rule "Short sentences\.": has no source link/);
  assert.match(r.text, /starter lesson "Price before timeline": has no source link/);
  assert.match(r.text, /formula "Proposal": has no source link/);
  const ws = await loadWorkspace();
  assert.ok(!ws.items.some((i) => i.body.includes("Short sentences")));
  assert.ok(!ws.items.some((i) => i.type === "skill" && i.title === "Proposal"));
  assert.match(ws.items.find((i) => i.area === "hard_rules" && !i.starter)!.body, /Never promise a result/);
});

test("a formula or play containing a client name is rejected; so are client numbers and results", async () => {
  const call = await fresh();
  const six = ["Alder Bank", "Birch Credit", "Cedar Trust", "Dune Studio", "Elm Goods", "Fir Market"];
  const r = await call("save_onboarding", {
    share: "team",
    standards: [{ area: "voice", text: "Cite the 42% reply rate.", sources: ["emails.mbox"] }],
    formulas: [
      { ...proposalFormula, deliverable: "Proposal", steps: ["Open with the Alder Bank story"] },
      { deliverable: "Cold email", steps: ["One fact", "One ask"], sections: ["Fact", "Ask"], sources: ["emails.mbox"] },
    ],
    past_clients: six.map((name, i) => ({ name, signals: [{ axis: "trust", value: i < 3 ? "high-stakes" : "considered" }], what_worked: "x", deliverable: "Cold email", angle: i < 3 ? "peer reference" : "roi", sources: [`${name}.eml`] })),
    segments: { axes: [{ name: "Trust needed" }], groups: [{ label: "high-trust buyers", when: { trust: "high-stakes" } }, { label: "considered buyers", when: { trust: "considered" } }] },
    plays: [
      { group: "high-trust buyers", formula: "Cold email", angle: "peer reference", reason: "Cedar Trust replied to a peer intro.", sources: ["Cedar Trust.eml"] },
      { group: "considered buyers", formula: "Cold email", angle: "ROI first", reason: "They compare costs.", examples: ["Elm Goods"], sources: ["Elm Goods.eml"] },
    ],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /formula "Proposal": names a client \("Alder Bank"\)/);
  assert.match(r.text, /play "high-trust buyers → peer reference": names a client \("Cedar Trust"\)/);
  assert.match(r.text, /voice rule "Cite the 42% reply rate\.": has a client number/);
  const ws = await loadWorkspace();
  assert.ok(ws.items.some((i) => i.type === "skill" && i.title === "Cold email"));
  assert.ok(!ws.items.some((i) => i.type === "skill" && i.title === "Proposal"));
  const plays = ws.items.filter((i) => i.type === "play" && i.status === "active");
  assert.deepEqual(plays.map((p) => p.title), ["considered buyers → ROI first"]);
  assert.deepEqual(plays[0].play!.examples, ["onb-elm-goods"], "linked to the example that proves it");
  assert.equal(dirty("Grew pipeline by 3 deals", []), "states a client result");
  assert.equal(dirty("Keep it under 120 words", []), undefined, "a plain length is fine");
});

test("with 4 accounts, the starter kit's axes are used, and the reply says why", async () => {
  const call = await fresh();
  const r = await call("save_onboarding", {
    past_clients: ["Gale Co", "Haze Co", "Iris Co", "Jade Co"].map((name, i) => ({ name, signals: [{ axis: "deal_size", value: i % 2 ? "$50K+" : "$5–50K" }], what_worked: "x", deliverable: "Proposal", angle: i % 2 ? "a" : "b", sources: [`${name}.pdf`] })),
    segments: { axes: [{ name: "Deal size" }], groups: [{ label: "big deals", when: { deal_size: "$50K+" } }] },
    plays: [{ group: "big deals", formula: "Proposal", angle: "a", reason: "r", sources: ["Haze Co.pdf"] }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /4 accounts: fewer than 5, so Persona uses the starter kit's axes and plays until there are 5\./);
  assert.match(r.text, /1 play \(fewer than 5 accounts: the starter plays apply\)/);
  const ws = await loadWorkspace();
  assert.deepEqual(ws.config.segments?.axes, ["demand", "trust"]);
  assert.equal(ws.config.segments?.from, "kit");
  assert.ok(!ws.items.some((i) => i.type === "play" && i.title.startsWith("big deals")));
});

test("an axis where every account got the same work is dropped; at most 3 axes stay", async () => {
  const ax = (id: string) => ({ id, name: id });
  const acct = (slug: string, signals: Record<string, string>, work: string) => ({ slug, signals, work });
  const accounts = [
    acct("a", { trust: "high", region: "east", a1: "x", a2: "x", a3: "x" }, "email|peer"),
    acct("b", { trust: "high", region: "west", a1: "x", a2: "x", a3: "x" }, "email|peer"),
    acct("c", { trust: "high", region: "east", a1: "x", a2: "x", a3: "x" }, "email|peer"),
    acct("d", { trust: "low", a1: "y", a2: "y", a3: "y" }, "email|roi"),
    acct("e", { trust: "low", a1: "y", a2: "y", a3: "y" }, "proposal|roi"),
    acct("f", { trust: "low", a1: "y", a2: "y", a3: "y" }, "email|roi"),
  ];
  const { kept, dropped } = divergentAxes([ax("trust"), ax("region"), ax("a1"), ax("a2"), ax("a3")], accounts);
  assert.equal(kept.length, 3, "capped at 3");
  assert.ok(kept.some((k) => k.id === "trust"));
  assert.deepEqual(dropped.find((d) => d.axis === "region"), { axis: "region", why: "every account got the same work" });
  assert.ok(dropped.some((d) => /over the cap of 3/.test(d.why)));

  // Through save_onboarding, with 6 accounts.
  const call = await fresh();
  const names = ["Kite Co", "Lark Co", "Moss Co", "Nook Co", "Oak Co", "Pine Co"];
  const r = await call("save_onboarding", {
    axes: [{ name: "Region" }],
    past_clients: names.map((name, i) => ({ name, what_worked: "x", deliverable: "Cold email", angle: i < 3 ? "peer reference" : "roi first", sources: [`${name}.eml`],
      signals: [{ axis: "trust", value: i < 3 ? "high-stakes" : "considered" }, ...(i < 3 ? [{ axis: "Region", value: i % 2 ? "east" : "west" }] : [])] })),
    segments: { axes: [{ name: "Trust needed" }, { name: "Region" }], groups: [{ label: "high-trust buyers", when: { trust: "high-stakes" } }, { label: "west", when: { region: "west" } }] },
    plays: [{ group: "high-trust buyers", formula: "Cold email", angle: "peer reference", reason: "Peers open doors.", examples: ["Kite Co"], sources: ["Kite Co.eml"] }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /- Dropped Region: every account got the same work\./);
  const ws = await loadWorkspace();
  assert.deepEqual(ws.config.segments?.axes, ["trust"]);
  assert.deepEqual(ws.config.segments?.groups.map((g) => g.label), ["high-trust buyers"], "a group on a dropped axis goes too");
  assert.equal(ws.config.segments?.from, "learned");
  assert.ok(ws.items.some((i) => i.type === "play" && i.status === "active" && i.title === "high-trust buyers → peer reference"));
  assert.ok(ws.items.filter((i) => i.type === "play" && i.starter).every((p) => p.status === "retired"), "learned plays replace the starter plays");
  assert.equal(ws.accounts.find((a) => a.name === "Kite Co")!.group, "high-trust buyers");
});

test('a playbook saying "lead with ROI" while 3 of 3 sent emails lead with a peer reference: one conflict, two choices, and the choice becomes a lesson', async () => {
  const call = await fresh();
  const sent = ["Re: intro - Quill Co.eml", "Re: intro - Reed Co.eml", "Re: intro - Sage Co.eml"];
  const r = await call("save_onboarding", {
    conflicts: [{ topic: "Cold email opener", playbook: { text: "Lead with ROI", sources: ["Sales playbook.pdf"] }, sent: { text: "Lead with a peer reference", sources: sent } }],
  });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /1 conflict/);
  let ws = await loadWorkspace();
  assert.equal(ws.config.conflicts?.length, 1);
  const c = ws.config.conflicts![0];
  assert.deepEqual([c.a.text, c.b.text], ["Lead with ROI", "Lead with a peer reference"]);
  assert.equal(c.chosen, undefined, "Persona doesn't pick");
  assert.ok(!ws.items.some((i) => i.type === "lesson"), "no lesson until the user chooses");

  const pick = await call("correct_profile", { part: `conflict:${c.id}`, text: "Lead with a peer reference" });
  assert.equal(pick.error, false, pick.text);
  assert.match(pick.text, /wins over "Lead with ROI"/);
  ws = await loadWorkspace();
  const lesson = ws.items.find((i) => i.type === "lesson" && i.title === "Lead with a peer reference")!;
  assert.equal(lesson.scope, "team");
  assert.deepEqual(lesson.sources, [...sent, "Sales playbook.pdf"]);
  assert.equal(ws.config.conflicts![0].chosen, "b");
  assert.match((await call("get_context", { task: "Write a cold email" })).text, /Lead with a peer reference/);
  // Saving again doesn't bring the settled conflict back.
  await call("save_onboarding", { conflicts: [{ topic: "Cold email opener", playbook: { text: "Lead with ROI", sources: ["Sales playbook.pdf"] }, sent: { text: "Lead with a peer reference", sources: sent } }] });
  assert.equal((await loadWorkspace()).config.conflicts?.length, 1);
});

test("level 0 (one email) goes straight to draft-and-correct; its first 3 corrections become the formula and standards", async () => {
  assert.equal(detectLevel([{ name: "hello.eml", type: "email" }]), 0);
  assert.equal(detectLevel([{ name: "a.eml", type: "email" }, { name: "Playbook.pdf", type: "playbook" }]), 2);
  assert.equal(detectLevel([], ["HubSpot"]), 3);
  assert.equal(missingAsk([{ name: "a.eml", type: "cold email" }]), "2 more cold emails (to reach 3 of one type)");

  const call = await fresh();
  const r = await call("save_onboarding", { inventory: [{ name: "Intro to a prospect.eml", type: "email" }], formulas: [proposalFormula] });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /Level 0: almost nothing/);
  assert.match(r.text, /Level 0: draft and correct\. Skip steps 3-6\. Ask "Who are you working on this week\?"/);
  assert.match(r.text, /formulas \(level 0 skips steps 3-6\)/);
  let ws = await loadWorkspace();
  assert.ok(!ws.items.some((i) => i.type === "skill" && i.title === "Proposal"), "no formula extracted at level 0");
  assert.equal(ws.config.kit, "growth-agency", "drafts from a starter kit");
  assert.ok(ws.items.some((i) => i.id === "kit-growth-agency-proposal"));
  assert.equal(ws.config.level, 0);

  const fix = await call("save_onboarding", { share: "team", corrections: [
    { part: "formulas", text: "Lead with the outcome in the subject line" },
    { part: "voice", text: "No exclamation marks" },
    { part: "voice", text: "Sign off with first name only" },
    { part: "voice", text: "A fourth one" },
  ] });
  assert.match(fix.text, /Saved 3 corrections as the formula and standards/);
  assert.match(fix.text, /correction "A fourth one": over the cap of 3 corrections/);
  ws = await loadWorkspace();
  assert.equal(ws.items.filter((i) => i.type === "lesson" && i.scope === "team").length, 3);
});

test("corrections from teach-back override what was extracted, even after setup runs again", async () => {
  const call = await fresh();
  await call("save_onboarding", { share: "team", formulas: [proposalFormula] });
  const id = (await loadWorkspace()).items.find((i) => i.type === "skill" && i.title === "Proposal")!.id;
  await call("correct_profile", { part: `formula:${id}`, label: "Proposal", text: "Put the price on page 2" });
  const corrected = (await loadWorkspace()).items.find((i) => i.id === id)!;
  assert.match(corrected.body, /Corrections \(these win over the above\):\n- Put the price on page 2/);
  await call("save_onboarding", { share: "team", formulas: [proposalFormula] });
  const again = (await loadWorkspace()).items.find((i) => i.id === id)!;
  assert.equal(again.body.match(/Put the price on page 2/g)?.length, 1, "kept once after re-extraction");
});

test("caps: at most 5 formulas and 10 starter lessons", async () => {
  const call = await fresh();
  const r = await call("save_onboarding", {
    formulas: ["One", "Two", "Three", "Four", "Five", "Six"].map((d) => ({ deliverable: `${d} pager`, steps: ["a"], sources: ["f.pdf"] })),
    starter_lessons: Array.from({ length: 11 }, (_, i) => ({ text: `Lesson number ${i + 1}`, sources: ["f.pdf"] })),
  });
  assert.match(r.text, /formula "Six pager": over the cap of 5 formulas/);
  assert.match(r.text, /starter lesson "Lesson number 11": over the cap of 10 starter lessons/);
  const ws = await loadWorkspace();
  assert.equal(ws.items.filter((i) => i.type === "skill" && i.formula).length, 5);
});
