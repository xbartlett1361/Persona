// The Persona cards that render inside the chat (MCP Apps). One script serves
// both cards; <body data-card="review|profile"> picks which. It talks to the
// chat app through the official MCP Apps bridge (App from ext-apps) and saves
// by calling Persona's own tools (save_lesson, create_skill, correct_profile).
// Bundled into lib/cards-html.generated.ts by scripts/build-cards.mjs.
import { App, applyDocumentTheme, applyHostStyleVariables, applyHostFonts } from "@modelcontextprotocol/ext-apps";

type Lesson = { text: string; suggested_scope: "me" | "team" | "account"; why?: string };
type Idea = { title: string; what_it_saves: string; setup_questions: string[] };
export type FileProposal = { file_id: string; filename: string; destination: string; label: string; summary?: string; why?: string };
export type ReviewData = {
  kind: "review";
  run_id: string;
  vault?: string;
  account?: { name: string; url?: string };
  task_types: string[];
  rationale?: { account_type: string; matched_past_work?: string; matched?: { name: string; url?: string }; rules_applied: string[] };
  taste_points: string[];
  next_prompts: string[];
  lessons: Lesson[];
  automations: Idea[];
  lessons_only: boolean;
  files?: FileProposal[]; // holding-space files the AI proposes to file (Process my notes)
  places?: { id: string; label: string }[]; // where a file can go
};
export type ProfilePart = { key: string; label: string; heading?: string; lines: string[]; corrections: string[] };
export type ProfileData = { kind: "profile"; user: string; vault?: string; parts: ProfilePart[]; empty?: string };
type Data = ReviewData | ProfileData;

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
const vaultLink = (url?: string, label = "Open vault") => (url ? h("button", { class: "link", type: "button", onclick: () => open(url) }, label) : null);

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
function lessonRow(d: ReviewData, l: Lesson, n: number): HTMLElement {
  const status = h("div", { class: "status" });
  const team = l.suggested_scope === "account" && d.account ? `Team · ${d.account.name}` : "Team";
  const btn = (label: string, scope: "me" | "team", primary: boolean) =>
    h("button", { type: "button", class: primary ? "primary" : "", onclick: () => save(scope) }, label);
  const actions = h("div", { class: "actions" },
    btn("Me", "me", l.suggested_scope === "me"),
    btn(team, "team", l.suggested_scope !== "me"),
    h("button", { type: "button", class: "ghost", onclick: () => { row.classList.add("dim"); actions.remove(); status.textContent = "Skipped"; tell(`skipped lesson ${n}: "${l.text}"`); } }, "Skip"),
  );
  const row = h("div", { class: "row", "data-lesson": String(n) },
    h("div", { class: "main" }, h("div", { class: "text" }, l.text), l.why ? h("div", { class: "why" }, l.why) : null),
    actions, status);
  async function save(scope: "me" | "team") {
    actions.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    status.textContent = "Saving…";
    try {
      await call("save_lesson", {
        rule: l.text, scope, run_id: d.run_id,
        ...(scope === "team" && l.suggested_scope === "account" && d.account ? { client: d.account.name } : {}),
      });
      actions.remove();
      const forAccount = scope === "team" && l.suggested_scope === "account" && d.account;
      status.replaceChildren(h("span", { class: "ok" }, scope === "me" ? "✓ Saved for you" : forAccount ? `✓ Saved for the team, ${d.account!.name} only` : "✓ Saved for the team"), " ", vaultLink(d.vault) ?? "");
      row.classList.add("done"); flash(row);
      tell(`saved lesson ${n} for ${scope === "me" ? "themselves" : "the team"}: "${l.text}"`);
    } catch (e) {
      actions.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = false));
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message), " ", vaultLink(d.vault) ?? "");
    }
  }
  return row;
}

