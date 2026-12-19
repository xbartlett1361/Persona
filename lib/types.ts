// The shape of everything Persona remembers (version 2).
//
// Three visible areas:  You (per user) · Team (shared) · Accounts (shared, filtered by assignment)
// Underneath, everything is a typed Item, stored under its own key so two saves
// at the same moment can't overwrite each other.

// play = for one group of accounts: which formula, with which angle, and why (onboarding)
// "system" = a hand-written playbook section (text). "built_system" = a v7 System: structured, conditional, testable (item.system).
export type ItemType = "skill" | "system" | "lesson" | "example" | "prompt" | "profile_section" | "play" | "built_system";

// "me" = only the owner · "team" = everyone · "account:<slug>" = everyone who can see that account
export type Scope = "me" | "team" | `account:${string}`;

export type Source = "chat" | "card" | "upload" | "email-in" | "onboarding" | "manual" | "starter-kit" | "migration" | "slack" | "import" | "learned" | "pack";

// pending = waiting in the lesson inbox · trial = new rule still being proven
export type Status = "active" | "trial" | "retired" | "pending";

export type Item = {
  id: string;
  type: ItemType;
  scope: Scope;
  owner: string; // who created it (a member id, e.g. "xander")
  createdAt: string;
  updatedAt: string;
  source: Source;
  status: Status;
  title: string; // section name, lesson rule, example title...
  description?: string; // prompts: one line shown in the vault and the prompt menu
  body: string; // the content (empty for lessons: the rule is the title)
  tasks?: string[]; // task types this serves (proposal, cold_email...). Empty = always included
  always?: boolean; // voice, design, hard rules: included in every get_context
  account?: string; // a personal lesson that only applies to one account, or the account an example was for
  sample?: boolean; // demo data: never returned outside demo mode
  // Examples only: the two layers (client content = body, pattern notes travel to similar accounts)
  patternNotes?: string;
  why?: string; // why it worked
  signals?: Record<string, string>; // the account's signals when the example was made
  group?: string;
  runId?: string;
  flagKeptAt?: string; // lessons: the user chose "Keep" on an outcome flag
  evidence?: Evidence[]; // lessons Persona caught by itself: where and when it was seen
  conflict?: { with: string; at: string }; // a candidate that contradicts an active lesson (the user picks which wins)
  retireAsked?: string; // Persona suggested retiring this lesson (losing, or unused for 90 days); the user confirms
  // ---- the onboarding model (see lib/model.ts) ----
  sources?: string[]; // where it was learned: file names or email subjects. Every extracted item has at least one
  guess?: boolean; // inferred rather than seen
  area?: StandardArea; // standards (profile sections): voice, design or hard rules
  rules?: Rule[]; // standards: each rule is a default with a reason and when it bends (body is rendered from these)
  formula?: Formula; // formulas (skills): one per deliverable type
  play?: Play; // plays
  starter?: boolean; // a starter-kit default, not learned from this team's work
  work?: { formula: string; angle?: string }; // examples: the deliverable type and angle this account got
  spec?: RuleSpec; // lessons: the hidden spec (where it applies, why, how it's checked). Users see only the title
  system?: SystemSpec; // built_system: the System itself
  readOnly?: boolean; // a playbook section kept as reference after it became a System: not edited; skipped when that System loads
};

