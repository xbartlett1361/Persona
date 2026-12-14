// Onboarding Phase 4: the teach-back card (formulas, voice, segments, plays, conflicts). Fictional data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { realWs, tools } from "./helpers";
import type { ProfileData } from "../lib/cards";

async function setupFour() {
  useKV(new MemoryKV());
  const ws = realWs();
  ws.items = ws.items.filter((i) => !i.sample);
  ws.accounts = [];
  await writeWorkspace(ws);
  const call = tools("xander");
  const files = ["a.pdf", "b.pdf", "c.pdf", "d.pdf"];
  const r = await call("save_onboarding", {
    inventory: files.map((name) => ({ name, type: "proposal" })), share: "team",
    standards: [{ area: "voice", text: "Short and warm.", reason: "Owners skim.", sources: ["a.pdf"] }],
    formulas: [{ deliverable: "Pilot proposal", sections: ["Their words", "Pilot", "Price"], sources: files }],
    past_clients: ["Tern Co", "Umber Co", "Vale Co", "Wren Co"].map((name, i) => ({ name, what_worked: "x", deliverable: "Pilot proposal", angle: "pilot", sources: [files[i]],
      signals: [{ axis: "trust", value: i < 2 ? "high-stakes" : "considered" }] })),
    segments: { axes: [{ name: "Trust needed" }], groups: [] },
    conflicts: [{ topic: "Cold email opener", playbook: { text: "Lead with ROI", sources: ["Playbook.pdf"] }, sent: { text: "Lead with a peer reference", sources: ["x.eml", "y.eml", "z.eml"] } }],
  });
  assert.equal(r.error, false, r.text);
  return call;
}

test("the card shows formulas, voice, segments, plays and conflicts, each one line; with 4 accounts it says why the kit's axes are used", async () => {
  const call = await setupFour();
  const r = await call("show_learned_profile", {});
  assert.equal(r.error, false, r.text);
  const d = r.data as unknown as ProfileData;
  assert.deepEqual(d.parts.map((p) => p.key), ["formulas", "voice", "segments", "plays"]);
  assert.ok(d.parts.every((p) => p.summary && !p.summary.includes("\n")), "each section is one line until opened");
  const seg = d.parts.find((p) => p.key === "segments")!;
  assert.match(seg.summary!, /Demand · Trust needed · starter/);
  assert.ok(seg.lines.includes("4 accounts: fewer than 5, so Persona uses the starter kit's axes and plays until there are 5."), "the card says why");
  assert.ok(seg.lines.some((l) => /^high-trust buyers \(2\)/.test(l)));
  assert.ok(d.parts.find((p) => p.key === "plays")!.lines.some((l) => l.startsWith("high-trust buyers → borrowed-trust intro")));
  assert.match(d.parts.find((p) => p.key === "formulas")!.lines[0], /^Pilot proposal: Their words → Pilot → Price$/);
  assert.equal(d.conflicts?.length, 1);
  assert.deepEqual([d.conflicts![0].a, d.conflicts![0].b], ["Lead with ROI", "Lead with a peer reference"]);
  assert.equal(d.label, "Client");
  assert.match(r.text, /CONFLICTS: which wins\?\n1\. Cold email opener: \(a\) "Lead with ROI" or \(b\) "Lead with a peer reference"/);
  assert.match(r.text, /conflict:c-cold-email-opener = Cold email opener/);

  // Choosing a side shows as chosen.
  await call("correct_profile", { part: "conflict:c-cold-email-opener", text: "b" });
  const after = (await call("show_learned_profile", {})).data as unknown as ProfileData;
  assert.equal(after.conflicts![0].chosen, "b");
});

test("a correction on the formulas section overrides the extracted formulas and shows under the section", async () => {
  const call = await setupFour();
  await call("correct_profile", { part: "formulas", label: "Formulas", text: "Price goes before the pilot" });
  const ws = await loadWorkspace();
  assert.match(ws.items.find((i) => i.type === "skill" && i.title === "Pilot proposal")!.body, /these win over the above\):\n- Price goes before the pilot/);
  const d = (await call("show_learned_profile", {})).data as unknown as ProfileData;
  assert.deepEqual(d.parts.find((p) => p.key === "formulas")!.corrections, ["Price goes before the pilot"]);
});
