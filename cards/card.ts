// The Persona cards that render inside the chat (MCP Apps). One script serves
// both cards; <body data-card="review|profile"> picks which. It talks to the
// chat app through the official MCP Apps bridge (App from ext-apps) and saves
// by calling Persona's own tools (save, system).
// Bundled into lib/cards-html.generated.ts by scripts/build-cards.mjs.
import { App, applyDocumentTheme, applyHostStyleVariables, applyHostFonts } from "@modelcontextprotocol/ext-apps";

import type { RuleSpec } from "../lib/types";
type Lesson = { text: string; suggested_scope: "me" | "team" | "account"; why?: string; spec?: RuleSpec; fold?: string }; // spec: the hidden rule spec, passed back to save (what "lesson"); fold: the one-line System diff when it can update the run's System
// v8: a System explains itself: what you get every time, when it runs, and how, in numbered steps.
export type SystemStep = { key: string; label: string; line: string; items: string[] };
export type SystemPreview = { outcome: string; when: string; steps: SystemStep[]; foot?: string };
export type SystemSuggestion = { task_type: string; label: string; line: string; reason?: string; preview: SystemPreview };
type Idea = { title: string; what_it_saves: string; setup_questions: string[]; body?: string };
export type FileProposal = { file_id: string; filename: string; destination: string; label: string; summary?: string; why?: string };
export type ReviewData = {
  kind: "review";
  run_id: string;
  vault?: string;
  account?: { name: string; url?: string };
  task_types: string[];
  rationale?: { account_type: string; matched_past_work?: string; matched?: { name: string; url?: string }; rules_applied: string[]; play?: string };
  taste_points: string[];
  next_prompts: string[];
  lessons: Lesson[];
  automations: Idea[];
  lessons_only: boolean;
  receipt?: string; // "Applied 4 team lessons · avoided 2 past corrections." (absent when nothing applied)
  misses?: { id: string; title: string; why: string }[]; // lessons this draft breaks (pre-send check)
  misses_line?: string; // "Breaks 1 lesson: price on page 1. Fix?"
  questions?: string[]; // judgment checks, for the AI (not shown on the card)
  rejected?: { text: string; why: string }[]; // proposed lessons whose spec failed: shown as "Needs a fix", the rest of the card still works
  fix?: string; // what Fix asks the AI to do
  files?: FileProposal[]; // holding-space files the AI proposes to file (Process my notes)
  places?: { id: string; label: string }[]; // where a file can go
  system?: { id: string; name: string; version: number }; // the System this run used: lessons can update it
  suggestions?: SystemSuggestion[]; // "Make this a system?" (only for the job just done)
  work?: { tier: "one_off" | "lessons" | "system"; line: string }; // v8: the work ladder's verdict on this job
  process_nudge?: string; // for the AI: send the process trace (not shown)
  note?: string; // shown when there's nothing else to review
  batch?: { template: true; size?: number }; // a template ([First], [Company]) checked once: "Template · sent to 20"
  overlap?: { line: string; reused: string[]; opener: boolean; max: number; fix?: string }; // v9: lines this draft repeats from past drafts; fix: what Fix asks the AI
  asked?: number; // v9: questions asked before drafting (answered on this run)
  handoff?: boolean; // v9: this run left a handoff for the next job on the account
  decisions?: { choice: string; over?: string; because: string }[]; // v9: the choices that shaped the draft
};
// dry_run_system / migrate_playbook: the preview, the dry run and one Save.
export type SystemCardData = {
  kind: "system"; vault?: string;
  drafts: { draft_id: string; name: string; version: number; scope: string; preview: SystemPreview; dry: { account: string; lines: string[]; needs: string[]; counts: string } }[];
  migration?: { sections: number; rules: number; lost: number };
  saved?: boolean;
};
// system_interview: one question at a time, at most 5.
export type InterviewData = { kind: "interview"; name: string; questions: { q: string; why?: string; options?: string[] }[] };
export type ProfilePart = { key: string; label: string; summary?: string; heading?: string; lines: string[]; corrections: string[] };
export type ProfileConflict = { id: string; topic: string; a: string; b: string; chosen?: "a" | "b" };
export type ProfileData = {
  kind: "profile"; user: string; vault?: string; parts: ProfilePart[]; empty?: string;
  conflicts?: ProfileConflict[]; label?: string; max_corrections?: number;
};
export type SaveData = {
  kind: "save";
  user: string;
  vault?: string;
  endpoint?: string; // Persona's /api/capture/file
  token: string; // write-only upload token, 30 minutes
  expires: string;
  places: { id: string; label: string }[];
  suggested: string;
  note?: string;
  max: number; // bytes per file from here
};
// tidy_rules: the rules whose scope changed, one line each.
export type RulesData = {
  kind: "rules"; vault?: string; saved: number; left: number;
  changed: { rule: string; before: string; after: string }[];
  rejected: { rule: string; why: string }[]; // for the AI; not shown
};
type Data = ReviewData | ProfileData | SaveData | RulesData | SystemCardData | InterviewData;

const READ_ONLY = "Saving isn't available in this app. Open the vault to save.";
const root = document.getElementById("root")!;
const app = new App({ name: "Persona card", version: "1.0.0" }, {}, { autoResize: true });
let canCall = true;
let rendered = false;

// ---------- tiny DOM helpers ----------
type Attrs = Record<string, string | ((e: Event) => void) | undefined>;
function h(tag: string, attrs: Attrs = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined) continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
    else el.setAttribute(k, v);
  }
  for (const k of kids) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
}
const section = (title: string, ...kids: (Node | null | false)[]) => h("section", {}, h("h3", {}, title), ...kids);

