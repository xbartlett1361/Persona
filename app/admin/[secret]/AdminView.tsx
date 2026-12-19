"use client";
// Workspaces: create (from a starter kit or your own playbook), switch the active
// one, reset to demo start, and delete permanently.
import { useCallback, useEffect, useState } from "react";
import { Brand } from "@/components/Brand";

type W = {
  id: string; name: string; kind: "mine" | "prospect" | "demo"; kit?: string; owner: string; createdAt: string; deleteAt?: string; guest?: string;
  active: boolean; stats: { accounts: number; lessons: number; runs: number };
};
type Health = { connected: boolean; mode: string; via?: string; found: string[]; missing: string[]; problem?: string; lastWrite?: string; workspaces: { id: string; name: string; keys: number }[] };
type Log = { at: string; kind: "skip" | "coerced" | "rejected" | "migrated"; run?: string; tool?: string; detail: string };
type DemoMove = { moved: { items: string[]; accounts: string[]; runs: string[] }; kept: string[]; before: { items: number }; after: { items: number } };
type Invite = { id: string; name: string; link: string };
type WeekRow = { week: string; runs: number; drafts: number; corrections: number; perDraft?: number; reused: number };
type Split = { with?: number; without?: number };
type V9 = { handoffs: number; precedents: number; asked: number; drafts: number; flagged: number; byPrecedent: Split; byAsk: Split };
type V10 = { systems: number; runs: number; quiet: number; auto: number; undone: number; unchecked: number; missed: number };
type Metrics = { id: string; name: string; activeWeeks: number; weeks: WeekRow[]; firstCardMinutes?: number; v9?: V9; v10?: V10 };
const sp = (x: Split) => `${x.with ?? "–"} with · ${x.without ?? "–"} without`;
const wk = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });

