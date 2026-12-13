# Persona demo: setup, connectors, and pre-call checklist

Throwaway demo. One Next.js app on Vercel, one JSON document in Upstash Redis, five MCP tools. The server does no AI work. Claude/ChatGPT do all the thinking.

## What's where

```
app/
  page.tsx                          Home page: shows ✅/❌ for DEMO_SECRET and Redis (setup check)
  layout.tsx, globals.css           Page shell + dark styling
  vault/[secret]/page.tsx           /vault/SECRET: checks the secret, shows the vault
  vault/[secret]/VaultView.tsx      The live vault screen (polls every 2s, glow, edit/delete/reset/export)
  api/[secret]/[user]/mcp/route.ts  The MCP endpoint Claude/ChatGPT connect to
  api/[secret]/vault/route.ts       What the vault page reads and writes
lib/
  types.ts                          Shape of the data
  seed.ts                           Starter data ("Reset demo" restores this)
  store.ts                          Redis read/write, client-name matching, secret check
  context.ts                        get_context: decides what the AI is allowed to see
  tools.ts                          The five MCP tools and their descriptions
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
8. Open `https://YOUR-PROJECT.vercel.app/`. You should see two ✅. A ❌ tells you exactly what's missing.
9. Open `https://YOUR-PROJECT.vercel.app/vault/YOUR_SECRET`. You should see the seed data (Northlight Studio voice, proposal and email skills, client Brightwater Outdoors) and a green **Live** dot. The **Connector URLs** dropdown shows the exact MCP URLs to copy.

Changed a setting later? Env vars only take effect after a **Redeploy** (step 7).

---

## 2. Connect the AI tools

MCP URL format:

```
https://YOUR-PROJECT.vercel.app/api/YOUR_SECRET/USER/mcp
```

`USER` is a name, lowercase letters, numbers or dashes. It decides whose personal ("Only xander") profile and lessons are used. Suggested setup: **Claude = `xander`**, **ChatGPT = `teammate`**. That makes step 5 of the demo also prove "my personal lessons don't leak to my teammate."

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

**Read-only caveat:** some ChatGPT plans (reportedly Plus/Pro) only allow read actions from custom connectors, and ChatGPT may ask you to confirm any write. That's fine: demo step 5 only calls `get_context`, which is marked read-only. If the save tools don't appear in ChatGPT, that's why.

---

## 3. Standing instruction (paste into both)

- **Claude:** Settings → **Profile** → "What personal preferences should Claude consider in responses?"
- **ChatGPT:** Settings → **Personalization** → **Custom instructions**.

Use a **separate demo account** if you can. Your real preferences contain private material you don't want surfacing on a screen share, and they'd also muddy the "zero context" claim.

```
I use Persona (a connected MCP tool) as my shared memory for work.

1. Before any writing, research or planning task, call Persona's get_context FIRST, every time, including in brand-new chats. Pass the client's name whenever the task is for a client. Don't ask me for background Persona can give you.
2. If get_context says there is no brief for a client, research the client on the web, save a concise brief with save_client_brief, then do the task.
3. When I correct your output or state a preference, turn it into one short, reusable rule and ask exactly: "Save this for you or for the team?" After I answer, call save_lesson with scope "me" or "team" (add the client only if the rule is specific to that client). Then apply the fix.
4. When I share finished work and ask you to learn from it, extract the voice and how each type of work is structured, and save each part with save_profile (one section per topic: voice, proposal, email, etc.).
5. When I approve a final draft, offer to save it as an example with save_example.
```

---

## 4. Pre-call checklist (about 5 minutes)

Have the vault open in a browser tab next to the chat.

1. **Reset:** click **Reset demo** on the vault. It restores your saved demo start (or the seed data). Set up the vault how you want prospects to see it, then click **Save as demo start** once.
2. **Context, no client.** In Claude: *"Call get_context for the task 'write a cold email'."* → Response starts with `Persona loaded N items: …` and includes the email skill.
3. **Context, unknown client.** *"Get context to draft a proposal for Client A."* → It says there's no brief and tells Claude to research and call `save_client_brief`. Let it run. A new client card **glows green on the vault within ~2 seconds**.
4. **"Me" lesson stays private.** In Claude (xander): correct something → answer **"for me"** → the lesson shows **Only xander**. In ChatGPT (teammate): *"Get context for a proposal for Client B."* → that lesson is **not** in the output.
5. **Team lesson is shared.** In Claude: correct something → answer **"for the team"** → badge **Team**. In ChatGPT: get context again → the team lesson **is** listed.
6. **Client isolation.** Ask ChatGPT: *"Get context for a proposal for Client B and show me exactly what you received."* → Client A's name, brief, client-specific lessons and examples appear **nowhere** in it.
7. **Vault speed.** Every save above glowed on the vault within about 2 seconds (the page checks every 2s, so worst case is ~2.5s).
8. **Reset demo** again before the call so the prospect sees a clean vault.