function open(url?: string) {
  if (!url) return;
  app.openLink({ url }).catch(() => window.open(url, "_blank"));
}

async function copy(text: string, btn: HTMLElement) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const ta = h("textarea", {}) as HTMLTextAreaElement;
    ta.value = text; document.body.append(ta); ta.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
  }
  btn.textContent = ok ? "Copied" : "Select and copy";
  setTimeout(() => (btn.textContent = "Copy"), 1600);
}

// Calls one of Persona's tools through the chat app. Returns the tool's text,
// or throws with a message the user can act on.
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  if (!canCall) throw new Error("This chat app can't save from cards. Reply in chat instead (for example \"1 me\"), or open the vault.");
  const r = await app.callServerTool({ name, arguments: args });
  const text = (r.content ?? []).map((c) => ("text" in c ? c.text : "")).join("\n").trim();
  if (r.isError || /^Persona couldn't/.test(text)) throw new Error(text || "That didn't save. Try again, or open the vault.");
  if (text === READ_ONLY) throw new Error(READ_ONLY);
  return text;
}

// Let the AI know what the user chose in the card (best effort: not every app supports it).
const choices: string[] = [];
function tell(choice: string) {
  choices.push(choice);
  app.updateModelContext({ content: [{ type: "text", text: `In the Persona card the user chose:\n${choices.map((c) => `- ${c}`).join("\n")}\nDon't ask about these again.` }] }).catch(() => {});
}

function flash(row: HTMLElement) {
  row.classList.remove("glow"); void row.offsetWidth; row.classList.add("glow");
}

// ---------- review card ----------
// v9: three lines by default. The head (what it is, one status line), then at most two lines: what to fix first
// (lessons it breaks, lines reused from past drafts), then the top thing to save. Everything else sits under
// one "More" fold that says what's inside.
const VISIBLE = 2;
const btn = (label: string, onclick: () => void, cls = "") => h("button", { type: "button", class: cls, onclick }, label) as HTMLButtonElement;
const lock = (el: HTMLElement, on: boolean) => el.querySelectorAll("button,select,input").forEach((b) => ((b as HTMLButtonElement).disabled = on));

function skipped(row: HTMLElement, actions: HTMLElement, status: HTMLElement, what: string) {
  row.classList.add("dim"); actions.remove(); status.textContent = "Skipped"; tell(what);
}

// A proposed lesson whose spec didn't pass: shown, never saveable, with the reason. The AI resends it fixed.
function fixRow(r: { text: string; why: string }, n: number): HTMLElement {
  return h("div", { class: "row needs-fix", "data-needs-fix": String(n) },
    h("div", { class: "main" }, h("div", { class: "text" }, r.text), h("div", { class: "fix-why" }, h("b", {}, "Needs a fix"), ` · ${r.why.split("; ")[0]}`)));
}

function lessonRow(d: ReviewData, l: Lesson, n: number): HTMLElement {
  const status = h("div", { class: "status" });
  const forAccount = l.suggested_scope === "account" && d.account ? d.account.name : undefined;
  const sys = l.fold && d.system ? d.system : undefined;
  const actions = h("div", { class: "actions" },
    ...(sys ? [btn("Update", () => void fold(), "suggested")] : []),
    btn("Me", () => save("me"), l.suggested_scope === "me" && !sys ? "suggested" : ""),
    ...(sys ? [] : [btn(forAccount ?? "Team", () => save("team"), l.suggested_scope !== "me" ? "suggested" : "")]),
    btn("Skip", () => skipped(row, actions, status, `skipped lesson ${n}: "${l.text}"`), "ghost"),
  );
  // A correction on a run that used a System proposes a System update: one-line diff, version bump.
  async function fold() {
    lock(actions, true);
    status.textContent = "…";
    try {
      await call("system", { what: "update",  system_id: sys!.id, rule: l.text, run_id: d.run_id, ...(l.spec ? { spec: l.spec } : {}) });
      actions.remove();
      status.replaceChildren(h("span", { class: "ok" }, `✓ ${sys!.name} v${sys!.version + 1}`));
      row.classList.add("done"); flash(row);
      tell(`updated the System ${sys!.name} to v${sys!.version + 1}: ${l.fold}`);
    } catch (e) {
      lock(actions, false);
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    }
  }
  const row = h("div", { class: "row", "data-lesson": String(n), title: sys ? `${l.fold}` : l.why ?? "" },
    h("div", { class: "main" }, h("div", { class: "text" }, l.text)), actions, status);
  async function save(scope: "me" | "team") {
    lock(actions, true);
    status.textContent = "…";
    try {
      await call("save", { what: "lesson",  rule: l.text, scope, run_id: d.run_id, ...(scope === "team" && forAccount ? { client: forAccount } : {}), ...(l.spec ? { spec: l.spec } : {}) });
      actions.remove();
      status.replaceChildren(h("span", { class: "ok" }, `✓ ${scope === "me" ? "Me" : forAccount ?? "Team"}`));
      row.classList.add("done"); flash(row);
      tell(`saved lesson ${n} for ${scope === "me" ? "themselves" : forAccount ? `the team, ${forAccount} only` : "the team"}: "${l.text}"`);
    } catch (e) {
      lock(actions, false);
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    }
  }
  return row;
}

