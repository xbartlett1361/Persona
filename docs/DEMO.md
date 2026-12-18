# The on-call demo: build a System in under 12 minutes

A prospect watches their best piece of work turn into a System that adapts to a different account.
Everything below is fictional: Northlight Growth (the agency), Tidewater Coffee and Ridgeline HVAC don't exist.

**Before the call (2 minutes, once)**

1. In the vault, ⋯ → Workspaces → New workspace, named after the prospect. Copy its connector link into a fresh Claude chat.
2. Download the three fixture files from your deployment:
   - `/demo/tidewater-growth-plan.md`: the great proposal
   - `/demo/tidewater-call-notes.md`: the call notes behind it
   - `/demo/ridgeline-brief.md`: a second, very different account

## On the call

| Time | You do | They see |
|---|---|---|
| 0:00 | Paste: *"Add two accounts with save (what "place") (kind account), then save their briefs with save (what "brief"). Tidewater Coffee (fictional): family café group, trust high, demand not searching. Ridgeline HVAC (fictional): HVAC contractor, trust low, demand searching."* | Two accounts appear in the vault, live. |
| 1:00 | Attach the proposal and the call notes. Say: *"This plan for Tidewater won. Build a system from this."* | Claude asks where the inputs came from, then runs persona-learn-from-chat (no chat history needed). |
| 3:00 | Claude calls system (what "inputs"), then the **interview card**: 5 questions, one at a time. | "Why a founders' dinner for her and not for everyone?" Answer two, skip the rest. A skipped why stays marked (guess). |
| 6:00 | Claude compiles and calls dry_run_system on Ridgeline. | The **Preview**: Job · Research · Decisions · Structure · Needs from you. |
| 7:00 | Open **Dry run**. | "Adapted: Invite the owner to a founders' dinner (trust is low, not high). How: a cold email with a free audit instead." The same System, a different account, a different move, with the reason. |
| 9:00 | Tap **Save**. Open the vault → Team → Systems. | Growth Plan PDF v1, its 5 rows, Run, ⋯ → Export (a SKILL.md bundle they can take anywhere). |
| 10:00 | Say: *"Run my Growth Plan PDF System for Ridgeline HVAC."* | get_context returns the resolved System; the draft ends with "What I need from you" (at most 7 items, each saying where it goes). |
| 11:00 | Correct one thing ("lead with the ROI table for low-trust buyers"). | The card offers **Update**: Growth Plan PDF v1 → v2 with a one-line diff. |

**If something breaks:** the card previews at `/cards/YOUR_SECRET` (cards 6 to 9) show every System card with the same fictional data, no chat needed.
