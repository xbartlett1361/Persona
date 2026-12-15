"use client";
// Files in the vault: drop anywhere to save, the save sheet (note + where it
// goes), carousels of page-1 thumbnails, the viewer, and the Inbox holding
// space (Accept / Change). Thumbnails of PDFs are drawn once in the browser
// with pdf.js and kept on the server.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Destination, FileRecord, Workspace } from "@/lib/types";
import {
  FIXED, placeLabel, kindOf, extOf, MAX_DIRECT_BYTES, MAX_FILE_BYTES, type Choice,
} from "@/lib/files-shared";
import type { Send } from "./cards";
import { ago } from "./cards";
import { Drawer } from "./ui";
import { displayName as who } from "@/lib/names-shared";
import { shrinkForUpload } from "@/lib/shrink-browser";

// Storage isn't set up (or is failing): the user sees this, never the cause.
export const STORAGE_RETRY = "Couldn't save. Persona will retry.";

export type FilesEnv = {
  ws: Workspace; secret: string; workspaceId: string; blob: "vercel" | "database"; anthropicKey: boolean;
  viewer: string; send: Send; openKey: (k: string) => void; isFlash: (k: string) => boolean; toast: (t: string, key?: string) => void;
  pick: (files: File[], preset?: Choice) => void; // opens the save sheet
};

// A file picker for places without drag and drop (phones). Opens the save sheet.
export function AddFileButton({ onFiles, label = "+ Add", small, preset }: { onFiles: (files: File[], preset?: Choice) => void; label?: string; small?: boolean; preset?: Choice }) {
  return (
    <label className={`btn ${small ? "small" : ""} add-file`} title="Or drag files anywhere on the vault">
      {label}
      <input type="file" multiple hidden onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; if (l.length) onFiles(l, preset); }} />
    </label>
  );
}

const mb = (n: number) => (n >= 1_000_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const rawUrl = (secret: string, id: string, q = "") => `/api/${secret}/files/${encodeURIComponent(id)}${q}`;

// ---------- upload ----------

export async function uploadFile(env: Pick<FilesEnv, "secret" | "workspaceId" | "blob">, original: File, o: { owner: string; note?: string; destination?: Choice }): Promise<{ message: string; file: FileRecord }> {
  const f = await shrinkForUpload(original); // big images: JPEG, long edge 2000 px
  if (f.size > MAX_FILE_BYTES) throw new Error(`${f.name} is ${mb(f.size)}. The limit is ${mb(MAX_FILE_BYTES)}.`);
  const dest = o.destination && o.destination !== "auto" ? o.destination : "";
  let r: Response;
  if (f.size <= MAX_DIRECT_BYTES) {
    const form = new FormData();
    form.append("file", f, f.name);
    form.append("owner", o.owner);
    if (o.note) form.append("note", o.note);
    if (dest) form.append("destination", dest);
    r = await fetch(`/api/${env.secret}/files`, { method: "POST", body: form });
  } else {
    if (env.blob !== "vercel") throw new RetryLater(STORAGE_RETRY);
    // Straight from the browser to file storage (a function can't take more than 4.5 MB), then Persona files it.
    const { upload } = await import("@vercel/blob/client");
    const safe = f.name.replace(/[^\w.\-]+/g, "_").slice(-80) || "file";
    const b = await upload(`persona/${env.workspaceId}/uploads/${Date.now().toString(36)}/${safe}`, f, {
      access: "private", handleUploadUrl: `/api/${env.secret}/files`, multipart: f.size > 8_000_000, contentType: f.type || undefined,
    });
    r = await fetch(`/api/${env.secret}/files`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ finish: { url: b.url, filename: f.name, mime: f.type, owner: o.owner, note: o.note, destination: dest } }),
    });
  }
  const data = await r.json().catch(() => ({ error: `Persona answered ${r.status}` }));
  if (data.retry) throw new RetryLater(STORAGE_RETRY);
  if (!r.ok || !data.ok) throw new Error(data.error ?? `Not saved (${r.status})`);
  return data;
}

// A save that storage refused: the sheet keeps the file and tries again.
export class RetryLater extends Error {}

// ---------- drop anywhere ----------

// Files dragged onto any part of the vault. Text and links dragged from the
// page itself are ignored: only real files.
export function useVaultDrop(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); };
    const overFn = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) onFiles(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", overFn);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", overFn);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [onFiles]);
  return over;
}

export function DropOverlay({ on }: { on: boolean }) {
  if (!on) return null;
  return <div className="drop-overlay" aria-hidden><div><b>Drop to save to Persona</b><span>Then add a note and pick where it goes (or leave it on Auto).</span></div></div>;
}

