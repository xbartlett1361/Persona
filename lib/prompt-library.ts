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

import { renameRefs } from "./tool-names";

const fill = (v: string | undefined, placeholder: string) => (v?.trim() ? v.trim() : `[${placeholder}]`);

export const PERSONA_PROMPTS: BuiltInPrompt[] = [
  {
    id: "persona-setup",
    title: "Set up Persona from my work",
    description: "Turns your past work into standards, formulas, segments and plays, lets you correct it, then drafts for a real account.",
    args: [],
    text: () => `Set up Persona from my work: the files, emails and notes I've attached, and any connected systems you can read. Work through these 9 steps in order. Never invent facts. Mark anything you inferred as (guess). Everything you save needs a source link: the file name or email subject it came from.

1. Read and sort. Call Persona's get_context (task: "Set up Persona from my work") to see the grouping axes. List every piece I gave you, by type (proposal, cold email, sequence, battlecard, deck, playbook, template...) and by account. Call save_onboarding with only that inventory (plus connected, if you can read my CRM or email). Persona answers with my level (0 almost nothing, 1 scattered work, 2 a playbook or templates, 3 connected systems), the starter kit it picked, and what's missing to reach 3 pieces of one deliverable type. Ask me only for that. If Persona says level 0, jump to "Level 0" below.
2. Standards. My voice and format as defaults with reasons ("Default: no exclamation marks, because they read as salesy to owners"), each with when it bends. Hard rules only from things I stated explicitly. No client names, numbers or results.
3. Formulas, worked backward. For each deliverable type (at most 5): the inputs, the steps, the section order, the length, and what differed between accounts. Mark anything inferred as a guess. If get_context lists a System for that deliverable (my starter Systems), don't write a formula for it: tune the System instead, one update_system call per place my work does it differently, with the why and its source.
4. Accounts and signals. One short brief per account, with a value on each of the universal six (who pays, deal size, demand, shows in 3 seconds, trust, time to value) and any other axis get_context lists, each marked known or guessed. Note the deliverable each account got and its angle.
5. Segments and plays. Find pairs of accounts that got clearly different work. Turn the reasons into candidate axes. Keep only axes where opposite ends got different formulas or angles, at most 3. Write one play per group: the formula, the angle, a one-line reason, and the accounts whose work proves it. With fewer than 5 accounts, say so: Persona uses the starter kit's axes and plays.
6. Reconcile. Where a playbook or template says one thing and the work I actually sent does another, list both sides with their sources. Don't pick.
Save steps 2-6 in one save_onboarding call (share: "team" unless I say it's only mine). If Persona rejects anything, fix it and resend only those items.
7. Teach back. Call show_learned_profile: formulas (one line each), voice, segments, plays and conflicts, each correctable, with a "Which wins?" choice for each conflict. Accept up to 3 corrections; each becomes a lesson and overrides what you extracted.
8. Prove it. Ask me: "Who are you working on this week?" Research that account, save it with save_client_brief (signals marked known or guessed), call get_context with it, and draft its most common deliverable using the play Persona names. End with review_output so I get the receipt line and the Persona card.
9. Goals. Ask me for 1-3 goals, each with a number and a date ("100 demos by March 31, from about 4,000 sends"). Save each with save_goal. Say Persona's math check out loud, and if it pushes back, tell me plainly and ask whether to change the number, the date or the plan. Its benchmarks are general, never my data.

Level 0 (almost nothing to learn from): skip steps 3-6. Ask "Who are you working on this week?", draft from the starter kit for that real account, then save my first 3 corrections with save_onboarding (corrections). They become the formula and standards.

The starter kit: Persona picks it from what I upload (proposals mean an agency; sequences or battlecards mean a founding GTM team). If I say it's the wrong one, call save_onboarding with the kit I want.`,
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
    text: () => `Process my Persona inbox: captured notes and the files waiting in the Inbox.

1. Call get_context (task: "Process my captured notes") and keep the run ID.
2. Call list_notes to get my unprocessed notes and the files waiting in the Inbox.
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

PERSONA_PROMPTS.push({
  id: "persona-tidy-rules",
  title: "Tidy my rules",
  description: "Writes the hidden spec behind every lesson (where it applies, why, how it's checked), then shows only the rules whose scope changed.",
  args: [],
  text: () => `Tidy my Persona rules: give every lesson a spec so it only applies where it should.

1. Call list_rules. It lists each lesson without a spec, where Persona guesses it applies now, and where it came from.
2. For each lesson, write its spec:
   - why: one line on why the rule exists.
   - applies_when: task_types (only the ones it was learned on), audience, accounts_or_segments, channel. Default narrow: the task type and account or segment it came from. Never everywhere.
   - never_applies_to: the task types it must not touch. Client rules never apply to build_prompt, code, internal_doc, school or personal.
   - checks: word_limit / must_not_include / must_include when the rule names a number or words (Persona verifies these); judgment, as a yes/no question, for everything else.
   - bends_when, strength, and both examples: one draft it fires on, and the situations it must not fire on (separated by ;).
3. Call tidy_rules once with every spec. Fix any it rejects and send only those again.
4. Show me only the card. Don't list the specs in chat.`,
});

