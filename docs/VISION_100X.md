# Persona: the 100x design

> **Reference only. Don't build anything from this file unless a versioned build prompt (v8, v9, …) asks for it.** Use it to check that each build moves toward this design and doesn't contradict it. If a build prompt and this file disagree, the build prompt wins, so flag the conflict in your report.

As of Dec 18, 2026 · Xander Bartlett

## The one idea

Persona leaves people only the parts of work nobody can automate: intent, taste, relationships and accountability. Everything else arrives already done and checked, waiting for a yes.

Today people do six jobs for their AI that they shouldn't have to. The 100x system takes all six over. What's left is a short daily queue of judgment calls, and each call teaches the system so the same one never comes back.

The unit of work isn't the chat, the task or the document. It's the **decision**: what was chosen, from which options, toward which goal, and why. Keep the decisions and their reasons, and every output can be rebuilt fresh for its exact situation instead of copied from a template.

**Takeaway:** Persona turns one person's judgment into capability the whole team keeps. Every correction is the last time anyone makes it.

## What's broken today

| Job people do for AI | What it looks like today | What takes it over |
| --- | --- | --- |
| Router | Picking the tool, chat or model, then re-pasting context between them | Persona sits under every AI tool, so context follows the work |
| Memory | Re-explaining the client, the voice and past decisions in every chat | State of truth and the Why graph |
| Prompt engineer | Writing long prompts and remembering what worked last time | Systems write the ask; one challenge step makes it better |
| Project manager | Tracking what's due and chasing follow-ups | Goals and signals start work before anyone asks |
| Fact-checker | Checking every claim and catching stale facts | Verifier with receipts; every fact carries a source and date |
| Editor | Fixing the same AI habits and template structure every time | Voice model, sameness check and scoped lessons |

## First principles

When a feature breaks one of these, the feature goes.

1. **The decision is the unit.** Store each choice with its options, reason and result; outputs get rebuilt from those, never copied.
2. **People own intent, taste, relationships and accountability.** Anything else a person has to do is a bug to remove.
3. **Truth is state, not documents.** Every fact carries a source, a date and what it replaced, so stale facts retire themselves.
4. **Every correction is the last one.** A correction becomes a scoped, tested rule in the same run, for that kind of work only.
5. **Check before showing.** Work arrives with its receipts and its guesses marked. People review what's surprising, not every line.
6. **Specific beats random.** Work reads as human because it's built from this recipient's situation and this person's voice. Sameness is measured and blocked.
7. **Think once, run cheap.** Frontier models handle the judgment calls. Steps that never change become code, cached context or small models.
8. **Work starts before the ask.** A booked meeting, a reply or a slipping goal triggers drafted work that waits for a yes.
9. **Autonomy is earned one decision kind at a time,** with evidence, and every auto-decision can be undone.
10. **The system improves itself.** A layer above all tasks reviews the whole history and runs five steps on it, in order: question the requirement, delete, simplify, speed up, then automate.

## The system

Nine layers around one loop. Work comes in, gets understood, is done by the user's own AI, checked and decided on. Every decision flows back into the Systems that made it.

```
 Capture ─────────► State of truth ─────────► Why graph
 (sent work, edits,  (what's true now, with   (each decision: options,
  chats, calendar,    source, date,             reason, outcome)
  CRM, docs)          replaced-by)                   │
                                                     ▼
 Goals ───────────► SYSTEMS ────────────────► Your AI runs it
 (targets + math,    (how each job is done,    (Claude, ChatGPT, agents,
  on track / at risk) rules scoped to when)     schedulers, connectors)
       ▲                  ▲                          │
       ┊ (weekly)         │ every answer teaches     ▼
 Architect ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┘ DESK ◄──────────── Verifier
 (reviews every run,        (only what needs    (receipts, checks,
  deletes, merges,           you, one tap each)  sameness, guesses flagged)
  simplifies)
```

| Layer | What it holds | Where Persona is today |
| --- | --- | --- |
| Capture | Sent work, edits, chats, screenshots, connected apps | Partly built: capture shortcut, learning from sent email (v4) |
| State of truth | People, accounts and facts, each with source, date and what it replaced | New: briefs exist, nothing retires stale facts |
| Why graph | Decisions with options, reasons and results | Partly built: process traces (v7) |
| Goals | Targets, the math behind them, outcome metrics | v9 |
| Systems | Runnable processes with scoped rules and tests | Built in v7, made runnable in v9 |
| Your AI runs it | Host AIs, schedulers, connectors | Not ours to build: we plug in |
| Verifier | Receipts, pre-send checks, sameness score, marked guesses | Partly built: pre-send check (v4), rule scoping (v8) |
| Desk | One ranked queue of decisions | New: review cards exist |
| Architect | Weekly review of every System against the whole history | New |

## A Monday with it (an illustration, not data)

