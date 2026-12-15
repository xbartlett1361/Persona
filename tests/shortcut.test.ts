// v6 Phase 1: the prebuilt iPhone shortcut and Connect. All data is fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DOMParser } from "linkedom";
import { MemoryKV, useKV } from "../lib/kv";
import { writeWorkspace } from "../lib/repo";
import { createCaptureKey, maskKey } from "../lib/capture";
import { connectUrl } from "../lib/capture-shared";
import { buildShortcut, toPlist, KEY_PATH, NO_KEY, INPUT_CLASSES } from "../capture/ios/shortcut.mjs";
import { POST as pingPOST, GET as pingGET } from "../app/api/capture/ping/route";
import { POST as vaultPOST } from "../app/api/[secret]/vault/route";
import { POST as notePOST } from "../app/api/capture/route";
import { realWs } from "./helpers";

process.env.DEMO_SECRET = "shortcut-secret-for-tests";
const SECRET = "shortcut-secret-for-tests";

// A small XML plist reader (dict, array, string, integer, real, true, false).
function readPlist(xml: string): unknown {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const val = (el: Element): unknown => {
    const kids = [...el.children];
    switch (el.tagName) {
      case "dict": {
        const o: Record<string, unknown> = {};
        for (let i = 0; i < kids.length; i += 2) o[kids[i].textContent ?? ""] = val(kids[i + 1]);
        return o;
      }
      case "array": return kids.map(val);
      case "string": return el.textContent ?? "";
      case "integer": return parseInt(el.textContent ?? "0", 10);
      case "real": return parseFloat(el.textContent ?? "0");
      case "true": return true;
      case "false": return false;
      default: throw new Error(`unexpected <${el.tagName}>`);
    }
  };
  const root = doc.querySelector("plist")!;
  return val(root.children[0]);
}

type Act = { WFWorkflowActionIdentifier: string; WFWorkflowActionParameters: Record<string, any> };
const short = (a: Act) => a.WFWorkflowActionIdentifier.replace("is.workflow.actions.", "");

test("the shortcut plist parses, and its actions follow the logic: key, missing key, Back Tap, URL / Text / File", () => {
  const xml = readFileSync("capture/ios/save-to-persona.plist", "utf8");
  assert.equal(xml, toPlist(buildShortcut()), "the committed plist is the one the source builds");
  const wf = readPlist(xml) as { WFWorkflowActions: Act[]; WFWorkflowInputContentItemClasses: string[]; WFWorkflowTypes: string[]; WFWorkflowName: string };
  assert.equal(wf.WFWorkflowName, "Save to Persona");
  assert.deepEqual(wf.WFWorkflowInputContentItemClasses, INPUT_CLASSES); // Images, Files, PDFs, URLs, Text
  assert.ok(wf.WFWorkflowTypes.includes("ActionExtension"), "in the share sheet");
  const acts = wf.WFWorkflowActions;
  const ids = acts.map(short);
  assert.ok(!xml.includes("pcap_") || !/pcap_[A-Za-z0-9_-]{20,}/.test(xml), "no key inside");

  // Every If / Repeat opens and closes with the same group.
  const groups = new Map<string, number[]>();
  for (const a of acts) {
    const p = a.WFWorkflowActionParameters;
    if (p.GroupingIdentifier) groups.set(p.GroupingIdentifier, [...(groups.get(p.GroupingIdentifier) ?? []), p.WFControlFlowMode]);
  }
  for (const [g, modes] of groups) {
    assert.equal(modes[0], 0, `${g} opens`);
    assert.equal(modes.at(-1), 2, `${g} closes`);
  }

  // 1. Key branch: text starting with pcap_ → save key.txt, ping, show, stop.
  const first = acts[0].WFWorkflowActionParameters;
  assert.equal(short(acts[0]), "conditional");
  assert.equal(first.WFCondition, 8); // begins with
  assert.equal(first.WFConditionalActionString, "pcap_");
  assert.equal(first.WFInput.Variable.Value.Type, "ExtensionInput");
  const end1 = acts.findIndex((a, i) => i > 0 && a.WFWorkflowActionParameters.GroupingIdentifier === first.GroupingIdentifier);
  const branch = acts.slice(1, end1);
  assert.deepEqual(branch.map(short), ["setvariable", "setitemname", "documentpicker.save", "downloadurl", "notification", "exit"]);
  assert.equal(branch[2].WFWorkflowActionParameters.WFFileDestinationPath, KEY_PATH);
  assert.equal(branch[2].WFWorkflowActionParameters.WFSaveFileOverwrite, true);
  assert.match(branch[3].WFWorkflowActionParameters.WFURL, /\/api\/capture\/ping\?reply=text$/);

  // 2. Missing key: read key.txt; if it has no value → the plain fix, stop.
  const open = acts.findIndex((a) => short(a) === "documentpicker.open");
  assert.equal(acts[open].WFWorkflowActionParameters.WFGetFilePath, KEY_PATH);
  assert.equal(acts[open + 1].WFWorkflowActionParameters.WFCondition, 101); // does not have any value
  assert.equal(short(acts[open + 2]), "notification");
  assert.equal(acts[open + 2].WFWorkflowActionParameters.WFNotificationActionBody.Value.string, NO_KEY);
  assert.equal(short(acts[open + 3]), "exit");

  // 3. No input (Back Tap) → Take Screenshot.
  const shot = ids.indexOf("takescreenshot");
  assert.ok(shot > open);
  // 4. One note, then each item.
  const ask = ids.indexOf("ask");
  assert.ok(ask > shot);
  assert.equal(acts[ask].WFWorkflowActionParameters.WFAskActionPrompt, "Note? (optional)");
  const posts = acts.filter((a) => short(a) === "downloadurl").slice(1).map((a) => a.WFWorkflowActionParameters);
  assert.equal(posts.length, 3);
  const fields = (p: any) => p[p.WFHTTPBodyType === "JSON" ? "WFJSONValues" : "WFFormValues"].Value.WFDictionaryFieldValueItems.map((i: any) => i.WFKey.Value.string);
  const [url, text, file] = posts;
  assert.match(url.WFURL, /\/api\/capture\?reply=text$/);
  assert.deepEqual([url.WFHTTPBodyType, fields(url)], ["JSON", ["url", "note", "source"]]);
  assert.match(text.WFURL, /\/api\/capture\?reply=text$/);
  assert.deepEqual([text.WFHTTPBodyType, fields(text)], ["JSON", ["text", "note", "source"]]);
  assert.match(file.WFURL, /\/api\/capture\/file\?reply=text$/);
  assert.deepEqual([file.WFHTTPBodyType, fields(file)], ["Form", ["file", "note", "source"]]);
  for (const p of posts) {
    const h = p.WFHTTPHeaders.Value.WFDictionaryFieldValueItems[0];
    assert.equal(h.WFKey.Value.string, "Authorization");
    assert.equal(h.WFValue.Value.string, "Bearer ￼");
  }
  // Images are shrunk on the phone first: JPEG 0.8, long edge 2000.
  const resize = acts.find((a) => short(a) === "image.resize")!.WFWorkflowActionParameters;
  assert.deepEqual([resize.WFImageResizeKey, resize.WFImageResizeLength], ["Longest Edge", "2000"]);
  const conv = acts.find((a) => short(a) === "image.convert")!.WFWorkflowActionParameters;
  assert.deepEqual([conv.WFImageFormat, conv.WFImageCompressionQuality], ["JPEG", 0.8]);
  // Each answer is shown as a notification.
  assert.ok(ids.filter((x) => x === "notification").length >= 5);
  assert.equal(short(acts.at(-1)!), "repeat.each");
});

