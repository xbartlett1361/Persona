"use client";
// The live vault screen. Checks for changes every 2 seconds, and anything new or
// changed glows for a few seconds so the audience sees the AI's saves land.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Workspace, Item as WItem } from "@/lib/types";

type Kind = "item" | "account";
type Ref = { id?: string; slug?: string };
type Field = { name: string; label: string; value: string; multiline?: boolean; options?: string[] };
type Badge = { text: string; tone: "team" | "me" | "client" | "sample" };
type Item = { key: string; kind: Kind; ref: Ref; title: string; body: string; badges?: Badge[]; meta?: string; fields: Field[] };

const POLL_MS = 2000;
const FLASH_MS = 4000;

export default function VaultView({ secret, defaultUsers }: { secret: string; defaultUsers: string[] }) {
  const [vault, setVault] = useState<Workspace | null>(null);
  const [storage, setStorage] = useState<string>("redis");
  const [online, setOnline] = useState(true);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const seen = useRef<Map<string, string> | null>(null); // item key -> fingerprint, to spot changes
  const safe = encodeURIComponent(secret); // safe to put in a URL
  const api = `/api/${safe}/vault`;

  // Whenever new data arrives, find items that are new or changed and make them glow.
  const receive = useCallback((data: { ws: Workspace; storage: string }) => {
    const now = new Map(allItems(data.ws, defaultUsers).map((i) => [i.key, fingerprint(i)]));
    if (seen.current) {
      const changed = [...now].filter(([k, f]) => seen.current!.get(k) !== f).map(([k]) => k);
      if (changed.length) {
        setFlash((s) => new Set([...s, ...changed]));
        setTimeout(() => setFlash((s) => new Set([...s].filter((k) => !changed.includes(k)))), FLASH_MS);
      }
    }
    seen.current = now;
    setVault(data.ws);
    setStorage(data.storage);
  }, [defaultUsers]);

  // Poll every 2 seconds.
  useEffect(() => {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch(api, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        receive(await r.json());
        setOnline(true);
      } catch {
        setOnline(false);
      } finally {
        busy = false;
      }
    };
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => clearInterval(t);
  }, [api, receive]);

  const send = async (body: object) => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    if (r.ok) receive(data);
    else alert(data.error ?? "Something went wrong. Check the Persona home page for the error.");
  };

  if (!vault) return <main className="vault"><p className="muted">Loading vault…</p></main>;

  const cols = columns(vault, defaultUsers);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <main className="vault">
      <header className="top">
        <div className="brand">
          <span className="logo">◆</span> Persona <span className="muted">vault</span>
          <span className={`live ${online ? "" : "off"}`}>{online ? "Live" : "Reconnecting…"}</span>
        </div>
        <div className="actions">
          <label className="btn toggle" title="Sample data only reaches the AI in demo mode">
            <input type="checkbox" checked={vault.config.demoMode} onChange={(e) => send({ action: "demoMode", on: e.target.checked })} /> Demo mode
          </label>
          <a className="btn" href={`${api}?download=1`}>Export JSON</a>
          <button className="btn" onClick={() => confirm("Save everything on screen now as the demo start? \"Reset demo\" will restore exactly this.") && send({ action: "saveStart" })}>
            Save as demo start
          </button>
          <button className="btn danger" onClick={() => confirm("Reset the vault to the demo start? Anything saved since then is erased.") && send({ action: "reset" })}>
            Reset demo
          </button>
          <button className="btn danger" onClick={() => confirm("Clear ALL data? The vault will be completely empty. (Reset demo can still bring back the demo start.)") && send({ action: "clear" })}>
            Clear all
          </button>
        </div>
      </header>

      {storage !== "redis" && (
        <div className="warn">No database connected. Saves are only in memory and the page may not update. Add Upstash Redis in Vercel → Storage, then redeploy.</div>
      )}

      <details className="urls">
        <summary>Connector URLs</summary>
        {defaultUsers.map((u) => (
          <code key={u}>{origin}/api/{safe}/{u}/mcp</code>
        ))}
      </details>

      <div className="grid">
        <Column title="Me">
          {cols.me.map(({ user, items }) => (
            <div key={user} className="group">
              <div className="group-title">{user}</div>
              {items.length ? items.map((i) => <Card key={i.key} item={i} flash={flash.has(i.key)} send={send} />) : <Empty />}
            </div>
          ))}
        </Column>
        <Column title="Team">{list(cols.team, flash, send)}</Column>
        <Column title="Clients">{list(cols.clients, flash, send)}</Column>
        <Column title="Lessons" count={cols.lessons.length}>{list(cols.lessons, flash, send)}</Column>
        <Column title="Examples" count={cols.examples.length}>{list(cols.examples, flash, send)}</Column>
      </div>
    </main>
  );
}

// ---------- layout pieces ----------

function Column({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="col">
      <h2>{title}{count ? <span className="count">{count}</span> : null}</h2>
      {children}
    </section>
  );
}

const Empty = () => <p className="empty">Nothing saved yet</p>;

function list(items: Item[], flash: Set<string>, send: (b: object) => void) {
  return items.length ? items.map((i) => <Card key={i.key} item={i} flash={flash.has(i.key)} send={send} />) : <Empty />;
}

