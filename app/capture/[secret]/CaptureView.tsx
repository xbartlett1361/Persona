"use client";
// Set up capture: the Persona Chrome extension and a macOS Shortcuts Quick
// Action. Both use a write-only capture key (never the vault secret).
import { useEffect, useState } from "react";

type Key = { key: string; user: string; label: string; createdAt: string; lastUsedAt?: string; count?: number };
type Member = { id: string; name: string; status: string };

export default function CaptureView({ secret, initialUser }: { secret: string; initialUser: string }) {
  const api = `/api/${encodeURIComponent(secret)}/vault`;
  const [user, setUser] = useState(initialUser);
  const [keys, setKeys] = useState<Key[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [origin, setOrigin] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const r = await fetch(api, { cache: "no-store" });
    if (!r.ok) return setMsg("Couldn't load capture keys. Check the vault link.");
    const d = await r.json();
    setKeys(d.captureKeys ?? []);
    setMembers((d.ws?.members ?? []).filter((m: Member) => m.status === "active"));
  };
  useEffect(() => { setOrigin(window.location.origin); void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = keys.filter((k) => k.user === user);
  const key = mine.at(-1)?.key ?? "";
  const endpoint = `${origin}/api/capture`;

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
      <p className="lead">Save text from LinkedIn, Gmail, any web page or any Mac app straight into Persona&apos;s Inbox. Later, ask your AI to process it with the <b>persona-process-notes</b> prompt.</p>
      {msg && <div className="notice-ok" role="status">{msg}</div>}

      <section className="ws">
        <h2>1. Your capture key</h2>
        <p className="hint">Write-only: it can add notes for this person and nothing else. It can&apos;t read your vault. Your vault secret never goes into the extension or the shortcut. Revoke it any time in the vault (You → Capture keys).</p>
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

      <section className="ws">
        <h2>2. Chrome extension (LinkedIn, Gmail, any page)</h2>
        <p className="hint">Coming in the next update on this page: a download with load-unpacked steps.</p>
      </section>

      <section className="ws" id="mac">
        <h2>3. Mac shortcut (any app)</h2>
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
    </main>
  );
}