function ideaRow(d: ReviewData, idea: Idea, n: number): HTMLElement {
  const status = h("div", { class: "status" });
  const form = h("div", { class: "setup", hidden: "" });
  const actions = h("div", { class: "actions" },
    btn("Build", () => build()),
    btn("Skip", () => { form.remove(); skipped(row, actions, status, `skipped automation "${idea.title}"`); }, "ghost"),
  );
  const row = h("div", { class: "row", "data-idea": String(n), title: idea.what_it_saves },
    h("div", { class: "main" }, h("div", { class: "text" }, idea.title)), actions, form, status);
  function build() {
    form.replaceChildren(
      ...idea.setup_questions.map((q, i) => h("label", {}, h("span", {}, q), h("input", { "data-q": String(i) }))),
      h("div", { class: "actions" }, btn("Me", () => submit("me")), btn("Team", () => submit("team"))),
    );
    form.hidden = false;
    actions.hidden = true;
    (form.querySelector("input") as HTMLInputElement | null)?.focus();
  }
  async function submit(scope: "me" | "team") {
    const answers = idea.setup_questions.map((q, i) => ({ question: q, answer: (form.querySelector(`input[data-q="${i}"]`) as HTMLInputElement).value.trim() }));
    const body = idea.body ?? [
      `What it saves: ${idea.what_it_saves}`,
      "",
      "## Setup",
      ...answers.map((a) => `- ${a.question} ${a.answer || "(not answered yet: ask the user the first time)"}`),
    ].join("\n");
    status.textContent = "…";
    lock(form, true);
    try {
      await call("save", { what: "skill",  title: idea.title, scope, task_types: d.task_types, body_markdown: body, answers, run_id: d.run_id });
      actions.remove(); form.remove();
      status.replaceChildren(h("span", { class: "ok" }, `✓ Skill · ${scope === "me" ? "Me" : "Team"}`));
      row.classList.add("done"); flash(row);
      tell(`added the skill "${idea.title}" for ${scope === "me" ? "themselves" : "the team"}`);
    } catch (e) {
      lock(form, false);
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    }
  }
  return row;
}

function fileRow(d: ReviewData, p: FileProposal, n: number): HTMLElement {
  const status = h("div", { class: "status" });
  const select = h("select", { "aria-label": `Where ${p.filename} goes` }, ...(d.places ?? [{ id: p.destination, label: p.label }]).map((o) => {
    const opt = h("option", { value: o.id }, o.label) as HTMLOptionElement;
    if (o.id === p.destination) opt.selected = true;
    return opt;
  })) as HTMLSelectElement;
  const actions = h("div", { class: "actions" },
    select,
    btn("File", () => void fileIt()),
    btn("Skip", () => skipped(row, actions, status, `left ${p.filename} in the Inbox`), "ghost"),
  );
  const row = h("div", { class: "row", "data-file": String(n), title: [p.summary, p.why].filter(Boolean).join(" · ") },
    h("div", { class: "main" }, h("div", { class: "text" }, p.filename)), actions, status);
  async function fileIt() {
    const label = select.options[select.selectedIndex]?.text ?? select.value;
    lock(actions, true);
    status.textContent = "…";
    try {
      await call("save", { what: "move_file",  file_id: p.file_id, destination: select.value, summary: p.summary });
      actions.remove();
      status.replaceChildren(h("span", { class: "ok" }, `✓ ${label}`));
      row.classList.add("done"); flash(row);
      tell(`filed ${p.filename} in ${label}`);
    } catch (e) {
      lock(actions, false);
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    }
  }
  return row;
}

// "Breaks 1 lesson: price on page 1. Fix?" Fix asks the AI (as a chat message) to revise the draft.
// A line to fix before sending, with one Fix button that asks the AI in chat (copies the ask if the app won't).
function alertRow(line: string, ask: string, what: string, attrs: Attrs, title?: string): HTMLElement {
  const status = h("div", { class: "status" });
  const fix = btn("Fix", async () => {
    fix.disabled = true;
    try {
      const r = await app.sendMessage({ role: "user", content: [{ type: "text", text: ask }] });
      if (r?.isError) throw new Error("refused");
      status.replaceChildren(h("span", { class: "ok" }, "✓ Asked"));
      tell(`tapped Fix on ${what}`);
    } catch {
      await navigator.clipboard?.writeText(ask).catch(() => {});
      status.replaceChildren(h("span", { class: "err" }, "Copied. Paste in chat."));
      fix.disabled = false;
    }
  }, "primary");
  fix.setAttribute("data-fix", "");
  return h("div", { class: "row misses", ...attrs, ...(title ? { title } : {}) },
    h("div", { class: "main" }, h("div", { class: "text" }, line)),
    h("div", { class: "actions" }, fix), status);
}
function missesBox(d: ReviewData): HTMLElement | null {
  if (!d.misses?.length || !d.fix) return null;
  return alertRow((d.misses_line ?? "").replace(/ Fix\?$/, ""), d.fix, "the lessons this draft breaks", { "data-misses": String(d.misses.length) }, d.misses.map((m) => `${m.title}: ${m.why}`).join("\n"));
}
// v9: lines this draft repeats from the user's past drafts.
function overlapBox(d: ReviewData): HTMLElement | null {
  if (!d.overlap?.fix) return null;
  return alertRow(`Sounds reused: ${d.overlap.line}`, d.overlap.fix, "the lines reused from a past draft", { "data-overlap": String(d.overlap.reused.length) }, d.overlap.reused.join("\n"));
}
// v9: the choices that shaped the draft (the why-log), inside More.
function decisionsBlock(d: ReviewData): HTMLElement | null {
  if (d.lessons_only || !d.decisions?.length) return null;
  return h("section", { "data-decisions": "" }, h("h3", {}, "Decided"),
    h("ul", { class: "rules" }, ...d.decisions.map((x) => h("li", {}, `${x.choice}${x.over ? ` over ${x.over}` : ""}${x.because ? `: ${x.because}` : ""}`))));
}

