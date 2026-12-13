# Persona capture (Chrome extension) · v1.0.0

Save what you select on LinkedIn, Gmail or any web page to your Persona inbox
(vault → Team → Inbox). Later, ask your AI to process the notes with the
`persona-process-notes` prompt.

## Install (about 3 minutes)

The easy way is the **capture page**: `https://YOUR-PROJECT.vercel.app/capture/YOUR_SECRET`.
Its download already has your Persona address inside.

1. Download the zip from the capture page and double-click it. Move the
   `persona-extension` folder somewhere it can stay (e.g. Documents).
2. In Chrome, go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `persona-extension` folder.
4. Pin it: puzzle-piece icon in the toolbar → pin **Persona capture**.
5. Click the Persona icon → paste your **capture key** (vault → You → Capture keys)
   → **Save and test**. It says *"Connected: notes go to NAME's Persona inbox."*

Loading this folder straight from the repo instead? Put your address in
`config.js` and in `manifest.json` → `host_permissions` (e.g.
`https://your-project.vercel.app/*`), or paste the address in the popup.

## Use

- Select text → right-click → **Save to Persona**.
- Or press **Alt+Shift+S** (**Option+Shift+S** on a Mac). Change it at `chrome://extensions/shortcuts`.
- Or click the Persona icon → **Save from this tab**.
- After saving: a notice in the corner of the page, and the icon's badge counts today's saves.
- In the popup: add a note to the last capture, mark it for **Me**, the **Team** or
  **An account**, and see your last 5 captures with their status.

## What it sends, and when

Only when you save:

| Where | What's sent |
|---|---|
| Any page, LinkedIn | The text you selected, the page's address and title. Nothing selected: the page's title and address. |
| Gmail | The open email's **subject and sender only**. Never the email's text, the rest of the thread, or a selection. |

The capture key is **write-only**: it can add notes and nothing else. It can't
read your vault. Your vault link (with its secret) is never stored here: paste
a full vault link into the address box and only `https://your-project…` is kept.

## Permissions, and why

| Permission | Why |
|---|---|
| `contextMenus` | The right-click **Save to Persona** item. |
| `storage` | Keeps your Persona address, capture key, today's count and last 5 captures, on this computer only. |
| `activeTab` | Reads the current tab **only when you save** (right-click, shortcut or button). |
| `scripting` | Gets the selection (or Gmail's subject and sender) and shows the notice, in that tab, at that moment. |
| Host: your Persona address only | Sends the note to Persona. No other site. |

## Errors (never silent)

Every failure shows in the page's corner (red), turns the icon's badge into a red
**!**, and stays in the popup until you click OK. For example:

- *"Persona isn't set up yet. Click the Persona icon…"*
- *"Not saved. That capture key isn't valid (it may have been revoked). Make a new one in the Persona vault → You → Capture keys."*
- *"Not saved: couldn't reach Persona at https://…. Check your internet connection and the address in the extension."*
- *"Not saved: open an email first. On Gmail, Persona saves only the subject and sender, never the email itself."*

Chrome doesn't let any extension read its own pages (`chrome://…`) or the Web Store.

## Files

`manifest.json` (version, permissions), `background.js` (menu, shortcut, saving,
badge), `popup.html/.js/.css`, `lib.js` (everything testable: what's read, what's
sent, error messages), `config.js` (your address), `icons/`.
Tests: `tests/extension.test.ts` in the repo (`npm test`).
