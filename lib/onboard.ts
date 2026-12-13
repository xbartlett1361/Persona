// Onboarding: learn how someone works from their own files, save it, then
// draft for this week's prospect with the full Persona context.
import type { Workspace, Item, Account, Axis } from "./types";
import type { Learned } from "./prompts";
import { llm } from "./llm";
import { packDocs, type Doc } from "./extract";
import { axesOf, missingAxes } from "./accounts";
import { buildContext } from "./context";
import { loadWorkspace, putItem, putAccount, putRun } from "./repo";
import { resolveAccount, newId, now } from "./util";
import { TASKS, type Part } from "./onboard-shared";
import { learnedRecords, toSignals } from "./onboard-records";
export { learnedRecords } from "./onboard-records";
export { PARTS, MAX_CORRECTIONS, TASKS, cardParts, type Part } from "./onboard-shared";

export type LearnResult = { learned: Learned; files: { name: string; kind: string; chars: number }[]; skipped: string[] };

export async function learnFromDocs(ws: Workspace, docs: Doc[]): Promise<LearnResult> {
  if (!docs.length) throw new Error("add at least one file or paste some text first");
  const { text, included, skipped } = packDocs(docs);
  if (!included.length) throw new Error("none of the files had readable text (scanned PDFs without text can't be read yet)");
  const learned = await llm().learn(text, axesOf(ws));
  return {
    learned,
    files: included.map((d) => ({ name: d.name, kind: d.kind, chars: d.text.length })),
    skipped: skipped.map((d) => d.name),
  };
}

export async function saveLearned(user: string, l: Learned, corrections: { part: Part; text: string }[]) {
  const ws = await loadWorkspace();
  const { items, accounts } = learnedRecords(ws, l, user, corrections);
  await Promise.all([...items.map(putItem), ...accounts.map(putAccount)]);
  return { items: items.length, accounts: accounts.length, lessons: items.filter((i) => i.type === "lesson").length };
}

// "Who are you pitching this week?" Diagnose (if Persona doesn't know the account
// yet), match it to past work, and draft with the rationale.
export async function pitch(p: { user: string; prospect: string; notes?: string; kind?: string; correction?: string }) {
  const name = p.prospect.trim();
  if (!name) throw new Error("type the name of the company you're pitching");
  const notes = p.notes ?? "";
  let ws = await loadWorkspace();
  const axes = axesOf(ws);
  const slug = resolveAccount(ws, name);
  let acct = ws.accounts.find((a) => a.slug === slug && (!a.sample || ws.config.demoMode));
  if (!acct || (axes.length && missingAxes(ws, acct).length === axes.length)) {
    const d = await llm().diagnose(name, notes, axes);
    const sig = toSignals(axes, d.signals);
    acct = acct
      ? { ...acct, signals: { ...sig, ...acct.signals }, brief: acct.brief || d.brief }
      : { slug, name, brief: [d.brief, notes.trim() && `Notes: ${notes.trim()}`].filter(Boolean).join("\n\n"), signals: sig, owner: p.user, source: "onboarding", createdAt: now(), updatedAt: now() };
    await putAccount(acct);
    ws = await loadWorkspace();
  }
  const task = (TASKS[p.kind ?? ""] ?? TASKS.cold_email)(acct.name);
  const ctx = buildContext(ws, { user: p.user, task, account: acct.name });
  const draft = await llm().draft({ context: ctx.markdown, prospect: acct.name, notes, task, correction: p.correction });
  await putRun({ ...ctx.run, output: draft.draft });
  return {
    runId: ctx.run.id, account: acct.name, task, diagnosis: ctx.run.diagnosis,
    matched: ctx.run.matched ? { group: ws.accounts.find((a) => a.slug === ctx.run.matched!.slug)?.group, score: ctx.run.matched.score, name: ctx.run.matched.name } : undefined,
    used: ctx.run.used, draft: draft.draft, rationale: draft.rationale,
  };
}

// One correction on the draft: save it as a lesson (for me or the team), then regenerate.
export async function correctAndRegenerate(p: { user: string; prospect: string; notes?: string; kind?: string; text: string; scope: "me" | "team" }) {
  const text = p.text.trim();
  if (!text) throw new Error("write the correction first");
  await putItem({
    id: newId("l-"), type: "lesson", scope: p.scope, owner: p.user, title: text, body: "", source: "onboarding",
    status: "active", createdAt: now(), updatedAt: now(),
  });
  return pitch({ ...p, correction: text });
}
