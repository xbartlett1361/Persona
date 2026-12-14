// Persona cards (MCP Apps): the HTML resources, what each card shows, and the
// plain-text version every card tool also returns (so nothing depends on the
// card rendering).
import { CARD_JS, CARD_CSS } from "./cards-html.generated";
import type { Workspace, Item, Run, Review } from "./types";
import { axesOf } from "./accounts";
import { bucketAccounts, GROUP } from "./grouping-shared";
import { TASK_TYPES } from "./routing";
import type { ReviewData, ProfileData, ProfilePart, FileProposal, SaveData } from "../cards/card";
import { FIXED, parseDestination, destinationLabel } from "./files-shared";
import { canSeeAccount } from "./context";
import { receipt as receiptFor } from "./brain";
import { checkRun, missesLine, fixPrompt } from "./check";
import { repeatedInstructions } from "./learn";
import { playLine } from "./model";

export type { ReviewData, ProfileData, ProfilePart, SaveData };

export const CARD = {
  review: "ui://persona/review.html",
  profile: "ui://persona/profile.html",
  save: "ui://persona/save.html",
} as const;
export type CardKind = keyof typeof CARD;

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
  rationale?: { account_type: string; matched_past_work?: string; rules_applied: string[]; play?: string };
  taste_points?: string[];
  next_prompts?: string[];
  proposed_lessons?: { text: string; suggested_scope: "me" | "team" | "account"; why?: string }[];
  automation_ideas?: { title: string; what_it_saves: string; setup_questions: string[] }[];
  draft?: string;
  fixed?: boolean;
  lesson_misses?: { lesson: string; why?: string }[];
  file_proposals?: { file_id: string; destination: string; summary?: string; why?: string }[];
};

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
  const misses = lessonsOnly ? [] : checkRun(ws, run, input.draft?.trim() || run?.output, input.lesson_misses);
  return {
    kind: "review",
    run_id: input.run_id,
    ...(rec?.text ? { receipt: rec.text } : {}),
    ...(misses.length ? { misses, misses_line: missesLine(misses), fix: fixPrompt(input.run_id, misses) } : {}),
    vault,
    account: name ? { name, url: acct ? vaultUrl(vault, `?account=${encodeURIComponent(acct.slug)}`) : undefined } : undefined,
    task_types: taskTypes,
    rationale: input.rationale
      ? {
          account_type: input.rationale.account_type,
          matched_past_work: input.rationale.matched_past_work,
          matched: run?.matched ? { name: run.matched.name, url: vaultUrl(vault, `?account=${encodeURIComponent(run.matched.slug)}`) } : undefined,
          rules_applied: input.rationale.rules_applied ?? [],
          play: input.rationale.play?.trim() || runPlay(ws, run),
        }
      : undefined,
    taste_points: input.taste_points ?? [],
    next_prompts: input.next_prompts ?? [],
    lessons: (input.proposed_lessons ?? []).filter((l) => l.text.trim()),
    automations: [...repeatIdea(ws, run), ...(input.automation_ideas ?? [])].slice(0, 3),
    lessons_only: lessonsOnly,
    ...(input.file_proposals?.length ? { files: fileProposals(ws, input), places: placesFor(ws, user) } : {}),
  };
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
  ];
  if (d.misses?.length) out.push("", "BREAKS A LESSON", ...d.misses.map((m) => `- ${m.title} (now: ${m.why})`), 'If the user replies "fix": revise the draft to follow these, then call review_output again with fixed: true and the new draft.');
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
  if (d.lessons.length) {
    out.push("", d.lessons_only ? (d.files?.length ? "LESSONS FROM YOUR INBOX" : "NEW LESSONS FROM YOUR CORRECTION") : "LESSONS", 'Reply with the number and Me, Team or Skip (e.g. "1 me, 2 team").');
    d.lessons.forEach((l, i) => out.push(`${i + 1}. ${l.text} (suggested: ${l.suggested_scope === "account" ? `team, ${d.account?.name ?? "this account"} only` : l.suggested_scope})${l.why ? ` Why: ${l.why}` : ""}`));
  }
  if (d.automations.length && !d.lessons_only) {
    out.push("", "YOUR 30%", 'Reply "build A for me", "build A for team" or "skip A".');
    d.automations.forEach((a, i) => out.push(`${LETTERS[i]}. ${a.title}. Saves: ${a.what_it_saves}`, `   Setup questions: ${a.setup_questions.join(" / ") || "none"}`));
  }
  out.push(
    "",
    "--- how to act on replies ---",
    `Me / Team → save_lesson(rule, scope "me" or "team", run_id "${d.run_id}"; for a lesson suggested for this account, add client).`,
    "Skip → nothing. Build → ask its setup questions, then create_skill(title, scope, task_types, body_markdown with the answers, run_id).",
    ...(d.files?.length ? ["File → file_to(file_id, destination, summary). Skip a file → leave it in the Inbox."] : []),
    "Never ask about lessons or automations as separate chat questions: they live in this card.",
  );
  return out.join("\n");
}

