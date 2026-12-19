"use client";
// v10: a System that runs, in its drawer. What needs an answer first (cards: Confirm / Something else /
// Discard; decided-for-you with Undo; lessons from answers: Update / Me / Skip; a number to settle), then
// a missed run, then the quiet parts (status, streak, goal, run headlines). Every card has at most 5
// controls before it unfolds. Answers go to the same actions the MCP tools use.
import { useState } from "react";
import type { Workspace, Item, SystemRun, RunCard, LessonCandidate, SysNumber } from "@/lib/types";
import { missedRuns, missedCauses, streak, goalActual, goalStatus, UNATTENDED_AFTER } from "@/lib/runs";
import type { Send } from "./cards";

const ord = (n: number) => (n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
const runsOf = (ws: Workspace, id: string) => (ws.sysruns ?? []).filter((r) => r.system === id && r.finishedAt).sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));

// What a runnable System has waiting: open cards, open lessons, numbers to settle, missed runs, sends unchecked.
export function runWaiting(ws: Workspace, i: Item, now = Date.now()) {
  const runs = runsOf(ws, i.id);
  const cards = runs.flatMap((r) => r.cards.filter((c) => c.status === "open").map((c) => ({ run: r, c })));
  const autos = runs.slice(0, 3).flatMap((r) => r.cards.filter((c) => c.status === "auto").map((c) => ({ run: r, c })));
  const lessons = runs.flatMap((r) => (r.candidates ?? []).filter((c) => c.status === "open").map((c) => ({ run: r, c })));
  const numbers = (i.system?.numbers ?? []).filter((n) => n.assumption && n.proposed);
  const missed = missedRuns(i, ws.sysruns ?? [], now);
  const unchecked = runs.filter((r) => r.sent_unchecked);
  return { runs, cards, autos, lessons, numbers, missed, unchecked, n: cards.length + lessons.length + numbers.length + missed.length };
}

function CardRow({ run, c, send, by, toast }: { run: SystemRun; c: RunCard; send: Send; by: string; toast: (t: string) => void }) {
  const [ask, setAsk] = useState<"else" | "discard" | null>(null);
  const [text, setText] = useState("");
  const answer = async (choice: "confirm" | "else" | "discard", t?: string) => {
    if (await send({ action: "run.answer", run: run.id, card: c.id, choice, text: t, by })) toast(choice === "confirm" ? "Confirmed ✓" : choice === "else" ? "Saved: the next run reads it ✓" : "Discarded ✓");
  };
  return (
    <li className="run-card" data-testid="run-card" data-kind={c.kind}>
      <p className="run-card-title">{c.title}</p>
      <p className="run-card-meta">
        {c.age > 1 ? <span className="badge type">{ord(c.age)} run</span> : null}
        {c.assumption ? <span className="badge warm" title="Built on a number with no source yet">assumption</span> : null}
        {c.raised ? <span className="badge type">raised: {c.raised}</span> : null}
      </p>
      <details className="run-facts">
        <summary>{c.facts[0] ?? c.kind}{c.facts.length > 1 || c.goal_effect ? " …" : ""}</summary>
        <ul>{c.facts.slice(1).map((f, k) => <li key={k}>{f}</li>)}{c.goal_effect ? <li><b>Goal:</b> {c.goal_effect}</li> : null}</ul>
      </details>
      {ask ? (
        <div className="run-ask">
          <label>{ask === "else" ? "What would you do instead?" : "Not a real issue? One line why (optional)"}
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={ask === "else" ? "e.g. pause it only on the clinic list" : "e.g. bounce over 2% is normal for this list"} />
          </label>
          <div className="row-actions">
            <button className="btn small primary" disabled={ask === "else" && !text.trim()} onClick={() => answer(ask, text.trim() || undefined)}>{ask === "else" ? "Send" : "Discard"}</button>
            <button className="btn small ghost" onClick={() => { setAsk(null); setText(""); }}>Back</button>
          </div>
        </div>
      ) : (
        <div className="row-actions">
          <button className="btn small primary" data-act="confirm" onClick={() => answer("confirm")}>Confirm</button>
          <button className="btn small" data-act="else" onClick={() => setAsk("else")}>Something else</button>
          <button className="btn small ghost" data-act="discard" onClick={() => setAsk("discard")}>Discard</button>
        </div>
      )}
    </li>
  );
}

function AutoRow({ run, c, send, by, toast }: { run: SystemRun; c: RunCard; send: Send; by: string; toast: (t: string) => void }) {
  return (
    <li className="run-card auto" data-testid="run-auto">
      <p className="run-card-title">{c.title}</p>
      <p className="run-basis">Decided for you: {c.auto!.choice === "confirm" ? "Confirmed" : "Discarded"}. {c.auto!.basis}. Logged, never sent.</p>
      <div className="row-actions"><button className="btn small" data-act="undo" onClick={async () => { if (await send({ action: "run.undo", run: run.id, card: c.id, by })) toast(`"${c.kind}" is always raised now ✓`); }}>Undo</button></div>
    </li>
  );
}

function LessonRow({ run, c, send, by, toast }: { run: SystemRun; c: LessonCandidate; send: Send; by: string; toast: (t: string) => void }) {
  const go = async (choice: "update" | "me" | "skip") => { if (await send({ action: "run.lesson", run: run.id, candidate: c.id, choice, by })) toast(choice === "update" ? "System updated ✓" : choice === "me" ? "Saved for you ✓" : "Skipped"); };
  return (
    <li className="run-card lesson" data-testid="run-lesson">
      <p className="run-card-title">{c.rule}</p>
      <p className="run-basis">From your {c.choice === "discard" ? "Discard" : "answer"} · this System, &ldquo;{c.kind}&rdquo; cards only</p>
      <div className="row-actions">
        <button className="btn small primary" onClick={() => go("update")}>Update</button>
        <button className="btn small" onClick={() => go("me")}>Me</button>
        <button className="btn small ghost" onClick={() => go("skip")}>Skip</button>
      </div>
    </li>
  );
}

