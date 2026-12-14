"use client";
// Set up capture: the Persona Chrome extension, Mac Quick Actions (text and
// files), the Downloads-folder prompt, the iPhone share sheet and email. All
// use a write-only capture key (never the vault secret).
import { useEffect, useState } from "react";
import { downloadsScript } from "@/lib/mac-scripts";

type Key = { key: string; user: string; label: string; createdAt: string; lastUsedAt?: string; count?: number };
type Member = { id: string; name: string; status: string };

export default function CaptureView({ secret, initialUser, version }: { secret: string; initialUser: string; version: string }) {
  const api = `/api/${encodeURIComponent(secret)}/vault`;
  const [user, setUser] = useState(initialUser);
  const [keys, setKeys] = useState<Key[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [links, setLinks] = useState<{ mac?: string; ios?: string }>({});
  const [linkDraft, setLinkDraft] = useState<{ mac?: string; ios?: string }>({});
  const [origin, setOrigin] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const r = await fetch(api, { cache: "no-store" });
    if (!r.ok) return setMsg("Couldn't load capture keys. Check the vault link.");
    const d = await r.json();
    setKeys(d.captureKeys ?? []);
    setMembers((d.ws?.members ?? []).filter((m: Member) => m.status === "active"));
    setLinks(d.ws?.config?.shortcutLinks ?? {});
  };
  const saveLinks = async () => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "shortcuts", ...links, ...linkDraft }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setMsg(d.error ?? "Couldn't save the link.");
    setLinks(d.ws?.config?.shortcutLinks ?? {});
    setLinkDraft({});
    setMsg("Install link saved. Teammates see an Install button here.");
  };
  useEffect(() => { setOrigin(window.location.origin); void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = keys.filter((k) => k.user === user);
  const key = mine.at(-1)?.key ?? "";
  const endpoint = `${origin}/api/capture`;
  const fileEndpoint = `${origin}/api/capture/file`;
  const header = key ? `Bearer ${key}` : "Bearer (make a capture key above first)";
  const Header = () => <div className="kv"><code>{header}</code>{key && <Copy text={`Bearer ${key}`} what="the header value" />}</div>;
  const FileUrl = () => <div className="kv"><code>{fileEndpoint}?reply=text</code><Copy text={`${fileEndpoint}?reply=text`} what="the address" /></div>;
  const script = downloadsScript(fileEndpoint, key || "YOUR_CAPTURE_KEY");

  const make = async (label: string) => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "capture.create", user, label }) });
    const d = await r.json();
    if (!r.ok) return setMsg(d.error ?? "Couldn't make a capture key.");
    setKeys(d.captureKeys ?? []);
    setMsg("New capture key made.");
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setMsg(`Copied ${what}.`); } catch { window.prompt(`Copy ${what}:`, text); }
  };
  const Copy = ({ text, what }: { text: string; what: string }) => <button className="btn small" onClick={() => copy(text, what)}>Copy</button>;

  return (
    <main className="admin capture">
      <header className="top">
        <div className="brand">Persona <span className="muted">capture</span></div>
        <a className="btn" href={`/vault/${encodeURIComponent(secret)}`}>Open the vault</a>
      </header>
      <p className="lead">Save text and files from LinkedIn, Gmail, any web page, Finder, your Downloads folder, your iPhone or email straight into Persona. Files are filed for you (or wait in the Inbox with a suggestion); ask your AI to process the rest with the <b>persona-process-notes</b> prompt.</p>
      {msg && <div className="notice-ok" role="status">{msg}</div>}

      <section className="ws">
        <h2>1. Your capture key</h2>
        <p className="hint">Write-only: it can add notes and files for this person and nothing else. It can&apos;t read your vault or any file. Your vault secret never goes into the extension or the shortcuts. Revoke it any time in the vault (You → Capture keys).</p>
        <div className="row tight">
          <label className="inline">Notes are saved for
            <select value={user} onChange={(e) => setUser(e.target.value)}>
              {(members.length ? members : [{ id: user, name: user, status: "active" }]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </div>
        {key ? (
          <div className="kv"><span>Capture key</span><code data-testid="capture-key">{key}</code><Copy text={key} what="the capture key" /></div>
        ) : (
          <button className="btn primary" onClick={() => make("Extension and Mac shortcut")}>Make a capture key</button>
        )}
        <div className="kv"><span>Persona address</span><code>{endpoint}</code><Copy text={endpoint} what="the address" /></div>
        {key && <button className="link small" onClick={() => make("Another device")}>Make another key (for a second device)</button>}
      </section>

      <section className="ws" id="chrome">
        <h2>2. Chrome extension (LinkedIn, Gmail, any page, files)</h2>
        <p className="hint">Select text → right-click → <b>Save to Persona</b>, or press <b>Alt+Shift+S</b> (<b>Option+Shift+S</b> on a Mac). About 3 minutes, once. It sends only what you select, plus the page&apos;s address and title, and only when you ask. On Gmail it sends only the open email&apos;s subject and sender, never the email itself.</p>
        <ol className="steps">
          <li><a className="btn primary" href={`/api/${encodeURIComponent(secret)}/extension`} download>Download the extension (v{version})</a> <span className="muted">Your Persona address is already inside. No key, no secret.</span></li>
          <li>Open the downloaded <b>persona-extension-{version}.zip</b> (double-click it). You get a folder called <b>persona-extension</b>. Move it somewhere it can stay, like <b>Documents</b>: Chrome runs the extension from that folder.</li>
          <li>In Chrome, open a new tab and go to <code>chrome://extensions</code> <Copy text="chrome://extensions" what="the address" /> (paste it in the address bar; web pages can&apos;t link there).</li>
          <li>Turn on <b>Developer mode</b> (the switch at the top right).</li>
          <li>Click <b>Load unpacked</b> (top left) → pick the <b>persona-extension</b> folder → <b>Select</b>. <b>Persona capture {version}</b> appears in the list.</li>
          <li>Click the puzzle-piece icon in Chrome&apos;s toolbar → click the pin next to <b>Persona capture</b>.</li>
          <li>Click the Persona icon → paste your capture key (the Copy button in section 1 at the top of this page) → <b>Save and test</b>. It says <b>Connected: notes go to {user}&apos;s Persona inbox.</b></li>
          <li>Try it on LinkedIn: select a line on a profile or post → right-click → <b>Save to Persona</b>. A notice in the corner says <b>Saved to Persona ✓</b>, the icon counts today&apos;s saves, and the note glows in the vault&apos;s <b>Team → Inbox</b> within a few seconds.</li>
          <li>Optional: click the Persona icon to add a note to the last capture, or mark it for <b>Me</b>, the <b>Team</b> or <b>An account</b>.</li>
        </ol>
        <h3>Save files from Chrome</h3>
        <p className="hint">Each opens a small <b>Save to Persona</b> window: a note (optional), where it goes (<b>Auto</b> unless you pick; your last choice is remembered), then <b>Save</b> or Enter.</p>
        <ul className="steps">
          <li><b>A link:</b> right-click it → <b>Save link to Persona</b>. PDFs, GitHub files (saved as the file itself) and Google Docs (as a PDF plus its text). The first Google Doc asks you to <b>Allow</b> reading docs.google.com, once.</li>
          <li><b>This page:</b> right-click the page → <b>Save this page to Persona</b>, or <b>Alt+Shift+P</b>. A PDF, GitHub file or Google Doc is saved as the file; anything else (a Claude artifact, an article) as its text plus a screenshot of the whole page.</li>
          <li><b>A region:</b> <b>Alt+Shift+X</b> (or the Persona icon → <b>Screenshot a region</b>) → drag a box. It waits in the Inbox for your AI to look at when you process it, and is deleted after 30 days unless you pin it. Screenshots can include private info; drag a box instead of capturing the whole screen.</li>
          <li><b>Downloads:</b> Persona icon → <b>Downloads</b> → <b>Allow download prompts</b> (Chrome asks once). When a PDF, DOCX or MD download finishes, a notification asks <b>Save [name] to Persona?</b> with <b>Save</b> and <b>Add note</b>. Change it to every download, or Off, in the same place.</li>
          <li>Files up to 4.2 MB go from Chrome; Persona fetches bigger public files itself (up to 25 MB). Anything else: drag it into the vault.</li>
        </ul>
        <details>
          <summary>If something goes wrong</summary>
          <ul className="steps">
            <li><b>Every error is shown</b> in the corner of the page and in the extension (the icon turns red with a <b>!</b>). It says what to fix, e.g. <i>&quot;That capture key isn&apos;t valid (it may have been revoked)…&quot;</i>.</li>
            <li><b>A shortcut does nothing:</b> another extension may use it, or Chrome kept it for itself. Open <code>chrome://extensions/shortcuts</code> and set one for Persona capture (the Persona icon has a <b>Set keys</b> link when Chrome skipped one).</li>
            <li><b>A download says &quot;Drag it into the vault or the chat save box&quot;:</b> the page made that file inside the browser, so it can&apos;t be fetched again. Drag it from your Downloads folder into the vault.</li>
            <li><b>Gmail says &quot;open an email first&quot;:</b> open the email itself (not the inbox list), then save.</li>
            <li><b>Chrome&apos;s own pages and the Web Store</b> can&apos;t be read by any extension; copy the text into the vault instead.</li>
            <li><b>Update to a newer version:</b> download again, replace the folder&apos;s contents, then click ↻ on the extension in <code>chrome://extensions</code>.</li>
            <li><b>What it&apos;s allowed to do:</b> add right-click items, keep your address and key in Chrome, read and capture the current tab only when you save, and talk to {origin || "your Persona address"}. Only if you allow them: see finished downloads and show notifications; fetch files from docs.google.com, raw.githubusercontent.com, or a site you&apos;re signed in to when you save a link from it.</li>
          </ul>
        </details>
      </section>

      <section className="ws" id="mac">
        <h2>3. Mac: save selected text (any app)</h2>
        <p className="hint">Select text anywhere on your Mac → right-click → <b>Services → Save to Persona</b> (or press your keyboard shortcut). About 5 minutes, once.</p>
        <ol className="steps">
          <li>Open the <b>Shortcuts</b> app → <b>File → New Shortcut</b>. Click the title at the top and name it <b>Save to Persona</b>.</li>
          <li>Click the <b>ⓘ</b> (Shortcut Details) in the right sidebar → <b>Details</b> → tick <b>Use as Quick Action</b>, then tick <b>Services Menu</b>.</li>
          <li>At the top of the shortcut it now says <i>Receive <b>Any</b> input from <b>Quick Actions</b></i>. Click <b>Any</b> → click <b>Clear</b> → tick only <b>Text</b>.</li>
          <li>In the search box on the right, type <b>Get Contents of URL</b> and drag it in. Click the blue <b>URL</b> placeholder and paste:
            <div className="kv"><code>{endpoint}?reply=text</code><Copy text={`${endpoint}?reply=text`} what="the shortcut URL" /></div>
          </li>
          <li>Click the <b>›</b> (Show More) on that action:
            <ul>
              <li><b>Method</b>: POST</li>
              <li><b>Headers</b> → <b>Add new header</b>: Key <code>Authorization</code>, Value:
                <div className="kv"><code>{key ? `Bearer ${key}` : "Bearer (make a capture key above first)"}</code>{key && <Copy text={`Bearer ${key}`} what="the header value" />}</div>
              </li>
              <li><b>Request Body</b>: JSON → <b>Add new field</b> → <b>Text</b>: Key <code>text</code>, Value: right-click the value box → <b>Insert Variable</b> → <b>Shortcut Input</b>.</li>
              <li><b>Add new field</b> → <b>Text</b>: Key <code>app</code>, Value <code>mac</code>.</li>
            </ul>
          </li>
          <li>Search for <b>Show Notification</b> and drag it below. Replace its text with the <b>Contents of URL</b> variable (right-click → Insert Variable → Contents of URL). It shows <b>Saved to Persona</b>, or exactly what went wrong.</li>
          <li>Optional keyboard shortcut: <b>ⓘ → Details → Add Keyboard Shortcut</b> and press e.g. <b>⌃⌥⌘S</b>. (Or System Settings → Keyboard → Keyboard Shortcuts → Services → Text → Save to Persona.)</li>
          <li>Try it: select a sentence in Notes or Mail → right-click → <b>Services → Save to Persona</b>. The note appears in the vault&apos;s <b>Team → Inbox</b> within a few seconds, glowing green.</li>
        </ol>
        <details>
          <summary>Test from Terminal instead (optional)</summary>
          <pre className="code">{`curl -X POST '${endpoint}' \\\n  -H 'Authorization: Bearer ${key || "YOUR_CAPTURE_KEY"}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"text":"Testing Persona capture","app":"mac"}'`}</pre>
        </details>
      </section>

      <section className="ws" id="mac-files">
        <h2>4. Mac: save files from Finder</h2>
        <p className="hint">Right-click any file in Finder → <b>Quick Actions → Save file to Persona</b>. Add a note if you like (a line <b>to: Sparcle</b> picks where it goes); otherwise Persona files it. About 4 minutes, once. Files up to 4.2 MB; drag bigger ones into the vault.</p>
        {links.mac && <p><a className="btn primary" href={links.mac} target="_blank" rel="noreferrer">Install “Save file to Persona”</a> <span className="muted">It asks for your capture key when you add it (copy it from section 1).</span></p>}
        <ol className="steps">
          <li>Open <b>Shortcuts</b> → <b>File → New Shortcut</b>. Name it <b>Save file to Persona</b>.</li>
          <li><b>ⓘ</b> (Shortcut Details) → <b>Details</b> → tick <b>Use as Quick Action</b> → tick <b>Finder</b>.</li>
          <li>At the top it says <i>Receive <b>Any</b> input from <b>Quick Actions</b></i>. Click <b>Any</b> → <b>Clear</b> → tick <b>Files</b>, <b>Images</b> and <b>PDFs</b>.</li>
          <li>Search <b>Ask for Input</b>, drag it in. Set the prompt to <code>Note (optional). A line “to: Sparcle” picks the place.</code></li>
          <li>Search <b>Repeat with Each</b>, drag it in, and set it to repeat with <b>Shortcut Input</b> (right-click the input box → Insert Variable → Shortcut Input).</li>
          <li>Inside the repeat, add <b>Get Contents of URL</b>. URL: <FileUrl /></li>
          <li>Click <b>›</b> (Show More) on it:
            <ul>
              <li><b>Method</b>: POST</li>
              <li><b>Headers</b> → <b>Add new header</b>: Key <code>Authorization</code>, Value: <Header /></li>
              <li><b>Request Body</b>: <b>Form</b>. Add three fields:
                <ul>
                  <li><b>File</b>: Key <code>file</code>, Value: Insert Variable → <b>Repeat Item</b>.</li>
                  <li><b>Text</b>: Key <code>note</code>, Value: Insert Variable → <b>Provided Input</b>.</li>
                  <li><b>Text</b>: Key <code>source</code>, Value <code>mac-finder</code>.</li>
                </ul>
              </li>
            </ul>
          </li>
          <li>Still inside the repeat, add <b>Show Notification</b> with the <b>Contents of URL</b> variable. It says where the file went (e.g. <i>Saved Sparcle SOW.pdf to Sparcle → Files</i>), or exactly what went wrong.</li>
          <li>Try it: right-click a PDF in Finder → <b>Quick Actions → Save file to Persona</b> → type a note or just press <b>Done</b>.</li>
        </ol>
      </section>

      <section className="ws" id="mac-downloads">
        <h2>5. Mac: ask when a PDF, DOCX or MD lands in Downloads</h2>
        <p className="hint">A small dialog: <b>Save NAME to Persona?</b> with <b>Save</b>, <b>Add note</b> and <b>Skip</b>. Uses Automator, which is already on your Mac. About 3 minutes, once. (Using Chrome&apos;s download prompt from the extension? Turn one of them off so you&apos;re not asked twice.)</p>
        <ol className="steps">
          <li>Open <b>Automator</b> (Applications) → <b>New Document</b> → <b>Folder Action</b> → <b>Choose</b>.</li>
          <li>At the top: <i>Folder Action receives files and folders added to</i> → <b>Other…</b> → pick your <b>Downloads</b> folder.</li>
          <li>In the search box on the left, type <b>Run Shell Script</b> and drag it to the right. Set <b>Shell</b> to <code>/bin/zsh</code> and <b>Pass input</b> to <b>as arguments</b>.</li>
          <li>Replace everything in the box with this script (your key is already in it):
            <pre className="code">{script}</pre>
            <Copy text={script} what="the script" />
          </li>
          <li><b>File → Save</b> → name it <b>Save downloads to Persona</b>.</li>
          <li>Try it: download any PDF. A dialog asks <b>Save NAME to Persona?</b>; click <b>Save</b>. A notification says where it went. The first time, macOS asks to let Automator show dialogs and notifications: click <b>OK</b>/<b>Allow</b>.</li>
          <li>To stop it: right-click the Downloads folder in Finder → <b>Services → Folder Actions Setup…</b> → untick it.</li>
        </ol>
      </section>

      <section className="ws" id="iphone">
        <h2>6. iPhone: the share sheet</h2>
        <p className="hint">In any app: <b>Share → Save to Persona</b>, for files, PDFs, images and links (Persona fetches a link&apos;s file). Optional note; a line <b>to: Sparcle</b> picks the place. About 4 minutes, once.</p>
        {links.ios && <p><a className="btn primary" href={links.ios} target="_blank" rel="noreferrer">Install “Save to Persona” on iPhone</a> <span className="muted">Open this page on your iPhone. It asks for your capture key when you add it.</span></p>}
        <ol className="steps">
          <li>On your iPhone, open <b>Shortcuts</b> → <b>+</b>. Tap the name at the top → <b>Rename</b> → <b>Save to Persona</b>.</li>
          <li>Tap the name again → <b>Details</b> → turn on <b>Show in Share Sheet</b> → <b>Done</b>. At the top it now says <i>Receive <b>Images and 18 more</b> from Share Sheet</i>: tap it → <b>Deselect All</b> → select <b>Files</b>, <b>Images</b>, <b>PDFs</b> and <b>URLs</b> → <b>Done</b>.</li>
          <li>Tap <b>Search Actions</b> → add <b>Ask for Input</b>. Prompt: <code>Note (optional)</code>.</li>
          <li>Add <b>Repeat with Each</b> → tap <b>Items</b> → <b>Shortcut Input</b>.</li>
          <li>Inside the repeat, add <b>Get Type</b> (of <b>Repeat Item</b>), then <b>If</b>: <b>Type</b> <b>is</b> <code>URL</code>.</li>
          <li>Inside <b>If</b>: add <b>Get Contents of URL</b>. Tap the URL and paste: <FileUrl /> Tap <b>›</b>: <b>Method</b> POST; <b>Headers</b> → <code>Authorization</code> = <Header /> <b>Request Body</b> <b>JSON</b> with three Text fields: <code>url</code> = <b>Repeat Item</b>, <code>note</code> = <b>Provided Input</b>, <code>source</code> = <code>ios-share</code>.</li>
          <li>Under <b>Otherwise</b>: the same <b>Get Contents of URL</b> (long-press the first one → <b>Duplicate</b> → drag it under Otherwise), but <b>Request Body</b> <b>Form</b>: <b>File</b> <code>file</code> = <b>Repeat Item</b>, <b>Text</b> <code>note</code> = <b>Provided Input</b>, <b>Text</b> <code>source</code> = <code>ios-share</code>.</li>
          <li>After <b>End If</b>, add <b>Show Notification</b> with the <b>If Result</b> variable.</li>
          <li>Try it: in Files or Mail, open a PDF → <b>Share</b> → <b>Save to Persona</b> → <b>Done</b>. A notification says where it went.</li>
        </ol>
        <details>
          <summary>Give the team an Install link (optional)</summary>
          <p className="hint">Build it once, then share it so teammates install it in one tap. Before sharing, make the key a question so nobody gets yours: in the shortcut, replace the key in both <b>Authorization</b> headers with a <b>Text</b> action at the top (value: your key) and use its variable; then <b>ⓘ → Setup</b> (on a Mac: Shortcut Details → <b>Setup</b>) → <b>Add Question</b> for that Text. Then <b>Share → Copy iCloud Link</b> and paste it here.</p>
          <div className="row tight">
            <input type="url" placeholder="https://www.icloud.com/shortcuts/… (iPhone)" value={linkDraft.ios ?? links.ios ?? ""} onChange={(e) => setLinkDraft({ ...linkDraft, ios: e.target.value })} />
            <input type="url" placeholder="https://www.icloud.com/shortcuts/… (Mac Finder)" value={linkDraft.mac ?? links.mac ?? ""} onChange={(e) => setLinkDraft({ ...linkDraft, mac: e.target.value })} />
            <button className="btn" onClick={saveLinks}>Save links</button>
          </div>
        </details>
      </section>

      <section className="ws" id="email-files">
        <h2>7. Email files to Persona</h2>
        <p className="hint">Forward or send an email with attachments to your Persona inbound address (set up in SETUP.md, section 6: the same address that takes lessons by email). Each attachment is saved as a file. The email&apos;s text becomes the note; a line <b>to: Sparcle</b> (or the subject <b>to: Sparcle</b>) says where they go, otherwise Persona files them. Emails without attachments still become pending lessons. Keep each email under about 3 MB of attachments.</p>
      </section>

      <section className="ws" id="files-api">
        <h2>Test the file address (optional)</h2>
        <pre className="code">{`curl -F 'file=@report.pdf' -F 'note=to: Sparcle' \\\n  -H 'Authorization: Bearer ${key || "YOUR_CAPTURE_KEY"}' \\\n  '${fileEndpoint}?reply=text'`}</pre>
      </section>
    </main>
  );
}
