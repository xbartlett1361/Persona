"use client";
// The vault's Inbox: everything that arrived and isn't filed yet, as the first
// section (above You) whenever there is something in it. One row per thing:
// a thumbnail or title, where Persona suggests it goes, a big ✓ to accept, and
// ⋯ for Move or Delete. 3 rows, then "All · N" opens the full list. Empty: the
// section is gone; the drawer shows Save → Inbox → Filed → Lessons.
import { useState } from "react";
import type { Account, FileRecord, Item, Note, PlaceQuestion, Workspace } from "@/lib/types";
import { projectCandidates, dropsOnMove } from "@/lib/projects-shared";
import { shortPlace } from "@/lib/files-shared";
import { shown, suggestions } from "@/lib/learn";
import { lessonFlags } from "@/lib/judging";
import { PERSONA_PROMPTS } from "@/lib/prompt-library";
import { displayName as who } from "@/lib/names-shared";
import { InboxModel } from "@/components/InboxModel";
import { Thumb, DestinationPicker, type FilesEnv } from "./Files";
import { Suggestions } from "./Suggestions";
import { Drawer } from "./ui";

const SHOW = 3;
const PROCESS_PROMPT = PERSONA_PROMPTS.find((p) => p.id === "persona-process-notes")!.text({});

type Row =
  | { kind: "file"; key: string; at: string; f: FileRecord }
  | { kind: "note"; key: string; at: string; n: Note }
  | { kind: "lesson"; key: string; at: string; l: Item }
  | { kind: "place"; key: string; at: string; q: PlaceQuestion }
  | { kind: "candidate"; key: string; at: string; a: Account; why: string };

export function inboxRows(ws: Workspace): Row[] {
  const rows: Row[] = [
    ...(ws.files ?? []).filter((f) => f.status === "holding").map((f): Row => ({ kind: "file", key: `file:${f.id}`, at: f.updated_at || f.created_at, f })),
    ...(ws.notes ?? []).filter((n) => n.status === "unprocessed").map((n): Row => ({ kind: "note", key: `note:${n.id}`, at: n.created_at, n })),
    ...ws.items.filter((i) => i.status === "pending" && shown(i)).map((l): Row => ({ kind: "lesson", key: `item:${l.id}`, at: l.createdAt ?? "", l })),
    // "New account: X?" for names Persona didn't know (never created silently)...
    ...(ws.config.placeQuestions ?? []).filter((q) => q.status === "pending" && !ws.accounts.some((a) => a.slug === q.slug))
      .map((q): Row => ({ kind: "place", key: `place:${q.slug}`, at: q.at, q })),
    // ...and the one-time check: accounts that look like school or personal work.
    ...projectCandidates(ws).map(({ a, why }): Row => ({ kind: "candidate", key: `account:${a.slug}`, at: a.updatedAt, a, why })),
  ];
  return rows.sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : 0));
}

export function inboxCount(ws: Workspace) {
  return inboxRows(ws).length + suggestions(ws, (l) => lessonFlags(ws, l)).length;
}

// A pending lesson goes to the person it came from, or to the team.
function lessonTarget(ws: Workspace, l: Item) {
  const mine = l.owner !== "inbox" && ws.members.some((m) => m.status === "active" && m.id === l.owner);
  return mine ? { scope: "me" as const, owner: l.owner, label: `${who(ws, l.owner)}'s lessons` } : { scope: "team" as const, owner: undefined, label: "Team lessons" };
}

const closeMenu = (e: React.MouseEvent<HTMLElement>) => e.currentTarget.closest("details")?.removeAttribute("open");