function ideaRow(d: ReviewData, idea: Idea, n: number): HTMLElement {
  const status = h("div", { class: "status" });
  const form = h("div", { class: "setup", hidden: "" });
  let scope: "me" | "team" = "me";
  const actions = h("div", { class: "actions" },
    h("button", { type: "button", class: "primary", onclick: () => build("me") }, "Build for me"),
    h("button", { type: "button", onclick: () => build("team") }, "Build for team"),
    h("button", { type: "button", class: "ghost", onclick: () => { row.classList.add("dim"); actions.remove(); form.remove(); status.textContent = "Skipped"; tell(`skipped automation "${idea.title}"`); } }, "Skip"),
  );
  const row = h("div", { class: "row", "data-idea": String(n) },
    h("div", { class: "main" }, h("div", { class: "text" }, idea.title), h("div", { class: "why" }, `Saves: ${idea.what_it_saves}`)),
    actions, form, status);
  function build(s: "me" | "team") {
    scope = s;
    form.replaceChildren(
      h("div", { class: "why" }, `A few answers so it fits how you work (${s === "me" ? "just for you" : "for the team"}):`),
      ...idea.setup_questions.map((q, i) => h("label", {}, h("span", {}, q), h("input", { "data-q": String(i), placeholder: "Your answer (optional)" }))),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "primary", onclick: submit }, "Add skill"),
        h("button", { type: "button", class: "ghost", onclick: () => { form.hidden = true; } }, "Cancel")),
    );
    form.hidden = false;
    (form.querySelector("input") as HTMLInputElement | null)?.focus();
  }
  async function submit() {
    const answers = idea.setup_questions.map((q, i) => ({ question: q, answer: (form.querySelector(`input[data-q="${i}"]`) as HTMLInputElement).value.trim() }));
    const body = [
      `What it saves: ${idea.what_it_saves}`,
      "",
      "## Setup",
      ...answers.map((a) => `- ${a.question} ${a.answer || "(not answered yet: ask the user the first time)"}`),
    ].join("\n");
    status.textContent = "Adding…";
    form.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    try {
      await call("create_skill", { title: idea.title, scope, task_types: d.task_types, body_markdown: body, answers, run_id: d.run_id });
      actions.remove(); form.remove();
      status.replaceChildren(h("span", { class: "ok" }, `✓ Skill added${scope === "team" ? " for the team" : ""}`), " ", vaultLink(d.vault, "See it in the vault") ?? "");
      row.classList.add("done"); flash(row);
      tell(`added the skill "${idea.title}" for ${scope === "me" ? "themselves" : "the team"}`);
    } catch (e) {
      form.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = false));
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
    h("button", { type: "button", class: "primary", onclick: () => fileIt() }, "File it"),
    select,
    h("button", { type: "button", class: "ghost", onclick: () => { row.classList.add("dim"); actions.remove(); status.textContent = "Left in the Inbox"; tell(`left ${p.filename} in the Inbox`); } }, "Skip"),
  );
  const row = h("div", { class: "row", "data-file": String(n) },
    h("div", { class: "main" }, h("div", { class: "text" }, p.filename), p.summary ? h("div", { class: "why" }, p.summary) : null, p.why ? h("div", { class: "why" }, `Why there: ${p.why}`) : null),
    actions, status);
  async function fileIt() {
    const dest = select.value;
    const label = select.options[select.selectedIndex]?.text ?? dest;
    actions.querySelectorAll("button,select").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    status.textContent = "Filing…";
    try {
      await call("file_to", { file_id: p.file_id, destination: dest, summary: p.summary });
      actions.remove();
      status.replaceChildren(h("span", { class: "ok" }, `✓ Filed in ${label}`), " ", vaultLink(d.vault) ?? "");
      row.classList.add("done"); flash(row);
      tell(`filed ${p.filename} in ${label}`);
    } catch (e) {
      actions.querySelectorAll("button,select").forEach((b) => ((b as HTMLButtonElement).disabled = false));
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message), " ", vaultLink(d.vault) ?? "");
    }
  }
  return row;
}