// ---------- Systems (v7): a repeatable process for one kind of job ----------
// Built by the user's AI from process traces and an interview; the server validates, stores, resolves and exports it.
export type Attributes = Record<string, string>; // account or project attributes, e.g. { trust: "high" }
export type SysDecision = {
  id: string;
  rule: string; // the choice, in the imperative
  why: string;
  applies_when: RuleSpec["applies_when"] & { attributes?: Attributes }; // tied to attributes: "trust: high"
  never_applies_to?: string[];
  if_reason_absent: string; // how to adapt when its reason doesn't hold: never silently dropped
  checks?: RuleCheck[];
  strength?: RuleSpec["strength"];
  from?: string[]; // provenance: lesson ids, run ids, interview, or migrated rule lines ("S1.R3")
};
export type SysResearch = { step: string; purpose: string; sources: string[]; output: string; depth?: string; depth_by_stage?: Record<string, string>; skip_when?: string; from?: string[] };
export type SysSection = { section: string; purpose: string; test: string; length?: string; from?: string[] };
export type SysNeed = { slot: string; kind: "taste" | "relationship" | "judgment"; goes_to: string; from?: string[] }; // a [[YOU]] slot and a "What I need from you" item
export type SysEval = { name: string; input: string; rubric: string[]; negative?: boolean };
export type SystemSpec = {
  name: string;
  outcome?: string; // v8: what you get every time, in one line ("A 4-touch outbound sequence for one account, ready to send.")
  job: string;
  trigger: { task_types: string[]; phrases: string[] };
  version: number;
  context_to_load: string[]; // voice, about, account brief, signals, examples, files
  ask_first: { question: string; unless?: string; from?: string[] }[]; // unless: "signal:trust", "brief", "files"
  research: SysResearch[];
  decisions: SysDecision[];
  structure: SysSection[];
  quality_bar: { text: string; from?: string[] }[];
  style_reference?: string; // match the quality, not the look
  human_touch: SysNeed[];
  checks: RuleCheck[];
  evals: SysEval[];
  automation_hint: { step: string; mode: "fixed" | "AI" | "human" }[];
  provenance: { runs: string[]; examples: string[]; interview: { q: string; a: string }[]; migrated_from?: string[] };
  changelog: { version: number; diff: string; at: string; why?: string }[]; // why: v10, the reason in one line
  uses?: number;
  tests?: { at: string; run: string; passed: number; total: number; misses: string[] }[]; // backtests
  pack?: string; // v8: the System pack it was installed from
  inputs_from?: { system: string; use: string }[]; // v9: other Systems whose latest output for this account this one reads
  handoff?: string; // v9: what this System passes on to the next one ("the brief: trigger, people, first move")
  run?: RunSpec; // v10: how it runs on its own (schedule, reads, lands, notify, never)
  goal?: string; // v10: the goal id it serves
  metric?: GoalMetric; // v10: the outcome that scores it
  numbers?: SysNumber[]; // v10: every number in its rules, with a source or marked as an assumption
  always_raise?: string[]; // v10: card kinds never decided alone (after an undo)
  suppress?: SysSuppress[]; // v10: card kinds not to raise under a condition (from a Discard the user turned into an Update)
  memory?: { text: string; source?: string; ref?: string; at: string }[]; // v10: what a run keeps for the next one (summaries, never pasted messages)
};

// ---------- v10: Systems that run ----------
// Persona stores the System, its run history and what it learned; the user's own AI and scheduler do the running.
export type RunLands = "report" | "decisions" | "drafts" | "tasks";
export type RunSpec = {
  trigger: string; // "Mondays 8am" or "on_request"
  tz?: string; // IANA zone, e.g. "America/New_York"
  slots?: { days: number[]; hour: number; minute: number }; // parsed from trigger (0 = Sunday)
  reads: string[]; // "Persona" plus named connectors
  does: string[]; // the steps of one run
  lands: RunLands;
  notify: "vault_only" | "one_message_when_needed";
  never: string[]; // always the two defaults, plus the user's own
  local_only?: boolean; // "Run only on my computer": a desktop task, never cloud
  status: "draft" | "active" | "paused" | "retired";
  scheduled_at?: string; // when the user said Yes (missed runs count from here)
  connectors?: { name: string; ok: boolean; how?: string; blocks?: string; at: string }[]; // verified, not "done"
};
export type SysNumber = { id: string; text: string; value: number; unit?: string; name: string; where: string; source?: string; assumption: boolean; proposed?: { value: number; runs: number; at: string } };
export type SysSuppress = { kind: string; when: string; metric?: string; op?: ">" | "<"; value?: number; version: number };
export type GoalMetric = "replies" | "meetings" | "wins" | "runs";
export type Goal = { id: string; name: string; metric: GoalMetric; target: number; by: string; start: string; from?: number; from_what?: string; check?: string; owner: string };

