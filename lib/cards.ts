// Persona cards (MCP Apps): the HTML resources, what each card shows, and the
// plain-text version every card tool also returns (so nothing depends on the
// card rendering).
import { CARD_JS, CARD_CSS, CARD_VERSION } from "./cards-html.generated";
import type { Workspace, Item, Run, Review } from "./types";
import { axesOf } from "./accounts";
import { bucketAccounts, GROUP } from "./grouping-shared";
import { TASK_TYPES } from "./routing";
import type { ReviewData, ProfileData, ProfilePart, FileProposal, SaveData, SystemCardData, InterviewData } from "../cards/card";
import { scoreDraft, specToDecision, MAX_NEEDS, ladder, type Preview } from "./systems";
import { FIXED, parseDestination, destinationLabel } from "./files-shared";
import { canSeeAccount } from "./context";
import { receipt as receiptFor } from "./brain";
import { checkRunFull, missesLine, fixPrompt } from "./check";
import { parseSpec, type SpecInput } from "./specs";
import { repeatedInstructions } from "./learn";
import { playLine, playsOf, segmentsOf, sameLabel, accountLabel, correctionBody, correctionKey } from "./model";
import { MAX_CORRECTIONS } from "./onboard-shared";

export type { ReviewData, ProfileData, ProfilePart, SaveData, SystemCardData, InterviewData };

const KINDS = ["review", "profile", "save", "rules", "system", "interview"] as const;
export type CardKind = (typeof KINDS)[number];
// Each card's address carries the card's version. Chat apps (Claude desktop among them) cache a card
// by its address, so a fixed address kept showing an old card after an update.
export const CARD = Object.fromEntries(KINDS.map((k) => [k, `ui://persona/${CARD_VERSION}/${k}.html`])) as Record<CardKind, string>;
// The old fixed addresses still answer, with the current card, for tool lists fetched before this change.
export const LEGACY_CARD = Object.fromEntries(KINDS.map((k) => [k, `ui://persona/${k}.html`])) as Record<CardKind, string>;