// ---------- destination picker ----------

export function DestinationPicker({ ws, value, onChange, viewerName }: { ws: Workspace; value: Choice; onChange: (c: Choice) => void; viewerName: string }) {
  const [q, setQ] = useState("");
  const accounts = ws.accounts.filter((a) => !a.sample || ws.config.demoMode);
  const matches = q.trim() ? accounts.filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : accounts.slice(-4).reverse();
  const picked = value.startsWith("account:") ? accounts.find((a) => `account:${a.slug}` === value) : undefined;
  return (
    <div className="dest-picker" role="group" aria-label="Where it goes">
      <div className="chips">
        {FIXED.map((f) => (
          <button key={f.id} type="button" title={f.hint} className={`chip ${value === f.id ? "on" : ""}`} aria-pressed={value === f.id} onClick={() => onChange(f.id)}>
            {f.id === "me" ? `Me (${viewerName})` : f.label}
          </button>
        ))}
        {picked && <button type="button" className="chip on" aria-pressed>{picked.name}</button>}
      </div>
      {accounts.length > 0 && (
        <div className="dest-accounts">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="An account… (type to search)" aria-label="Search accounts" />
          <div className="chips">
            {matches.map((a) => (
              <button key={a.slug} type="button" className={`chip ${value === `account:${a.slug}` ? "on" : ""}`} onClick={() => { onChange(`account:${a.slug}`); setQ(""); }}>{a.name}</button>
            ))}
            {q.trim() && !matches.length && <span className="muted">No account called that.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- the save sheet ----------

const REMEMBER = (source: string) => `persona:dest:${source}`;

export function SaveSheet({ env, files, preset, close }: { env: FilesEnv; files: File[]; preset?: Choice; close: () => void }) {
  const { ws, viewer } = env;
  const [note, setNote] = useState("");
  const [dest, setDest] = useState<Choice>("auto");
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<{ name: string; text: string; ok: boolean; id?: string; retry?: boolean }[]>([]);
  const noteRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const last = preset ?? (localStorage.getItem(REMEMBER("vault-upload")) as Choice | null);
    // Remember the last choice for this way of saving (if that place still exists).
    if (last && (FIXED.some((f) => f.id === last) || ws.accounts.some((a) => `account:${a.slug}` === last))) setDest(last);
    noteRef.current?.focus();
  }, [ws.accounts, preset]);

  const save = async (only?: string[]) => {
    if (busy) return;
    setBusy(true);
    try { localStorage.setItem(REMEMBER("vault-upload"), dest); } catch { /* private mode */ }
    const out: typeof lines = only ? lines.filter((l) => !only.includes(l.name)) : [];
    for (const f of files.filter((x) => !only || only.includes(x.name))) {
      try {
        const r = await uploadFile(env, f, { owner: viewer, note: note.trim() || undefined, destination: dest });
        out.push({ name: f.name, text: r.message, ok: true, id: r.file.id });
      } catch (e) {
        const retry = e instanceof RetryLater || (e as Error).message === STORAGE_RETRY;
        out.push({ name: f.name, text: retry ? STORAGE_RETRY : (e as Error).message, ok: false, retry });
      }
      setLines([...out]);
    }
    setBusy(false);
    await env.send({ action: "refresh" }).catch(() => null);
    if (out.every((l) => l.ok)) close();
  };
  // Saves storage refused wait here and try again every 30 seconds while the sheet is open.
  const waiting = lines.filter((l) => l.retry).map((l) => l.name);
  useEffect(() => {
    if (!waiting.length || busy) return;
    const t = setTimeout(() => save(waiting), 30_000);
    return () => clearTimeout(t);
  }, [waiting.join("|"), busy]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="sheet-wrap" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <form className="sheet" role="dialog" aria-label="Save to Persona" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="sheet-head">
          <h2>Save to Persona</h2>
          <button type="button" className="btn small" onClick={close} disabled={busy}>Cancel</button>
        </div>
        <ul className="sheet-files">
          {files.map((f) => {
            const done = lines.find((l) => l.name === f.name);
            return (
              <li key={f.name + f.size}>
                <span className="file-ext">{extOf(f.name).toUpperCase() || "FILE"}</span> {f.name} <span className="muted">{mb(f.size)}</span>
                {done && <div className={done.ok ? "ok" : "err"}>{done.text}</div>}
              </li>
            );
          })}
        </ul>
        <label className="sheet-note">
          <span>Note</span>
          <input ref={noteRef} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </label>
        <div className="sheet-dest">
          <span>Where</span>
          <DestinationPicker ws={ws} value={dest} onChange={setDest} viewerName={who(ws, viewer)} />
        </div>
        <div className="sheet-foot">
          <button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : files.length > 1 ? `Save ${files.length} files` : "Save"}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- thumbnails ----------

type PdfJs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: { data: ArrayBuffer }): { promise: Promise<{ getPage(n: number): Promise<PdfPage> }>; destroy(): Promise<void> };
};
type PdfPage = { getViewport(o: { scale: number }): { width: number; height: number }; render(o: object): { promise: Promise<void> } };

// pdf.js is served from /pdfjs (copied there at build) and loaded only when a thumbnail is needed.
let pdfjsP: Promise<PdfJs> | null = null;
const loadModule = new Function("u", "return import(u)") as (u: string) => Promise<PdfJs>;
function pdfjs() {
  pdfjsP ??= loadModule("/pdfjs/pdf.min.mjs").then((m) => { m.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"; return m; });
  return pdfjsP;
}
let queue: Promise<unknown> = Promise.resolve(); // one PDF at a time
async function renderPdfThumb(url: string): Promise<string> {
  const lib = await pdfjs();
  const data = await (await fetch(url)).arrayBuffer();
  const task = lib.getDocument({ data });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 320 / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.72);
  } finally {
    await task.destroy().catch(() => {});
  }
}

export function Thumb({ f, secret }: { f: FileRecord; secret: string }) {
  const kind = kindOf(f.filename, f.mime);
  const [src, setSrc] = useState<string | null>(kind === "image" ? rawUrl(secret, f.id, `?v=${f.version}`) : f.thumb ? rawUrl(secret, f.id, `?thumb=1&v=${f.version}`) : null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (kind !== "pdf" || f.thumb || failed) return;
    let gone = false;
    queue = queue.then(async () => {
      if (gone) return;
      try {
        const url = await renderPdfThumb(rawUrl(secret, f.id));
        if (gone) return;
        setSrc(url);
        fetch(`/api/${secret}/vault`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "file.thumb", id: f.id, dataUrl: url }) }).catch(() => {});
      } catch (e) {
        console.warn(`Persona: couldn't draw a thumbnail for ${f.filename}`, e);
        if (!gone) setFailed(true);
      }
    });
    return () => { gone = true; };
  }, [kind, f.id, f.thumb, f.version, secret, failed]);
  if (src && !failed) return <img className="thumb" src={src} alt="" loading="lazy" onError={() => { setSrc(null); setFailed(true); }} />;
  return (
    <span className={`thumb icon kind-${kind}`}>
      <b>{extOf(f.filename).toUpperCase() || "FILE"}</b>
      {f.excerpt && <span>{f.excerpt.slice(0, 140)}</span>}
    </span>
  );
}

