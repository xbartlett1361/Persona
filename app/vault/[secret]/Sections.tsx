"use client";
// v8: the vault is three things. Systems & lessons, Clients & projects, Team. Each is a card with its counts and
// the few things you touch most; tap the card for everything in it (a sheet). What waits for a yes sits on top
// (To review), only while something waits. Everything else lives in Settings.
import { useState } from "react";
import { runWaiting } from "./Runs";
import type { Workspace, Item, Account, Run, Member } from "@/lib/types";
import type { Preview } from "@/lib/systems";
import { visibleSystems, outcomeOf } from "@/lib/systems";
import { POSITIVE, OUTCOME_LABEL } from "@/lib/judging";
import { bucketAccounts, GROUP } from "@/lib/grouping-shared";
import { displayName as who } from "@/lib/names-shared";
import { accountLabel, playsOf } from "@/lib/model";
import { effectiveAxes, type Send } from "./cards";
import { Grid, Shelf, Tile, AddTile, Tabs, Drawer, useStored, type TileData } from "./ui";
import { usesOf, SystemExplain } from "./Systems";
import { inboxRows, inboxCount } from "./Inbox";
import { PlaysList } from "./Plays";

export type Idea = { task_type: string; label: string; line: string; reason: string; preview: Preview };
export type GroupingSuggestion = { key: string; explanation: string; groups: { label: string; accounts: string[] }[] } | null;
type Open = (k: string) => void;
type Flash = (k: string) => boolean;

// ---------- tiles (sheets and drawers) ----------

export function itemTile(ws: Workspace, i: Item): TileData {
  const badges = i.status === "pending"
    ? [{ text: "Pending", tone: "new" as const }, ...(i.conflict ? [{ text: "⚠", tone: "type" as const }] : [])]
    : i.status === "trial" ? [{ text: "◐", tone: "type" as const }]
    : i.readOnly ? [{ text: "ref", tone: "type" as const, label: "Reference: now a System" }] : [];
  return { key: `item:${i.id}`, title: i.title, badges };
}

export function accountTile(ws: Workspace, a: Account): TileData {
  return { key: `account:${a.slug}`, title: a.name, badges: a.sample ? [{ text: "sample", tone: "sample" as const }] : [] };
}

const OUTCOME_ICON: Record<string, string> = { won: "✓", meeting: "●", replied: "↩", lost: "✕", no_response: "–" };
export function runTile(ws: Workspace, r: Run): TileData {
  return {
    key: `run:${r.id}`, title: r.task,
    badges: r.outcome ? [{ text: OUTCOME_ICON[r.outcome] ?? "·", tone: POSITIVE.includes(r.outcome) ? ("team" as const) : ("me" as const), label: OUTCOME_LABEL[r.outcome] }] : [],
  };
}

export function memberTile(ws: Workspace, m: Member): TileData {
  return { key: `member:${m.id}`, title: m.name, badges: m.status === "left" ? [{ text: "left", tone: "warm" as const }] : [] };
}

// "today", "2d", "3w", then a date: short enough for a phone row.
export function since(iso?: string) {
  if (!iso) return "";
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  if (!Number.isFinite(d)) return "";
  if (d < 1) return "today";
  if (d < 14) return `${d}d`;
  if (d < 60) return `${Math.round(d / 7)}w`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// ---------- what the three cards count ----------

export function systemsOf(ws: Workspace, viewer: string) {
  return visibleSystems(ws, viewer).sort((a, b) => usesOf(ws, b) - usesOf(ws, a) || (b.updatedAt > a.updatedAt ? 1 : -1));
}
export function lessonsOf(ws: Workspace, viewer: string) {
  return ws.items.filter((i) => i.type === "lesson" && i.status !== "pending" && i.status !== "retired" && (i.scope !== "me" || i.owner === viewer))
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0));
}
// Most recently active: the account itself, its runs and its files.
const lastTouch = (ws: Workspace, a: Account) => {
  let t = a.updatedAt;
  for (const r of ws.runs) if (r.account === a.slug && r.createdAt > t) t = r.createdAt;
  for (const f of ws.files ?? []) { const at = f.updated_at || f.created_at; if (f.destination === `account:${a.slug}` && at > t) t = at; }
  return t;
};
export function placesOf(ws: Workspace) {
  const at = new Map(ws.accounts.map((a) => [a.slug, lastTouch(ws, a)]));
  return [...ws.accounts].sort((a, b) => (at.get(b.slug)! > at.get(a.slug)! ? 1 : at.get(b.slug)! < at.get(a.slug)! ? -1 : a.name.localeCompare(b.name)));
}
// "~1.5 hrs/wk": what a starter System's estimate says it gives back (until it has real uses to show).

