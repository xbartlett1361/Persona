// Persona's built-in prompts. They show in the connector's prompt menu (MCP
// prompts) and in the vault's Prompts tab with a Copy button. Shared by server
// and browser code, so nothing here touches storage.

export type PromptArg = { name: string; description: string; required?: boolean };
export type BuiltInPrompt = {
  id: string; // the MCP prompt name
  title: string;
  description: string; // one line, shown in the vault and the prompt menu
  args: PromptArg[];
  text: (a: Record<string, string | undefined>) => string;
};

const fill = (v: string | undefined, placeholder: string) => (v?.trim() ? v.trim() : `[${placeholder}]`);

export const PERSONA_PROMPTS: BuiltInPrompt[] = [
  {
    id: "persona-setup",
    title: "Set up Persona from my work",
    description: "Learns your deliverables, voice, research method, client groups and pipeline from files you attach.",
    args: [],
    text: () => `Learn how I work, for Persona, from the files I've attached (past proposals, decks, emails, notes).

1. Call Persona's get_context first (task: "Set up Persona from my past work") so you know the grouping axes.
2. Inventory the kinds of deliverable in my files (proposals, cold emails, decks, one-pagers...). For each one, reverse-engineer a formula: the inputs I use, the steps, the structure, the voice and format rules, and what changes between clients and why.
3. Write voice rules as defaults with reasons ("Default: no exclamation marks, because they read as salesy to owners"), not blanket bans.
4. Describe my research method: where I look and in what order.
5. Group my past clients. For each, note: who pays, deal size, whether they're already searching for a solution, whether the value shows in 3 seconds, how much trust is needed, and time to value. Add industry axes if they matter. Then group clients that share the signals that matter.
6. List my open pipeline: name, stage, next step.
7. Never invent facts. Mark anything you inferred as (guess).
8. Save it all in one save_onboarding call: formulas (one skill each), voice, research, new axes, groups, past clients and pipeline as accounts, and 2-4 starter lessons. Share formulas, voice and research with the team (share: "team") unless I say they're only mine.
9. Then call show_learned_profile so I can see and correct it, and ask me: "Who are you pitching this week?"`,
  },
  {
    id: "persona-research-client",
    title: "Research a client",
    description: "Researches a prospect, saves the brief and every signal, and tells you which group it falls in and why.",
    args: [{ name: "client", description: "The company to research", required: true }],
    text: (a) => `Research ${fill(a.client, "client")} for Persona.

1. Call get_context first with client "${fill(a.client, "client")}".
2. Find out: what they sell, to whom, and at what price; recent news, hiring and launches; who buys versus who uses; the proof points they'd care about; their most likely bottleneck; and a value for every grouping axis get_context lists.
3. Mark anything you couldn't confirm as (guess). Never invent facts.
4. Save it with save_client_brief (a short brief and every signal), then call diagnose_account.
5. Tell me which group they fall in and why, and name the closest past account.`,
  },
  {
    id: "persona-process-notes",
    title: "Process my notes",
    description: "Turns captured notes into rules or skills, files what's waiting in the Inbox, drops fluff and duplicates, and flags conflicts.",
    args: [],
    text: () => `Process my Persona inbox: captured notes and the files waiting in the holding space.

1. Call get_context (task: "Process my captured notes") and keep the run ID.
2. Call list_notes to get my unprocessed notes and the files waiting in the Inbox holding space.
3. Drop fluff and duplicates: call resolve_note with status "dismissed" for each.
4. Turn each remaining note into one rule (a lesson) or one skill. Flag any note that looks wrong or conflicts with an existing lesson, and say why.
5. For each waiting file, call read_file (images come back as images: look at them). Decide where it belongs (an account's name, playbook, best, design or me), write a one-line summary, and note any lesson, skill or example worth pulling out of it.
6. Show it all in one review_output with the run ID: file_proposals for the files and proposed_lessons for the rules. Don't ask about them in chat.
7. Once I've chosen in the card, call resolve_note with status "processed" for each note (with the saved item's id if there is one).`,
  },
  {
    id: "persona-find-my-30",
    title: "Find my 30%",
    description: "Finds up to 3 parts of your work that aren't taste and could be automated as skills.",
    args: [],
    text: () => `Find my 30%: the parts of my work that aren't taste and could be automated.

1. Call get_context (task: "Find my 30%: what can be automated") and keep the run ID.
2. Look at my playbook, recent runs and anything in this chat. Find up to 3 repeatable parts that don't need my judgment (research, formatting, data pulls, follow-ups...).
3. Show them with review_output, as automation_ideas: each with a short title, what it saves, and 1-3 setup questions. The card shows them under "Your 30%". Don't list them in chat.`,
  },
  {
    id: "persona-new-hire-test",
    title: "New-hire test",
    description: "Drafts as a brand-new teammate would, using only what Persona gives them.",
    args: [
      { name: "deliverable", description: "What to draft, e.g. a proposal", required: true },
      { name: "client", description: "Who it's for", required: true },
    ],
    text: (a) => `You're new on this team. Draft ${fill(a.deliverable, "deliverable")} for ${fill(a.client, "client")}. Use only what Persona gives you.

1. Call get_context first with client "${fill(a.client, "client")}". Don't use anything else you know about me, my company or past chats.
2. Draft it the way the team's playbook and lessons say.
3. Then call review_output with the run ID.`,
  },
];

export const findPrompt = (id: string) => PERSONA_PROMPTS.find((p) => p.id === id);
