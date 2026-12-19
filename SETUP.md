# Persona: setup, connectors, and checklist

Next.js on Vercel, Upstash Redis for storage, an MCP server with eight tools, a live vault, and an onboarding page. Any AI that supports MCP connectors (Claude, ChatGPT and others) does the thinking in chat, on the plan you already pay for. Persona needs no API credits; the only thing that can use them is the optional upload-here path on /start, and only if you add an Anthropic key.

## What's where

```
app/
  page.tsx                          Home: health check (secret, database, MCP self-test, keys, last 5 errors)
  admin/[secret]/                   Workspaces: yours + one per prospect; make active, clone, reset, delete
  cards/[secret]/                   Preview of the in-chat cards with sample data
  capture/[secret]/                 Capture setup: Add to iPhone / Mac → Connect, Chrome extension, by-hand steps behind ⋯
  capture/connected/                "Phone connected ✓" once the shortcut's ping arrives
  vault/[secret]/                   The vault: To review, then Systems & lessons · Clients & projects · Team (one phone screen); ⚙ Settings has the rest
  start/[secret]/                   Onboarding: free in-chat path (connect + paste a prompt); optional paid upload path
  api/[secret]/[user]/mcp/          The MCP endpoint Claude/ChatGPT connect to
  api/[secret]/vault/               What the vault reads and writes (+ JSON/zip/CSV/member exports)
  api/[secret]/onboard/             Onboarding's server side
  api/[secret]/context/             Read-only context for other tools
  api/[secret]/email-in/            Lessons by email (Postmark inbound)
  api/[secret]/slack/               Placeholder (Slack app not built)
  api/[secret]/admin/               Admin page's server side
  api/[secret]/extension/           The Chrome extension as a zip, with this deployment's address filled in (?store=1: laid out for the Chrome Web Store)
  privacy/                          Public privacy page (the Chrome Web Store listing links here)
  api/capture/                      Where the extension and the Mac shortcut send notes (capture key, write-only)
  api/capture/file/                 Where every save path sends files (capture key, write-only, 4.4 MB per request)
  api/[secret]/files/               The vault's uploads (drag and drop; big files go straight to Vercel Blob)
  api/[secret]/files/[id]/          One file for the viewer: original, older versions, text twin, thumbnail
  api/cron/purge/                   Daily: deletes prospect workspaces past their auto-delete date
  api/[secret]/google/start, api/google/callback   Optional Gmail/Drive import
lib/
  types.ts        The data model: items (scope me / team / account), accounts, members, runs
  repo.ts, kv.ts  Storage (one Redis hash per collection, so simultaneous saves don't collide)
  scope.ts        Which workspace a request reads and writes (the active one)
  workspaces.ts   Create / clone / reset / delete workspaces, auto-delete
  linking.ts      Every run links to an account or project: the one given or one named in the task; an unknown name is asked about first
  cards.ts        The in-chat cards: what each shows and its plain-text version
  prompt-library.ts, mcp-prompts.ts   The built-in prompts and the connector's prompt menu
  capture.ts      Capture keys and captured notes
  files.ts        Saving, versions, moving, deleting files (every save path ends here)
  files-shared.ts Destinations and the auto-filing rules (shared with the vault page)
  files-context.ts Which files get_context shows (text only)
  fetch-url.ts    Fetches a public file by URL for a save (public addresses only)
  blobstore.ts    Where originals live: Vercel Blob, or the database for small files until Blob is set up
  twin.ts         Text twins: PDF, DOCX, PPTX, HTML, MD → text
  mac-scripts.ts  The Mac Downloads-folder prompt (shown on the capture page with the key filled in)
  extension.ts    Builds the extension zip
  migrate.ts      One-time upgrade from the old single-document vault (the old copy is kept)
  context.ts      get_context: what the AI may see, routing, two-layer examples, the run record
  routing.ts      Task types → which skills and systems load (client types plus build_prompt, code, internal_doc, school, personal, other)
  specs.ts        Hidden rule specs: where a lesson applies, its checks, its self-test, the guess for old lessons
  check.ts        The pre-send check: runs only the rules that apply; judgment checks go back to the AI
  projects.ts     Projects, and "New account: X? Account / Project / Neither" (never created silently)
  accounts.ts     Axes, signals, similarity, diagnosis, proposed groupings, starter kits
  judging.ts      Lesson stats by group, conflict flags, promotion
  tools.ts        The MCP tools and their descriptions
  lean.ts, tool-names.ts  What the AI reads about the tools: compact shapes, and the 23 small tools folded into save / vault / system (old names still answer)
  handoff.ts      v9 P2: what one System passes the next on the same account
  precedents.ts   v9 P3: past decisions grouped and scored by outcome
  askfirst.ts     v9 P4: the 1-3 questions only the user can answer, asked before drafting
  overlap.ts      v9 P5: flags a draft that reuses an opener or sentences from the user's past drafts
  prompts.ts      Every prompt Persona sends to Claude, in one place
  llm.ts          The only code that calls Claude
  extract.ts      PDF / DOCX / TXT / MD / EML / MBOX → text
  onboard.ts      Paid path: learn, pitch, correct (onboard-records.ts turns what was learned into records; both paths use it)
  grouping-shared.ts  "Group by" buckets on the vault
  exchange.ts     Exports and import
  inbox.ts        Emailed lessons → pending lessons
  kits/           Starter kits (agency: "Client"; founding GTM team: "Account"): add a file to add a kit
  model.ts        The onboarding model: standards, formulas, segments, plays, corrections
  setup.ts        save_onboarding's checks: level, kit pick, divergence test, conflicts
  systems.ts      Systems: the work ladder (one-off / lessons / System), schema checks, suggestions, the explainer, the first draft from traces, resolving a System for one account, dry run, scoring, SKILL.md export, playbook migration
  packs.ts        Starter System packs per role (GTM, agency, founder) with time-saved estimates; onboarding installs one
  system-tools.ts The System tools (inputs, interview, dry run, save, skip, update, test, migrate, approve)
  demo-system.ts  The fictional demo System and accounts (cards preview, docs/DEMO.md)
cards/            The card script and styles (bundled by scripts/build-cards.mjs before build/test)
extension/        The Chrome extension (Manifest V3); see extension/README.md. Packed by scripts/build-extension.mjs
store/chrome/      Chrome Web Store listing: LISTING.md (text, permission reasons, submit steps), icon, screenshot, promo tile
tests/            npm test (no test calls the real Claude API)
docs/             DEMO.md (the 12-minute on-call demo) and VISION.md (what isn't built yet)
public/demo/      Fictional files for the demo
```

---

## 1. Deploy (no terminal)

The code is already in your GitHub repo `xbartlett1361/Persona`. You don't need to upload anything.

**Pick your secret first.** Make a long random string of **letters, numbers and dashes only** (no `/ ? # % &`), 30+ characters. Use a password manager's generator with symbols turned off. Example shape: `pk7-Qm2xV9rT4wLs8nB3hY6cJ1dF5gZ0`. Anyone with this string can read and change the vault, so don't show it on screen.

