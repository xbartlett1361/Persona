"use client";
// A run, opened: like the Persona card in chat (receipt, lessons, your 30%,
// "Why" folded), plus the outcome. Saving here does what the card's buttons do.
import { useState } from "react";
import type { Workspace, Run, Outcome, Item } from "@/lib/types";
import { Highlighted } from "./Card";
import { displayName as who } from "@/lib/names-shared";
import { OUTCOME_LABEL } from "@/lib/judging";
import { accountName, ago, type Send } from "./cards";
import { correctionsFor, isDraft } from "@/lib/brain";

const OUTCOMES: Outcome[] = ["replied", "meeting", "won", "lost", "no_response"];
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function RunDetail({ ws, r, send, flash, openKey, toast }: {
  ws: Workspace; r: Run; send: Send; flash: boolean; openKey: (k: string) => void; toast: (t: string) => void;
}) {
  const [note, setNote] = useState(r.outcomeNote ?? "");
  const acct = accountName(ws, r.account);
  const rv = r.review;
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast("Copied ✓"); } catch { window.prompt("Copy:", text); }
  };

  return (
    <article className={`card run ${flash ? "flash" : ""}`}>
      {rv?.receipt?.text && <p className="receipt" data-receipt="">{rv.receipt.text}</p>}
      <div className="card-head"><span className="card-title">{r.task}</span></div>
      <div className="badges">
        {acct && <span className="badge client">{acct}</span>}
        {isDraft(r) && <CorrectionsBadge ws={ws} r={r} />}
        {r.regenOf && <button className="badge type link" onClick={() => openKey(`run:${r.regenOf}`)}>redraft</button>}
      </div>

      <div className="outcomes" role="group" aria-label="Outcome">
        {OUTCOMES.map((o) => (
          <button key={o} className={`chip ${r.outcome === o ? "on" : ""}`} aria-pressed={r.outcome === o}
            onClick={() => send({ action: "run.outcome", id: r.id, outcome: r.outcome === o ? null : o, note })}>
            {OUTCOME_LABEL[o]}
          </button>
        ))}
        {r.outcome && (
          <input className="note" placeholder="Note" aria-label="Outcome note" value={note} onChange={(e) => setNote(e.target.value)}
            onBlur={() => r.outcome && note !== (r.outcomeNote ?? "") && send({ action: "run.outcome", id: r.id, outcome: r.outcome, note })} />
        )}
      </div>

      {!!rv?.lessons.length && (
        <section className="rd" data-section="lessons">
          <h3>Lessons</h3>
          <ul className="rd-rows">{rv.lessons.map((l, i) => <LessonRow key={i} ws={ws} r={r} l={l} send={send} openKey={openKey} />)}</ul>
        </section>
      )}

      {!!rv?.automations.length && (
        <section className="rd" data-section="thirty">
          <h3>Your 30%</h3>
          <ul className="rd-rows">{rv.automations.map((a, i) => <IdeaRow key={i} ws={ws} r={r} a={a} send={send} openKey={openKey} />)}</ul>
        </section>
      )}

      <details className="rd fold" data-section="why">
        <summary>Why</summary>
        <div className="rd-pills"><span className="pill-type">{rv?.rationale?.account_type || r.diagnosis}</span></div>
        {(r.matched || rv?.rationale?.matched_past_work) && (
          <p className="rd-line">≈{" "}
            {r.matched
              ? <button className="link" onClick={() => openKey(`account:${r.matched!.slug}`)}>{rv?.rationale?.matched_past_work || `${r.matched.name} · ${Math.round(r.matched.score * 100)}%`}</button>
              : rv?.rationale?.matched_past_work}
          </p>
        )}
        {!!rv?.rationale?.rules_applied.length && (
          <ul className="rd-list">{rv.rationale.rules_applied.map((x, i) => <li key={i}>{x}</li>)}</ul>
        )}
        {!!rv?.taste_points.length && (
          <>
            <h4>Your call</h4>
            <ul className="rd-list">{rv.taste_points.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </>
        )}
        {!!rv?.next_prompts.length && (
          <>
            <h4>Next</h4>
            <ul className="rd-list try">
              {rv.next_prompts.map((x, i) => <li key={i}><span>{x}</span> <button className="btn small" onClick={() => copy(x)}>Copy</button></li>)}
            </ul>
          </>
        )}
        {!!r.decisions?.length && (
          <>
            <h4>Decided</h4>
            <ul className="rd-list" data-decisions>{r.decisions.map((d, i) => <li key={i}>{d.choice}{d.over ? ` over ${d.over}` : ""}{d.because ? `: ${d.because}` : ""}</li>)}</ul>
          </>
        )}
        {!!r.answers?.length && (
          <>
            <h4>You answered</h4>
            <ul className="rd-list" data-answers>{r.answers.map((a, i) => <li key={i}>{a.q} <b>{a.a}</b></li>)}</ul>
          </>
        )}
        {r.handoff && (
          <>
            <h4>Handoff to the next job</h4>
            <p className="rd-line" data-handoff>{r.handoff.text}</p>
          </>
        )}
        {r.overlap && (r.overlap.opener || r.overlap.sentences >= 2 || r.overlap.max >= 0.3) && (
          <p className="rd-line" data-overlap>Repeats a past draft: {[r.overlap.opener ? "the opener" : "", r.overlap.sentences ? `${r.overlap.sentences} sentence${r.overlap.sentences === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ") || "parts"} · {Math.round(r.overlap.max * 100)}% overlap</p>
        )}
        <h4>Loaded · {r.used.length}</h4>
        <ul className="rationale">
          {r.used.map((u, i) => (
            <RationaleLine key={i} label={u.type === "brief" ? "brief" : u.type.replace("_section", "")} text={u.title} why={u.why} r={r} send={send} userName={who(ws, r.user)} />
          ))}
        </ul>
        <div className="meta">{r.taskType.replace(/_/g, " ")}{r.group ? ` · ${r.group}` : ""} · {who(ws, r.user)} · {ago(r.createdAt)}</div>
      </details>

      {r.output && (
        <details className="fold">
          <summary>Draft</summary>
          <p className="body"><Highlighted text={r.output} /></p>
        </details>
      )}
    </article>
  );
}

type Lesson = NonNullable<Run["review"]>["lessons"][number];
type Idea = NonNullable<Run["review"]>["automations"][number];

function savedText(ws: Workspace, i: Item) {
  if (i.scope === "me") return "✓ Me";
  if (i.scope.startsWith("account:")) return `✓ ${accountName(ws, i.scope.slice(8))}`;
  return "✓ Team";
}

function LessonRow({ ws, r, l, send, openKey }: { ws: Workspace; r: Run; l: Lesson; send: Send; openKey: (k: string) => void }) {
  const [skipped, setSkipped] = useState(false);
  const saved = ws.items.find((i) => i.type === "lesson" && i.runId === r.id && same(i.title, l.text));
  const teamScope = l.suggested_scope === "account" && r.account ? "account" : "team";
  return (
    <li className={`rd-row ${skipped ? "skipped" : ""} ${saved ? "done" : ""}`} data-lesson={l.text}>
      <div className="rd-text" title={l.why || undefined}>
        <span>{l.text}</span>
      </div>
      {saved ? (
        <span className="ok">{savedText(ws, saved)} <button className="link" onClick={() => openKey(`item:${saved.id}`)}>Open</button></span>
      ) : skipped ? (
        <span className="muted">Skipped <button className="link" onClick={() => setSkipped(false)}>Undo</button></span>
      ) : (
        <span className="rd-actions">
          <button className="btn small" onClick={() => send({ action: "lesson.fromRun", runId: r.id, text: l.text, scope: "me" })}>Me</button>
          <button className="btn small" onClick={() => send({ action: "lesson.fromRun", runId: r.id, text: l.text, scope: teamScope })}>
            {teamScope === "account" ? accountName(ws, r.account) : "Team"}
          </button>
          <button className="btn small ghost" onClick={() => setSkipped(true)}>Skip</button>
        </span>
      )}
    </li>
  );
}

function IdeaRow({ ws, r, a, send, openKey }: { ws: Workspace; r: Run; a: Idea; send: Send; openKey: (k: string) => void }) {
  const [skipped, setSkipped] = useState(false);
  const [building, setBuilding] = useState<"me" | "team" | null>(null);
  const [answers, setAnswers] = useState<string[]>(a.setup_questions.map(() => ""));
  const saved = ws.items.find((i) => i.type === "skill" && same(i.title, a.title) && (i.runId === r.id || i.owner === r.user || i.scope === "team"));
  const add = async () => {
    const ok = await send({
      action: "skill.fromRun", runId: r.id, title: a.title, scope: building, what_it_saves: a.what_it_saves,
      answers: a.setup_questions.map((q, i) => ({ question: q, answer: answers[i] })),
    });
    if (ok) setBuilding(null);
  };
  return (
    <li className={`rd-row ${skipped ? "skipped" : ""} ${saved ? "done" : ""}`} data-idea={a.title}>
      <div className="rd-text">
        <b title={a.what_it_saves}>{a.title}</b>
      </div>
      {saved ? (
        <span className="ok">✓ Skill · {saved.scope === "team" ? "Team" : "Me"} <button className="link" onClick={() => openKey(`item:${saved.id}`)}>Open</button></span>
      ) : skipped ? (
        <span className="muted">Skipped <button className="link" onClick={() => setSkipped(false)}>Undo</button></span>
      ) : building ? (
        <div className="rd-build">
          {a.setup_questions.map((q, i) => (
            <label key={i}>{q}
              <input value={answers[i]} onChange={(e) => setAnswers(answers.map((x, j) => (j === i ? e.target.value : x)))} />
            </label>
          ))}
          <span className="rd-actions">
            <button className="btn small primary" onClick={add}>Add · {building === "team" ? "Team" : "Me"}</button>
            <button className="btn small ghost" onClick={() => setBuilding(null)}>Cancel</button>
          </span>
        </div>
      ) : (
        <span className="rd-actions">
          <button className="btn small" onClick={() => setBuilding("me")}>Me</button>
          <button className="btn small" onClick={() => setBuilding("team")}>Team</button>
          <button className="btn small ghost" onClick={() => setSkipped(true)}>Skip</button>
        </span>
      )}
    </li>
  );
}

function RationaleLine({ label, text, why, r, send, userName }: { label: string; text: string; why?: string; r: Run; send: Send; userName: string }) {
  const [open, setOpen] = useState(false);
  const [rule, setRule] = useState("");
  const [scope, setScope] = useState<"me" | "team" | "account">("team");
  const save = async () => {
    if (!rule.trim()) return;
    if (await send({ action: "lesson.fromRun", runId: r.id, text: rule, scope })) { setOpen(false); setRule(""); }
  };
  return (
    <li>
      <span className="label">{label}</span> <span title={why}>{text}</span>{" "}
      {!open && <button className="link" onClick={() => setOpen(true)}>Correct</button>}
      {open && (
        <div className="correct">
          <input autoFocus placeholder="Lesson" aria-label="Lesson" value={rule} onChange={(e) => setRule(e.target.value)} />
          <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="me">{userName}</option>
            <option value="team">Team</option>
            {r.account && <option value="account">This account</option>}
          </select>
          <button className="btn primary" onClick={save}>Save</button>
          <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}
    </li>
  );
}

function CorrectionsBadge({ ws, r }: { ws: Workspace; r: Run }) {
  const c = correctionsFor(ws, r);
  const parts = [c.lessons && `${c.lessons} lesson${c.lessons === 1 ? "" : "s"}`, c.edits && `${c.edits} edit${c.edits === 1 ? "" : "s"}`, c.regenerations && `${c.regenerations} redraft${c.regenerations === 1 ? "" : "s"}`].filter(Boolean);
  return <span className="badge type" data-corrections={c.total} title={parts.join(" · ") || "no corrections"}>{c.total}×</span>;
}