export type CardChoice = "confirm" | "else" | "discard";
export type RunCard = {
  id: string;
  key: string; // kind + title, normalized: the same item on a later run
  kind: string; // "pause variant", "raise volume"…: autonomy and lessons are per kind
  title: string; // the thing itself
  facts: string[]; // 2-3
  goal_effect?: string;
  reversible: boolean;
  account?: string;
  big_account?: boolean;
  deadline?: string; // ISO date
  numbers?: { name: string; value: number; normal?: [number, number] }[];
  based_on?: string[]; // decision ids
  assumption?: boolean; // built on a number marked as an assumption
  age: number; // 1 = first run it appeared
  status: "open" | "quiet" | "auto" | "answered" | "undone" | "dropped" | "suppressed";
  answer?: { choice: CardChoice; text?: string; by: string; at: string };
  auto?: { choice: CardChoice; basis: string; at: string };
  raised?: string; // why it wasn't decided alone ("big account", "deadline this week")
};
export type LessonCandidate = { id: string; card: string; kind: string; choice: CardChoice; rule: string; spec: RuleSpec; suppress?: Omit<SysSuppress, "version">; status: "open" | "updated" | "me" | "skipped"; at: string };
export type SystemRun = {
  id: string;
  system: string; // item id
  name: string;
  version: number;
  user: string;
  trigger: "schedule" | "on_request" | "retry";
  dedupe_key?: string;
  finish_key?: string;
  startedAt: string;
  finishedAt?: string;
  headline?: string;
  summary?: string;
  ask_kind?: "report" | "question" | "decision" | "blocked";
  needs_you: { text: string; key: string; age: number; status: "open" | "quiet" | "dropped" | "done" }[];
  cards: RunCard[];
  sent: { what: string; to?: string; check_id?: string; checked: boolean }[];
  sent_unchecked?: boolean;
  assumptions: string[];
  metrics?: Record<string, number>;
  notified?: boolean;
  candidates?: LessonCandidate[];
  goal_status?: "on_track" | "at_risk";
  createdAt: string;
};
export type SendCheck = { id: string; system: string; user: string; at: string; pass: boolean; misses: string[]; words: number };

// A process trace: how a deliverable was made (review_output's process). Stored on the run, never shown raw.
export type ProcessTrace = {
  inputs_used: { what: string; source: string }[];
  research_steps: { step: string; tool?: string; why: string; found?: string }[];
  user_instructions: { text: string; why: string }[];
  corrections: { before: string; after: string; why: string }[];
  decisions: { choice: string; alternatives?: string[]; reason: string; attribute?: string }[];
  human_inputs: { what: string; why?: string }[];
  effort: { turns?: number; tool_calls?: number; files?: number; minutes?: number };
  at: string;
};

// ---------- hidden rule specs (lessons) ----------
// The user sees one plain line (the lesson's title). Behind it, the AI and the server both read this.
// word_limit, must_not_include and must_include are checked by the server; judgment goes back to the AI as a question.
// rule_text: an old lesson with no spec yet; the server reads the rule's own words until "Tidy my rules" writes one.
export type RuleCheck =
  | { type: "word_limit"; max: number }
  | { type: "must_not_include"; pattern: string } // "calendar|cal.com": literal alternatives, any case
  | { type: "must_include"; pattern: string }
  | { type: "judgment"; test: string }
  | { type: "rule_text" };
export type RuleSpec = {
  why: string;
  applies_when: {
    task_types: string[]; // task type ids; "any" = every type not in never_applies_to
    audience?: string; // "gym owners"
    stage?: string[]; // outreach only: first_touch, follow_up, reply ("every follow-up adds one new thing": ["follow_up"])
    accounts_or_segments?: string[]; // "account: Acme", "segment: Owner-led SMB"
    channel?: string; // "email"
  };
  never_applies_to: string[]; // task type ids
  checks: RuleCheck[];
  strength: "hard" | "default" | "soft";
  bends_when?: string;
  examples: { fires_on: string; does_not_fire_on: string };
  source?: string; // "run r-…, Dec 2026"
  derived?: boolean; // guessed from the rule's own words: no spec written yet
};

