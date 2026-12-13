"use client";
// Workspaces: create (from a starter kit or your own playbook), switch the active
// one, reset to demo start, and delete permanently.
import { useCallback, useEffect, useState } from "react";

type W = {
  id: string; name: string; kind: "mine" | "prospect"; kit?: string; owner: string; createdAt: string; deleteAt?: string;
  active: boolean; stats: { accounts: number; lessons: number; runs: number };
};
type State = { workspaces: W[]; kits: { id: string; name: string }[]; purged: string[] };

const date = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

export default function AdminView({ secret }: { secret: string }) {
  const s = encodeURIComponent(secret);
  const api = `/api/${s}/admin`;
  const [st, setSt] = useState<State | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", kind: "prospect" as "prospect" | "mine", from: "", days: "14" });

  const load = useCallback(async () => {
    const r = await fetch(api, { cache: "no-store" });
    const d = await r.json();
    setSt(d);
    if (d.purged?.length) setMsg(`Auto-deleted (past their date): ${d.purged.join(", ")}. Nothing kept.`);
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
      return d;
    } finally { setBusy(false); }
  };

  if (!st) return <main className="admin"><p className="muted">Loading…</p></main>;
  const from = form.from || (st.kits[0] ? `kit:${st.kits[0].id}` : "empty");

  return (
    <main className="admin">
      <header className="top">
        <div className="brand">Persona <span className="muted">admin</span></div>
        <a className="btn" href={`/vault/${s}`}>Open the vault</a>
      </header>
      <p className="lead">The <b>active</b> workspace is what every connector link (xander, teammate, everyone) and the vault use right now. Switch before a call; nobody has to re-add a connector.</p>
      {msg && <div className="notice-ok" role="status">{msg}</div>}

      <div className="ws-list">
        {st.workspaces.map((w) => (
          <article key={w.id} className={`ws ${w.active ? "is-active" : ""}`}>
            <div className="ws-head">
              <h2>{w.name}</h2>
              {w.active ? <span className="badge team">Active</span> : <button className="btn primary" disabled={busy} onClick={() => act({ action: "activate", id: w.id })}>Make active</button>}
            </div>
            <p className="hint">
              {w.kind === "mine" ? "Your workspace" : "Prospect"} · created {date(w.createdAt)}
              {w.kit ? ` · kit: ${st.kits.find((k) => k.id === w.kit)?.name ?? w.kit}` : ""}
              {" · "}{w.deleteAt ? <b>auto-deletes {date(w.deleteAt)}</b> : "never auto-deletes"}
            </p>
            <p className="hint">{w.stats.accounts} accounts · {w.stats.lessons} lessons · {w.stats.runs} runs</p>
            <div className="row">
              <button className="btn" disabled={busy} onClick={() => { const n = prompt("New name:", w.name); if (n?.trim()) act({ action: "rename", id: w.id, name: n }); }}>Rename</button>
              <button className="btn" disabled={busy} onClick={() => act({ action: "saveStart", id: w.id }, `Save "${w.name}" as it is now as its demo start?`)}>Save as demo start</button>
              <button className="btn" disabled={busy} onClick={() => act({ action: "reset", id: w.id }, `Reset "${w.name}" to its demo start? Anything saved since is erased.`)}>Reset to demo start</button>
              {w.kind === "prospect" && (
                <button className="btn" disabled={busy} onClick={() => {
                  const d = prompt("Auto-delete in how many days from now? (0 = never)", "14");
                  if (d !== null && /^\d+$/.test(d.trim())) act({ action: "expiry", id: w.id, days: Number(d) || null });
                }}>Change auto-delete</button>
              )}
              {w.id !== "main" && (
                <button className="btn danger" disabled={busy} onClick={() => act({ action: "delete", id: w.id }, `Delete "${w.name}" permanently? Every item, account, run, note and uploaded file text in it is removed. This can't be undone.`)}>Delete permanently</button>
              )}
            </div>
          </article>
        ))}
      </div>

      <section className="ws new">
        <h2>New workspace</h2>
        <label><span>Name</span><input value={form.name} placeholder="e.g. Northwind Agency" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label><span>For</span>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as "prospect" | "mine", days: e.target.value === "mine" ? "0" : "14" })}>
            <option value="prospect">A prospect (demo)</option>
            <option value="mine">Me</option>
          </select>
        </label>
        <label><span>Start from</span>
          <select value={from} onChange={(e) => setForm({ ...form, from: e.target.value })}>
            {st.kits.map((k) => <option key={k.id} value={`kit:${k.id}`}>Starter kit: {k.name}</option>)}
            <option value="mine">My playbook (voice, skills, systems, prompts; never my clients)</option>
            <option value="empty">Empty</option>
          </select>
        </label>
        <label><span>Auto-delete after (days, 0 = never)</span><input inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value.replace(/\D/g, "") })} /></label>
        <div className="row">
          <button className="btn primary" disabled={busy || !form.name.trim()} onClick={async () => {
            if (await act({ action: "create", name: form.name, kind: form.kind, from, days: Number(form.days) || null })) setForm({ ...form, name: "" });
          }}>Create</button>
        </div>
        <p className="hint">New workspaces have the same people (so the same connector links work) but none of your accounts, examples, lessons or runs.</p>
      </section>
    </main>
  );
}
