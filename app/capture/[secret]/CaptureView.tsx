"use client";
// Set up capture. iPhone and Mac: one prebuilt shortcut, added in one tap and
// connected in one more (Connect runs it once with the person's write-only
// key). Chrome: the extension. The hand-built steps stay behind ⋯ → Set up by
// hand. The page shows only the current step. Keys are always shown masked;
// Copy copies the whole value. The vault secret never goes into the
// extension or the shortcut.
import { Children, useCallback, useEffect, useState, type ReactNode } from "react";
import { downloadsScript } from "@/lib/mac-scripts";
import { maskKey, connectUrl } from "@/lib/capture-shared";
import { InboxModel } from "@/components/InboxModel";
import { Brand } from "@/components/Brand";

type Key = { key: string; user: string; label: string; createdAt: string; lastUsedAt?: string; count?: number; pingAt?: string };
type Member = { id: string; name: string; status: string };
const DEVICES = [
  { id: "iphone", label: "iPhone" }, { id: "mac", label: "Mac" }, { id: "chrome", label: "Chrome" }, { id: "email-files", label: "Email" },
] as const;
type Dev = (typeof DEVICES)[number]["id"];
const OLD_HASH: Record<string, Dev> = { "mac-files": "mac", "mac-downloads": "mac" };

// Setup steps, one at a time.
function Steps({ children, label }: { children: ReactNode; label?: string }) {
  const items = Children.toArray(children);
  const [i, setI] = useState(0);
  return (
    <div className="stepper" aria-label={label}>
      <ol className="steps one" start={i + 1}>{items[i]}</ol>
      <div className="stepper-nav">
        {i > 0 ? <button className="btn" onClick={() => setI(i - 1)}>Back</button> : <span />}
        <span className="stepper-n" aria-live="polite">{i + 1}/{items.length}</span>
        <button className="btn" disabled={i === items.length - 1} onClick={() => setI(i + 1)}>Next</button>
      </div>
    </div>
  );
}
const Help = ({ children }: { children: ReactNode }) => <details className="fold help"><summary aria-label="Help">?</summary><div className="hint">{children}</div></details>;
const Wrong = ({ children }: { children: ReactNode }) => <span className="looks wrong"><b>Looks wrong?</b> {children}</span>;
const Right = ({ children }: { children: ReactNode }) => <span className="looks right"><b>Looks right:</b> {children}</span>;