// ---------- the onboarding model: seven objects ----------
// Standards  = profile sections with area + rules
// Formulas   = skills with formula
// Segments   = Config.segments (up to 3 active axes, and the groups they form)
// Accounts   = Account (brief + a value on every axis, each known or guessed)
// Plays      = items of type "play"
// Lessons    = lessons (candidate = pending → trial → proven = active → retired), with evidence
// Examples   = examples (the deliverable, its signals, its group, its pattern notes)

export type StandardArea = "voice" | "design" | "hard_rules";
// A default, the reason for it, and when it bends. Hard rules come only from explicit statements.
export type Rule = { text: string; reason?: string; bends?: string; sources: string[]; guess?: boolean };

export type Formula = {
  deliverable: string;
  inputs: string[];
  steps: string[];
  sections: string[]; // in order
  length?: string;
  varies?: string; // what varies by account, and why
  guessed?: ("inputs" | "steps" | "sections" | "length" | "varies")[]; // parts inferred rather than seen
};

// For one group: which formula, with which angle, and the one-line reason. Linked to the examples that prove it.
export type Play = { group: string; formula: string; angle: string; reason: string; examples: string[] };

// Up to 3 active axes, and the groups they form. Every other axis is a stored fact.
export type SegmentGroup = { label: string; when: Record<string, string>; sources?: string[] };
export type Segments = { axes: string[]; groups: SegmentGroup[]; from: "kit" | "learned"; why?: string; dropped?: { axis: string; why: string }[] };

// A playbook or template that says one thing while the work sent says another. Never picked automatically.
export type ConflictSide = { text: string; sources: string[] };
export type Conflict = { id: string; topic: string; a: ConflictSide; b: ConflictSide; chosen?: "a" | "b"; lesson?: string; at: string };

// One sighting of a candidate lesson: which run, who, which account, when.
export type EvidenceKind =
  | "proposed" // proposed on a run's card
  | "sent" // a change between the AI draft and what was actually sent
  | "feedback" // client feedback forwarded in
  | "fix" // the same fix made by another person
  | "regen" // regenerations or an abandoned draft
  | "email"; // emailed in as a lesson
export type Evidence = { kind: EvidenceKind; run?: string; user: string; account?: string; at: string; detail?: string };

export type Account = {
  slug: string; // "acme" (see clientSlug)
  name: string; // "Acme Inc."
  brief: string;
  signals: Record<string, string>; // axis id -> value, e.g. { who_pays: "SMB" }
  group?: string;
  owner: string;
  createdAt: string;
  updatedAt: string;
  source: Source;
  sample?: boolean;
  guessed?: string[]; // axis ids whose value is a guess (the rest are known)
  sources?: string[]; // where the brief and signals came from
  kind?: "project"; // a project (class, side project, personal work): brief, files, lessons, examples; no signals or plays
  kindChecked?: boolean; // someone answered "account or project?" for it (the one-time check)
  big?: boolean; // v10: a big account: a card about it is always raised, never decided alone
};

// A name Persona didn't know: asked once, never created silently.
export type PlaceQuestion = { slug: string; name: string; suggested: "account" | "project"; why?: string; by: string; at: string; status: "pending" | "declined" };

export type Member = {
  id: string; // the name used in the MCP URL
  name: string;
  role: string;
  accounts: string[]; // assigned account slugs
  allAccounts: boolean; // sees every account (owners, and the original demo users)
  status: "active" | "left";
  email?: string; // lets lessons emailed in be credited to this member
  leftAt?: string;
  readOnly?: boolean; // can read from chat but not save (saves happen in the vault)
  createdAt: string;
};

export type Outcome = "replied" | "meeting" | "won" | "lost" | "no_response";

export type RunItem = { id: string; type: ItemType | "brief" | "file" | "handoff" | "precedent"; title: string; why: string };

