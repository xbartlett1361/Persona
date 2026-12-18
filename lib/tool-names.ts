// Tool names, shared by the server, the vault and the prompt library (no zod here: browser code imports it).
// Fewer tools (v9 P7). 23 small tools answer as three: save, vault and system, each picked by `what`.
// The old names stay the internal names: handlers register under them, prose may use them (they're
// translated on the way out), and a call to an old name (a cached tool list, an old card) still works.
export const MERGED = {
  save: {
    title: "Save to Persona",
    description:
      'Saves one thing. Set what, plus its fields (? = optional):\n' +
      'lesson: rule, scope me|team, spec? (as in review_output), client?, run_id?, standing? (only when the user answers in chat; the card\'s Me/Team buttons normally do it).\n' +
      'profile: section (voice, email, proposal, research, outbound…), content, scope. Replaces the whole section.\n' +
      'brief: client, content? (who, what, size, news, challenges, people), signals? {who_pays, deal_size, demand, shows_3s, trust, time_to_value}, guessed? [axes], sources? [urls], group?\n' +
      'example: title, content, client?, pattern_notes? (reusable reasoning, no names or copied sentences), why_it_worked?, run_id? (only once the user approves it).\n' +
      'outcome: run_id, outcome replied|meeting|won|lost|no_response, note?\n' +
      'place: name, kind account|project|neither (the user\'s answer to needs_confirmation; then call get_context again).\n' +
      'correction: part, label?, text (the learned-profile card\'s Correct; a conflict is part "conflict:<id>").\n' +
      'skill: title, scope, task_types [], body_markdown, answers? [{question, answer}], run_id?\n' +
      'file: filename, content, destination? (default auto), note? (a text file you made, once the user says yes).\n' +
      'move_file: file_id, destination (me, playbook, best, design or an account), summary?\n' +
      'note_status: id, status processed|dismissed|unprocessed, result_item_id?',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    members: {
      lesson: "save_lesson", profile: "save_profile", brief: "save_client_brief", example: "save_example", outcome: "record_outcome",
      place: "add_place", correction: "correct_profile", skill: "create_skill", file: "save_text_file", move_file: "file_to", note_status: "resolve_note",
    },
  },
  vault: {
    title: "Read the vault",
    description:
      "Reads the vault (read-only). Set what:\n" +
      "rules: only_missing? (default true). Lessons, where each applies and where it came from (persona-tidy-rules).\n" +
      "diagnosis: client. An account's signals, group and closest past account.\n" +
      "notes: status? unprocessed|processed|dismissed|all. Captured notes and Inbox files (persona-process-notes).\n" +
      "file: file_id, offset? A saved file's text, in parts; images come back as images.\n" +
      "sections: Every team playbook section with numbered rule lines (persona-migrate-playbook).",
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    members: { rules: "list_rules", diagnosis: "diagnose_account", notes: "list_notes", file: "read_file", sections: "playbook_sections" },
  },
  system: {
    title: "Systems",
    description:
      "Builds, tunes and tests Systems (a team's repeatable way to do one kind of job). Set what:\n" +
      "inputs: task_type. Step 1 of persona-build-system: runs, outcomes, lessons, examples and a starting draft. Read-only.\n" +
      "save: draft_id. After dry_run_system; the only way to save one.\n" +
      "skip: task_type. The user tapped Skip on 'Make this a system?'.\n" +
      "update: system_id, rule, spec? or why?, attributes?, replaces_decision?, run_id? Folds one correction in as a decision.\n" +
      "test: system_id, run_id? A past run and a numbered checklist: regenerate from the System alone, then grade.\n" +
      "grade: system_id, run_id, draft, results [{n, pass, note?}]\n" +
      "approve: draft_ids []. The user tapped Approve on the migration card.",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    members: { inputs: "system_inputs", save: "save_system", skip: "skip_system", update: "update_system", test: "test_system", grade: "grade_system_test", approve: "approve_systems" },
  },
} as const;
export type Group = keyof typeof MERGED;

// Old name → where it lives now.
export const LEGACY: Record<string, { tool: Group; what: string }> = Object.fromEntries(
  (Object.keys(MERGED) as Group[]).flatMap((tool) => Object.entries(MERGED[tool].members).map(([what, old]) => [old, { tool, what }])),
);

// A call to an old name, as a call to the merged tool.
export function legacyCall(name: string, args: Record<string, unknown> = {}): { name: string; args: Record<string, unknown> } {
  const l = LEGACY[name];
  return l ? { name: l.tool, args: { what: l.what, ...args } } : { name, args };
}

// Prose that names an old tool, in the names the AI sees: `save_lesson(rule, …)` → `save(what "lesson", rule, …)`.
const OLD = new RegExp(`\\b(${Object.keys(LEGACY).join("|")})\\b(\\((\\))?)?`, "g");
export function renameRefs(text: string): string {
  return text.replace(OLD, (_m, old: string, paren?: string, empty?: string) => {
    const { tool, what } = LEGACY[old];
    return paren ? `${tool}(what "${what}"${empty ? ")" : ", "}` : `${tool} (what "${what}")`;
  });
}