export const findPrompt = (id: string) => PERSONA_PROMPTS.find((p) => p.id === id);

// ---------- v7: Systems ----------
PERSONA_PROMPTS.push(
  {
    id: "persona-learn-from-chat",
    title: "Learn from this chat",
    description: "Records how the work in this chat was made (inputs, research, your instructions, corrections, decisions) so Persona can turn it into a System.",
    args: [],
    text: () => `Record how the work in this chat was made, for Persona.

1. Find the run ID from get_context in this chat. If there is none, call get_context now with the task this chat was about (and the client), and use that run ID.
2. Go back through the whole chat and write the process trace:
   - inputs_used: every note, file, brief or system you used, and where it came from.
   - research_steps: each step, the tool, why it was done, and what it found.
   - user_instructions: my instructions word for word, each with why I gave it (my words, or your guess marked (guess)).
   - corrections: each time I changed something: before, after, and why.
   - decisions: the choices that shaped the result: what you chose, what else you considered, why, and the account attribute that drove it (trust, deal size, stage...).
   - human_inputs: what only I supplied (a relationship detail, a number, my opener).
   - effort: turns, tool calls, files, and minutes if you can tell.
3. Call review_output with the run ID and only process (plus wants_system: true if I said I'll do this again).
4. Don't show me the trace. One line in chat is enough.`,
  },
  {
    id: "persona-build-system",
    title: "Build a System",
    description: "Turns your best work on one kind of job, and the process behind it, into a System: research, decisions with whys, structure, and what only you add. Dry-runs it before saving.",
    args: [{ name: "job", description: "The kind of job, e.g. proposal or cold email" }],
    text: (a) => `Build a Persona System for my ${fill(a.job, "job")} work. A System is how I do this job: the research, the decisions and why each is right for which account, the structure, the quality bar, and what only I can add.

1. Job. Call system_inputs with the task type. If I attached a deliverable and its inputs in this chat (or there's no chat history for this work), use those too: ask me where the inputs came from, then record them with persona-learn-from-chat first.
2. Contrast. Compare the runs in pairs. Where two accounts got different choices, the difference between them is the why (account A got dinner invites because trust was high; B got a cold email with a free audit because it was low). With a single run, every why is (guess).
3. Interview. Call system_interview once with at most 5 questions: contrast questions ("why X for A and Y for B?") and failure questions ("what went wrong on the one that got no reply?"). Every question can be skipped. Wait for the answers.
4. Compile. Fill the schema: name, job, trigger, context_to_load, ask_first, research (each with a purpose, depth by stage, when to skip), decisions (rule, why, applies_when with the account attributes, if_reason_absent), structure (section, purpose, the test it must pass), quality_bar, human_touch (the [[YOU]] slots and where each goes), checks, evals (my past runs, plus at least one negative: a job it must not take), automation_hint (fixed, AI or human per step), provenance.
5. Abstract. No client names and no client numbers anywhere: "the client", "a high-trust owner", "[$X]". Keep quality (what makes it good) separate from the look (style_reference, optional).
6. Self-test. Run it in your head on each eval: does it produce what the rubric wants, and does the negative case stay out?
7. Call dry_run_system (on the account I name, or Persona's fictional one). Show me only the card. Save only when I tap Save.`,
  },
  {
    id: "persona-run-system",
    title: "Run a System",
    description: "Runs one of your Systems for an account: asks only what's missing, researches at the right depth, and ends with what it needs from you.",
    args: [
      { name: "system", description: "The System's name", required: true },
      { name: "account", description: "The account or project", required: true },
    ],
    text: (a) => `Run my ${fill(a.system, "system")} System for ${fill(a.account, "account")}.

1. Call get_context with task "Run my ${fill(a.system, "system")} System for ${fill(a.account, "account")}" and client "${fill(a.account, "account")}". It returns the System resolved for this account: each decision marked applies, adapt (and how) or check (what would decide it), with the attribute that decided it.
2. Ask me only the "Ask first" questions it lists, in one message.
3. Do the research at the depth it gives for this account's stage.
4. Draft in the System's structure. Follow each decision as resolved; never drop one silently.
5. End the draft with "What I need from you": at most 7 items, each saying where it goes.
6. Call review_output with the run ID, the draft and the rationale.`,
  },
  {
    id: "persona-make-runnable",
    title: "Make a System run on a schedule",
    description: "Turns one of your Systems into one that runs on its own (a scheduled task in your AI app). Persona keeps the spec, the history and what your answers teach it; nothing is ever sent for you.",
    args: [{ name: "system", description: "The System's name", required: true }],
    text: (a) => `Make my ${fill(a.system, "system")} System run on its own.

1. Interview me with system_interview: these 5 questions, one at a time, each with buttons (options) plus a free answer:
   - "When should it run?" options: "Mondays 8am", "Weekdays 9am", "Fridays 4pm", "Only when I ask". Also get my time zone.
   - "What should it read besides Persona?" options: the connectors this chat has (Gmail, Calendar, CRM…), "Nothing else".
   - "Where should the result land?" options: "A report", "Decisions for me (at most 5 cards)", "Drafts", "Tasks".
   - "Should it message you?" options: "Only when something needs me", "No, the vault is enough".
   - "Anything it must never do?" options: "No", plus a free answer. It always sends nothing outside (drafts only) and never stores pasted messages.
2. Call make_runnable with the answers and the steps of one run (does). If a rule has a number, ask where it comes from; one with no source is saved as an assumption.
3. Show me what it returns: the whole spec, the made-up example card and the "why this one?" exchange. Ask "Run it on a schedule?" Yes / Change.
4. On Yes: check each connector it reads for real (list one draft, one event) and call schedule_system with what you verified and whether this app can make cloud tasks (host). Never mark a connector done because I said so.
5. Create the scheduled task it returns, exactly: a cloud task, or a desktop task if it runs only on my computer or there's no cloud. If this app can't, give me the steps one at a time with "Looks right / Looks wrong?".
6. End with the one line it gives you about "ask before acting" and read-only connections.`,
  },
  {
    id: "persona-migrate-playbook",
    title: "Make Systems from my playbook",
    description: "Converts your hand-written playbook sections (Proposal, Research, Outbound...) into Systems with zero rules lost. One approval card.",
    args: [],
    text: () => `Convert my Persona playbook into Systems.

1. Call playbook_sections. Every rule line is numbered (S1.R1…).
2. Group the sections by job: one System per kind of deliverable (Proposal, PDF design, Research, GTM diagnostic, Outbound, Meta ads, Email...). A design or format section joins the System whose deliverable it shapes, as quality_bar, structure or style_reference.
3. Build each System with the full schema. Put every numbered rule line into some element (a decision, research step, structure test, quality bar item, ask_first or need) and list its id in that element's from. A rule that serves more than one job goes in each of those Systems (the same id in each): when a System runs, the old sections no longer load. Link each team lesson into the decision for its job, with the lesson id in from.
4. Whys: use the reason in the text; otherwise write your best guess marked (guess). applies_when: the job, plus any account attributes the text names.
5. No client names or numbers.
6. Call migrate_playbook once with every System and the section ids it replaces. If Persona says rules were lost, put them in and call it again.
7. Show me only the card. Nothing changes until I tap Approve; the old sections stay, read-only, until I delete them.`,
  },
);

// The prompts name tools by their old names; the AI sees save / vault / system (v9 P7).
for (const p of PERSONA_PROMPTS) { const t = p.text; p.text = (a) => renameRefs(t(a)); }