const runsBy = (ws: Workspace, id: string) => ws.runs.filter((r) => r.user === id).length;
const lessonsBy = (ws: Workspace, id: string) => ws.items.filter((i) => i.type === "lesson" && i.owner === id && i.status !== "pending").length;

// ---------- To review ----------

// One line of chips, only while something waits for a yes. Each opens where you decide it.
export function ReviewStrip({ ws, ideas, suggestion, openKey, isFlash }: { ws: Workspace; ideas: Idea[]; suggestion: GroupingSuggestion; openKey: Open; isFlash: Flash }) {
  const rows = inboxRows(ws);
  const of = (k: string) => rows.filter((r) => r.kind === k).length;
  const lessons = of("lesson");
  const files = of("file");
  const notes = of("note");
  const places = of("place");
  const other = inboxCount(ws) - lessons - files - notes - places;
  const label = accountLabel(ws).toLowerCase();
  const hot = rows.some((r) => isFlash(r.key));
  // v10: a System that runs and has something waiting (cards, lessons, a number, a missed run) opens its drawer.
  const running = ws.items.filter((i) => i.type === "built_system" && i.system?.run && i.status === "active").map((i) => ({ i, w: runWaiting(ws, i) })).filter((x) => x.w.n || x.w.unchecked.length);
  const chips: { key: string; text: string; tone: "amber" | "violet" | "red"; open: string; id: string }[] = [
    ...running.map(({ i, w }) => ({ key: `run:${i.id}`, text: w.unchecked.length ? `${i.system!.name}: sent unchecked` : w.missed.length && !w.cards.length ? `Missed: ${w.missed[0].label}` : `${i.system!.name}: ${w.n} to review`, tone: (w.unchecked.length ? "red" : "violet") as "red" | "violet", open: `item:${i.id}`, id: "run" })),
    ...ideas.map((x) => ({ key: `idea:${x.task_type}`, text: `System idea: ${x.label}`, tone: "violet" as const, open: `idea:${x.task_type}`, id: "idea" })),
    ...(lessons ? [{ key: "lessons", text: `${lessons} lesson${lessons === 1 ? "" : "s"}`, tone: "amber" as const, open: "inbox", id: "lessons" }] : []),
    ...(files ? [{ key: "files", text: `${files} file${files === 1 ? "" : "s"}`, tone: "amber" as const, open: "inbox", id: "files" }] : []),
    ...(notes ? [{ key: "notes", text: `${notes} note${notes === 1 ? "" : "s"}`, tone: "amber" as const, open: "inbox", id: "notes" }] : []),
    ...(places ? [{ key: "places", text: `${places} new ${label}${places === 1 ? "" : "s"}?`, tone: "amber" as const, open: "inbox", id: "places" }] : []),
    ...(other > 0 ? [{ key: "other", text: `${other} to sort`, tone: "amber" as const, open: "inbox", id: "other" }] : []),
    ...(suggestion ? [{ key: "grouping", text: "New grouping", tone: "amber" as const, open: "grouping", id: "grouping" }] : []),
  ];
  if (!chips.length) return null;
  const n = ideas.length + inboxCount(ws) + (suggestion ? 1 : 0) + running.reduce((k, x) => k + Math.max(1, x.w.n), 0);
  return (
    <section className={`review ${hot ? "flash" : ""}`} aria-label="To review" data-testid="review">
      <h2>To review <span className="count">{n}</span></h2>
      <div className="review-chips">
        {chips.map((c) => <button key={c.key} className={`rchip ${c.tone}`} data-chip={c.id} onClick={() => openKey(c.open)}>{c.text}</button>)}
      </div>
    </section>
  );
}