export default function CaptureView({ secret, initialUser, version, install }: { secret: string; initialUser: string; version: string; install: { ios?: string; mac?: string } }) {
  const api = `/api/${encodeURIComponent(secret)}/vault`;
  const [user, setUser] = useState(initialUser);
  const [keys, setKeys] = useState<Key[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [links, setLinks] = useState<{ mac?: string; ios?: string; chrome?: string }>({});
  const [linkDraft, setLinkDraft] = useState<{ mac?: string; ios?: string; chrome?: string }>({});
  const [origin, setOrigin] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [dev, setDev] = useState<Dev>("iphone");
  const [byHand, setByHand] = useState(false);
  const [added, setAdded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const h = window.location.hash.slice(1);
    const ua = navigator.userAgent;
    const guess: Dev = /iPhone|iPad|iPod/.test(ua) ? "iphone" : /Chrome\//.test(ua) ? "chrome" : /Macintosh/.test(ua) ? "mac" : "iphone";
    setDev(DEVICES.some((d) => d.id === h) ? (h as Dev) : OLD_HASH[h] ?? guess);
    if (OLD_HASH[h]) setByHand(true);
    try { setAdded(JSON.parse(localStorage.getItem("persona:added") ?? "{}")); } catch { /* private mode */ }
  }, []);

  const load = useCallback(async () => {
    const r = await fetch(api, { cache: "no-store" });
    if (!r.ok) return setMsg("Couldn't load. Check the link.");
    const d = await r.json();
    setKeys(d.captureKeys ?? []);
    setMembers((d.ws?.members ?? []).filter((m: Member) => m.status === "active"));
    setLinks(d.ws?.config?.shortcutLinks ?? {});
  }, [api]);
  // Close an open menu when clicking anywhere else.
  useEffect(() => {
    const close = (e: MouseEvent) => document.querySelectorAll("details.menu[open], details.help[open]").forEach((d) => { if (!d.contains(e.target as Node)) d.removeAttribute("open"); });
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
    // Back from the Shortcuts app: check whether the phone said hello.
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);

  const mine = keys.filter((k) => k.user === user);
  const current = mine.at(-1);
  const key = current?.key ?? "";
  const masked = key ? maskKey(key) : "";
  const endpoint = `${origin}/api/capture`;
  const fileEndpoint = `${origin}/api/capture/file`;
  const host = origin.replace(/^https?:\/\//, "") || "your Persona site";

  const make = async (label: string) => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "capture.create", user, label }) });
    const d = await r.json();
    if (!r.ok) return setMsg(d.error ?? "Couldn't make a key.");
    setKeys(d.captureKeys ?? []);
    setMsg("New key ✓ Connect again");
  };
  const saveLinks = async () => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "shortcuts", ...links, ...linkDraft }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setMsg(d.error ?? "Couldn't save the link.");
    setLinks(d.ws?.config?.shortcutLinks ?? {});
    setLinkDraft({});
    setMsg("Saved ✓");
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setMsg("Copied ✓"); } catch { window.prompt(`Copy ${what}:`, text); }
  };
  const Copy = ({ text, what, label = "Copy" }: { text: string; what: string; label?: string }) => <button className="btn small" onClick={() => copy(text, what)}>{label}</button>;
  const markAdded = (d: string) => {
    const next = { ...added, [d]: true };
    setAdded(next);
    try { localStorage.setItem("persona:added", JSON.stringify(next)); } catch { /* private mode */ }
  };

  // Connect: run the shortcut once with this person's key; it comes back to /capture/connected.
  const connect = async () => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "capture.connect", user }) });
    const d = await r.json();
    if (!r.ok || !d.connect) return setMsg(d.error ?? "Couldn't connect. Try again.");
    setKeys(d.captureKeys ?? []);
    const url = connectUrl(d.connect.key, `${window.location.origin}/capture/connected?c=${encodeURIComponent(d.connect.code)}`);
    const w = window as unknown as { personaOpen?: (u: string) => void }; // browser tests watch the hand-off
    if (w.personaOpen) w.personaOpen(url); else window.location.href = url;
  };

  const KeyValue = ({ prefix = "", what }: { prefix?: string; what: string }) => (
    <span className="kv"><code data-testid="capture-key">{key ? `${prefix}${masked}` : "No key yet"}</code>{key ? <Copy text={`${prefix}${key}`} what={what} /> : <button className="btn small" onClick={() => make("Capture key")}>Make</button>}</span>
  );
  const FileUrl = () => <span className="kv"><code>{fileEndpoint}?reply=text</code><Copy text={`${fileEndpoint}?reply=text`} what="the address" label="Copy URL" /></span>;
  const iosLink = install.ios ?? links.ios;
  const macLink = install.mac ?? links.mac ?? iosLink;

  return (
    <main className="admin capture">
      <header className="top">
        <Brand><span className="ws-name">Capture</span></Brand>
        <div className="actions">
          <Help>
            <InboxModel />
            {dev === "chrome" && <p>Chrome sends only what you select, plus the page&apos;s address and title, and only when you ask. On Gmail, only the open email&apos;s subject and sender.</p>}
          </Help>
          <details className="menu more">
            <summary className="btn more-btn" aria-label="More" title="More">⋯</summary>
            <div className="menu-body">
              {(dev === "iphone" || dev === "mac") && <button className="btn" onClick={(e) => { setByHand(!byHand); e.currentTarget.closest("details")?.removeAttribute("open"); }}>{byHand ? "One-tap setup" : "Set up by hand"}</button>}
              <a className="btn" href={`/vault/${encodeURIComponent(secret)}`}>Vault</a>
              <p className="menu-sub">Key</p>
              <KeyValue what="the capture key" />
              <label className="inline">For
                <select value={user} onChange={(e) => setUser(e.target.value)}>
                  {(members.length ? members : [{ id: user, name: user, status: "active" }]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              {key && <button className="btn" onClick={() => make("Another device")}>New key</button>}
              {dev === "chrome" ? (
                <>
                  <p className="menu-sub">Chrome Web Store</p>
                  <a className="btn" href={`/api/${encodeURIComponent(secret)}/extension?store=1`} download>Store zip</a>
                  {links.chrome && <button className="btn" onClick={(e) => { setByHand(!byHand); e.currentTarget.closest("details")?.removeAttribute("open"); }}>{byHand ? "Store install" : "Set up by hand"}</button>}
                  <input type="url" aria-label="Store link" placeholder="https://chromewebstore.google.com/detail/…" value={linkDraft.chrome ?? links.chrome ?? ""} onChange={(e) => setLinkDraft({ ...linkDraft, chrome: e.target.value })} />
                  <button className="btn" onClick={saveLinks}>Save link</button>
                </>
              ) : (
                <>
                  <p className="menu-sub">Shortcut link</p>
                  <input type="url" aria-label="Shortcut link" placeholder="https://www.icloud.com/shortcuts/…" value={linkDraft.ios ?? links.ios ?? ""} onChange={(e) => setLinkDraft({ ...linkDraft, ios: e.target.value })} />
                  <button className="btn" onClick={saveLinks}>Save link</button>
                </>
              )}
            </div>
          </details>
        </div>
      </header>
      {msg && <div className="notice-ok" role="status">{msg}</div>}

      <label className="devices">
        <span className="sr-only">Device</span>
        <select value={dev} aria-label="Device" onChange={(e) => { setDev(e.target.value as Dev); setByHand(false); history.replaceState(null, "", `#${e.target.value}`); }}>
          {DEVICES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
      </label>

      {dev === "iphone" && !byHand && (
        <OneTap id="iphone" name="iPhone" link={iosLink} added={!!added.iphone} onAdd={() => markAdded("iphone")} connected={!!current?.pingAt} connect={connect} host={host} byHand={() => setByHand(true)}
          done={<p className="big-line">Share any screenshot → <b>Save to Persona</b></p>}
          extra={
            <details className="fold">
              <summary>Back Tap</summary>
              <ol className="big-lines" aria-label="Back Tap">
                <li>Settings → Accessibility → Touch</li>
                <li>Back Tap</li>
                <li>Double Tap</li>
                <li><b>Save to Persona</b></li>
              </ol>
            </details>
          } />
      )}

      {dev === "mac" && !byHand && (
        <OneTap id="mac" name="Mac" link={macLink} added={!!added.mac} onAdd={() => markAdded("mac")} connected={!!current?.pingAt} connect={connect} host={host} byHand={() => setByHand(true)}
          done={<><p className="big-line">Right-click a file → Quick Actions → <b>Save to Persona</b></p><p className="big-line">Share → <b>Save to Persona</b></p></>} />
      )}

      {dev === "iphone" && byHand && (
        <section className="ws" id="iphone-hand">
          <h2>iPhone by hand</h2>
          <Steps label="iPhone by hand">
            <li>Open the <b>Shortcuts</b> app. It&apos;s its own app, not in Settings: swipe down on your home screen and type &quot;Shortcuts&quot;. Tap <b>+</b>.</li>
            <li>Tap the name at the top → <b>Rename</b> → &quot;Save to Persona&quot;.</li>
            <li>
              Tap <b>ⓘ</b> in the bottom bar → turn on <b>Show in Share Sheet</b> → <b>Done</b>.
              <Right>a gray block at the top says &quot;Receive Images and 18 more from Share Sheet&quot;.</Right>
              Tap the blue words → <b>Deselect All</b> → check <b>Images</b>, <b>Files</b>, <b>PDFs</b>, <b>URLs</b>, <b>Text</b> → <b>Done</b>.
              <Wrong>On older iOS, ⓘ is under the name menu → <b>Details</b>.</Wrong>
            </li>
            <li>Search &quot;Ask for Input&quot; → tap it. Set the prompt to &quot;Note (optional)&quot;. This creates <b>Provided Input</b>, which you&apos;ll use later.</li>
            <li>Search &quot;Repeat with Each&quot; → tap it.<Right>&quot;Repeat with each item in Shortcut Input&quot;.</Right></li>
            <li>
              Search &quot;Get Type&quot; → tap it, then drag it until it&apos;s indented inside Repeat.
              <Right>&quot;Get type of Repeat Item&quot;.</Right>
              <Wrong>Tap the blue word → pick <b>Repeat Item</b>. If a panel with Type / Get options opens, swipe it down without picking anything.</Wrong>
            </li>
            <li>
              Search &quot;If&quot; → tap it → drag it under Get Type, inside Repeat. Tap the first field → <b>Type</b>. Condition: <b>is</b>. Last field: type <code>URL</code>.
              <Right>&quot;If Type is URL&quot;, with Otherwise and End If below it.</Right>
              Don&apos;t paste anything into the If. The URL goes in the next step.
            </li>
            <li>
              Search &quot;Get Contents of URL&quot; → tap it → drag it between If and Otherwise. Shortcuts fills in a variable as the URL (often &quot;Type&quot;): tap it → <b>Clear Variable</b> → paste: <FileUrl />
              Tap ⌄ to open it:
              <ul>
                <li><b>Method</b>: POST</li>
                <li><b>Headers</b> → Add new header: <code>Authorization</code> = <KeyValue prefix="Bearer " what="the key line" /> No empty header rows.</li>
                <li><b>Request Body</b>: JSON → Add new field → Text, three times: <code>url</code> = Repeat Item, <code>note</code> = Provided Input, <code>source</code> = <code>ios-share</code></li>
              </ul>
            </li>
            <li>
              Long-press that block → <b>Duplicate</b>. Drag the copy between Otherwise and End If. Open the copy and change <b>Request Body</b> to <b>Form</b>. Delete the <code>url</code> field.
              Add new field → <b>File</b> → key <code>file</code> → tap the value → pick <b>Repeat Item</b> from the bar above the keyboard.
              The value may look blank after you pick it. That&apos;s normal.
            </li>
            <li>
              Search &quot;Show Notification&quot; → tap it → drag it after End If, still inside Repeat. Tap its blue variable → <b>Clear Variable</b> → pick <b>If Result</b> → tap If Result again → Type: <b>Text</b>.
              <Wrong>If the notification says &quot;Image&quot; or &quot;Notification&quot;, this step is the problem.</Wrong>
            </li>
            <li>
              Check the order:
              <pre className="order" aria-label="Order">{`Ask for Input
Repeat with each item in Shortcut Input
  Get type of Repeat Item
  If Type is URL
    Get contents (JSON)
  Otherwise
    Get contents (Form)
  End If
  Show notification (If Result)
End Repeat`}</pre>
              Test: take a screenshot → Share → <b>Save to Persona</b>.
              <Right>&quot;Saved to Inbox ✓&quot;.</Right>
            </li>
          </Steps>
        </section>
      )}

      {dev === "mac" && byHand && (
        <MacByHand endpoint={endpoint} keyLine={<KeyValue prefix="Bearer " what="the key line" />} fileUrl={<FileUrl />}
          script={downloadsScript(fileEndpoint, key || "YOUR_CAPTURE_KEY")} maskedScript={downloadsScript(fileEndpoint, masked || "YOUR_CAPTURE_KEY")} copy={copy} />
      )}

      {dev === "chrome" && links.chrome && !byHand && (
        <section className="ws" id="chrome">
          <h2>Chrome</h2>
          <Steps label="Chrome" key="store">
            <li><a className="btn wide primary" href={links.chrome} target="_blank" rel="noreferrer">Add to Chrome</a><Right>&quot;Persona capture&quot; added, its icon by the address bar.</Right></li>
            <li>Click the puzzle piece → pin <b>Persona capture</b> → click its icon → paste your key <KeyValue what="the capture key" /> → <b>Save and test</b>.<Right>&quot;Connected: notes go to {user}&apos;s Persona inbox.&quot;</Right></li>
            <li>Select a line on any page → right-click → <b>Save to Persona</b>.<Right>&quot;Saved ✓&quot; in the corner.</Right></li>
          </Steps>
        </section>
      )}
      {dev === "chrome" && (!links.chrome || byHand) && (
        <section className="ws" id="chrome">
          <h2>Chrome</h2>
          <Steps label="Chrome" key="zip">
            <li><a className="btn wide primary" href={`/api/${encodeURIComponent(secret)}/extension`} download>Download v{version}</a><Right>persona-extension-{version}.zip in Downloads.</Right></li>
            <li>Double-click the zip. Move the <b>persona-extension</b> folder to <b>Documents</b>: Chrome runs it from there.<Right>a folder with manifest.json inside.</Right></li>
            <li>Open <code>chrome://extensions</code> <Copy text="chrome://extensions" what="the address" /> → turn on <b>Developer mode</b> (top right) → <b>Load unpacked</b> → pick the folder.<Right>&quot;Persona capture {version}&quot; in the list.</Right><Wrong>Picked the zip? Pick the folder inside it instead.</Wrong></li>
            <li>Click the puzzle piece → pin <b>Persona capture</b> → click its icon → paste your key <KeyValue what="the capture key" /> → <b>Save and test</b>.<Right>&quot;Connected: notes go to {user}&apos;s Persona inbox.&quot;</Right></li>
            <li>Select a line on any page → right-click → <b>Save to Persona</b>.<Right>&quot;Saved ✓&quot; in the corner.</Right><Wrong>A keyboard shortcut does nothing? Set one at <code>chrome://extensions/shortcuts</code>.</Wrong></li>
          </Steps>
        </section>
      )}

      {dev === "email-files" && (
        <section className="ws" id="email-files">
          <h2>Email</h2>
          <Steps label="Email">
            <li>Forward or send an email with attachments to your Persona inbound address (SETUP.md, section 6). Under about 3 MB.</li>
            <li>Each attachment is saved as a file. The email&apos;s text becomes the note.</li>
            <li>A line <b>to: Sparcle</b> (or that subject) picks the place; otherwise it lands in Inbox. No attachments: it becomes a pending lesson.</li>
          </Steps>
        </section>
      )}
    </main>
  );
}

// Step 1 Add, step 2 Connect, then Done. Only the current step shows.
function OneTap({ id, name, link, added, onAdd, connected, connect, host, byHand, done, extra }: {
  id: string; name: string; link?: string; added: boolean; onAdd: () => void; connected: boolean; connect: () => Promise<void>; host: string; byHand: () => void; done: ReactNode; extra?: ReactNode;
}) {
  const [back, setBack] = useState(false);
  const [busy, setBusy] = useState(false);
  const step = connected && !back ? "done" : added && !back ? "connect" : "add";
  return (
    <section className="ws one-tap" id={id} data-step={step}>
      {step === "add" && (
        <>
          <p className="step-n">1/2</p>
          {link
            ? <a className="btn primary wide" href={link} onClick={() => { onAdd(); setBack(false); }}>Add to {name}</a>
            : <button className="btn primary wide" onClick={byHand}>Set up by hand</button>}
          {link && <p className="big-line">Then tap <b>Add Shortcut</b>.</p>}
          {link && added && <button className="btn" onClick={() => setBack(false)}>Next</button>}
        </>
      )}
      {step === "connect" && (
        <>
          <p className="step-n">2/2</p>
          <p className="prompt-line">&quot;Allow Save to Persona to access {host}?&quot; → <b>Always Allow</b></p>
          <p className="prompt-line">File access for key.txt → <b>Allow</b></p>
          <button className="btn primary wide" disabled={busy} onClick={async () => { setBusy(true); try { await connect(); } finally { setBusy(false); } }}>Connect</button>
          <button className="btn" onClick={() => setBack(true)}>Back</button>
        </>
      )}
      {step === "done" && (
        <>
          <h2 data-testid="phone-connected">{name} connected ✓</h2>
          {done}
          {extra}
        </>
      )}
    </section>
  );
}

function MacByHand({ endpoint, keyLine, fileUrl, script, maskedScript, copy }: {
  endpoint: string; keyLine: ReactNode; fileUrl: ReactNode; script: string; maskedScript: string; copy: (text: string, what: string) => void;
}) {
  const [which, setWhich] = useState<"text" | "files" | "downloads">("files");
  return (
    <section className="ws" id="mac-hand">
      <div className="ws-head">
        <h2>Mac by hand</h2>
        <select aria-label="Which" value={which} onChange={(e) => setWhich(e.target.value as typeof which)}>
          <option value="files">Files</option><option value="text">Text</option><option value="downloads">Downloads</option>
        </select>
      </div>
      {which === "text" && (
        <Steps key="text" label="Mac text">
          <li>Open <b>Shortcuts</b> → <b>File → New Shortcut</b>. Name it <b>Save text to Persona</b>.</li>
          <li><b>ⓘ</b> → <b>Details</b> → tick <b>Use as Quick Action</b> and <b>Services Menu</b>. Click <b>Any</b> → <b>Clear</b> → tick only <b>Text</b>.<Right>&quot;Receive Text from Quick Actions&quot;.</Right></li>
          <li>Add <b>Get Contents of URL</b>. URL: <span className="kv"><code>{endpoint}?reply=text</code><button className="btn small" onClick={() => copy(`${endpoint}?reply=text`, "the URL")}>Copy URL</button></span></li>
          <li>Click <b>›</b>: <b>Method</b> POST · <b>Headers</b> → <code>Authorization</code> = {keyLine} · <b>Request Body</b> JSON: <code>text</code> = Shortcut Input, <code>app</code> = <code>mac</code>.</li>
          <li>Add <b>Show Notification</b> with <b>Contents of URL</b>.<Wrong>It says &quot;Notification&quot;? Replace its text with the Contents of URL variable.</Wrong></li>
          <li>Select a sentence in Notes → right-click → <b>Services → Save text to Persona</b>.<Right>&quot;Saved to Inbox ✓&quot;.</Right></li>
        </Steps>
      )}
      {which === "files" && (
        <Steps key="files" label="Mac files">
          <li>Open <b>Shortcuts</b> → <b>File → New Shortcut</b>. Name it <b>Save file to Persona</b>.</li>
          <li><b>ⓘ</b> → <b>Details</b> → tick <b>Use as Quick Action</b> → tick <b>Finder</b>. Click <b>Any</b> → <b>Clear</b> → tick <b>Files</b>, <b>Images</b>, <b>PDFs</b>.<Right>&quot;Receive Files, Images and PDFs from Quick Actions&quot;.</Right></li>
          <li>Add <b>Ask for Input</b> (prompt: Note (optional)), then <b>Repeat with Each</b> item in <b>Shortcut Input</b>.</li>
          <li>Inside the repeat, add <b>Get Contents of URL</b>: {fileUrl}</li>
          <li>Click <b>›</b>: <b>Method</b> POST · <b>Headers</b> → <code>Authorization</code> = {keyLine} · <b>Request Body</b> Form: <b>File</b> <code>file</code> = Repeat Item, <b>Text</b> <code>note</code> = Provided Input, <b>Text</b> <code>source</code> = <code>mac-finder</code>.</li>
          <li>Still inside the repeat, add <b>Show Notification</b> with <b>Contents of URL</b>.</li>
          <li>Right-click a PDF in Finder → <b>Quick Actions → Save file to Persona</b>.<Right>&quot;Saved to Inbox ✓&quot;.</Right></li>
        </Steps>
      )}
      {which === "downloads" && (
        <Steps key="downloads" label="Downloads">
          <li>Open <b>Automator</b> → <b>New Document</b> → <b>Folder Action</b> → <b>Choose</b>. At the top: <b>Other…</b> → pick <b>Downloads</b>.</li>
          <li>Add <b>Run Shell Script</b>: Shell <code>/bin/zsh</code>, Pass input <b>as arguments</b>.</li>
          <li>Replace the box&apos;s contents with this script (Copy includes your key): <pre className="code">{maskedScript}</pre><button className="btn small" onClick={() => copy(script, "the script")}>Copy script</button></li>
          <li><b>File → Save</b> → <b>Save downloads to Persona</b>.</li>
          <li>Download any PDF → <b>Save</b>.<Right>a notification says where it went.</Right><Wrong>No dialog? Allow Automator to show dialogs and notifications when macOS asks.</Wrong></li>
        </Steps>
      )}
    </section>
  );
}
