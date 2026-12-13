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
import { PARTS, MAX_CORRECTIONS, TASKS, type Part } from "./onboard-shared";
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

const toSignals = (axes: Axis[], list: { axis: string; value: string }[]) =>
  Object.fromEntries(list.filter((s) => s.value.trim() && axes.some((a) => a.id === s.axis)).map((s) => [s.axis, s.value.trim()]));

// What "Save" writes: personal profile sections, accounts with signals, pattern
// notes for past work, and one lesson per correction.
export function learnedRecords(ws: Workspace, l: Learned, user: string, corrections: { part: Part; text: string }[]) {
  const axes = axesOf(ws);
  const at = now();
  const base = { owner: user, source: "onboarding" as const, status: "active" as const, createdAt: at, updatedAt: at };
  const bullets = (xs: string[]) => xs.filter(Boolean).map((x) => `- ${x}`).join("\n");
  const items: Item[] = [];
  const section = (key: string, title: string, body: string) => {
    if (body.trim()) items.push({ ...base, id: `me-${user}-learned-${key}`, type: "profile_section", scope: "me", always: true, title, body });
  };
  section("voice", "voice (learned from my files)", [l.voice.summary, bullets(l.voice.rules)].filter(Boolean).join("\n\n"));
  section("templates", "templates and structures I reuse", l.templates.map((t) => `### ${t.name}\nUsed for: ${t.used_for}\n${t.structure}`).join("\n\n"));
  section("research", "how I research", [l.research.summary, bullets(l.research.steps)].filter(Boolean).join("\n\n"));

  const accounts = new Map<string, Account>();
  const upsert = (name: string, signals: Record<string, string>, brief: string) => {
    const slug = resolveAccount(ws, name);
    if (!slug) return undefined;
    const prev = accounts.get(slug) ?? ws.accounts.find((a) => a.slug === slug);
    accounts.set(slug, prev
      ? { ...prev, signals: { ...signals, ...prev.signals }, brief: prev.brief || brief, sample: undefined }
      : { slug, name: name.trim(), brief, signals, owner: user, source: "onboarding", createdAt: at, updatedAt: at });
    return slug;
  };
  for (const c of l.past_clients) {
    const sig = toSignals(axes, c.signals);
    const slug = upsert(c.name, sig, `Past client. What worked: ${c.what_worked}`);
    if (slug && (c.pattern.trim() || c.what_worked.trim())) {
      items.push({
        ...base, id: `onb-${slug}`, type: "example", scope: `account:${slug}`, account: slug,
        title: `What worked with ${c.name.trim()}`, body: c.what_worked, patternNotes: c.pattern.trim() || undefined,
        signals: Object.keys(sig).length ? sig : undefined,
      });
    }
  }
  for (const d of l.pipeline) upsert(d.name, toSignals(axes, d.signals), `Open pipeline. Stage: ${d.stage}. Next step: ${d.next_step}`);

  for (const c of corrections.filter((x) => x.text.trim()).slice(0, MAX_CORRECTIONS)) {
    items.push({ ...base, id: newId("l-"), type: "lesson", scope: "me", title: c.text.trim(), body: `Correction to "${PARTS.find((p) => p.id === c.part)?.label ?? c.part}" during onboarding.` });
  }
  return { items, accounts: [...accounts.values()] };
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