function InboxRow({ r, env }: { r: Row; env: FilesEnv }) {
  const { ws, send, openKey, toast } = env;
  const [moving, setMoving] = useState(false);
  const flash = env.isFlash(r.key) ? "flash" : "";

  if (r.kind === "file") {
    const f = r.f;
    const to = f.suggestion?.destination;
    const accept = async () => {
      if (await send({ action: "file.accept", id: f.id, by: env.viewer })) toast(`Filed to ${shortPlace(ws, to!)} ✓`, `file:${f.id}`);
    };
    return (
      <li className={`inbox-row ${flash}`} data-row="file" data-file={f.id}>
        <button className="inbox-thumb" onClick={() => openKey(r.key)} aria-label={`Open ${f.filename}`}><Thumb f={f} secret={env.secret} /></button>
        <div className="inbox-main">
          <button className="link inbox-title" onClick={() => openKey(r.key)}>{f.filename}</button>
          <p className="inbox-to">{to ? <>→ <b>{shortPlace(ws, to)}</b></> : "Pick a place"}</p>
        </div>
        {to
          ? <button className="btn primary tick" onClick={accept} aria-label={`File to ${shortPlace(ws, to)}`} title={`File to ${shortPlace(ws, to)}`}>✓</button>
          : <button className="btn tick" onClick={() => setMoving(!moving)} aria-label="Move">→</button>}
        <details className="menu row-menu">
          <summary className="btn icon" aria-label="More" title="More">⋯</summary>
          <div className="menu-body">
            <button className="btn" onClick={(e) => { closeMenu(e); setMoving(!moving); }}>Move</button>
            <button className="btn danger" onClick={(e) => { closeMenu(e); if (confirm(`Delete ${f.filename}? Nothing is kept.`)) send({ action: "file.delete", id: f.id }); }}>Delete</button>
          </div>
        </details>
        {moving && (
          <div className="inbox-move">
            <DestinationPicker ws={ws} value={(to ?? "inbox")} viewerName={who(ws, env.viewer)}
              onChange={async (d) => {
                if (d === "auto" || d === "inbox") return;
                setMoving(false);
                if (await send({ action: "file.move", id: f.id, destination: d, by: env.viewer })) toast(`Filed to ${shortPlace(ws, d)} ✓`, `file:${f.id}`);
              }} />
          </div>
        )}
      </li>
    );
  }

  if (r.kind === "note") {
    const n = r.n;
    const copy = async () => {
      try { await navigator.clipboard.writeText(PROCESS_PROMPT); toast("Copied ✓"); }
      catch { window.prompt("Copy the prompt:", PROCESS_PROMPT); }
    };
    return (
      <li className={`inbox-row no-thumb no-tick ${flash}`} data-row="note" data-note={n.id}>
        <div className="inbox-main">
          <button className="link inbox-title" onClick={() => openKey(r.key)}>{n.text.split("\n")[0].slice(0, 90) || n.source_title || "Note"}</button>
          <p className="inbox-to">→ <b>Lessons</b></p>
        </div>
        <details className="menu row-menu">
          <summary className="btn icon" aria-label="More" title="More">⋯</summary>
          <div className="menu-body">
            <button className="btn" onClick={(e) => { closeMenu(e); copy(); }}>Copy prompt</button>
            <button className="btn" onClick={(e) => { closeMenu(e); openKey(r.key); }}>Open</button>
            <button className="btn danger" onClick={(e) => { closeMenu(e); send({ action: "note.dismiss", id: n.id }); }}>Dismiss</button>
          </div>
        </details>
      </li>
    );
  }

  if (r.kind === "place") {
    const q = r.q;
    const answer = async (kind: "account" | "project" | "neither") => {
      if (await send({ action: "place.add", name: q.name, kind, by: env.viewer })) toast(kind === "neither" ? "Won't ask again" : `${kind === "project" ? "Project" : "Account"} added ✓`, kind === "neither" ? undefined : `account:${q.slug}`);
    };
    return (
      <li className={`inbox-row no-thumb place-row ${flash}`} data-row="place" data-place={q.slug}>
        <div className="inbox-main">
          <p className="inbox-title">New account: {q.name}?</p>
          {q.why && <p className="inbox-to">Suggested: <b>{q.suggested === "project" ? "Project" : "Account"}</b></p>}
        </div>
        <div className="place-answers">
          <button className={`btn ${q.suggested === "account" ? "primary" : ""}`} onClick={() => answer("account")}>Account</button>
          <button className={`btn ${q.suggested === "project" ? "primary" : ""}`} onClick={() => answer("project")}>Project</button>
          <button className="btn" onClick={() => answer("neither")}>Neither</button>
        </div>
      </li>
    );
  }

  if (r.kind === "candidate") {
    const a = r.a;
    const move = async () => {
      const d = dropsOnMove(a);
      if ((d.signals || d.group) && !confirm(`Move ${a.name} to Projects? It drops ${d.signals} signal${d.signals === 1 ? "" : "s"}${d.group ? ` and the "${d.group}" play` : ""}. Files, lessons and examples stay.`)) return;
      if (await send({ action: "account.kind", slug: a.slug, kind: "project" })) toast("Moved to Projects ✓", `account:${a.slug}`);
    };
    return (
      <li className={`inbox-row no-thumb ${flash}`} data-row="candidate" data-account={a.slug}>
        <div className="inbox-main">
          <button className="link inbox-title" onClick={() => openKey(r.key)}>{a.name}</button>
          <p className="inbox-to">→ <b>Projects</b> · {r.why}</p>
        </div>
        <button className="btn primary tick" onClick={move} aria-label={`Move ${a.name} to Projects`} title="Move to Projects">✓</button>
        <details className="menu row-menu">
          <summary className="btn icon" aria-label="More" title="More">⋯</summary>
          <div className="menu-body">
            <button className="btn" onClick={(e) => { closeMenu(e); send({ action: "account.keep", slug: a.slug }); }}>Keep as account</button>
          </div>
        </details>
      </li>
    );
  }

  const l = r.l;
  const t = lessonTarget(ws, l);
  return (
    <li className={`inbox-row no-thumb ${flash}`} data-row="lesson" data-item={l.id}>
      <div className="inbox-main">
        <button className="link inbox-title" onClick={() => openKey(r.key)}>{l.title}</button>
        <p className="inbox-to">→ <b>{t.label}</b></p>
      </div>
      <button className="btn primary tick" aria-label={`Save to ${t.label}`} title={`Save to ${t.label}`}
        onClick={async () => { if (await send({ action: "inbox.approve", id: l.id, scope: t.scope, owner: t.owner })) toast(`Saved to ${t.label} ✓`, r.key); }}>✓</button>
      <details className="menu row-menu">
        <summary className="btn icon" aria-label="More" title="More">⋯</summary>
        <div className="menu-body">
          <button className="btn" onClick={(e) => { closeMenu(e); openKey(r.key); }}>Edit</button>
          <button className="btn danger" onClick={(e) => { closeMenu(e); send({ action: "item.delete", id: l.id }); }}>Delete</button>
        </div>
      </details>
    </li>
  );
}

