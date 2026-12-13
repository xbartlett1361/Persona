"use client";
// The live vault: You · Team · Accounts. Checks for changes every 2 seconds;
// anything new or changed glows for a few seconds.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Workspace, Item, Account, Axis, Run, Outcome } from "@/lib/types";
import { Card, Highlighted, type CardData, type Badge } from "./Card";
import { MembersPanel, InboxPanel } from "./People";
import { DEFAULT_KIT, KITS } from "@/lib/kits";
import { lessonStats, lessonFlags, canPromote, OUTCOME_LABEL, POSITIVE } from "@/lib/judging";

const POLL_MS = 2000;
const FLASH_MS = 4000;

export type Send = (body: object) => Promise<Record<string, unknown> | null>;
type Proposal = { axes: string[]; explanation: string; groups: { label: string; accounts: string[] }[] } | null;

export default function VaultView({ secret }: { secret: string }) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [storage, setStorage] = useState("redis");
  const [online, setOnline] = useState(true);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const seen = useRef<Map<string, string> | null>(null);
  const safe = encodeURIComponent(secret);
  const api = `/api/${safe}/vault`;

  // New data in: find what's new or changed and make it glow.
  const receive = useCallback((data: { ws: Workspace; storage: string }) => {
    const now = fingerprints(data.ws);
    if (seen.current) {
      const changed = [...now].filter(([k, f]) => seen.current!.get(k) !== f).map(([k]) => k);
      if (changed.length) {
        setFlash((s) => new Set([...s, ...changed]));
        setTimeout(() => setFlash((s) => new Set([...s].filter((k) => !changed.includes(k)))), FLASH_MS);
      }
    }
    seen.current = now;
    setWs(data.ws);
    setStorage(data.storage);
  }, []);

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

  const send: Send = async (body) => {
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) {
      alert(data.error ?? "Something went wrong. The Persona home page lists recent errors.");
      return null;
    }
    receive(data);
    return data;
  };

  if (!ws) return <main className="vault"><p className="muted">Loading vault…</p></main>;
  const isFlash = (k: string) => flash.has(k);

  return (
    <main className="vault">
      <header className="top">
        <div className="brand">
          Persona <span className="muted">vault</span>
          <span className={`live ${online ? "" : "off"}`}>{online ? "Live" : "Reconnecting…"}</span>
        </div>
        <div className="actions">
          <details className="menu">
            <summary className="btn">Demo{ws.config.demoMode ? ": on" : ""}</summary>
            <div className="menu-body">
              <label className="btn toggle" title="Sample data only reaches the AI in demo mode">
                <input type="checkbox" checked={ws.config.demoMode} onChange={(e) => send({ action: "demoMode", on: e.target.checked })} /> Demo mode
              </label>
              <button className="btn" onClick={() => confirm("Save everything now as the demo start? \"Reset demo\" will restore exactly this.") && send({ action: "saveStart" })}>Save as demo start</button>
              <button className="btn danger" onClick={() => confirm("Reset to the demo start? Anything saved since then is erased.") && send({ action: "reset" })}>Reset demo</button>
              <button className="btn danger" onClick={() => confirm("Clear ALL items, accounts and runs? (Reset demo can still bring back the demo start.)") && send({ action: "clear" })}>Clear all</button>
            </div>
          </details>
          <details className="menu">
            <summary className="btn">Export / import</summary>
            <div className="menu-body">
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
            </div>
          </details>
        </div>
      </header>

      {storage !== "redis" && <div className="warn">No database connected. Saves are only in memory. Add Upstash Redis in Vercel → Storage, then redeploy.</div>}

      <div className="frame">
        <YouArea ws={ws} send={send} isFlash={isFlash} secret={safe} />
        <TeamArea ws={ws} send={send} isFlash={isFlash} api={api} secretPath={safe} />
        <AccountsArea ws={ws} send={send} isFlash={isFlash} />
      </div>
      <RunsArea ws={ws} send={send} isFlash={isFlash} />
    </main>
  );
}

