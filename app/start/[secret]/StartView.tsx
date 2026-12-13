"use client";
// Onboarding. The main path is free: connect, then paste a prompt into your own
// AI chat (Claude, ChatGPT or any assistant that supports MCP connectors),
// which saves through the save_onboarding tool. The optional
// upload-here path (1 upload, 2 what Persona learned, 3 pitch) uses API credits.
import { useEffect, useRef, useState } from "react";
import type { Learned } from "@/lib/prompts";
import { cardParts, PARTS, MAX_CORRECTIONS, type Part } from "@/lib/onboard-shared";
import { ACCEPT } from "@/lib/extract-shared";
import { Highlighted } from "../../vault/[secret]/Card";
import { userId } from "@/lib/names-shared";

const MAX_UPLOAD = 4.4 * 1024 * 1024; // Vercel's request limit is 4.5 MB

type LearnResult = { learned: Learned; files: { name: string; kind: string; chars: number }[]; skipped: string[] };
type Pitch = {
  runId: string; account: string; task: string; diagnosis: string; draft: string;
  matched?: { group?: string; score: number; name: string };
  used: { id: string; type: string; title: string; why: string }[];
  rationale: { account_type: string; matched_past_work: string; rules_applied: string[] };
};

type Props = { secret: string; initialUser: string; importId?: string; google: boolean; keyMissing?: string };

// How to add the connector in each assistant. "Other" covers any MCP client.
const TOOLS = {
  claude: { name: "Claude", steps: <>In Claude: <b>Settings → Connectors → Add custom connector</b>. Name it Persona, paste the link, then switch Persona on in the chat&apos;s tools menu.</> },
  chatgpt: { name: "ChatGPT", steps: <>In ChatGPT: <b>Settings → Apps → Advanced settings → Developer mode</b> on, then <b>Create</b>. Name it Persona, paste the link, choose No authentication. In a chat: <b>+ → More → Developer mode</b> and turn Persona on.</> },
  other: { name: "Another AI", steps: <>Any assistant that supports <b>MCP connectors</b> (sometimes called custom connectors, tools or integrations) works. Add a new remote MCP server, name it Persona, paste the link, no authentication.</> },
} as const;
type Tool = keyof typeof TOOLS;

// The prompt the user pastes into their AI chat for the free path.
const chatPrompt = (name: string) => `I've attached some of my own work (proposals, decks, sent emails). Learn how I work from it, for Persona.

1. Call Persona's get_context first so you know the grouping axes.
2. Show me "Here's what I learned about you" in five parts: my voice, the templates and structures I reuse, how I research, my past clients grouped by signal, and my open pipeline. Only include what the files actually show.
3. Ask me to correct up to 3 things.
4. When I say it looks right, save everything with Persona's save_onboarding tool (my corrections included), then call show_learned_profile so I can see and correct it.
5. Then ask me "Who are you pitching this week?", draft for them with get_context, and call review_output after the draft.

(I'm ${name} in Persona.)`;