export function cardHtml(kind: CardKind): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Persona</title><style>${CARD_CSS}</style></head><body data-card="${kind}"><div id="root"><p class="why">Loading the Persona card…</p></div>` +
    `<script>${CARD_JS}</script></body></html>`;
}

export const CARD_NOTE =
  "The user sees this as a Persona card with buttons. Don't repeat it in chat: add one short line pointing to the card. " +
  'If the user says they can\'t see the card, or says "Show the Persona card", show the plain-text version below exactly, then act on their replies.';

// ---------- review_output ----------

export type ReviewInput = {
  run_id: string;
  account?: string;
  rationale?: { account_type?: string; matched_past_work?: string; rules_applied: string[]; play?: string }; // account type and matched work default to the run's
  taste_points?: string[];
  next_prompts?: string[];
  proposed_lessons?: { text: string; suggested_scope: "me" | "team" | "account"; why?: string; spec?: SpecInput | string | Record<string, unknown> }[];
  automation_ideas?: { title: string; what_it_saves: string; setup_questions: string[] }[];
  draft?: string;
  fixed?: boolean;
  lesson_misses?: { lesson: string; why?: string }[];
  file_proposals?: { file_id: string; destination: string; summary?: string; why?: string }[];
  process?: unknown; // v7: how the deliverable was made (parsed by parseProcess)
  wants_system?: boolean;
  recurrence?: "one_off" | "recurring"; // v8: will this kind of job come back?
  audience?: string; // who it's for, when get_context didn't know (or got it wrong)
  stage?: "first_touch" | "follow_up" | "reply";
  needs_from_you?: { item: string; goes_to: string }[]; // what only the user can add, for chat (never inside the email)
  batch_size?: number; // a template sent to this many people
  decisions?: { choice: string; over?: string; because: string }[]; // v9: why-log entries (parsed by parseDecisions)
};

import { isTemplate, overlapCheck, flagged, overlapLine } from "./overlap";
export { isTemplate };
// What the card's Fix asks the AI for reused lines (the user taps it; the AI rewrites only those lines).
const overlapFix = (runId: string, reused: string[], opener: boolean) =>
  `Rewrite ${[opener ? "the opener" : "", reused.length ? `these lines: ${reused.map((x) => `"${x}"`).join(" ")}` : ""].filter(Boolean).join(" and ")} so they read fresh for this person, then call review_output with run_id "${runId}", fixed: true and the new draft.`;

// v8: a System's explainer as plain text (for chat apps without cards). full: each step's details too.
export function explainText(p: Pick<Preview, "outcome" | "when" | "foot"> & { steps: { label: string; line: string; items: string[] }[] }, pad = "", full = false): string[] {
  return [
    `${pad}Every time: ${p.outcome}`,
    `${pad}${p.when}${p.foot ? ` · ${p.foot}` : ""}`,
    ...p.steps.flatMap((x, i) => [`${pad}${i + 1}. ${x.label}: ${x.line}`, ...(full && (x.items.length > 1 || (x.items[0] && x.items[0] !== x.line)) ? x.items.map((t) => `${pad}   - ${t}`) : [])]),
  ];
}

// "Find my 30%" asks for automation ideas on purpose; other cards only get them for System-grade work.
const AUDIT = /find my 30/i;

const vaultUrl = (vault: string | undefined, q = "") => (vault ? `${vault}${q}` : undefined);

// Where a file can go, for the card's picker: the fixed places and the accounts this person can see.
export function placesFor(ws: Workspace, user: string) {
  return [
    ...FIXED.filter((f) => f.id !== "auto").map((f) => ({ id: f.id as string, label: f.label })),
    ...ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && canSeeAccount(ws, user, a.slug)).map((a) => ({ id: `account:${a.slug}`, label: `${a.name} → Files` })),
  ];
}

function fileProposals(ws: Workspace, input: ReviewInput): FileProposal[] {
  const out: FileProposal[] = [];
  for (const p of input.file_proposals ?? []) {
    const f = ws.files?.find((x) => x.id === p.file_id.trim());
    if (!f) continue;
    const d = parseDestination(ws, p.destination);
    const dest = !d || d === "auto" ? f.suggestion?.destination ?? "inbox" : d;
    out.push({ file_id: f.id, filename: f.filename, destination: dest, label: destinationLabel(ws, dest), summary: p.summary?.trim() || undefined, why: p.why?.trim() || undefined });
  }
  return out;
}

export function reviewData(ws: Workspace, run: Run | undefined, input: ReviewInput, vault?: string, user = run?.user ?? ""): ReviewData {
  const acct = run?.account ? ws.accounts.find((a) => a.slug === run.account) : undefined;
  const name = acct?.name ?? input.account?.trim();
  const lessonsOnly = !input.rationale && !input.automation_ideas?.length && !input.taste_points?.length && !input.next_prompts?.length;
  const taskTypes = run?.taskType && TASK_TYPES[run.taskType] ? [run.taskType] : [];
  const rec = lessonsOnly ? undefined : receiptFor(ws, run, input.rationale?.rules_applied);
  // 3.1 pre-send check: the lessons this draft breaks, on top of the card, with a Fix button.
  const checked = lessonsOnly ? { misses: [], questions: [] } : checkRunFull(ws, run, input.draft?.trim() || run?.output, input.lesson_misses);
  const misses = [...checked.misses];
  const questions = [...checked.questions];
  // v7: a run that used a System is also scored against the System's checks.
  const sysItem = run?.system ? ws.items.find((i) => i.id === run.system!.id && i.type === "built_system" && i.system) : undefined;
  const draftText = input.draft?.trim() || run?.output;
  if (sysItem && !lessonsOnly && draftText) {
    const sc = scoreDraft(ws, sysItem.system!, draftText, run, input.needs_from_you);
    for (const m of sc.misses) if (!misses.some((x) => x.title === m.title)) misses.push({ id: `sys:${sysItem.id}`, title: m.title, why: m.why });
    for (const q of sc.questions) questions.push({ id: `sys:${sysItem.id}`, test: q, title: `System: ${sysItem.system!.name}` });
  }
  // v8: the work ladder. A one-off keeps at most one general lesson (one that applies beyond this kind of job),
  // and no automation ideas; only System-grade work (or "Find my 30%") gets the AI's automation ideas.
  const now = run ? { ...run, ...(input.recurrence ? { recurrence: input.recurrence } : {}), ...(input.wants_system ? { wantsSystem: true } : {}) } : undefined;
  const work = now ? ladder(ws, now.taskType, Date.now(), now) : undefined;
  const oneOff = work?.tier === "one_off" && !AUDIT.test(run?.task ?? "");
  // Every proposed lesson needs its hidden spec; one that fails its own self-test isn't proposed.
  const source = run ? `run ${run.id}, ${new Date(run.createdAt).toLocaleString("en-US", { month: "short", year: "numeric" })}` : undefined;
  const lessons: ReviewData["lessons"] = [];
  const rejected: { text: string; why: string }[] = [];
  for (const l of (input.proposed_lessons ?? []).filter((x) => x.text.trim())) {
    const r = parseSpec(l.spec as SpecInput | string | undefined, { source, runTypes: run ? [run.taskType] : undefined });
    if (r.spec) {
      // On a run that used a System, a lesson for that System's job proposes a System update instead.
      const fold = sysItem && (r.spec.applies_when.task_types.includes("any") || r.spec.applies_when.task_types.some((t) => sysItem.system!.trigger.task_types.includes(t)))
        ? `${sysItem.system!.name} v${sysItem.system!.version} → v${sysItem.system!.version + 1}: + ${specToDecision(l.text.trim(), r.spec, sysItem.system!).line}` : undefined;
      lessons.push({ text: l.text.trim(), suggested_scope: l.suggested_scope, ...(l.why ? { why: l.why } : {}), spec: r.spec, ...(fold ? { fold } : {}) });
    }
    else rejected.push({ text: l.text.trim(), why: r.errors.join("; ") });
  }
  // On a one-off's first card, only a general lesson survives (a correction the user makes later always does).
  const kept = oneOff && !lessonsOnly
    ? lessons.filter((l) => l.spec?.applies_when.task_types.some((t) => t === "any" || t !== run?.taskType)).slice(0, 1)
    : lessons;
  const ideas = (work?.tier === "system" || AUDIT.test(run?.task ?? "")) ? input.automation_ideas ?? [] : [];
  // v9 P5: lines this draft repeats from the same person's past drafts.
  const ov = run && !lessonsOnly ? overlapCheck(ws, run, input.draft?.trim()) : undefined;
  return {
    kind: "review",
    run_id: input.run_id,
    ...(!lessonsOnly && isTemplate(draftText, input.batch_size) ? { batch: { template: true as const, ...(input.batch_size && input.batch_size > 1 ? { size: Math.round(input.batch_size) } : {}) } } : {}),
    ...(rec?.text || (sysItem && !lessonsOnly) ? { receipt: [rec?.text?.replace(/\.$/, ""), sysItem && !lessonsOnly ? `System: ${sysItem.system!.name} v${run!.system!.version}` : ""].filter(Boolean).join(" · ") + (sysItem && !lessonsOnly ? "" : ".") } : {}),
    ...(sysItem ? { system: { id: sysItem.id, name: sysItem.system!.name, version: sysItem.system!.version } } : {}),
    ...(misses.length ? { misses, misses_line: missesLine(misses), fix: fixPrompt(input.run_id, misses) } : {}),
    ...(flagged(ov) ? { overlap: { line: overlapLine(ov!), reused: ov!.reused, opener: ov!.opener, max: ov!.max, fix: overlapFix(input.run_id, ov!.reused, ov!.opener) } } : {}),
    ...(!lessonsOnly && input.decisions?.length ? { decisions: input.decisions.slice(0, 3).map((d) => ({ choice: d.choice, ...(d.over ? { over: d.over } : {}), because: d.because })) } : {}),
    ...(questions.length ? { questions: questions.map((q) => `${q.test} (${q.title})`) } : {}),
    ...(rejected.length ? { rejected } : {}),
    vault,
    account: name ? { name, url: acct ? vaultUrl(vault, `?account=${encodeURIComponent(acct.slug)}`) : undefined } : undefined,
    task_types: taskTypes,
    rationale: input.rationale
      ? {
          account_type: input.rationale.account_type?.trim() || runAccountType(run),
          matched_past_work: input.rationale.matched_past_work?.trim() || matchedLine(ws, run),
          matched: run?.matched ? { name: run.matched.name, url: vaultUrl(vault, `?account=${encodeURIComponent(run.matched.slug)}`) } : undefined,
          rules_applied: input.rationale.rules_applied ?? [],
          play: input.rationale.play?.trim() || runPlay(ws, run),
        }
      : undefined,
    taste_points: input.taste_points ?? [],
    next_prompts: input.next_prompts ?? [],
    lessons: kept,
    automations: [...(oneOff ? [] : repeatIdea(ws, run)), ...ideas].slice(0, 3),
    lessons_only: lessonsOnly,
    ...(work && !lessonsOnly ? { work: { tier: oneOff ? "one_off" as const : work.tier === "one_off" ? "lessons" as const : work.tier, line: work.line } } : {}),
    ...(input.file_proposals?.length ? { files: fileProposals(ws, input), places: placesFor(ws, user) } : {}),
  };
}

// What get_context diagnosed, so the AI never has to send it back.
function runAccountType(run: Run | undefined): string {
  if (!run) return "no account";
  return run.diagnosis === "project" ? "project (no signals or plays)" : run.diagnosis || "no account";
}

function matchedLine(ws: Workspace, run: Run | undefined): string | undefined {
  if (!run?.matched) return undefined;
  const g = ws.accounts.find((a) => a.slug === run.matched!.slug)?.group;
  return `a past account${g ? ` in "${g}"` : ""}`;
}

// The play get_context gave this run, as "group → angle".
function runPlay(ws: Workspace, run: Run | undefined): string | undefined {
  const p = run?.play ? ws.items.find((i) => i.id === run.play && i.play) : undefined;
  return p ? playLine(p) : undefined;
}

// "You've explained your PDF format 3 times. Make it a skill?" when this run's instructions repeat earlier ones.
function repeatIdea(ws: Workspace, run: Run | undefined) {
  if (!run?.instructions) return [];
  const no = new Set(ws.config.dismissed ?? []);
  const s = repeatedInstructions(ws).find((x) => x.runs?.includes(run.id) && !no.has(x.key));
  return s ? [{ title: `${s.title} skill`, what_it_saves: s.text, setup_questions: [], body: s.body }] : [];
}

// What's kept on the run, so the vault's run detail shows the same three sections.
export function mergeReview(prev: Review | undefined, d: ReviewData, rec?: Review["receipt"]): Review {
  const at = new Date().toISOString();
  if (d.lessons_only && prev) {
    const have = new Set(prev.lessons.map((l) => l.text));
    return { ...prev, lessons: [...prev.lessons, ...d.lessons.filter((l) => !have.has(l.text))], updatedAt: at };
  }
  return {
    rationale: d.rationale ? { account_type: d.rationale.account_type, matched_past_work: d.rationale.matched_past_work, rules_applied: d.rationale.rules_applied, ...(d.rationale.play ? { play: d.rationale.play } : {}) } : prev?.rationale,
    taste_points: d.taste_points.length ? d.taste_points : prev?.taste_points ?? [],
    next_prompts: d.next_prompts.length ? d.next_prompts : prev?.next_prompts ?? [],
    lessons: [...(prev?.lessons ?? []).filter((l) => !d.lessons.some((x) => x.text === l.text)), ...d.lessons],
    automations: d.automations.length ? d.automations : prev?.automations ?? [],
    receipt: rec ?? prev?.receipt,
    misses: d.lessons_only ? prev?.misses : d.misses ?? [],
    updatedAt: at,
  };
}

const LETTERS = "ABCDEFGH";

export function reviewText(d: ReviewData): string {
  const out: string[] = [
    ...(d.receipt ? [d.receipt] : []),
    ...(d.misses_line ? [d.misses_line.replace(/ Fix\?$/, " Reply \"fix\" and the AI revises it.")] : []),
    `Persona card${d.account ? ` · ${d.account.name}` : ""} (run ${d.run_id})`, "", CARD_NOTE, "", "--- plain-text version ---",
    ...(d.receipt ? ["", d.receipt] : []),
    ...(d.batch ? [`Template${d.batch.size ? ` · sent to ${d.batch.size}` : ""} (checked once, not per person)`] : []),
  ];
  if (d.work?.tier === "one_off") out.push("", "ONE-OFF: Persona keeps nothing from this job unless the user corrects you (then propose that lesson). No System, no automation ideas.");
  if (d.misses?.length) out.push("", "BREAKS A LESSON", ...d.misses.map((m) => `- ${m.title} (now: ${m.why})`), 'If the user replies "fix": revise the draft to follow these, then call review_output again with fixed: true and the new draft.');
  if (d.overlap) out.push("", `SOUNDS REUSED: ${d.overlap.line}`, ...d.overlap.reused.map((x) => `- "${x}"`), 'If the user replies "fix": rewrite those lines so they read fresh for this person, then call review_output again with fixed: true and the new draft.');
  if (d.questions?.length) out.push("", "CHECK YOURSELF (judgment rules: answer each honestly; if one fails, revise and call review_output again)", ...d.questions.map((q) => `- ${q}`));
  if (d.rejected?.length) out.push("", "NEEDS A FIX (shown on the card as Needs a fix; fix the spec and call review_output again with only these lessons)", ...d.rejected.map((r) => `- "${r.text}": ${r.why}`));
  if (d.rationale && !d.lessons_only) {
    out.push("", "WHY IT LOOKS LIKE THIS", `- Account type: ${d.rationale.account_type}`);
    out.push(`- Matched past work: ${d.rationale.matched?.name ?? d.rationale.matched_past_work ?? "none"}`);
    if (d.rationale.play) out.push(`- Play: ${d.rationale.play}`);
    if (d.rationale.rules_applied.length) out.push(`- Rules applied: ${d.rationale.rules_applied.join("; ")}`);
    if (d.taste_points.length) out.push("Where your taste matters:", ...d.taste_points.map((t) => `- ${t}`));
    if (d.next_prompts.length) out.push("Try next:", ...d.next_prompts.map((p, i) => `${i + 1}. "${p}"`));
  }
  if (d.files?.length) {
    out.push("", "FILES TO FILE", 'Reply "file 1" to accept, "file 1 to <place>" to change it, or "skip file 1". Places: ' + (d.places ?? []).map((p) => p.label).join(", ") + ".");
    d.files.forEach((f, i) => out.push(`${i + 1}. ${f.filename} → ${f.label}${f.summary ? `. ${f.summary}` : ""}${f.why ? ` Why: ${f.why}` : ""}`));
  }
  if (d.process_nudge) out.push("", d.process_nudge);
  if (d.suggestions?.length) {
    out.push("", "MAKE THIS A SYSTEM?", 'Reply "build 1", "preview 1" or "skip 1".');
    d.suggestions.forEach((x, i) => out.push(`${i + 1}. ${x.line}${x.reason ? ` (${x.reason})` : ""}`, ...explainText(x.preview, "   ")));
  }
  if (d.lessons.length) {
    out.push("", d.lessons_only ? (d.files?.length ? "LESSONS FROM YOUR INBOX" : "NEW LESSONS FROM YOUR CORRECTION") : "LESSONS",
      d.lessons.some((l) => l.fold) ? 'Reply with the number and Update (the System), Me or Skip (e.g. "1 update, 2 me").' : 'Reply with the number and Me, Team or Skip (e.g. "1 me, 2 team").');
    d.lessons.forEach((l, i) => out.push(l.fold
      ? `${i + 1}. ${l.text} (System update: ${l.fold})`
      : `${i + 1}. ${l.text} (suggested: ${l.suggested_scope === "account" ? `team, ${d.account?.name ?? "this account"} only` : l.suggested_scope})${l.why ? ` Why: ${l.why}` : ""}`));
  }
  if (d.automations.length && !d.lessons_only) {
    out.push("", "YOUR 30%", 'Reply "build A for me", "build A for team" or "skip A".');
    d.automations.forEach((a, i) => out.push(`${LETTERS[i]}. ${a.title}. Saves: ${a.what_it_saves}`, `   Setup questions: ${a.setup_questions.join(" / ") || "none"}`));
  }
  out.push(
    "",
    "--- how to act on replies ---",
    `Me / Team → save_lesson(rule, scope "me" or "team", run_id "${d.run_id}", spec exactly as you proposed it; for a lesson suggested for this account, add client).`,
    "Skip → nothing. Build → ask its setup questions, then create_skill(title, scope, task_types, body_markdown with the answers, run_id).",
    ...(d.lessons.some((l) => l.fold) && d.system ? [`Update → update_system(system_id "${d.system.id}", rule, spec as proposed, run_id "${d.run_id}").`] : []),
    ...(d.suggestions?.length ? ["Build a System → follow persona-build-system (system_inputs first). Preview → show what it does: what you get every time, when it runs, and its numbered steps. Skip a System → skip_system(task_type)."] : []),
    ...(d.files?.length ? ["File → file_to(file_id, destination, summary). Skip a file → leave it in the Inbox."] : []),
    "Never ask about lessons or automations as separate chat questions: they live in this card.",
  );
  return out.join("\n");
}

// ---------- Systems (v7) ----------

export function systemCardText(d: SystemCardData): string {
  const out: string[] = [d.migration ? `Persona card · ${d.migration.sections} sections → ${d.drafts.length} Systems · ${d.migration.lost} rules lost` : `Persona card · System ${d.drafts[0]?.name} v${d.drafts[0]?.version}`, "", CARD_NOTE, "", "--- plain-text version ---"];
  for (const x of d.drafts) {
    out.push("", `${x.name.toUpperCase()} v${x.version} (draft ${x.draft_id}, ${x.scope})`,
      ...explainText(x.preview, "", true),
      "", `DRY RUN · ${x.dry.counts}`, x.dry.account, ...x.dry.lines.map((l) => `- ${l}`),
      ...(x.dry.needs.length ? [`What I need from you (at most ${MAX_NEEDS}):`, ...x.dry.needs.map((l) => `- ${l}`)] : []));
  }
  out.push("", "--- how to act on replies ---", d.migration
    ? `Approve → approve_systems(draft_ids [${d.drafts.map((x) => `"${x.draft_id}"`).join(", ")}]). The old sections stay, read-only, until the user deletes them.`
    : `Save → save_system(draft_id "${d.drafts[0]?.draft_id}"). Changes → fix the System and call dry_run_system again. Never save without showing this dry run.`);
  return out.join("\n");
}

export function interviewText(d: InterviewData): string {
  return [`Persona card · ${d.name} interview (${d.questions.length} question${d.questions.length === 1 ? "" : "s"})`, "", CARD_NOTE, "", "--- plain-text version ---",
    "Ask these one at a time in chat. Each can be skipped; a skipped why stays marked (guess).",
    ...d.questions.map((q, i) => `${i + 1}. ${q.q}${q.options?.length ? ` [${q.options.join(" / ")}]` : ""}${q.why ? ` (asks because: ${q.why})` : ""}`),
    "", "--- how to act on replies ---", "When the answers are in (the card sends them as one message), compile the System and call dry_run_system."].join("\n");
}

// ---------- show_learned_profile ----------

const strip = (s: string) => s.replace(/^#+\s*/gm, "").trim();
const lines = (body: string, max = 8) =>
  body.split("\n").map((l) => l.replace(/^\s*[-*•]\s*|^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).map(strip).filter(Boolean).slice(0, max);

export { correctionBody };

const visibleTo = (ws: Workspace, user: string) => (i: Item) =>
  (!i.sample || ws.config.demoMode) && i.status !== "retired" && i.status !== "pending" && (i.scope === "team" || (i.scope === "me" && i.owner === user));

// The teach-back card: formulas, voice, segments, plays and conflicts. Each is one line,
// opens for details, and takes a correction; each conflict asks "Which wins?".
export function learnedProfile(ws: Workspace, user: string, vault?: string): ProfileData {
  const see = visibleTo(ws, user);
  const items = ws.items.filter(see);
  const parts: ProfilePart[] = [];
  const keyed = (keys: (k: string) => boolean) => ws.items
    .filter((i) => i.type === "lesson" && i.owner === user && i.status !== "retired" && keys(correctionKey(i.body) ?? ""))
    .map((i) => i.title);
  const add = (key: string, label: string, summary: string, ls: string[], corrections: string[], heading?: string) => {
    if (ls.length) parts.push({ key, label, summary, heading, lines: ls, corrections });
  };

  // Formulas: one line each (the section order), personal first, at most 5.
  const formulas = items
    .filter((i) => i.type === "skill" || i.type === "system")
    .sort((a, b) => Number(b.scope === "me") - Number(a.scope === "me") || Number(!!a.starter) - Number(!!b.starter) || a.title.localeCompare(b.title))
    .slice(0, 5);
  const formulaLine = (f: Item) => {
    const shape = f.formula?.sections.length ? f.formula.sections.join(" → ") : lines(f.body, 4).join(" → ");
    return `${f.title}: ${shape}${f.starter ? " (starter)" : ""}`;
  };
  add("formulas", "Formulas", formulas.map((f) => f.title).join(" · "), formulas.map(formulaLine),
    keyed((k) => k === "formulas" || k === "templates" || k.startsWith("formula:")));

  // Voice: the voice standards (team and personal), as defaults.
  const voice = items.filter((i) => i.type === "profile_section" && (i.area === "voice" || (!i.area && /\b(voice|tone|style)\b/i.test(i.title))));
  const voiceLines = voice.flatMap((v) => (v.rules?.length ? v.rules.map((r) => r.text) : lines(v.body, 6))).slice(0, 8);
  add("voice", "Voice", voiceLines[0] ?? "", voiceLines, keyed((k) => k === "voice" || k === "standards"));

  // Segments: the active axes, why they were chosen, and the groups with their accounts.
  const seg = segmentsOf(ws);
  const axes = axesOf(ws);
  const name = (id: string) => axes.find((a) => a.id === id)?.name ?? id;
  const accounts = ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && !/^Open pipeline/i.test(a.brief));
  const buckets = bucketAccounts(accounts, GROUP).filter((b) => b.label !== "Ungrouped");
  const groupLines = buckets.map((b) => {
    const defining = axes
      .map((ax) => {
        const vals = b.accounts.map((a) => a.signals?.[ax.id]).filter(Boolean) as string[];
        const top = [...new Set(vals)].map((v) => [v, vals.filter((x) => x === v).length] as const).sort((x, y) => y[1] - x[1])[0];
        return top && top[1] >= Math.max(1, Math.ceil(b.accounts.length / 2)) ? `${ax.name.toLowerCase()} ${top[0]}` : "";
      })
      .filter(Boolean)
      .slice(0, 3);
    return `${b.label} (${b.accounts.length}): ${defining.join(", ") || "no shared signals yet"}`;
  });
  for (const g of seg?.groups ?? []) if (!buckets.some((b) => sameLabel(b.label, g.label))) groupLines.push(`${g.label} (0): ${Object.entries(g.when).map(([k, v]) => `${name(k).toLowerCase()} ${v}`).join(", ")}`);
  const segLines = [
    ...(seg ? [`Axes: ${seg.axes.map(name).join(", ")}${seg.from === "kit" ? " (starter kit)" : ""}`] : []),
    ...(seg?.why ? [seg.why] : []),
    ...(seg?.dropped ?? []).map((d) => `Dropped ${d.axis}: ${d.why}`),
    ...groupLines,
  ];
  if (!groupLines.length && accounts.length) segLines.push(`${accounts.length} accounts, not grouped yet.`);
  add("segments", "Segments", seg ? `${seg.axes.map(name).join(" · ")}${seg.from === "kit" ? " · starter" : ""}` : groupLines[0] ?? "", segLines, keyed((k) => k === "segments" || k === "groups"));

  // Plays: one per group.
  const plays = playsOf(ws).sort((a, b) => Number(!!a.starter) - Number(!!b.starter));
  add("plays", "Plays", plays.length === 1 ? playLine(plays[0]) : `${plays.length} groups`,
    plays.map((p) => `${playLine(p)} (${p.play!.formula})${p.starter ? " · starter" : ""}`), keyed((k) => k === "plays" || k.startsWith("play:")));

  // Conflicts: playbook vs what was sent. The user picks; Persona never does.
  const conflicts = (ws.config.conflicts ?? []).map((c) => ({ id: c.id, topic: c.topic, a: c.a.text, b: c.b.text, chosen: c.chosen }));

  return {
    kind: "profile", user, vault, parts, label: accountLabel(ws),
    ...(conflicts.length ? { conflicts } : {}),
    max_corrections: MAX_CORRECTIONS,
    empty: parts.length || conflicts.length ? undefined : 'Nothing learned yet. Share a few past deliverables in chat and say "learn how I work" (or run the persona-setup prompt).',
  };
}

export function profileText(p: ProfileData): string {
  const out: string[] = [`Persona card · what Persona learned about ${p.user}`, "", CARD_NOTE, "", "--- plain-text version ---"];
  if (!p.parts.length && !p.conflicts?.length) out.push("", p.empty ?? "Nothing learned yet.");
  for (const part of p.parts) {
    out.push("", `${part.label.toUpperCase()}${part.summary ? `: ${part.summary}` : ""}`, ...part.lines.map((l) => `- ${l}`));
    for (const c of part.corrections) out.push(`- Correction: ${c}`);
  }
  if (p.conflicts?.length) {
    out.push("", "CONFLICTS: which wins?");
    p.conflicts.forEach((c, i) => out.push(`${i + 1}. ${c.topic}: (a) "${c.a}" or (b) "${c.b}"${c.chosen ? ` · chosen: ${c.chosen}` : ""}`));
  }
  out.push("", "--- how to act on replies ---",
    `If the user corrects a part (up to ${p.max_corrections ?? MAX_CORRECTIONS}), call correct_profile(part, label, text) with the part key: it becomes a lesson and overrides what was extracted.`);
  if (p.conflicts?.length) out.push('For a conflict, call correct_profile(part "conflict:<id>", text = the winning side, exactly as written).');
  out.push(`Part keys: ${[...p.parts.map((x) => `${x.key} = ${x.label}`), ...(p.conflicts ?? []).map((c) => `conflict:${c.id} = ${c.topic}`)].join("; ") || "none"}`);
  return out.join("\n");
}

export function partLabel(p: ProfileData, key: string): string | undefined {
  return p.parts.find((x) => x.key === key)?.label;
}
