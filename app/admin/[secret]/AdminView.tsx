"use client";
// Workspaces: create (from a starter kit or your own playbook), switch the active
// one, reset to demo start, and delete permanently.
import { useCallback, useEffect, useState } from "react";
import { Brand } from "@/components/Brand";

type W = {
  id: string; name: string; kind: "mine" | "prospect"; kit?: string; owner: string; createdAt: string; deleteAt?: string;
  active: boolean; stats: { accounts: number; lessons: number; runs: number };
};
type State = { workspaces: W[]; kits: { id: string; name: string }[]; purged: string[]; storage?: string };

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
      {msg && <div className="notice-ok" role="status">{msg}</div>}
      {st.storage && <div className="warn" data-testid="owner-storage">{st.storage}</div>}

      <div className="ws-list">
        {st.workspaces.map((w) => (
          <article key={w.id} className={`ws ${w.active ? "is-active" : ""}`} data-ws={w.id}>
            <div className="ws-head">
              <h2>{w.name}</h2>
              {w.active ? <span className="badge team" aria-label="Active">● Active</span> : <button className="btn primary" disabled={busy} onClick={() => act({ action: "activate", id: w.id })}>Activate</button>}
            </div>
            <details className="fold ws-more">
              <summary>More</summary>
              <p className="muted">
                {w.kind === "mine" ? "Mine" : "Prospect"} · {date(w.createdAt)}
                {w.kit ? ` · ${st.kits.find((k) => k.id === w.kit)?.name ?? w.kit}` : ""}
                {" · "}{w.deleteAt ? <b>deletes {date(w.deleteAt)}</b> : "kept"}
                {" · "}{w.stats.accounts} accounts · {w.stats.lessons} lessons · {w.stats.runs} runs
              </p>
              <div className="row">
                <button className="btn" disabled={busy} onClick={() => { const n = prompt("Name:", w.name); if (n?.trim()) act({ action: "rename", id: w.id, name: n }); }}>Rename</button>
                <button className="btn" disabled={busy} onClick={() => act({ action: "saveStart", id: w.id }, `Save "${w.name}" as it is now as its demo start?`)}>Save start</button>
                <button className="btn" disabled={busy} onClick={() => act({ action: "reset", id: w.id }, `Reset "${w.name}" to its demo start? Anything saved since is erased.`)}>Reset</button>
                {w.kind === "prospect" && (
                  <button className="btn" disabled={busy} onClick={() => {
                    const d = prompt("Auto-delete in how many days? (0 = never)", "14");
                    if (d !== null && /^\d+$/.test(d.trim())) act({ action: "expiry", id: w.id, days: Number(d) || null });
                  }}>Auto-delete</button>
                )}
                {w.id !== "main" && (
                  <button className="btn danger" disabled={busy} onClick={() => act({ action: "delete", id: w.id }, `Delete "${w.name}" permanently? Every item, account, run, note and uploaded file text in it is removed. This can't be undone.`)}>Delete</button>
                )}
              </div>
            </details>
          </article>
        ))}
      </div>

      <details className="ws new fold">
        <summary>+ New</summary>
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
    </main>
  );
}