1. Go to **vercel.com** → **Sign Up** → **Continue with GitHub** (the free Hobby plan is fine).
2. Click **Add New…** → **Project**.
3. Find **Persona** in the list → **Import**. (If it's not listed, click **Adjust GitHub App Permissions** and give Vercel access to the repo.)
4. On the configure screen, leave Framework = **Next.js**. Open **Environment Variables** and add:
   - Key: `DEMO_SECRET`. Value: your secret.
5. Click **Deploy**. Wait about a minute. The app is live, but it has no database yet.
6. In the project, open the **Storage** tab → **Create Database** → under Marketplace pick **Upstash** → **Upstash for Redis** → **Continue**.
   - Plan: **Free**. Region: **Washington, D.C., USA (iad1)**, the same region as Vercel's default (faster). Name it anything → **Create**.
   - When asked to connect it to a project, choose **Persona** and leave all environments ticked → **Connect**.
7. Redeploy so the app picks up the database keys: **Deployments** tab → the top deployment → **⋯** → **Redeploy** → **Redeploy**.
8. Open `https://YOUR-PROJECT.vercel.app/`. You should see ✅ for DEMO_SECRET, the database and the MCP self-test. A ❌ tells you exactly what's missing.
9. Open `https://YOUR-PROJECT.vercel.app/vault/YOUR_SECRET`. You should see You · Team · Accounts and a green **Live** dot. Copy your connector link under **You**. (A fresh install starts with SAMPLE data, which only reaches the AI while **⋯ → Show sample data to the AI** is on.)

Changed a setting later? Env vars only take effect after a **Redeploy** (step 7).

**Database check.** Open `https://YOUR-PROJECT.vercel.app/admin/YOUR_SECRET`. The top row says **Database · Connected**, the last write time, and a key count per workspace. Persona reads either naming scheme: `KV_REST_API_URL` + `KV_REST_API_TOKEN` (what the Vercel Storage tab adds) or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, with or without a custom prefix (`STORAGE_KV_REST_API_URL`…), or an Upstash `KV_URL` / `REDIS_URL` connection string. With none of them, production never falls back to memory: saves fail with "Persona couldn't reach its database just now, so nothing was saved. Try again in a minute.", and /admin shows a red line naming the variables to add and the storage-like ones it did find. Memory-only mode exists for tests and local demos only, behind `PERSONA_MEMORY_MODE=1`; never set it on Vercel.

---

## 2. Connect the AI tools

MCP URL format:

```
https://YOUR-PROJECT.vercel.app/api/YOUR_SECRET/USER/mcp
```

`USER` is the person's link name: lowercase letters, numbers or dashes. Their display name can have capitals and spaces ("Jordan Lee" shows as typed; its link name is `jordan-lee`). A link typed with capitals still reaches the same person. It decides whose personal ("Only xander") profile and lessons are used. Suggested setup: **Claude = `xander`**, **ChatGPT = `teammate`**. That makes the checklist below also prove "my personal lessons don't leak to my teammate." New people get their own name via **Invite a member** (section 6).

### Claude (claude.ai)

1. **Settings** (or **Customize**) → **Connectors** → **Add custom connector**.
2. Name: `Persona`. URL: `https://YOUR-PROJECT.vercel.app/api/YOUR_SECRET/xander/mcp`. Leave the advanced/OAuth fields empty → **Add**.
3. Open the connector you just added → **Tool permissions**: set the tools to **Always allow**. Otherwise Claude pops an approval box on every save, which breaks the flow on a live call.
4. In a new chat, open the **+** / tools menu under the message box and make sure **Persona** is switched on.

Notes: the Free plan allows one custom connector. On a Team/Enterprise plan, an Owner may have to add it under organization settings first.

### ChatGPT (developer mode)

1. **Settings** → **Apps** (older UI: **Connectors**) → **Advanced settings** → turn on **Developer mode**.
2. Back in **Apps** → **Create** (sometimes a **+**).
   - Name: `Persona`. Description: `Shared context and lessons`.
   - MCP Server URL: `https://YOUR-PROJECT.vercel.app/api/YOUR_SECRET/teammate/mcp`
   - Authentication: **No authentication**. Tick **I trust this application** → **Create**.
3. In a new chat: **+** → **More** → **Developer mode** → turn on **Persona**.

**Read-only caveat:** some ChatGPT plans only allow read actions from custom connectors, and ChatGPT may ask you to confirm any write. That's fine: the new-hire step only needs `get_context`, which is marked read-only. If ChatGPT refuses a save, it's told to say exactly: *"Saving isn't available in this app. Open the vault to save."* To force that behaviour (so the demo never depends on ChatGPT's plan), open the vault → **Team → People** → edit **teammate** → tick **Read-only from chat**. Persona then answers every save from that link with the same sentence.

---

## 3. Standing instruction (paste into both)

- **Claude:** Settings → **Profile** → "What personal preferences should Claude consider in responses?"
- **ChatGPT:** Settings → **Personalization** → **Custom instructions**.

Use a **separate demo account** if you can, so your real preferences don't surface on a screen share.

```
I use Persona (a connected MCP tool) as my shared memory for work.

1. Before any writing, research or planning task, call Persona's get_context FIRST, every time, including in new chats. Pass the client's name whenever the task is for a client. Don't ask me for background Persona can give you.
2. Diagnose first: state the account's diagnosis in one line before drafting. If get_context or vault (what "diagnosis") says signals or the brief are missing, research the client on the web and save them with save (what "brief"), then continue.
3. Reuse reasoning from other clients, never their sentences, and never name another client. Write [[YOU: …]] where only I can write the line.
4. After every draft, call Persona's review_output with the run ID (rationale with every lesson you followed in rules_applied, the draft itself, where my taste matters, next prompts, proposed lessons, up to 2 automation ideas). Lessons and suggestions go in that card, never as questions in chat. Don't repeat the card in chat. If I say "Show the Persona card", show its plain-text version.
5. When I correct your output or state a preference, call review_output again with the same run ID and only the new lessons.
6. When I tell you how something went (replied, meeting, won, lost, no response), call save (what "outcome") with the run ID from get_context.
7. When I approve a final draft, offer to save it with save (what "example"), including pattern notes (the reusable reasoning, no client names) and why it worked.
8. When I share my own past work so you can learn how I work, follow the persona-setup prompt's 8 steps: save_onboarding with the inventory first, then everything else in one save_onboarding call, then show_learned_profile (I correct up to 3 things and pick a side on each conflict), then ask who I'm working on this week and draft for them.
9. When I ask you to save a single section of how I or the team work (voice, proposal structure, email style), use save (what "profile").
10. When get_context says I have unprocessed notes, finish the task first, then offer once to process them with persona-process-notes.
11. When you make me a file, offer to save it to Persona (save (what "file") for text, open_save_box for PDFs and images).
```

### The tools

13 tools (12 the AI sees; `save_upload` is the save box's own). `save`, `vault` and `system` each take `what` plus that job's fields; a call with the wrong fields gets back the list it needs. The 23 tool names they replaced (v9 P7) still answer, so a chat with an old tool list and a card rendered before the change keep working.

| Tool | What it does |
|---|---|
| `get_context` | Call first. Loads your voice, the playbook for this task type, lessons, the client brief, and pattern notes from similar past accounts. Records a run and returns its ID. The same task asked again within 12 hours counts as a redraft of the first run. Pass `client` for an account or `project` for a project. A name Persona doesn't know comes back as `needs_confirmation`: nothing is created until the user answers. Read-only for your data. |
| `tidy_rules` | **Card.** Saves a spec for each lesson (self-tested); the card lists only the rules whose scope changed. |
| `save_onboarding` | Free onboarding (the persona-setup prompt). First call with only the inventory: Persona answers with the level (0–3), the starter kit it picked and what to ask for. Second call: standards, formulas, accounts with signals (known or guessed), segments, plays, conflicts, starter lessons. It enforces the checks itself: every rule, formula, play and lesson needs a source link; no client names, numbers or results in formulas, plays or standards; at most 5 formulas, 3 active axes, 10 starter lessons, 3 corrections. Rejected items come back with the reason. Segments need 5 accounts; with fewer, the kit's axes and plays apply. |
| `review_output` | **Card.** Required after every draft. The first draft of a task type also needs a process trace (inputs, research steps, your instructions, corrections, decisions and the account attribute behind each, what only you could add, effort), sent in a second call with only `process`. Starts with the receipt line ("Applied 4 team lessons · avoided 2 past corrections", hidden when nothing applied), then the lessons the draft breaks with a **Fix** button ("Breaks 1 lesson: price on page 1"), then why it looks like this, lessons (Me / Team / Skip) and "Your 30%" (Build for me / Build for team / Skip). Keeps the draft on the run so Persona can compare it with what's sent. Also returns the full plain text. |
| `show_learned_profile` | **Card.** The teach-back: formulas, voice, segments, plays and conflicts, one line each, tap to open. Each has a Correct field (up to 3 corrections; each becomes a lesson and overrides what was extracted). Each conflict shows two buttons, one per side; the choice becomes a team lesson. |
| `open_save_box` | Card: a save box in the chat. Drop or pick a file (up to 4.2 MB), note, place, Save. It uploads straight to Persona with a 30-minute, write-only token. |
| `system_interview` | **Card.** The interview: one question at a time, at most 5, Next / Skip. Sends all answers back in one message. |
| `dry_run_system` | **Card.** Checks a System against the schema and runs it on an account (a real one, or a fictional one with the opposite attributes): which decisions apply, adapt or don't, research depth, what it needs from you. Required before saving. |
| `migrate_playbook` | **Card.** Turns playbook sections into Systems. Refused if any numbered rule is missing from every System ("2 rules lost: S1.R3 …"). One approval card. |
| `save` · `place` | The answer to `needs_confirmation`: `kind` is account, project or neither. Neither is remembered, so Persona won't ask about that name again. |
| `save` · `lesson` | Saves a correction as a rule for you or the team (optionally one client), with its hidden spec (see "Rule specs" below). Rejected without `applies_when`, or when its check fires on its own "does not fire" example. A lesson for a new kind of account starts as a trial until it wins. |
| `save` · `profile` | Saves a section of how you or the team write and work. |
| `save` · `brief` | Saves a client's or project's brief (and an account's signals). An unknown name asks first, the same as `get_context`. |
| `save` · `example` | Saves approved work: the full text stays with that client; its pattern notes help similar accounts. |
| `save` · `outcome` | Records how a run went (replied, meeting, won, lost, no response) so lessons are judged by results. |
| `save` · `skill` | Adds a skill for you or the team, loaded for the task types it serves. The card's Build buttons call it. |
| `save` · `correction` | The profile card's Correct field: saves the correction as a personal lesson and shows it under that part. |
| `save` · `note_status` | Marks a note processed (with the lesson or skill it became) or dismissed. |
| `save` · `move_file` | Files a saved file (usually one waiting in the Inbox) in a place: me, playbook, best, design or an account. |
| `save` · `file` | Saves a text file the AI made (Markdown, a plan, CSV, HTML) as a Persona file, no upload. Auto-filed like any other save. |
| `vault` · `diagnosis` | An account's signals on the grouping axes, its group, the closest past account, and what's missing. |
| `vault` · `rules` | For Tidy my rules: each lesson without a spec, where Persona guesses it applies now, and where it came from. Read-only. |
| `vault` · `notes` | Your captured notes (from the extension or the Mac shortcut), newest first. Unprocessed by default. Read-only. |
| `vault` · `file` | A saved file's text twin, in parts (an image comes back as the image, a page screenshot with the page's text). Read-only. |
| `vault` · `sections` | The team playbook with every rule line numbered (S1.R1…), plus team lessons. Read-only. |
| `system` · `inputs` | For building a System: the runs of one task type with their process traces, the lessons for it, contrast pairs (what changed between accounts and why), up to 5 interview questions and a first draft. Read-only. |
| `system` · `save` | The card's **Save**: saves a dry-run draft as a System (v1, or the next version of the one it rebuilds). Refused without a dry run. |
| `system` · `skip` | The suggestion's **Skip**: no suggestion for that task type until 2 more runs. |
| `system` · `update` | A correction becomes part of the System: one decision added or replaced, version +1, one changelog line. Same checks as saving. |
| `system` · `test` | Backtest: the System resolved for a past run's account, its checks numbered, and the original output to compare with. Read-only. |
| `system` · `grade` | Scores the backtest draft: countable checks verified by Persona, judgment ones by the AI. Answers "Matches your original on 9/10 checks. Misses: …" and keeps the result on the System. |
| `system` · `approve` | The migration card's **Approve**: saves them all and keeps the old sections as read-only reference. |
| `system` · `runnable` | v10. Turns a System into a run spec: `trigger` (a schedule like "Sundays 11am" with a time zone, or on request), `reads` (Persona first), `does`, `lands` (report, decisions as ≤5 cards, drafts or tasks), `notify` (vault only, or one message when needed) and `never` (two defaults that can't be removed: drafts only, no pasted messages). Answers with the spec, a made-up example card and a two-turn "why this one?". |
| `system` · `schedule` | v10. After the user says **Yes**: checks each connector the spec reads (and says what a missing one blocks), then returns `scheduled_task` {name, prompt, schedule}. The prompt holds only the System ID. Also pause, resume, retire and "Run only on my computer". |
| `system` · `status` | v10. Where a runnable System stands: spec, last runs, streak, missed runs. Read-only. |
| `system` · `start` | v10. Called first by a scheduled run. The brief: the spec, every card answered since the last run with the user's reason, open cards with their age, what to always raise and never raise again, numbers with their source, the goal. |
| `system` · `finish` | v10. Called last. Takes the headline and up to 5 cards (each with a `dedupe_key`). Persona decays old cards, auto-decides the ones it has earned, refuses pasted messages, marks sends without a passing check as **sent unchecked**, and says whether to message the user (quiet by default). |
| `system` · `check_send` | v10. `check_before_send` for a System's draft: the team's checks plus the System's. A send without a passing check shows in red. |
| `system` · `answer` / `undo` / `lesson` / `number` | v10. The vault's card buttons from chat: Confirm / Something else / Discard, Undo an auto-decision, Update / Me / Skip on a lesson candidate, and use / keep / source a number. |
| `save` · `goal` | v10. 1-3 goals with numbers and dates. Persona checks the math out loud against general benchmarks and pushes back when it doesn't add up. |

### Prompts (in the connector's menu and the vault)

Ten built-in prompts. In Claude: the chat's **+** menu → **Persona** → pick one (it asks for any blanks). In any AI: vault → **Team → Prompts** → **Copy**, paste in chat, fill in the [brackets].

| Prompt | What it does |
|---|---|
| `persona-setup` | 9 steps from the files you attach: read and sort (level and kit), standards, formulas worked backward, accounts and signals, segments and plays (the divergence test), reconcile conflicts, teach back, then a real draft for this week's account using its play. Level 0 (almost nothing to learn from) goes straight to draft-and-correct. Never invents facts; guesses are marked. |
| `persona-research-client` | What they sell, to whom and at what price; news, hiring, launches; buyer vs user; proof points; likely bottleneck; every axis. Saves the brief, runs `vault` (what "diagnosis"), names the group and the closest past account. |
| `persona-process-notes` | Captured notes → rules or skills via the review card; drops fluff and duplicates; flags conflicts; marks each note processed. |
| `persona-find-my-30` | Up to 3 parts of your work that aren't taste, as "Your 30%" in the card. |
| `persona-new-hire-test` | "You're new on this team. Draft [deliverable] for [client]. Use only what Persona gives you." Then the review card. |
| `persona-tidy-rules` | **Tidy my rules.** Writes the hidden spec behind every lesson that doesn't have one yet (`vault` (what "rules") → `tidy_rules`), defaulting narrow. You only see a card listing the rules whose scope changed, one line each. Run it once after this update. |
| `persona-learn-from-chat` | **Learn from this chat.** Writes the process trace for work already done in this chat and saves it with `review_output`. |
| `persona-build-system` | **Build a System** for a job: inputs → interview card (≤5 questions) → compile → strip client names and numbers → self-test → dry run → Save. |
| `persona-run-system` | **Run a System** for an account: get_context, ask-first questions, research at the right depth, the draft ending with "What I need from you", then the review card. |
| `persona-migrate-playbook` | **Make Systems from my playbook.** Reads the numbered playbook, proposes Systems with no rule lost, shows one card to approve. |
| `persona-make-runnable` | **Make this System run** (v10): five questions, one at a time, with buttons (when, what it reads, what lands, how you hear, what it must never do) → the spec, an example card and a "why this one?" → **Run it on a schedule?** Yes / Change → connector check → the scheduled task. Ends with the one-line warning: sends without a check show in red. |

Add your own under **Team → Prompts → + Add a prompt** (for the team or just you). They show in the connector's menu too (team ones for everyone, personal ones only for you).

### Cards (MCP Apps)

`review_output`, `show_learned_profile`, `system_interview`, `dry_run_system` and `migrate_playbook` render as interactive cards in chat apps that support MCP Apps (Claude, ChatGPT and others). Nothing to switch on in Persona: the cards are `ui://persona/<version>/...` resources linked from the tools; the version changes with every card update, so Claude fetches the new card instead of showing a cached old one. In Claude, a connector added before this update may need **Settings → Connectors → Persona → Disconnect/Connect** (or remove and re-add) so Claude fetches the new tool list.

- Preview them with sample data at `https://YOUR-PROJECT.vercel.app/cards/YOUR_SECRET`. That page plays the chat app through the same MCP Apps bridge; buttons don't save there, and a log shows the exact tool call each one makes.
- If a card doesn't render, the AI has the full plain-text version. Say **"Show the Persona card"** and reply in chat ("1 me, 2 team", "build A for me").
- The card's buttons save through Persona's own tools, so a read-only teammate gets *"Saving isn't available in this app. Open the vault to save."* on the button itself.

---

## 4. Workspaces (one per prospect)

Open `https://YOUR-PROJECT.vercel.app/admin/YOUR_SECRET` (or click the workspace name at the top of the vault).

- **My workspace** is your real data. It never auto-deletes and can't be deleted here.
- **+ New** → name it after the prospect → *Start*: the starter kit, or **My playbook** (your team voice, skills, systems, prompts and grouping axes; never your clients, examples, lessons or runs) → **Create**. Prospect workspaces auto-delete after 14 days (change it per workspace, 0 = never).
- **Activate** before the call. Every connector link (xander, teammate, anyone you invited) and the vault now read and write that workspace. Nobody re-adds a connector.
- **More → Save start** / **Reset** work per workspace (the vault's **⋯** menu acts on the active one).
- **More → Delete** removes every item, account, run, note and uploaded file text, then says *"Deleted, nothing kept."* If it was active, the links fall back to My workspace.
- Auto-delete runs daily (Vercel cron, `vercel.json`) and whenever the admin page opens. Optional: add `CRON_SECRET` in Vercel → Settings → Environment Variables so only Vercel can call the cron.

## 5. Pre-call checklist (about 10 minutes)

Have the vault open in a browser tab next to the chat.

0. **Workspace:** admin page → create the prospect's workspace (or pick it) → **Activate**. The vault's top bar shows its name.
1. **Reset:** vault → **⋯** (top right) → **Reset demo**. Set the vault up how you want prospects to see it, then **⋯ → Save demo start** once. **⋯ → Show samples** if you want the SAMPLE data visible to the AI.
2. **Routing.** In Claude: *"Write a cold email to a gym owner."* → the first line says `Persona loaded N items`, and the second names the task type. The email skill and outbound system are in; the proposal skill isn't.
3. **Unknown client.** *"Draft a proposal for Client A."* → no brief, so Claude researches and calls `save` (what "brief") with signals. A toast says **New account** and the tile **glows green within ~2 seconds**. Nothing on screen switches by itself.
4. **Diagnosis and the card.** The draft opens with a one-line diagnosis; then the **Persona card** appears (receipt · up to 3 rows: misses, lessons, your 30% · **Why** folded). Click **Me** on a lesson → it glows in the vault within ~2 seconds. If no card shows, say "Show the Persona card".
5. **"Me" lesson stays private.** In Claude (xander): correct something → **"for me"** → it appears under **You → Lessons**. Switch **⋯ → Viewing as** to teammate: it's not there. In ChatGPT (teammate): get context for a proposal → that lesson is absent.
6. **Team lesson is shared.** Correct something → **"for the team"** → it appears under **Team → Lessons** → ChatGPT gets it.
7. **No copy-paste.** Save an approved example for Client A with pattern notes. Then ask for a similar Client B → B gets A's pattern notes but none of A's text or name.
8. **Outcomes.** *"That email got a meeting."* → Claude calls `save` (what "outcome") → the run shows **Meeting booked** and the lessons it used get a data point.
9. **⋯ → Reset demo** again before the call. It also clears notes captured since the demo start, and the **Last 30 days** strip goes back to the demo start's numbers.

If something breaks: refresh the vault. Tool errors start with `Persona couldn't …` and say why. The home page lists the last 5 errors.

---

## 6. Onboarding page (/start): free by default

`https://YOUR-PROJECT.vercel.app/start/YOUR_SECRET?user=xander` walks someone through onboarding **inside the AI chat they already use** (Claude, ChatGPT, or any assistant that supports MCP connectors), so it costs nothing beyond the plan they already have:

1. Pick their AI (Claude / ChatGPT / Another AI) and follow the connect steps shown for it (the page shows their connector link with a Copy button).
2. **Your Systems:** pick a role (Founding GTM, Agency, Founder) and install its starter Systems in one tap: 5 to 8 jobs that come back every week (outbound sequence, account research, discovery prep, proposal…), each with what you get every time and the hours it saves. Tap one to see its steps. Skip is fine.
3. Start a new chat, attach 3 to 10 things they wrote (proposals, decks as PDF, sent emails), and paste the prompt the page gives them.
4. The AI shows "Here's what I learned about you" (voice, templates, research, past clients by signal, open pipeline), takes up to 3 corrections, saves it all with `save_onboarding`, then asks "Who are you pitching this week?" and drafts with `get_context`. When a starter System covers a deliverable, the setup prompt tunes that System (one `system` (what "update") per place your work differs) instead of writing a separate formula. Everything shows up in the vault live.

**Why API credits are separate from a Claude subscription:** a Claude Pro/Max/Team plan covers chatting in Claude. When a *server* (like Persona's) calls Claude on its own, Anthropic bills that per use through an API key from platform.claude.com, which is a separate account and bill. The free path avoids that entirely, because Claude does the reading in your chat and Persona only stores the result.

### Optional: upload here instead (uses API credits)

At the bottom of /start, under **Advanced** (closed by default, so the page shows only the free path), "Upload files here instead" lets someone upload files (PDF, DOCX, TXT, MD, .eml, .mbox) and have Persona call Claude itself (model `claude-opus-5-5`). It only works if `ANTHROPIC_API_KEY` is set in Vercel, and each run is billed to that key (typically cents). To make sure nothing ever bills: Vercel → Settings → Environment Variables → delete `ANTHROPIC_API_KEY` → Redeploy. The home page then shows ➖ ANTHROPIC_API_KEY "not set (fine)".

Uploads are limited to 4.5 MB per batch (Vercel's limit).

### Optional: Gmail and Drive import (off by default)

Read-only: the last 40 sent emails and your 15 most recently edited Google Docs. The access token is used once for the import and never stored.

1. **console.cloud.google.com** → create a project (any name).
2. **APIs & Services → Library**: enable **Gmail API** and **Google Drive API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding/Audience): User type **External**, app name "Persona", your email as support and developer contact. Under **Data access / Scopes** add `gmail.readonly` and `drive.readonly`.
4. **Audience → Test users**: add the Google accounts that will try it. While the app is in **Testing** mode, only listed test users (max 100) can sign in, and Google shows an "unverified app" warning (click **Continue**). Going beyond that means Google's verification review, which for Gmail read access includes a security assessment.
5. **Clients → Create client** → type **Web application**. Authorized redirect URI: `https://YOUR-PROJECT.vercel.app/api/google/callback` (exactly). Copy the **Client ID** and **Client secret**.
6. Vercel → Environment Variables: `GOOGLE_IMPORT` = `on`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Redeploy.
7. The upload-here section of /start now shows **Import from Gmail and Drive (read-only)**. This path uses API credits. (Free alternative: connect Gmail and Drive inside Claude itself and say "also read my last 30 sent emails" during onboarding.)

---

## 7. Members, exports and lessons from outside chat

**Members** (vault → Team → People). xander and teammate see every account, as before. **Invite a member** gives a name, role, optional work email and the accounts they may see. They get the team playbook plus only those accounts (and any account they create themselves). The invite screen gives you their connector URL and onboarding link. **Offboard** switches their connector off and downloads their export (personal sections, lessons and examples they saved, their runs). Their team contributions stay. **Reactivate** undoes it.

**Exports** (vault → **⋯** → Export):
- Everything (JSON): the full workspace. This is the file **Import JSON…** takes back (import replaces everything, so export first).
- Markdown files (zip): one .md per item, in team/, people/NAME/ and accounts/SLUG/ folders.
- Accounts for Clay (CSV): one row per account with every signal and its group.

**Read-only context for other tools:**

```
GET https://YOUR-PROJECT.vercel.app/api/YOUR_SECRET/context?task=Draft+a+proposal&account=Acme&user=xander
```

Returns JSON (the markdown plus what was used and why). Add `&format=md` for plain markdown. Same privacy rules as get_context, and nothing is written.

### Email lessons to Persona (Postmark inbound, about 10 minutes)

I used **Postmark** rather than Resend. Postmark's inbound webhook sends the whole email (sender, subject, text) in one request and gives you an address that works without owning a domain. Resend's inbound needs a verified domain and a second API call to fetch the body.

1. Sign up at **postmarkapp.com** (the free developer plan, 100 emails a month, is plenty).
2. Create a **Server** → open its **Default Inbound Stream** → **Settings**.
3. **Webhook URL**: `https://YOUR-PROJECT.vercel.app/api/YOUR_SECRET/email-in` → **Save**.
4. Copy the **inbound address** shown there (something like `abc123@inbound.postmarkapp.com`). Save it as a contact called "Persona".
5. Email it lessons. Each bullet line (`- …`) becomes one lesson; with no bullets, the subject does. They land as **Pending** in the vault's Lesson inbox. Approve each as Team, Only one person, or one account. Nothing pending ever reaches the AI.
6. Add members' work emails in the vault so their emailed lessons are credited to them.
7. **Files by email:** an email with attachments saves each attachment as a file instead (no lessons). The email's text becomes the note; a line `to: Sparcle` (or the subject `to: Sparcle`) says where they go, otherwise Persona files them as usual. Signature logos (inline images) are skipped. Files from someone who isn't a member wait in the Inbox for anyone to file. Keep attachments under about 3 MB per email (a Vercel function takes 4.5 MB per request, and email encoding adds a third).

8. **Bcc it on emails you send** that the AI drafted: Persona learns from your edits (section 9). **Forward a client's email** to it: the client's words become an account lesson.

Any other service that POSTs JSON with `from`, `subject` and `text` (and `attachments` with `filename`, `content` in base64) to the same URL works too.

### Capture notes and files from anywhere (Chrome extension, Mac, iPhone, email)

Notes land in the vault's **Inbox** (the first section, above You) as raw text with a link to where they came from. Nothing reaches the AI as a rule until it's processed: `get_context` only says *"N unprocessed notes"* (and shows the 5 newest, shortened) and offers `persona-process-notes` after the task.

**iPhone and Mac: one prebuilt shortcut, 2 taps.** Open `https://YOUR-PROJECT.vercel.app/capture/YOUR_SECRET?user=xander` on the phone (or Mac). It shows one step at a time:

1. **Add to iPhone** → the Shortcuts app opens → **Add Shortcut**.
2. **Connect** → runs the shortcut once with your capture key (made for you if you have none). It saves the key to iCloud Drive → Shortcuts/Persona/key.txt, pings Persona and comes back to `/capture/connected`, which says **Phone connected ✓** only once the ping has arrived. iOS asks twice the first time: *"Allow Save to Persona to access …?"* → **Always Allow**, and file access → **Allow**.
3. Done: share any screenshot → **Save to Persona**. Optional: Back Tap (Settings → Accessibility → Touch → Back Tap → Double Tap → Save to Persona) saves a screenshot with no share step.

A new key (⋯ → New key) shows **Connect** again; tapping it overwrites key.txt. Keys are always shown masked (`pcap_••••••Q_-`); Copy copies the whole key. The hand-built steps are behind ⋯ → **Set up by hand** for when Add doesn't work.

**Owner, once: make "Add to iPhone" work.** The shortcut is built from source (`capture/ios/shortcut.mjs` → `capture/ios/save-to-persona.plist`, no key inside), but Apple only installs signed shortcuts, and signing needs a Mac. Either:

- **Sign it (best):** on a Mac signed in to iCloud, in the repo: `scripts/sign-shortcut.sh`, then commit and push `public/capture/Save to Persona.shortcut`. Add to iPhone and Add to Mac then download it.
- **Or share an iCloud link:** open the signed file (or rebuild it by hand with ⋯ → Set up by hand) on your iPhone → Share → **Copy iCloud Link** → paste it in Vercel → Settings → Environment Variables as `IOS_SHORTCUT_URL` (and `MAC_SHORTCUT_URL` if you want a separate Mac link) → redeploy. Or paste it on the capture page under ⋯ → Shortcut link.

Until one of those is done, Add to iPhone shows **Set up by hand** instead.

**Chrome extension** (LinkedIn, Gmail, any page): pick **Chrome** on the same page → **Download**, unzip, `chrome://extensions` → **Developer mode** → **Load unpacked** → pick the folder → pin it → click it → paste the key → **Save and test**. Then select text → right-click → **Save to Persona**, or **Alt+Shift+S** (**Option+Shift+S** on a Mac). **Files:** right-click a link → **Save link to Persona**; right-click the page or **Alt+Shift+P** → **Save this page to Persona**; **Alt+Shift+X** → drag a box for a region screenshot. On Gmail it sends only the open email's subject and sender, never the email. Details: `extension/README.md`.

**Chrome Web Store (unlisted).** Everything for the listing is in `store/chrome/LISTING.md`: the description, the permission reasons, the data answers, the images, and the submit steps ($5 one-time developer fee; review usually takes 1 to 3 days). Get the package from Capture → Chrome → ⋯ → **Store zip** (`/api/YOUR_SECRET/extension?store=1`, manifest at the zip's root, your address built in, no key). The privacy policy is the public page `/privacy`; set `PRIVACY_CONTACT` in Vercel so it shows a contact. Once approved, paste the item's link in Capture → Chrome → ⋯ → **Store link**: the Chrome setup becomes 3 steps (Add to Chrome → paste key → try it). The zip steps stay behind ⋯ → **Set up by hand**.

**By hand on a Mac** (⋯ → Set up by hand): Finder Quick Action for files, a Services action for text, and an Automator Folder Action on Downloads that asks **Save NAME to Persona?**. In any note, a line `to: Sparcle` (or `to: playbook`, `to: me`…) picks the place.

Capture keys are **write-only**: they can add a note and add a comment to a note they added. They can't read the vault, the context or any other note. The extension and the shortcut never hold the master secret.

```
POST https://YOUR-PROJECT.vercel.app/api/capture
Authorization: Bearer pcap_...
{"text": "...", "source_url": "https://...", "source_title": "...", "app": "browser|gmail|linkedin|mac", "hint": "me|team|account"}
{"url": "https://...", "note": "...", "source": "ios-share"}   (the iPhone shortcut: a shared link)
```

Plain text bodies work too. Add `?reply=text` to get a plain one-line answer back (what the shortcuts show). A bad key answers 401 *"Key not connected. Open Persona → Capture → Connect."*. `POST /api/capture/ping` with a key answers *"Connected ✓"* and saves nothing.

### Files (save once, Persona files it)

Every file gets a **text twin** (PDF and DOCX text, MD/TXT as is, PPTX slide text, HTML readable text; images have none). `get_context` shows only twins (the first lines, plus an id and a vault link); the AI reads the rest with `vault` (what "file"). Binaries never go to the AI, except an image the AI asks for with `vault` (what "file") while processing the Inbox, so it can look at it.

**Where files go.** Every save has an optional note and an optional place: **Auto** (default), **Inbox**, **Me**, **Team playbook**, **Team best work**, **Design**, or an account. On Auto, rules decide (free, instant):

| Rule | Goes to |
|---|---|
| `DESIGN.md`, design system, style or brand guide | Team → Files → Design (loads for proposal, one-pager, deck, ad and UI/PDF tasks) |
| Name, note or text (2+ mentions) matches one account | That account's **Files** (deliverables) or **Brief** (research, notes) |
| Proposal / plan / deck / one-pager | The matching account, and it's marked **Best work** (shows in Team → Files → Best work) |
| Guide / playbook / SOP / system / prompt / process | Team → Files → Playbook |
| Anything else, or a rule that isn't sure (below 70%) | **Inbox** (top of the vault), with a suggestion: **✓** to accept, **⋯ → Move** to change |

Auto-filed files show **Auto-filed · Undo** (Undo puts it back in the Inbox with the same suggestion). Nothing is regrouped silently.

**Your AI files the rest, at no API cost:** the **Process my notes** prompt now also reads the waiting files (`vault` (what "file"); images come back as images), and the Persona card shows **Files to file** with **File it** / a place picker / **Skip**, next to the lessons it proposes. With `ANTHROPIC_API_KEY` set, Persona also asks Claude when the rules aren't sure (API credits), on by default for every workspace; a file stays in the Inbox only when neither is confident. Turn it off at vault **⋯ → AI filing**.

**From chat.** Say "save this to Persona": for a text file the AI made, it calls `save` (what "file") (no upload). For a PDF, image or deck, it opens the **save box** (`open_save_box`), a card in the chat: drop a file or **choose files**, an optional note, a place (Auto by default, or the one the AI suggests), **Save** or Enter. The card uploads straight to Persona (its only allowed connect domain is this deployment) with a token that can only add files, for this person and workspace, for 30 minutes. If a chat app blocks that, the card sends the file through the chat app instead. Try it without a chat: `/cards/YOUR_SECRET` → card 4 really saves.

**Versions.** Saving the same source URL again, or the same file name to the same place, makes version 2 (older versions stay downloadable in the viewer). The exact same bytes again make nothing new: the reply is "Already in Sparcle ✓". Screenshots and phone photos (`Image.png`, `IMG_…`, `Screenshot…`, or anything from the iPhone shortcut) never become versions: each is its own file, named from the note's first 5 words, or `Screenshot Dec 15, 1:07 AM` (time zone: `PERSONA_TIMEZONE`, default America/New_York). The viewer has the note, the place, **Move to…**, versions, Download and Delete.

**What every save says** (≤ 12 words, the phone's notification): `Saved to Inbox ✓ Suggested: My files.` · `Filed to Sparcle ✓` · `Filed to Playbook ✓ Version 2.` · `Already in Sparcle ✓` · notes and links: `Saved to Inbox ✓` · a bad or old key: `Key not connected. Open Persona → Capture → Connect.` · storage trouble: `Couldn't save. Persona will retry.` (the owner sees the fix in /admin).

**The vault Inbox.** While anything waits, **Inbox · N** is the first section, above You: one row each, with a thumbnail or title, where Persona suggests it goes, a big **✓** to file it there, and **⋯** for Move or Delete (notes: Copy prompt, Dismiss). 3 rows, then **All · N**. Empty, the section is gone; ⋯ → **Inbox** shows Save → Inbox → Filed → Lessons. ⋯ → **Files · N** lists every file by place.

**Storage.** Originals go to **Vercel Blob** (private), one folder per workspace, up to 25 MB each. Until Blob is connected, files up to 4.4 MB are kept in the database (in chunks) so everything works; images over 600 KB are shrunk first (JPEG, 2000 px long edge), so screenshots always fit. Deleting a workspace deletes its blobs; **Reset demo** deletes files saved after the demo start.

```
POST https://YOUR-PROJECT.vercel.app/api/capture/file
Authorization: Bearer pcap_...
multipart/form-data: file, note?, destination? ("Sparcle", "playbook", "best", "design", "me", "inbox"), source?, source_url?
```

`?reply=text` returns one line (for Shortcuts). JSON `{"url": "https://…", "note"?, "destination"?}` makes Persona fetch a public file itself (GitHub file pages become the raw file; public Google Docs become a PDF plus text; up to 25 MB; public addresses only, checked on every redirect). JSON `{"filename", "content"}` saves a text file; JSON `{"id", "note"}` adds a note to a file this key just saved. `GET` always answers 403: a capture key can add files, never read them.

**Slack:** `/api/YOUR_SECRET/slack` exists as a placeholder (it answers Slack's URL check and nothing else). The Slack app isn't built yet.

### Projects (school, personal and internal work)

Accounts are clients. Projects are everything else you do with AI: a class (HIS 319), a side project, a move. A project has a brief, files, lessons and examples, and never signals, segments or plays.

- **Nothing is created silently.** When a chat names something Persona doesn't know, the AI asks one question: "New account: HIS 319? Account / Project / Neither." The same question waits in the vault Inbox. Class codes and school or personal words suggest Project, but it still asks.
- **Accounts · Projects** picker on the vault's Accounts area. Every account and project has ⋯ → Move to Projects / Move to Accounts. Files, lessons and examples always stay. Moving to Projects drops signals and the play, and asks first when there are any.
- **One-time check:** accounts that look like school or personal work show up in the Inbox as "→ Projects" with ✓ to move or ⋯ → Keep as account. Each is asked once.
- The save sheet's "Where" list groups Accounts and Projects.

## 8. The one number: corrections per draft

Persona's promise is that your team never makes the same correction twice. The vault's strip leads with **corrections per draft** for the latest week, with the change since week 1 (↓ is good). Tap it for the weeks, the people and the runs behind it.

- **A draft** = a run the AI wrote something for (it showed the review card, or Persona has the sent version). A redraft of the same task is part of the first run, not a new draft.
- **Corrections on a draft** = lessons proposed from it (each counted once) + edits found between the draft and what was sent + redrafts the user asked for (a second full card, or the same task asked again). A revision made because the user tapped **Fix** on Persona's card isn't counted.
- **Weekly average** = corrections ÷ drafts for drafts created that week (weeks start Monday, UTC). The trend compares the latest week with the first week that had drafts.
- **The receipt line** counts the lessons that were in the run's context and that the AI says it followed (`rules_applied`). "Past corrections" are the ones that began as a correction on a run for a similar account (same account or group) or the same task type.

## 9. Learning from everywhere

Persona finds lessons nobody points out. Each one waits in the **Inbox** (top of the vault) with its evidence ("seen 3× · 2 people · 4 accounts") until someone approves it.

- **What was sent (the strongest signal).** Bcc the Persona email-in address (section 7) when you send an email the AI drafted. Persona matches it to the draft (by the hidden run tag the AI adds when it writes the email in Gmail, otherwise by subject, body and the recipient's company, from the same person, within 30 days), compares the two and saves each real change as a lesson: "moved price up", "cut company history", "softer opener". Greetings, sign-offs, signatures, whitespace and the quoted thread are ignored. Nothing of the email itself is kept, only the change summaries on the run. The sender must be a member (Team → People → email). No match = nothing kept.
- **Or tap it in Gmail.** Open the email in **Sent**, click the extension → **Learn from this** (or right-click → *Persona: learn from this sent email*). It sends only that email's body, only when tapped.
- **Client feedback.** Forward a client's email to the email-in address (no attachments), or start a note with `feedback:` (extension, Mac, iPhone; add `to: Acme` for the account). It becomes an account lesson with the client's words.
- **Repeated instructions.** When someone gives the AI the same long instruction (25+ words, similar wording) in 3 runs, the card's **Your 30%** offers "You've explained your proposal format 3 times. Make it a skill?" once, not three times. The AI passes the instruction as `user_instructions` to `get_context`.
- **Gaps.** A task type with 3+ redrafts on a run, or runs with no outcome and nothing saved after 7 days, shows "Missing a lesson for proposals?" with a box to add one.
- **Same fix by 2+ people** becomes a suggested team lesson (**Team** merges them).
- **Outcomes.** Mark Meeting / Won / Lost on the run (vault) or say it in chat (`save` (what "outcome")). Lessons and examples show "won 2 · lost 1". A trial lesson used in a win becomes proven.

**Threshold:** a lesson shows after 2 sightings, or after 1 from a sent email, a forwarded email or client feedback.

**Lifecycle:** lesson (waiting) → trial (approved from evidence) → proven (used in a win) → retired. Persona suggests retiring a lesson that keeps losing or went unused for 90 days, and only retires it when you tap **Retire**.

**Contradictions:** a new lesson that says the opposite of a live one ("price before the pilot" vs "price after the pilot") is flagged on both, with **New wins** / **Old wins**.

## 10. Before you send: the check

### Rule specs (hidden)

You see each lesson as one plain line. Behind it Persona keeps a spec the AI and the server both read: why, `applies_when` (task types, audience, accounts or segments, channel), `never_applies_to`, checks, strength, when it bends, one example it fires on and the ones it must not. Precedence: account > segment > team; newer beats older on the same scope.

- **Writing it:** `save` (what "lesson") and `review_output` must send the spec. No `applies_when` = rejected. If the AI can't tell where a rule applies, it uses the task type and account or segment it came from, never everywhere.
- **Self-test:** on save, Persona runs the rule on its own "does not fire" examples. If it fires, the spec is rejected and the AI narrows it. The test suite re-runs every self-test (`tests/specs.test.ts`).
- **Task type first:** get_context decides the type before loading anything. Non-client types: `build_prompt`, `code`, `internal_doc`, `school`, `personal`, `other`. Client rules never load for those. Unclear never means "load everything": only voice, hard rules and rules with no task-type limit load, and get_context asks the AI for the type.
- **What get_context shows:** *Checks Persona will verify* (with numbers), *Judgment rules* (why, when it bends, one example each), *Loaded but probably not for this task* (names only), and a line like "12 email rules not loaded: task is build prompt."
- **Old lessons** get a narrow guess until Tidy my rules runs: the task types their words name, and never prompts, code, internal docs, school or personal work. A project's lessons cover any work for that project.
- **In the vault:** a lesson's ⋯ → **Details** shows "Applies to: cold emails to gym owners", the why, and when it bends. Nobody has to open it.

### The check

- **In chat:** every review card checks the draft against the lessons that were in its context, but only the ones that apply: `applies_when` matches the task type, account or segment and audience; the draft looks like that kind of thing (an email rule needs a greeting or sign-off and under ~300 words); and the task isn't in `never_applies_to`. Word limits and must / must-not words are checked here; judgment checks go back to the AI as questions ("CHECK YOURSELF"), never flagged by keyword. When two word limits apply, the more specific rule wins. Broken ones show on top: *"Breaks 1 lesson: price on page 1."* **Fix** sends the AI a message asking it to revise only that, and the AI shows a new card (`fixed: true`, so the fix isn't counted as a correction). For old lessons without a spec, Persona still reads lessons about length ("under 90 words", "one page"), never-do rules (exclamation marks, bullets, emoji, a quoted phrase, "don't mention X", "never promise X"), order ("price before the timeline"), position ("price on page 1", "lead with X", "end with X", "X earlier"), must-includes ("include a case study") and "one ask". Taste rules ("use a softer opener") are left to the AI, which reports its own misses (`lesson_misses`).
- **In Gmail:** open a draft, click the extension → **Check with Persona** (or right-click in the draft → *Check with Persona*). It reads that draft only when tapped, checks it against your lessons for email (team, yours, and the account if the subject or text names one) and shows the misses in a small box on the page. Nothing is stored.

## 11. Monday report

**Vault → ⋯ → Monday report** (`/vault/YOUR_SECRET/report`): one screen, five lines for the last 7 days, each opens its detail:

1. **Corrections / draft** and its trend since week 1.
2. **Learned:** team and account lessons that became live this week, with the top 3.
3. **Didn't repeat:** past corrections the drafts followed this week.
4. **Weakest:** the task type with the most corrections, with its runs.
5. **Still manual:** the top suggested skill, and briefs not updated in 90+ days.

Personal lessons never appear in it (the owner reads it).

**The weekly email (optional, off by default)** goes to the workspace owner's email (Team → People) on Mondays at 13:23 UTC. To switch it on, in Vercel → Settings → Environment Variables add:

- `POSTMARK_SERVER_TOKEN`: Postmark → your Server → **API Tokens** (the same Server as email-in is fine).
- `REPORT_FROM`: a sender address you verified in Postmark → **Sender Signatures**.
- `CRON_SECRET` (recommended): any long random string.

It sends once per week per workspace, has no links (a vault link would carry the secret), and skips prospect workspaces.

## 12. Systems

A System is the whole way you do one job (a proposal, a cold email, a GTM diagnostic): what to research, each decision and why it holds, the structure, the quality bar, and the parts only you can do. Lessons stay one line each; a System holds them together and adapts them to each account.

**How one gets made**

1. **Traces.** The first time Persona sees you draft a task type, `review_output` asks for a process trace. After that it's optional. **Learn from this chat** writes one for work already done.
2. **The work ladder decides what a job deserves.** Every run is one of three:
   - **One-off** (a widget, a build prompt, a school essay, anything the AI calls `recurrence: "one_off"`): Persona keeps nothing beyond a rule you'd want everywhere. No System, no automation ideas, no process nudge.
   - **Lessons only:** client work that hasn't repeated enough, is quick each time, or has few moving parts. Corrections become one-line lessons.
   - **System:** you asked, or the job **repeats** (3+ counted runs in 60 days, or 2 when the AI says it recurs) **and** is **slow** (about 20+ minutes a run) **and** has **moving parts** (3+ research steps and decisions with a why). Internal and personal work (build prompts, code, internal docs, school, personal) never gets a System unless you ask.

   Then the review card shows one line for *this* job only: *Make this a system? Proposal* with why (*3 in 60 days · ~2 hrs each · 5 moving parts · changes per account*). **Skip** holds it until 2 more runs; **Preview** shows what it would do; **Build** starts the builder. A job that already has a System improves it instead.
3. **Builder.** `system` (what "inputs") → the interview card (at most 5 questions; a skipped answer keeps that why marked "(guess)") → compile → client names and numbers stripped → self-test.
4. **Dry run first, always.** `dry_run_system` runs it on an account and shows what applies, what adapts and why, and what it needs from you. **Save** comes after.

The schema rejects a decision without a why or `applies_when`, an empty human touch, client names or client numbers, a research step without a purpose, more than 12 research steps or 15 decisions, and evals without a negative (a job it must not take).

**When it runs**

- `get_context` loads the System for the task type (account > yours > team), resolved for that account: each decision **applies**, **adapted** (the reason, and what to do instead) or doesn't apply; research depth for a new or returning account; questions to ask first. Lessons and playbook sections the System already holds don't load twice. A System never loads for prompts, code, school or personal work unless it was built for them.
- The draft ends with **What I need from you** (at most 7 items).
- `review_output` scores the System's checks; the receipt ends *System: Proposal PDF v2*.
- A correction for that job shows *Proposal PDF v2 → v3: + …* with **Update** / Me / Skip. Update bumps the version with a one-line changelog entry.

**Every System explains itself** the same way, in the card, the vault and the SKILL.md: **what you get every time** (one sentence), **when it runs** ("When you ask for a proposal"), then numbered steps: *You give* → *It researches* → *It decides* (N choices, K that change per account) → *It writes* (the sections) → *You add* → *It checks*, and what it saves. Tap a step for the details.

**Starter Systems:** onboarding (and Settings → **Add a System pack**) installs a role's pack: GTM 8, agency 6, founder 5. They're generic (the repo is public), so the first runs tune them: corrections become `system` (what "update") diffs, not new Systems. A pack never installs a second System for a job that already has one. The hours are estimates (before/after minutes × runs a week), shown as "saves ~1.5 hrs/wk" until real uses replace them.

**In the vault:** the Systems & lessons card lists your most-used Systems and newest lesson; tap the card for all of them (Systems · Lessons · Voice · Examples). Tap a System for its explainer, **Run** (copies the prompt) and ⋯ → **Test** (copies the backtest prompt), **Export** (a SKILL.md folder with `references/`, as a zip) or Delete. A System idea waits under **To review** (*System idea: Proposal*): its explainer, **Build it** (copies the build prompt) and **Not now** (same hold as Skip).

**Moving an old playbook:** **Make Systems from my playbook** numbers every rule line, proposes Systems, and Persona refuses the set if any rule is missing. One card, one **Approve**. The old sections stay as read-only reference (*reference · now a System*): they stop loading whenever a System runs, and still load for jobs no System covers.

**Demo:** `docs/DEMO.md` is a 12-minute call script; its files in `public/demo/` are fictional.

---

### Trust fixes (what loads, what's checked)

- **Accounts.** A run links to an account only from the `client` / `project` argument, or when the task contains an existing account's whole name. Persona never creates or proposes an account from task text, and never treats numbers, words under 3 letters or tokens with stray punctuation as names.
- **Systems load by task type.** The task's main type is the one it names first ("a cold email … inviting them to a call" is a cold email, not call prep). One System loads: the one for that type.
- **Every decision is resolved for the run:** APPLIES, ADAPT (how), CHECK (what would decide it, e.g. "applies only if the audience is gym owners") or SKIP. Skips never reach the AI; the owner sees them on /admin under **Owner log**.
- **Audience and stage.** `get_context` and `review_output` take optional `audience` ("agency founders") and `stage` (`first_touch`, `follow_up`, `reply`). Left out, Persona reads them from the task (then the account). A rule or decision for another audience or stage doesn't load; an unknown one becomes a question after the draft ("Is this for gym owners? If so, it's 141 words (limit 80)."), never a red banner.
- **What I need from you** goes in `review_output`'s `needs_from_you` (at most 7, each with where it goes), for the user in chat. The System check verifies that field and never searches the email.
- **Templates.** A draft with `[First]` / `[Company]` (or `batch_size`) is checked once; the card says "Template · sent to 20".
- **Lenient inputs.** A plain string where Persona expected a one-field object is accepted (`research_steps: ["Searched their site"]`). A lesson spec that fails names the field and an example (`spec.examples.does_not_fire_on: missing. Add situations it must not fire on, e.g. "a thank-you note".`); the card shows that lesson as **Needs a fix** and keeps the rest. Every fix-up and rejection is in the /admin Owner log with its run ID.
- **No invented numbers.** Times appear only when measured on real runs (`process.effort.minutes`), as "~2 hrs avg of 3 runs"; otherwise the run count. Moving parts = distinct inputs used + research steps + files produced (`countMovingParts`), the same number for the System threshold and the card. Starter packs show no time-saved estimates.
- **One workspace per person.** /admin → **Create workspace for…** makes an empty (or starter-kit) workspace with only that person in it, its own secret (`pw_…`) and a one-time invite link (7 days). The link shows a button (so a chat app's link preview can't spend it); pressing it signs that browser in with an httpOnly cookie and shows their connector link and capture key, masked, with copy buttons. Their secret opens only their workspace, in every address your secret works in except /admin; your master secret can't be pointed at their workspace. Capture keys add only to the workspace they were made in.
- **Demo data lives in the Demo workspace.** A fresh install starts My workspace empty. If My workspace still holds sample data, /admin shows **Demo data is still in My workspace** with exactly what would move; **Move to Demo** moves only records marked sample (a sample account your own work refers to stays, and starter-kit items stay). "Reset" never puts demo data back into My workspace.
- **Delete is total.** Deleting a workspace removes its records, files, invite links, sessions, workspace secret and capture keys; the message ends "· 0 keys left".
- **First-stage numbers** (/admin, per workspace, per week): runs (`get_context` calls; a week with one is an active week), fixes per draft (lessons from its cards + edits before sending + redrafts, over drafts), team lessons reused by someone other than their author, and minutes from the workspace's creation to its first review card.

### Lean protocol (v9: what the AI reads about Persona)

Every chat with Persona on carries its tool list and instructions, so they're kept small. Measured on the same fictional workspace (`tests/lean.test.ts` guards the budget):

| | Before v9 | v9 P1 | v9 P7 |
|---|---|---|---|
| Tool list, read in every chat | 66,764 characters (≈17.6k tokens), 33 tools | 32,872 (≈8.7k), 33 tools | 22,072 (≈5.8k), 13 tools |
| Server instructions | 1,036 | 737 | 741 |
| `get_context` for a cold email | 3,336 | 2,046 | 1,379 |
| …of which fixed how-to text | 1,766 | 607 | 717 (adds the decisions line) |

- **Compact shapes.** Nested inputs (a rule spec, a System, the process trace, onboarding parts) are described to the AI in one line each, spelled out once (the spec in `review_output`, the System in `dry_run_system`); other tools point to them. The server still validates the full schema and still accepts the lenient forms (a spec sent as JSON text, plain strings in lists).
- **No rationale template.** `get_context` no longer asks the AI to echo back the account type, matched work and play: the card fills them from the run. The AI sends `rationale.rules_applied` only.
- **Only what this run needs.** The how-to is five short lines; "diagnose the account" appears only when there is one, "use the play" only when there is a play.

### v9 P2-P7: the work compounds

What changed for the person using it, and where to see it:

- **Systems hand off (P2).** A System can name the Systems it reads from (`inputs_from`) and what it passes on (`handoff`). The starter packs come linked: research → outbound → call prep → follow-up → proposal. After a draft, the AI sends a short handoff on `review_output` (facts only, ≤150 words); the next job on that account loads it under "Handoff from earlier work on this account" instead of redoing the research. Handoffs older than 90 days are ignored.
- **Precedents (P3).** The AI sends 1-3 `decisions` ({choice, over, because}) with each draft. Persona groups them by job, where (group or audience) and choice, and scores them by outcome (a reply or meeting counts up, lost counts down). `get_context` shows up to 3 lines like "For high-trust buyers, cold email: a referral opener over a direct ask, 4 times → 2 meetings". Vault: **Map → Precedents**.
- **Ask first (P4).** For client work, `get_context` lists the 1-3 things only the user knows (the System's own questions, who it's for, one missing signal), asked in one short message before drafting. "Just draft" skips it. Answers come back on `review_output` and are kept per account, so nothing is asked twice.
- **No two drafts alike (P5).** Each draft is compared with your last 30 (5-word overlap; greetings, sign-offs and [[YOU]] lines ignored; templates and redrafts of the same job skipped). A reused opener or 2+ reused sentences puts "Sounds reused" on the card with a **Fix**.
- **Map (P6).** Top bar **Map** (or press `/`): one find box across everything and every place with its count. The review card shows the receipt and 2 lines; the rest is under **More**.
- **Fewer tools (P7).** 33 → 13. See "The tools" above. The 23 old names still work.
- **Measure it.** /admin shows a v9 line per workspace once there are drafts: handoffs, precedents, asks, flagged drafts, and fixes per draft with vs without a precedent or an ask.

### v10: Systems that run, answer back and earn trust

Plan and conflicts: [docs/PLAN-v10.md](docs/PLAN-v10.md). Persona is still the brain, not the engine: it stores the spec, the answers and the state; the run happens in a scheduled task (cloud by default, your computer as fallback).

- **Make it runnable.** In the vault, a System → ⋯ → **Make it run** (copies the prompt), or the `persona-make-runnable` prompt in the connector menu. Five questions, the spec, an example card, **Run it on a schedule?** Yes creates a scheduled task whose prompt is only `Run my Persona System <id>…`. Edit the spec and the task picks it up next run; no prompt to re-paste.
- **A run.** `system` (what "start") hands over the brief; the work happens; `system` (what "finish") saves the headline and ≤5 cards. A run with nothing new is quiet: no message, just the vault. Every write takes a `dedupe_key`, so a retried run doesn't double anything.
- **Cards that teach.** Each card: **Confirm** / **Something else** (a reason) / **Discard**. An answer with a reason becomes a lesson candidate scoped to that System and card kind: **Update** (the System, version +1, with a one-line why like "v4: you discarded 3 "follow-up" cards when bounce was over 2%"), **Me** or **Skip**.
- **Earned autonomy.** A card kind is decided for you only when the action is reversible, your last 3 answers to it were the same, and nothing is unusual (a big account, a deadline within 7 days, a number out of its normal range). **Undo** reopens it, makes that kind always ask, and saves why. 5 clean runs in a row make a System eligible for unattended runs. Sending is never automatic.
- **Missed runs and decay.** No start within 2 hours of a due time shows **Missed: Sunday 11am** with likely causes and **Run it now**. An unanswered card says "(2nd run)", moves to a quiet **Still open** line after 3 runs, and drops after 5 unless it's past a deadline.
- **Numbers and goals.** A number without a source is marked *assumption*; after 4 runs Persona proposes your observed number. Goals (1-3, with dates) get their math checked against general benchmarks, and every headline says on track or at risk.
- **Sent unchecked.** A send without a passing `check_send` is marked in red in the System's drawer and counted on /admin.
- **/admin** shows a v10 line: runnable Systems, runs, quiet runs, auto-decisions, undos, sent unchecked, missed.

## Decisions made (and why)

- **Storage:** one Redis hash per collection (items, accounts, members, runs). Each save writes one field, so two simultaneous saves both land (tested). The old single-document vault is migrated once and left in place as a backup.
- **Routing replaces "always include every skill".** Voice, design and hard rules always load; skills and systems load for the task types they serve. If the task type is unclear, everything loads. The run log says why each item was chosen.
- **Starter kit text is generic,** written for this repo, because the repo is public. Your own playbook lives in the database, never in code.
- **Similarity** = share of grouping axes with the same value, plus a bonus for the same group. Simple and explainable; groupings are only applied when you confirm them.
- **Lesson judging:** a flag appears when a lesson lost in 3+ runs that make up 75%+ of its judged runs within one group. "Keep" hides it until a newer loss.
- **No credits by default:** onboarding runs in the user's own Claude chat and saves through `save_onboarding`. The server-side upload path stays as an option for people who'd rather not use chat, and is off unless a key is set.
- **Minimal interface (Brain 4):** body text 17px or more, headings 28px, buttons 48px tall; one primary action per screen; no captions (help sits behind a small **?**); labels of 1–3 words; numbers over words; the yellow badge is now amber (see "One look everywhere").
- **Vault layout (v8): three things, one phone screen.** Top bar: Persona, the workspace, a live dot and **⚙**. **To review** sits on top only while something waits (System ideas, lessons, files, notes, new accounts, a grouping), one line of chips that open where you decide. Then three cards: **Systems & lessons** (violet/amber), **Clients & projects** (amber), **Team** (white), each with its counts in the title and the few things you touch most (phone: 2 Systems and the newest lesson, 3 clients, people as pills; wider screens: three columns, more rows). Tap a card for everything in it as a sheet with tabs; a thing opened from a sheet says **‹ Back** and returns there. **⚙ Settings** holds the rest: Viewing as, your link, capture keys, the 30-day numbers and corrections per draft, Runs, the Monday report, Inbox, Files, Prompts, starter packs, grouping, kits, export/import, workspaces, demo controls and How it works. It fits 390×664 (an iPhone 13 viewport) with no scrolling; that's checked in the e2e suite.
- **Last 30 days** counts lessons (personal and team), skills, runs, meetings booked, wins, notes captured and files saved, each against the 30 days before. Starter-kit and sample items don't count, since nobody learned them. Outcomes count when they were recorded, not when the run started. Each number glows when it changes, whether the change came from a chat card, the vault, the extension or the Mac shortcut. Polls that bring no change don't re-render, records with equal timestamps sort by id, and the vault never switches tabs or people on its own; new things show as toasts and green dots. Choices (viewing as, tab, group by) are remembered per browser.
- **The save box uses short-lived upload tokens, not capture keys.** A card in a chat has no capture key, and the master secret must never reach it. `open_save_box` mints a signed token (`pup_…`, HMAC with this deployment's secret): write-only like a capture key, one person, the workspace it was opened in, 30 minutes. Nothing is stored and nothing appears under Capture keys. The token isn't in the text the AI reads, but some chat apps pass card data to the AI too; at worst it lets someone add files for 30 minutes.
- **The save box takes up to 4.2 MB per file** (the same per-request limit as every other save path). Bigger files: drag them into the vault (25 MB). The card says so per file.
- **Links Chrome can't fetch are fetched by Persona.** Fetching a file from another site needs that site's permission in Chrome. Instead of asking for every site at install, the extension tries itself first; if Chrome refuses, Persona's server fetches public files (public addresses only, no localhost or private networks, checked on each redirect). Only a file that needs you signed in asks for permission for that one site, with an **Allow** button in the save window. Google Docs ask once for docs.google.com.
- **The extension's default install has the same 4 permissions as before.** `downloads` and `notifications` are optional, asked when you turn on download prompts; site permissions are optional, asked on first use.
- **Download prompts refetch the file.** Chrome doesn't let an extension read a downloaded file from disk, so **Save** fetches the download's address again (signed in if you allowed that site). Files the page made in the browser (`blob:`/`data:`) can't be fetched again: the notification says *Drag it into the vault or the chat save box*, and has no Save button that could fail.
- **One prebuilt shortcut, signed once by the owner.** Shortcuts can only be signed on a Mac, so the repo builds the shortcut from source and `scripts/sign-shortcut.sh` signs it; an iCloud link (`IOS_SHORTCUT_URL`) is the fallback. No key is ever inside it: Connect hands the key over once and it lives in the person's own iCloud Drive. The shortcut posts to the address it was built for (`PERSONA_SITE`, default persona-demo-tau.vercel.app).
- **Capture keys still can't read files.** `/api/files/ID` opens a file with the vault secret only; a capture key gets 403, because capture keys are write-only.
- **The Mac Downloads prompt is an Automator Folder Action with a shell script,** because Shortcuts can't watch a folder without a third-party app. It only asks for PDF, DOCX and MD. Browsers write a temporary file and then rename it; if a download doesn't trigger the prompt on your Mac, the Chrome extension's download prompt covers Chrome. Use one or the other so you aren't asked twice.
- **"to: NAME" in a note picks the place** (Mac, iPhone, email), so the shortcuts need no menu. An unknown name is left in the note and Persona files the file as usual.
- **Email attachments replace lessons for that email.** With attachments, the email's text is the files' note, not lessons. Without attachments, it works as before.
- **Unknown senders' files belong to the team inbox,** like their lessons: anyone can read and file them (`vault` (what "notes"), `vault` (what "file"), `save` (what "move_file")). Filing one under **Me** makes it yours. Someone else's own or waiting files stay invisible to you.
- **Accounts in the extension are typed, not picked from a list.** A capture key can't read the vault, so it can't list your accounts. You type the name (Persona matches it, or says "isn't a place in Persona"), and the save window remembers names you used.
- **Full-page screenshots** scroll and stitch up to 10 screens into one JPEG (1280 px wide, fits one upload) and hide sticky headers after the first screen. The page's readable text goes with it as its text twin, so `get_context` and `vault` (what "file") get the text and your AI can still look at the picture.
- **Alt+Shift+P and Alt+Shift+X are suggestions.** Chrome on some systems keeps those keys and leaves them unset (Chromium on Linux does). The popup then shows **Set keys** (opens `chrome://extensions/shortcuts`). Alt+Shift+S is unchanged.
- **Files: 4.4 MB per request, 25 MB in the vault.** A Vercel function takes at most 4.5 MB per request, so uploads through `/api/capture/file` (extension, Mac, iPhone, chat box) stop at 4.4 MB with a clear message. The vault sends bigger files (up to 25 MB) straight from the browser to Vercel Blob, then Persona reads and files them.
- **Private blobs.** Originals are private Vercel Blob objects; the vault serves them through its own secret-protected route. If a Blob store only allows public blobs, Persona falls back to unguessable public URLs that are never shown outside the vault.
- **Database fallback for files.** Without Vercel Blob, files up to 730 KB live in the database (Upstash refuses requests over 1 MB), so saving works on day one.
- **Unmatched files are never auto-filed.** They wait in the Inbox with a suggestion ("your own files" when nothing matched), and the AI or a click files them. An account name in a file's text counts only when it appears twice; two accounts in one file always ask.
- **Thumbnails** are drawn once in the browser with pdf.js (served from `/pdfjs`, copied there at build) and stored as a small JPEG; other types get an icon card with their first lines. A new version is drawn again.
- **"Remember the last choice per source"**: the save sheet preselects the last place you used for that way of saving; Enter saves to whatever is selected (Auto the first time). **+ Add** on an account or shelf preselects that place.
- **Model:** the optional upload path uses `claude-opus-5-5` with structured outputs and Anthropic's server-side fallback (if a safety check declines, the API retries on its recommended fallback model).
- **Email-in uses Postmark,** not Resend (see section 6).
- **Assignment:** members marked "all accounts" (xander, teammate, anyone migrated) see everything; new members see their assigned accounts plus ones they create. Pattern notes from other accounts still reach them, with names removed.
- **Workspaces:** your existing data *is* "My workspace" (same storage keys, nothing migrated). Other workspaces live under their own key prefix, so deleting one is a prefix delete and leaves nothing behind. The active workspace is one setting; each request is pinned to the workspace that was active when it arrived.
- **Runs always link to an account:** the client the AI passes, else an existing account named in the task (fuzzy: "Acme" finds "Acme Robotics"; two possible matches = no guess), else a new account for a company named in the task. A new account starts empty and the AI is told to research it and save its signals; `vault` (what "diagnosis") shows what's still missing.
- **Groupings are suggested, never applied:** with 3+ accounts the vault shows a suggested grouping under Accounts. Confirm, edit names or reject; a rejected suggestion doesn't come back unless the accounts change.
- **ChatGPT read-only:** ChatGPT decides on its side whether a connector may write, so Persona can't change that. It tells the AI the exact sentence to say, and the optional per-person **Read-only from chat** switch makes Persona itself refuse saves from that link with the same sentence.
- **Cards follow the MCP Apps spec with the official SDK:** `registerAppTool` / `registerAppResource` on the server, the `App` class in the card. The card script is bundled at build time (about 570 KB, mostly the official bridge and its validation) and inlined, so the card needs no network access and no custom UI domain.
- **The review is kept on the run,** so the vault can show the same three sections later. `review_output` and `show_learned_profile` are marked read-only (they display), so ChatGPT plans that only allow reads still show them.
- **Capture keys are stored readable** (not hashed) so the capture page can fill them in for you. That page needs the master secret, and a key can only add notes, so a leaked key can spam your inbox but can't read anything. Revoke it in the vault.
- **Notes go to the active workspace,** like everything else. Keys work across workspaces, so you don't re-set up the extension per prospect.
- **The extension is installed with "Load unpacked"** (Developer mode), not from the Chrome Web Store: publishing there needs a developer account and a review of several days, and every Persona deployment has its own address. The download fills in that address, and it's the extension's only host permission. It reads a tab only when you save (`activeTab`).
- **The extension's "last 5 captures" show Saved or Failed as seen when sending,** not whether a note was later processed: a capture key can't read the vault. The vault's Inbox shows processed status.
- **Gmail captures are the subject and sender only,** taken from the open email's header. If the latest message is from you, the sender shown is the other person, so your own address isn't sent. With no email open, it refuses with a clear message.
- **Wrong secret now answers 403** (it was 404) on every route, so a bad link reads as "not allowed" rather than "missing page".
- **Sent-email learning is rule-based, not AI.** Persona pairs sentences, finds moves, cuts, additions and opener rewrites, and names them by topic (price, company history, proof, timeline, the ask). It's free, instant and explainable; a change it can't name is skipped rather than guessed.
- **No reply detection in Gmail.** Gmail import uses its token once and never stores it, so Persona can't watch for replies. Outcomes come from the buttons on a run and `save` (what "outcome").
- **"Learn from this" is a popup button and a Gmail-only right-click item,** not a button inside Gmail. A button inside Gmail would need permanent permission to read Gmail; this way the extension reads one email only when you tap.
- **Bcc'd emails are matched, never stored.** A bcc from a member, or an email carrying a run tag, goes to learning and nowhere else.
- **The Monday email is the one email Persona sends,** and only if you add a Postmark token. "Don't build sending email" reads as no outreach; the report asked for a weekly email, so it's built but off by default.
- **Check with Persona answers with lesson titles.** Capture keys are otherwise write-only. The check returns only the lessons the draft breaks (wording and why), never the others, and stores nothing. A leaked key could probe lesson wording by sending drafts; revoke it in the vault.
- **The pre-send check is rule-based,** like sent-email learning: free, instant and explainable. What it can't read, the AI reports itself.
- **Systems are instructions, not a runtime.** The AI follows them in chat; nothing runs on its own. Automations, a public directory, more industry playbooks and team privacy controls are listed in `docs/VISION.md`, not built.
- **Persona drafts the first version of a System itself,** from the traces: decisions grouped by the account attribute behind them, the choice from the best outcome as the rule and the other as the fallback. Free, instant and explainable. A why seen in only one run is marked "(guess)"; the interview replaces guesses.
- **An unknown attribute adapts, it doesn't apply.** If the account's trust (or any attribute a decision depends on) isn't known, the decision says "not known for this account: ask first".
- **Dry-run drafts are kept in the workspace settings** (the last 12, for 14 days), so Save saves exactly what you saw.
- **Old playbook sections are kept, read-only,** not deleted. Whenever a System runs, none of the migrated sections load (the migration puts a rule in every System it serves, so only what applies loads). Jobs no System covers still get the old text. Delete them in the vault when you're ready.
- **"Zero rules lost" counts lines.** Every playbook line of 3+ words (not headings) is a rule with an id; each must be cited by some System's decision, research step, structure test, quality bar or need. Sections you don't convert are listed as "Left as text".
- **One live card per plan.** A newer migration (or dry run of the same System) replaces older cards for the same sections. Tapping an older card's Approve or Save says why ("replaced by the newer card below", or "you approved another card that covers the same sections") and removes the button; nothing is saved twice. Tapping twice says "Already saved".
- **The work ladder replaces "suggest a System for anything repeated or heavy" (v8).** The old rule offered Systems on almost every card: any type with 2 runs in 30 days, or one heavy run, on every task type at once, and personal or internal work included; every card also asked for up to 2 automation ideas. Now a System needs repeats **and** time **and** moving parts (or you asked), only the job just done is suggested, internal/personal work never is, one heavy run alone isn't enough, and automation ideas only appear for the *Find my 30%* prompt or a job on the System rung. The thresholds are one constant (`LADDER` in `lib/systems.ts`: 60 days, 3 runs, 20 minutes, 3 parts) so they're easy to tune.
- **The AI says whether a job recurs.** `review_output` takes `recurrence: "one_off" | "recurring"`. A one-off doesn't count toward repetition, and its card keeps at most one lesson (one that applies everywhere or to other work). Persona can't know a widget is a one-off from the text alone; the AI in the chat can.
- **Starter packs are estimates, written generically.** The repo is public, so no pack holds anyone's real playbook; the numbers are conservative (GTM ~11.5 hrs a week across 8 Systems) and say "~". Packs install team-wide (source "pack", v1) and skip a job that already has a System.
- **The suggestion's hours** come from the trace's effort, else the time between the first and last review, else 3 minutes per turn.
- **One task, one deliverable.** "Cold emails" is a cold email, not also a reply, so rules for replying to people who wrote first ("founders who DM asking for advice") stay out; general email rules still apply. "Research each agency, then draft…" is the thing being drafted; research is its own type only when nothing else is being made. A System's phrases or name only pick it when the task type is unclear, and an untagged skill named for a job ("Call prep") serves that job, not every task.
- **No number is an account.** "Cold emails to 19 agencies" doesn't ask about "19".
- **Specs are read however the AI sends them:** as a JSON string, applies_when as a sentence ("cold emails to agency founders"), task_types as one string or at the top level. With only an audience or channel, Persona uses the channel's type ("DMs" are replies) or the run's own task type. A refusal names what was missing ("it had audience "agency founders". Add task_types").
- **One look everywhere (v8).** The vault, onboarding, capture, admin and status pages use the cards' colours with the same layout rules as before (heavy Inter headings, pill buttons, flat 16px cards, one shadow tier): black, white words (no gray text), white glow on the main button. Violet marks metrics, gains, runs and Systems (Last 30 days, the corrections metric, Runs, the System drawer); amber marks memory (You, Team, Accounts, the Inbox, files, "New" badges, "What I learned"). Something that just changed glows in its area's colour. Every header shows the face logo and the "persona" wordmark (`components/Brand.tsx`); the favicon is the logo.
- **In-chat cards have their own look (overrides "monochrome" for cards only).** Always dark, like the logo: black with white words (no gray text), and the one action that matters glows white. Two glows carry meaning: **violet** for Systems, versions, next steps, automation and anything about output or performance; **amber** for memory: lessons, rules, files, the learned profile. Every card opens with the same bar: the face logo and the "persona" wordmark (Quicksand, the logo's lettering; tap it to open the vault), with what the card is on the right. Titles use Instrument Serif. Both fonts are SIL Open Font License (`cards/fonts/`), and fonts and logo are inlined because cards can't load anything from the web. The review card fits one phone screen (about 450px for a typical draft): title and status, Your call, Next (tap to ask), and the rules folded under "Why it looks like this". Fold rows are 44px, the tap minimum, rather than the vault's 48px.
- **Upstash usage:** the open vault tab reads every 2s. The free tier covers demos; close the tab when you're not presenting.
