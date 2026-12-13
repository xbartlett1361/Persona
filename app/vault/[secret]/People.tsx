"use client";
// Members (invite, assign accounts, offboard) and the lesson inbox.
import { useState } from "react";
import type { Workspace, Member, Item } from "@/lib/types";
import type { Send } from "./VaultView";

export function MembersPanel({ ws, send, api, secretPath }: { ws: Workspace; send: Send; api: string; secretPath: string }) {
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<string | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="sub">
      <h3>Members<span className="count">{ws.members.filter((m) => m.status === "active").length}</span></h3>
      {ws.members.map((m) => <MemberRow key={m.id} ws={ws} m={m} send={send} api={api} />)}
      {invited && (
        <div className="invite-done">
          <p><b>Send {invited} these two links:</b></p>
          <p>Connector URL (Claude → Settings → Connectors → Add custom connector):<br /><code>{origin}/api/{secretPath}/{invited}/mcp</code></p>
          <p>Onboarding: <code>{origin}/start/{secretPath}?user={invited}</code></p>
          <p className="never">Never collected: personal accounts and private chats.</p>
          <button className="btn" onClick={() => setInvited(null)}>Done</button>
        </div>
      )}
      {inviting ? <InviteForm ws={ws} send={send} done={(id) => { setInviting(false); setInvited(id); }} cancel={() => setInviting(false)} />
        : <button className="btn" onClick={() => setInviting(true)}>Invite a member</button>}
    </div>
  );
}

function InviteForm({ ws, send, done, cancel }: { ws: Workspace; send: Send; done: (id: string) => void; cancel: () => void }) {
  const [m, setM] = useState({ name: "", role: "member", email: "", accounts: [] as string[], allAccounts: false });
  const id = m.name.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
  const submit = async () => {
    if (await send({ action: "member.add", member: { ...m, id } })) done(id);
  };
  return (
    <div className="invite edit">
      <p className="never">Persona gets the team playbook plus only the accounts you assign here. Never collected: personal accounts and private chats.</p>
      <label><span>Name (used in their connector link)</span><input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} placeholder="e.g. jordan" /></label>
      <label><span>Role</span><input value={m.role} onChange={(e) => setM({ ...m, role: e.target.value })} /></label>
      <label><span>Work email (optional: emailed lessons get credited to them)</span><input value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} /></label>
      <AccountPicker ws={ws} value={m.accounts} all={m.allAccounts} onChange={(accounts, allAccounts) => setM({ ...m, accounts, allAccounts })} />
      <div className="edit-actions">
        <button className="btn primary" disabled={!id} onClick={submit}>Invite {id || ""}</button>
        <button className="btn" onClick={cancel}>Cancel</button>
      </div>
    </div>
  );
}

function AccountPicker({ ws, value, all, onChange }: { ws: Workspace; value: string[]; all: boolean; onChange: (a: string[], all: boolean) => void }) {
  const accounts = ws.accounts.filter((a) => !a.sample || ws.config.demoMode);
  return (
    <fieldset className="picker">
      <legend>Accounts they can see</legend>
      <label className="check"><input type="checkbox" checked={all} onChange={(e) => onChange(value, e.target.checked)} /> All accounts</label>
      {!all && accounts.map((a) => (
        <label key={a.slug} className="check">
          <input type="checkbox" checked={value.includes(a.slug)} onChange={(e) => onChange(e.target.checked ? [...value, a.slug] : value.filter((s) => s !== a.slug), false)} /> {a.name}
        </label>
      ))}
      {!all && !accounts.length && <p className="empty">No accounts yet.</p>}
    </fieldset>
  );
}

