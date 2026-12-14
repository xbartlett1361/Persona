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
import { Suggestions } from "./Suggestions";
import { shown, evidenceLabel, suggestions, outcomeTally } from "@/lib/learn";
import { lessonFlags } from "@/lib/judging";
import { last30, delta } from "@/lib/stats";
import { Grid, Shelf, Tile, AddTile, Tabs, Drawer, Toasts, useStored, type TileData, type Toast } from "./ui";
import { PromptsPanel } from "./Prompts";
import { NotesInbox, NoteDrawer, CaptureDrawer, type CaptureKeyView } from "./Notes";
import { PERSONA_PROMPTS } from "@/lib/prompt-library";
import { placeLabel } from "@/lib/files-shared";
import { AddFileButton, useVaultDrop, DropOverlay, SaveSheet, useSaveSheet, FileStrip, HoldingList, FileDrawer, filesAt, bestWork, type FilesEnv } from "./Files";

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
  const [help, setHelp] = useStored<"open" | "closed">("persona:help", "open");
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
      if (added.length > 3) toast(`Vault updated: ${added.length} new things`);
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

  if (!ws) return <main className="vault"><p className="muted">Loading vault…</p></main>;
  const isFlash = (k: string) => flash.has(k);
  const active = ws.members.filter((m) => m.status === "active");
  // Default to the first real person, not the sample "teammate".
  const viewer = active.find((m) => m.id === viewerPref)?.id ?? (active.find((m) => m.id !== "teammate") ?? active[0])?.id ?? "xander";
  const fenv: FilesEnv = { ws, secret: safe, workspaceId: meta?.id ?? "main", blob: fileCfg.blob, anthropicKey: fileCfg.anthropicKey, viewer, send, openKey: setOpen, isFlash, toast, pick: sheet.onFiles };
  const p: AreaProps = { ws, send, isFlash, openKey: setOpen, suggestion, fenv };

  return (
    <main className="vault dash">
      <header className="top">
        <div className="brand">
          Persona
          {meta && <a className="ws-name" href={`/admin/${safe}`} title="Active workspace: every connector link uses it. Switch on the admin page.">{meta.name}</a>}
          <span className={`live ${online ? "" : "off"}`}>{online ? "Live" : "Reconnecting…"}</span>
        </div>
        <div className="actions">
          <button className={`btn ${help === "open" ? "on" : ""}`} onClick={() => setHelp(help === "open" ? "closed" : "open")}>How it works</button>
          <details className="menu more">
            <summary className="btn more-btn" aria-label="More: viewing as, demo, export" title="Viewing as, demo, export">⋯</summary>
            <div className="menu-body">
              <label className="viewer" title="Changes only the You column and the connector link below it">
                <span>Viewing as</span>
                <select value={viewer} onChange={(e) => setViewer(e.target.value)}>
                  {active.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  {!active.length && <option value="xander">xander</option>}
                </select>
              </label>
              <p className="menu-sub">Demo</p>
              <p className="hint">Sample data is <b>{ws.config.demoMode ? "visible to the AI" : "hidden from the AI"}</b>.</p>
              <button className="btn" onClick={() => send({ action: "demoMode", on: !ws.config.demoMode })}>
                {ws.config.demoMode ? "Hide sample data from the AI" : "Show sample data to the AI"}
              </button>
              <button className="btn" onClick={() => confirm("Save everything now as the demo start? \"Reset demo\" will restore exactly this.") && send({ action: "saveStart" })}>Save as demo start</button>
              <button className="btn danger" onClick={() => confirm("Reset to the demo start? Anything saved since then is erased.") && send({ action: "reset" })}>Reset demo</button>
              <button className="btn danger" onClick={() => confirm("Clear ALL items, accounts and runs? (Reset demo can still bring back the demo start.)") && send({ action: "clear" })}>Clear all</button>
              <p className="menu-sub">Files</p>
              <AddFileButton onFiles={(l) => sheet.onFiles(l)} label="Save a file…" />
              <p className="hint">{fileCfg.blob === "vercel" ? "Stored in Vercel Blob (up to 25 MB each)." : "Vercel Blob isn't connected: files up to 730 KB are kept in the database. Connect Blob in Vercel → Storage for bigger files."}</p>
              {fileCfg.anthropicKey ? (
                <button className="btn" onClick={() => send({ action: "aiFiling", on: !ws.config.aiFiling })} title="Uses API credits: Claude reads files the rules weren't sure about">
                  {ws.config.aiFiling ? "Stop classifying files with Claude (API)" : "Classify unsure files with Claude (API, paid)"}
                </button>
              ) : <p className="hint">Files the rules aren&apos;t sure about wait in the Inbox for your own AI (no API cost).</p>}
              <p className="menu-sub">Export</p>
              <a className="btn" href={`${api}?download=1`}>Everything (JSON)</a>
              <a className="btn" href={`${api}?format=zip`}>Markdown files (zip)</a>
              <a className="btn" href={`${api}?format=csv`}>Accounts for Clay (CSV)</a>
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
              <a className="btn" href={`/vault/${safe}/report`}>Monday report</a>
              <a className="btn" href={`/admin/${safe}`}>Workspaces</a>
              <a className="btn" href={`/capture/${safe}?user=${encodeURIComponent(viewer)}`}>Capture setup</a>
            </div>
          </details>
        </div>
      </header>

      {storage !== "redis" && <div className="warn">No database connected. Saves are only in memory. Add Upstash Redis in Vercel → Storage, then redeploy.</div>}
      {help === "open" && <HowItWorks ws={ws} viewer={viewer} close={() => setHelp("closed")} />}
      <Last30 ws={ws} isFlash={isFlash} openKey={setOpen} />

      <div className="board">
        <YouArea {...p} viewer={viewer} secret={safe} toast={toast} />
        <TeamArea {...p} viewer={viewer} toast={toast} />
        <AccountsArea {...p} />
      </div>
      <RunsArea {...p} />
      <DropOverlay on={dropping} />
      {sheet.files && <SaveSheet env={fenv} files={sheet.files} preset={sheet.preset} close={sheet.close} />}

      {open && <DrawerFor k={open} ws={ws} send={send} isFlash={isFlash} api={api} secretPath={safe} openKey={setOpen} close={() => setOpen(null)} viewer={viewer} captureKeys={captureKeys} toast={toast} fenv={fenv} />}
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
      <h2>Last 30 days</h2>
      <ul>
        {stats.map((s) => (
          <li key={s.id} className={`stat ${isFlash(`stat:${s.id}`) ? "flash" : ""}`} data-stat={s.id} title={delta(s)}>
            <span className="stat-label">{s.label}</span>
            <span className="stat-value">{s.value.toLocaleString()}</span>
            <span className="stat-sub">{s.sub ?? delta(s)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
    try { await navigator.clipboard.writeText(link); toast("Connector link copied. Add it as a connector (MCP server) in your AI. Teach it my style shows the steps."); }
    catch { prompt("Copy this connector link:", link); }
  };
  const tiles = (list: Item[]) => list.map((i) => <Tile key={i.id} t={itemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />);
  const profile = mine.filter((i) => i.type === "profile_section" || i.type === "skill");
  const lessons = mine.filter((i) => i.type === "lesson").reverse();
  const prompts = mine.filter((i) => i.type === "prompt");
  return (
    <section className="area you">
      <div className="area-head">
        <h2>You <span className="as">{who(ws, viewer)}</span></h2>
      </div>
      <div className="row tight">
        <button className="btn small" onClick={copy}>Copy my connector link</button>
        <a className="btn small" href={`/start/${secret}?user=${viewer}`}>Teach it my style</a>
        <button className="btn small" onClick={() => openKey("capture")}>Capture keys</button>
      </div>
      <div className="area-body">
        <Shelf title="Voice and how I work" count={profile.length} empty={<>Not set yet. Use <b>Teach it my style</b>, or tell your AI &quot;save my writing voice to Persona&quot;.</>}>
          {tiles(profile)}
        </Shelf>
        <Shelf title="Personal lessons" count={lessons.length} empty={<>Correct your AI and say &quot;save that for me&quot;. Only {who(ws, viewer)} gets these.</>}>
          {tiles(lessons)}
        </Shelf>
        <Shelf title="My go-to prompts" count={prompts.length} empty="None yet.">
          {tiles(prompts)}
        </Shelf>
        <FileStrip title="My files" files={filesAt(ws, "me", { owner: viewer })} env={fenv} add="me" empty={<>Drag a file anywhere and pick <b>Me</b>.</>} />
      </div>
    </section>
  );
}

// ---------- Team ----------

type TeamTab = "playbook" | "lessons" | "examples" | "files" | "prompts" | "people" | "inbox";
const TEAM_TABS: TeamTab[] = ["playbook", "lessons", "examples", "files", "prompts", "people", "inbox"];
const TEAM_HINT: Record<TeamTab, string> = {
  playbook: "Shared voice and skills. Persona loads the right ones for each kind of task.",
  lessons: "Rules for everyone, or for one account. Trial lessons become active after a win.",
  examples: "Approved work. Its pattern notes help similar accounts; its text stays with its client.",
  files: "Saved files: best work to match, design references, and guides the team works from. Drag a file anywhere to add one.",
  prompts: "Ready-made prompts for your AI: Persona's own, the team's, and yours. Copy one, or pick it from the connector's prompt menu.",
  people: "Each person has their own connector link and private lessons. Click someone to edit, assign accounts or offboard.",
  inbox: "Files waiting to be filed, notes you captured from LinkedIn, Gmail, any page or your Mac, and emailed lessons. Nothing reaches the AI as a rule until it's processed or approved.",
};
const EMPTY: Record<string, string> = {
  playbook: "No playbook yet. Add a starter kit, or tell your AI \"save our proposal structure for the team\".",
  lessons: "No team lessons yet. Correct your AI and say \"save that for the team\".",
  examples: "No examples yet. When you like a draft, tell your AI \"save this as an example\".",
  prompts: "No shared prompts yet.",
  inbox: "Inbox is empty.",
};

function TeamArea({ ws, isFlash, openKey, send, viewer, toast, fenv }: AreaProps & { viewer: string; toast: (t: string) => void }) {
  const [tabPref, setTab] = useStored<TeamTab>("persona:teamTab", "playbook");
  const tab = TEAM_TABS.includes(tabPref) ? tabPref : "playbook";
  const team = ws.items.filter((i) => i.scope === "team");
  const lists: Record<Exclude<TeamTab, "people" | "files">, Item[]> = {
    playbook: team.filter((i) => ["profile_section", "skill", "system"].includes(i.type)),
    lessons: ws.items.filter((i) => i.type === "lesson" && i.scope !== "me" && i.status !== "pending").reverse(),
    examples: ws.items.filter((i) => i.type === "example").reverse(),
    prompts: ws.items.filter((i) => i.type === "prompt" && (i.scope === "team" || i.owner === viewer)),
    inbox: ws.items.filter((i) => i.status === "pending" && shown(i)).reverse(),
  };
  const tabs = TEAM_TABS.map((id) => {
    const teamFiles = (ws.files ?? []).filter((f) => f.status === "filed" && ["best", "design", "playbook"].includes(f.destination) || (f.status === "filed" && f.best_candidate));
    const keys = id === "people" ? ws.members.map((m) => `member:${m.id}`)
      : id === "inbox" ? [...lists.inbox.map((i) => `item:${i.id}`), ...(ws.notes ?? []).filter((n) => n.status === "unprocessed").map((n) => `note:${n.id}`), ...(ws.files ?? []).filter((f) => f.status === "holding").map((f) => `file:${f.id}`)]
      : id === "files" ? teamFiles.map((f) => `file:${f.id}`)
      : lists[id].map((i) => `item:${i.id}`);
    const label = id[0].toUpperCase() + id.slice(1);
    const count = id === "people" ? ws.members.filter((m) => m.status === "active").length
      : id === "prompts" ? keys.length + PERSONA_PROMPTS.length
      : id === "inbox" ? keys.length + suggestions(ws, (l) => lessonFlags(ws, l)).length
      : keys.length;
    return { id, label, count, dot: keys.some(isFlash) };
  });
  const kit = KITS.find((k) => k.id === ws.config.kit)?.name;

  return (
    <section className="area team">
      <div className="area-head">
        <h2>Team</h2>
        <details className="menu">
          <summary className="btn small">Starter kit ▾</summary>
          <div className="menu-body">
            <p className="hint">Now: {kit ?? (ws.config.kit === "none" ? "none" : "not applied")}. Adding a kit keeps what you have and fills in missing sections.</p>
            {KITS.map((k) => (
              <button key={k.id} className="btn" onClick={() => send({ action: "kit.apply", kit: k.id })}>Add {k.name} kit</button>
            ))}
          </div>
        </details>
      </div>
      <Tabs tabs={tabs} value={tab} onChange={(t) => setTab(t as TeamTab)} label="Team sections" />
      <p className="hint tab-hint">{TEAM_HINT[tab]}</p>
      <div className="area-body">
        {tab === "people" ? (
          <Grid label="People" after={<AddTile label="Invite a member" onClick={() => openKey("invite")} />}>
            {ws.members.map((m) => <Tile key={m.id} t={memberTile(ws, m)} flash={isFlash(`member:${m.id}`)} onOpen={() => openKey(`member:${m.id}`)} />)}
          </Grid>
        ) : tab === "files" ? (
          <div className="files-panel">
            <FileStrip title="Best work" files={bestWork(ws)} env={fenv} add="best" empty={<>Proposals and decks the team should match. Drag one in and pick <b>Team best work</b>.</>} />
            <FileStrip title="Design" files={filesAt(ws, "design")} env={fenv} empty={<>A DESIGN.md or brand guide. It loads for PDF, deck and UI tasks.</>} />
            <FileStrip title="Playbook" files={filesAt(ws, "playbook")} env={fenv} empty={<>Guides, SOPs, systems and prompts the team works from.</>} />
          </div>
        ) : tab === "inbox" ? (
          <div className="inbox-panel">
            <HoldingList env={fenv} />
            <NotesInbox ws={ws} viewer={viewer} send={send} openKey={openKey} isFlash={isFlash} toast={toast} />
            <Suggestions ws={ws} send={send} viewer={viewer} />
            {lists.inbox.length > 0 && (
              <>
                <b className="inbox-sub">Lessons</b>
                <Grid label="inbox">
                  {lists.inbox.map((i) => <Tile key={i.id} t={itemTile(ws, i)} flash={isFlash(`item:${i.id}`)} onOpen={() => openKey(`item:${i.id}`)} />)}
                </Grid>
              </>
            )}
          </div>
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

function AccountsArea({ ws, isFlash, openKey, send, suggestion }: AreaProps) {
  const axes = effectiveAxes(ws);
  const hasGroups = ws.accounts.some((a) => a.group);
  const [byPref, setBy] = useStored<string>("persona:groupBy", "");
  const options = [{ id: GROUP, name: "Learned group" }, ...axes.map((a) => ({ id: a.id, name: a.name }))];
  const by = options.some((o) => o.id === byPref) ? byPref : hasGroups || !axes.length ? GROUP : axes[0].id;
  const buckets = bucketAccounts(ws.accounts, by);

  return (
    <section className="area accounts">
      <div className="area-head">
        <h2>Accounts <span className="count">{ws.accounts.length}</span></h2>
        <button className="btn small" onClick={() => openKey("grouping")}>Grouping settings</button>
      </div>
      <div className="groupby" role="group" aria-label="Group accounts by">
        <span className="hint">Group by</span>
        {options.map((o) => (
          <button key={o.id} className={`chip ${o.id === by ? "on" : ""}`} aria-pressed={o.id === by} onClick={() => setBy(o.id)}>{o.name}</button>
        ))}
      </div>
      {suggestion && (
        <div className="suggest" role="status">
          <p><b>Suggested grouping.</b> {suggestion.explanation} {suggestion.groups.map((g) => `${g.label} (${g.accounts.length})`).join(" · ")}. Nothing changes until you confirm.</p>
          <div className="row">
            <button className="btn small primary" onClick={() => send({ action: "groups.apply", groups: suggestion.groups })}>Confirm</button>
            <button className="btn small" onClick={() => openKey("grouping")}>Edit names</button>
            <button className="btn small" onClick={() => send({ action: "groups.dismiss", key: suggestion.key })}>Reject</button>
          </div>
        </div>
      )}
      <div className="area-body">
        {ws.accounts.length ? buckets.map((b) => (
          <Shelf key={b.label} title={b.label} count={b.accounts.length}>
            {b.accounts.map((a) => <Tile key={a.slug} t={accountTile(ws, a, by)} flash={isFlash(`account:${a.slug}`)} onOpen={() => openKey(`account:${a.slug}`)} />)}
          </Shelf>
        )) : <p className="tile-empty">No accounts yet. Ask your AI to write for a client and it saves the brief here.</p>}
      </div>
    </section>
  );
}

// ---------- Runs ----------

function RunsArea({ ws, isFlash, openKey }: AreaProps) {
  const runs = [...ws.runs].reverse();
  return (
    <section className="area runs">
      <Shelf title="Runs" count={runs.length} wide
        action={<span className="hint">Every time the AI asked Persona for context. Open one to see the Persona card: why, lessons, your 30%, and how it went.</span>}
        empty="No runs yet. Ask your AI to write something for a client.">
        {runs.map((r) => <Tile key={r.id} direct t={runTile(ws, r)} flash={isFlash(`run:${r.id}`)} onOpen={() => openKey(`run:${r.id}`)} />)}
      </Shelf>
    </section>
  );
}

// ---------- the drawer ----------

function DrawerFor({ k, ws, send, isFlash, api, secretPath, openKey, close, viewer, captureKeys, toast, fenv }: {
  k: string; ws: Workspace; send: Send; isFlash: (k: string) => boolean; api: string; secretPath: string; openKey: (k: string) => void; close: () => void;
  viewer: string; captureKeys: CaptureKeyView[]; toast: (t: string) => void; fenv: FilesEnv;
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
  if (k === "metric") return <MetricDrawer ws={ws} close={close} openKey={openKey} />;
  if (k === "grouping") return <Drawer title="Grouping settings" onClose={close}><GroupingSettings ws={ws} send={send} /></Drawer>;

  if (kind === "item") {
    const i = ws.items.find((x) => x.id === id);
    if (!i) return <Gone close={close} />;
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
    return (
      <Drawer title={a.name} onClose={close}>
        <Card key={k} c={accountCard(ws, a, effectiveAxes(ws), send)} flash={flash} />
        {filesAt(ws, `account:${a.slug}`, { role: "research" }).length > 0 && <FileStrip title="Brief files (research)" files={filesAt(ws, `account:${a.slug}`, { role: "research" })} env={fenv} />}
        <FileStrip title="Files" files={filesAt(ws, `account:${a.slug}`, { role: "deliverable" })} env={fenv} add={`account:${a.slug}`} empty={<>Proposals, decks and notes for {a.name}. Drag a file anywhere: if its name or text mentions {a.name}, it lands here.</>} />
        {lessons.length > 0 && <h3>Lessons for this account</h3>}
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
            <p className="hint">Connector link (goes in whichever AI they use):<br /><code>{origin}/api/{secretPath}/{m.id}/mcp</code></p>
            <p className="hint">Onboarding (free, runs in their own AI chat): <a href={`/start/${secretPath}?user=${m.id}`}>open their onboarding page</a></p>
          </div>
        )}
      </Drawer>
    );
  }
  return <Gone close={close} />;
}

function Gone({ close }: { close: () => void }) {
  return <Drawer title="Gone" onClose={close}><p className="empty">This was deleted.</p></Drawer>;
}

function InviteDrawer({ ws, send, secretPath, close }: { ws: Workspace; send: Send; secretPath: string; close: () => void }) {
  const [done, setDone] = useState<string | null>(null);
  return (
    <Drawer title="Invite a member" onClose={close}>
      {done ? <InviteDone id={done} name={who(ws, done)} secretPath={secretPath} done={close} /> : <InviteForm ws={ws} send={send} done={setDone} cancel={close} />}
    </Drawer>
  );
}

function GroupingSettings({ ws, send }: { ws: Workspace; send: Send }) {
  const axes = effectiveAxes(ws);
  const [proposal, setProposal] = useState<Proposal | undefined>(undefined);
  const groups = [...new Set(ws.accounts.map((a) => a.group).filter(Boolean))] as string[];
  const propose = async () => {
    const r = await send({ action: "groups.propose" });
    setProposal((r?.proposal as Proposal) ?? null);
  };
  return (
    <div className="settings">
      <h3>Axes</h3>
      <p className="hint">The questions Persona asks about every account. Accounts that answer them alike count as similar and share pattern notes. Each axis is also a Group by option.</p>
      <AxesEditor axes={axes} send={send} />
      <h3>Learned groups</h3>
      <p className="hint">Persona can suggest groups from the axes. Nothing changes until you confirm.</p>
      <div><button className="btn" onClick={propose}>Propose groupings</button></div>
      {proposal === null && <p className="hint">Not enough signals yet. Add signals to at least two accounts (or ask your AI to diagnose them).</p>}
      {proposal && <ProposalPanel p={proposal} ws={ws} send={send} done={() => setProposal(undefined)} />}
      {groups.length > 0 && (
        <>
          <p className="hint">Rename a group:</p>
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

const noSend: Send = async () => null;

function itemTile(ws: Workspace, i: Item): TileData {
  const c = i.type === "lesson" ? lessonCard(ws, i, noSend) : i.type === "example" ? exampleCard(ws, i, noSend) : itemCard(ws, i, noSend);
  const badges = i.status === "pending"
    ? [{ text: "Pending", tone: "new" as const }, ...(i.conflict ? [{ text: "conflict", tone: "type" as const }] : []), ...(c.badges ?? []).filter((b) => b.tone !== "new" && b.text !== "pending")]
    : [...(c.badges ?? []), ...tallyBadge(ws, i)];
  return {
    key: c.key, title: c.title, badges,
    snippet: i.type === "lesson" ? (i.status === "pending" ? (evidenceLabel(i.evidence) || i.body) : undefined) : i.patternNotes || i.body,
    meta: i.type === "example" ? `${who(ws, i.owner)} · ${ago(i.createdAt)}` : undefined,
  };
}

// Lessons and examples used in winning and losing runs: "won 2 · lost 1".
function tallyBadge(ws: Workspace, i: Item) {
  if (i.type !== "lesson" && i.type !== "example") return [];
  const t = outcomeTally(ws, i.id);
  const text = [t.won ? `won ${t.won}` : "", t.lost ? `lost ${t.lost}` : ""].filter(Boolean).join(" · ");
  return text ? [{ text, tone: "type" as const }] : [];
}

function accountTile(ws: Workspace, a: Account, by: string): TileData {
  const lessons = ws.items.filter((i) => i.type === "lesson" && (i.scope === `account:${a.slug}` || i.account === a.slug)).length;
  const runs = ws.runs.filter((r) => r.account === a.slug).length;
  const other = effectiveAxes(ws).find((x) => x.id !== by && a.signals?.[x.id]);
  return {
    key: `account:${a.slug}`, title: a.name, snippet: a.brief || "No brief yet.",
    badges: [
      ...(a.sample ? [{ text: "SAMPLE", tone: "sample" as const }] : []),
      ...(by !== GROUP && a.group ? [{ text: a.group, tone: "type" as const }] : []),
      ...(other ? [{ text: a.signals[other.id], tone: "client" as const }] : []),
    ].slice(0, 2),
    meta: [lessons && `${lessons} lesson${lessons > 1 ? "s" : ""}`, runs && `${runs} run${runs > 1 ? "s" : ""}`].filter(Boolean).join(" · ") || undefined,
  };
}

function runTile(ws: Workspace, r: Run): TileData {
  const acct = accountName(ws, r.account);
  return {
    key: `run:${r.id}`, title: r.task, snippet: r.diagnosis,
    badges: [
      ...(acct ? [{ text: acct, tone: "client" as const }] : []),
      r.outcome ? { text: OUTCOME_LABEL[r.outcome], tone: POSITIVE.includes(r.outcome) ? ("team" as const) : ("me" as const) } : { text: "How did it go?", tone: "type" as const },
    ],
    meta: `${who(ws, r.user)} · ${ago(r.createdAt)}`,
  };
}

function memberTile(ws: Workspace, m: Member): TileData {
  const sees = m.allAccounts ? "all accounts" : m.accounts.map((s) => accountName(ws, s)).join(", ") || "only accounts they create";
  const lessons = ws.items.filter((i) => i.type === "lesson" && i.scope === "me" && i.owner === m.id).length;
  return {
    key: `member:${m.id}`, title: m.name, snippet: `Sees ${sees}.`,
    badges: [{ text: m.role, tone: "type" }, ...(m.status === "left" ? [{ text: "left", tone: "warm" as const }] : [])],
    meta: `${lessons} private lesson${lessons === 1 ? "" : "s"}`,
  };
}

// The toast line for something that just appeared.
function describe(ws: Workspace, k: string): string {
  const id = k.slice(k.indexOf(":") + 1);
  if (k.startsWith("item:")) {
    const i = ws.items.find((x) => x.id === id);
    if (!i) return "Vault updated";
    if (i.status === "pending") return "New lesson waiting in Team → Inbox";
    if (i.type === "lesson") return `New lesson (${i.scope === "me" ? `only ${who(ws, i.owner)}` : "team"}): “${i.title.slice(0, 80)}”`;
    if (i.type === "example") return `New example: ${i.title}`;
    return `Saved “${i.title}” to ${i.scope === "me" ? `${who(ws, i.owner)}'s profile` : "the team playbook"}`;
  }
  if (k.startsWith("account:")) return `New account: ${accountName(ws, id)}`;
  if (k.startsWith("run:")) {
    const r = ws.runs.find((x) => x.id === id);
    return r ? `${who(ws, r.user)} asked Persona: “${r.task.slice(0, 70)}”` : "New run";
  }
  if (k.startsWith("member:")) return `New member: ${who(ws, id)}`;
  if (k.startsWith("file:")) {
    const f = ws.files?.find((x) => x.id === id);
    if (!f) return "New file";
    return f.status === "holding"
      ? `${f.filename} is waiting in Team → Inbox${f.suggestion ? `: suggested ${placeLabel(ws, { destination: f.suggestion.destination, role: f.suggestion.role, status: "filed" })}` : ""}`
      : `Saved ${f.filename} to ${placeLabel(ws, f)}${f.auto ? " (auto-filed)" : ""}`;
  }
  if (k.startsWith("note:")) {
    const n = ws.notes?.find((x) => x.id === id);
    return n ? `New note from ${n.app === "mac" ? "the Mac shortcut" : n.app === "browser" ? "the browser" : n.app === "gmail" ? "Gmail" : "LinkedIn"}: “${n.text.slice(0, 60)}”` : "New note";
  }
  return "Vault updated";
}