// The first section of the vault, only while something is waiting.
export function InboxArea({ env }: { env: FilesEnv }) {
  const rows = inboxRows(env.ws);
  const n = inboxCount(env.ws);
  if (!n) return null;
  const more = n - Math.min(rows.length, SHOW);
  return (
    <section className="area inbox" aria-label="Inbox" data-testid="inbox">
      <div className="area-head">
        <h2>Inbox <span className="count">{n}</span></h2>
      </div>
      <ul className="inbox-list">{rows.slice(0, SHOW).map((r) => <InboxRow key={r.key} r={r} env={env} />)}</ul>
      {more > 0 && <button className="btn all" onClick={() => env.openKey("inbox")}>All · {n}</button>}
    </section>
  );
}

export function InboxDrawer({ env, close }: { env: FilesEnv; close: () => void }) {
  const rows = inboxRows(env.ws);
  const n = inboxCount(env.ws);
  return (
    <Drawer title={n ? `Inbox · ${n}` : "Inbox"} onClose={close}>
      {n === 0 && <InboxModel />}
      {rows.length > 0 && <ul className="inbox-list">{rows.map((r) => <InboxRow key={r.key} r={r} env={env} />)}</ul>}
      <Suggestions ws={env.ws} send={env.send} viewer={env.viewer} />
    </Drawer>
  );
}
