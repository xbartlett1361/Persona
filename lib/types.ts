// The shape of everything Persona remembers (version 2).
//
// Three visible areas:  You (per user) · Team (shared) · Accounts (shared, filtered by assignment)
// Underneath, everything is a typed Item, stored under its own key so two saves
// at the same moment can't overwrite each other.

export type ItemType = "skill" | "system" | "lesson" | "example" | "prompt" | "profile_section";

// "me" = only the owner · "team" = everyone · "account:<slug>" = everyone who can see that account
export type Scope = "me" | "team" | `account:${string}`;

export type Source = "chat" | "card" | "upload" | "email-in" | "onboarding" | "manual" | "starter-kit" | "migration" | "slack" | "import";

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
};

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
};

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

export type RunItem = { id: string; type: ItemType | "brief"; title: string; why: string };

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
};

// The review card for a run (review_output). Kept so the vault's run detail shows it too.
export type Review = {
  rationale?: { account_type: string; matched_past_work?: string; rules_applied: string[] };
  taste_points: string[];
  next_prompts: string[];
  lessons: { text: string; suggested_scope: "me" | "team" | "account"; why?: string }[];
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
  createdAt: string;
};

export type Workspace = {
  config: Config;
  items: Item[];
  accounts: Account[];
  members: Member[];
  runs: Run[];
  notes?: Note[]; // captured from the browser extension or the Mac shortcut
};

// A raw note captured outside chat. Processed into lessons/skills with the
// persona-process-notes prompt, or dismissed.
export type NoteApp = "browser" | "gmail" | "linkedin" | "mac";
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