function MetricsTable({ m }: { m: Metrics }) {
  return (
    <article className="metrics" data-metrics={m.id}>
      <h3>{m.name}</h3>
      <p className="metrics-sum">
        <span><b>{m.activeWeeks}</b> active week{m.activeWeeks === 1 ? "" : "s"}</span>
        <span>First card: <b>{m.firstCardMinutes === undefined ? "–" : `${m.firstCardMinutes} min`}</b></span>
      </p>
      {m.weeks.length ? (
        <table>
          <thead><tr><th>Week of</th><th>Runs</th><th>Fixes / draft</th><th>Reused</th></tr></thead>
          <tbody>
            {m.weeks.map((w) => (
              <tr key={w.week}>
                <td>{wk(w.week)}</td>
                <td>{w.runs}</td>
                <td>{w.drafts ? `${w.perDraft} (${w.corrections}/${w.drafts})` : "–"}</td>
                <td>{w.reused}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No runs yet.</p>}
      {m.v9 && m.v9.drafts > 0 && (
        <p className="metrics-sum metrics-v9" data-v9>
          <span>Handoffs reused: <b>{m.v9.handoffs}</b></span>
          <span>Precedents: <b>{m.v9.precedents}</b> runs · fixes/draft {sp(m.v9.byPrecedent)}</span>
          <span>Asked first: <b>{m.v9.asked}</b> runs · fixes/draft {sp(m.v9.byAsk)}</span>
          <span>Reused lines: <b>{m.v9.flagged}</b> of {m.v9.drafts} drafts</span>
        </p>
      )}
      {m.v10 && m.v10.systems > 0 && (
        <p className="metrics-sum metrics-v10" data-v10>
          <span>Running Systems: <b>{m.v10.systems}</b> · runs {m.v10.runs} ({m.v10.quiet} quiet)</span>
          <span>Decided alone: <b>{m.v10.auto}</b> · undone {m.v10.undone}</span>
          <span className={m.v10.unchecked ? "err" : undefined} data-unchecked>Sent unchecked: <b>{m.v10.unchecked}</b></span>
          <span className={m.v10.missed ? "err" : undefined} data-missed>Missed: <b>{m.v10.missed}</b></span>
        </p>
      )}
    </article>
  );
}

type State = { metrics?: Metrics[]; workspaces: W[]; kits: { id: string; name: string }[]; purged: string[]; storage?: string; health?: Health; log?: Log[]; demo?: DemoMove };
const LOG_WORD = { skip: "Skipped", coerced: "Fixed input", rejected: "Turned down", migrated: "Moved" } as const;

function CopyLink({ link }: { link: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="invite-link" data-testid="invite-link">
      <code>{link}</code>
      <button className="btn primary" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setDone(true); setTimeout(() => setDone(false), 2000); } catch { prompt("Copy this link:", link); }
      }}>{done ? "Copied ✓" : "Copy link"}</button>
      <p className="muted">Works once, for 7 days. They press a button, then see their connector link and capture key. They never see your data.</p>
    </div>
  );
}
const ago = (iso?: string) => {
  if (!iso) return "none yet";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString();
};

const date = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

export default function AdminView({ secret }: { secret: string }) {
  const s = encodeURIComponent(secret);
  const api = `/api/${s}/admin`;
  const [st, setSt] = useState<State | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", kind: "prospect" as "prospect" | "mine", from: "", days: "14" });
  const [person, setPerson] = useState({ name: "", from: "empty" });
  const [invite, setInvite] = useState<Invite | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(api, { cache: "no-store" });
    const d = await r.json();
    setSt(d);
    if (d.purged?.length) setMsg(`Auto-deleted: ${d.purged.join(", ")}. Nothing kept.`);
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const act = async (body: object, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return null;
    setBusy(true);
    try {
      const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) { alert(d.error ?? "Something went wrong."); return null; }
      setSt(d);
      setMsg(d.message ?? null);
      setInvite(d.invite ?? null);
      return d;
    } finally { setBusy(false); }
  };

  if (!st) return <main className="admin"><p className="muted">…</p></main>;
  const from = form.from || (st.kits[0] ? `kit:${st.kits[0].id}` : "empty");

  return (
    <main className="admin">
      <header className="top">
        <Brand><span className="ws-name">Workspaces</span></Brand>
        <a className="btn" href={`/vault/${s}`}>Vault</a>
      </header>
      {st.health && (
        <section className={`health-row ${st.health.connected && st.health.mode === "redis" ? "ok" : "bad"}`} data-testid="db-health">
          <div className="hr-line"><b>Database</b><span>{st.health.connected ? (st.health.mode === "memory" ? "Memory only" : "Connected") : "Not connected"}</span></div>
          {st.health.connected && <div className="hr-line"><b>Last write</b><span>{ago(st.health.lastWrite)}</span></div>}
          {st.health.workspaces.map((w) => <div className="hr-line" key={w.id}><b>{w.name}</b><span>{w.keys} keys</span></div>)}
          {st.health.via && <p className="hr-note">Using {st.health.via}</p>}
          {st.health.problem && <p className="hr-problem" data-testid="db-problem">{st.health.problem}</p>}
        </section>
      )}
      {msg && <div className="notice-ok" role="status">{msg}</div>}
      {invite && <section className="ws invite-box"><h2>Link for {invite.name}</h2><CopyLink link={invite.link} /></section>}
      {st.demo && (
        <section className="ws demo-move" data-testid="demo-move">
          <h2>Demo data is still in My workspace</h2>
          <p>{st.demo.moved.items.length} items, {st.demo.moved.accounts.length} accounts and {st.demo.moved.runs.length} runs are sample data. Move them to the Demo workspace. Nothing you made moves.</p>
          <details className="fold">
            <summary>What moves</summary>
            <ul>
              {[...st.demo.moved.accounts.map((a) => `Account: ${a}`), ...st.demo.moved.items.map((t) => `Item: ${t}`), ...st.demo.moved.runs.map((r) => `Run: ${r}`)].map((t, i) => <li key={i}>{t}</li>)}
            </ul>
            {!!st.demo.kept.length && <p className="muted">Stays: {st.demo.kept.join(" · ")}</p>}
          </details>
          <button className="btn primary" disabled={busy} onClick={() => act({ action: "demoMove" }, "Move the sample data out of My workspace into Demo?")}>Move to Demo</button>
        </section>
      )}
      {st.storage && <div className="warn" data-testid="owner-storage">{st.storage}</div>}

      <div className="ws-list">
        {st.workspaces.map((w) => (
          <article key={w.id} className={`ws ${w.active ? "is-active" : ""}`} data-ws={w.id}>
            <div className="ws-head">
              <h2>{w.name}</h2>
              {w.guest ? <span className="badge" data-guest={w.guest}>For {w.guest}</span>
                : w.active ? <span className="badge team" aria-label="Active">● Active</span>
                : <button className="btn primary" disabled={busy} onClick={() => act({ action: "activate", id: w.id })}>Activate</button>}
            </div>
            <details className="fold ws-more">
              <summary>More</summary>
              <p className="muted">
                {w.guest ? `${w.guest}'s own` : w.kind === "mine" ? "Mine" : w.kind === "demo" ? "Demo" : "Prospect"} · {date(w.createdAt)}
                {w.kit ? ` · ${st.kits.find((k) => k.id === w.kit)?.name ?? w.kit}` : ""}
                {" · "}{w.deleteAt ? <b>deletes {date(w.deleteAt)}</b> : "kept"}
                {" · "}{w.stats.accounts} accounts · {w.stats.lessons} lessons · {w.stats.runs} runs
              </p>
              <div className="row">
                <button className="btn" disabled={busy} onClick={() => { const n = prompt("Name:", w.name); if (n?.trim()) act({ action: "rename", id: w.id, name: n }); }}>Rename</button>
                {w.guest && <button className="btn" disabled={busy} onClick={() => act({ action: "newInvite", id: w.id })}>New invite link</button>}
                {w.id !== "main" && !w.guest && <>
                  <button className="btn" disabled={busy} onClick={() => act({ action: "saveStart", id: w.id }, `Save "${w.name}" as it is now as its demo start?`)}>Save start</button>
                  <button className="btn" disabled={busy} onClick={() => act({ action: "reset", id: w.id }, `Reset "${w.name}" to its demo start? Anything saved since is erased.`)}>Reset</button>
                </>}
                {w.kind === "prospect" && !w.guest && (
                  <button className="btn" disabled={busy} onClick={() => {
                    const d = prompt("Auto-delete in how many days? (0 = never)", "14");
                    if (d !== null && /^\d+$/.test(d.trim())) act({ action: "expiry", id: w.id, days: Number(d) || null });
                  }}>Auto-delete</button>
                )}
                {w.id !== "main" && (
                  <button className="btn danger" disabled={busy} onClick={() => act({ action: "delete", id: w.id }, `Delete "${w.name}" permanently? Every item, account, run, note, file, link and key in it is removed. This can't be undone.`)}>Delete</button>
                )}
              </div>
            </details>
          </article>
        ))}
      </div>

      <details className="ws new fold" data-testid="create-for">
        <summary>Create workspace for…</summary>
        <label><span>Their name</span><input value={person.name} placeholder="e.g. Dana" onChange={(e) => setPerson({ ...person, name: e.target.value })} /></label>
        <label><span>Start</span>
          <select value={person.from} onChange={(e) => setPerson({ ...person, from: e.target.value })}>
            <option value="empty">Empty</option>
            {st.kits.map((k) => <option key={k.id} value={`kit:${k.id}`}>Kit: {k.name}</option>)}
          </select>
        </label>
        <p className="muted">Their own workspace: only them in it, none of your accounts, lessons or teammates.</p>
        <button className="btn primary wide" disabled={busy || !person.name.trim()} onClick={async () => {
          if (await act({ action: "invite", name: person.name, from: person.from })) setPerson({ ...person, name: "" });
        }}>Create and get link</button>
      </details>

      <details className="ws new fold">
        <summary>+ New demo or prospect</summary>
        <label><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label><span>For</span>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as "prospect" | "mine", days: e.target.value === "mine" ? "0" : "14" })}>
            <option value="prospect">Prospect</option>
            <option value="mine">Me</option>
          </select>
        </label>
        <label><span>Start</span>
          <select value={from} onChange={(e) => setForm({ ...form, from: e.target.value })}>
            {st.kits.map((k) => <option key={k.id} value={`kit:${k.id}`}>Kit: {k.name}</option>)}
            <option value="mine">My playbook</option>
            <option value="empty">Empty</option>
          </select>
        </label>
        <label><span>Delete after (days)</span><input inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value.replace(/\D/g, "") })} /></label>
        <button className="btn primary wide" disabled={busy || !form.name.trim()} onClick={async () => {
          if (await act({ action: "create", name: form.name, kind: form.kind, from, days: Number(form.days) || null })) setForm({ ...form, name: "" });
        }}>Create</button>
      </details>
      {!!st.metrics?.length && (
        <section className="metrics-list" data-testid="metrics">
          <h2>First-stage numbers</h2>
          <p className="muted">Runs = get_context calls. Fixes / draft = lessons from its cards + edits before sending + redrafts. Reused = team lessons used by someone other than their author.</p>
          {st.metrics.map((m) => <MetricsTable key={m.id} m={m} />)}
        </section>
      )}
      {!!st.log?.length && (
        <details className="owner-log" data-testid="owner-log">
          <summary>Owner log · {st.log.length} recent (skipped decisions, fixed and turned-down inputs)</summary>
          <ul>
            {st.log.map((e, i) => (
              <li key={i} data-kind={e.kind}>
                <b>{LOG_WORD[e.kind]}</b> {e.detail}
                <small>{[e.tool, e.run, ago(e.at)].filter(Boolean).join(" · ")}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}
