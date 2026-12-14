"use client";
// What Persona noticed by itself: the same fix from 2+ people, an instruction
// typed again and again, a kind of task that keeps getting redrafted, and
// lessons that stopped earning their place. Each shows its evidence; nothing
// changes until the user taps.
import { useState } from "react";
import type { Workspace } from "@/lib/types";
import { suggestions, evidenceLabel, type Suggestion } from "@/lib/learn";
import { lessonFlags } from "@/lib/judging";
import type { Send } from "./cards";

export function Suggestions({ ws, send, viewer }: { ws: Workspace; send: Send; viewer: string }) {
  const list = suggestions(ws, (l) => lessonFlags(ws, l));
  if (!list.length) return null;
  return (
    <div className="suggestions" aria-label="Suggestions">
      {list.map((s) => <SuggestionRow key={s.key} s={s} ws={ws} send={send} viewer={viewer} />)}
    </div>
  );
}

function SuggestionRow({ s, ws, send, viewer }: { s: Suggestion; ws: Workspace; send: Send; viewer: string }) {
  const [text, setText] = useState(s.kind === "merge" ? s.title ?? "" : "");
  const skip = () => send({ action: "suggestion.dismiss", key: s.key });
  const label = evidenceLabel(s.evidence);
  const lesson = s.items?.[0] ? ws.items.find((i) => i.id === s.items![0]) : undefined;
  return (
    <article className="card suggestion" data-suggestion={s.kind}>
      <p className="suggestion-text">{s.kind === "retire" && lesson ? <>“{lesson.title}” · {s.text}</> : s.text}</p>
      {label && <span className="badge type">{label}</span>}
      {s.kind === "gap" && (
        <input className="note" placeholder="The missing rule" value={text} onChange={(e) => setText(e.target.value)} aria-label="Missing lesson" />
      )}
      <div className="row">
        {s.kind === "merge" && <button className="btn primary" onClick={() => send({ action: "suggestion.merge", key: s.key, items: s.items!, text })}>Team</button>}
        {s.kind === "repeat" && <button className="btn primary" onClick={() => send({ action: "suggestion.skill", key: s.key, runs: s.runs!, title: s.title ?? "", body: s.body ?? "", scope: s.owner ? "me" : "team", owner: s.owner ?? viewer })}>Build</button>}
        {s.kind === "gap" && <button className="btn primary" disabled={!text.trim()} onClick={() => send({ action: "suggestion.gap", key: s.key, taskType: s.taskType!, text })}>Add</button>}
        {s.kind === "retire" && <button className="btn primary" onClick={() => send({ action: "lesson.retire", id: s.items![0] })}>Retire</button>}
        {s.kind === "retire"
          ? <button className="btn" onClick={() => send({ action: "lesson.keep", id: s.items![0] })}>Keep</button>
          : <button className="btn" onClick={skip}>Skip</button>}
      </div>
    </article>
  );
}