// One get_context call = one run: what was asked, what Persona chose, and how it turned out.
export type Run = {
  id: string;
  user: string;
  task: string;
  taskType: string;
  account?: string;
  group?: string;
  diagnosis: string;
  matched?: { slug: string; name: string; score: number };
  used: RunItem[];
  createdAt: string;
  outcome?: Outcome;
  outcomeNote?: string;
  outcomeAt?: string;
  output?: string; // the draft, when Persona wrote it (onboarding)
  review?: Review; // what review_output showed: why, lessons, "your 30%"
  drafts?: number; // full review cards shown for this run (1 = one draft)
  regenerations?: number; // redrafts the user asked for (a second full card, or the same task asked again)
  regenOf?: string; // this run re-asked an earlier run's task: its corrections count there
  instructions?: string; // the user's own instructions for the task, as typed (spots instructions repeated across runs)
  sent?: SentVersion; // what was actually sent, compared with the draft
  checks?: number; // pre-send checks that found a broken lesson
  play?: string; // the play get_context gave (its id)
  process?: ProcessTrace; // how the deliverable was made (never shown raw)
  system?: { id: string; version: number; name: string }; // the System get_context resolved for this run
  wantsSystem?: boolean; // the user said "I'll do this again", "every week", "make this a system"...
  recurrence?: "one_off" | "recurring"; // v8: the AI's read on whether this kind of job comes back
  audience?: string; // who it's for ("agency founders"): passed by the AI, or read from the task
  audienceFrom?: "given" | "task" | "account";
  stage?: "first_touch" | "follow_up" | "reply"; // outreach only: passed, or read from the task
  stageFrom?: "given" | "task";
  batch?: number; // a template sent to this many people
  maybe?: string[]; // lessons whose scope Persona couldn't tell (audience or stage unknown): asked about after the draft, never a banner
  needs?: { item: string; goes_to: string }[]; // "What I need from you": for the user in chat, never inside the email
  handoff?: { text: string; at: string }; // v9: what this work passes on to the next job on the same account
  decisions?: RunDecision[]; // v9: the 1-3 choices that shaped the draft, with why (the why-log behind precedents)
  asked?: string[]; // v9: questions get_context said to ask before drafting
  answers?: { q: string; a: string }[]; // v9: the user's answers, so the same question isn't asked again
  overlap?: { max: number; opener?: boolean; sentences: number }; // v9: how much of the draft repeats past drafts
};

// v9: one decision behind a draft. Summed across runs into precedents ("for high-trust buyers, X over Y, 4 times: 3 replied").
export type RunDecision = { choice: string; over?: string; because: string; attribute?: string };

// What changed between the AI's draft and the email that was sent (summaries only; the sent email isn't kept).
export type SentChange = { kind: "moved" | "cut" | "added" | "rewrote" | "shorter" | "longer"; summary: string; before?: string; after?: string };
export type SentVersion = { at: string; via: "bcc" | "extension"; subject?: string; changes: SentChange[] };

// The review card for a run (review_output). Kept so the vault's run detail shows it too.
export type Review = {
  rationale?: { account_type: string; matched_past_work?: string; rules_applied: string[]; play?: string };
  taste_points: string[];
  next_prompts: string[];
  lessons: { text: string; suggested_scope: "me" | "team" | "account"; why?: string; spec?: RuleSpec }[];
  receipt?: { applied: string[]; avoided: string[]; text?: string };
  misses?: { id: string; title: string; why: string }[]; // lessons the draft breaks (pre-send check)
  automations: { title: string; what_it_saves: string; setup_questions: string[] }[];
  updatedAt: string;
};

export type Axis = { id: string; name: string; hint?: string };