1. **Before the user opens anything.** A prospect replied overnight. Persona read the thread, ran the Call prep System, and drafted a reply with three open times plus a one-page prep. One tap sends it.
2. **Outbound flagged a weak message.** One variant fell below its reply line after 300 sends. A replacement is already drafted from the two emails that got replies, with the reason: both opened with the person, not the product.
3. **The Architect's weekly note.** Two Systems share most of their steps. It shows the merged version and what gets deleted: Merge or Keep both.
4. **The user asks for something.** "Email the schools that went quiet." Persona pushes back once: most are past their buying window. It proposes emailing only the few still in it and a different play for the rest.
5. **The user fixes one draft.** They cut a salesy line, and Persona asks nothing. The next drafts drop that kind of line, and the card notes the lesson and where it applies.
6. **A new teammate starts.** Their first batch is at team quality, because the team's Systems, voice and decisions load for them. Their own corrections stay theirs until the team adopts them.

Target: under 30 minutes a day on the Desk, nearly all of it judgment calls.

## The interface: Desk, Vault, Chat

The user decides on the Desk, looks things up in the Vault and asks in Chat. They never file, tag or organize anything.

**Desk: where you decide**
- One queue, ranked by what moves a goal. The headline gives the count and the time, like "4 need you, about 6 minutes".
- Each card's title is the thing itself, followed by 2 to 3 facts and the finished work, with **Confirm / Change / Not this**. Changing something in place is the lesson.
- A "Decided for you" strip with undo. Open items fade after a few runs, and a good day says "Nothing needs you."

**Vault: where you look**
- Organized by the user's own nouns (Goals, People and accounts, Systems, Truth, Inbox) and built automatically.
- Every item opens on three answers: what it is, where it came from, and when it was last confirmed true.
- Searching with a question returns the decision with its reason and source, not a pile of files.

**Chat: where you ask**
- The answer comes first and fits on one screen. Receipts fold underneath: the rules applied, the facts used with dates, and guesses marked.
- It never lists what it loaded. It pushes back at most once, and only when evidence says the ask misses the goal.
- A chat ends either with the work done or with a card waiting on the Desk.

## How we measure 100x

100x is two numbers multiplied: 10x fewer human minutes per accepted outcome, times 10x more work that runs without being asked. **North Star: human minutes per accepted outcome.** Every number below is a target measured on real runs.

| Competitor claim (unverified) | Our bar | How we measure it |
| --- | --- | --- |
| 90% fewer tokens | 95% fewer tokens per accepted output on recurring work | Tokens per accepted output, a System's run 1 vs run 10 |
| 95% faster deliverables | 10x fewer human minutes per accepted outcome | Desk time plus edit time per outcome |
| 10x faster onboarding | A new teammate reaches team quality in week 1 | Corrections per draft, new hire vs team median |
| Not claimed | Repeat corrections: zero | Share of corrections that match a rule Persona already had |
| Not claimed | Under 2% of outputs read as templates | Sameness score against the user's past work and generic AI text |
| Not claimed | Half of recurring outcomes started before anyone asked | Outcomes started by a signal or schedule, not a prompt |

## Where the hype breaks (don't build these)

- **Watching the screen, clipboard and keystrokes.** That's a privacy failure, and the OS makers own that layer. Persona captures work by permission: sent work, edits, connected apps. It never touches personal accounts or private chats.
- **Compiling every workflow into code.** This works for pulling data, scoring, formatting and routing, but not for judgment or writing. Compile the steps that never change and keep models for the decisions.
- **A critic agent on every output.** Cheap rule checks run on everything. A model critic runs only on work that leaves the company or carries real stakes.
- **Our own model, runtime, browser or IDE.** The labs build those, and Persona sits under them.
- **Auto-sending.** Sends stay human until a System has a long clean streak and the user turns auto-send on.
- **"Not recognizable as AI"** means it reads like the user's best day, not that it hides AI where disclosure matters, like school or regulated work.

## Build order (each version ships only after its gate is met)

| Version | When (target) | What it adds | Gate to pass |
| --- | --- | --- | --- |
| v8 · Trust | Dec to Jan | Data that persists, rules that fire only where they apply | Zero false flags in 2 weeks of real use |
| **v9 · Systems that run** | Jan to Feb | Scheduled Systems, cards that teach, earned autonomy | **Feb 28: 3 outside teams weekly, 1 paying** |
| v10 · Truth and Why | Mar | Facts with dates that retire, decisions with their reasons | Answers cite only current facts |
| v11 · Verify and compile | Apr | Receipts and sameness checks; stable steps become code | Tokens per outcome down 5x on 2 Systems |
| v12 · Desk and Architect | May | One queue for the day; a weekly review that deletes and merges | Under 30 min a day on the Desk, 3 users |
| v13 · Ahead of the ask | Jun to Jul | Signals start the work; new hires load the team on day 1 | New hire at team quality in week 1 |

Every gate is measured on outside users. If the Feb 28 gate fails, v9 gets rebuilt and v10 waits.