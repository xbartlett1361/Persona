# Chrome Web Store: unlisted listing

Everything to paste into the Chrome Web Store form. **Unlisted** means only people with the link can install it, and it doesn't show up in search. The extension is the same one the capture page hands out, with your Persona address built in.

## Files

| What | File |
|---|---|
| Package (upload this) | Persona → Capture → Chrome → ⋯ → **Store zip** (or `/api/YOUR_SECRET/extension?store=1`). Download it from the live site, so the address inside is your real one. |
| Store icon 128×128 | `store/chrome/icon-128.png` |
| Screenshot 1280×800 | `store/chrome/screenshot-1280x800.png` |
| Small promo tile 440×280 | `store/chrome/promo-440x280.png` |
| Privacy policy URL | `https://persona-demo-tau.vercel.app/privacy` (set `PRIVACY_CONTACT` in Vercel first: see step 1) |

## Store listing tab

**Name:** Persona capture (it comes from the zip)

**Summary** (it comes from the zip, max 132 characters): Save selections, links, pages, downloads and screenshots to Persona.

**Description** (one paragraph):

> Persona capture saves what you find while you work into your Persona, the shared memory your AI tools read. Right-click a selection, a link or a page, or draw a screenshot. Add a note if you like, then pick where it goes, or let Persona file it. Everything lands in your Inbox, and Persona suggests where it belongs. The extension sends only what you choose, only when you click, and only to your own Persona. It never reads pages in the background.

**Category:** Productivity → Tools (or Workflow & Planning)

**Language:** English

## Privacy practices tab

**Single purpose:**

> Save what the user selects (text, links, pages, files and screenshots) to the user's own Persona workspace.

**Permission justifications:**

| Permission | Why |
|---|---|
| `contextMenus` | Adds "Save to Persona" to the right-click menu for selections, links and pages. |
| `storage` | Keeps the user's Persona address, write-only capture key and settings on this device. |
| `activeTab` | Reads the current tab (selection, title, address, visible screenshot) only when the user clicks Save. |
| `scripting` | When the user clicks Save, gets the selection or readable page text, draws the region picker for a screenshot, and shows a small "Saved ✓" note. |
| Host permission (your Persona address) | The only server the extension sends anything to. |
| Optional `downloads` | Asked for only if the user turns on download prompts: offers to save a new PDF, DOCX or MD download. |
| Optional `notifications` | Asked for together with downloads: the "Save to Persona?" prompt for a download. |
| Optional hosts (`docs.google.com`, `raw.githubusercontent.com`, other sites) | Asked for only when the user saves a link from that site and it needs their sign-in to fetch the file. |

**Remote code:** No, I am not using remote code.

**Data usage**, tick:
- **Personally identifiable information** (when the user saves a Gmail email: its sender's address)
- **Website content** (the text, pages and screenshots the user chooses to save)

Leave everything else unticked. Then tick all three certifications: not sold to third parties; not used or transferred for purposes unrelated to the item's single purpose; not used or transferred to determine creditworthiness or for lending.

**Privacy policy URL:** `https://persona-demo-tau.vercel.app/privacy`

## Distribution tab

- **Visibility: Unlisted**
- Regions: all
- Price: free

## Submit, step by step (about 20 minutes, then review takes a few days)

1. **Privacy contact.** Vercel → persona-demo → Settings → Environment Variables → add `PRIVACY_CONTACT` = the email the store should show → Save → Deployments → ⋯ → Redeploy. Open `/privacy` and check the contact line shows it.
2. **Get the zip.** Open Persona → Capture → **Chrome** → ⋯ → **Store zip**. Keep the file as it is (don't unzip it).
3. **Developer account.** Go to `chrome.google.com/webstore/devconsole`, sign in with the Google account that should own the listing, accept the agreement and pay the **$5 one-time fee**. Turn on 2-Step Verification for that Google account if asked (it's required to publish).
4. **Trader question.** The console asks whether you're a trader (EU rule). For a free test extension pick **Non-trader**. Pick Trader only if you sell through it; then your address and phone are shown publicly.
5. **New item.** Click **+ New item** → upload the zip → wait for "Draft".
6. **Store listing tab.** Paste the description, pick the category and language, upload the 128 icon, the 1280×800 screenshot and the 440×280 tile. Save draft.
7. **Privacy practices tab.** Paste the single purpose and each permission justification from the table above, choose "No remote code", tick the two data types and the three certifications, and paste the privacy policy URL. Save draft.
8. **Distribution tab.** Choose **Unlisted**. Save draft.
9. **Submit for review.** If it says something is missing, the tab with a red dot shows what.
10. **When it's approved** (you get an email; usually 1 to 3 days, sometimes longer for new accounts): copy the item's link from the dashboard and paste it into Persona → Capture → Chrome → ⋯ → **Store link**. From then on the Chrome step is "Add to Chrome" → done.

**Updating later:** bump `version` in `extension/manifest.json`, redeploy, download the Store zip again, then dashboard → the item → **Package** → Upload new package → Submit.
