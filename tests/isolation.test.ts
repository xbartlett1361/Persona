// Trust Phase 6: one workspace per person. All companies and people here are fictional.
//   11. Workspace A's MCP URL can't read workspace B's lessons, files or accounts, by any tool.
//   12. The demo move: My workspace ends with zero sample items, and everything you made stays.
//   Plus: invites work once, /admin is the owner's only, delete leaves 0 keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace, putAccount, putItem, putNote } from "../lib/repo";
import { saveFile } from "../lib/files";
import { createCaptureKey, listCaptureKeys } from "../lib/capture";
import { inWorkspace, MAIN, activeId } from "../lib/scope";
import { createFor, setActive, deleteWorkspace, keyCount, moveDemoOut, getWorkspace, DEMO, newInviteFor } from "../lib/workspaces";
import { resolveAccess, redeemInvite, peekInvite } from "../lib/access";
import { sampleWorkspace } from "../lib/migrate";
import { POST as mcpPOST } from "../app/api/[secret]/[user]/mcp/route";
import { GET as vaultGET } from "../app/api/[secret]/vault/route";
import { GET as contextGET } from "../app/api/[secret]/context/route";
import { GET as fileGET } from "../app/api/[secret]/files/[id]/route";
import { GET as bearerFileGET } from "../app/api/files/[id]/route";
import { GET as adminGET } from "../app/api/[secret]/admin/route";
import { POST as capturePOST } from "../app/api/capture/route";
import { item, account } from "./helpers";

process.env.DEMO_SECRET = "master-secret-for-tests";

// What only workspace B holds. None of it may ever reach A.
const B_MARKERS = ["secret-brief-B", "Zephyr", "B-note-text", "B-file-body", "Blake's own voice"];