// The head: what this was (System, account or kind of task), then one status line.
const kindLabel = (t?: string) => (t ? (t.charAt(0).toUpperCase() + t.slice(1)).replace(/_/g, " ") : "Draft");
// The bar on every card: the logo and the wordmark (they open the vault), then what this card is.
function brand(vault: string | undefined, right?: string | Node | null): HTMLElement {
  const lock = h("span", { class: "lockup" }, h("span", { class: "logo", "aria-hidden": "true" }), h("span", { class: "word" }, "persona"));
  const left = vault
    ? h("button", { type: "button", class: "lockup-link", title: "Open vault", "aria-label": "Open the Persona vault", onclick: () => open(vault) }, lock, h("span", { class: "go", "aria-hidden": "true" }, "↗"))
    : lock;
  return h("div", { class: "bar" }, left, right ? h("span", { class: "eyebrow" }, right) : null);
}
function reviewHead(d: ReviewData, misses: boolean): HTMLElement {
  const kind = kindLabel(d.task_types.find((t) => t !== "unclear"));
  const title = d.system?.name ?? d.account?.name ?? kind;
  const eyebrow = [d.lessons_only ? "Lessons" : "Review", title === kind ? "" : kind, d.system && d.account ? d.account.name : "", d.work?.tier === "one_off" ? "One-off" : ""].filter(Boolean).join(" · ");
  const batch = d.batch ? `Template${d.batch.size ? ` · sent to ${d.batch.size}` : ""}` : "";
  // The receipt without the System part: the title already says which System.
  const receipt = (d.receipt ?? "").split(" · ").filter((x) => !/^System: /.test(x)).join(" · ").replace(/\.$/, "");
  const status = misses ? receipt : [d.note ?? (d.lessons_only ? "" : "Nothing breaks"), receipt, d.handoff ? "Handoff saved" : ""].filter(Boolean).join(" · ");
  return h("header", { class: "head" },
    brand(d.vault, eyebrow),
    h("div", { class: "title" }, h("h2", {}, title), d.system ? h("span", { class: "ver" }, `v${d.system.version}`) : null),
    batch ? h("p", { class: "batch", "data-batch": "" }, batch) : null,
    status ? h("p", { class: "receipt tone-mem", "data-receipt": "" }, misses ? null : h("span", { class: "tick" }, "✓"), h("span", {}, status)) : null,
  );
}

// Your call: the places the user's taste decides, always visible (short).
function callsBlock(d: ReviewData): HTMLElement | null {
  if (d.lessons_only || !d.taste_points.length) return null;
  return h("section", { "data-calls": "" }, h("h3", {}, "Your call"), h("div", { class: "calls" }, ...d.taste_points.map((x) => h("div", { class: "call" }, x))));
}

// Next: one tap sends the prompt as the user's next message (copies it if the app won't).
function nextBlock(d: ReviewData): HTMLElement | null {
  if (d.lessons_only || !d.next_prompts.length) return null;
  return h("section", { "data-next": "" }, h("h3", {}, "Next"),
    h("div", { class: "chips" }, ...d.next_prompts.map((p) => {
      const go = h("span", { class: "p-go" }, "Ask ↗");
      const b = h("button", { type: "button", class: "prompt" }, h("span", { class: "p-text" }, p), go) as HTMLButtonElement;
      b.addEventListener("click", async () => {
        try {
          const r = await app.sendMessage({ role: "user", content: [{ type: "text", text: p }] });
          if (r?.isError) throw new Error("refused");
          go.textContent = "Sent ✓"; b.classList.add("sent");
        } catch {
          await navigator.clipboard?.writeText(p).catch(() => {});
          go.textContent = "Copied ✓"; b.classList.add("sent");
        }
      });
      return b;
    })));
}

// Details, folded: why it looks like this (account, matched work, play) and the rules it followed.
function whyFold(d: ReviewData): HTMLElement | null {
  const r = d.rationale;
  if (!r || d.lessons_only) return null;
  const none = (x?: string) => !x || /^(none|n\/a|–|-|no account)\.?$/i.test(x.trim());
  const short = (x: string) => x.length <= 32;
  const tags = [
    !none(r.account_type) && short(r.account_type) ? h("span", { class: "tag" }, r.account_type) : null,
    r.matched ? h("button", { type: "button", class: "tag link", onclick: () => open(r.matched?.url) }, `Like ${r.matched.name}`)
      : !none(r.matched_past_work) ? h("span", { class: "tag" }, r.matched_past_work!) : null,
    r.play ? h("span", { class: "tag", "data-play": "" }, r.play) : null,
  ].filter(Boolean) as HTMLElement[];
  const n = r.rules_applied.length;
  return h("details", { class: "fold", "data-why": "" },
    h("summary", {}, "Why it looks like this", n ? h("span", { class: "count" }, `· ${n} rule${n === 1 ? "" : "s"}`) : null),
    !none(r.account_type) && !short(r.account_type) ? h("p", { class: "why-text" }, r.account_type) : null,
    tags.length ? h("div", { class: "tags" }, ...tags) : null,
    n ? h("ul", { class: "rules" }, ...r.rules_applied.map((x) => h("li", {}, x))) : null,
  );
}

// ---------- Systems (v7) ----------
// How a System works, high level then step by step: the outcome you get every time, when it runs, then
// numbered steps (You give · It researches · It decides · It writes · You add · It checks), each opening on tap.
function explainBlock(p: SystemPreview, steps = true): HTMLElement {
  const step = (x: SystemStep, i: number) => {
    const head = [h("span", { class: "n" }, String(i + 1)), h("span", { class: "s-label" }, x.label), h("span", { class: "s-line" }, x.line)];
    const more = x.items.length > 1 || (x.items.length === 1 && x.items[0] !== x.line);
    return h("li", { "data-step": x.key, class: x.key === "give" || x.key === "add" ? "you" : "it" },
      more ? h("details", { class: "fold step" }, h("summary", {}, ...head), h("ul", {}, ...x.items.map((t) => h("li", {}, t))))
        : h("div", { class: "step" }, ...head));
  };
  return h("div", { class: "explain", "data-explain": "" },
    h("p", { class: "outcome", "data-outcome": "" }, p.outcome),
    h("p", { class: "when" }, p.when, p.foot ? h("span", { class: "foot" }, ` · ${p.foot}`) : null),
    steps ? h("ol", { class: "steps" }, ...p.steps.map(step)) : null);
}