// ---------- show_learned_profile ----------

const strip = (s: string) => s.replace(/^#+\s*/gm, "").trim();
const lines = (body: string, max = 8) =>
  body.split("\n").map((l) => l.replace(/^\s*[-*•]\s*|^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).map(strip).filter(Boolean).slice(0, max);

const PART_PREFIX = "Correction to profile part ";
export const correctionBody = (key: string, label: string) => `${PART_PREFIX}${key} (${label}).`;

function correctionsFor(ws: Workspace, user: string, key: string): string[] {
  return ws.items
    .filter((i) => i.type === "lesson" && i.owner === user && i.body.startsWith(`${PART_PREFIX}${key} (`) && i.status !== "retired")
    .map((i) => i.title);
}

const visibleTo = (ws: Workspace, user: string) => (i: Item) =>
  (!i.sample || ws.config.demoMode) && i.status !== "retired" && i.status !== "pending" && (i.scope === "team" || (i.scope === "me" && i.owner === user));

export function learnedProfile(ws: Workspace, user: string, vault?: string): ProfileData {
  const see = visibleTo(ws, user);
  const items = ws.items.filter(see);
  const parts: ProfilePart[] = [];
  const add = (key: string, label: string, ls: string[], heading?: string) => {
    if (ls.length) parts.push({ key, label, heading, lines: ls, corrections: correctionsFor(ws, user, key) });
  };

  // Deliverable formulas: one per skill/system, personal first.
  const formulas = items
    .filter((i) => i.type === "skill" || i.type === "system")
    .sort((a, b) => Number(b.scope === "me") - Number(a.scope === "me") || a.title.localeCompare(b.title));
  for (const f of formulas.slice(0, 8)) {
    const types = (f.tasks ?? []).map((t) => TASK_TYPES[t]?.label ?? t).join(", ");
    add(`formula:${f.id}`, f.title, lines(f.body, 6), [f.scope === "me" ? "yours" : "team", types].filter(Boolean).join(" · "));
  }
  const templates = items.find((i) => i.scope === "me" && /^templates/i.test(i.title));
  if (templates && !formulas.length) add("templates", "Templates and structures", lines(templates.body, 8));

  const voice = items.filter((i) => i.type === "profile_section" && /\b(voice|tone|style)\b/i.test(i.title));
  add("voice", "Voice", voice.flatMap((v) => lines(v.body, 6)).slice(0, 8), voice.map((v) => (v.scope === "me" ? "yours" : "team")).join(" + "));

  const research = items.filter((i) => i.type === "profile_section" && /\bresearch\b/i.test(i.title));
  add("research", "Research method", research.flatMap((r) => lines(r.body, 6)).slice(0, 8));

  // Client groups with their defining signals.
  const accounts = ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && !/^Open pipeline/i.test(a.brief));
  const axes = axesOf(ws);
  const groups = bucketAccounts(accounts, GROUP).filter((b) => b.label !== "Ungrouped");
  const groupLines = groups.map((b) => {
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
  if (!groupLines.length && accounts.length) groupLines.push(`${accounts.length} accounts, not grouped yet. With 3 or more, the vault suggests groups.`);
  add("groups", "Client groups", groupLines);

  const pipeline = ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && /^Open pipeline/i.test(a.brief));
  add("pipeline", "Open pipeline", pipeline.map((a) => `${a.name}: ${a.brief.replace(/^Open pipeline\.\s*/i, "")}`));

  return {
    kind: "profile", user, vault, parts,
    empty: parts.length ? undefined : 'Nothing learned yet. Share a few past deliverables in chat and say "learn how I work" (or run the persona-setup prompt).',
  };
}

export function profileText(p: ProfileData): string {
  const out: string[] = [`Persona card · what Persona learned about ${p.user}`, "", CARD_NOTE, "", "--- plain-text version ---"];
  if (!p.parts.length) out.push("", p.empty ?? "Nothing learned yet.");
  for (const part of p.parts) {
    out.push("", `${part.label.toUpperCase()}${part.heading ? ` (${part.heading})` : ""}`, ...part.lines.map((l) => `- ${l}`));
    for (const c of part.corrections) out.push(`- Correction: ${c}`);
  }
  out.push("", "--- how to act on replies ---", 'If the user corrects a part, call correct_profile(part, label, text) with the part key, or save_lesson(scope "me").');
  out.push(`Part keys: ${p.parts.map((x) => `${x.key} = ${x.label}`).join("; ") || "none"}`);
  return out.join("\n");
}

export function partLabel(p: ProfileData, key: string): string | undefined {
  return p.parts.find((x) => x.key === key)?.label;
}
