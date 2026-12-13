"use client";
// Team → Prompts: Persona's built-in prompts plus the ones people add, each with
// a one-line description, its scope and a Copy button. The same prompts are in
// the connector's prompt menu in the chat app.
import { useState } from "react";
import { PERSONA_PROMPTS } from "@/lib/prompt-library";
import type { Item, Workspace } from "@/lib/types";
import type { Send } from "./cards";

type Row = { key: string; title: string; description: string; scope: string; text: string; menu: string; itemId?: string };

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export function PromptsPanel({ ws, viewer, viewerName, send, isFlash, openKey, toast }: {
  ws: Workspace; viewer: string; viewerName: string; send: Send; isFlash: (k: string) => boolean; openKey: (k: string) => void; toast: (t: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const added = ws.items.filter((i): i is Item => i.type === "prompt" && i.status !== "pending" && (!i.sample || ws.config.demoMode) && (i.scope === "team" || (i.scope === "me" && i.owner === viewer)));
  const rows: Row[] = [
    ...PERSONA_PROMPTS.map((p) => ({
      key: p.id, title: p.title, description: p.description, scope: "Built in · team", text: p.text({}), menu: p.id,
    })),
    ...added.map((i) => ({
      key: `item:${i.id}`, title: i.title, description: i.description || i.body.split("\n")[0], scope: i.scope === "me" ? `Personal · ${viewerName}` : "Team",
      text: i.body, menu: `${i.scope === "me" ? "my" : "team"}-…`, itemId: i.id,
    })),
  ];
  const copy = async (r: Row) => {
    if (await copyText(r.text)) toast(`Copied "${r.title}". Paste it in your AI chat (fill in anything in [brackets]).`);
    else window.prompt("Copy this prompt:", r.text);
  };
  return (
    <div className="prompts">
      <ul className="prompt-list">
        {rows.map((r) => (
          <li key={r.key} className={`prompt-row ${r.itemId && isFlash(`item:${r.itemId}`) ? "flash" : ""}`} data-prompt={r.key}>
            <div className="prompt-main" onClick={() => setOpen(open === r.key ? null : r.key)}>
              <b>{r.title}</b> <span className="badge team">{r.scope}</span>
              <p className={`prompt-desc ${open === r.key ? "open" : ""}`}>{r.description}</p>
              {open === r.key && <pre className="prompt-text">{r.text}</pre>}
            </div>
            <div className="prompt-actions">
              <button className="btn small" onClick={() => copy(r)}>Copy</button>
              {r.itemId && <button className="btn small ghost" onClick={() => openKey(`item:${r.itemId}`)}>Edit</button>}
            </div>
          </li>
        ))}
      </ul>
      {adding ? <AddPrompt viewer={viewer} viewerName={viewerName} send={send} done={() => setAdding(false)} /> : (
        <button className="btn small" onClick={() => setAdding(true)}>+ Add a prompt</button>
      )}
      <p className="hint">In Claude these are also in the chat&apos;s <b>+</b> menu under the Persona connector.</p>
    </div>
  );
}

function AddPrompt({ viewer, viewerName, send, done }: { viewer: string; viewerName: string; send: Send; done: () => void }) {
  const [f, setF] = useState({ title: "", description: "", body: "", scope: "team" as "team" | "me" });
  return (
    <div className="add-prompt">
      <label><span>Name</span><input value={f.title} placeholder="e.g. Weekly pipeline review" onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label><span>One-line description</span><input value={f.description} placeholder="What it does, in one line" onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label><span>Prompt</span><textarea rows={4} value={f.body} placeholder="The text to paste in chat. Use [brackets] for things to fill in." onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
      <label><span>For</span>
        <select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as "team" | "me" })}>
          <option value="team">The team</option>
          <option value="me">Just {viewerName}</option>
        </select>
      </label>
      <div className="row tight">
        <button className="btn primary small" disabled={!f.title.trim() || !f.body.trim()} onClick={async () => {
          if (await send({ action: "prompt.add", ...f, owner: viewer })) done();
        }}>Add prompt</button>
        <button className="btn small ghost" onClick={done}>Cancel</button>
      </div>
    </div>
  );
}