function suggestionRow(d: ReviewData, s: SystemSuggestion, n: number): HTMLElement {
  const status = h("div", { class: "status" });
  const prev = explainBlock(s.preview);
  prev.hidden = true;
  const previewBtn = btn("Preview", () => { prev.hidden = !prev.hidden; previewBtn.textContent = prev.hidden ? "Preview" : "Hide"; });
  const actions = h("div", { class: "actions" },
    previewBtn,
    btn("Build", () => void build(), "primary"),
    btn("Skip", () => void skip(), "ghost"),
  );
  const row = h("div", { class: "row suggest", "data-suggest": s.task_type },
    h("div", { class: "main" }, h("div", { class: "text" }, s.line), s.reason ? h("div", { class: "sub-line", "data-reason": "" }, s.reason) : null), actions, prev, status);
  const ask = `Make my ${s.label.toLowerCase()} work a Persona System (task type ${s.task_type}). Follow persona-build-system: call system (what "inputs") first.`;
  async function build() {
    lock(actions, true);
    try {
      const r = await app.sendMessage({ role: "user", content: [{ type: "text", text: ask }] });
      if (r?.isError) throw new Error("refused");
      actions.remove(); prev.remove();
      status.replaceChildren(h("span", { class: "ok" }, "✓ Building"));
      tell(`asked to build a System for ${s.label}`);
    } catch {
      await navigator.clipboard?.writeText(ask).catch(() => {});
      lock(actions, false);
      status.replaceChildren(h("span", { class: "err" }, "Copied. Paste in chat."));
    }
  }
  async function skip() {
    lock(actions, true);
    try {
      await call("system", { what: "skip",  task_type: s.task_type });
      skipped(row, actions, status, `skipped the System suggestion for ${s.label}`);
      prev.remove();
    } catch (e) {
      lock(actions, false);
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    }
  }
  return row;
}

// dry_run_system: the preview and the dry run, one Save. migrate_playbook: one line, the Systems under All, one Approve.
// The head every System card shares: eyebrow, serif name, version chip.
function sysHead(vault: string | undefined, eyebrow: string, name: string, version?: number): HTMLElement {
  return h("header", { class: "head" }, brand(vault, eyebrow),
    h("div", { class: "title" }, h("h2", {}, name), version ? h("span", { class: "ver" }, `v${version}`) : null));
}
function systemCard(d: SystemCardData) {
  const status = h("div", { class: "status" });
  const ids = d.drafts.map((x) => x.draft_id);
  const label = d.migration ? "Approve" : "Save";
  const save = btn(label, async () => {
    save.disabled = true; status.textContent = "…";
    try {
      if (d.migration) await call("system", { what: "approve",  draft_ids: ids });
      else await call("system", { what: "save",  draft_id: ids[0] });
      save.remove();
      status.replaceChildren(h("span", { class: "ok" }, d.migration ? `✓ ${ids.length} Systems` : `✓ ${d.drafts[0].name} v${d.drafts[0].version}`));
      flash(root);
      tell(d.migration ? `approved ${ids.length} Systems from the playbook` : `saved the System ${d.drafts[0].name}`);
    } catch (e) {
      const msg = (e as Error).message.replace(/^Rejected:\s*/, "");
      // A card that was replaced or already saved can't save: say why and remove the button instead of inviting a retry.
      if (/^(replaced|already saved)/i.test(msg)) {
        save.remove();
        status.replaceChildren(h("span", {}, msg.charAt(0).toUpperCase() + msg.slice(1)));
      } else {
        save.disabled = false;
        status.replaceChildren(h("span", { class: "err" }, msg));
      }
    }
  }, "primary wide");
  save.setAttribute("data-save", "");
  if (d.saved) save.hidden = true;
  const dryFold = (x: SystemCardData["drafts"][number]) => h("details", { class: "fold", "data-dry": "" },
    h("summary", {}, `Dry run · ${x.dry.counts}`),
    h("p", { class: "why" }, x.dry.account),
    h("ul", { class: "rules dry" }, ...x.dry.lines.map((l) => h("li", { "data-kind": /^Adapt/.test(l) ? "adapted" : /^Check/.test(l) ? "check" : /^Research/.test(l) ? "research" : /^(Skip|Doesn)/.test(l) ? "skip" : "applies" }, l))),
    x.dry.needs.length ? h("div", { class: "sub" }, h("h4", {}, "What I need from you"), h("ul", {}, ...x.dry.needs.map((l) => h("li", {}, l)))) : null);
  if (d.migration) {
    const m = d.migration;
    root.replaceChildren(
      sysHead(d.vault, "Playbook → Systems", "Make Systems"),
      h("p", { class: "receipt", "data-migration": "" }, h("span", { class: "tick" }, "✓"), h("span", {}, `${m.sections} sections → ${d.drafts.length} Systems · ${m.lost} rules lost`)),
      h("details", { class: "fold", "data-all": "" }, h("summary", {}, `All · ${d.drafts.length}`),
        ...d.drafts.map((x) => h("div", { class: "sys-draft" }, h("div", { class: "title small" }, h("b", {}, x.name), h("span", { class: "ver" }, `v${x.version}`)), explainBlock(x.preview), dryFold(x)))),
      save, status,
    );
    return;
  }
  const x = d.drafts[0];
  root.replaceChildren(
    sysHead(d.vault, `System · ${x.scope}`, x.name, x.version),
    explainBlock(x.preview), dryFold(x),
    save, status,
  );
}

