// v10 setup diet: every question onboarding asks, the field its answer lands in, and the code that reads that
// field. tests/v10.test.ts greps each reader: a question nothing reads fails the test and gets deleted.
// `where` is the file the question is asked in; `readBy` is [file, pattern] pairs that must exist.
export type OnboardingQuestion = { id: string; ask: string; where: string; field: string; readBy: [string, string][] };

export const ONBOARDING_QUESTIONS: OnboardingQuestion[] = [
  { id: "missing", ask: "what's missing to reach 3 pieces", where: "lib/prompt-library.ts", field: "save_onboarding.inventory",
    readBy: [["lib/setup.ts", "inventory\\?: Piece\\[\\]"], ["lib/setup.ts", "export function detectLevel"]] },
  { id: "connected", ask: "connected, if you can read my CRM or email", where: "lib/prompt-library.ts", field: "save_onboarding.connected (level 3)",
    readBy: [["lib/setup.ts", "connected.some"]] },
  { id: "kit", ask: "If I say it's the wrong one", where: "lib/prompt-library.ts", field: "save_onboarding.kit → config.kit",
    readBy: [["lib/setup.ts", "ws.config.kit"], ["lib/model.ts", "findKit\\(ws.config.kit\\)"]] },
  { id: "share", ask: "unless I say it's only mine", where: "lib/prompt-library.ts", field: "save_onboarding.share (scope of standards and formulas)",
    readBy: [["lib/setup.ts", "x.share === \"team\""]] },
  { id: "corrections", ask: "Accept up to 3 corrections", where: "lib/prompt-library.ts", field: "correct_profile → lessons that override",
    readBy: [["lib/tools.ts", "\"correct_profile\""]] },
  { id: "week", ask: "Who are you working on this week?", where: "lib/prompt-library.ts", field: "the account → save_client_brief + get_context client",
    readBy: [["lib/setup.ts", "WEEK_QUESTION"], ["lib/tools.ts", "\"save_client_brief\""]] },
  { id: "goals", ask: "1-3 goals, each with a number and a date", where: "lib/prompt-library.ts", field: "save (what \"goal\") → config.goals",
    readBy: [["lib/runs.ts", "export function goalStatus"], ["lib/run-tools.ts", "config.goals"]] },
  // The /start page (no AI): name, then a pitch.
  { id: "name", ask: "<span>Name</span>", where: "app/start/[secret]/StartView.tsx", field: "member display name",
    readBy: [["app/api/[secret]/onboard/route.ts", "case \"name\""]] },
  { id: "company", ask: "placeholder=\"Company\"", where: "app/start/[secret]/StartView.tsx", field: "pitch.prospect → the account",
    readBy: [["lib/onboard.ts", "p.prospect"]] },
  { id: "notes", ask: "placeholder=\"Notes\"", where: "app/start/[secret]/StartView.tsx", field: "pitch.notes → the brief and the draft",
    readBy: [["lib/onboard.ts", "Notes: \\$\\{notes.trim\\(\\)\\}"]] },
  { id: "kind", ask: "aria-label=\"What to write\"", where: "app/start/[secret]/StartView.tsx", field: "pitch.kind → the task",
    readBy: [["lib/onboard.ts", "TASKS\\[p.kind"]] },
  // v10: making a System runnable (persona-make-runnable), one question at a time.
  { id: "run.when", ask: "When should it run?", where: "lib/prompt-library.ts", field: "run.trigger + tz",
    readBy: [["lib/runs.ts", "export function parseSchedule"], ["lib/runs.ts", "export function missedRuns"]] },
  { id: "run.reads", ask: "What should it read besides Persona?", where: "lib/prompt-library.ts", field: "run.reads",
    readBy: [["lib/runs.ts", "export function blocksOf"], ["lib/run-tools.ts", "r.reads.filter"]] },
  { id: "run.lands", ask: "Where should the result land?", where: "lib/prompt-library.ts", field: "run.lands",
    readBy: [["lib/runs.ts", "MAX_CARDS"], ["lib/runs.ts", "Lands as"]] },
  { id: "run.notify", ask: "Should it message you?", where: "lib/prompt-library.ts", field: "run.notify",
    readBy: [["lib/runs.ts", "export function shouldNotify"]] },
  { id: "run.never", ask: "Anything it must never do?", where: "lib/prompt-library.ts", field: "run.never",
    readBy: [["lib/runs.ts", "NEVER_DEFAULTS"], ["lib/run-tools.ts", "runSpecLines"]] },
];
