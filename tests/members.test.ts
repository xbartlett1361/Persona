// Phase 5: members and assignment, personal vs team lessons, exports and import, the lesson inbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { buildContext, canSeeAccount } from "../lib/context";
import { accountsCsv, markdownZip, memberExport, parseImport } from "../lib/exchange";
import { lessonsFromEmail, normalizeInbound, inboxItems } from "../lib/inbox";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace, putItem } from "../lib/repo";
import { registerTools } from "../lib/tools";
import type { Workspace, Member } from "../lib/types";
import { realWs, item, account, at } from "./helpers";

const member = (id: string, p: Partial<Member> = {}): Member => ({ id, name: id, role: "member", accounts: [], allAccounts: false, status: "active", createdAt: at, ...p });

function team(): Workspace {
  const ws = realWs();
  ws.accounts.push(
    account("acme", "Acme Robotics", "ACME-BRIEF", { signals: { who_pays: "SMB owner" }, group: "Owner-led", owner: "xander" }),
    account("bolt", "Bolt Bikes", "BOLT-BRIEF", { owner: "xander" }),
  );
  ws.members.push(member("jordan", { accounts: ["acme"], email: "jordan@agency.example" }));
  ws.items.push(
    item({ id: "pb", type: "skill", title: "proposal", body: "TEAM-PLAYBOOK", tasks: ["proposal"] }),
    item({ id: "lt", type: "lesson", title: "TEAM-RULE" }),
    item({ id: "lx", type: "lesson", scope: "me", owner: "xander", title: "XANDER-ONLY" }),
    item({ id: "lxa", type: "lesson", scope: "me", owner: "xander", account: "acme", title: "XANDER-ACME-ONLY" }),
    item({ id: "lb", type: "lesson", scope: "account:bolt", title: "BOLT-RULE" }),
  );
  return ws;
}

