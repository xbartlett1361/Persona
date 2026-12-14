"use client";
// The one number: corrections per draft. The tile leads the strip; tapping it
// opens the weeks, the people and the runs the number came from.
import type { Workspace } from "@/lib/types";
import { metric, perUser, trendLabel, type Week } from "@/lib/brain";
import { displayName as who } from "@/lib/names-shared";
import { Drawer } from "./ui";

const fmt = (n?: number) => (n === undefined ? "–" : String(Math.round(n * 100) / 100));
const weekLabel = (w: string) => new Date(`${w}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export function MetricTile({ ws, open, flash }: { ws: Workspace; open: () => void; flash: boolean }) {
  const m = metric(ws);
  const trend = trendLabel(m);
  return (
    <button type="button" className={`metric ${flash ? "flash" : ""}`} onClick={open} data-stat="corrections" aria-label="Corrections per draft: details">
      <span className="metric-value">{fmt(m.value)}</span>
      <span className="metric-label">corrections / draft</span>
      {trend && <span className={`metric-trend ${m.change! <= 0 ? "down" : "up"}`} title={`Week 1 (${weekLabel(m.firstWeek!)}): ${fmt(m.first)}`}>{trend}</span>}
    </button>
  );
}

function WeekRuns({ ws, w, openKey }: { ws: Workspace; w: Week; openKey: (k: string) => void }) {
  return (
    <ul className="metric-runs">
      {w.runs.map((c) => {
        const r = ws.runs.find((x) => x.id === c.run)!;
        return (
          <li key={c.run}>
            <button type="button" className="link" onClick={() => openKey(`run:${c.run}`)}>{r.task}</button>
            <span className="nums" data-run={c.run}>
              <b>{c.total}</b>
              {c.lessons ? <span>{c.lessons} lesson{c.lessons === 1 ? "" : "s"}</span> : null}
              {c.edits ? <span>{c.edits} edit{c.edits === 1 ? "" : "s"}</span> : null}
              {c.regenerations ? <span>{c.regenerations} redraft{c.regenerations === 1 ? "" : "s"}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function MetricDrawer({ ws, close, openKey }: { ws: Workspace; close: () => void; openKey: (k: string) => void }) {
  const m = metric(ws);
  const people = perUser(ws);
  const weeks = [...m.weeks].reverse();
  return (
    <Drawer title="Corrections per draft" onClose={close}>
      <div className="metric-head">
        <span className="metric-value">{fmt(m.value)}</span>
        {trendLabel(m) && <span className={`metric-trend ${m.change! <= 0 ? "down" : "up"}`}>{trendLabel(m)}</span>}
      </div>
      <details className="fold">
        <summary>?</summary>
        <p className="hint">Per draft: lessons proposed + edits before sending + redrafts. Weekly average.</p>
      </details>
      {!weeks.length && <p className="empty">No drafts yet.</p>}
      <h3>Weeks</h3>
      {weeks.map((w, i) => (
        <details key={w.week} className="metric-week" open={i === 0} data-week={w.week}>
          <summary>
            <span>{weekLabel(w.week)}{i === weeks.length - 1 && weeks.length > 1 ? " · week 1" : ""}</span>
            <span className="nums"><b>{fmt(w.avg)}</b><span>{w.corrections} / {w.drafts} drafts</span></span>
          </summary>
          <WeekRuns ws={ws} w={w} openKey={openKey} />
        </details>
      ))}
      {people.length > 1 && (
        <>
          <h3>People</h3>
          <ul className="metric-people">
            {people.map(({ user, metric: pm }) => (
              <li key={user} data-user={user}>
                <span>{who(ws, user)}</span>
                <span className="nums"><b>{fmt(pm.value)}</b>{trendLabel(pm) && <span>{trendLabel(pm)}</span>}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Drawer>
  );
}
