"use client";
// Small building blocks for the vault dashboard: a grid of tiles (6, then
// "Show all"), the tile (2-line preview that expands), tabs, the side drawer
// and toasts.
import { isValidElement, useEffect, useState, type ReactNode } from "react";
import type { Badge } from "./Card";

// ---------- grid ----------

export const GRID_LIMIT = 6;

// Tiles wrap into a grid. At most 6 show; "Show all" opens the rest. If
// something new is among the hidden ones, the button says so and glows.
export function Grid({ children, label, empty, after, limit = GRID_LIMIT, wide }: {
  children: ReactNode[]; label: string; empty?: ReactNode; after?: ReactNode; limit?: number; wide?: boolean;
}) {
  const [all, setAll] = useState(false);
  const count = children.length;
  if (!count && !after) return <div className="tile-empty">{empty ?? "Nothing here yet"}</div>;
  const shown = all ? children : children.slice(0, limit);
  const hiddenNew = all ? 0 : children.slice(limit).filter((c) => isValidElement<{ flash?: boolean }>(c) && c.props.flash).length;
  return (
    <div className="grid-wrap">
      <div className={`grid ${wide ? "wide" : ""}`} role="list" aria-label={label}>
        {shown}
        {after}
      </div>
      {count > limit && (
        <button className={`link show-all ${hiddenNew ? "hot" : ""}`} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${count}${hiddenNew ? ` · ${hiddenNew} new` : ""}`}
        </button>
      )}
    </div>
  );
}

// A titled grid ("shelf").
export function Shelf({ title, count, action, children, empty, after, wide }: { title: string; count?: number; action?: ReactNode; children: ReactNode[]; empty?: ReactNode; after?: ReactNode; wide?: boolean }) {
  return (
    <div className="shelf">
      <div className="shelf-head">
        <h3>{title}{count ? <span className="count">{count}</span> : null}</h3>
        {action}
      </div>
      <Grid label={title} empty={empty} after={after} wide={wide}>{children}</Grid>
    </div>
  );
}

// ---------- tile ----------

export type TileData = { key: string; title: string; snippet?: string; badges?: Badge[]; meta?: string };

const clean = (s: string) => s.replace(/\[\[YOU:|\]\]/g, "").replace(/^#+\s*/gm, "");

// A 2-line preview. Clicking it shows everything in place, with "Open" for
// the full card (edit, delete, judging). Runs open straight away (direct).
export function Tile({ t, flash, onOpen, wide, direct }: { t: TileData; flash: boolean; onOpen: () => void; wide?: boolean; direct?: boolean }) {
  const [open, setOpen] = useState(false);
  const body = (
    <>
      <span className="tile-title">{t.title}</span>
      {t.snippet ? <span className="tile-snippet">{clean(t.snippet)}</span> : null}
      <span className="tile-foot">
        {(open ? t.badges : t.badges?.slice(0, 2))?.map((b, i) => <span key={i} className={`badge ${b.tone}`}>{b.text}</span>)}
        {t.meta ? <span className="tile-meta">{t.meta}</span> : null}
      </span>
    </>
  );
  if (direct) {
    return <button role="listitem" className={`tile ${flash ? "flash" : ""} ${wide ? "wide" : ""}`} data-key={t.key} onClick={onOpen} title="Open">{body}</button>;
  }
  return (
    <div role="listitem" className={`tile ${open ? "open" : ""} ${flash ? "flash" : ""} ${wide ? "wide" : ""}`} data-key={t.key}>
      <button className="tile-main" aria-expanded={open} onClick={() => setOpen(!open)}>{body}</button>
      {open && (
        <div className="tile-actions">
          <button className="btn small" onClick={onOpen}>Open</button>
          <button className="link small" onClick={() => setOpen(false)}>Show less</button>
        </div>
      )}
    </div>
  );
}

export function AddTile({ label, onClick }: { label: string; onClick: () => void }) {
  return <button role="listitem" className="tile add" onClick={onClick}><span>+ {label}</span></button>;
}

// ---------- tabs ----------

export type TabDef = { id: string; label: string; count?: number; dot?: boolean };

export function Tabs({ tabs, value, onChange, label }: { tabs: TabDef[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={`tab ${t.id === value ? "on" : ""}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count ? <span className="tab-count">{t.count}</span> : null}
          {t.dot && t.id !== value ? <span className="dot" aria-label="new" /> : null}
        </button>
      ))}
    </div>
  );
}

// ---------- drawer ----------

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-label={title}>
        <div className="drawer-head">
          <h2>{title}</h2>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}

// ---------- toasts ----------

export type Toast = { id: number; text: string; open?: () => void };

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.open && <button className="link" onClick={() => { t.open!(); dismiss(t.id); }}>Open</button>}
          <button className="x" aria-label="Dismiss" onClick={() => dismiss(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}

// ---------- remembered choices (per browser) ----------

export function useStored<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const s = localStorage.getItem(key);
    if (s !== null) setV(s as T);
  }, [key]);
  return [v, (x: T) => { setV(x); try { localStorage.setItem(key, x); } catch { /* private mode */ } }];
}
