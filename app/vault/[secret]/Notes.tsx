"use client";
// Captured notes (Team → Inbox) and capture keys (You → Capture keys).
import { useState } from "react";
import { PERSONA_PROMPTS } from "@/lib/prompt-library";
import type { Note, Workspace } from "@/lib/types";
import type { Send } from "./cards";
import { ago } from "./cards";
import { Drawer } from "./ui";

export type CaptureKeyView = { key: string; user: string; label: string; createdAt: string; lastUsedAt?: string; count?: number };

const APP_LABEL: Record<Note["app"], string> = { browser: "Web", gmail: "Gmail", linkedin: "LinkedIn", mac: "Mac" };
const PROCESS_PROMPT = PERSONA_PROMPTS.find((p) => p.id === "persona-process-notes")!.text({});

async function copy(text: string, toast: (t: string) => void, what: string) {
  try { await navigator.clipboard.writeText(text); toast(`Copied ${what}. Paste it in your AI chat.`); }
  catch { window.prompt(`Copy ${what}:`, text); }
}

function resultTitle(ws: Workspace, id?: string) {
  const i = id ? ws.items.find((x) => x.id === id) : undefined;
  return i ? `${i.type === "skill" ? "Skill" : "Lesson"}: ${i.title}` : undefined;
}

export function NoteRow({ ws, n, send, openKey, isFlash, expanded }: { ws: Workspace; n: Note; send: Send; openKey: (k: string) => void; isFlash: (k: string) => boolean; expanded?: boolean }) {
  const [open, setOpen] = useState(!!expanded);
  const result = resultTitle(ws, n.result_item_id);
  return (
    <li className={`note-row ${n.status} ${isFlash(`note:${n.id}`) ? "flash" : ""}`} data-note={n.id}>
      <div className="note-main" onClick={() => setOpen(!open)}>
        <span className="badge">{APP_LABEL[n.app]}</span>
        {n.hint && <span className="badge team">{n.hint === "me" ? "for me" : n.hint === "team" ? "for the team" : "for an account"}</span>}
        <span className="muted note-when">{ago(n.created_at)} · {n.user}</span>
        <p className={`note-text ${open ? "open" : ""}`}>{n.text}</p>
        {open && n.comment && <p className="note-comment">Comment: {n.comment}</p>}
        {(n.source_url || n.source_title) && (
          n.source_url
            ? <a className="note-src" href={n.source_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{n.source_title || n.source_url}</a>
            : <span className="note-src">{n.source_title}</span>
        )}
        {n.status === "processed" && (
          <p className="note-result">Processed{result ? <> → <button className="link" onClick={(e) => { e.stopPropagation(); openKey(`item:${n.result_item_id}`); }}>{result}</button></> : ""}</p>
        )}
      </div>
      <div className="note-actions">
        {n.status === "unprocessed"
          ? <button className="btn small ghost" onClick={() => send({ action: "note.dismiss", id: n.id })}>Dismiss</button>
          : <button className="btn small ghost" onClick={() => send({ action: "note.restore", id: n.id })}>Restore</button>}
      </div>
    </li>
  );
}

export function NotesInbox({ ws, viewer, send, openKey, isFlash, toast }: {
  ws: Workspace; viewer: string; send: Send; openKey: (k: string) => void; isFlash: (k: string) => boolean; toast: (t: string) => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const notes = [...(ws.notes ?? [])].reverse();
  const open = notes.filter((n) => n.status === "unprocessed");
  const done = notes.filter((n) => n.status !== "unprocessed");
  return (
    <div className="notes">
      <div className="row tight notes-head">
        <b>Captured notes</b> <span className="muted">{open.length} to process</span>
        <span className="spacer" />
        <button className="btn small" onClick={() => copy(PROCESS_PROMPT, toast, "the process prompt")}>Copy process prompt</button>
        <button className="btn small ghost" onClick={() => openKey("capture")}>Set up capture</button>
      </div>
      {open.length === 0 && <p className="tile-empty">No notes waiting. Save text from LinkedIn, Gmail or any page with the Persona extension, or from any Mac app with the shortcut.</p>}
      <ul className="note-list">{open.map((n) => <NoteRow key={n.id} ws={ws} n={n} send={send} openKey={openKey} isFlash={isFlash} />)}</ul>
      {done.length > 0 && (
        <>
          <button className="link small" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} {done.length} processed or dismissed</button>
          {showDone && <ul className="note-list">{done.map((n) => <NoteRow key={n.id} ws={ws} n={n} send={send} openKey={openKey} isFlash={isFlash} />)}</ul>}
        </>
      )}
      <p className="hint">{viewer && "Notes are processed in chat: paste the process prompt (or pick persona-process-notes from the connector's menu)."}</p>
    </div>
  );
}

export function NoteDrawer({ ws, n, send, openKey, close, isFlash }: { ws: Workspace; n: Note; send: Send; openKey: (k: string) => void; close: () => void; isFlash: (k: string) => boolean }) {
  return (
    <Drawer title="Captured note" onClose={close}>
      <ul className="note-list"><NoteRow ws={ws} n={n} send={send} openKey={openKey} isFlash={isFlash} expanded /></ul>
    </Drawer>
  );
}

export function CaptureDrawer({ keys, viewer, viewerName, secret, send, close, toast }: {
  keys: CaptureKeyView[]; viewer: string; viewerName: string; secret: string; send: Send; close: () => void; toast: (t: string) => void;
}) {
  const mine = keys.filter((k) => k.user === viewer);
  const [label, setLabel] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  return (
    <Drawer title={`Capture keys · ${viewerName}`} onClose={close}>
      <p className="hint">A capture key lets the Persona browser extension and the Mac shortcut <b>add notes</b> for {viewerName}. It can&apos;t read anything in Persona. Your vault secret never goes into them. Revoke a key any time.</p>
      <ul className="key-list">
        {mine.length === 0 && <li className="muted">No capture keys yet.</li>}
        {mine.map((k) => (
          <li key={k.key} className={`key-row ${fresh === k.key ? "flash" : ""}`} data-key={k.key}>
            <div><b>{k.label}</b> <span className="muted">made {ago(k.createdAt)}{k.lastUsedAt ? ` · last used ${ago(k.lastUsedAt)} · ${k.count ?? 0} notes` : " · not used yet"}</span>
              <code className="key-code">{k.key}</code></div>
            <div className="row tight">
              <button className="btn small" onClick={() => copy(k.key, toast, "the capture key")}>Copy</button>
              <button className="btn small danger" onClick={() => { if (confirm(`Revoke "${k.label}"? The extension or shortcut using it stops saving.`)) send({ action: "capture.revoke", key: k.key }); }}>Revoke</button>
            </div>
          </li>
        ))}
      </ul>
      <div className="row tight">
        <input className="key-label" value={label} placeholder="Label, e.g. Chrome on my laptop" onChange={(e) => setLabel(e.target.value)} />
        <button className="btn primary small" onClick={async () => {
          const r = await send({ action: "capture.create", user: viewer, label });
          const k = (r?.created as CaptureKeyView | undefined)?.key;
          if (k) { setFresh(k); setLabel(""); toast("New capture key made. Copy it into the extension or the Mac shortcut."); }
        }}>Make a capture key</button>
      </div>
      <p><a className="btn small" href={`/capture/${secret}?user=${encodeURIComponent(viewer)}`}>Set up the extension and Mac shortcut →</a></p>
    </Drawer>
  );
}
