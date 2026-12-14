"use client";
import { evidenceLabel } from "@/lib/learn";
// Members (invite, assign accounts, offboard) and lesson-inbox cards.
import { useState } from "react";
import type { Workspace, Member, Item } from "@/lib/types";
import type { Send } from "./cards";
import { userId } from "@/lib/names-shared";

// Shown once after an invite: the two links to send the new member.
export function InviteDone({ id, name, secretPath, done }: { id: string; name?: string; secretPath: string; done: () => void }) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="invite-done">
      <p><b>Send {name || id} these two links:</b></p>
      <p>Connector URL (add it as a connector in whichever AI they use; the onboarding page shows the steps for Claude, ChatGPT and others):<br /><code>{origin}/api/{secretPath}/{id}/mcp</code></p>
      <p>Onboarding (free, runs in their own AI chat): <code>{origin}/start/{secretPath}?user={id}</code></p>
      <p className="never">Never collected: personal accounts and private chats.</p>
      <button className="btn" onClick={done}>Done</button>
    </div>
  );
}

export function InviteForm({ ws, send, done, cancel }: { ws: Workspace; send: Send; done: (id: string) => void; cancel: () => void }) {
  const [m, setM] = useState({ name: "", role: "member", email: "", accounts: [] as string[], allAccounts: false });
  const id = userId(m.name);
  const submit = async () => {
    if (await send({ action: "member.add", member: { ...m, id } })) done(id);
  };
  return (
    <div className="invite edit">
      <p className="never">Persona gets the team playbook plus only the accounts you assign here. Never collected: personal accounts and private chats.</p>
      <label><span>Name (capitals are fine){id ? <> · their link name: <code>{id}</code></> : null}</span><input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} placeholder="e.g. Jordan Lee" /></label>
      <label><span>Role</span><input value={m.role} onChange={(e) => setM({ ...m, role: e.target.value })} /></label>
      <label><span>Work email (optional: emailed lessons get credited to them)</span><input value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} /></label>
      <AccountPicker ws={ws} value={m.accounts} all={m.allAccounts} onChange={(accounts, allAccounts) => setM({ ...m, accounts, allAccounts })} />
      <div className="edit-actions">
        <button className="btn primary" disabled={!id} onClick={submit}>Invite {m.name.trim()}</button>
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

export function MemberRow({ ws, m, send, api }: { ws: Workspace; m: Member; send: Send; api: string }) {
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
        <label className="check"><input type="checkbox" checked={!!d.readOnly} onChange={(e) => setD({ ...d, readOnly: e.target.checked })} /> Read-only from chat (their AI can read but not write; changes happen in the vault)</label>
        <div className="edit-actions">
          <button className="btn primary" onClick={async () => { if (await send({ action: "member.update", id: m.id, patch: { name: d.name, role: d.role, email: d.email ?? "", accounts: d.accounts, allAccounts: d.allAccounts, readOnly: !!d.readOnly } })) setEditing(false); }}>Save</button>
          <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <div className={`member ${m.status === "left" ? "left" : ""}`}>
      <div className="member-head">
        <b>{m.name}</b> <span className="muted">{m.role}{m.readOnly ? " · read-only" : ""}{m.status === "left" ? " · left" : ""}</span>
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

export function PendingCard({ ws, l, send, flash }: { ws: Workspace; l: Item; send: Send; flash: boolean }) {
  const active = ws.members.filter((m) => m.status === "active");
  const [target, setTarget] = useState(l.owner !== "inbox" && active.some((m) => m.id === l.owner) ? `me:${l.owner}` : "team");
  const [text, setText] = useState(l.title);
  const clash = l.conflict ? ws.items.find((i) => i.id === l.conflict!.with && i.status !== "retired") : undefined;
  const approve = async () => {
    if (text.trim() !== l.title) await send({ action: "item.update", id: l.id, patch: { title: text.trim() } });
    const [scope, who] = target.startsWith("me:") ? ["me", target.slice(3)] : [target, undefined];
    await send({ action: "inbox.approve", id: l.id, scope, owner: who });
  };
  return (
    <article className={`card ${flash ? "flash" : ""}`}>
      <div className="badges"><span className="badge new">Pending</span>{l.evidence?.length ? <span className="badge type" data-evidence="">{evidenceLabel(l.evidence)}</span> : null}</div>
      <textarea className="rule" rows={2} value={text} onChange={(e) => setText(e.target.value)} aria-label="Lesson text" />
      <div className="meta">{l.body}</div>
      {clash && (
        <div className="conflict" data-conflict="">
          <b>Conflicts with</b> “{clash.title}”
          <div className="row">
            <button className="btn primary" onClick={() => send({ action: "lesson.conflict", id: l.id, keep: "new" })}>New wins</button>
            <button className="btn" onClick={() => send({ action: "lesson.conflict", id: l.id, keep: "old" })}>Old wins</button>
          </div>
        </div>
      )}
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