async function rpc(secret: string, user: string, method: string, params: Record<string, unknown> = {}) {
  const res = await mcpPOST(new Request(`http://localhost/api/${secret}/${user}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }), { params: Promise.resolve({ secret, user }) });
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data:"));
  return { status: res.status, raw: body, json: (() => { try { return JSON.parse(line ? line.slice(5) : body); } catch { return {}; } })() };
}

async function twoWorkspaces() {
  useKV(new MemoryKV());
  await inWorkspace(MAIN, async () => writeWorkspace({ ...sampleWorkspace(), items: [], accounts: [], config: { ...sampleWorkspace().config, demoMode: false } }));
  const a = await createFor("Avery");
  const b = await createFor("Blake");
  let fileId = "";
  await inWorkspace(b.meta.id, async () => {
    await putAccount(account("quillfeather-labs", "Quillfeather Labs", "secret-brief-B: a fictional ink startup, 9 people."));
    await putItem(item({ id: "l-b-1", type: "lesson", title: "Never quote Zephyr pricing on a first call", owner: "blake", scope: "team" }));
    await putItem(item({ id: "p-b-1", type: "profile_section", title: "Voice", body: "Blake's own voice: dry, short.", scope: "team", owner: "team", always: true }));
    await putNote({ id: "n-b-1", workspace: b.meta.id, user: "blake", text: "B-note-text about Quillfeather", app: "browser", created_at: new Date().toISOString(), status: "unprocessed" });
    fileId = (await saveFile({ filename: "quill-plan.md", bytes: new TextEncoder().encode("B-file-body: the Quillfeather plan"), mime: "text/markdown", source: "vault-upload", owner: "blake", destination: "auto" })).file.id;
  });
  await inWorkspace(a.meta.id, async () => {
    await putAccount(account("harbor-mint", "Harbor Mint", "A fictional mint farm."));
  });
  return { a, b, fileId };
}

// An argument for every required field, aimed at B: B's account name, B's ids.
function argsFor(schema: { properties?: Record<string, { type?: string | string[] }>; required?: string[] } | undefined, fileId: string) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema?.properties ?? {})) {
    const t = Array.isArray(v.type) ? v.type[0] : v.type;
    if (/^(id|file_id)$/.test(k)) out[k] = fileId;
    else if (/note_id/.test(k)) out[k] = "n-b-1";
    else if (/lesson|rule_id/.test(k)) out[k] = "l-b-1";
    else if (/client|account|project|name|place/.test(k) && t === "string") out[k] = "Quillfeather Labs";
    else if (/task|text|query|question/.test(k) && t === "string") out[k] = "Write a cold email to Quillfeather Labs about pricing"; // no B marker: a tool may echo its input
    else if (!(schema?.required ?? []).includes(k)) continue;
    else if (t === "string") out[k] = "Quillfeather Labs";
    else if (t === "array") out[k] = [];
    else if (t === "object") out[k] = {};
    else if (t === "number" || t === "integer") out[k] = 1;
    else if (t === "boolean") out[k] = false;
  }
  return out;
}

test("trust 11: workspace A's MCP URL can't read B's lessons, files or accounts, by any tool", async () => {
  const { a, b, fileId } = await twoWorkspaces();
  const A = a.meta.secret!;
  const list = await rpc(A, "avery", "tools/list");
  const tools = (list.json.result?.tools ?? []) as { name: string; inputSchema?: Parameters<typeof argsFor>[0] }[];
  assert.ok(tools.length >= 12, `A's connector lists its tools (${tools.length})`);
  let ran = 0;
  for (const t of tools) {
    // save / vault / system: every what, with the fields its "needs" answer names (v9 P7).
    const whats = (t.inputSchema?.properties?.what as { enum?: string[] } | undefined)?.enum ?? [undefined];
    for (const what of whats) {
      const first = { ...argsFor(t.inputSchema, fileId), ...(what ? { what } : {}) };
      let r = await rpc(A, "avery", "tools/call", { name: t.name, arguments: first });
      const needs = r.raw.match(/needs ([^.]*)\./)?.[1];
      if (what && needs) {
        const props: Record<string, { type?: string }> = {}; const required: string[] = []; const enums: Record<string, string> = {};
        for (const [, k, opt, ty] of needs.matchAll(/(\w+)(\?)? \(([^)]+)\)/g)) {
          props[k] = { type: ty.includes("|") ? "string" : ty };
          if (ty.includes("|")) enums[k] = ty.split("|")[0];
          if (!opt) required.push(k);
        }
        r = await rpc(A, "avery", "tools/call", { name: t.name, arguments: { ...argsFor({ properties: props, required }, fileId), ...enums, what } });
      }
      ran++;
      for (const m of B_MARKERS) assert.ok(!r.raw.includes(m), `${t.name}${what ? ` (${what})` : ""} leaked "${m}" from B`);
    }
  }
  assert.ok(ran >= 30, `every old tool still ran (${ran})`);
  // The direct asks, by name and by id.
  const ctx = await rpc(A, "avery", "tools/call", { name: "get_context", arguments: { task: "Write a cold email to Quillfeather Labs", client: "Quillfeather Labs" } });
  assert.doesNotMatch(ctx.raw, /secret-brief-B|Zephyr/);
  const file = await rpc(A, "avery", "tools/call", { name: "read_file", arguments: { file_id: fileId } }); // an old name still answers
  assert.doesNotMatch(file.raw, /B-file-body/);
  // B's own URL does see its data (the test data is real).
  const own = await rpc(b.meta.secret!, "blake", "tools/call", { name: "get_context", arguments: { task: "Write a cold email", client: "Quillfeather Labs" } });
  assert.match(own.raw, /secret-brief-B/);
  // Nothing A did wrote into B.
  const bAfter = await inWorkspace(b.meta.id, loadWorkspace);
  assert.equal(bAfter.accounts.length, 1);
  assert.ok(!bAfter.accounts.some((x) => x.name === "Harbor Mint"));
});