// One item, with inline edit and delete.
function Card({ item, flash, send }: { item: Item; flash: boolean; send: (b: object) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const startEdit = () => {
    setDraft(Object.fromEntries(item.fields.map((f) => [f.name, f.value])));
    setEditing(true);
  };
  const save = async () => {
    await send(item.kind === "item"
      ? { action: "item.update", id: item.ref.id, patch: draft }
      : { action: "account.update", slug: item.ref.slug, patch: draft });
    setEditing(false);
  };
  const del = () => confirm(`Delete "${item.title}"?`) && send(item.kind === "item" ? { action: "item.delete", id: item.ref.id } : { action: "account.delete", slug: item.ref.slug });

  return (
    <article className={`card ${flash ? "flash" : ""}`}>
      <div className="card-head">
        <span className="card-title">{item.title}</span>
        {!editing && (
          <span className="tools">
            <button onClick={startEdit} title="Edit">Edit</button>
            <button onClick={del} title="Delete">✕</button>
          </span>
        )}
      </div>
      {item.badges?.length ? (
        <div className="badges">{item.badges.map((b) => <span key={b.text} className={`badge ${b.tone}`}>{b.text}</span>)}</div>
      ) : null}

      {editing ? (
        <div className="edit">
          {item.fields.map((f) => (
            <label key={f.name}>
              <span>{f.label}</span>
              {f.options ? (
                <select value={draft[f.name]} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })}>
                  {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.multiline ? (
                <textarea rows={6} value={draft[f.name]} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })} />
              ) : (
                <input value={draft[f.name]} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })} />
              )}
            </label>
          ))}
          <div className="edit-actions">
            <button className="btn primary" onClick={save}>Save</button>
            <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <p className="body">{item.body}</p>
      )}
      {item.meta && <div className="meta">{item.meta}</div>}
    </article>
  );
}

// ---------- turning the vault into cards ----------

function columns(ws: Workspace, defaultUsers: string[]) {
  const acct = (slug?: string) => (slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? slug : undefined);
  const sample = (x: { sample?: boolean }): Badge[] => (x.sample ? [{ text: "SAMPLE", tone: "sample" }] : []);
  const users = [...new Set([...defaultUsers, ...ws.members.map((m) => m.id)])];
  const section = (i: WItem): Item => ({
    key: `item:${i.id}`, kind: "item", ref: { id: i.id }, title: i.title, body: i.body, badges: sample(i),
    fields: [{ name: "body", label: i.title, value: i.body, multiline: true }],
  });

  const me = users.map((user) => ({
    user,
    items: ws.items.filter((i) => i.scope === "me" && i.owner === user && i.type !== "lesson" && i.type !== "example").map(section),
  }));
  const team = ws.items.filter((i) => i.scope === "team" && i.type !== "lesson" && i.type !== "example").map(section);

  const clients = ws.accounts.map((a): Item => ({
    key: `account:${a.slug}`, kind: "account", ref: { slug: a.slug }, title: a.name, body: a.brief || "(no brief yet)", badges: sample(a),
    fields: [
      { name: "name", label: "Name", value: a.name },
      { name: "brief", label: "Brief", value: a.brief, multiline: true },
    ],
  }));

  const lessons = ws.items.filter((i) => i.type === "lesson").reverse().map((l): Item => {
    const forAccount = l.scope.startsWith("account:") ? l.scope.slice(8) : l.account;
    return {
      key: `item:${l.id}`, kind: "item", ref: { id: l.id }, title: l.title, body: "",
      badges: [
        l.scope === "me" ? { text: `Only ${l.owner}`, tone: "me" } : { text: "Team", tone: "team" },
        ...(forAccount ? [{ text: acct(forAccount)!, tone: "client" as const }] : []),
        ...(l.status !== "active" ? [{ text: l.status.toUpperCase(), tone: "sample" as const }] : []),
        ...sample(l),
      ],
      meta: `saved by ${l.owner} · ${ago(l.createdAt)}`,
      fields: [{ name: "title", label: "Rule", value: l.title, multiline: true }],
    };
  });

  const examples = ws.items.filter((i) => i.type === "example").reverse().map((e): Item => ({
    key: `item:${e.id}`, kind: "item", ref: { id: e.id }, title: e.title, body: e.body,
    badges: [...(e.account ? [{ text: acct(e.account)!, tone: "client" as const }] : []), ...sample(e)],
    meta: `saved by ${e.owner} · ${ago(e.createdAt)}`,
    fields: [
      { name: "title", label: "Title", value: e.title },
      { name: "body", label: "Content", value: e.body, multiline: true },
    ],
  }));

  return { me, team, clients, lessons, examples };
}

function allItems(ws: Workspace, defaultUsers: string[]): Item[] {
  const c = columns(ws, defaultUsers);
  return [...c.me.flatMap((g) => g.items), ...c.team, ...c.clients, ...c.lessons, ...c.examples];
}

// What counts as "changed": any field or badge differs.
const fingerprint = (i: Item) => JSON.stringify([i.fields.map((f) => f.value), i.badges]);

function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
