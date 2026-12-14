# Persona capture (Chrome extension) · v1.2.0

Save what you select on LinkedIn, Gmail or any web page to your Persona inbox
(vault → Team → Inbox), and save files (links, pages, downloads, screenshots)
to Persona, which files them for you. Later, ask your AI to process the notes with the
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
- Or click the Persona icon → **Save** (the selection if there is one, else the tab). **Page** saves the whole page as a file, **Region** a screenshot of a box you drag.
- After saving: a notice in the corner of the page, and the icon's badge counts today's saves.
- The popup shows your last 3 saves (✓ or ✕); **All** opens the rest, plus a note and
  **Me / Team / Account** for the last capture.
- The gear (⚙) holds the connection, download prompts, shortcuts and the privacy note.

## Files

Every file save opens a small **Save to Persona** window: a note (optional),
where it goes (**Auto**, Inbox, Me, Team playbook, Team best work, Design, or an
account's name; your last choice for each kind of save is remembered), then
**Save** or Enter. It closes itself and shows where the file went.

- **Save link to Persona** (right-click a link or image): the file behind it.
  GitHub `…/blob/…` pages become the raw file; Google Docs, Slides and Sheets
  become a PDF plus their text; PDFs are saved as they are. If Chrome can't fetch
  it, Persona fetches public files itself (up to 25 MB).
- **Save this page to Persona** (right-click the page, **Alt+Shift+P**, or the
  popup): a PDF, GitHub file or Google Doc is saved as the file itself. Anything
  else (a Claude artifact, an article) is saved as its readable text plus a
  screenshot of the whole page (up to 10 screens).
- **Screenshot a region** (**Alt+Shift+X**, or the popup): drag a box; Esc
  cancels. Default place: the Inbox, where your AI looks at it when you process
  notes. Screenshots are deleted after 30 days unless pinned. *Screenshots can
  include private info; drag a box instead of capturing the whole screen.*
- **Downloads** (popup → Downloads): *Only PDF, DOCX, MD* (default), *Ask on
  every download*, or *Off*. When one finishes, a notification asks **Save
  [name] to Persona?** with **Save** (fetches it again and files it) and **Add
  note** (opens the window). A file the page made inside the browser (a `blob:`
  or `data:` download) can't be fetched again, so the notification says: *Drag
  it into the vault or the chat save box.*
- Chrome sends at most 4.2 MB per file; bigger public files are fetched by
  Persona; anything else goes into the vault by drag and drop (25 MB).

If Chrome didn't give the extension Alt+Shift+P or Alt+Shift+X (it keeps some
keys for itself on some systems), the popup shows **Set keys**, which opens
`chrome://extensions/shortcuts`.

## What it sends, and when

Only when you save:

| Where | What's sent |
|---|---|
| Any page, LinkedIn | The text you selected, the page's address and title. Nothing selected: the page's title and address. |
| Gmail | The open email's **subject and sender only**. Never the email's text, the rest of the thread, or a selection. |
| Gmail, **Learn from this** (Sent view, tapped) | That one sent email's subject, recipients and body, without the quoted thread or signature. Persona keeps only the change summaries ("moved price up"), never the email. |
| Gmail, **Check with Persona** (a draft, tapped) | That draft's subject and text. Persona answers with the lessons it breaks and keeps nothing. |
| Save link | The file behind the link (or, for Persona to fetch, the link). |
| Save this page | The file (PDF, GitHub, Google Doc), or the page's readable text and a screenshot of it. |
| Region screenshot | The box you drag, and the page's address and title. |
| Download prompt | Nothing until you click **Save** or **Add note**; then the file and its address. |

The capture key is **write-only**: it can add notes and nothing else. It can't
read your vault. Your vault link (with its secret) is never stored here: paste
a full vault link into the address box and only `https://your-project…` is kept.

## Permissions, and why

| Permission | Why |
|---|---|
| `contextMenus` | The right-click **Save to Persona**, **Save link to Persona** and **Save this page to Persona** items. |
| `storage` | Keeps your Persona address, capture key, today's count and last 5 captures, on this computer only. |
| `activeTab` | Reads (or screenshots) the current tab **only when you save** (right-click, shortcut or button). |
| `scripting` | Gets the selection (or Gmail's subject and sender) and shows the notice, in that tab, at that moment. |
| Host: your Persona address only | Sends notes and files to Persona. |

Optional, asked for only the first time you need them (none at install):

| Optional permission | Asked when | Why |
|---|---|---|
| `downloads`, `notifications` | You turn on download prompts in the popup | See that a download finished and ask "Save it to Persona?" |
| `docs.google.com` | You save your first Google Doc | Export the Doc (as you, signed in) as PDF and text |
| `raw.githubusercontent.com` | A GitHub file needs you signed in | Fetch the raw file |
| One other site | A link needs you signed in there (you click **Allow**) | Fetch that file as you |

## Errors (never silent)

Every failure shows in the page's corner (red), turns the icon's badge into a red
**!**, and stays in the popup until you click OK. For example:

- *"Persona isn't set up yet. Click the Persona icon…"*
- *"Not saved. That capture key isn't valid (it may have been revoked). Make a new one in the Persona vault → You → Capture keys."*
- *"Not saved: couldn't reach Persona at https://…. Check your internet connection and the address in the extension."*
- *"Not saved: open an email first. On Gmail, Persona saves only the subject and sender, never the email itself."*

Chrome doesn't let any extension read its own pages (`chrome://…`) or the Web Store.

## Files

`manifest.json` (version, permissions), `background.js` (menus, shortcuts, saving,
screenshots, download prompts, badge), `popup.html/.js/.css`, `save.html/.js/.css`
(the save window), `lib.js` (everything testable: what's read, what's sent, links,
download prompts, error messages), `config.js` (your address), `icons/`.
Tests: `tests/extension.test.ts` and `tests/extension-files.test.ts` in the repo (`npm test`).