test("trust 11: the vault, context, file and admin routes give A only A", async () => {
  const { a, b, fileId } = await twoWorkspaces();
  const A = a.meta.secret!;
  const p = (secret: string, extra: Record<string, string> = {}) => ({ params: Promise.resolve({ secret, ...extra }) });
  const vault = await (await vaultGET(new Request(`http://localhost/api/${A}/vault`), p(A))).text();
  assert.match(vault, /Harbor Mint/);
  for (const m of B_MARKERS) assert.ok(!vault.includes(m), `vault leaked ${m}`);
  assert.ok(!vault.includes(b.meta.secret!) && !vault.includes(A), "the vault never sends workspace secrets");
  const ctx = await (await contextGET(new Request(`http://localhost/api/${A}/context?client=Quillfeather%20Labs&task=email`), p(A))).text();
  assert.doesNotMatch(ctx, /secret-brief-B/);
  assert.equal((await fileGET(new Request(`http://localhost/api/${A}/files/${fileId}`), p(A, { id: fileId }) as never)).status, 404, "B's file id is not found from A");
  const bearer = await bearerFileGET(new Request(`http://localhost/api/files/${fileId}`, { headers: { Authorization: `Bearer ${A}` } }), { params: Promise.resolve({ id: fileId }) });
  assert.equal(bearer.status, 404);
  assert.equal((await fileGET(new Request(`http://localhost/api/${b.meta.secret}/files/${fileId}`), p(b.meta.secret!, { id: fileId }) as never)).status, 200, "B can open its own file");
  // A workspace secret never opens /admin, and a made-up one opens nothing.
  assert.equal((await adminGET(new Request(`http://localhost/api/${A}/admin`), p(A))).status, 403);
  assert.equal(await resolveAccess("pw_" + "x".repeat(32)), null);
  // The owner's master secret can't be pointed at someone's workspace.
  await assert.rejects(setActive(b.meta.id), /belongs to blake/);
  assert.equal((await resolveAccess("master-secret-for-tests"))!.ws, await activeId());
});