// The builder's interview: one question at a time, a text answer or Skip, at most 5. The answers go to the chat.
function interviewCard(d: InterviewData) {
  const qs = d.questions.slice(0, 5);
  const answers: { q: string; a: string }[] = [];
  let i = 0;
  const count = h("span", { "data-count": "" });
  const eyebrow = h("div", {}, brand(undefined, h("span", {}, "Interview · ", count)), h("p", { class: "label sysname" }, d.name));
  const q = h("p", { class: "question", "data-question": "" });
  const input = h("textarea", { rows: "3", "aria-label": "Answer", placeholder: "Answer" }) as HTMLTextAreaElement;
  const status = h("div", { class: "status" });
  const next = btn("Next", () => void step(input.value.trim()), "primary");
  const skip = btn("Skip", () => void step(""), "ghost");
  const actions = h("div", { class: "actions" }, next, skip);
  // v10: a choice question shows its options as buttons (the text box stays for "something else").
  const choices = h("div", { class: "actions", "data-choices": "" });
  // Focus only after a tap: a card can't take focus on its own (the chat app blocks it).
  function show(focus = false) {
    count.textContent = `${i + 1} of ${qs.length}`;
    q.textContent = qs[i].q;
    q.title = qs[i].why ?? "";
    input.value = "";
    next.textContent = i === qs.length - 1 ? "Done" : "Next";
    choices.replaceChildren(...(qs[i].options ?? []).map((o) => btn(o, () => void step(o), "")));
    input.placeholder = qs[i].options?.length ? "Or type your own" : "Answer";
    if (focus) input.focus();
  }
  async function step(a: string) {
    answers.push({ q: qs[i].q, a });
    tell(`interview ${i + 1}: ${a ? `"${a}"` : "skipped"}`);
    if (++i < qs.length) return show(true);
    actions.remove(); choices.remove(); input.remove(); q.remove(); eyebrow.remove();
    const text = [`Interview answers for the ${d.name} System:`, ...answers.map((x, n) => `${n + 1}. ${x.q}\n   ${x.a || "(skipped: keep the why marked (guess))"}`), "Now compile the System and call dry_run_system."].join("\n");
    try {
      const r = await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
      if (r?.isError) throw new Error("refused");
      status.replaceChildren(h("span", { class: "ok" }, `✓ ${answers.filter((x) => x.a).length} answers sent`));
    } catch {
      await navigator.clipboard?.writeText(text).catch(() => {});
      status.replaceChildren(h("span", { class: "err" }, "Copied. Paste in chat."));
    }
  }
  input.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter" && !(e as KeyboardEvent).shiftKey) { e.preventDefault(); void step(input.value.trim()); } });
  root.replaceChildren(eyebrow, q, choices, input, actions, status);
  if (qs.length) show(); else root.replaceChildren(h("p", { class: "empty" }, "No questions."));
}

function review(d: ReviewData) {
  const alerts = [missesBox(d), overlapBox(d)].filter(Boolean) as HTMLElement[];
  const rows: HTMLElement[] = [
    ...(d.suggestions ?? []).map((x, i) => suggestionRow(d, x, i + 1)),
    ...(d.files ?? []).map((f, i) => fileRow(d, f, i + 1)),
    ...d.lessons.map((l, i) => lessonRow(d, l, i + 1)),
    ...(d.rejected ?? []).map((r, i) => fixRow(r, d.lessons.length + i + 1)),
    ...(d.lessons_only ? [] : d.automations.map((a, i) => ideaRow(d, a, i + 1))),
  ];
  const shownAlerts = alerts.slice(0, VISIBLE);
  const room = Math.max(0, VISIBLE - shownAlerts.length);
  const shown = rows.slice(0, room);
  const moreRows = [...alerts.slice(VISIBLE), ...rows.slice(room)];
  const extras = [callsBlock(d), nextBlock(d), decisionsBlock(d), whyFold(d)].filter(Boolean) as HTMLElement[];
  // What's under More, in words: "3 more to save · Your call · Next · Why".
  const saveWord = d.lessons.length || d.rejected?.length ? "to save" : "for you";
  const inside = [
    moreRows.length ? `${moreRows.length} more ${saveWord}` : "",
    ...extras.map((x) => (x.hasAttribute("data-calls") ? "Your call" : x.hasAttribute("data-next") ? "Next" : x.hasAttribute("data-decisions") ? "Decided" : "Why")),
  ].filter(Boolean);
  root.replaceChildren(
    reviewHead(d, alerts.length > 0),
    ...shownAlerts,
    ...(shown.length ? [h("h3", { class: d.lessons.length || d.rejected?.length || d.files?.length ? "tone-mem" : "tone-sys" }, d.lessons.length || d.rejected?.length ? "Save for next time" : "For you")] : []),
    ...shown,
    ...(inside.length ? [h("details", { class: "fold more", "data-all": "" }, h("summary", {}, "More", h("span", { class: "count" }, `· ${inside.join(" · ")}`)), ...moreRows, ...extras)] : []),
  );
}

