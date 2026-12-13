// Phase 4: onboarding. Uses a fake model, so no test calls the real Claude API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { extractFile, docxText, type Doc } from "../lib/extract";
import { learnFromDocs, saveLearned, pitch, correctAndRegenerate, cardParts } from "../lib/onboard";
import { useLlm, type Llm } from "../lib/llm";
import { MemoryKV, useKV } from "../lib/kv";
import { loadWorkspace, writeWorkspace } from "../lib/repo";
import type { Learned } from "../lib/prompts";
import { realWs } from "./helpers";

const docx = (text: string) =>
  zipSync({ "word/document.xml": strToU8(`<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:p><w:r><w:t>Second &amp; last.</w:t></w:r></w:p></w:body></w:document>`) });
// A tiny but real one-page PDF with one line of text.
function pdf(text: string): Uint8Array {
  const content = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}
const eml = (i: number) =>
  `From: Sam Rivera <sam@studio.example>\r\nTo: buyer${i}@client.example\r\nSubject: Quick idea ${i}\r\nDate: Mon, 2 Mar 2026 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHi there, one line about you ${i}. Worth a call?\r\n`;

const LEARNED: Learned = {
  voice: { summary: "Short and direct.", rules: ["One ask per email", "No buzzwords"] },
  templates: [{ name: "Cold email", structure: "1. Their news 2. One idea 3. One ask", used_for: "first outreach" }],
  research: { summary: "Reads their site and hiring posts.", steps: ["Check careers page", "Find the owner"] },
  past_clients: [{
    name: "Harbor Bakery", signals: [{ axis: "who_pays", value: "SMB owner" }, { axis: "deal_size", value: "$5-50K" }, { axis: "demand", value: "not searching" }],
    what_worked: "Harbor Bakery signed after a 2-week pilot.", pattern: "Offer a short paid pilot before any retainer.",
  }],
  pipeline: [{ name: "Delta Gyms", stage: "intro call booked", next_step: "send agenda", signals: [] }],
};

function fakeLlm(log: { learn?: string; draftContext?: string; corrections: string[] }): Llm {
  return {
    learn: async (docs) => { log.learn = docs; return LEARNED; },
    diagnose: async () => ({ signals: [{ axis: "who_pays", value: "SMB owner" }, { axis: "deal_size", value: "$5-50K" }, { axis: "demand", value: "not searching" }], brief: "A small chain of florists." }),
    draft: async (p) => {
      log.draftContext = p.context;
      if (p.correction) log.corrections.push(p.correction);
      return { draft: "[[YOU: personal opener]]\nOne idea: a 2-week pilot.", rationale: { account_type: "Owner-led SMB", matched_past_work: "a past account", rules_applied: ["One ask per email"] } };
    },
  };
}

test("extraction: docx, eml and mbox become text; unknown types get a clear error", async () => {
  assert.equal(docxText(docx("Hello proposal")), "Hello proposal\nSecond & last.");
  assert.equal((await extractFile("deck.pdf", pdf("Hello Persona PDF")))[0].text, "Hello Persona PDF");
  const [e] = await extractFile("a.eml", strToU8(eml(1)));
  assert.equal(e.kind, "email");
  assert.match(e.text, /Subject: Quick idea 1/);
  assert.match(e.text, /one line about you 1/);
  const box = await extractFile("sent.mbox", strToU8(`From sam@x Mon Mar  2 10:00:00 2026\n${eml(2)}\nFrom sam@x Mon Mar  2 11:00:00 2026\n${eml(3)}`));
  assert.equal(box.length, 2);
  await assert.rejects(extractFile("photo.png", new Uint8Array()), /isn't a supported file type/);
});

test("onboarding with 3 docs + 5 emails gives a card with all 5 parts, saves them, and drafts with the rationale", async () => {
  useKV(new MemoryKV());
  await writeWorkspace(realWs());
  const log = { corrections: [] as string[] } as { learn?: string; draftContext?: string; corrections: string[] };
  useLlm(fakeLlm(log));
  try {
    const docs: Doc[] = [
      ...(await extractFile("proposal.docx", docx("Proposal for Harbor Bakery: pilot first."))),
      ...(await extractFile("deck.pdf", pdf("Harbor Bakery case study"))),
      ...(await extractFile("playbook.txt", strToU8("Always one ask."))),
      ...(await extractFile("1.eml", strToU8(eml(1)))),
      ...(await extractFile("2.eml", strToU8(eml(2)))),
      ...(await extractFile("3.eml", strToU8(eml(3)))),
      ...(await extractFile("sent.mbox", strToU8(`From sam@x Mon Mar  2 10:00:00 2026\n${eml(4)}\nFrom sam@x Mon Mar  2 11:00:00 2026\n${eml(5)}`))),
    ];
    const r = await learnFromDocs(await loadWorkspace(), docs);
    assert.equal(r.files.length, 8);
    assert.equal((log.learn!.match(/<document /g) ?? []).length, 3);
    assert.equal((log.learn!.match(/<email /g) ?? []).length, 5);

    const parts = cardParts(r.learned);
    assert.deepEqual(parts.map((p) => p.id), ["voice", "templates", "research", "past_clients", "pipeline"]);
    for (const p of parts) assert.ok(p.lines.length > 0, `${p.id} is empty`);

    const saved = await saveLearned("sam", r.learned, [{ part: "voice", text: "Never use exclamation marks" }]);
    assert.equal(saved.lessons, 1);
    const ws = await loadWorkspace();
    assert.ok(ws.items.some((i) => i.id === "me-sam-learned-voice" && i.scope === "me" && i.owner === "sam"));
    assert.ok(ws.items.some((i) => i.type === "lesson" && i.title === "Never use exclamation marks" && i.owner === "sam"));
    assert.ok(ws.accounts.some((a) => a.name === "Harbor Bakery" && a.signals.who_pays === "SMB owner"));
    assert.ok(ws.accounts.some((a) => a.name === "Delta Gyms" && /intro call booked/.test(a.brief)));

    // This week's prospect: diagnosed, matched to the past bakery by signals, drafted.
    const out = await pitch({ user: "sam", prospect: "Bloom Florists", notes: "3 shops" });
    assert.equal(out.matched?.name, "Harbor Bakery");
    assert.match(out.draft, /\[\[YOU:/);
    assert.ok(log.draftContext!.includes("Offer a short paid pilot"), "pattern notes from the similar past client");
    assert.ok(!log.draftContext!.includes("Harbor Bakery"), "the past client's name must not reach the draft");
    assert.ok(log.draftContext!.includes("Never use exclamation marks"), "the correction lesson applies");
    const after = await loadWorkspace();
    assert.equal(after.runs.find((x) => x.id === out.runId)?.output, out.draft);

    // One correction: saved for the team, then regenerated.
    const again = await correctAndRegenerate({ user: "sam", prospect: "Bloom Florists", text: "Mention the pilot price", scope: "team" });
    assert.notEqual(again.runId, out.runId);
    assert.deepEqual(log.corrections, ["Mention the pilot price"]);
    assert.ok((await loadWorkspace()).items.some((i) => i.type === "lesson" && i.scope === "team" && i.title === "Mention the pilot price"));
  } finally {
    useLlm(null);
  }
});

test("no API key: a clear message tells the user what to add in Vercel", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  useKV(new MemoryKV());
  try {
    await assert.rejects(learnFromDocs(await loadWorkspace(), [{ name: "a", kind: "document", text: "hi" }]), /ANTHROPIC_API_KEY/);
  } finally {
    if (saved) process.env.ANTHROPIC_API_KEY = saved;
  }
});