// ---------- carousels ----------

export function FileCard({ f, env }: { f: FileRecord; env: FilesEnv }) {
  return (
    <div role="listitem" className={`file-card ${env.isFlash(`file:${f.id}`) ? "flash" : ""}`} data-file={f.id}>
      <button className="file-open" onClick={() => env.openKey(`file:${f.id}`)} title={f.note ?? f.filename}>
        <Thumb f={f} secret={env.secret} />
        <span className="file-name">{f.filename}</span>
      </button>
      <span className="file-badges">
        {f.version > 1 && <span className="badge">v{f.version}</span>}
        {f.best_candidate && f.destination.startsWith("account:") && <span className="badge team">Best work</span>}
        {f.auto && (
          <span className="badge auto" title={`Persona filed it: ${f.auto.reason}`}>
            Auto-filed <button className="link small" onClick={() => env.send({ action: "file.undo", id: f.id })}>Undo</button>
          </span>
        )}
      </span>
    </div>
  );
}

export function FileStrip({ title, files, env, empty, action, add }: { title: string; files: FileRecord[]; env: FilesEnv; empty?: ReactNode; action?: ReactNode; add?: Choice }) {
  return (
    <div className="shelf files-shelf">
      <div className="shelf-head">
        <h3>{title}{files.length ? <span className="count">{files.length}</span> : null}</h3>
        {action ?? (add ? <AddFileButton onFiles={env.pick} small preset={add} /> : null)}
      </div>
      {files.length
        ? <div className="file-strip" role="list" aria-label={title}>{[...files].reverse().map((f) => <FileCard key={f.id} f={f} env={env} />)}</div>
        : <div className="tile-empty">{empty ?? "No files yet. Drag one anywhere on the vault."}</div>}
    </div>
  );
}