// ---------- learned-profile card (teach-back) ----------
// One line per section; tap to open. Up to 3 corrections in all; each becomes a lesson.
function partBlock(d: ProfileData, p: ProfilePart, budget: { left: number; inputs: HTMLInputElement[] }): HTMLElement {
  const list = h("ul", {}, ...p.lines.map((x) => h("li", {}, x)));
  const fixes = h("ul", { class: "fixes" }, ...p.corrections.map((c) => h("li", {}, `Correction: ${c}`)));
  const status = h("div", { class: "status" });
  const input = h("input", { placeholder: "Correct", "aria-label": `Correct ${p.label}` }) as HTMLInputElement;
  budget.inputs.push(input);
  const saveBtn = btn("Save", () => void save());
  const block = h("details", { class: "part fold", "data-part": p.key },
    h("summary", {}, h("span", { class: "part-label" }, p.label), p.summary ? h("span", { class: "part-line" }, p.summary) : null),
    list, fixes,
    h("div", { class: "correct" }, input, saveBtn),
    status);
  async function save() {
    const text = input.value.trim();
    if (!text || budget.left <= 0) return;
    saveBtn.disabled = true; status.textContent = "…";
    try {
      await call("save", { what: "correction",  part: p.key, label: p.label, text });
      fixes.append(h("li", {}, `Correction: ${text}`));
      input.value = ""; status.replaceChildren(h("span", { class: "ok" }, "✓ Lesson saved"));
      flash(block);
      tell(`corrected "${p.label}": ${text}`);
      budget.left -= 1;
      if (budget.left <= 0) for (const x of budget.inputs) { x.disabled = true; x.placeholder = "3 of 3 saved"; }
    } catch (e) {
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    } finally { saveBtn.disabled = false; }
  }
  input.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") void save(); });
  return block;
}

// Each conflict: its topic and two buttons naming each side. The choice becomes a team lesson.
function conflictsBlock(d: ProfileData): HTMLElement | null {
  const list = d.conflicts ?? [];
  if (!list.length) return null;
  const open = () => list.filter((c) => !c.chosen).length;
  const badge = h("span", { class: "badge new" }, String(open()));
  const rows = list.map((c) => {
    const status = h("div", { class: "status" });
    const pick = (side: "a" | "b") => {
      const b = btn(side === "a" ? c.a : c.b, async () => {
        for (const x of [ba, bb]) x.disabled = true;
        status.textContent = "…";
        try {
          await call("save", { what: "correction",  part: `conflict:${c.id}`, label: c.topic, text: side === "a" ? c.a : c.b });
          c.chosen = side;
          ba.classList.toggle("chosen", side === "a"); bb.classList.toggle("chosen", side === "b");
          status.replaceChildren(h("span", { class: "ok" }, "✓ Lesson saved"));
          badge.textContent = String(open()); badge.hidden = !open();
          tell(`${c.topic}: "${side === "a" ? c.a : c.b}" wins`);
        } catch (e) {
          status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
        } finally { for (const x of [ba, bb]) x.disabled = false; }
      });
      b.classList.add("side");
      if (c.chosen === side) b.classList.add("chosen");
      b.setAttribute("data-side", side);
      return b;
    };
    const ba = pick("a"), bb = pick("b");
    return h("div", { class: "conflict", "data-conflict": c.id }, h("p", { class: "topic" }, `${c.topic}: which wins?`), h("div", { class: "sides" }, ba, bb), status);
  });
  badge.hidden = !open();
  return h("details", { class: "part fold", "data-part": "conflicts" },
    h("summary", {}, h("span", { class: "part-label" }, "Conflicts"), h("span", { class: "part-line" }, list[0].topic), badge),
    ...rows);
}

function profile(d: ProfileData) {
  const budget = { left: d.max_corrections ?? 3, inputs: [] as HTMLInputElement[] };
  const blocks = [...d.parts.map((p) => partBlock(d, p, budget)), ...([conflictsBlock(d)].filter(Boolean) as HTMLElement[])];
  root.replaceChildren(
    // At most 5 controls before unfolding: the logo opens the vault only when there's room.
    brand(blocks.length < 5 ? d.vault : undefined, "Profile"),
    h("h2", {}, "What I learned"),
    ...(blocks.length ? blocks : [h("p", { class: "empty" }, d.empty ?? "Nothing yet.")]),
  );
}

// ---------- rules tidied (tidy_rules) ----------
function rulesCard(d: RulesData) {
  const rows = d.changed.slice(0, 50).map((c) => h("div", { class: "row" },
    h("div", { class: "main" }, h("div", { class: "text" }, c.rule), h("div", { class: "why" }, `${c.before} → ${c.after}`))));
  root.replaceChildren(
    brand(d.vault, "Rules"),
    h("h2", {}, "Rules tidied"),
    h("p", { class: "receipt" }, `${d.saved} rules · ${d.changed.length} scope${d.changed.length === 1 ? "" : "s"} changed${d.left ? ` · ${d.left} left` : ""}`),
    ...(rows.length ? rows : [h("p", { class: "empty" }, "No scope changed.")]),
  );
}