type AreaProps = { ws: Workspace; send: Send; isFlash: (k: string) => boolean };

// ---------- You ----------

function YouArea({ ws, send, isFlash, secret }: AreaProps & { secret: string }) {
  const members = ws.members.filter((m) => m.status === "active").map((m) => m.id);
  if (!members.length) members.push("xander");
  const [who, setWho] = useState(members[0]);
  const mine = ws.items.filter((i) => i.scope === "me" && i.owner === who);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <section className="area">
      <h2>You</h2>
      <div className="chips">
        {members.map((m) => <button key={m} className={`chip ${m === who ? "on" : ""}`} onClick={() => setWho(m)}>{m}</button>)}
      </div>
      <p className="hint">Connector URL: <code>{origin}/api/{secret}/{who}/mcp</code></p>
      <p className="hint"><a href={`/start/${secret}?user=${who}`}>Onboarding: teach Persona from your files →</a></p>
      <Sub title="Voice and how I work" cards={mine.filter((i) => i.type === "profile_section" || i.type === "skill").map((i) => itemCard(ws, i, send))} isFlash={isFlash} />
      <Sub title="Personal lessons" cards={mine.filter((i) => i.type === "lesson").reverse().map((i) => lessonCard(ws, i, send))} isFlash={isFlash} />
      <Sub title="My go-to prompts" cards={mine.filter((i) => i.type === "prompt").map((i) => itemCard(ws, i, send))} isFlash={isFlash} />
    </section>
  );
}

// ---------- Team ----------

function TeamArea({ ws, send, isFlash, api, secretPath }: AreaProps & { api: string; secretPath: string }) {
  const team = ws.items.filter((i) => i.scope === "team");
  const playbook = team.filter((i) => ["profile_section", "skill", "system"].includes(i.type));
  const lessons = ws.items.filter((i) => i.type === "lesson" && i.scope !== "me" && i.status !== "pending").reverse();
  const examples = ws.items.filter((i) => i.type === "example").reverse();
  return (
    <section className="area">
      <h2>Team</h2>
      <div className="row">
        <span className="hint">Starter kit: {KITS.find((k) => k.id === ws.config.kit)?.name ?? (ws.config.kit === "none" ? "none" : "not applied")}</span>
        {KITS.map((k) => (
          <button key={k.id} className="btn" onClick={() => confirm(`Add the "${k.name}" kit? Sections you already have are kept; only missing ones are added.`) && send({ action: "kit.apply", kit: k.id })}>
            Add {k.name} kit
          </button>
        ))}
      </div>
      <InboxPanel ws={ws} send={send} isFlash={isFlash} />
      <MembersPanel ws={ws} send={send} api={api} secretPath={secretPath} />
      <Sub title="Playbook" cards={playbook.map((i) => itemCard(ws, i, send))} isFlash={isFlash} />
      <Sub title="Team lessons" cards={lessons.map((i) => lessonCard(ws, i, send))} isFlash={isFlash} />
      <Sub title="Best examples" cards={examples.map((i) => exampleCard(ws, i, send))} isFlash={isFlash} />
      <Sub title="Go-to prompts" cards={team.filter((i) => i.type === "prompt").map((i) => itemCard(ws, i, send))} isFlash={isFlash} />
    </section>
  );
}

// ---------- Accounts ----------