export default function StartView(p: Props) {
  const [name, setName] = useState(p.initialUser); // as they typed it, capitals and all
  const user = userId(name) || "xander"; // the lowercase id in their link
  const [copied, setCopied] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("claude");
  const [origin, setOrigin] = useState(""); // set after load, so server and browser render the same first
  useEffect(() => setOrigin(window.location.origin), []);
  const connector = `${origin}/api/${encodeURIComponent(p.secret)}/${user}/mcp`;
  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 2500); }
    catch { prompt("Copy this:", text); }
  };
  return (
    <main className="start">
      <header className="bar">
        <b>Persona</b>
        <a href={`/vault/${encodeURIComponent(p.secret)}`}>Open the vault</a>
      </header>

      <section className="band hero">
        <div className="inner">
          <h1>Teach Persona how you work.</h1>
          <p>It happens in a chat with the AI you already use (Claude, ChatGPT or another), so it&apos;s free: it runs on the plan you already have, not on API credits. Takes about five minutes.</p>
          <label className="who">Your name <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)}
            onBlur={() => name.trim() && fetch(`/api/${encodeURIComponent(p.secret)}/onboard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "name", user, name: name.trim() }) }).catch(() => {})} /></label>
          {name.trim() && user !== name.trim() && <p className="fine light">Your link uses <code>{user}</code>; you&apos;ll show as {name.trim()}.</p>}
        </div>
      </section>

      <div className="wrap">
        <section className="panel">
          <h2><span className="step">1</span> Connect Persona to your AI</h2>
          <div className="row" role="group" aria-label="Which AI do you use?">
            {(Object.keys(TOOLS) as Tool[]).map((t) => (
              <button key={t} className={`pill ${t === tool ? "dark" : "ring"}`} aria-pressed={t === tool} onClick={() => setTool(t)}>{TOOLS[t].name}</button>
            ))}
          </div>
          <p>{TOOLS[tool].steps} Already connected? Skip this.</p>
          <div className="copy-row"><code>{connector}</code><button className="pill dark" onClick={() => copy("link", connector)}>{copied === "link" ? "Copied" : "Copy link"}</button></div>
        </section>

        <section className="panel">
          <h2><span className="step">2</span> Start a new chat, attach your work, paste this</h2>
          <p>Attach 3 to 10 things you wrote: proposals, decks as PDF, sent emails. Then paste:</p>
          <textarea className="prompt" readOnly rows={14} value={chatPrompt(name.trim() || user)} onFocus={(e) => e.target.select()} />
          <div className="row"><button className="pill dark" onClick={() => copy("prompt", chatPrompt(name.trim() || user))}>{copied === "prompt" ? "Copied" : "Copy the prompt"}</button></div>
          <p className="fine">Tip: if your AI is already connected to your email or Google Drive, add &quot;also read my last 30 sent emails&quot; instead of attaching files. Never collected: personal accounts and private chats.</p>
        </section>

        <section className="panel">
          <h2><span className="step">3</span> Watch it land</h2>
          <p>Your AI shows you five parts, you correct up to three, and it saves. Your voice appears under <b>You</b> in the vault, past clients and pipeline under <b>Accounts</b>, and each correction becomes a personal lesson. Then it asks who you&apos;re pitching this week and drafts for them.</p>
          <div className="row"><a className="pill ring" href={`/vault/${encodeURIComponent(p.secret)}`}>Open the vault</a></div>
        </section>

        <details className="advanced" open={!!p.importId}>
          <summary>Advanced</summary>
          <div className="panel paid">
          <h2>Upload files here instead (uses paid API credits)</h2>
          {p.keyMissing ? (
            <p className="fine">This optional path has Persona&apos;s own server call an AI model, which needs a separate API key that bills per use. You don&apos;t need it: the steps above do the same thing for free in whichever AI you use.</p>
          ) : (
            <>
              <p className="fine">This path has Persona&apos;s server call an AI model (Claude, via your ANTHROPIC_API_KEY), billed per use (roughly a few cents per run). Delete the key in Vercel to switch it off.</p>
              <PaidFlow {...p} user={user} />
            </>
          )}
          </div>
        </details>
      </div>
    </main>
  );
}

function PaidFlow(p: Props & { user: string }) {
  const api = `/api/${encodeURIComponent(p.secret)}/onboard`;
  const user = p.user;
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [learned, setLearned] = useState<LearnResult | null>(null);
  const [fixes, setFixes] = useState<{ part: Part; text: string }[]>([]);
  const [saved, setSaved] = useState<{ items: number; accounts: number; lessons: number } | null>(null);
  const [prospect, setProspect] = useState("");
  const [notes, setNotes] = useState("");
  const [kind, setKind] = useState("cold_email");
  const [result, setResult] = useState<Pitch | null>(null);
  const [fix, setFix] = useState("");
  const started = useRef(false);

  const run = async <T,>(label: string, init: RequestInit): Promise<T | null> => {
    setBusy(label);
    setError(null);
    try {
      const r = await fetch(api, init);
      const data = await r.json().catch(() => ({ error: r.status === 413 ? "The upload is too big. Send fewer files at a time (4.5 MB max)." : `The server answered ${r.status}.` }));
      if (!r.ok) throw new Error(data.error ?? "Something went wrong.");
      return data as T;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(null);
    }
  };
  const json = (body: object): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user, ...body }) });

  // Coming back from Google: learn from the imported files right away.
  useEffect(() => {
    if (!p.importId || started.current) return;
    started.current = true;
    run<LearnResult>("Reading your Gmail and Drive…", json({ action: "learnImport", importId: p.importId })).then((r) => r && setLearned(r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.importId]);

  const size = files.reduce((n, f) => n + f.size, 0) + text.length;
  const learn = async () => {
    if (size > MAX_UPLOAD) return setError(`That's ${(size / 1048576).toFixed(1)} MB. Uploads are limited to 4.5 MB at a time, so pick fewer or smaller files.`);
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    form.append("text", text);
    form.append("user", user);
    const r = await run<LearnResult>(`Reading ${files.length + (text.trim() ? 1 : 0)} source${files.length + (text.trim() ? 1 : 0) === 1 ? "" : "s"}… this usually takes about a minute.`, { method: "POST", body: form });
    if (r) { setLearned(r); setSaved(null); setFixes([]); }
  };
  const save = async () => {
    const r = await run<{ items: number; accounts: number; lessons: number }>("Saving…", json({ action: "save", learned: learned!.learned, corrections: fixes }));
    if (r) setSaved(r);
  };
  const draft = async () => {
    const r = await run<Pitch>(`Diagnosing ${prospect} and drafting…`, json({ action: "pitch", prospect, notes, kind }));
    if (r) setResult(r);
  };
  const correct = async (scope: "me" | "team") => {
    const r = await run<Pitch>("Saving the lesson and redrafting…", json({ action: "correct", prospect, notes, kind, text: fix, scope }));
    if (r) { setResult(r); setFix(""); }
  };

  return (
      <div className="paid-flow">
        {error && <div className="notice err" role="alert">{error}</div>}
        {busy && <div className="notice busy" aria-live="polite">{busy}</div>}

        <section className="panel">
          <h2><span className="step">1</span> Your work</h2>
          <label className="drop">
            <input type="file" multiple accept={ACCEPT} onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
            <b>Choose files</b>
            <span>PDF, DOCX, TXT, MD, .eml emails or an .mbox export · up to 4.5 MB per batch</span>
          </label>
          {files.length > 0 && (
            <ul className="files">
              {files.map((f, i) => (
                <li key={i}>{f.name} <span className="muted">{Math.max(1, Math.round(f.size / 1024))} KB</span>
                  <button className="x" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button></li>
              ))}
            </ul>
          )}
          <textarea rows={5} placeholder="…or paste text here (an email thread, a proposal, notes)" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <button className="pill dark" disabled={!!busy || (!files.length && !text.trim())} onClick={learn}>Learn from these</button>
            {p.google && <a className="pill ring" href={`/api/${encodeURIComponent(p.secret)}/google/start?user=${encodeURIComponent(user)}`}>Import from Gmail and Drive (read-only)</a>}
          </div>
          <p className="fine">Never collected: personal accounts and private chats. Files are read once to learn from; only what you save below is kept.</p>
        </section>

        {learned && (
          <section className="band learned">
            <div className="inner">
              <h2>Here&apos;s what I learned about you</h2>
              <p className="sub">From {learned.files.length} source{learned.files.length === 1 ? "" : "s"}{learned.skipped.length ? `. Skipped (empty or over the size limit): ${learned.skipped.join(", ")}` : ""}.</p>
              <div className="parts">
                {cardParts(learned.learned).map((part) => (
                  <div key={part.id} className="part">
                    <h3>{part.label}</h3>
                    {part.lines.length ? <ul>{part.lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="muted">Nothing clear in these files yet.</p>}
                  </div>
                ))}
              </div>
              <div className="fixes">
                <h3>Anything wrong? Correct up to {MAX_CORRECTIONS} things. Each becomes a lesson.</h3>
                {fixes.map((f, i) => (
                  <div key={i} className="fix">
                    <select value={f.part} onChange={(e) => setFixes(fixes.map((x, j) => (j === i ? { ...x, part: e.target.value as Part } : x)))}>
                      {PARTS.map((pt) => <option key={pt.id} value={pt.id}>{pt.label}</option>)}
                    </select>
                    <input placeholder="e.g. I never use bullet points in emails" value={f.text} onChange={(e) => setFixes(fixes.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                    <button className="x" aria-label="Remove correction" onClick={() => setFixes(fixes.filter((_, j) => j !== i))}>✕</button>
                  </div>
                ))}
                {fixes.length < MAX_CORRECTIONS && <button className="pill ring light-ring" onClick={() => setFixes([...fixes, { part: "voice", text: "" }])}>Add a correction</button>}
              </div>
              <div className="row">
                <button className="pill white" disabled={!!busy || !!saved} onClick={save}>{saved ? "Saved" : "Looks right, save it"}</button>
                {saved && <span>Saved {saved.items} items and {saved.accounts} accounts{saved.lessons ? `, including ${saved.lessons} lesson${saved.lessons > 1 ? "s" : ""}` : ""}.</span>}
              </div>
            </div>
          </section>
        )}

        {(
          <section className="panel">
            <h2><span className="step">{learned ? 3 : 2}</span> Who are you pitching this week?</h2>
            <input className="big" placeholder="Company name" value={prospect} onChange={(e) => setProspect(e.target.value)} />
            <textarea rows={3} placeholder="Anything you know: website, who you'd talk to, why now (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <div className="row">
              <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What to write">
                <option value="cold_email">Cold email</option>
                <option value="proposal">Proposal</option>
                <option value="call_script">Call script</option>
              </select>
              <button className="pill dark" disabled={!!busy || !prospect.trim()} onClick={draft}>Draft it</button>
            </div>

            {result && (
              <div className="result">
                <p className="diag"><b>{result.account}</b> · {result.diagnosis}</p>
                <article className="draft"><Highlighted text={result.draft} /></article>
                <details className="rationale-panel" open>
                  <summary>Persona rationale</summary>
                  <dl>
                    <dt>Account type</dt><dd>{result.rationale.account_type}</dd>
                    <dt>Matched past work</dt><dd>{result.rationale.matched_past_work}{result.matched ? ` (closest: ${result.matched.name}, ${Math.round(result.matched.score * 100)}% alike)` : ""}</dd>
                    <dt>Rules applied</dt><dd><ul>{result.rationale.rules_applied.map((r, i) => <li key={i}>{r}</li>)}</ul></dd>
                    <dt>Loaded</dt><dd><ul>{result.used.map((u) => <li key={u.id}>{u.title} <span className="muted">({u.why})</span></li>)}</ul></dd>
                  </dl>
                </details>
                <div className="correct-box">
                  <h3>One thing to change?</h3>
                  <textarea rows={2} placeholder="e.g. Lead with the pilot price, not the case study" value={fix} onChange={(e) => setFix(e.target.value)} />
                  <div className="row">
                    <button className="pill dark" disabled={!!busy || !fix.trim()} onClick={() => correct("me")}>Save for me</button>
                    <button className="pill ring" disabled={!!busy || !fix.trim()} onClick={() => correct("team")}>Save for the team</button>
                  </div>
                  <p className="fine">Saved as a lesson, then the draft is rewritten with it.</p>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
  );
}
