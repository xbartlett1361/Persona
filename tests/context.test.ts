// Run with: npm test
// get_context finds accounts by name and never leaks between clients/users.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../lib/context";
import { clientSlug } from "../lib/util";
import { demoWs, item, account } from "./helpers";

const ctx = (ws: ReturnType<typeof demoWs>, user: string, task: string, client?: string) =>
  buildContext(ws, { user, task, account: client }).markdown;

// The exact call from the live bug report.
test("finds the seeded Brightwater Outdoors brief by its display name", () => {
  const out = ctx(demoWs(), "xander", "Draft a short intro email to Brightwater Outdoors", "Brightwater Outdoors");
  assert.match(out, /## Client: Brightwater Outdoors\nDTC outdoor gear brand/);
  assert.doesNotMatch(out, /No brief saved/);
  assert.match(out.split("\n")[0], /Brightwater Outdoors brief/);
});

test("finds an account stored under an older/different key", () => {
  const ws = demoWs();
  ws.accounts = ws.accounts.map((a) => ({ ...a, slug: "brightwater" }));
  const out = ctx(ws, "xander", "Draft a short intro email", "Brightwater Outdoors");
  assert.doesNotMatch(out, /No brief saved/);
  assert.match(out, /DTC outdoor gear brand/);
});

test("name variants match the same account", () => {
  for (const name of ["brightwater outdoors", "  BRIGHTWATER OUTDOORS ", "Brightwater Outdoors, Inc."]) {
    assert.doesNotMatch(ctx(demoWs(), "xander", "email", name), /No brief saved/, name);
  }
});

test("every seeded account is stored under clientSlug(name)", () => {
  for (const a of demoWs().accounts) assert.equal(a.slug, clientSlug(a.name));
});

// (Replaces the earlier "always send every skill" rule: skills are now routed by task type.)
test("personal sections and always-sections load for every task; skills are routed", () => {
  const ws = demoWs();
  ws.items.push(
    item({ id: "p1", type: "profile_section", scope: "me", title: "voice", body: "punchy", always: true }),
    item({ id: "p2", type: "profile_section", scope: "me", title: "pdf format", body: "A4, serif", always: true }),
  );
  const out = ctx(ws, "xander", "Draft a short intro email", "Brightwater Outdoors");
  for (const t of ["voice", "pdf format", "email"]) assert.match(out, new RegExp(`### ${t}\\n`), t);
  assert.doesNotMatch(out, /### proposal\n/, "proposal skill isn't needed for an email");
});

test("unknown client: tells the AI to research it", () => {
  assert.match(ctx(demoWs(), "xander", "proposal", "Globex"), /No brief saved for "Globex"/);
});

test("Client B never sees Client A, and teammate never sees xander's personal lessons", () => {
  const ws = demoWs();
  ws.accounts.push(account("acme", "Acme", "SECRET-A-BRIEF"), account("globex", "Globex", "Globex brief"));
  ws.items.push(
    item({ id: "1", type: "lesson", title: "SECRET-A-LESSON", scope: "account:acme" }),
    item({ id: "2", type: "lesson", title: "XANDER-ONLY", scope: "me" }),
    item({ id: "3", type: "lesson", title: "TEAM-RULE", scope: "team" }),
    item({ id: "e", type: "example", title: "Acme proposal", body: "SECRET-A-EXAMPLE", scope: "account:acme", account: "acme" }),
  );
  const out = ctx(ws, "teammate", "Draft a proposal for Globex", "Globex");
  for (const leak of ["SECRET-A", "Acme", "XANDER-ONLY"]) assert.ok(!out.includes(leak), `leaked ${leak}`);
  assert.ok(out.includes("TEAM-RULE"));
});