function AccountsArea({ ws, send, isFlash }: AreaProps) {
  const axes = effectiveAxes(ws);
  const [proposal, setProposal] = useState<Proposal | undefined>(undefined);
  const [editAxes, setEditAxes] = useState(false);
  const groups = [...new Set(ws.accounts.map((a) => a.group).filter(Boolean))] as string[];

  const propose = async () => {
    const r = await send({ action: "groups.propose" });
    setProposal((r?.proposal as Proposal) ?? null);
  };

  return (
    <section className="area">
      <h2>Accounts</h2>
      <div className="panel">
        <div className="panel-head">
          <b>Grouped by</b>
          <button className="link" onClick={() => setEditAxes(!editAxes)}>{editAxes ? "Done" : "Edit axes"}</button>
        </div>
        {editAxes ? <AxesEditor axes={axes} send={send} /> : <div className="chips">{axes.map((a) => <span key={a.id} className="chip static">{a.name}</span>)}</div>}
        {groups.length > 0 && (
          <div className="chips">
            {groups.map((g) => (
              <button key={g} className="chip" title="Rename group" onClick={() => { const to = prompt(`Rename group "${g}" to:`, g); if (to && to !== g) send({ action: "group.rename", from: g, to }); }}>{g} ✎</button>
            ))}
          </div>
        )}
        <button className="btn" onClick={propose}>Propose groupings</button>
        {proposal === null && <p className="hint">Not enough signals yet. Add signals to at least two accounts (or ask Claude to diagnose them).</p>}
        {proposal && <ProposalPanel p={proposal} ws={ws} send={send} done={() => setProposal(undefined)} />}
      </div>
      {ws.accounts.length ? ws.accounts.map((a) => <AccountCard key={a.slug} ws={ws} a={a} axes={axes} send={send} isFlash={isFlash} />) : <p className="empty">No accounts yet</p>}
    </section>
  );
}

function AccountCard({ ws, a, axes, send, isFlash }: AreaProps & { a: Account; axes: Axis[] }) {
  const lessons = ws.items.filter((i) => i.type === "lesson" && (i.scope === `account:${a.slug}` || i.account === a.slug));
  const c: CardData = {
    key: `account:${a.slug}`,
    title: a.name,
    body: a.brief || "(no brief yet)",
    badges: [
      ...(a.group ? [{ text: a.group, tone: "type" as const }] : []),
      ...axes.filter((x) => a.signals?.[x.id]).map((x) => ({ text: `${x.name}: ${a.signals[x.id]}`, tone: "client" as const })),
      ...(a.sample ? [{ text: "SAMPLE", tone: "sample" as const }] : []),
    ],
    meta: lessons.length ? `${lessons.length} account lesson${lessons.length > 1 ? "s" : ""}` : undefined,
    fields: [
      { name: "name", label: "Name", value: a.name },
      { name: "group", label: "Group", value: a.group ?? "" },
      ...axes.map((x) => ({ name: `signal:${x.id}`, label: `${x.name}${x.hint ? ` (${x.hint})` : ""}`, value: a.signals?.[x.id] ?? "" })),
      { name: "brief", label: "Brief", value: a.brief, multiline: true },
    ],
    onSave: async (d) => {
      const signals = { ...a.signals };
      for (const [k, v] of Object.entries(d)) if (k.startsWith("signal:")) signals[k.slice(7)] = v.trim();
      await send({ action: "account.update", slug: a.slug, patch: { name: d.name, group: d.group.trim() || undefined, brief: d.brief, signals } });
    },
    onDelete: () => send({ action: "account.delete", slug: a.slug }).then(() => undefined),
  };
  return <Card c={c} flash={isFlash(c.key)} />;
}