test("trust 11: capture keys add only to their own workspace, and list only their own", async () => {
  const { a, b } = await twoWorkspaces();
  const kA = await inWorkspace(a.meta.id, () => createCaptureKey("avery"));
  await inWorkspace(b.meta.id, () => createCaptureKey("blake"));
  assert.deepEqual((await inWorkspace(a.meta.id, () => listCaptureKeys())).map((k) => k.user), ["avery"]);
  const res = await capturePOST(new Request("http://localhost/api/capture", { method: "POST", headers: { Authorization: `Bearer ${kA.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ text: "Avery's note" }) }));
  assert.equal(res.status, 201, await res.clone().text());
  assert.ok((await inWorkspace(a.meta.id, loadWorkspace)).notes!.some((n) => n.text === "Avery's note"));
  assert.ok(!(await inWorkspace(b.meta.id, loadWorkspace)).notes!.some((n) => n.text === "Avery's note"));
  assert.ok(!(await inWorkspace(MAIN, loadWorkspace)).notes!.some((n) => n.text === "Avery's note"));
});

test("an invite link works once; the session opens only that workspace; delete leaves 0 keys", async () => {
  const { a, b } = await twoWorkspaces();
  const t = await newInviteFor(a.meta.id);
  assert.ok(await peekInvite(t), "opening the page doesn't spend it");
  const s = await redeemInvite(t);
  assert.equal(s?.ws, a.meta.id);
  assert.equal(await redeemInvite(t), undefined, "a second use is refused");
  const req = new Request("http://localhost/vault/me", { headers: { cookie: `persona_session=${s!.session}` } });
  assert.deepEqual(await resolveAccess("me", req), { ws: a.meta.id, owner: false, via: "session" });
  assert.equal(await resolveAccess("me", new Request("http://localhost/vault/me")), null, "no cookie, no access");

  await inWorkspace(b.meta.id, () => createCaptureKey("blake"));
  assert.ok((await keyCount(b.meta.id)) > 3);
  const r = await deleteWorkspace(b.meta.id);
  assert.equal(r.left, 0, "nothing of B is left: keys, credentials, capture keys, registry");
  assert.equal(await keyCount(b.meta.id), 0);
  assert.equal(await resolveAccess(b.meta.secret!), null, "B's link stops working");
  assert.ok(await getWorkspace(a.meta.id), "A is untouched");
});

test("a workspace made for someone has only them in it: none of your teammates or playbook", async () => {
  useKV(new MemoryKV());
  await inWorkspace(MAIN, async () => {
    const ws = sampleWorkspace();
    ws.members.push({ id: "dana", name: "Dana Real-Teammate", role: "member", accounts: [], allAccounts: true, status: "active", createdAt: ws.config.createdAt, email: "dana@example.com" } as never);
    await writeWorkspace(ws);
  });
  const { meta } = await createFor("Avery");
  const ws = await inWorkspace(meta.id, loadWorkspace);
  assert.deepEqual(ws.members.map((m) => m.id), ["avery"]);
  assert.equal(ws.items.length, 0);
  assert.equal(ws.accounts.length, 0);
  await assert.rejects(createFor("Robin", { mine: true }), /never copies your playbook/);
});

test("trust 12: the demo move leaves My workspace with zero sample items and keeps everything you made", async () => {
  useKV(new MemoryKV());
  // My workspace as it is in production today: the seed sample data plus real work mixed in.
  const ws = sampleWorkspace();
  ws.config.demoMode = true;
  ws.items.push(item({ id: "l-mine-1", type: "lesson", title: "Open with their trigger event", owner: "xander" }));
  ws.items.push(item({ id: "kit-gtm-voice", type: "profile_section", title: "Kit voice", starter: true, source: "starter-kit" }));
  ws.accounts.push(account("tidewater-co", "Tidewater Co", "A fictional kayak shop."));
  // Your own lesson about a sample account: that account has to stay.
  const sampleSlug = ws.accounts.find((x) => x.sample)!.slug;
  ws.items.push(item({ id: "l-mine-2", type: "lesson", title: "Their CMO wants numbers first", scope: `account:${sampleSlug}`, account: sampleSlug }));
  ws.runs.push({ id: "r-mine-1", user: "xander", task: "Draft a proposal for Tidewater Co", account: "tidewater-co", at: ws.config.createdAt } as never);
  await inWorkspace(MAIN, () => writeWorkspace(ws));
  const mineBefore = (await inWorkspace(MAIN, loadWorkspace));
  const userMade = { items: mineBefore.items.filter((i) => !i.sample).map((i) => i.id).sort(), accounts: mineBefore.accounts.filter((x) => !x.sample).map((x) => x.slug), runs: mineBefore.runs.map((r) => r.id) };
  const samples = mineBefore.items.filter((i) => i.sample).length;
  assert.ok(samples > 0, "the fixture really has sample items");

  const preview = await moveDemoOut({ dryRun: true });
  assert.equal(preview.moved.items.length, samples);
  assert.equal((await inWorkspace(MAIN, loadWorkspace)).items.length, mineBefore.items.length, "a preview changes nothing");
  assert.ok(preview.kept.some((k) => /your own work refers to it/.test(k)));
  assert.ok(preview.kept.some((k) => /starter-kit/.test(k)));

  const r = await moveDemoOut();
  const after = await inWorkspace(MAIN, loadWorkspace);
  assert.equal(after.items.filter((i) => i.sample).length, 0, "zero sample items left in My workspace");
  assert.deepEqual(after.items.map((i) => i.id).sort(), userMade.items, "every item you made is still there");
  for (const slug of userMade.accounts) assert.ok(after.accounts.some((x) => x.slug === slug));
  assert.ok(after.accounts.some((x) => x.slug === sampleSlug), "the sample account your lesson refers to stays");
  assert.deepEqual(after.runs.map((x) => x.id), userMade.runs);
  assert.equal(after.config.demoMode, false);
  assert.equal(r.after.items, userMade.items.length);
  // Demo holds the samples, and a second run moves nothing.
  const demo = await inWorkspace(DEMO, loadWorkspace);
  assert.ok(demo.items.filter((i) => i.sample).length >= samples);
  assert.equal(demo.config.demoMode, true);
  const again = await moveDemoOut();
  assert.equal(again.moved.items.length + again.moved.accounts.length, 0);
  // My workspace never gets demo data back.
  const { resetToDemoStart } = await import("../lib/repo");
  await assert.rejects(inWorkspace(MAIN, resetToDemoStart), /no demo to reset/);
});

test("a fresh install starts My workspace empty: sample data only ever lives in Demo", async () => {
  useKV(new MemoryKV());
  const ws = await inWorkspace(MAIN, loadWorkspace);
  assert.equal(ws.items.filter((i) => i.sample).length, 0);
  assert.equal(ws.accounts.length, 0);
  assert.equal(ws.config.demoMode, false);
});