If something breaks on the call: refresh the vault page; if a tool errors, the message starts with `Persona error:` and says why. Check `https://YOUR-PROJECT.vercel.app/` for the two ✅.

---

## 5. Onboarding page (/start) and the Anthropic key

`https://YOUR-PROJECT.vercel.app/start/YOUR_SECRET?user=xander` lets someone upload their own work (PDF, DOCX, TXT, MD, .eml, .mbox) or paste text. Persona reads it, shows "Here's what I learned about you" (voice, templates, research, past clients by signal, open pipeline), takes up to 3 corrections (each becomes a lesson), then drafts for "Who are you pitching this week?" with a rationale panel.

This is the only place Persona itself calls Claude (model `claude-opus-5-5`), so it needs a key:

1. Go to **platform.claude.com** → sign in → **API keys** → **Create key**. Copy it (starts `sk-ant-`). Add a few dollars of credit under **Billing** if the account is new.
2. Vercel → your project → **Settings** → **Environment Variables** → **Add**: Key `ANTHROPIC_API_KEY`, Value the key, tick **Production** (and Preview if you use it) → **Save**.
3. **Deployments** → top deployment → **⋯** → **Redeploy**.
4. The home page now shows ✅ ANTHROPIC_API_KEY.

Uploads are limited to 4.5 MB per batch (Vercel's limit). Upload in batches if needed. A batch of files usually takes about a minute to read.

### Optional: Gmail and Drive import (off by default)

Read-only: the last 40 sent emails and your 15 most recently edited Google Docs. The access token is used once for the import and never stored.

1. **console.cloud.google.com** → create a project (any name).
2. **APIs & Services → Library**: enable **Gmail API** and **Google Drive API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding/Audience): User type **External**, app name "Persona", your email as support and developer contact. Under **Data access / Scopes** add `gmail.readonly` and `drive.readonly`.
4. **Audience → Test users**: add the Google accounts that will try it. While the app is in **Testing** mode, only listed test users (max 100) can sign in, and Google shows an "unverified app" warning (click **Continue**). Going beyond that means Google's verification review, which for Gmail read access includes a security assessment.
5. **Clients → Create client** → type **Web application**. Authorized redirect URI: `https://YOUR-PROJECT.vercel.app/api/google/callback` (exactly). Copy the **Client ID** and **Client secret**.
6. Vercel → Environment Variables: `GOOGLE_IMPORT` = `on`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Redeploy.
7. The /start page now shows **Import from Gmail and Drive (read-only)**.

---

## 6. Members, exports and lessons from outside chat

**Members** (vault → Team → Members). xander and teammate see every account, as before. **Invite a member** gives a name, role, optional work email and the accounts they may see. They get the team playbook plus only those accounts (and any account they create themselves). The invite screen gives you their connector URL and onboarding link. **Offboard** switches their connector off and downloads their export (personal sections, lessons and examples they saved, their runs). Their team contributions stay. **Reactivate** undoes it.

**Exports** (vault header → Export / import):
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

Any other service that POSTs JSON with `from`, `subject` and `text` to the same URL works too.

**Slack:** `/api/YOUR_SECRET/slack` exists as a placeholder (it answers Slack's URL check and nothing else). The Slack app isn't built yet.

---

## Decisions made (and why)

- **mcp-handler 2.x** (current) is built on MCP SDK v2. It no longer takes a `basePath` and ignores the URL path, so the `/api/[secret]/[user]/mcp` route works with no workarounds. Redis is no longer needed by mcp-handler itself; Upstash is only our data store.
- **Client name matching:** case-insensitive, punctuation ignored, and company suffixes (inc, llc, ltd, co, corp, the, company, group…) dropped. So "Acme", "acme inc" and "The Acme Company" are one client. Pure lowercase+trim would not have merged "Acme" and "acme inc".
- **get_context sends everything shareable:** the caller's whole personal profile and ALL team voice/skills on every call. Privacy filtering applies only to clients and personal lessons.
- **Vault buttons:** *Save as demo start* stores the current vault as the starting point; *Reset demo* restores it (or the seed file if none was saved); *Clear all* empties the vault (the saved demo start is kept).
- **Tests:** `npm test` checks client lookup by name (including the Brightwater Outdoors call), all-skills, and that clients and personal lessons never leak.
- **Lessons** can be switched between Team and Only-me from the vault's Edit button.
- **No locking:** two saves in the same instant could overwrite each other. Not an issue when one person demos at a time.
- **Upstash usage:** the open vault tab reads Redis every 2s (~1,800 reads/hour). The free tier easily covers demos; close the tab when you're not presenting.
