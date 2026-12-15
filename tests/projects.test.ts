// v6 Phase 5: Projects. A project (a class, a side project, personal work) has a
// brief, files, lessons and examples, never signals or plays. Persona never
// creates an account or project silently. All companies are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8 } from "fflate";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace, putItem } from "../lib/repo";
import { pinned } from "../lib/scope";
import { saveFile } from "../lib/files";
import { looksLikeProject, projectCandidates, moveKind, keepAsAccount, dropsOnMove } from "../lib/projects";
import { POST as vaultPOST } from "../app/api/[secret]/vault/route";
import { realWs, account, item, tools, spec } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";
const ctx = { params: Promise.resolve({ secret: "master-secret-for-tests" }) };
const vault = async (body: object) => vaultPOST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), ctx);
const ws = () => pinned(loadWorkspace);

async function setup(extra: Parameters<typeof account>[] = []) {
  useKV(new MemoryKV());
  const w = realWs();
  w.accounts.push(account("sparcle", "Sparcle", "Lighting retailer"), ...extra.map((a) => account(...a)));
  await writeWorkspace(w);
}

test("HIS 319: get_context asks (needs_confirmation, suggested Project) and creates nothing; Project creates a project that loads its brief, files and lessons, never signals or plays", async () => {
  await setup();
  const call = tools();
  const r = await call("get_context", { task: "Outline my essay on the Marshall Plan", client: "HIS 319" });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /needs_confirmation: "HIS 319" isn't in Persona yet/);
  assert.match(r.text, /New account: HIS 319\? Account \/ Project \/ Neither\. \(Suggested: Project, it looks like a class\.\)/);
  assert.match(r.text, /add_place/);
  let w = await ws();
  assert.equal(w.accounts.some((a) => a.name === "HIS 319"), false, "nothing created");
  assert.equal(w.runs.at(-1)?.account, undefined);
  assert.deepEqual(w.config.placeQuestions?.map((q) => [q.name, q.suggested, q.status]), [["HIS 319", "project", "pending"]], "waits in the vault Inbox");
  // Asking again doesn't add a second question.
  await call("get_context", { task: "Outline my essay", client: "HIS 319" });
  assert.equal((await ws()).config.placeQuestions?.length, 1);
  // save_client_brief can't create it either.
  assert.match((await call("save_client_brief", { client: "HIS 319", content: "Cold War history seminar." })).text, /needs_confirmation/);
  assert.equal((await ws()).accounts.some((a) => a.name === "HIS 319"), false);

  // The user picks Project.
  assert.match((await call("add_place", { name: "HIS 319", kind: "project" })).text, /Project HIS 319 added/);
  w = await ws();
  const p = w.accounts.find((a) => a.name === "HIS 319")!;
  assert.equal(p.kind, "project");
  assert.equal(w.config.placeQuestions?.length, 0, "the question is answered");
  // Signals sent for a project are ignored.
  await call("save_client_brief", { client: "HIS 319", content: "Cold War history seminar. Essays are 2,000 words, Chicago style.", signals: { who_pays: "SMB" } });
  w = await ws();
  assert.deepEqual(w.accounts.find((a) => a.slug === p.slug)!.signals, {});
  // A project lesson, a project file.
  await call("save_lesson", { spec: spec(), rule: "Cite primary sources in Chicago style.", scope: "team", client: "HIS 319" });
  await pinned(() => saveFile({ filename: "HIS 319 syllabus.md", bytes: strToU8("# Syllabus\nWeek 3: the Marshall Plan."), owner: "xander", source: "vault-upload", destination: `account:${p.slug}` }));

  const c = await call("get_context", { task: "Outline my essay on the Marshall Plan", project: "HIS 319" });
  assert.doesNotMatch(c.text, /needs_confirmation/);
  assert.match(c.text, /## Project: HIS 319/);
  assert.match(c.text, /Chicago style/);
  assert.match(c.text, /Cite primary sources/);
  assert.match(c.text, /Week 3: the Marshall Plan/);
  assert.match(c.text, /This is a project, not a client: no signals, segments or plays apply/);
  assert.doesNotMatch(c.text, /Diagnosis:|## Play|signal match|Some signals are missing/);
  w = await ws();
  assert.equal(w.runs.at(-1)?.account, p.slug, "the run is linked to the project");
  assert.equal(w.runs.at(-1)?.diagnosis, "project");
  assert.match((await call("diagnose_account", { client: "HIS 319" })).text, /is a project/);
});

test("Neither is remembered, and the vault Inbox answers the same question", async () => {
  await setup();
  const call = tools();
  await call("get_context", { task: "Plan the move", client: "Moving Day" });
  await call("add_place", { name: "Moving Day", kind: "neither" });
  const again = await call("get_context", { task: "Plan the move", client: "Moving Day" });
  assert.doesNotMatch(again.text, /needs_confirmation/, "never asked again");
  assert.equal((await ws()).accounts.some((a) => a.name === "Moving Day"), false);

  // The vault Inbox row: Account / Project / Neither.
  await call("get_context", { task: "Draft a proposal", client: "Glenwood Bakery" });
  assert.equal((await ws()).config.placeQuestions?.find((q) => q.name === "Glenwood Bakery")?.suggested, "account");
  assert.equal((await vault({ action: "place.add", name: "Glenwood Bakery", kind: "account", by: "xander" })).status, 200);
  const w = await ws();
  assert.equal(w.accounts.find((a) => a.name === "Glenwood Bakery")?.kind, undefined, "an account");
  assert.ok(!w.config.placeQuestions?.some((q) => q.name === "Glenwood Bakery" && q.status === "pending"));
});

test("Move to Projects keeps files, lessons and examples, drops signals and the play (the vault asks first); Move to Accounts brings it back", async () => {
  await setup([["ridgeline", "Ridgeline Climbing Gyms", "Three climbing gyms.", { signals: { who_pays: "SMB", deal_size: "$5–50K" }, group: "Owner-led SMB" }]]);
  await putItem(item({ id: "l-rg", type: "lesson", title: "Mention the bouldering league.", scope: "account:ridgeline" }));
  await putItem(item({ id: "e-rg", type: "example", title: "Ridgeline pilot email", scope: "account:ridgeline", account: "ridgeline" }));
  await pinned(() => saveFile({ filename: "Ridgeline pricing.md", bytes: strToU8("# Pricing"), owner: "xander", source: "vault-upload", destination: "account:ridgeline" }));
  let w = await ws();
  const a = w.accounts.find((x) => x.slug === "ridgeline")!;
  assert.deepEqual(dropsOnMove(a), { signals: 2, group: "Owner-led SMB" }, "what the confirm says it drops");

  assert.equal((await vault({ action: "account.kind", slug: "ridgeline", kind: "project" })).status, 200);
  w = await ws();
  const p = w.accounts.find((x) => x.slug === "ridgeline")!;
  assert.deepEqual([p.kind, p.signals, p.group], ["project", {}, undefined]);
  assert.equal(p.brief, "Three climbing gyms.");
  assert.ok(w.items.some((i) => i.id === "l-rg" && i.scope === "account:ridgeline"), "lesson kept");
  assert.ok(w.items.some((i) => i.id === "e-rg"), "example kept");
  assert.equal(w.files?.find((f) => f.filename === "Ridgeline pricing.md")?.destination, "account:ridgeline", "file kept");

  const back = await moveKind("ridgeline", "account");
  assert.match(back.text, /moved to Accounts\. Files, lessons and examples stay\./);
  assert.equal((await ws()).accounts.find((x) => x.slug === "ridgeline")!.kind, undefined);
});

test("one-time check: school and personal names are flagged in the Inbox until moved or kept", async () => {
  await setup([["his-319", "HIS 319"], ["ridgeline", "Ridgeline Climbing Gyms"], ["northwind", "Northwind Dental"]]);
  assert.ok(looksLikeProject("HIS 319").yes);
  assert.ok(looksLikeProject("EECS 280").yes);
  assert.ok(looksLikeProject("Ridgeline Climbing Gyms").yes);
  assert.ok(!looksLikeProject("Northwind Dental").yes);
  assert.ok(!looksLikeProject("Sparcle").yes);
  let w = await ws();
  assert.deepEqual(projectCandidates(w).map((c) => c.a.name).sort(), ["HIS 319", "Ridgeline Climbing Gyms"]);
  await keepAsAccount("ridgeline");
  await moveKind("his-319", "project");
  w = await ws();
  assert.deepEqual(projectCandidates(w), [], "asked once");
});