function MemberRow({ ws, m, send, api }: { ws: Workspace; m: Member; send: Send; api: string }) {
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState(m);
  const names = m.allAccounts ? "all accounts" : m.accounts.map((s) => ws.accounts.find((a) => a.slug === s)?.name ?? s).join(", ") || "no accounts yet (only the ones they create)";
  const offboard = () => {
    if (!confirm(`Offboard ${m.name}? Their connector stops working and their export downloads now. Their team contributions stay.`)) return;
    window.location.href = `${api}?format=member&id=${encodeURIComponent(m.id)}`;
    send({ action: "member.offboard", id: m.id });
  };
  if (editing) {
    return (
      <div className="member edit">
        <label><span>Name</span><input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label><span>Role</span><input value={d.role} onChange={(e) => setD({ ...d, role: e.target.value })} /></label>
        <label><span>Work email</span><input value={d.email ?? ""} onChange={(e) => setD({ ...d, email: e.target.value })} /></label>
        <AccountPicker ws={ws} value={d.accounts} all={d.allAccounts} onChange={(accounts, allAccounts) => setD({ ...d, accounts, allAccounts })} />
        <div className="edit-actions">
          <button className="btn primary" onClick={async () => { if (await send({ action: "member.update", id: m.id, patch: { name: d.name, role: d.role, email: d.email ?? "", accounts: d.accounts, allAccounts: d.allAccounts } })) setEditing(false); }}>Save</button>
          <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <div className={`member ${m.status === "left" ? "left" : ""}`}>
      <div className="member-head">
        <b>{m.name}</b> <span className="muted">{m.role}{m.status === "left" ? " · left" : ""}</span>
        <span className="tools">
          {m.status === "active" ? (
            <>
              <button onClick={() => { setD(m); setEditing(true); }}>Edit</button>
              <button onClick={offboard}>Offboard</button>
            </>
          ) : (
            <>
              <a href={`${api}?format=member&id=${encodeURIComponent(m.id)}`}>Export</a>
              <button onClick={() => send({ action: "member.reactivate", id: m.id })}>Reactivate</button>
            </>
          )}
        </span>
      </div>
      <div className="hint">Sees: {names}</div>
    </div>
  );
}

// ---------- inbox ----------

export function InboxPanel({ ws, send, isFlash }: { ws: Workspace; send: Send; isFlash: (k: string) => boolean }) {
  const pending = ws.items.filter((i) => i.status === "pending").reverse();
  if (!pending.length) return null;
  return (
    <div className="sub inbox">
      <h3>Lesson inbox<span className="count">{pending.length}</span></h3>
      <p className="hint">Emailed in. Nothing here reaches the AI until you approve it.</p>
      {pending.map((l) => <PendingCard key={l.id} ws={ws} l={l} send={send} flash={isFlash(`item:${l.id}`)} />)}
    </div>
  );
}

function PendingCard({ ws, l, send, flash }: { ws: Workspace; l: Item; send: Send; flash: boolean }) {
  const active = ws.members.filter((m) => m.status === "active");
  const [target, setTarget] = useState(l.owner !== "inbox" && active.some((m) => m.id === l.owner) ? `me:${l.owner}` : "team");
  const [text, setText] = useState(l.title);
  const approve = async () => {
    if (text.trim() !== l.title) await send({ action: "item.update", id: l.id, patch: { title: text.trim() } });
    const [scope, who] = target.startsWith("me:") ? ["me", target.slice(3)] : [target, undefined];
    await send({ action: "inbox.approve", id: l.id, scope, owner: who });
  };
  return (
    <article className={`card ${flash ? "flash" : ""}`}>
      <div className="badges"><span className="badge new">Pending</span></div>
      <textarea className="rule" rows={2} value={text} onChange={(e) => setText(e.target.value)} aria-label="Lesson text" />
      <div className="meta">{l.body}</div>
      <div className="row">
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Approve for">
          <option value="team">Team</option>
          {active.map((m) => <option key={m.id} value={`me:${m.id}`}>Only {m.name}</option>)}
          {ws.accounts.filter((a) => !a.sample || ws.config.demoMode).map((a) => <option key={a.slug} value={`account:${a.slug}`}>{a.name} only</option>)}
        </select>
        <button className="btn primary" onClick={approve}>Approve</button>
        <button className="btn danger" onClick={() => send({ action: "item.delete", id: l.id })}>Discard</button>
      </div>
    </article>
  );
}
