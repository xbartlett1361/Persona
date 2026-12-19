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
      'note_status: id, status processed|dismissed|unprocessed, result_item_id?\n' +
      'goal: name, metric replies|meetings|wins|runs, target, by, from?, from_what? Say the math pushback.\n' +
      'Writes take dedupe_key? (a retry replays).',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    members: {
      lesson: "save_lesson", profile: "save_profile", brief: "save_client_brief", example: "save_example", outcome: "record_outcome",
      place: "add_place", correction: "correct_profile", skill: "create_skill", file: "save_text_file", move_file: "file_to", note_status: "resolve_note",
      goal: "save_goal",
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
      "Systems: a team's repeatable way to do one kind of job. Set what:\n" +
      "inputs: task_type. Step 1 of persona-build-system (read-only).\n" +
      "save: draft_id, after dry_run_system.\n" +
      "skip: task_type. The user tapped Skip on 'Make this a system?'.\n" +
      "update: system_id, rule, spec? or why?, attributes?, replaces_decision?, run_id? One correction as a decision.\n" +
      "test: system_id, run_id? Backtest: regenerate from the System alone, then grade.\n" +
      "grade: system_id, run_id, draft, results [{n, pass, note?}]\n" +
      "approve: draft_ids []. The user tapped Approve on the migration card.\n" +
      "runnable: system_id, trigger (\"Mondays 8am\"|on_request), tz, does [], lands report|decisions|drafts|tasks, reads?, notify?, never?, local_only?, goal_id?, numbers?\n" +
      "schedule: system_id, host?, connectors? [{name, ok, how}]. After Yes; returns scheduled_task.\n" +
      "status: system_id, action pause|resume|retire, local_only?\n" +
      "start: system_id. First call of a run. finish: run_id, headline, … (shape in start's reply).\n" +
      "check_send: system_id, draft. Before a send; returns check_id.\n" +
      "answer: run_id, card_id, choice confirm|else|discard, text? undo: run_id, card_id. lesson: run_id, candidate_id, choice update|me|skip. number: system_id, number_id, action use_observed|keep|source",
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    members: { inputs: "system_inputs", save: "save_system", skip: "skip_system", update: "update_system", test: "test_system", grade: "grade_system_test", approve: "approve_systems",
      runnable: "make_runnable", schedule: "schedule_system", status: "system_status", start: "start_run", finish: "finish_run", check_send: "check_before_send",
      answer: "answer_card", undo: "undo_auto", lesson: "run_lesson", number: "run_number" },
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

