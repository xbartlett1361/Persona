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
import { findPrompt } from "@/lib/prompt-library";
import { Brand } from "@/components/Brand";
import { PackPicker } from "./PackPicker";

const MAX_UPLOAD = 4.4 * 1024 * 1024; // Vercel's request limit is 4.5 MB

type LearnResult = { learned: Learned; files: { name: string; kind: string; chars: number }[]; skipped: string[] };
type Pitch = {
  runId: string; account: string; task: string; diagnosis: string; draft: string;
  matched?: { group?: string; score: number; name: string };
  used: { id: string; type: string; title: string; why: string }[];
  rationale: { account_type: string; matched_past_work: string; rules_applied: string[] };
};

type Props = { secret: string; initialUser: string; importId?: string; google: boolean; keyMissing?: string };

// How to add the connector in each assistant (folded behind "?").
const TOOLS = {
  claude: { name: "Claude", steps: <>Settings → Connectors → <b>Add custom connector</b>. Name: Persona. Paste the link. Turn Persona on in the chat&apos;s tools menu.</> },
  chatgpt: { name: "ChatGPT", steps: <>Settings → Apps → Advanced → <b>Developer mode</b> on → Create. Name: Persona. Paste the link. No authentication. In a chat: + → More → Developer mode → Persona.</> },
  other: { name: "Other", steps: <>Any assistant with <b>MCP connectors</b>: add a remote MCP server named Persona, paste the link, no authentication.</> },
} as const;
type Tool = keyof typeof TOOLS;

// The prompt the user pastes into their AI chat for the free path: the one setup prompt.
const chatPrompt = (name: string) => `${findPrompt("persona-setup")!.text({})}

(I'm ${name} in Persona.)`;

// v8: Systems comes before Teach: install a role's System pack, then the setup prompt tunes it from your work.
const STEPS = ["Connect", "Systems", "Teach", "Done"] as const;

