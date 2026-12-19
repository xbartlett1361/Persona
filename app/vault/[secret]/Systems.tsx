"use client";
// Systems in the vault: rows show name, version and uses; the drawer explains the System (v8: what you get every
// time, when it runs, numbered steps), Run, and ⋯ → Test, Export, Delete.
import type { Workspace, Item } from "@/lib/types";
import { explainSystem, typeLabel, type Preview } from "@/lib/systems";
import { Drawer, type TileData } from "./ui";
import type { Send } from "./cards";
import { displayName as who } from "@/lib/names-shared";
import { RunPanel } from "./Runs";

export const usesOf = (ws: Workspace, i: Item) => ws.runs.filter((r) => r.system?.id === i.id).length;

export function systemTile(ws: Workspace, i: Item): TileData {
  const uses = usesOf(ws, i);
  return {
    key: `item:${i.id}`, title: i.system?.name ?? i.title,
    badges: [{ text: `v${i.system?.version ?? 1}`, tone: "type" }, ...(uses ? [{ text: `${uses} use${uses === 1 ? "" : "s"}`, tone: "client" as const }] : [])],
  };
}

// The explainer: outcome, when it runs, then numbered steps that open on tap. Steps that need you glow white.
export function SystemExplain({ p }: { p: Preview }) {
  return (
    <div className="sys-explain" data-testid="sys-explain">
      <p className="sys-outcome">{p.outcome}</p>
      <p className="sys-when">{p.when}{p.foot ? <b> · {p.foot}</b> : null}</p>
      <ol className="sys-steps">
        {p.steps.map((x, n) => (
          <li key={x.key} className={x.key === "give" || x.key === "add" ? "you" : undefined} data-row={x.label}>
            <details>
              <summary><span className="sys-n">{n + 1}</span><span className="sys-label">{x.label}</span><span className="sys-sum">{x.line}</span></summary>
              {x.items.length ? <ul>{x.items.map((t, k) => <li key={k}>{t}</li>)}</ul> : null}
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}

async function copyText(text: string, toast: (t: string) => void, done: string) {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { prompt("Copy this:", text); }
}

export function SystemDrawer({ ws, i, api, send, toast, close, flash, viewer }: { ws: Workspace; i: Item; api: string; send: Send; toast: (t: string) => void; close: () => void; flash: boolean; viewer: string }) {
  const s = i.system!;
  const p = explainSystem(s);
  const uses = usesOf(ws, i);
  const test = s.tests?.at(-1);
  const scope = i.scope === "team" ? "Team" : i.scope === "me" ? `Only ${who(ws, i.owner)}` : ws.accounts.find((a) => `account:${a.slug}` === i.scope)?.name ?? "Account";
  const run = `Run my ${s.name} System for [account]`;
  const backtest = `Backtest my ${s.name} System with Persona: call system (what "test", system_id "${i.id}"), write the deliverable from the System alone, then call system (what "grade").`;
  const runnable = `Make my ${s.name} System run on its own with Persona (system_id "${i.id}"): follow the persona-make-runnable prompt.`;
  const closeMenu = (e: React.MouseEvent<HTMLElement>) => { if ((e.target as HTMLElement).closest("button, a")) e.currentTarget.closest("details")?.removeAttribute("open"); };
  return (
    <Drawer title={s.name} onClose={close}>
      <details className="menu drawer-more">
        <summary className="btn icon" aria-label="More" title="More">⋯</summary>
        <div className="menu-body" onClick={closeMenu}>
          <button className="btn" data-testid="sys-test" onClick={() => copyText(backtest, toast, "Test prompt copied ✓")}>Test</button>
          {!s.run || s.run.status === "retired" ? <button className="btn" data-testid="sys-runnable" onClick={() => copyText(runnable, toast, "Prompt copied ✓ Paste it in a chat with Persona on")}>Make it run</button> : null}
          <a className="btn" data-testid="sys-export" href={`${api}?format=skill&id=${encodeURIComponent(i.id)}`}>Export</a>
          {s.run && s.run.status !== "retired" ? <button className="btn" onClick={() => confirm(`Retire "${s.name}"? It stops running; its history stays.`) && send({ action: "run.status", system: i.id, do: "retire", by: viewer })}>Retire</button> : null}
          <button className="btn danger" onClick={() => confirm(`Delete the System "${s.name}"? Its runs stay.`) && send({ action: "item.delete", id: i.id }).then(close)}>Delete</button>
        </div>
      </details>
      <article className={`card system-card ${flash ? "flash" : ""}`} data-testid="system-drawer">
        <p className="sys-line"><b>v{s.version}</b> · {uses} use{uses === 1 ? "" : "s"} · {scope}{test ? ` · ${test.passed}/${test.total} checks` : ""}{s.pack ? " · starter" : ""}</p>
        {s.run ? <RunPanel ws={ws} i={i} send={send} by={viewer} toast={toast} copy={(t, d) => copyText(t, toast, d)} /> : null}
        <SystemExplain p={p} />
        <button className="btn primary wide" data-testid="sys-run" onClick={() => copyText(run, toast, "Copied ✓")}>Run</button>
        {s.changelog.length > 1 && (
          <details className="sys-row sys-history">
            <summary><span className="sys-label">History</span><span className="sys-sum">{s.changelog.length}</span></summary>
            <ul>{[...s.changelog].reverse().map((c) => <li key={c.version}>v{c.version} · {c.why ?? c.diff}</li>)}</ul>
          </details>
        )}
        <div className="meta">for {s.trigger.task_types.map((t) => typeLabel(t).toLowerCase()).join(", ")}</div>
      </article>
    </Drawer>
  );
}