// ---------- the three cards ----------

type Count = { n: number; label: string; tone: "violet" | "amber" | "white" };

function Section({ id, title, counts, open, children }: { id: string; title: string; counts: Count[]; open: () => void; children: React.ReactNode }) {
  return (
    <section className={`sec sec-${id}`} data-sec={id} aria-label={title}>
      <button className="sec-head" onClick={open} aria-label={`Open ${title}`}>
        <h2>{counts.map((c, k) => (
          <span key={c.label} className="sec-part">{k ? <span className="amp">{k === counts.length - 1 ? "&" : ","}</span> : null}{c.label}<span className={`n ${c.tone}${c.n ? "" : " zero"}`}>{c.n}</span></span>
        ))}</h2>
        <span className="chev" aria-hidden>›</span>
      </button>
      <ul className="sec-rows">{children}</ul>
    </section>
  );
}

function Row({ k, title, meta, tone, extra, flash, onOpen }: { k: string; title: string; meta?: string; tone?: "violet" | "amber"; extra?: boolean; flash: boolean; onOpen: () => void }) {
  return (
    <li className={extra ? "extra" : undefined}>
      <button className={`sec-row ${tone ?? ""} ${flash ? "flash" : ""}`} data-key={k} onClick={onOpen}>
        <span className="r-title">{title}</span>
        {meta ? <span className="r-meta">{meta}</span> : null}
      </button>
    </li>
  );
}

// Phone: 2 Systems and the newest lesson. Wider screens: up to 4 and 2.
export function SystemsSection({ ws, viewer, openKey, isFlash }: { ws: Workspace; viewer: string; openKey: Open; isFlash: Flash }) {
  const systems = systemsOf(ws, viewer);
  const lessons = lessonsOf(ws, viewer);
  return (
    <Section id="systems" title="Systems & lessons" open={() => openKey("section:systems")}
      counts={[{ n: systems.length, label: "Systems", tone: "violet" }, { n: lessons.length, label: "lessons", tone: "amber" }]}>
      {systems.slice(0, 4).map((i, n) => {
        const uses = usesOf(ws, i);
        const meta = uses ? `v${i.system!.version} · ${uses} use${uses === 1 ? "" : "s"}` : `v${i.system!.version}`;
        return <Row key={i.id} k={`item:${i.id}`} title={i.system!.name} meta={meta} tone="violet" extra={n >= 2} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />;
      })}
      {!systems.length && (
        <li><button className="sec-row add violet" data-testid="add-pack" onClick={() => openKey("packs")}><span className="r-title">+ Add a System pack</span><span className="r-meta">5-8 Systems for your role</span></button></li>
      )}
      {lessons.slice(0, 2).map((l, n) => (
        <Row key={l.id} k={`item:${l.id}`} title={l.title} meta={`${l.scope === "me" ? "You" : l.scope === "team" ? "Team" : "Client"} · ${since(l.createdAt)}`} tone="amber" extra={n >= 1} flash={isFlash(`item:${l.id}`)} onOpen={() => openKey(`item:${l.id}`)} />
      ))}
      {!lessons.length && systems.length > 0 && <li className="r-empty">Lessons show up as you correct drafts.</li>}
    </Section>
  );
}

