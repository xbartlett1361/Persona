// v8 System packs: every System is valid, explained and estimated; install is one tap, for the team, and never
// replaces a System someone already has. All data here is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import { pinned } from "../lib/scope";
import { PACKS, packSystem, packView, installPack, packForKit } from "../lib/packs";
import { parseSystem, systemFor } from "../lib/systems";
import { TASK_TYPES } from "../lib/routing";
import { realWs, item, tools } from "./helpers";
import type { Workspace } from "../lib/types";

test("v8 packs: 5-10 Systems each, every one valid, explained, estimated, one per kind of job", () => {
  assert.deepEqual(PACKS.map((p) => p.id), ["gtm", "agency", "founder"]);
  for (const p of PACKS) {
    assert.ok(p.systems.length >= 5 && p.systems.length <= 10, `${p.id}: ${p.systems.length} Systems`);
    assert.equal(new Set(p.systems.map((s) => s.type)).size, p.systems.length, `${p.id}: one System per kind of job`);
    for (const s of p.systems) {
      assert.ok(TASK_TYPES[s.type], `${s.id}: a real task type`);
      const sys = packSystem(s, p.id);
      assert.ok(sys.outcome && /\.$/.test(sys.outcome), `${s.id}: an outcome`);
      assert.ok(sys.decisions.length >= 2 && sys.human_touch.length >= 1 && sys.structure.length >= 3, `${s.id}: moving parts`);
      // Valid against a workspace with real-looking (fictional) clients too: no client names or numbers.
      const ws = realWs();
      assert.ok(parseSystem({ ...sys } as unknown as Record<string, unknown>, ws).system, `${s.id} parses against a workspace`);
    }
  }
  const gtm = packView(realWs(), PACKS[0]);
  assert.equal(gtm.systems.length, 8);
  assert.ok(!("total" in gtm), "no invented time-saved total");
  const out = gtm.systems.find((s) => s.id === "outbound-sequence")!;
  assert.equal(out.preview.outcome, "A four-touch outbound sequence for one account, ready to send.");
  assert.equal(out.preview.when, 'When you ask for a cold email or "outbound sequence" or "cold sequence"');
  assert.deepEqual(out.preview.steps.map((x) => x.label), ["You give", "It researches", "It decides", "It writes", "You add", "It checks"]);
  assert.equal(out.preview.foot, undefined, "no time shown without measured runs");
  assert.doesNotMatch(JSON.stringify(gtm), /hrs?\b|a week|saves ~/i);
  assert.equal(packForKit("growth-agency"), "agency");
  assert.equal(packForKit(undefined), "gtm");
});

test("v8 install: the picked Systems, for the team, v1 with a changelog; a kind of job that has a System keeps it", () => {
  const ws: Workspace = realWs();
  const { items, skipped } = installPack(ws, "gtm", undefined, "dana");
  assert.equal(items.length, 8);
  assert.deepEqual(skipped, []);
  for (const i of items) {
    assert.equal(i.type, "built_system");
    assert.equal(i.scope, "team");
    assert.equal(i.source, "pack");
    assert.equal(i.system!.version, 1);
    assert.equal(i.system!.pack, "gtm");
    assert.match(i.system!.changelog[0].diff, /^Installed from the GTM pack$/);
  }
  // Again: nothing doubles.
  const again = installPack({ ...ws, items: [...ws.items, ...items] }, "gtm", undefined, "dana");
  assert.equal(again.items.length, 0);
  assert.ok(again.skipped.every((s) => s.why === "already installed"));
  // A team that already built a cold email System keeps it: the pack's outbound sequence is skipped, with why.
  const built = realWs();
  built.items.push(item({ id: "sys-own", type: "built_system", title: "Cold build", system: { ...packSystem(PACKS[1].systems[3], "agency"), name: "Cold build" } }));
  const r = installPack(built, "gtm", ["outbound-sequence", "proposal"], "dana");
  assert.deepEqual(r.items.map((i) => i.title), ["Proposal"]);
  assert.deepEqual(r.skipped, [{ name: "Outbound sequence", why: "you already have Cold build for this kind of job" }]);
  assert.throws(() => installPack(ws, "nope", undefined, "dana"), /no pack/);
});

test("v8 installed Systems load for their job, and get_context names them so the setup prompt can tune them", async () => {
  useKV(new MemoryKV());
  await pinned(async () => {
    const w = await loadWorkspace();
    const { items } = installPack({ ...w, config: { ...w.config, demoMode: false } }, "gtm", undefined, "xander");
    await writeWorkspace({ ...w, items: [...w.items, ...items], config: { ...w.config, demoMode: false } });
  });
  const ws = await pinned(loadWorkspace);
  assert.equal(systemFor(ws, "xander", ["cold_email"], "Write an outbound sequence")?.system?.name, "Outbound sequence");
  const call = tools("xander");
  const ctx = await call("get_context", { task: "Write an outbound sequence for a fictional bakery", task_type: "cold_email" });
  assert.match(ctx.text, /Outbound sequence/);
  const setup = await call("get_context", { task: "Set up Persona from my work" });
  assert.match(setup.text, /Your Systems \(each loads by itself for its job; tune one with system \(what "update"\)\): [^\n]*Outbound sequence \(cold email\)[^\n]*Proposal \(proposal\)/);
});
