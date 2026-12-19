"use client";
// v9 P6: where everything is. One screen with every place in the vault, its count and one line on what's
// there; one tap opens it (on the right tab). A find box searches every name at once: Systems, lessons,
// accounts, projects, runs, files and people. Press "/" anywhere in the vault to open it.
import { useMemo, useState } from "react";
import type { Workspace } from "@/lib/types";
import { precedentRows } from "@/lib/precedents";
import { Drawer } from "./ui";
import { inboxCount } from "./Inbox";

type Place = { id: string; label: string; n: number; what: string; open: () => void };
type Hit = { key: string; title: string; kind: string };

const remember = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* private mode */ } };

export function MapDrawer({ ws, viewer, openKey, close }: { ws: Workspace; viewer: string; openKey: (k: string) => void; close: () => void }) {
  const [q, setQ] = useState("");
  const live = (i: Workspace["items"][number]) => i.status !== "pending" && i.status !== "retired" && (!i.sample || ws.config.demoMode);
  const items = ws.items.filter(live);
  const systems = items.filter((i) => i.type === "built_system" && i.system && (i.scope !== "me" || i.owner === viewer));
  const lessons = items.filter((i) => i.type === "lesson" && (i.scope !== "me" || i.owner === viewer));
  const voice = items.filter((i) => ["profile_section", "skill", "system"].includes(i.type) && (i.scope === "team" || i.owner === viewer));
  const examples = items.filter((i) => i.type === "example");
  const pending = ws.items.filter((i) => i.type === "lesson" && i.status === "pending").length;
  const accounts = ws.accounts.filter((a) => a.kind !== "project" && (!a.sample || ws.config.demoMode));
  const projects = ws.accounts.filter((a) => a.kind === "project");
  const plays = items.filter((i) => i.type === "play");
  const precedents = useMemo(() => precedentRows(ws), [ws]);
  const handoffs = ws.runs.filter((r) => r.handoff?.text).length;
  const people = ws.members.filter((m) => m.status !== "left");
  const files = ws.files ?? [];

  const sys = (tab: string) => () => { remember("persona:sysTab", tab); openKey("section:systems"); };
  const place = (tab: string) => () => { remember("persona:placeTab", tab); openKey("section:clients"); };
  const groups: { title: string; places: Place[] }[] = [
    { title: "What it knows", places: [
      { id: "systems", label: "Systems", n: systems.length, what: "Repeatable jobs, step by step", open: sys("systems") },
      { id: "lessons", label: "Lessons", n: lessons.length, what: `${lessons.filter((l) => l.scope === "me").length} yours · ${lessons.filter((l) => l.scope !== "me").length} team`, open: sys("lessons") },
      { id: "voice", label: "Voice & playbook", n: voice.length, what: "How you and the team write", open: sys("voice") },
      { id: "examples", label: "Examples", n: examples.length, what: "Approved past work", open: sys("examples") },
    ] },
    { title: "Who it's for", places: [
      { id: "accounts", label: "Accounts", n: accounts.length, what: "Briefs, signals, runs and files per account", open: place("clients") },
      { id: "projects", label: "Projects", n: projects.length, what: "Non-client work: classes, side projects", open: place("projects") },
      { id: "plays", label: "Plays", n: plays.length, what: "Which angle for which group", open: place("plays") },
    ] },
    { title: "What it did", places: [
      { id: "runs", label: "Runs", n: ws.runs.length, what: "Every task: what loaded, the card, the outcome", open: () => openKey("runs") },
      { id: "sysruns", label: "System runs", n: (ws.sysruns ?? []).length, what: "Scheduled runs: headlines, cards, what was decided for you", open: sys("systems") },
      { id: "precedents", label: "Precedents", n: precedents.length, what: "Decisions that repeat, and how they went", open: () => openKey("precedents") },
      { id: "handoffs", label: "Handoffs", n: handoffs, what: "Work passed to the next job on an account", open: () => openKey("runs") },
    ] },
    { title: "Inbox & files", places: [
      { id: "review", label: "To review", n: pending + inboxCount(ws), what: "Lessons, notes and files waiting for you", open: () => openKey("inbox") },
      { id: "files", label: "Files", n: files.length, what: "Everything saved, by place", open: () => openKey("files") },
      { id: "prompts", label: "Prompts", n: 0, what: "Ready-made asks to copy", open: () => openKey("prompts") },
    ] },
    { title: "Team", places: [
      { id: "people", label: "People", n: people.length, what: "Links, private lessons, invites", open: () => openKey("section:team") },
      { id: "settings", label: "Settings", n: 0, what: "Connect, capture keys, export, workspaces", open: () => openKey("settings") },
    ] },
  ];

  // Find: every name in the vault at once.
  const hits: Hit[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    const has = (s?: string) => !!s && s.toLowerCase().includes(t);
    return [
      ...systems.filter((i) => has(i.system!.name)).map((i) => ({ key: `item:${i.id}`, title: i.system!.name, kind: "System" })),
      ...lessons.filter((i) => has(i.title)).map((i) => ({ key: `item:${i.id}`, title: i.title, kind: i.scope === "me" ? "Your lesson" : "Team lesson" })),
      ...[...voice, ...examples, ...plays].filter((i) => has(i.title)).map((i) => ({ key: `item:${i.id}`, title: i.title, kind: i.type === "example" ? "Example" : i.type === "play" ? "Play" : "Playbook" })),
      ...[...accounts, ...projects].filter((a) => has(a.name)).map((a) => ({ key: `account:${a.slug}`, title: a.name, kind: a.kind === "project" ? "Project" : "Account" })),
      ...files.filter((f) => has(f.filename) || has(f.note)).map((f) => ({ key: `file:${f.id}`, title: f.filename, kind: "File" })),
      ...people.filter((m) => has(m.name)).map((m) => ({ key: `member:${m.id}`, title: m.name, kind: "Person" })),
      ...[...ws.runs].reverse().filter((r) => has(r.task)).map((r) => ({ key: `run:${r.id}`, title: r.task, kind: "Run" })),
    ].slice(0, 12);
  }, [q, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Drawer title="Where everything is" onClose={close}>
      <input className="map-find" data-testid="map-find" type="search" autoFocus placeholder="Find anything: a client, a lesson, a file…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find anything in the vault" />
      {q.trim().length >= 2 && (
        <ul className="map-hits" data-testid="map-hits">
          {hits.map((h) => (
            <li key={h.key + h.title}><button type="button" className="map-hit" onClick={() => openKey(h.key)}><span className="r-title">{h.title}</span><span className="r-meta">{h.kind}</span></button></li>
          ))}
          {!hits.length && <li className="empty">Nothing called that yet</li>}
        </ul>
      )}
      <div className="map" data-testid="map">
        {groups.map((g) => (
          <section key={g.title} className="map-group">
            <h3>{g.title}</h3>
            <ul>
              {g.places.map((p) => (
                <li key={p.id}>
                  <button type="button" className="map-place" data-place={p.id} onClick={p.open}>
                    <span className="map-label">{p.label}{p.n > 0 && <b className="map-n">{p.n}</b>}</span>
                    <span className="map-what">{p.what}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Drawer>
  );
}

export function PrecedentsDrawer({ ws, close }: { ws: Workspace; close: () => void }) {
  const rows = precedentRows(ws);
  return (
    <Drawer title={`Precedents · ${rows.length}`} onClose={close}>
      <p className="sheet-note">Decisions the team made more than once, and how they went. get_context shows the ones that fit each new job.</p>
      {rows.length ? (
        <ul className="precedents" data-testid="precedents">
          {rows.map((r, i) => <li key={i}><span className="r-title">{r.line}</span><span className="r-meta">{r.job} · {r.runs} runs</span></li>)}
        </ul>
      ) : <p className="empty">None yet. They appear once the same choice shows up on two drafts, or one draft wins.</p>}
    </Drawer>
  );
}
