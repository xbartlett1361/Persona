// The Persona cards that render inside the chat (MCP Apps). One script serves
// both cards; <body data-card="review|profile"> picks which. It talks to the
// chat app through the official MCP Apps bridge (App from ext-apps) and saves
// by calling Persona's own tools (save_lesson, create_skill, correct_profile).
// Bundled into lib/cards-html.generated.ts by scripts/build-cards.mjs.
import { App, applyDocumentTheme, applyHostStyleVariables, applyHostFonts } from "@modelcontextprotocol/ext-apps";

type Lesson = { text: string; suggested_scope: "me" | "team" | "account"; why?: string };
type Idea = { title: string; what_it_saves: string; setup_questions: string[]; body?: string };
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
  receipt?: string; // "Applied 4 team lessons · avoided 2 past corrections." (absent when nothing applied)
  misses?: { id: string; title: string; why: string }[]; // lessons this draft breaks (pre-send check)
  misses_line?: string; // "Breaks 1 lesson: price on page 1. Fix?"
  fix?: string; // what Fix asks the AI to do
  files?: FileProposal[]; // holding-space files the AI proposes to file (Process my notes)
  places?: { id: string; label: string }[]; // where a file can go
};
export type ProfilePart = { key: string; label: string; heading?: string; lines: string[]; corrections: string[] };
export type ProfileData = { kind: "profile"; user: string; vault?: string; parts: ProfilePart[]; empty?: string };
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
type Data = ReviewData | ProfileData | SaveData;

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
    const body = idea.body ?? [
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

// "Breaks 1 lesson: price on page 1. Fix?" Fix asks the AI (as a chat message) to revise the draft.
function missesBox(d: ReviewData): HTMLElement | null {
  if (!d.misses?.length || !d.fix) return null;
  const status = h("div", { class: "status" });
  const btn = h("button", { type: "button", class: "primary", "data-fix": "" }, "Fix") as HTMLButtonElement;
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const r = await app.sendMessage({ role: "user", content: [{ type: "text", text: d.fix! }] });
      if (r?.isError) throw new Error("refused");
      status.replaceChildren(h("span", { class: "ok" }, "✓ Asked"));
      tell("tapped Fix on the lessons this draft breaks");
    } catch {
      await navigator.clipboard?.writeText(d.fix!).catch(() => {});
      status.replaceChildren(h("span", { class: "err" }, "Copied. Paste in chat."));
      btn.disabled = false;
    }
  });
  return h("div", { class: "misses", "data-misses": String(d.misses.length) },
    h("div", { class: "main" }, h("div", { class: "text" }, (d.misses_line ?? "").replace(/ Fix\?$/, "")),
      h("ul", {}, ...d.misses.map((m) => h("li", { title: m.why }, `${m.title} · ${m.why}`)))),
    h("div", { class: "actions" }, btn), status);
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
    ...(d.receipt ? [h("p", { class: "receipt", "data-receipt": "" }, d.receipt)] : []),
    ...([missesBox(d)].filter(Boolean) as HTMLElement[]),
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
  const note = h("input", { type: "text", placeholder: "Note (optional): why it matters, or who it's for", maxlength: "500", "aria-label": "Note" }) as HTMLInputElement;
  note.value = d.note ?? "";
  const select = h("select", { "aria-label": "Where it goes" }, ...d.places.map((o) => {
    const opt = h("option", { value: o.id }, o.label) as HTMLOptionElement;
    if (o.id === d.suggested) opt.selected = true;
    return opt;
  })) as HTMLSelectElement;
  const saveBtn = h("button", { type: "button", class: "primary", onclick: () => void save() }, "Save") as HTMLButtonElement;
  saveBtn.disabled = true;

  const showPicked = () => {
    list.replaceChildren(...picked.map((f) => h("li", {}, h("b", {}, f.name), h("span", { class: "muted" }, ` · ${mb(f.size)}`),
      f.size > d.max ? h("span", { class: "err" }, ` · too big for the chat (${mb(d.max)} max)`) : null)));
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
  }, h("b", {}, "Drop a file here"), h("span", { class: "muted" }, ` or `), h("span", { class: "linkish" }, "choose files"),
  h("div", { class: "why" }, `PDF, image, DOCX, deck… up to ${mb(d.max)} each. Bigger files: drag them into the vault (25 MB).`));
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
      lines.push(h("p", { class: "err" }, `${f.name} is ${mb(f.size)}: too big for the chat box. Drag it into the vault (25 MB).`));
    }
    results.replaceChildren(...lines);
    if (saved) { picked = []; showPicked(); flash(results); }
    saveBtn.textContent = "Save";
    saveBtn.disabled = !picked.length;
  }

  root.replaceChildren(
    h("header", {}, h("b", {}, "Save to Persona"), h("span", { class: "spacer" }), vaultLink(d.vault)),
    drop, input, list, note,
    h("div", { class: "save-row" }, h("label", { class: "where" }, h("span", { class: "muted" }, "Where"), select), saveBtn),
    results,
  );
}

// ---------- wiring ----------
function render(data: unknown) {
  const d = data as Data | undefined;
  if (!d || typeof d !== "object" || !("kind" in d)) return;
  rendered = true;
  if (d.kind === "review") review(d);
  else if (d.kind === "profile") profile(d);
  else if (d.kind === "save") saveBox(d);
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