test("Add → Connect → /capture/connected says connected only after the phone's ping", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const ctx = { params: Promise.resolve({ secret: SECRET }) };
  // Connect with no key yet makes one.
  const r = await (await vaultPOST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ action: "capture.connect", user: "xander" }) }), ctx)).json();
  const { key, code } = r.connect as { key: string; code: string };
  assert.match(key, /^pcap_/);
  const url = connectUrl(key, `https://persona.example/capture/connected?c=${code}`);
  assert.match(url, /^shortcuts:\/\/x-callback-url\/run-shortcut\?name=Save%20to%20Persona&input=text&text=pcap_/);
  assert.ok(url.includes(`x-success=${encodeURIComponent("https://persona.example/capture/connected?c=")}`));
  const status = async (c = code) => (await (await pingGET(new Request(`http://localhost/api/capture/ping?c=${c}`))).json()).status;
  assert.equal(await status(), "waiting");
  assert.equal(await status("not-a-real-code-at-all-xx"), "unknown");
  // A wrong key: plain words and the fix.
  const bad = await pingPOST(new Request("http://localhost/api/capture/ping", { method: "POST", headers: { Authorization: "Bearer pcap_wrongwrongwrongwrongwrongwrong" } }));
  assert.equal(bad.status, 401);
  assert.equal(await bad.text(), "Key not connected. Open Persona → Capture → Connect.");
  assert.equal(await status(), "waiting");
  const ok = await pingPOST(new Request("http://localhost/api/capture/ping", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ source: "ios-shortcut" }) }));
  assert.equal(await ok.text(), "Connected ✓");
  assert.equal(await status(), "connected");
  // A new key shows Connect again: an old code doesn't count for it.
  const k2 = await createCaptureKey("xander", "New phone");
  const again = await (await vaultPOST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ action: "capture.connect", user: "xander" }) }), ctx)).json();
  assert.equal(again.connect.key, k2.key);
  assert.equal((again.captureKeys as { key: string; pingAt?: string }[]).find((k) => k.key === k2.key)!.pingAt, undefined);
  assert.equal(await status(again.connect.code), "waiting");
});

test("the shortcut's URL and text shares become notes; the key is masked", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const k = await createCaptureKey("xander");
  const send = (body: object) => notePOST(new Request("http://localhost/api/capture?reply=text", { method: "POST", headers: { Authorization: `Bearer ${k.key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  assert.equal((await send({ url: "https://example.com/post", note: "good hook", source: "ios-share" })).status, 201);
  assert.equal((await send({ text: "Owners skim on phones", note: "", source: "ios-share" })).status, 201);
  const { loadWorkspace } = await import("../lib/repo");
  const { pinned } = await import("../lib/scope");
  const notes = (await pinned(loadWorkspace)).notes!;
  assert.deepEqual(notes.map((n) => [n.text, n.source_url, n.app]), [["good hook", "https://example.com/post", "iphone"], ["Owners skim on phones", undefined, "iphone"]]);
  assert.equal(maskKey("pcap_ABCDEFGHIJKLMNOPQRSTUVWXYZ12Q_-"), "pcap_••••••Q_-");
});
