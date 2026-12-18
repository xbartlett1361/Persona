# v9 plan: 100x, measured

The prompt: a fast-growing team built an in-house version of Persona and reports 90% less token spend, 95% faster deliverables, 10x faster shipping and onboarding, outputs nobody can tell are AI or a template, and a system that reasons from the whole history of decisions rather than single chats. Goal: replicate it, beat it, sell it to teams that haven't built it.

## 1. The claims, pressure-tested

All of it is secondhand. Each claim, what it most likely is, and what it means here:

| Claim | Most likely mechanism | What it means for Persona |
|---|---|---|
| 90% less token spend | Prompt caching: cached input is billed at about a tenth of the normal input price (less on the newest models). Put the stable context first, cache it, and input spend drops ~90% without doing less work. | Real, but table stakes, not a moat. It's input only; output tokens cost about 5× input. Persona's users are on chat subscriptions, so tokens show up as speed, context room and usage limits, not dollars. What Persona controls is its own overhead (section 3). |
| 95% faster deliverables | One narrow, repeated deliverable where context is pre-assembled and steps are reused (2 hours → 6 minutes). | Plausible for that slice, not for all work. The question is which deliverable. |
| 10x faster shipping and onboarding | New people read decisions with their reasons instead of asking around. | An anecdote until there's a before/after. The mechanism (a why-log) is buildable. |
| Nothing reads as AI or a template | Voice match plus a check against the team's own past outputs. | Measurable: how much the user edits before sending, and overlap with past outputs. Sell it as "sounds like your team", never "undetectable". |
| Reasons from the whole history, not single chats | A decision log across runs: choice, alternatives, reason, the attribute that drove it, outcome. | Persona already stores this per run (process traces, corrections, outcomes) and never aggregates it. That's the gap. |

Five questions for the team that built it (30-minute screen share beats any spec):

1. 90% less than what, measured how: the API bill, tokens per task, or one workflow?
2. Which deliverable got 95% faster? How long before, how long after, how many times a week?
3. Where do the "whys" live (a doc, a database, the repo), and who writes them: people or the AI?
4. What does a new hire do on day 1 with it?
5. What broke, got ignored, or needs constant upkeep? What would they pay not to maintain?

## 2. What "100x" means, so we can tell if we got there

Multiply five measured factors. Each has a number on /admin or in `tests/lean.test.ts`:

| Factor | Measure | Today | Target | × |
|---|---|---|---|---|
| Overhead | Tokens Persona adds to every chat (tool list + instructions) | ≈17.8k → ≈8.9k (v9 P1) | ≤ 6k | 3× |
| Speed | Minutes from `get_context` to a sendable draft | Not measured yet | ⅓ of first measure | 3× |
| Quality | Fixes per draft (/admin) | No outside users, no baseline | ⅓ of first measure | 3× |
| Reuse | Team lessons used by someone other than their author, per week (/admin) | 0 | 2× first measure | 2× |
| Time to first value | Minutes from workspace creation to first review card (/admin) | Measured per workspace | ≤ 10 | 2× |

3 × 3 × 3 × 2 × 2 = 108×. The catch: 100× of zero users is zero. Today there are no outside users, so the first multiplier is people using it, not features.

## 3. Ranked build list

| # | Steal | Mechanism | Persona today | Build | Measure |
|---|---|---|---|---|---|
| P1 | Doesn't waste tokens | Small, unambiguous tool surface; no echoed boilerplate | 66.8k-character tool list; get_context repeated 1.8k of fixed text; the AI echoed a rationale template back | **Done (v9 P1).** Compact shapes, one copy of each, no template, how-to only for this run | Tool list −51%, fixed text −66% (SETUP.md table); budget guarded by `tests/lean.test.ts` |
| P2 | Systems know how they work with other systems | Each System's output is an input to the next | Every run starts over: research is redone for the follow-up and the call prep | **Done.** `inputs_from` + `handoff` on Systems; packs linked (research → outbound → call prep → follow-up → proposal); get_context loads the latest handoff (≤90 days) instead of redoing the work | Research steps and tool calls per deliverable; minutes |
| P3 | Understand why decisions were made, from a high vantage point | Aggregate decisions across runs into precedents with outcomes | Decisions sit on each run, never summed | **Done.** Decisions clustered by job + where + choice, scored by outcome; up to 3 precedent lines per run; vault **Precedents** list | Share of drafts citing a precedent; fixes per draft on those runs vs others |
| P4 | Prompts ask for more | Ask the 1-3 things only the user knows before drafting | `needs_from_you` comes after the draft | **Done.** "Ask first" block (System ask, who it's for, one missing signal); answers kept per account and never asked twice | Fixes per draft |
| P5 | Every output unique | Compare each draft with the user's last sent outputs | No such check | **Done.** 5-word shingles against the user's last 30 drafts; the card flags a reused opener or ≥2 sentences, with a Fix | Max overlap with past outputs; edits before sending |
| P6 | Easier to read; you know where everything is | One map of the vault; a shorter card | Vault in three sections; card shows everything | **Done.** Map (`/`): one find box, every place with counts; the card shows 2 lines and folds the rest | Time to find 5 named things, first session |
| P7 | Fewer moving parts | Fewer tools | 33 tools | **Done.** 33 → 13 tools (12 the AI sees): `save`, `vault`, `system` take `what`; old names still answer | Tool list ≤ 6k tokens |

Order: the plan was P1, then a week of real runs for baselines, then whichever of P2/P3 the data pointed at. P2-P7 were built straight after P1 instead (founder call), so there are no before numbers for minutes or fixes per draft: /admin now records both, plus the v9 line (handoffs, precedents, asks, flagged drafts, fixes per draft with vs without a precedent or an ask). The first real week is the baseline and the test at once.

## 4. Positioning

- Sell "drafts that sound like your team, built from your team's own decisions", measured by how little people edit before sending. Never "undetectable AI".
- Buyer: teams without developers to build this themselves (agencies, GTM teams, consultancies). A team with a dev team builds it in-house, as this one did. That's proof of demand, and proof of who won't buy.
- The team that built it is the best design partner available: they know what mattered and what was wasted.

## 5. This week (repeatable, each with a number)

1. Screen share with the team that built it; ask the five questions. Output: a one-page note of what they built (keep their name out of this public repo).
2. Send one person an invite (/admin → Create workspace for…). Target: one real deliverable of theirs through Persona by Friday.
3. Run 10 real deliverables of your own through Persona. /admin then shows runs, fixes per draft and minutes to first card: the baselines every other number needs.
4. With those numbers, pick P2 or P3.

## Status

- P1 lean protocol: built and tested (`tests/lean.test.ts` through the real MCP route; 206 unit tests; browser suites).
- P2-P7: built and tested (`tests/v9.test.ts`, `tests/lean.test.ts` 6; 215 unit tests; browser suites). Measured: tool list 22,072 characters (≈5.8k tokens, budget 6k), 13 tools; get_context for a cold email 1,379 characters. Not yet measured: minutes and fixes per draft on real work (section 5, step 3).