function review(d: ReviewData) {
  const parts: HTMLElement[] = [];
  const r = d.rationale;
  if (r && !d.lessons_only) {
    parts.push(section("Why it looks like this",
      h("div", { class: "pills" },
        h("span", { class: "pill" }, r.account_type || "No account type"),
        r.matched ? h("button", { type: "button", class: "pill link", onclick: () => open(r.matched?.url) }, `Matched: ${r.matched.name}`)
          : r.matched_past_work ? h("span", { class: "pill soft" }, `Matched: ${r.matched_past_work}`) : null),
      r.rules_applied.length ? h("ul", { class: "rules" }, ...r.rules_applied.map((x) => h("li", {}, x))) : null,
      d.taste_points.length ? h("div", { class: "sub" }, h("h4", {}, "Where your taste matters"), h("ul", {}, ...d.taste_points.map((x) => h("li", {}, x)))) : null,
      d.next_prompts.length ? h("div", { class: "sub" }, h("h4", {}, "Try next"),
        ...d.next_prompts.map((p) => {
          const b = h("button", { type: "button", class: "small" }, "Copy");
          b.addEventListener("click", () => copy(p, b));
          return h("div", { class: "prompt" }, h("span", {}, p), b);
        })) : null,
    ));
  }
  if (d.files?.length) parts.push(section("Files to file", h("div", { class: "why" }, "From your Inbox holding space. File each where it belongs, or change the place first."), ...d.files.map((f, i) => fileRow(d, f, i + 1))));
  if (d.lessons.length) parts.push(section(d.lessons_only ? (d.files?.length ? "Lessons from your Inbox" : "New lessons from your correction") : "Lessons", ...d.lessons.map((l, i) => lessonRow(d, l, i + 1))));
  if (d.automations.length && !d.lessons_only) parts.push(section("Your 30%", h("div", { class: "why" }, "Work Persona could take off your plate. Build one and it becomes a skill."), ...d.automations.map((a, i) => ideaRow(d, a, i + 1))));
  if (!parts.length) parts.push(h("p", { class: "why" }, "Nothing to review this time."));
  root.replaceChildren(
    h("header", {}, h("b", {}, "Persona"), d.account ? h("span", { class: "muted" }, ` · ${d.account.name}`) : null, h("span", { class: "spacer" }), vaultLink(d.vault)),
    ...parts,
  );
}

// ---------- learned-profile card ----------
function partBlock(d: ProfileData, p: ProfilePart): HTMLElement {
  const list = h("ul", {}, ...p.lines.map((x) => h("li", {}, x)));
  const fixes = h("ul", { class: "fixes" }, ...p.corrections.map((c) => h("li", {}, `Correction: ${c}`)));
  const status = h("div", { class: "status" });
  const input = h("input", { placeholder: `Correct "${p.label}"…` }) as HTMLInputElement;
  const saveBtn = h("button", { type: "button" }, "Save correction") as HTMLButtonElement;
  const block = h("div", { class: "part", "data-part": p.key },
    h("h4", {}, p.label, p.heading ? h("span", { class: "muted" }, ` · ${p.heading}`) : null),
    list, fixes,
    h("div", { class: "correct" }, input, saveBtn),
    status);
  async function save() {
    const text = input.value.trim();
    if (!text) return;
    saveBtn.disabled = true; status.textContent = "Saving…";
    try {
      await call("correct_profile", { part: p.key, label: p.label, text });
      fixes.append(h("li", {}, `Correction: ${text}`));
      input.value = ""; status.replaceChildren(h("span", { class: "ok" }, "✓ Saved as a lesson"), " ", vaultLink(d.vault) ?? "");
      flash(block);
      tell(`corrected "${p.label}": ${text}`);
    } catch (e) {
      status.replaceChildren(h("span", { class: "err" }, (e as Error).message));
    } finally { saveBtn.disabled = false; }
  }
  saveBtn.addEventListener("click", save);
  input.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") save(); });
  return block;
}

function profile(d: ProfileData) {
  root.replaceChildren(
    h("header", {}, h("b", {}, "Here's what I learned about you"), h("span", { class: "spacer" }), vaultLink(d.vault)),
    d.parts.length ? h("div", { class: "parts" }, ...d.parts.map((p) => partBlock(d, p))) : h("p", { class: "why" }, d.empty ?? "Nothing learned yet."),
  );
}

// ---------- wiring ----------
function render(data: unknown) {
  const d = data as Data | undefined;
  if (!d || typeof d !== "object" || !("kind" in d)) return;
  rendered = true;
  if (d.kind === "review") review(d);
  else if (d.kind === "profile") profile(d);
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
  if (!rendered) root.replaceChildren(h("p", { class: "why" }, "Loading the Persona card… If this stays empty, ask: \"Show the Persona card\"."));
}, 4000);