// ---------- save box (open_save_box) ----------
const mb = (n: number) => (n >= 1_000_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Upload one file: straight to Persona (the card may connect to it), or, if the
// chat app blocks that, through the chat app with Persona's save_upload tool.
async function uploadOne(d: SaveData, file: File, note: string, destination: string): Promise<string> {
  const dest = destination === "auto" ? "" : destination;
  if (d.endpoint && Date.parse(d.expires) > Date.now()) {
    const form = new FormData();
    form.append("file", file, file.name);
    if (note) form.append("note", note);
    if (dest) form.append("destination", dest);
    form.append("source", "chat-card");
    let res: Response | undefined;
    try {
      res = await fetch(d.endpoint, { method: "POST", headers: { Authorization: `Bearer ${d.token}` }, body: form });
    } catch {
      res = undefined; // blocked by the chat app, or offline: try the other way
    }
    if (res) {
      const body = await res.json().catch(() => null) as { ok?: boolean; message?: string } | null;
      if (res.ok && body?.ok) return body.message ?? "Saved.";
      throw new Error(body?.message ?? `Not saved: Persona answered ${res.status}.`);
    }
  }
  const text = await call("save_upload", { filename: file.name, mime: file.type || undefined, content_base64: toBase64(await file.arrayBuffer()), note: note || undefined, destination: dest || undefined });
  return text;
}

function saveBox(d: SaveData) {
  let picked: File[] = [];
  const list = h("ul", { class: "picked" });
  const results = h("div", { class: "results", role: "status" });
  const input = h("input", { type: "file", multiple: "", class: "hidden-input", "aria-label": "Choose files" }) as HTMLInputElement;
  const note = h("input", { type: "text", placeholder: "Note", maxlength: "500", "aria-label": "Note" }) as HTMLInputElement;
  note.value = d.note ?? "";
  const select = h("select", { "aria-label": "Where it goes" }, ...d.places.map((o) => {
    const opt = h("option", { value: o.id }, o.label) as HTMLOptionElement;
    if (o.id === d.suggested) opt.selected = true;
    return opt;
  })) as HTMLSelectElement;
  const saveBtn = h("button", { type: "button", class: "primary wide", onclick: () => void save() }, "Save") as HTMLButtonElement;
  saveBtn.disabled = true;

  const showPicked = () => {
    list.replaceChildren(...picked.map((f) => h("li", {}, h("b", {}, f.name), h("span", { class: "muted" }, ` · ${mb(f.size)}`),
      f.size > d.max ? h("span", { class: "err" }, ` · over ${mb(d.max)}`) : null)));
    saveBtn.disabled = !picked.some((f) => f.size <= d.max);
    drop.classList.toggle("has", picked.length > 0);
  };
  const add = (files: FileList | null | undefined) => {
    if (!files?.length) return;
    picked = [...picked, ...Array.from(files)].slice(0, 10);
    results.replaceChildren();
    showPicked();
    note.focus();
  };
  input.addEventListener("change", () => { add(input.files); input.value = ""; });

  const drop = h("div", { class: "drop", tabindex: "0", role: "button", "aria-label": "Drop files here or choose files",
    onclick: () => input.click(),
    onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") { e.preventDefault(); input.click(); } },
  }, h("b", {}, "Drop a file"), h("span", { class: "muted" }, " or "), h("span", { class: "linkish" }, "choose"));
  for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); add((e as DragEvent).dataTransfer?.files); });
  // Dropping anywhere on the card works too.
  root.addEventListener("dragover", (e) => e.preventDefault());
  root.addEventListener("drop", (e) => { if (!drop.contains(e.target as Node)) { e.preventDefault(); add((e as DragEvent).dataTransfer?.files); } });
  note.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter" && !saveBtn.disabled) { e.preventDefault(); void save(); } });

  async function save() {
    const files = picked.filter((f) => f.size <= d.max);
    if (!files.length) return;
    if (Date.parse(d.expires) < Date.now() && !canCall) {
      results.replaceChildren(h("p", { class: "err" }, "This save box has expired (they last 30 minutes). Ask your AI to open a new one."));
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";
    const label = select.options[select.selectedIndex]?.text ?? "Auto";
    const lines: HTMLElement[] = [];
    let saved = 0;
    for (const f of files) {
      const line = h("p", { class: "why" }, `Saving ${f.name}…`);
      lines.push(line);
      results.replaceChildren(...lines);
      try {
        const msg = await uploadOne(d, f, note.value.trim(), select.value);
        line.replaceChildren(h("span", { class: "ok" }, "✓ "), msg);
        saved++;
        tell(`saved ${f.name} to Persona (${label}): ${msg}`);
      } catch (e) {
        line.replaceChildren(h("span", { class: "err" }, (e as Error).message));
      }
    }
    for (const f of picked.filter((x) => x.size > d.max)) {
      lines.push(h("p", { class: "err" }, `${f.name}: over ${mb(d.max)}. Drag it into the vault.`));
    }
    results.replaceChildren(...lines);
    if (saved) { picked = []; showPicked(); flash(results); }
    saveBtn.textContent = "Save";
    saveBtn.disabled = !picked.length;
  }

  root.replaceChildren(
    brand(d.vault, "Files"),
    h("h2", {}, "Save"),
    drop, input, list, note, select, saveBtn,
    results,
  );
}

// ---------- wiring ----------
function render(data: unknown) {
  const d = data as Data | undefined;
  if (!d || typeof d !== "object" || !("kind" in d)) return;
  rendered = true;
  // Violet for Systems and performance, amber for memory, lessons and files.
  root.className = d.kind === "system" || d.kind === "interview" || (d.kind === "review" && d.system) ? "tone-sys" : "tone-mem";
  if (d.kind === "review") review(d);
  else if (d.kind === "profile") profile(d);
  else if (d.kind === "save") saveBox(d);
  else if (d.kind === "rules") rulesCard(d);
  else if (d.kind === "system") systemCard(d);
  else if (d.kind === "interview") interviewCard(d);
}

app.ontoolresult = (r) => {
  if (r.isError) {
    const text = (r.content ?? []).map((c) => ("text" in c ? c.text : "")).join("\n");
    root.replaceChildren(h("p", { class: "err" }, text || "Persona couldn't build this card."));
    return;
  }
  render(r.structuredContent);
};
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
};

app.connect().then(() => {
  canCall = !!app.getHostCapabilities()?.serverTools;
  const ctx = app.getHostContext();
  if (ctx) app.onhostcontextchanged?.(ctx);
}).catch(() => {
  canCall = false;
});

// Preview and tests can hand data straight in.
(window as unknown as { personaRender: (d: unknown) => void }).personaRender = render;
setTimeout(() => {
  if (!rendered) root.replaceChildren(h("p", { class: "why" }, "…"));
}, 4000);