function NumberRow({ i, n, send, by, toast }: { i: Item; n: SysNumber; send: Send; by: string; toast: (t: string) => void }) {
  const val = `${n.proposed!.value}${n.unit === "%" ? "%" : n.unit ? ` ${n.unit}` : ""}`;
  return (
    <li className="run-card" data-testid="run-number">
      <p className="run-card-title">{n.name}: {n.text} is an assumption</p>
      <p className="run-basis">Your {n.proposed!.runs} runs show {val}.</p>
      <div className="row-actions">
        <button className="btn small primary" onClick={async () => { if (await send({ action: "run.number", system: i.id, number: n.id, do: "use_observed", by })) toast(`Now ${val} ✓`); }}>Use {val}</button>
        <button className="btn small ghost" onClick={async () => { if (await send({ action: "run.number", system: i.id, number: n.id, do: "keep", by })) toast("Kept"); }}>Keep {n.text}</button>
      </div>
    </li>
  );
}

export function RunPanel({ ws, i, send, by, toast, copy }: { ws: Workspace; i: Item; send: Send; by: string; toast: (t: string) => void; copy: (text: string, done: string) => void }) {
  const s = i.system!;
  const r = s.run!;
  const w = runWaiting(ws, i);
  const st = streak(ws.sysruns ?? [], i.id);
  const goal = s.goal ? (ws.config.goals ?? []).find((g) => g.id === s.goal) : undefined;
  const gs = goal ? goalStatus(goal, goalActual(goal, ws.runs, ws.sysruns ?? [], ws.items), Date.now()) : undefined;
  const quiet = w.runs[0]?.cards.filter((c) => c.status === "quiet") ?? [];
  const retry = `Run my Persona System ${i.id} now. Call system (what "start", trigger "retry") first and system (what "finish") last.`;
  return (
    <section className="run-panel" data-testid="run-panel">
      <p className="sys-line"><b>{r.status === "active" ? "Runs" : r.status === "paused" ? "Paused" : r.status === "retired" ? "Retired" : "Not scheduled"}</b> · {r.trigger}{r.local_only ? " · this computer" : ""} · lands as {r.lands}</p>
      {w.unchecked.length ? <p className="run-red" data-testid="sent-unchecked">Sent unchecked: {w.unchecked[0].sent.filter((x) => !x.checked).map((x) => x.what).join("; ")}</p> : null}
      {w.missed.map((m) => (
        <div key={m.due} className="run-missed" data-testid="run-missed">
          <p><b>Missed: {m.label}</b></p>
          <details><summary>Likely why</summary><ul>{missedCauses(r).map((c) => <li key={c}>{c}</li>)}</ul></details>
          <button className="btn small primary" onClick={() => copy(retry, "Copied: paste it in chat to run it now ✓")}>Run it now</button>
        </div>
      ))}
      {w.cards.length || w.autos.length || w.lessons.length || w.numbers.length ? (
        <ul className="run-cards">
          {w.cards.slice(0, 5).map(({ run, c }) => <CardRow key={`${run.id}:${c.id}`} run={run} c={c} send={send} by={by} toast={toast} />)}
          {w.autos.map(({ run, c }) => <AutoRow key={`${run.id}:${c.id}`} run={run} c={c} send={send} by={by} toast={toast} />)}
          {w.lessons.map(({ run, c }) => <LessonRow key={`${run.id}:${c.id}`} run={run} c={c} send={send} by={by} toast={toast} />)}
          {w.numbers.map((n) => <NumberRow key={n.id} i={i} n={n} send={send} by={by} toast={toast} />)}
        </ul>
      ) : null}
      {quiet.length ? <p className="run-quiet" data-testid="still-open">Still open: {quiet.map((c) => `${c.title} (${ord(c.age)} run)`).join("; ")}</p> : null}
      <p className="run-streak" data-testid="run-streak">Streak {Math.min(st.streak, UNATTENDED_AFTER)}/{UNATTENDED_AFTER}{st.eligible ? " · can run unattended (sending is never automatic)" : " runs with at most one correction"}{gs ? ` · ${goal!.name}: ${gs.status === "at_risk" ? "at risk" : "on track"}` : ""}</p>
      {w.runs.length ? (
        <details className="sys-row">
          <summary><span className="sys-label">Runs</span><span className="sys-sum">{w.runs.length}</span></summary>
          <ul>{w.runs.slice(0, 10).map((x) => <li key={x.id} className={x.sent_unchecked ? "run-red" : undefined}>{x.finishedAt!.slice(5, 10)} · {x.headline}</li>)}</ul>
        </details>
      ) : null}
      <div className="row-actions">
        {r.status === "active" ? <button className="btn small" onClick={() => send({ action: "run.status", system: i.id, do: "pause", by })}>Pause</button>
          : r.status === "paused" || r.status === "retired" ? <button className="btn small" onClick={() => send({ action: "run.status", system: i.id, do: "resume", by })}>Resume</button> : null}
        <label className="run-local"><input type="checkbox" checked={!!r.local_only} onChange={(e) => send({ action: "run.status", system: i.id, do: "keep", local: e.target.checked, by })} /> Run only on my computer</label>
      </div>
    </section>
  );
}