export type Config = {
  schema: 2;
  demoMode: boolean; // only in demo mode does sample data reach get_context
  kit?: string;
  axes: Axis[];
  dismissedGroupings?: string[]; // grouping suggestions the user rejected
  aiFiling?: boolean; // classify files with the Anthropic API on save (on unless set to false; needs ANTHROPIC_API_KEY, costs API credits)
  shortcutLinks?: { mac?: string; ios?: string; chrome?: string }; // iCloud shortcut links and the Chrome Web Store link (capture page "Add to …")
  dismissed?: string[]; // suggestions the user said no to (repeated instructions, team-lesson merges, gaps)
  reportSent?: string; // the week (Monday) the last Monday report email went out
  segments?: Segments; // set by onboarding; until then the kit's starter segments apply
  conflicts?: Conflict[]; // playbook vs what was sent, from onboarding
  placeQuestions?: PlaceQuestion[]; // "New account: X? Account / Project / Neither" (pending), or names the user said Neither to
  level?: 0 | 1 | 2 | 3; // what onboarding found: 0 almost nothing · 1 scattered work · 2 playbook or templates · 3 connected systems
  systemSkips?: Record<string, { at: string; runs: number }>; // "Make this a system?" skipped: held until 2 more runs of that task type
  systemDrafts?: { id: string; by: string; at: string; system: SystemSpec; scope: Scope; dryRun: string; replaces?: string; migration?: boolean; replacedBy?: string; savedAs?: string }[]; // dry-run, waiting for Save (replacedBy/savedAs: kept so an older card can say why it can't save)
  goals?: Goal[]; // v10: 1-3 goals with numbers and dates
  createdAt: string;
};

export type Workspace = {
  config: Config;
  items: Item[];
  accounts: Account[];
  members: Member[];
  runs: Run[];
  notes?: Note[]; // captured from the browser extension or the Mac shortcut
  files?: FileRecord[]; // saved files (originals in blob storage, text twins in the database)
  sysruns?: SystemRun[]; // v10: runs of scheduled Systems (start_run → finish_run)
};

// ---------- files ----------

// Where a file lives. "inbox" = Inbox (saved, waiting for a decision).
export type Destination = "inbox" | "me" | "playbook" | "best" | "design" | `account:${string}`;
export type FileSource =
  | "extension-link" | "extension-page" | "extension-download" | "extension-screenshot"
  | "chat-card" | "chat-text" | "mac-finder" | "mac-downloads" | "ios-share" | "email-in" | "vault-upload";

export type FileVersion = { version: number; blob: string; size: number; mime: string; filename: string; created_at: string; note?: string };

export type FileRecord = {
  id: string;
  workspace: string;
  owner: string; // who saved it (a member id)
  filename: string;
  mime: string;
  size: number; // bytes, latest version
  blob: string; // storage reference of the latest version (never sent to a capture key)
  text_chars: number; // length of the text twin (0 = none: images, or nothing readable)
  excerpt?: string; // the twin's first ~1,500 characters (what get_context shows)
  summary?: string; // one or two lines, from the AI when it processes the file
  source: FileSource;
  source_url?: string;
  note?: string;
  destination: Destination;
  role?: "deliverable" | "research"; // for account files: Files carousel or the Brief
  best_candidate?: boolean; // shows in Team → Best work as a candidate
  status: "filed" | "holding";
  suggestion?: { destination: Destination; reason: string; confidence: number; role?: "deliverable" | "research"; best_candidate?: boolean }; // holding: where Persona thinks it goes
  auto?: { confidence: number; reason: string; by: "rules" | "ai" }; // filed automatically (shows "Auto-filed" + Undo)
  pinned?: boolean; // screenshots: kept past 30 days
  thumb?: boolean; // the vault has stored a page-1 thumbnail
  version: number;
  versions: FileVersion[]; // older versions, oldest first
  key?: string; // fingerprint of the capture key that sent it
  hash?: string; // sha-256 of the latest version's bytes (the same content isn't saved twice)
  created_at: string;
  updated_at: string;
};

// A raw note captured outside chat. Processed into lessons/skills with the
// persona-process-notes prompt, or dismissed.
export type NoteApp = "browser" | "gmail" | "linkedin" | "mac" | "iphone";
export type Note = {
  id: string;
  workspace: string;
  user: string; // whose capture key sent it
  text: string;
  source_url?: string;
  source_title?: string;
  app: NoteApp;
  created_at: string;
  status: "unprocessed" | "processed" | "dismissed";
  hint?: "me" | "team" | "account";
  comment?: string; // added afterwards from the extension's popup
  result_item_id?: string; // the lesson or skill it became
  resolved_at?: string;
  key?: string; // fingerprint of the capture key that sent it (not the key)
};