test("assignment: a new member gets team material plus only their assigned accounts", () => {
  const ws = team();
  const acme = buildContext(ws, { user: "jordan", task: "Draft a proposal", account: "Acme Robotics" }).markdown;
  assert.ok(acme.includes("ACME-BRIEF"));
  assert.ok(acme.includes("TEAM-PLAYBOOK") && acme.includes("TEAM-RULE"));
  const bolt = buildContext(ws, { user: "jordan", task: "Draft a proposal", account: "Bolt Bikes" }).markdown;
  assert.ok(!bolt.includes("BOLT-BRIEF") && !bolt.includes("BOLT-RULE"));
  assert.match(bolt, /jordan isn't assigned to this account/);
  // xander and teammate (all accounts) keep working as before
  assert.ok(buildContext(ws, { user: "xander", task: "x", account: "Bolt Bikes" }).markdown.includes("BOLT-BRIEF"));
  assert.ok(buildContext(ws, { user: "teammate", task: "x", account: "Bolt Bikes" }).markdown.includes("BOLT-BRIEF"));
  // you always see accounts you created; leaving the team cuts everything off
  ws.accounts.push(account("new", "Newco", "NEW-BRIEF", { owner: "jordan" }));
  assert.ok(canSeeAccount(ws, "jordan", "new"));
  ws.members = ws.members.map((m) => (m.id === "jordan" ? { ...m, status: "left" } : m));
  assert.equal(canSeeAccount(ws, "jordan", "acme"), false);
});

test("tools refuse to read or change an account the caller isn't assigned to", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(team());
  const cbs: Record<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>> = {};
  registerTools({ registerTool: (n: string, _c: unknown, cb: (typeof cbs)[string]) => { cbs[n] = cb; } } as never, "jordan");
  const brief = await cbs.save({ what: "brief",  client: "Bolt Bikes", content: "overwrite" });
  assert.ok(brief.isError);
  assert.match(brief.content[0].text, /isn't assigned to Bolt Bikes/);
  assert.equal((await loadWorkspace()).accounts.find((a) => a.slug === "bolt")!.brief, "BOLT-BRIEF");
  assert.match((await cbs.vault({ what: "diagnosis",  client: "Bolt Bikes" })).content[0].text, /isn't assigned/);
  assert.ok(!(await cbs.save({ what: "brief",  client: "Acme Robotics", content: "updated" })).isError);
});

test("personal lessons stay with their owner; team lessons reach everyone", () => {
  const ws = team();
  const x = buildContext(ws, { user: "xander", task: "Draft an email", account: "Acme Robotics" }).markdown;
  const t = buildContext(ws, { user: "teammate", task: "Draft an email", account: "Acme Robotics" }).markdown;
  assert.ok(x.includes("XANDER-ONLY") && x.includes("XANDER-ACME-ONLY") && x.includes("TEAM-RULE"));
  assert.ok(t.includes("TEAM-RULE"));
  assert.ok(!t.includes("XANDER-ONLY") && !t.includes("XANDER-ACME-ONLY"));
  // xander's Acme-only lesson stays out of his other accounts
  assert.ok(!buildContext(ws, { user: "xander", task: "x", account: "Bolt Bikes" }).markdown.includes("XANDER-ACME-ONLY"));
});

test("export then import gives an identical workspace", async () => {
  useKV(new MemoryKV());
  const ws = team();
  ws.runs.push({ id: "r-1", user: "xander", task: "t", taskType: "proposal", account: "acme", diagnosis: "d", used: [], createdAt: at, outcome: "won", outcomeAt: at });
  await writeWorkspace(ws);
  const exported = JSON.stringify(await loadWorkspace(), null, 2); // what "Everything (JSON)" downloads

  useKV(new MemoryKV()); // a brand-new, empty database
  await writeWorkspace(parseImport(JSON.parse(exported)));
  assert.deepEqual(await loadWorkspace(), JSON.parse(exported));

  assert.throws(() => parseImport({ hello: 1 }), /isn't a Persona export/);
  assert.throws(() => parseImport({ ...JSON.parse(exported), items: [{ title: "x" }] }), /missing id/);
});

test("markdown zip, Clay CSV and the offboarding export", () => {
  const ws = team();
  ws.accounts[ws.accounts.length - 1].brief = 'Says "hi", then leaves';
  const files = unzipSync(markdownZip(ws));
  const names = Object.keys(files);
  assert.ok(names.includes("team/lessons/team-rule.md"));
  assert.ok(names.includes("people/xander/lessons/xander-only.md"));
  assert.ok(names.includes("accounts/bolt/lessons/bolt-rule.md"));
  assert.ok(names.includes("accounts/acme/brief.md"));
  assert.match(strFromU8(files["accounts/acme/brief.md"]), /Who pays: SMB owner/);
  assert.deepEqual(JSON.parse(strFromU8(files["persona-workspace.json"])), JSON.parse(JSON.stringify(ws)));

  const csv = accountsCsv(ws).split("\r\n");
  assert.match(csv[0], /^name,slug,group,Who pays,/);
  assert.ok(csv.some((l) => l.startsWith("Acme Robotics,acme,Owner-led,SMB owner,")));
  assert.ok(csv.some((l) => l.includes('"Says ""hi"", then leaves"')));

  const out = memberExport(ws, "xander");
  assert.deepEqual(out.personal.map((i) => i.id).sort(), ["lx", "lxa"]);
});

test("emailed lessons arrive pending and never reach the AI until approved", async () => {
  const pm = normalizeInbound({ FromFull: { Email: "Jordan@Agency.example", Name: "Jordan" }, Subject: "Fwd: lessons", TextBody: "Two things:\n- Never send proposals on Fridays\n* Lead with the pilot price\n\n-- \nJordan" });
  assert.equal(pm.from, "jordan@agency.example");
  assert.deepEqual(lessonsFromEmail(pm), ["Never send proposals on Fridays", "Lead with the pilot price"]);
  assert.deepEqual(lessonsFromEmail({ from: "a@b.co", subject: "Always cc the account lead", text: "" }), ["Always cc the account lead"]);

  useKV(new MemoryKV());
  const ws = team();
  await writeWorkspace(ws);
  const items = inboxItems(ws, pm);
  assert.equal(items[0].owner, "jordan", "credited to the member with that email");
  await Promise.all(items.map(putItem));
  const w = await loadWorkspace();
  const ctx = buildContext(w, { user: "jordan", task: "Draft a proposal" }).markdown;
  assert.ok(!ctx.includes("Fridays"), "pending lessons must not reach the AI");
  const approved = { ...w, items: w.items.map((i) => (i.status === "pending" ? { ...i, status: "active" as const } : i)) };
  assert.ok(buildContext(approved, { user: "jordan", task: "Draft a proposal" }).markdown.includes("Never send proposals on Fridays"));
});