export function ClientsSection({ ws, openKey, isFlash }: { ws: Workspace; openKey: Open; isFlash: Flash }) {
  const places = placesOf(ws);
  const clients = ws.accounts.filter((a) => a.kind !== "project").length;
  const projects = ws.accounts.length - clients;
  const label = accountLabel(ws);
  return (
    <Section id="clients" title={`${label}s & projects`} open={() => openKey("section:clients")}
      counts={[{ n: clients, label: `${label}s`, tone: "amber" }, { n: projects, label: "projects", tone: "amber" }]}>
      {places.slice(0, 5).map((a, n) => (
        <Row key={a.slug} k={`account:${a.slug}`} title={a.name} meta={[a.kind === "project" ? "Project" : a.group, since(lastTouch(ws, a))].filter(Boolean).join(" · ")} extra={n >= 3} flash={isFlash(`account:${a.slug}`)} onOpen={() => openKey(`account:${a.slug}`)} />
      ))}
      {!places.length && <li className="r-empty">Name a {label.toLowerCase()} in any prompt and it shows up here.</li>}
    </Section>
  );
}

// Phone: people as one line of pills. Wider: a row each with what they've done.
export function TeamSection({ ws, openKey, isFlash }: { ws: Workspace; openKey: Open; isFlash: Flash }) {
  const people = ws.members.filter((m) => m.status === "active");
  return (
    <Section id="team" title="Team" open={() => openKey("section:team")} counts={[{ n: people.length, label: "Team", tone: "white" }]}>
      {people.slice(0, 6).map((m) => {
        const runs = runsBy(ws, m.id), lessons = lessonsBy(ws, m.id);
        return (
          <li key={m.id} className="person">
            <button className={`sec-row ${isFlash(`member:${m.id}`) ? "flash" : ""}`} data-key={`member:${m.id}`} onClick={() => openKey(`member:${m.id}`)}>
              <span className="avatar" aria-hidden>{m.name.trim().charAt(0).toUpperCase()}</span>
              <span className="r-title">{m.name}</span>
              <span className="r-meta">{runs} run{runs === 1 ? "" : "s"} · {lessons} lesson{lessons === 1 ? "" : "s"}</span>
            </button>
          </li>
        );
      })}
      <li className="person invite"><button className="sec-row add" onClick={() => openKey("invite")}><span className="r-title">+ Invite</span></button></li>
    </Section>
  );
}

// ---------- the sheets behind each card ----------

type SysTab = "systems" | "lessons" | "voice" | "examples";

