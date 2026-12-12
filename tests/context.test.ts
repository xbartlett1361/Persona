// Run with: npm test
// Checks get_context finds clients by name and never leaks between clients/users.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../lib/context";
import { seedVault } from "../lib/seed";
import { clientSlug } from "../lib/store";
import type { Vault } from "../lib/types";

// The exact call from the live bug report.
test("finds the seeded Brightwater Outdoors brief by its display name", () => {
  const out = buildContext(seedVault(), "xander", "Draft a short intro email to Brightwater Outdoors", "Brightwater Outdoors");
  assert.match(out, /## Client: Brightwater Outdoors\nDTC outdoor gear brand/);
  assert.doesNotMatch(out, /No brief saved/);
  assert.match(out.split("\n")[0], /Brightwater Outdoors brief/);
});

test("finds a client stored under an older/different key (data already in Redis)", () => {
  const v = seedVault();
  v.clients = { brightwater: v.clients["brightwater-outdoors"] }; // the old seed key
  const out = buildContext(v, "xander", "Draft a short intro email", "Brightwater Outdoors");
  assert.doesNotMatch(out, /No brief saved/);
  assert.match(out, /DTC outdoor gear brand/);
});

test("name variants match the same client", () => {
  for (const name of ["brightwater outdoors", "  BRIGHTWATER OUTDOORS ", "Brightwater Outdoors, Inc."]) {
    assert.doesNotMatch(buildContext(seedVault(), "xander", "email", name), /No brief saved/, name);
  }
});

test("every seeded client is stored under clientSlug(name)", () => {
  for (const [key, c] of Object.entries(seedVault().clients)) assert.equal(key, clientSlug(c.name));
});

test("always includes ALL team and personal sections, whatever the task", () => {
  const v = seedVault();
  v.profiles.xander = { voice: "punchy", "pdf format": "A4, serif" };
  const out = buildContext(v, "xander", "Draft a short intro email", "Brightwater Outdoors");
  for (const s of [...Object.keys(v.team), ...Object.keys(v.profiles.xander)]) assert.match(out, new RegExp(`### ${s}\\n`), s);
  assert.doesNotMatch(out, /Left out/);
});

test("unknown client: tells the AI to research it", () => {
  assert.match(buildContext(seedVault(), "xander", "proposal", "Globex"), /No brief saved for "Globex"/);
});

test("Client B never sees Client A, and teammate never sees xander's personal lessons", () => {
  const v: Vault = seedVault();
  v.clients.acme = { name: "Acme", brief: "SECRET-A-BRIEF" };
  v.clients.globex = { name: "Globex", brief: "Globex brief" };
  const at = new Date().toISOString();
  v.lessons.push(
    { id: "1", rule: "SECRET-A-LESSON", scope: "team", user: "xander", client: "acme", createdAt: at },
    { id: "2", rule: "XANDER-ONLY", scope: "me", user: "xander", createdAt: at },
    { id: "3", rule: "TEAM-RULE", scope: "team", user: "xander", createdAt: at },
  );
  v.examples.push({ id: "e", title: "Acme proposal", content: "SECRET-A-EXAMPLE", client: "acme", user: "xander", createdAt: at });
  const out = buildContext(v, "teammate", "Draft a proposal for Globex", "Globex");
  for (const leak of ["SECRET-A", "Acme", "XANDER-ONLY"]) assert.ok(!out.includes(leak), `leaked ${leak}`);
  assert.ok(out.includes("TEAM-RULE"));
});
