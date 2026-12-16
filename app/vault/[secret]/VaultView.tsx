"use client";
// The live vault, as one dashboard that fits a laptop screen: the last 30 days
// on top, You · Team · Accounts across, Runs along the bottom. Things are tiles
// in grids (6, then "Show all"); a tile expands in place, "Open" shows the full
// card in the side drawer. Developer controls sit behind the ⋯ menu.
// Checks for changes every 2 seconds. New things glow and pop a toast; nothing
// switches by itself.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Workspace, Item, Account, Run, Member } from "@/lib/types";
import { Card } from "./Card";
import { InviteForm, InviteDone, MemberRow, PendingCard } from "./People";
import { KITS } from "@/lib/kits";
import { OUTCOME_LABEL, POSITIVE } from "@/lib/judging";
import { bucketAccounts, GROUP } from "@/lib/grouping-shared";
import { displayName as who } from "@/lib/names-shared";
import {
  itemCard, lessonCard, exampleCard, accountCard, AxesEditor, ProposalPanel,
  effectiveAxes, fingerprints, ago, accountName, type Send, type Proposal,
} from "./cards";
import { RunDetail } from "./RunDetail";
import { MetricTile, MetricDrawer } from "./Metric";
import { evidenceLabel, outcomeTally } from "@/lib/learn";
import { last30, delta } from "@/lib/stats";
import { Grid, Shelf, Tile, AddTile, Tabs, Drawer, Toasts, useStored, type TileData, type Toast } from "./ui";
import { PromptsPanel } from "./Prompts";
import { PlaysList, PlayDetail, AccountPlay } from "./Plays";
import { playsOf, accountLabel } from "@/lib/model";
import { NoteDrawer, CaptureDrawer, type CaptureKeyView } from "./Notes";
import { PERSONA_PROMPTS } from "@/lib/prompt-library";
import { placeLabel } from "@/lib/files-shared";
import { AddFileButton, useVaultDrop, DropOverlay, SaveSheet, useSaveSheet, FileStrip, FileDrawer, FilesDrawer, filesAt, bestWork, type FilesEnv } from "./Files";
import { InboxArea, InboxDrawer, inboxCount } from "./Inbox";
import { systemTile, SystemDrawer } from "./Systems";
import { Brand } from "@/components/Brand";

export type { Send } from "./cards";

const POLL_MS = 2000;
const FLASH_MS = 4000;
const TOAST_MS = 7000;