export function SystemsSheet({ ws, viewer, ideas, secret, openKey, isFlash, close }: { ws: Workspace; viewer: string; ideas: Idea[]; secret: string; openKey: Open; isFlash: Flash; close: () => void }) {
  const [pref, setTab] = useStored<SysTab>("persona:sysTab", "systems");
  const systems = systemsOf(ws, viewer);
  const lessons = lessonsOf(ws, viewer);
  const mine = lessons.filter((l) => l.scope === "me");
  const shared = lessons.filter((l) => l.scope !== "me");
  const voice = ws.items.filter((i) => ["profile_section", "skill"].includes(i.type) && i.scope === "me" && i.owner === viewer && i.status !== "pending");
  const playbook = ws.items.filter((i) => ["profile_section", "skill", "system"].includes(i.type) && i.scope === "team" && i.status !== "pending");
  const examples = ws.items.filter((i) => i.type === "example").reverse();
  const waiting = ws.items.filter((i) => i.type === "lesson" && i.status === "pending").length;
  const tabs = [
    { id: "systems", label: "Systems", count: systems.length, dot: systems.some((i) => isFlash(`item:${i.id}`)) },
    { id: "lessons", label: "Lessons", count: lessons.length, dot: lessons.some((i) => isFlash(`item:${i.id}`)) },
    { id: "voice", label: "Voice", count: voice.length + playbook.length },
    { id: "examples", label: "Examples", count: examples.length },
  ];
  const tab = tabs.some((t) => t.id === pref) ? pref : "systems";
  const tiles = (list: Item[]) => list.map((i) => <Tile key={i.id} t={itemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />);
  return (
    <Drawer title="Systems & lessons" onClose={close}>
      <Tabs tabs={tabs} value={tab} onChange={(id) => setTab(id as SysTab)} label="Systems and lessons" />
      {tab === "systems" && (
        <>
          {ideas.map((x) => (
            <button key={x.task_type} className="suggest-row idea-row" onClick={() => openKey(`idea:${x.task_type}`)}>
              <span><b>{x.line}</b><br /><small>{x.reason}</small></span><span className="badge new">New</span>
            </button>
          ))}
          <p className="sheet-note">A System is a job Persona runs the same way every time: you give the account, it researches, decides and writes, you add the last touch. Tap one to see its steps.</p>
          <ul className="sys-list" aria-label="Systems">
            {systems.map((i) => {
              const uses = usesOf(ws, i);
              return (
                <li key={i.id}>
                  <button className={`sys-item ${isFlash(`item:${i.id}`) ? "flash" : ""}`} data-key={`item:${i.id}`} onClick={() => openKey(`item:${i.id}`)}>
                    <span className="sys-item-top"><b>{i.system!.name}</b><span className="r-meta">v{i.system!.version}{uses ? ` · ${uses} use${uses === 1 ? "" : "s"}` : ""}</span></span>
                    <span className="sys-item-out">{outcomeOf(i.system!)}</span>
                  </button>
                </li>
              );
            })}
            <li><button className="sec-row add violet" data-testid="add-pack" onClick={() => openKey("packs")}><span className="r-title">+ Add a System pack</span></button></li>
          </ul>
        </>
      )}
      {tab === "lessons" && (
        <>
          {waiting > 0 && <button className="suggest-row" onClick={() => openKey("inbox")}><span>{waiting} lesson{waiting === 1 ? "" : "s"} to approve</span><span className="badge new">Review</span></button>}
          <p className="sheet-note">A lesson is one rule your AI follows from now on, learned when you correct it.</p>
          <Shelf title={`Yours · ${who(ws, viewer)}`} count={mine.length} empty="None yet">{tiles(mine)}</Shelf>
          <Shelf title="Team" count={shared.length} empty="None yet">{tiles(shared)}</Shelf>
        </>
      )}
      {tab === "voice" && (
        <>
          <Shelf title="Your voice" count={voice.length} empty={<a className="btn small" href={`/start/${secret}?user=${viewer}`}>Teach my style</a>}>{tiles(voice)}</Shelf>
          <Shelf title="Team playbook" count={playbook.length} empty="No playbook yet">{tiles(playbook)}</Shelf>
        </>
      )}
      {tab === "examples" && <Grid label="Examples" limit={100} empty="No examples yet">{tiles(examples)}</Grid>}
    </Drawer>
  );
}

type PlaceTab = "clients" | "projects" | "plays";

export function ClientsSheet({ ws, suggestion, openKey, isFlash, close }: { ws: Workspace; suggestion: GroupingSuggestion; openKey: Open; isFlash: Flash; close: () => void }) {
  const [pref, setTab] = useStored<PlaceTab>("persona:placeTab", "clients");
  const [byPref, setBy] = useStored<string>("persona:groupBy", "");
  const label = accountLabel(ws);
  const accounts = ws.accounts.filter((a) => a.kind !== "project");
  const projects = ws.accounts.filter((a) => a.kind === "project");
  const plays = playsOf(ws);
  const axes = effectiveAxes(ws);
  const options = [{ id: GROUP, name: "Learned group" }, ...axes.map((a) => ({ id: a.id, name: a.name }))];
  const by = options.some((o) => o.id === byPref) ? byPref : accounts.some((a) => a.group) || !axes.length ? GROUP : axes[0].id;
  const tabs = [
    { id: "clients", label: `${label}s`, count: accounts.length, dot: accounts.some((a) => isFlash(`account:${a.slug}`)) },
    { id: "projects", label: "Projects", count: projects.length, dot: projects.some((a) => isFlash(`account:${a.slug}`)) },
    { id: "plays", label: "Plays", count: plays.length },
  ];
  const tab = tabs.some((t) => t.id === pref) ? pref : "clients";
  const tile = (a: Account) => <Tile key={a.slug} t={accountTile(ws, a)} flash={isFlash(`account:${a.slug}`)} onOpen={() => openKey(`account:${a.slug}`)} />;
  return (
    <Drawer title={`${label}s & projects`} onClose={close}>
      <Tabs tabs={tabs} value={tab} onChange={(id) => setTab(id as PlaceTab)} label={`${label}s and projects`} />
      {tab === "clients" && (
        <>
          {suggestion && <button className="suggest-row" onClick={() => openKey("grouping")}><span>Grouping</span><span className="badge new">New</span></button>}
          {accounts.length > 0 && (
            <label className="groupby-row"><span>Group by</span>
              <select className="groupby" value={by} onChange={(e) => setBy(e.target.value)} aria-label="Group by">
                {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
          )}
          {accounts.length ? bucketAccounts(accounts, by).map((b) => (
            <Shelf key={b.label} title={b.label} count={b.accounts.length}>{b.accounts.map(tile)}</Shelf>
          )) : <p className="tile-empty">No {label.toLowerCase()}s yet</p>}
        </>
      )}
      {tab === "projects" && <Grid label="Projects" limit={100} empty="No projects yet">{projects.map(tile)}</Grid>}
      {tab === "plays" && <PlaysList ws={ws} isFlash={isFlash} openKey={openKey} />}
    </Drawer>
  );
}

export function TeamSheet({ ws, openKey, isFlash, close }: { ws: Workspace; openKey: Open; isFlash: Flash; close: () => void }) {
  return (
    <Drawer title="Team" onClose={close}>
      <p className="sheet-note">Everyone has their own link and private lessons. Team lessons, the playbook and Systems are shared.</p>
      <Grid label="People" limit={100} after={<AddTile label="Invite" onClick={() => openKey("invite")} />}>
        {ws.members.map((m) => <Tile key={m.id} t={memberTile(ws, m)} flash={isFlash(`member:${m.id}`)} onOpen={() => openKey(`member:${m.id}`)} />)}
      </Grid>
    </Drawer>
  );
}

// ---------- a System idea (from To review) ----------

export function IdeaDrawer({ idea, send, toast, close }: { idea: Idea; send: Send; toast: (t: string) => void; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const ask = `Make my ${idea.label.toLowerCase()} work a Persona System (task type ${idea.task_type}). Follow persona-build-system: call system (what "inputs") first.`;
  const build = async () => {
    try { await navigator.clipboard.writeText(ask); toast("Copied ✓ Paste it in your AI"); }
    catch { prompt("Copy this into your AI:", ask); }
  };
  const skip = async () => {
    setBusy(true);
    if (await send({ action: "system.skip", task_type: idea.task_type })) { toast("Skipped. Persona asks again after 2 more."); close(); }
    setBusy(false);
  };
  return (
    <Drawer title="Make this a system?" onClose={close}>
      <article className="card system-card idea" data-testid="idea">
        <p className="sys-line"><b>{idea.label}</b> · {idea.reason}</p>
        <SystemExplain p={idea.preview} />
        <div className="row">
          <button className="btn primary" data-testid="idea-build" onClick={build}>Build it</button>
          <button className="btn" data-testid="idea-skip" disabled={busy} onClick={skip}>Not now</button>
        </div>
        <p className="hint">Build copies a prompt: your AI asks a few questions, then saves the System. Nothing changes until you approve it.</p>
      </article>
    </Drawer>
  );
}
