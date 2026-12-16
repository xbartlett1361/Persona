# v8 plan: fewer, better suggestions · Systems that explain themselves · a one-screen vault · onboarding that installs Systems

## What's wrong today (found in the code)

1. **Every card asks for automations.** The server instructions say "After any draft you MUST call review_output with … up to 2 automation ideas", and the review card shows them as "Your 30%" Build/Skip rows. A widget gets automation ideas because every draft does.
2. **Every card lists every System candidate.** `suggestions()` loops over every kind of job in the workspace, not the one just done. A widget card (task type `unclear` or `code`) shows "Make this a system?" rows for proposals, cold emails and anything else that ever qualified.
3. **One heavy run qualifies.** 10 tool calls, 15 turns or 2 files makes a run "heavy", which alone triggered a System suggestion. Building a widget is heavy and is done once.
4. **Personal and school work are explicitly allowed** to get System suggestions.
5. **Lessons don't know a one-off from a habit.** Any draft can propose lessons, and the first run of any job type asks for a process trace, including internal builds.
6. **A System doesn't say what it is.** The preview is five labels (Job · Research · Decisions · Structure · Needs from you) with counts. Nothing says what you get every time, when it runs, or what happens in what order.
7. **The vault is eight areas deep.** You · Team · Accounts · Runs · Inbox · Last 30 days, a ⋯ menu with 13 entries, tabs inside each area. On a phone it takes several screens.
8. **Onboarding teaches but installs nothing.** You connect and paste the setup prompt; you get lessons and a profile, and Systems only appear weeks later if the thresholds trip.

## The rule Persona was missing: the work ladder

Two questions decide what a piece of work deserves: **will it happen again** (repetition) and **does it have moving parts** (complexity: research to do, choices that change per account, something only you add).

| Rung | What it looks like | What Persona keeps |
|---|---|---|
| **One-off** | A widget, a fix, a trip plan, a single internal doc. The AI says `recurrence: "one_off"`, or it's internal work (code, build prompt, internal doc, school, personal, other) that hasn't repeated. | Nothing by default. At most one lesson, and only a general one (it applies beyond this kind of job). No System, no automation ideas, no process trace. The card says **One-off**. |
| **Lessons** | Work that repeats but is simple (quick replies, short posts), or client work that hasn't repeated enough yet. Internal work that repeats 3+ times in 60 days. | Lessons, every day. No System suggestion. |
| **System** | You asked ("every week", "for every client"), **or** all of: it repeats (3+ in 60 days, or 2+ when the AI says it recurs), it takes time (a typical run ≥ 20 min, or a heavy run when time isn't known), and it has moving parts (3+ research steps and choices with a reason, plus something only you add). | One suggestion, for this job only, with the reason in numbers: "4 in 60 days · ~2 hrs each · changes per account". |

How Persona knows: it counts runs per job type, reads the time each took, and reads the process trace (research steps, decisions, what the user supplied). The AI adds one field it can judge and Persona can't: `recurrence` (one_off / recurring). Internal types are one-off until they repeat.

Automation ideas from the AI are shown only for "Find my 30%" or for work on the System rung. The data-backed one ("you've explained your PDF format 3 times") stays, except on one-offs. Other System candidates no longer ride on unrelated cards: they wait in the vault's To review.

## Systems explain themselves

Each System gets an **outcome** (what you get every time, in one line) and a numbered **How it works**, built from its parts:

1. **You give**: what it can't find (ask first)
2. **It researches**: each step and why
3. **It decides**: the choices, and what changes them
4. **It writes**: the sections, in order
5. **You add**: the parts only you can write
6. **It checks**: the quality bar and checks

Plus **Runs when** (the jobs and phrases that trigger it) and **Saves** (~time per run). The same explainer is used in the suggestion preview, the dry-run card, the vault's System sheet and the exported SKILL.md.

## The vault: three things on one phone screen

- **Systems & lessons**: Systems, lessons, voice and rules, examples.
- **Clients & projects**: accounts, groups and plays, projects.
- **Team**: members and invites.

Above them, **To review** appears only when something waits: lessons to approve, a System idea, files in the Inbox, a regrouping. One tap opens it. Everything else (the 30-day numbers, activity, files, prompts, capture keys, kits, export and import, demo, workspaces, how it works) moves to **Settings**. On a phone the three cards fit one screen and open as full sheets; on a desktop they sit side by side.

## Onboarding installs a System pack

Setup gains a step between Connect and Teach: **pick your role, get your Systems**. Each role has a pack of 5–8 Systems for its highest-return recurring work, each with its outcome and an estimate of time saved per week. For example, GTM: outbound sequence, account research brief, discovery call prep, post-call follow-up, proposal, competitive battlecard, LinkedIn post, weekly pipeline update. One tap installs them all; the setup prompt then tunes them from the user's own past work (`update_system`). After day one, Systems are rare (the ladder decides) and lessons come daily.

## Order of work

1. P1: ladder and gating (`lib/systems.ts`, `lib/tools.ts`, `lib/cards.ts`, `cards/card.ts`) with fictional-data tests.
2. P2: outcome and the explainer, used in cards, vault and SKILL.md.
3. P4: packs (`lib/packs.ts`), the install action, the setup step and the prompt.
4. P3: the vault in three sections, To review and Settings, on phone and desktop.
5. Verify: unit tests, browser suites, screenshots, SETUP.md decisions, ship.

## Status

All five steps are built and shipped. Checked by unit tests (`tests/systems.test.ts` v8 1–4, `tests/packs.test.ts`, `tests/cards.test.ts`) and the browser suites: the vault fits a 390×664 phone viewport with no scrolling and shows three columns at 1440×900 with no page scroll; setup installs a pack; a System idea shows under To review only once the ladder says so, and Not now holds it like Skip.

