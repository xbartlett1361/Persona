"use client";
// What each thing in the vault looks like when opened: full cards with edit,
// delete, lesson judging, run rationale and outcomes. Used inside the drawer.
import { useState } from "react";
import type { Workspace, Item, Account, Axis, Run, Outcome } from "@/lib/types";
import { Highlighted, type CardData, type Badge } from "./Card";
import { DEFAULT_KIT } from "@/lib/kits";
import { displayName as who } from "@/lib/names-shared";
import { lessonStats, lessonFlags, canPromote, OUTCOME_LABEL, POSITIVE } from "@/lib/judging";

export type Send = (body: object) => Promise<Record<string, unknown> | null>;
export type Proposal = { axes: string[]; explanation: string; groups: { label: string; accounts: string[] }[] } | null;

export const accountName = (ws: Workspace, slug?: string) => (slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? slug : undefined);
const sampleBadge = (x: { sample?: boolean }): Badge[] => (x.sample ? [{ text: "SAMPLE", tone: "sample" }] : []);

export function itemCard(ws: Workspace, i: Item, send: Send): CardData {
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
      l.scope === "me" ? { text: `Only ${who(ws, l.owner)}`, tone: "me" } : { text: "Team", tone: "team" },
      ...(forAccount ? [{ text: accountName(ws, forAccount)!, tone: "client" as const }] : []),
      ...(l.status !== "active" ? [{ text: l.status, tone: "warm" as const }] : []),
      ...sampleBadge(l),
    ],
    meta: `saved by ${who(ws, l.owner)} · ${ago(l.createdAt)}`,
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

export function RunCard({ ws, r, send, flash }: { ws: Workspace; r: Run; send: Send; flash: boolean }) {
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
      <details open>
        <summary>Persona rationale ({r.used.length} items)</summary>
        <ul className="rationale">
          {lines.map((l, i) => <RationaleLine key={i} label={l.label} text={l.text} r={r} send={send} userName={who(ws, r.user)} />)}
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
      <div className="meta">{who(ws, r.user)} · {ago(r.createdAt)} · {r.id}</div>
    </article>
  );
}

function RationaleLine({ label, text, r, send, userName }: { label: string; text: string; r: Run; send: Send; userName: string }) {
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
            <option value="me">Only {userName}</option>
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

export function exampleCard(ws: Workspace, e: Item, send: Send): CardData {
  return {
    key: `item:${e.id}`,
    title: e.title,
    body: e.body,
    badges: [...(e.account ? [{ text: accountName(ws, e.account)!, tone: "client" as const }] : []), ...(e.group ? [{ text: e.group, tone: "type" as const }] : []), ...sampleBadge(e)],
    meta: `saved by ${who(ws, e.owner)} · ${ago(e.createdAt)}`,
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

export function effectiveAxes(ws: Workspace): Axis[] {
  // Same rule as axesOf in lib/accounts (kept here so no server code reaches the browser).
  return ws.config.axes.length ? ws.config.axes : ws.config.kit === "none" ? [] : DEFAULT_KIT.axes;
}

// A fingerprint per visible thing; when it changes, the card glows.
export function fingerprints(ws: Workspace): Map<string, string> {
  const m = new Map<string, string>();
  for (const i of ws.items) m.set(`item:${i.id}`, JSON.stringify([i.title, i.body, i.status, i.scope, i.tasks, i.patternNotes, i.why]));
  for (const a of ws.accounts) m.set(`account:${a.slug}`, JSON.stringify([a.name, a.brief, a.group, a.signals]));
  for (const r of ws.runs) m.set(`run:${r.id}`, JSON.stringify([r.outcome, r.outcomeNote, r.review?.updatedAt]));
  for (const n of ws.notes ?? []) m.set(`note:${n.id}`, JSON.stringify([n.status, n.comment, n.hint, n.result_item_id]));
  for (const p of ws.members) m.set(`member:${p.id}`, JSON.stringify([p.name, p.role, p.status, p.accounts, p.allAccounts]));
  return m;
}

export function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function accountCard(ws: Workspace, a: Account, axes: Axis[], send: Send): CardData {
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
  return c;
}

export function AxesEditor({ axes, send }: { axes: Axis[]; send: Send }) {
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

export function ProposalPanel({ p, ws, send, done }: { p: NonNullable<Proposal>; ws: Workspace; send: Send; done: () => void }) {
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