function AxesEditor({ axes, send }: { axes: Axis[]; send: Send }) {
  const [list, setList] = useState(axes.map((a) => ({ ...a })));
  return (
    <div className="edit">
      {list.map((a, i) => (
        <div key={i} className="row">
          <input value={a.name} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Axis name" />
          <button className="btn" onClick={() => setList(list.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <div className="row">
        <button className="btn" onClick={() => setList([...list, { id: `axis_${Date.now().toString(36)}`, name: "" }])}>Add axis</button>
        <button className="btn primary" onClick={() => send({ action: "axes.set", axes: list })}>Save axes</button>
      </div>
      <p className="hint">e.g. &quot;Practice area&quot; or &quot;Firm size&quot; for a company selling to law firms. Renaming keeps existing values.</p>
    </div>
  );
}

function ProposalPanel({ p, ws, send, done }: { p: NonNullable<Proposal>; ws: Workspace; send: Send; done: () => void }) {
  const [labels, setLabels] = useState(p.groups.map((g) => g.label));
  const name = (slug: string) => ws.accounts.find((a) => a.slug === slug)?.name ?? slug;
  return (
    <div className="proposal">
      <p><b>Suggested:</b> {p.explanation}</p>
      {p.groups.map((g, i) => (
        <div key={g.label} className="prop-group">
          <input value={labels[i]} onChange={(e) => setLabels(labels.map((l, j) => (j === i ? e.target.value : l)))} aria-label="Group name" />
          <span className="hint">{g.accounts.map(name).join(", ")}</span>
        </div>
      ))}
      <div className="row">
        <button className="btn primary" onClick={async () => { await send({ action: "groups.apply", groups: p.groups.map((g, i) => ({ label: labels[i], accounts: g.accounts })) }); done(); }}>Confirm</button>
        <button className="btn" onClick={done}>Reject</button>
      </div>
    </div>
  );
}

// ---------- cards ----------

export function Sub({ title, cards, isFlash }: { title: string; cards: CardData[]; isFlash: (k: string) => boolean }) {
  return (
    <div className="sub">
      <h3>{title}{cards.length ? <span className="count">{cards.length}</span> : null}</h3>
      {cards.length ? cards.map((c) => <Card key={c.key} c={c} flash={isFlash(c.key)} />) : <p className="empty">Nothing saved yet</p>}
    </div>
  );
}

const accountName = (ws: Workspace, slug?: string) => (slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? slug : undefined);
const sampleBadge = (x: { sample?: boolean }): Badge[] => (x.sample ? [{ text: "SAMPLE", tone: "sample" }] : []);

function itemCard(ws: Workspace, i: Item, send: Send): CardData {
  return {
    key: `item:${i.id}`,
    title: i.title,
    body: i.body,
    badges: [
      { text: i.type === "profile_section" ? (i.always ? "always" : "section") : i.type, tone: "type" },
      ...(i.tasks?.length ? [{ text: i.tasks.join(", ").replace(/_/g, " "), tone: "client" as const }] : []),
      ...(i.source === "starter-kit" ? [{ text: "starter kit", tone: "client" as const }] : []),
      ...sampleBadge(i),
    ],
    fields: [
      { name: "title", label: "Name", value: i.title },
      ...(i.type === "skill" || i.type === "system" || i.type === "prompt" ? [{ name: "tasks", label: "Task types (comma separated, empty = always)", value: (i.tasks ?? []).join(", ") }] : []),
      { name: "body", label: "Content", value: i.body, multiline: true },
    ],
    onSave: async (d) => {
      const patch: Partial<Item> = { title: d.title, body: d.body };
      if ("tasks" in d) patch.tasks = d.tasks.split(",").map((t) => t.trim().toLowerCase().replace(/\s+/g, "_")).filter(Boolean);
      await send({ action: "item.update", id: i.id, patch });
    },
    onDelete: () => send({ action: "item.delete", id: i.id }).then(() => undefined),
  };
}

export function lessonCard(ws: Workspace, l: Item, send: Send): CardData {
  const forAccount = l.scope.startsWith("account:") ? l.scope.slice(8) : l.account;
  return {
    key: `item:${l.id}`,
    title: l.title,
    badges: [
      ...(Date.now() - new Date(l.createdAt).getTime() < 86_400_000 ? [{ text: "New lesson", tone: "new" as const }] : []),
      l.scope === "me" ? { text: `Only ${l.owner}`, tone: "me" } : { text: "Team", tone: "team" },
      ...(forAccount ? [{ text: accountName(ws, forAccount)!, tone: "client" as const }] : []),
      ...(l.status !== "active" ? [{ text: l.status, tone: "warm" as const }] : []),
      ...sampleBadge(l),
    ],
    meta: `saved by ${l.owner} · ${ago(l.createdAt)}`,
    fields: [
      { name: "title", label: "Rule", value: l.title, multiline: true },
      { name: "status", label: "Status", value: l.status, options: ["active", "trial", "retired"] },
    ],
    onSave: async (d) => { await send({ action: "item.update", id: l.id, patch: { title: d.title, status: d.status } }); },
    onDelete: () => send({ action: "item.delete", id: l.id }).then(() => undefined),
    extra: <LessonJudging ws={ws} l={l} send={send} />,
  };
}

// Per-lesson results split by account group, the conflict flag, and promote.
function LessonJudging({ ws, l, send }: { ws: Workspace; l: Item; send: Send }) {
  const stats = lessonStats(ws, l.id);
  const flags = lessonFlags(ws, l);
  const promote = canPromote(ws, l);
  if (!stats.length && !promote) return null;
  const change = () => {
    const t = prompt("Rewrite the rule:", l.title);
    if (t?.trim()) send({ action: "item.update", id: l.id, patch: { title: t.trim(), flagKeptAt: new Date().toISOString() } });
  };
  return (
    <div className="judging">
      {stats.map((s) => (
        <div key={s.group} className="stat">
          <b>{s.group}</b>: used {s.runs}× · {s.judged ? `${s.wins} good, ${s.losses} bad${s.won ? `, ${s.won} won` : ""}` : "no outcomes yet"}
        </div>
      ))}
      {flags.map((f) => (
        <div key={f.group} className="flagbox">
          <p>{f.text}</p>
          <div className="row">
            <button className="btn" onClick={() => send({ action: "lesson.keep", id: l.id })}>Keep</button>
            <button className="btn" onClick={change}>Change</button>
            <button className="btn danger" onClick={() => send({ action: "item.update", id: l.id, patch: { status: "retired" } })}>Retire</button>
          </div>
        </div>
      ))}
      {promote && (
        <div className="row">
          <span className="hint">Trial lesson with a win.</span>
          <button className="btn primary" onClick={() => send({ action: "lesson.promote", id: l.id })}>Promote to active</button>
        </div>
      )}
    </div>
  );
}

// ---------- Runs ----------

const OUTCOMES: Outcome[] = ["replied", "meeting", "won", "lost", "no_response"];

function RunsArea({ ws, send, isFlash }: AreaProps) {
  const [n, setN] = useState(10);
  const runs = [...ws.runs].reverse();
  return (
    <section className="area runs">
      <h2>Runs <span className="count">{runs.length}</span></h2>
      <p className="hint">Every get_context call. Mark how it went, and correct any line of the rationale into a lesson.</p>
      {runs.length ? runs.slice(0, n).map((r) => <RunCard key={r.id} ws={ws} r={r} send={send} flash={isFlash(`run:${r.id}`)} />) : <p className="empty">No runs yet. Ask Claude to write something.</p>}
      {runs.length > n && <button className="more" onClick={() => setN(n + 10)}>Show older runs</button>}
    </section>
  );
}

function RunCard({ ws, r, send, flash }: { ws: Workspace; r: Run; send: Send; flash: boolean }) {
  const [note, setNote] = useState(r.outcomeNote ?? "");
  const acct = accountName(ws, r.account);
  const lines: { label: string; text: string }[] = [
    { label: "Account type", text: r.diagnosis },
    { label: "Matched past account", text: r.matched ? `${r.matched.name} (${Math.round(r.matched.score * 100)}% alike)` : "none" },
    ...r.used.map((u) => ({ label: u.type === "brief" ? "brief" : u.type.replace("_section", ""), text: `${u.title} (${u.why})` })),
  ];
  return (
    <article className={`card run ${flash ? "flash" : ""}`}>
      <div className="card-head"><span className="card-title">{r.task}</span></div>
      <div className="badges">
        <span className="badge type">{r.taskType.replace(/_/g, " ")}</span>
        {acct && <span className="badge client">{acct}</span>}
        {r.group && <span className="badge type">{r.group}</span>}
        {r.outcome && <span className={`badge ${POSITIVE.includes(r.outcome) ? "team" : "me"}`}>{OUTCOME_LABEL[r.outcome]}</span>}
      </div>
      <details>
        <summary>Persona rationale ({r.used.length} items)</summary>
        <ul className="rationale">
          {lines.map((l, i) => <RationaleLine key={i} label={l.label} text={l.text} r={r} send={send} />)}
        </ul>
      </details>
      {r.output && (
        <details>
          <summary>Draft Persona wrote</summary>
          <p className="body"><Highlighted text={r.output} /></p>
        </details>
      )}
      <div className="outcomes">
        {OUTCOMES.map((o) => (
          <button key={o} className={`chip ${r.outcome === o ? "on" : ""}`}
            onClick={() => send({ action: "run.outcome", id: r.id, outcome: r.outcome === o ? null : o, note })}>
            {OUTCOME_LABEL[o]}
          </button>
        ))}
        <input className="note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)}
          onBlur={() => r.outcome && note !== (r.outcomeNote ?? "") && send({ action: "run.outcome", id: r.id, outcome: r.outcome, note })} />
      </div>
      <div className="meta">{r.user} · {ago(r.createdAt)} · {r.id}</div>
    </article>
  );
}

function RationaleLine({ label, text, r, send }: { label: string; text: string; r: Run; send: Send }) {
  const [open, setOpen] = useState(false);
  const [rule, setRule] = useState("");
  const [scope, setScope] = useState<"me" | "team" | "account">("team");
  const save = async () => {
    if (!rule.trim()) return;
    if (await send({ action: "lesson.fromRun", runId: r.id, text: rule, scope })) { setOpen(false); setRule(""); }
  };
  return (
    <li>
      <span className="label">{label}:</span> {text}{" "}
      {!open && <button className="link" onClick={() => setOpen(true)}>Correct</button>}
      {open && (
        <div className="correct">
          <input autoFocus placeholder="The rule, e.g. 'For owner-led SMBs, lead with the founder's time saved.'" value={rule} onChange={(e) => setRule(e.target.value)} />
          <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="me">Only {r.user}</option>
            <option value="team">Team</option>
            {r.account && <option value="account">This account</option>}
          </select>
          <button className="btn primary" onClick={save}>Save lesson</button>
          <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}
    </li>
  );
}

function exampleCard(ws: Workspace, e: Item, send: Send): CardData {
  return {
    key: `item:${e.id}`,
    title: e.title,
    body: e.body,
    badges: [...(e.account ? [{ text: accountName(ws, e.account)!, tone: "client" as const }] : []), ...(e.group ? [{ text: e.group, tone: "type" as const }] : []), ...sampleBadge(e)],
    meta: `saved by ${e.owner} · ${ago(e.createdAt)}`,
    fields: [
      { name: "title", label: "Title", value: e.title },
      { name: "body", label: "Client content (only loads for this client)", value: e.body, multiline: true },
      { name: "patternNotes", label: "Pattern notes (structure, angle, why it fit; loads for similar accounts; never name the client)", value: e.patternNotes ?? "", multiline: true },
      { name: "why", label: "Why it worked", value: e.why ?? "", multiline: true },
    ],
    onSave: async (d) => { await send({ action: "item.update", id: e.id, patch: d }); },
    onDelete: () => send({ action: "item.delete", id: e.id }).then(() => undefined),
  };
}

// ---------- helpers ----------

function effectiveAxes(ws: Workspace): Axis[] {
  // Same rule as axesOf in lib/accounts (kept here so no server code reaches the browser).
  return ws.config.axes.length ? ws.config.axes : ws.config.kit === "none" ? [] : DEFAULT_KIT.axes;
}

// A fingerprint per visible thing; when it changes, the card glows.
function fingerprints(ws: Workspace): Map<string, string> {
  const m = new Map<string, string>();
  for (const i of ws.items) m.set(`item:${i.id}`, JSON.stringify([i.title, i.body, i.status, i.scope, i.tasks, i.patternNotes, i.why]));
  for (const a of ws.accounts) m.set(`account:${a.slug}`, JSON.stringify([a.name, a.brief, a.group, a.signals]));
  for (const r of ws.runs) m.set(`run:${r.id}`, JSON.stringify([r.outcome, r.outcomeNote]));
  return m;
}

export function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