// ---------- Inbox holding space ----------

export function HoldingList({ env }: { env: FilesEnv }) {
  const { ws, send } = env;
  const holding = [...(ws.files ?? [])].filter((f) => f.status === "holding").reverse();
  const [changing, setChanging] = useState<string | null>(null);
  if (!holding.length) return null;
  return (
    <div className="holding">
      <div className="row tight notes-head"><b>Files waiting</b> <span className="count">{holding.length}</span></div>
      <ul className="holding-list">
        {holding.map((f) => (
          <li key={f.id} className={`holding-row ${env.isFlash(`file:${f.id}`) ? "flash" : ""}`} data-file={f.id}>
            <button className="holding-thumb" onClick={() => env.openKey(`file:${f.id}`)} aria-label={`Open ${f.filename}`}><Thumb f={f} secret={env.secret} /></button>
            <div className="holding-main">
              <button className="link file-title" onClick={() => env.openKey(`file:${f.id}`)}>{f.filename}</button>
              {f.suggestion && (
                <p className="suggest-line" title={f.suggestion.reason}>→ <b>{placeLabel(ws, { destination: f.suggestion.destination, role: f.suggestion.role, status: "filed" })}</b></p>
              )}
              {changing === f.id && (
                <DestinationPicker ws={ws} value={(f.suggestion?.destination ?? "inbox") as Choice} viewerName={who(ws, env.viewer)}
                  onChange={(d) => { if (d !== "auto" && d !== "inbox") { send({ action: "file.move", id: f.id, destination: d, by: env.viewer }); setChanging(null); } }} />
              )}
            </div>
            <div className="note-actions">
              {f.suggestion && <button className="btn small primary" onClick={() => send({ action: "file.accept", id: f.id, by: env.viewer })}>Accept</button>}
              <button className="btn small" aria-expanded={changing === f.id} onClick={() => setChanging(changing === f.id ? null : f.id)}>{changing === f.id ? "Cancel" : "Change"}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- the viewer ----------

function Preview({ f, secret }: { f: FileRecord; secret: string }) {
  const kind = kindOf(f.filename, f.mime);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (kind === "pdf" || kind === "image") return;
    let gone = false;
    fetch(rawUrl(secret, f.id, "?text=1"), { cache: "no-store" }).then((r) => r.json()).then((d) => !gone && setText(d.text ?? "")).catch(() => !gone && setText(""));
    return () => { gone = true; };
  }, [kind, f.id, f.version, secret]);
  if (kind === "pdf") return <iframe className="file-frame" src={`${rawUrl(secret, f.id)}#view=FitH`} title={f.filename} />;
  if (kind === "image") return <img className="file-image" src={rawUrl(secret, f.id, `?v=${f.version}`)} alt={f.note ?? f.filename} />;
  if (text === null) return <p className="muted">…</p>;
  if (!text) return <p className="muted">No text</p>;
  return (
    <div className="file-text">
      <pre>{text.slice(0, 30_000)}</pre>
      {text.length > 30_000 && <p className="muted">30,000 / {text.length.toLocaleString()}</p>}
    </div>
  );
}

export function FileDrawer({ env, f, close }: { env: FilesEnv; f: FileRecord; close: () => void }) {
  const { ws, send, secret } = env;
  const [note, setNote] = useState(f.note ?? "");
  const [moving, setMoving] = useState(false);
  useEffect(() => setNote(f.note ?? ""), [f.id, f.note]);
  const acct = f.destination.startsWith("account:");
  return (
    <Drawer title={f.filename} onClose={close}>
      <div className={`file-view ${env.isFlash(`file:${f.id}`) ? "flash" : ""}`} data-file={f.id}>
        <p className="file-place">
          {f.status === "holding" ? <b>Inbox</b> : <b>{placeLabel(ws, f)}</b>}
          {f.auto && <> · <span className="badge auto" title={f.auto.reason}>Auto</span> <button className="link small" onClick={() => send({ action: "file.undo", id: f.id })}>Undo</button></>}
        </p>
        {f.status === "holding" && f.suggestion && (
          <p className="suggest-line" title={f.suggestion.reason}>→ <b>{placeLabel(ws, { destination: f.suggestion.destination, role: f.suggestion.role, status: "filed" })}</b>{" "}
            <button className="btn small primary" onClick={() => send({ action: "file.accept", id: f.id, by: env.viewer })}>Accept</button></p>
        )}
        <div className="row tight">
          <a className="btn small" href={rawUrl(secret, f.id)} target="_blank" rel="noreferrer">Open</a>
          <button className="btn small" aria-expanded={moving} onClick={() => setMoving(!moving)}>{moving ? "Cancel" : "Move"}</button>
        </div>
        {moving && (
          <DestinationPicker ws={ws} value={(f.status === "holding" ? "inbox" : f.destination) as Choice} viewerName={who(ws, env.viewer)}
            onChange={(d) => { if (d !== "auto") { send({ action: "file.move", id: f.id, destination: d, by: env.viewer }); setMoving(false); } }} />
        )}
        <Preview f={f} secret={secret} />
        <details className="fold more-file">
        <summary>More</summary>
        <div className="row tight">
          <a className="btn small" href={rawUrl(secret, f.id, "?download=1")}>Download</a>
          {acct && <button className="btn small" onClick={() => send({ action: "file.update", id: f.id, patch: { role: f.role === "research" ? "deliverable" : "research" } })}>{f.role === "research" ? "→ Files" : "→ Brief"}</button>}
          {acct && <button className="btn small" onClick={() => send({ action: "file.update", id: f.id, patch: { best_candidate: !f.best_candidate } })}>{f.best_candidate ? "− Best work" : "+ Best work"}</button>}
          {f.source === "extension-screenshot" && <button className="btn small" onClick={() => send({ action: "file.update", id: f.id, patch: { pinned: !f.pinned } })}>{f.pinned ? "Unpin" : "Pin"}</button>}
          <button className="btn small danger" onClick={() => confirm(`Delete ${f.filename} and all ${f.version} version${f.version > 1 ? "s" : ""}? Nothing is kept.`) && send({ action: "file.delete", id: f.id }).then((r) => r && close())}>Delete</button>
        </div>
        <label className="file-note">
          <span>Note</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} />
          {(note.trim() || undefined) !== (f.note || undefined) && <button className="btn small" onClick={() => send({ action: "file.update", id: f.id, patch: { note } })}>Save</button>}
        </label>
        {f.summary && <p className="muted">{f.summary}</p>}
        <p className="muted file-meta">
          {mb(f.size)} · {f.mime} · saved {ago(f.updated_at)} by {who(ws, f.owner)} · from {SOURCE_LABEL[f.source] ?? f.source}
          {f.source_url && <> · <a href={f.source_url} target="_blank" rel="noreferrer">source</a></>}
          {" · "}{f.text_chars ? `${f.text_chars.toLocaleString()} chars` : "no text"}
        </p>
        <h3>Versions</h3>
        <ul className="versions">
          <li><b>v{f.version}</b> (current) · {ago(f.updated_at)} · {mb(f.size)} <a href={rawUrl(secret, f.id, "?download=1")}>Download</a></li>
          {[...f.versions].reverse().map((v) => (
            <li key={v.version}>v{v.version} · {ago(v.created_at)} · {mb(v.size)}{v.filename !== f.filename ? ` · ${v.filename}` : ""} <a href={rawUrl(secret, f.id, `?v=${v.version}&download=1`)}>Download</a></li>
          ))}
        </ul>
        </details>
      </div>
    </Drawer>
  );
}

const SOURCE_LABEL: Record<string, string> = {
  "extension-link": "a link (Chrome)", "extension-page": "a page (Chrome)", "extension-download": "a download (Chrome)", "extension-screenshot": "a screenshot (Chrome)",
  "chat-card": "the chat save box", "chat-text": "the AI (save_text_file)", "mac-finder": "Finder", "mac-downloads": "the Downloads folder",
  "ios-share": "the iPhone share sheet", "email-in": "email", "vault-upload": "the vault",
};

// ---------- helpers for the areas ----------

export function filesAt(ws: Workspace, d: Destination, opts: { role?: "deliverable" | "research"; owner?: string } = {}) {
  return (ws.files ?? []).filter((f) => f.status === "filed" && f.destination === d && (!opts.role || (f.role ?? "deliverable") === opts.role) && (!opts.owner || f.owner === opts.owner));
}
export const bestWork = (ws: Workspace) => (ws.files ?? []).filter((f) => f.status === "filed" && (f.destination === "best" || f.best_candidate));

// The vault-wide drop: one handler, one sheet.
export function useSaveSheet() {
  const [state, setState] = useState<{ files: File[]; preset?: Choice } | null>(null);
  const onFiles = useCallback((files: File[], preset?: Choice) => setState({ files, preset }), []);
  return useMemo(() => ({ files: state?.files ?? null, preset: state?.preset, onFiles, close: () => setState(null) }), [state, onFiles]);
}