export default function StartView(p: Props) {
  const [name, setName] = useState(p.initialUser); // as they typed it, capitals and all
  const user = userId(name) || "xander"; // the lowercase id in their link
  const [copied, setCopied] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("claude");
  const [step, setStep] = useState(p.importId ? 4 : 0); // 4: the Google import came back, so only Advanced shows
  const [installed, setInstalled] = useState(0);
  const [origin, setOrigin] = useState(""); // set after load, so server and browser render the same first
  useEffect(() => setOrigin(window.location.origin), []);
  const connector = `${origin}/api/${encodeURIComponent(p.secret)}/${user}/mcp`;
  const vault = `/vault/${encodeURIComponent(p.secret)}`;
  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 2500); }
    catch { prompt("Copy:", text); }
  };
  const saveName = () => name.trim() && fetch(`/api/${encodeURIComponent(p.secret)}/onboard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "name", user, name: name.trim() }) }).catch(() => {});
  return (
    <main className="start">
      <header className="bar">
        <Brand />
      </header>

      <div className="wrap">
        {step < 4 && (
          <ol className="steps" aria-label="Steps">
            {STEPS.map((t, i) => <li key={t} className={i === step ? "on" : i < step ? "done" : ""} aria-current={i === step ? "step" : undefined}>{i < step ? "✓" : i + 1}</li>)}
          </ol>
        )}

        {step === 0 && (
          <section className="panel step-panel" data-step="connect">
            <h1>Connect</h1>
            <label className="who"><span>Name</span><input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveName} /></label>
            <button className="pill dark wide" onClick={() => copy("link", connector)}>{copied === "link" ? "Copied ✓" : "Copy link"}</button>
            <details className="fold help"><summary aria-label="How">?</summary>
              <div className="seg" role="group" aria-label="Your AI">
                {(Object.keys(TOOLS) as Tool[]).map((t) => (
                  <button key={t} className={`pill ${t === tool ? "dark" : "ring"}`} aria-pressed={t === tool} onClick={() => setTool(t)}>{TOOLS[t].name}</button>
                ))}
              </div>
              <p>{TOOLS[tool].steps}</p><code className="link-code">{connector}</code>
            </details>
            <button className="pill ring wide" onClick={() => { saveName(); setStep(1); }}>Next</button>
          </section>
        )}

        {step === 1 && (
          <section className="panel step-panel" data-step="systems">
            <h1>Your Systems</h1>
            <p className="one">The work you repeat most, set up as Systems on day one.</p>
            <PackPicker api={`/api/${encodeURIComponent(p.secret)}/vault`} by={user} onInstalled={setInstalled} />
            <div className="row2">
              <button className="pill ring" onClick={() => setStep(0)}>Back</button>
              <button className="pill ring" data-testid="systems-next" onClick={() => setStep(2)}>{installed ? "Next" : "Skip"}</button>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="panel step-panel" data-step="teach">
            <h1>Teach</h1>
            <p className="one">{installed ? "Attach 3–10 things you wrote, then paste. Persona tunes your Systems to how you work." : "Attach 3–10 things you wrote, then paste."}</p>
            <button className="pill dark wide" onClick={() => copy("prompt", chatPrompt(name.trim() || user))}>{copied === "prompt" ? "Copied ✓" : "Copy prompt"}</button>
            <details className="fold"><summary>Prompt</summary>
              <textarea className="prompt" readOnly rows={18} value={chatPrompt(name.trim() || user)} onFocus={(e) => e.target.select()} />
            </details>
            <p className="never">Never collected: personal accounts and private chats.</p>
            <div className="row2">
              <button className="pill ring" onClick={() => setStep(1)}>Back</button>
              <button className="pill ring" onClick={() => setStep(3)}>Next</button>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="panel step-panel" data-step="done">
            <h1>Done</h1>
            <p className="one">From here: a new lesson most days, a new System only when a job keeps coming back.</p>
            <a className="pill dark wide" href={vault}>Open vault</a>
            <button className="pill ring wide" onClick={() => setStep(2)}>Back</button>
          </section>
        )}

        <details className="advanced" open={!!p.importId}>
          <summary>Advanced</summary>
          <div className="panel paid">
          <h2>Upload here (API)</h2>
          {p.keyMissing ? (
            <p className="fine">Needs ANTHROPIC_API_KEY.</p>
          ) : (
            <PaidFlow {...p} user={user} />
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
          <h2><span className="step">1</span> Files</h2>
          <label className="drop">
            <input type="file" multiple accept={ACCEPT} onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
            <b>Choose files</b>
            <span>PDF, DOCX, TXT, MD, EML, MBOX · 4.5 MB</span>
          </label>
          {files.length > 0 && (
            <ul className="files">
              {files.map((f, i) => (
                <li key={i}>{f.name} <span className="muted">{Math.max(1, Math.round(f.size / 1024))} KB</span>
                  <button className="x" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button></li>
              ))}
            </ul>
          )}
          <textarea rows={5} placeholder="Or paste text" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <button className="pill dark" disabled={!!busy || (!files.length && !text.trim())} onClick={learn}>Learn</button>
            {p.google && <a className="pill ring" href={`/api/${encodeURIComponent(p.secret)}/google/start?user=${encodeURIComponent(user)}`}>Gmail + Drive</a>}
          </div>
          <p className="never">Never collected: personal accounts and private chats.</p>
        </section>

        {learned && (
          <section className="band learned">
            <div className="inner">
              <h2>Here&apos;s what I learned about you</h2>
              <p className="sub">{learned.files.length} source{learned.files.length === 1 ? "" : "s"}{learned.skipped.length ? ` · skipped ${learned.skipped.join(", ")}` : ""}</p>
              <div className="parts">
                {cardParts(learned.learned).map((part) => (
                  <div key={part.id} className="part">
                    <h3>{part.label}</h3>
                    {part.lines.length ? <ul>{part.lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="muted">—</p>}
                  </div>
                ))}
              </div>
              <div className="fixes">
                <h3>Corrections · {fixes.length}/{MAX_CORRECTIONS}</h3>
                {fixes.map((f, i) => (
                  <div key={i} className="fix">
                    <select value={f.part} onChange={(e) => setFixes(fixes.map((x, j) => (j === i ? { ...x, part: e.target.value as Part } : x)))}>
                      {PARTS.map((pt) => <option key={pt.id} value={pt.id}>{pt.label}</option>)}
                    </select>
                    <input placeholder="Correction" value={f.text} onChange={(e) => setFixes(fixes.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                    <button className="x" aria-label="Remove correction" onClick={() => setFixes(fixes.filter((_, j) => j !== i))}>✕</button>
                  </div>
                ))}
                {fixes.length < MAX_CORRECTIONS && <button className="pill ring light-ring" onClick={() => setFixes([...fixes, { part: "voice", text: "" }])}>+ Correction</button>}
              </div>
              <div className="row">
                <button className="pill white" disabled={!!busy || !!saved} onClick={save}>{saved ? "Saved ✓" : "Save"}</button>
                {saved && <span>{saved.items} items · {saved.accounts} accounts{saved.lessons ? ` · ${saved.lessons} lesson${saved.lessons > 1 ? "s" : ""}` : ""}</span>}
              </div>
            </div>
          </section>
        )}

        {(
          <section className="panel">
            <h2><span className="step">{learned ? 3 : 2}</span> Pitch</h2>
            <input className="big" placeholder="Company" value={prospect} onChange={(e) => setProspect(e.target.value)} />
            <textarea rows={3} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <div className="row">
              <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What to write">
                <option value="cold_email">Cold email</option>
                <option value="proposal">Proposal</option>
                <option value="call_script">Call script</option>
              </select>
              <button className="pill dark" disabled={!!busy || !prospect.trim()} onClick={draft}>Draft</button>
            </div>

            {result && (
              <div className="result">
                <p className="diag"><b>{result.account}</b> · {result.diagnosis}</p>
                <article className="draft"><Highlighted text={result.draft} /></article>
                <details className="rationale-panel fold">
                  <summary>Why</summary>
                  <dl>
                    <dt>Account type</dt><dd>{result.rationale.account_type}</dd>
                    <dt>Matched past work</dt><dd>{result.rationale.matched_past_work}{result.matched ? ` (closest: ${result.matched.name}, ${Math.round(result.matched.score * 100)}% alike)` : ""}</dd>
                    <dt>Rules applied</dt><dd><ul>{result.rationale.rules_applied.map((r, i) => <li key={i}>{r}</li>)}</ul></dd>
                    <dt>Loaded</dt><dd><ul>{result.used.map((u) => <li key={u.id}>{u.title} <span className="muted">({u.why})</span></li>)}</ul></dd>
                  </dl>
                </details>
                <div className="correct-box">
                  <h3>Change</h3>
                  <textarea rows={2} placeholder="Lesson" value={fix} onChange={(e) => setFix(e.target.value)} />
                  <div className="row">
                    <button className="pill dark" disabled={!!busy || !fix.trim()} onClick={() => correct("me")}>Me</button>
                    <button className="pill ring" disabled={!!busy || !fix.trim()} onClick={() => correct("team")}>Team</button>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
  );
}