export default function VaultView({ secret }: { secret: string }) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [storage, setStorage] = useState("redis");
  const [meta, setMeta] = useState<{ id: string; name: string; kind: string; deleteAt?: string } | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion>(null);
  const [captureKeys, setCaptureKeys] = useState<CaptureKeyView[]>([]);
  const [fileCfg, setFileCfg] = useState<{ blob: "vercel" | "database"; anthropicKey: boolean }>({ blob: "database", anthropicKey: false });
  const sheet = useSaveSheet();
  const dropping = useVaultDrop(sheet.onFiles);
  const [online, setOnline] = useState(true);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null); // what the drawer shows
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [viewerPref, setViewer] = useStored<string>("persona:viewer", "");
  const [help, setHelp] = useStored<"open" | "closed">("persona:help2", "closed");
  const seen = useRef<Map<string, string> | null>(null);
  const lastRaw = useRef("");
  const toastId = useRef(0);
  const safe = encodeURIComponent(secret);
  const api = `/api/${safe}/vault`;

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((text: string, key?: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, text, open: key ? () => setOpen(key) : undefined }]);
    setTimeout(() => dismiss(id), TOAST_MS);
  }, [dismiss]);

  // Links from the chat cards: /vault/SECRET?account=acme or ?run=r-123 open that drawer once.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const a = q.get("account"), r = q.get("run"), f = q.get("file");
    if (a) setOpen(`account:${a}`);
    else if (r) setOpen(`run:${r}`);
    else if (f) setOpen(`file:${f}`);
  }, []);

  // New data in: glow what changed, toast what's new. Never moves the view.
  const receive = useCallback((data: { ws: Workspace; storage: string; workspace?: typeof meta; suggestion?: Suggestion; captureKeys?: CaptureKeyView[]; files?: { blob: "vercel" | "database"; anthropicKey: boolean } }) => {
    const now = fingerprints(data.ws);
    if (seen.current) {
      const prev = seen.current;
      const changed = [...now].filter(([k, f]) => prev.get(k) !== f).map(([k]) => k);
      if (changed.length) {
        setFlash((s) => new Set([...s, ...changed]));
        setTimeout(() => setFlash((s) => new Set([...s].filter((k) => !changed.includes(k)))), FLASH_MS);
      }
      const added = changed.filter((k) => !prev.has(k));
      if (added.length > 3) toast(`${added.length} new`);
      else for (const k of added) toast(describe(data.ws, k), k);
    }
    seen.current = now;
    setWs(data.ws);
    setStorage(data.storage);
    setMeta(data.workspace ?? null);
    setSuggestion(data.suggestion ?? null);
    setCaptureKeys(data.captureKeys ?? []);
    if (data.files) setFileCfg(data.files);
  }, [toast]);

  useEffect(() => {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch(api, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const raw = await r.text();
        if (raw !== lastRaw.current) { lastRaw.current = raw; receive(JSON.parse(raw)); } // unchanged: don't re-render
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

  // Close an open menu when clicking anywhere else.
  useEffect(() => {
    const close = (e: MouseEvent) => document.querySelectorAll("details.menu[open]").forEach((d) => { if (!d.contains(e.target as Node)) d.removeAttribute("open"); });
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);

  const send: Send = async (body) => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) {
      alert(data.error ?? "Something went wrong. The Persona home page lists recent errors.");
      return null;
    }
    lastRaw.current = "";
    receive(data);
    return data;
  };

  if (!ws) return <main className="vault"><p className="muted">…</p></main>;
  const isFlash = (k: string) => flash.has(k);
  const active = ws.members.filter((m) => m.status === "active");
  // Default to the first real person, not the sample "teammate".
  const viewer = active.find((m) => m.id === viewerPref)?.id ?? (active.find((m) => m.id !== "teammate") ?? active[0])?.id ?? "xander";
  const fenv: FilesEnv = { ws, secret: safe, workspaceId: meta?.id ?? "main", blob: fileCfg.blob, anthropicKey: fileCfg.anthropicKey, viewer, send, openKey: setOpen, isFlash, toast, pick: sheet.onFiles };
  const p: AreaProps = { ws, send, isFlash, openKey: setOpen, suggestion, fenv };

  return (
    <main className="vault dash">
      <header className="top">
        <Brand>
          {meta && <span className="ws-name">{meta.name}</span>}
          <span className={`live-dot ${online ? "" : "off"}`} role="img" aria-label={online ? "Live" : "Reconnecting"} title={online ? "Live" : "Reconnecting"} />
        </Brand>
        <div className="actions">
          <details className="menu more">
            <summary className="btn more-btn" aria-label="More" title="More">⋯</summary>
            <div className="menu-body" onClick={closeMenu}>
              <button className="btn" onClick={() => setHelp(help === "open" ? "closed" : "open")}>How it works</button>
              <a className="btn" href={`/vault/${safe}/report`}>Monday report</a>
              <label className="viewer">
                <span>Viewing as</span>
                <select value={viewer} onChange={(e) => setViewer(e.target.value)}>
                  {active.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  {!active.length && <option value="xander">xander</option>}
                </select>
              </label>
              <p className="menu-sub">Team</p>
              <button className="btn" onClick={() => setOpen("grouping")}>Grouping</button>
              {KITS.filter((k) => k.id !== ws.config.kit).map((k) => (
                <button key={k.id} className="btn" onClick={() => confirm(`Switch to the ${k.name} kit? Its starter defaults replace the current kit's. What your team learned stays.`) && send({ action: "kit.apply", kit: k.id })}>Use {k.name}</button>
              ))}
              <p className="menu-sub">Demo</p>
              <button className="btn" onClick={() => send({ action: "demoMode", on: !ws.config.demoMode })}>
                {ws.config.demoMode ? "Hide samples" : "Show samples"}
              </button>
              <button className="btn" onClick={() => confirm("Save everything now as the demo start? \"Reset demo\" will restore exactly this.") && send({ action: "saveStart" })}>Save demo start</button>
              <button className="btn danger" onClick={() => confirm("Reset to the demo start? Anything saved since then is erased.") && send({ action: "reset" })}>Reset demo</button>
              <button className="btn danger" onClick={() => confirm("Clear ALL items, accounts and runs? (Reset demo can still bring back the demo start.)") && send({ action: "clear" })}>Clear all</button>
              <p className="menu-sub">Files</p>
              <AddFileButton onFiles={(l) => sheet.onFiles(l)} label="Save file" />
              <button className="btn" onClick={() => setOpen("files")} data-testid="files-link">Files · {(ws.files ?? []).length}</button>
              <button className="btn" onClick={() => setOpen("inbox")}>Inbox · {inboxCount(ws)}</button>
              {fileCfg.anthropicKey && (
                <button className="btn" onClick={() => send({ action: "aiFiling", on: ws.config.aiFiling === false })} title="Uses API credits">
                  {ws.config.aiFiling !== false ? "AI filing: on" : "AI filing: off"}
                </button>
              )}
              <p className="menu-sub">Export</p>
              <a className="btn" href={`${api}?download=1`}>Everything (JSON)</a>
              <a className="btn" href={`${api}?format=zip`}>Markdown (zip)</a>
              <a className="btn" href={`${api}?format=csv`}>Accounts (CSV)</a>
              <label className="btn">Import JSON…
                <input type="file" accept=".json,application/json" hidden onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  let data: unknown;
                  try { data = JSON.parse(await f.text()); } catch { return alert("That file isn't valid JSON."); }
                  if (confirm("Import replaces EVERYTHING in the vault with this file. Export first if you want a backup. Continue?")) send({ action: "import", ws: data });
                }} />
              </label>
              <a className="btn" href={`/admin/${safe}`}>Workspaces</a>
              <a className="btn" href={`/capture/${safe}?user=${encodeURIComponent(viewer)}`}>Capture setup</a>
            </div>
          </details>
        </div>
      </header>

      {storage !== "redis" && <div className="warn">No database · memory only</div>}
      {help === "open" && <HowItWorks ws={ws} viewer={viewer} close={() => setHelp("closed")} />}
      <Last30 ws={ws} isFlash={isFlash} openKey={setOpen} />
      <InboxArea env={fenv} />

      <div className="board">
        <YouArea {...p} viewer={viewer} secret={safe} toast={toast} />
        <TeamArea {...p} viewer={viewer} toast={toast} />
        <AccountsArea {...p} />
      </div>
      <RunsArea {...p} />
      <DropOverlay on={dropping} />
      {sheet.files && <SaveSheet env={fenv} files={sheet.files} preset={sheet.preset} close={sheet.close} />}

      {open && <DrawerFor k={open} ws={ws} send={send} isFlash={isFlash} api={api} secretPath={safe} openKey={setOpen} close={() => setOpen(null)} viewer={viewer} captureKeys={captureKeys} toast={toast} fenv={fenv} suggestion={suggestion} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </main>
  );
}

type Suggestion = { key: string; explanation: string; groups: { label: string; accounts: string[] }[] } | null;
type AreaProps = { ws: Workspace; send: Send; isFlash: (k: string) => boolean; openKey: (k: string) => void; suggestion?: Suggestion; fenv: FilesEnv };

// ---------- last 30 days ----------

function Last30({ ws, isFlash, openKey }: { ws: Workspace; isFlash: (k: string) => boolean; openKey: (k: string) => void }) {
  const stats = last30(ws);
  return (
    <section className="last30" aria-label="Last 30 days">
      <MetricTile ws={ws} open={() => openKey("metric")} flash={isFlash("stat:corrections")} />
      <details className="more-stats">
        <summary>30 days</summary>
      <ul>
        {stats.map((s) => (
          <li key={s.id} className={`stat ${isFlash(`stat:${s.id}`) ? "flash" : ""}`} data-stat={s.id} title={delta(s)}>
            <span className="stat-label">{s.label}</span>
            <span className="stat-value">{s.value.toLocaleString()}</span>
            <span className="stat-sub">{s.sub ?? delta(s)}</span>
          </li>
        ))}
      </ul>
      </details>
    </section>
  );
}

// A menu closes once you pick something in it.
const closeMenu = (e: React.MouseEvent<HTMLElement>) => {
  if ((e.target as HTMLElement).closest("button, a")) e.currentTarget.closest("details")?.removeAttribute("open");
};

// ---------- how it works ----------

function HowItWorks({ ws, viewer, close }: { ws: Workspace; viewer: string; close: () => void }) {
  const others = ws.members.filter((m) => m.status === "active" && m.id !== viewer).map((m) => m.name);
  const sample = ws.members.some((m) => m.id === "teammate" && m.status === "active");
  return (
    <section className="how" aria-label="How Persona works">
      <ol>
        <li><b>Connect.</b> Each person adds their own connector link to their AI (Claude, ChatGPT or any MCP assistant) once. Copy yours under You.</li>
        <li><b>Work as usual.</b> Ask your AI to write anything. It pulls your voice, the playbook, the client and the lessons from here first. Each pull shows up in Runs.</li>
        <li><b>It learns.</b> Correct it and it saves a lesson. Tell it how a pitch went and Persona learns which lessons work for which accounts.</li>
      </ol>
      <p className="who-note">
        <b>{sample ? "Who's \"teammate\"?" : `Who's ${others.length ? others.join(", ") : "on the team"}?`}</b>{" "}
        {sample
          ? "A sample second person, to show that personal lessons stay private while team ones are shared (each can use a different AI). Swap in real people under Team → People."
          : "Everyone on the team has their own link and private lessons; team lessons and the playbook are shared. Manage people under Team → People."}
        {" "}No API credits: the thinking happens in the AI you already pay for.
      </p>
      <button className="btn" onClick={close}>Got it</button>
    </section>
  );
}

// ---------- You ----------

function YouArea({ ws, isFlash, openKey, viewer, secret, toast, fenv }: AreaProps & { viewer: string; secret: string; toast: (t: string) => void }) {
  const mine = ws.items.filter((i) => i.scope === "me" && i.owner === viewer && i.status !== "pending");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const link = `${origin}/api/${secret}/${viewer}/mcp`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast("Link copied ✓"); }
    catch { prompt("Copy this connector link:", link); }
  };
  const tiles = (list: Item[]) => list.map((i) => <Tile key={i.id} t={itemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />);
  const profile = mine.filter((i) => i.type === "profile_section" || i.type === "skill");
  const lessons = mine.filter((i) => i.type === "lesson").reverse();
  const prompts = mine.filter((i) => i.type === "prompt");
  const systems = mine.filter((i) => i.type === "built_system" && i.system);
  return (
    <section className="area you">
      <div className="area-head">
        <h2>You <span className="as">{who(ws, viewer)}</span></h2>
        <details className="menu">
          <summary className="btn small icon" aria-label="Your settings" title="Your settings">⚙</summary>
          <div className="menu-body" onClick={closeMenu}>
            <button className="btn" onClick={copy}>Copy my link</button>
            <a className="btn" href={`/start/${secret}?user=${viewer}`}>Teach my style</a>
            <button className="btn" onClick={() => openKey("capture")}>Capture keys</button>
          </div>
        </details>
      </div>
      <div className="area-body">
        <Shelf title="Voice" count={profile.length} empty={<a className="btn small" href={`/start/${secret}?user=${viewer}`}>Teach my style</a>}>
          {tiles(profile)}
        </Shelf>
        <Shelf title="Lessons" count={lessons.length} empty="None yet">
          {tiles(lessons)}
        </Shelf>
        {systems.length > 0 && <Shelf title="Systems" count={systems.length}>{systems.map((i) => <Tile key={i.id} t={systemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />)}</Shelf>}
        {prompts.length > 0 && <Shelf title="Prompts" count={prompts.length}>{tiles(prompts)}</Shelf>}
        <FileStrip title="Files" files={filesAt(ws, "me", { owner: viewer })} env={fenv} add="me" empty="None yet" />
      </div>
    </section>
  );
}

// ---------- Team ----------

type TeamTab = "playbook" | "systems" | "plays" | "lessons" | "examples" | "files" | "prompts" | "people";
const TEAM_TABS: TeamTab[] = ["playbook", "systems", "plays", "lessons", "examples", "files", "prompts", "people"];
const EMPTY: Record<string, string> = {
  playbook: "No playbook yet",
  systems: "No Systems yet",
  plays: "No plays yet",
  lessons: "No team lessons yet",
  examples: "No examples yet",
  prompts: "No prompts yet",
};

function TeamArea({ ws, isFlash, openKey, send, viewer, toast, fenv }: AreaProps & { viewer: string; toast: (t: string) => void }) {
  const [tabPref, setTab] = useStored<TeamTab>("persona:teamTab", "playbook");
  const tab = TEAM_TABS.includes(tabPref) ? tabPref : "playbook";
  const team = ws.items.filter((i) => i.scope === "team");
  const lists: Record<Exclude<TeamTab, "people" | "files">, Item[]> = {
    playbook: team.filter((i) => ["profile_section", "skill", "system"].includes(i.type)),
    systems: ws.items.filter((i) => i.type === "built_system" && i.system && i.scope !== "me"),
    plays: playsOf(ws),
    lessons: ws.items.filter((i) => i.type === "lesson" && i.scope !== "me" && i.status !== "pending").reverse(),
    examples: ws.items.filter((i) => i.type === "example").reverse(),
    prompts: ws.items.filter((i) => i.type === "prompt" && (i.scope === "team" || i.owner === viewer)),
  };
  const tabs = TEAM_TABS.map((id) => {
    const teamFiles = (ws.files ?? []).filter((f) => f.status === "filed" && ["best", "design", "playbook"].includes(f.destination) || (f.status === "filed" && f.best_candidate));
    const keys = id === "people" ? ws.members.map((m) => `member:${m.id}`)
      : id === "files" ? teamFiles.map((f) => `file:${f.id}`)
      : lists[id].map((i) => `item:${i.id}`);
    const label = id[0].toUpperCase() + id.slice(1);
    const count = id === "people" ? ws.members.filter((m) => m.status === "active").length
      : id === "prompts" ? keys.length + PERSONA_PROMPTS.length
      : keys.length;
    return { id, label, count, dot: keys.some(isFlash) };
  });
  const cur = tabs.find((t) => t.id === tab)!;

  return (
    <section className="area team">
      <div className="area-head">
        <h2>Team</h2>
        <label className={`team-pick ${tabs.some((t) => t.dot && t.id !== tab) ? "hot" : ""}`}>
          <span className="sr-only">Section</span>
          <select value={tab} onChange={(e) => setTab(e.target.value as TeamTab)} aria-label="Team section" data-count={cur.count}>
            {tabs.map((t) => <option key={t.id} value={t.id}>{t.label}{t.count ? ` · ${t.count}` : ""}{t.dot && t.id !== tab ? " •" : ""}</option>)}
          </select>
        </label>
      </div>
      <div className="area-body">
        {tab === "people" ? (
          <Grid label="People" after={<AddTile label="Invite" onClick={() => openKey("invite")} />}>
            {ws.members.map((m) => <Tile key={m.id} t={memberTile(ws, m)} flash={isFlash(`member:${m.id}`)} onOpen={() => openKey(`member:${m.id}`)} />)}
          </Grid>
        ) : tab === "files" ? (
          <div className="files-panel">
            <FileStrip title="Best work" files={bestWork(ws)} env={fenv} add="best" empty="None yet" />
            <FileStrip title="Design" files={filesAt(ws, "design")} env={fenv} empty="None yet" />
            <FileStrip title="Playbook" files={filesAt(ws, "playbook")} env={fenv} empty="None yet" />
          </div>
        ) : tab === "systems" ? (
          <Grid label="Systems" empty={EMPTY.systems}>{lists.systems.map((i) => <Tile key={i.id} t={systemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />)}</Grid>
        ) : tab === "plays" ? (
          <PlaysList ws={ws} isFlash={isFlash} openKey={openKey} />
        ) : tab === "prompts" ? (
          <PromptsPanel ws={ws} viewer={viewer} viewerName={who(ws, viewer)} send={send} isFlash={isFlash} openKey={openKey} toast={toast} />
        ) : (
          <Grid label={tab} empty={EMPTY[tab]}>
            {lists[tab].map((i) => <Tile key={i.id} t={itemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />)}
          </Grid>
        )}
      </div>
    </section>
  );
}

// ---------- Accounts ----------

function AccountsArea({ ws, isFlash, openKey, suggestion }: AreaProps) {
  const axes = effectiveAxes(ws);
  const [kindPref, setKind] = useStored<"account" | "project">("persona:placeKind", "account");
  const projects = ws.accounts.filter((a) => a.kind === "project");
  const kind = projects.length ? kindPref : "account";
  const accounts = ws.accounts.filter((a) => a.kind !== "project");
  const hasGroups = accounts.some((a) => a.group);
  const [byPref, setBy] = useStored<string>("persona:groupBy", "");
  const options = [{ id: GROUP, name: "Learned group" }, ...axes.map((a) => ({ id: a.id, name: a.name }))];
  const by = options.some((o) => o.id === byPref) ? byPref : hasGroups || !axes.length ? GROUP : axes[0].id;
  const buckets = bucketAccounts(accounts, by);

  return (
    <section className="area accounts">
      <div className="area-head">
        {projects.length ? (
          <label className="team-pick kind-pick">
            <span className="sr-only">Accounts or projects</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as "account" | "project")} aria-label="Accounts · Projects">
              <option value="account">{accountLabel(ws)}s · {accounts.length}</option>
              <option value="project">Projects · {projects.length}</option>
            </select>
          </label>
        ) : <h2>{accountLabel(ws)}s <span className="count">{accounts.length}</span></h2>}
        {kind === "account" && accounts.length > 0 && (
          <select className="groupby" value={by} onChange={(e) => setBy(e.target.value)} aria-label="Group by">
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </div>
      {kind === "project" ? (
        <div className="area-body">
          <Grid label="Projects" empty="No projects yet">
            {projects.map((a) => <Tile key={a.slug} t={accountTile(ws, a)} flash={isFlash(`account:${a.slug}`)} onOpen={() => openKey(`account:${a.slug}`)} />)}
          </Grid>
        </div>
      ) : (
      <div className="area-body">
        {suggestion && (
          <button className="suggest-row" onClick={() => openKey("grouping")}>
            <span>Grouping</span><span className="badge new">New</span>
          </button>
        )}
        {ws.accounts.length ? buckets.map((b) => (
          <Shelf key={b.label} title={b.label} count={b.accounts.length}>
            {b.accounts.map((a) => <Tile key={a.slug} t={accountTile(ws, a)} flash={isFlash(`account:${a.slug}`)} onOpen={() => openKey(`account:${a.slug}`)} />)}
          </Shelf>
        )) : <p className="tile-empty">No accounts yet</p>}
      </div>
      )}
    </section>
  );
}

// ---------- Runs ----------

function RunsArea({ ws, isFlash, openKey }: AreaProps) {
  const runs = [...ws.runs].reverse();
  return (
    <section className="area runs">
      <Shelf title="Runs" count={runs.length} wide empty="No runs yet">
        {runs.map((r) => <Tile key={r.id} t={runTile(ws, r)} flash={isFlash(`run:${r.id}`)} onOpen={() => openKey(`run:${r.id}`)} />)}
      </Shelf>
    </section>
  );
}

// ---------- the drawer ----------

function DrawerFor({ k, ws, send, isFlash, api, secretPath, openKey, close, viewer, captureKeys, toast, fenv, suggestion }: {
  k: string; ws: Workspace; send: Send; isFlash: (k: string) => boolean; api: string; secretPath: string; openKey: (k: string) => void; close: () => void;
  viewer: string; captureKeys: CaptureKeyView[]; toast: (t: string) => void; fenv: FilesEnv; suggestion?: Suggestion;
}) {
  const colon = k.indexOf(":");
  const kind = colon < 0 ? k : k.slice(0, colon);
  const id = k.slice(colon + 1);
  const flash = isFlash(k);

  if (k === "invite") return <InviteDrawer ws={ws} send={send} secretPath={secretPath} close={close} />;
  if (k === "capture") return <CaptureDrawer keys={captureKeys} viewer={viewer} viewerName={who(ws, viewer)} secret={secretPath} send={send} close={close} toast={toast} />;
  if (kind === "note") {
    const n = ws.notes?.find((x) => x.id === id);
    return n ? <NoteDrawer ws={ws} n={n} send={send} openKey={openKey} close={close} isFlash={isFlash} /> : <Gone close={close} />;
  }
  if (kind === "file") {
    const f = ws.files?.find((x) => x.id === id);
    return f ? <FileDrawer key={k} env={fenv} f={f} close={close} /> : <Gone close={close} />;
  }
  if (k === "inbox") return <InboxDrawer env={fenv} close={close} />;
  if (k === "files") return <FilesDrawer env={fenv} close={close} />;
  if (k === "metric") return <MetricDrawer ws={ws} close={close} openKey={openKey} />;
  if (k === "grouping") return <Drawer title="Grouping" onClose={close}><GroupingSettings ws={ws} send={send} suggestion={suggestion} openKey={openKey} /></Drawer>;

  if (kind === "item") {
    const i = ws.items.find((x) => x.id === id);
    if (!i) return <Gone close={close} />;
    if (i.type === "play" && i.play) return <Drawer title="Play" onClose={close}><PlayDetail key={k} ws={ws} p={i} send={send} flash={flash} openKey={openKey} isFlash={isFlash} /></Drawer>;
    if (i.type === "built_system" && i.system) return <SystemDrawer key={k} ws={ws} i={i} api={api} send={send} toast={toast} close={close} flash={flash} />;
    const title = i.status === "pending" ? "Inbox" : i.type === "lesson" ? "Lesson" : i.type === "example" ? "Example" : i.scope === "me" ? `${who(ws, i.owner)}'s profile` : "Team playbook";
    const c = i.status === "pending" ? null : i.type === "lesson" ? lessonCard(ws, i, send) : i.type === "example" ? exampleCard(ws, i, send) : itemCard(ws, i, send);
    return (
      <Drawer title={title} onClose={close}>
        {c ? <Card key={k} c={c} flash={flash} /> : <PendingCard key={k} ws={ws} l={i} send={send} flash={flash} />}
      </Drawer>
    );
  }
  if (kind === "account") {
    const a = ws.accounts.find((x) => x.slug === id);
    if (!a) return <Gone close={close} />;
    const lessons = ws.items.filter((i) => i.type === "lesson" && i.status !== "pending" && (i.scope === `account:${a.slug}` || i.account === a.slug));
    const examples = ws.items.filter((i) => i.type === "example" && i.account === a.slug);
    const runs = ws.runs.filter((r) => r.account === a.slug).reverse();
    const toProject = a.kind !== "project";
    const move = async () => {
      const signals = Object.values(a.signals ?? {}).filter((v) => v?.trim()).length;
      if (toProject && (signals || a.group) && !confirm(`Move ${a.name} to Projects? It drops ${signals} signal${signals === 1 ? "" : "s"}${a.group ? ` and the "${a.group}" play` : ""}. Files, lessons and examples stay.`)) return;
      if (await send({ action: "account.kind", slug: a.slug, kind: toProject ? "project" : "account" })) toast(toProject ? "Moved to Projects ✓" : "Moved to Accounts ✓");
    };
    return (
      <Drawer title={a.name} onClose={close}>
        <details className="menu drawer-more">
          <summary className="btn icon" aria-label="More" title="More">⋯</summary>
          <div className="menu-body" onClick={closeMenu}>
            <button className="btn" onClick={move} data-testid="move-kind">{toProject ? "Move to Projects" : "Move to Accounts"}</button>
          </div>
        </details>
        <Card key={k} c={accountCard(ws, a, effectiveAxes(ws), send)} flash={flash} />
        {a.kind !== "project" && <AccountPlay ws={ws} a={a} openKey={openKey} />}
        {filesAt(ws, `account:${a.slug}`, { role: "research" }).length > 0 && <FileStrip title="Brief files (research)" files={filesAt(ws, `account:${a.slug}`, { role: "research" })} env={fenv} />}
        <FileStrip title="Files" files={filesAt(ws, `account:${a.slug}`, { role: "deliverable" })} env={fenv} add={`account:${a.slug}`} empty={<>Proposals, decks and notes for {a.name}. Drag a file anywhere: if its name or text mentions {a.name}, it lands here.</>} />
        {lessons.length > 0 && <h3>Lessons for this {a.kind === "project" ? "project" : "account"}</h3>}
        {lessons.map((l) => <Card key={l.id} c={lessonCard(ws, l, send)} flash={isFlash(`item:${l.id}`)} />)}
        {examples.length > 0 && <h3>Examples</h3>}
        {examples.map((e) => <Card key={e.id} c={exampleCard(ws, e, send)} flash={isFlash(`item:${e.id}`)} />)}
        {runs.length > 0 && <h3>Runs</h3>}
        <div className="drawer-tiles">{runs.map((r) => <Tile key={r.id} direct t={runTile(ws, r)} flash={false} onOpen={() => openKey(`run:${r.id}`)} />)}</div>
      </Drawer>
    );
  }
  if (kind === "run") {
    const r = ws.runs.find((x) => x.id === id);
    if (!r) return <Gone close={close} />;
    return <Drawer title="Run" onClose={close}><RunDetail key={k} ws={ws} r={r} send={send} flash={flash} openKey={openKey} toast={toast} /></Drawer>;
  }
  if (kind === "member") {
    const m = ws.members.find((x) => x.id === id);
    if (!m) return <Gone close={close} />;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return (
      <Drawer title={m.name} onClose={close}>
        <MemberRow key={k} ws={ws} m={m} send={send} api={api} />
        {m.status === "active" && (
          <div className="links">
            <p>Connector<br /><code>{origin}/api/{secretPath}/{m.id}/mcp</code></p>
            <p><a href={`/start/${secretPath}?user=${m.id}`}>Onboarding →</a></p>
          </div>
        )}
      </Drawer>
    );
  }
  return <Gone close={close} />;
}

function Gone({ close }: { close: () => void }) {
  return <Drawer title="Gone" onClose={close}><p className="empty">Deleted</p></Drawer>;
}

function InviteDrawer({ ws, send, secretPath, close }: { ws: Workspace; send: Send; secretPath: string; close: () => void }) {
  const [done, setDone] = useState<string | null>(null);
  return (
    <Drawer title="Invite a member" onClose={close}>
      {done ? <InviteDone id={done} name={who(ws, done)} secretPath={secretPath} done={close} /> : <InviteForm ws={ws} send={send} done={setDone} cancel={close} />}
    </Drawer>
  );
}

function GroupingSettings({ ws, send, suggestion }: { ws: Workspace; send: Send; suggestion?: Suggestion; openKey?: (k: string) => void }) {
  const axes = effectiveAxes(ws);
  const [proposal, setProposal] = useState<Proposal | undefined>(undefined);
  const groups = [...new Set(ws.accounts.map((a) => a.group).filter(Boolean))] as string[];
  const propose = async () => {
    const r = await send({ action: "groups.propose" });
    setProposal((r?.proposal as Proposal) ?? null);
  };
  return (
    <div className="settings">
      {suggestion && (
        <div className="suggest" role="status" title={suggestion.explanation}>
          <ul className="plain">{suggestion.groups.map((g) => <li key={g.label}><b>{g.label}</b> · {g.accounts.length}</li>)}</ul>
          <div className="row">
            <button className="btn primary" onClick={() => send({ action: "groups.apply", groups: suggestion.groups })}>Confirm</button>
            <button className="btn" onClick={() => send({ action: "groups.dismiss", key: suggestion.key })}>Reject</button>
          </div>
        </div>
      )}
      <h3>Axes</h3>
      <AxesEditor axes={axes} send={send} />
      <h3>Groups</h3>
      <div><button className="btn" onClick={propose}>Propose</button></div>
      {proposal === null && <p className="hint">Not enough signals yet</p>}
      {proposal && <ProposalPanel p={proposal} ws={ws} send={send} done={() => setProposal(undefined)} />}
      {groups.length > 0 && (
        <>
          <div className="chips">
            {groups.map((g) => (
              <button key={g} className="chip" onClick={() => { const to = prompt(`Rename group "${g}" to:`, g); if (to && to !== g) send({ action: "group.rename", from: g, to }); }}>{g} ✎</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ---------- tiles ----------
// Titles only; details on tap. Status is a badge only for Pending (yellow), else an icon.

function itemTile(ws: Workspace, i: Item): TileData {
  const badges = i.status === "pending"
    ? [{ text: "Pending", tone: "new" as const }, ...(i.conflict ? [{ text: "⚠", tone: "type" as const }] : [])]
    : i.status === "trial" ? [{ text: "◐", tone: "type" as const }]
    : i.readOnly ? [{ text: "ref", tone: "type" as const, label: "Reference: now a System" }] : [];
  return { key: `item:${i.id}`, title: i.title, badges };
}

// "won 2 · lost 1" for lessons and examples (shown in their detail).
export function tallyText(ws: Workspace, i: Item) {
  const t = outcomeTally(ws, i.id);
  return [t.won ? `won ${t.won}` : "", t.lost ? `lost ${t.lost}` : ""].filter(Boolean).join(" · ");
}

function accountTile(ws: Workspace, a: Account): TileData {
  return { key: `account:${a.slug}`, title: a.name, badges: a.sample ? [{ text: "sample", tone: "sample" as const }] : [] };
}

const OUTCOME_ICON: Record<string, string> = { won: "✓", meeting: "●", replied: "↩", lost: "✕", no_response: "–" };
function runTile(ws: Workspace, r: Run): TileData {
  return {
    key: `run:${r.id}`, title: r.task,
    badges: r.outcome ? [{ text: OUTCOME_ICON[r.outcome] ?? "·", tone: POSITIVE.includes(r.outcome) ? ("team" as const) : ("me" as const), label: OUTCOME_LABEL[r.outcome] }] : [],
  };
}

function memberTile(ws: Workspace, m: Member): TileData {
  return { key: `member:${m.id}`, title: m.name, badges: m.status === "left" ? [{ text: "left", tone: "warm" as const }] : [] };
}

// The toast line for something that just appeared: at most 3 words of our own,
// then the thing's own name.
function describe(ws: Workspace, k: string): string {
  const id = k.slice(k.indexOf(":") + 1);
  const q = (t: string, n = 60) => `“${t.length > n ? `${t.slice(0, n - 1)}…` : t}”`;
  if (k.startsWith("item:")) {
    const i = ws.items.find((x) => x.id === id);
    if (!i) return "Vault updated";
    if (i.status === "pending") return `Inbox · ${q(i.title)}`;
    if (i.type === "lesson") return `New lesson · ${i.scope === "me" ? "Me" : "Team"} · ${q(i.title)}`;
    if (i.type === "example") return `New example · ${q(i.title)}`;
    if (i.type === "built_system") return `System · ${q(i.title)} v${i.system?.version ?? 1}`;
    return `Saved · ${q(i.title)}`;
  }
  if (k.startsWith("account:")) return `New account · ${accountName(ws, id)}`;
  if (k.startsWith("run:")) {
    const r = ws.runs.find((x) => x.id === id);
    return r ? `New run · ${q(r.task)}` : "New run";
  }
  if (k.startsWith("member:")) return `New member · ${who(ws, id)}`;
  if (k.startsWith("file:")) {
    const f = ws.files?.find((x) => x.id === id);
    if (!f) return "New file";
    return f.status === "holding" ? `Inbox · ${f.filename}` : `${f.filename} → ${placeLabel(ws, f)}${f.auto ? " · Auto" : ""}`;
  }
  if (k.startsWith("note:")) {
    const n = ws.notes?.find((x) => x.id === id);
    return n ? `New note · ${q(n.text)}` : "New note";
  }
  return "Vault updated";
}
