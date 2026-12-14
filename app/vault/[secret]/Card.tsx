"use client";
// One item on the vault: title, badges, body, inline edit and delete.
import { useState } from "react";

export type Field = { name: string; label: string; value: string; multiline?: boolean; options?: string[] };
export type Badge = { text: string; tone: "team" | "me" | "client" | "sample" | "type" | "warm" | "flag" | "new"; label?: string };
export type CardData = {
  key: string; // stable id, used to spot changes and glow
  title: string;
  body?: string;
  badges?: Badge[];
  meta?: string;
  fields?: Field[]; // editable fields; none = not editable
  onSave?: (draft: Record<string, string>) => Promise<void> | void;
  onDelete?: () => Promise<void> | void;
  extra?: React.ReactNode; // buttons or panels under the body
};

export function Card({ c, flash }: { c: CardData; flash: boolean }) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const long = (c.body?.length ?? 0) > 280;

  const start = () => {
    setDraft(Object.fromEntries((c.fields ?? []).map((f) => [f.name, f.value])));
    setEditing(true);
  };
  const save = async () => {
    await c.onSave?.(draft);
    setEditing(false);
  };

  return (
    <article className={`card ${flash ? "flash" : ""}`}>
      <div className="card-head">
        <span className="card-title">{c.title}</span>
        {!editing && (c.fields || c.onDelete) && (
          <span className="tools">
            {c.fields && <button onClick={start}>Edit</button>}
            {c.onDelete && <button aria-label="Delete" onClick={() => confirm(`Delete "${c.title.slice(0, 60)}"?`) && c.onDelete!()}>✕</button>}
          </span>
        )}
      </div>
      {c.badges?.length ? (
        <div className="badges">{c.badges.map((b, i) => <span key={i} className={`badge ${b.tone}`}>{b.text}</span>)}</div>
      ) : null}

      {editing ? (
        <div className="edit">
          {(c.fields ?? []).map((f) => (
            <label key={f.name}>
              <span>{f.label}</span>
              {f.options ? (
                <select value={draft[f.name]} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })}>
                  {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.multiline ? (
                <textarea rows={8} value={draft[f.name]} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })} />
              ) : (
                <input value={draft[f.name]} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })} />
              )}
            </label>
          ))}
          <div className="edit-actions">
            <button className="btn primary" onClick={save}>Save</button>
            <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : c.body ? (
        <>
          <p className={`body ${long && !open ? "clamp" : ""}`}><Highlighted text={c.body} /></p>
          {long && <button className="more" onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>}
        </>
      ) : null}
      {c.extra}
      {c.meta && <div className="meta">{c.meta}</div>}
    </article>
  );
}

// [[YOU: …]] marks a line only a person can write: highlight it.
export function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\[\[YOU:[^\]]*\]\])/g);
  return <>{parts.map((p, i) => (p.startsWith("[[YOU:") ? <mark key={i} className="you">{p.slice(2, -2)}</mark> : p))}</>;
}
