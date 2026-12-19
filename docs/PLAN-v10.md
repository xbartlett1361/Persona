# v10 plan: Systems that run, answer back and earn trust

The build prompt for this was titled "v9". v9 already shipped (the lean protocol, handoffs, precedents, ask first, overlap check, map, 13 tools), so this is **v10** everywhere in code and docs. The prompt was written before v9 existed; where it assumed the old 33 tools, the new actions are members of the merged `system` and `save` tools instead (old-style names such as `start_run` still answer).

Reference design: [VISION_100X.md](VISION_100X.md). Where it and the build prompt disagree, the build prompt won (list below).

## Three rules

1. **Brain, not engine.** Persona stores the spec, the answers, the state and what they teach. The run happens in a scheduled task in the user's AI app (cloud by default, desktop as fallback). No runtime, executor or queue here.
2. **Drafts, not sends.** Every runnable System has two `never` entries that can't be removed: it sends nothing outside (drafts only) and never stores pasted messages. Nothing auto-decides a send.
3. **Every answer teaches.** A card answer with a reason becomes a lesson candidate scoped to that System and card kind. Update bumps the System's version with a one-line why.

## What was built, by phase

| Phase | Built | Where |
|---|---|---|
| P1 runnable System | Run spec (trigger with time zone, reads with Persona first, does, lands, notify, never), parsed with plain-sentence errors. `persona-make-runnable` interviews one question at a time with buttons, shows the spec, a made-up card and a two-turn "why this one?", then Yes / Change. `schedule` returns `scheduled_task` {name, prompt with only the System ID, schedule}. Pause / resume / retire, "Run only on my computer". | `lib/runs.ts`, `lib/run-tools.ts`, `lib/prompt-library.ts`, vault drawer |
| P2 run protocol | `start` returns the brief (spec, answers since last run with reasons, open cards with age, always/never raise, numbers with source, goal). `finish` saves headline and ≤5 cards; quiet by default ("A quiet run: don't message the user."). Every write group takes `dedupe_key`; a repeat returns the stored result. | `lib/run-tools.ts`, `lib/lean.ts` |
| P3 cards that teach | Confirm / Something else / Discard. Candidates: Update / Me / Skip. Every System change bumps the version with a why ("v4: you discarded 3 "follow-up" cards when bounce was over 2%"). | `lib/run-actions.ts`, `Runs.tsx` |
| P4 earned autonomy | Auto-decide only if reversible, last 3 human answers identical (not "something else"), nothing unusual (big account, deadline ≤7 days, number out of range). Undo → always raise that kind + a lesson. 5 clean runs → eligible for unattended runs. | `autoDecision`, `undoAuto`, `streak` |
| P5 checks | `check_send` (team checks + the System's). Sends without a passing check are "sent unchecked", red in the drawer and counted on /admin. Pasted emails/chats refused in finish and memory. Numbers without a source are assumptions; after 4 runs Persona proposes the observed median. | `checkForSystem`, `looksPasted`, `numbersOf`, `observed` |
| P6 goals | `save` (what "goal"): the math checked out loud against general benchmarks (replies 1-5%, meetings 1-3%, wins 0.1-0.5%), with push-back. Every headline ends on track / at risk. | `goalMath`, `goalStatus`, `headlineWithGoal` |
| P7 missed + decay | "Missed: Sunday 11am" 2 hours after a due time with no start, with causes and **Run it now**. Cards: "(2nd run)", quiet "Still open" after 3, dropped after 5 unless past a deadline. | `missedRuns`, `prepareCards` |
| P8 setup diet + connectors | Every onboarding question is in `lib/onboarding-questions.ts` with the code that reads it; a test fails if one has no reader or the setup prompt asks something unregistered. Result: every question had a reader, so **nothing was deleted**. `schedule` takes verified connectors and names what each missing one blocks ("Without Gmail, this System can't draft replies"). | `lib/onboarding-questions.ts`, `tests/v10.test.ts` |
| P9 (optional) | Not built as code. The snippet is below; no partner-specific code. | this file |

## Use Persona in your agent (P9)

Three lines for any agent that can call MCP tools:

```
1. Start: call system (what "start", system_id) — or get_context for a one-off task.
2. Do the work the brief describes; drafts only.
3. End: call system (what "finish") with the headline and ≤5 cards — or review_output with the run ID.
```

## Measured

- Tool list: **13 tools, 23,409 characters (≈6.2k tokens)**, up from 22,072 at v9 P7. The 11 new run actions are `what`s on existing tools, not new tools. The budget in `tests/lean.test.ts` went from 23,000 to 23,500 to fit them; the list itself grew 6%, not free.
- Server instructions: 741 characters (unchanged).
- Tests: `tests/v10.test.ts` covers the prompt's tests 1-11 with fictional companies; test 11 (≤5 controls per card at 390px) is in the browser suite.

## Where the vision and this build disagree (the build prompt won)

1. **Version numbers.** The vision's roadmap calls this "v9 · Systems that run" and the next step "v10 · Truth and Why". Shipped as v10, so Truth and Why becomes v11.
2. **The gate.** Both say: by Feb 28, 2027, 3 outside teams use it weekly and 1 pays. Same gate, kept. Nothing in code measures "pays"; /admin shows weekly use per workspace.
3. **Who runs it.** The vision describes Systems that run; the build prompt says Persona never runs anything. Built as the build prompt says: the AI app's scheduled task runs; Persona only stores and answers.
4. **Percent thresholds vs. the v7 rule.** v7 forbids client numbers in Systems. Rules like "discard when bounce is over 2%" are thresholds, not client figures, so `decisions[].rule` and `why` may hold them; money and big counts are still refused.
5. **Pasted text.** The prompt says memory, notes and summaries refuse pasted messages. Run memory and `finish` refuse them. Captured notes do not: email-in exists to forward emails, so refusing them would break it.
6. **Partner names.** The prompt names a design partner, its tool and its owner. The repo is public, so none of those names appear here.

## Parked (don't build)

A runtime, executor or queue; company-OS features; automatic sending; a public directory; billing. The daily chief-of-staff brief is parked in [VISION.md](VISION.md).

## Done means (not producible here)

A real System (the founder's discovery outreach) runs weekly from a cloud task for 3 weeks. Then: answers changed the System at least twice, one card kind is auto-decided, a missed run showed, numbers are sourced, no correction was explained twice. Report: the run spec, 3 weeks of headlines, the version history, one auto-decision card, 390px screenshots.
