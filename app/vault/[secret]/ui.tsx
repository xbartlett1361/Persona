"use client";
// Small building blocks for the vault dashboard: a horizontal carousel, the
// compact tile that opens the side drawer, tabs, the drawer itself and toasts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Badge } from "./Card";

// ---------- carousel ----------

export function Carousel({ children, rows = 1, label, empty }: { children: ReactNode[]; rows?: number; label: string; empty?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const count = children.length;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", update); ro.disconnect(); };
  }, [count]);

  const go = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: "smooth" });
  if (!count) return <div className="tile-empty">{empty ?? "Nothing here yet"}</div>;
  return (
    <div className="carousel">
      <div ref={ref} className="track" style={{ gridTemplateRows: `repeat(${Math.min(rows, count)}, auto)` }} role="list" aria-label={label}>
        {children}
      </div>
      {edge.left && <button className="nav prev" aria-label={`Scroll ${label} left`} onClick={() => go(-1)}>‹</button>}
      {edge.right && <button className="nav next" aria-label={`Scroll ${label} right`} onClick={() => go(1)}>›</button>}
    </div>
  );
}

// A labelled carousel row ("shelf").
export function Shelf({ title, count, action, children, rows, empty }: { title: string; count?: number; action?: ReactNode; children: ReactNode[]; rows?: number; empty?: ReactNode }) {
  return (
    <div className="shelf">
      <div className="shelf-head">
        <h3>{title}{count ? <span className="count">{count}</span> : null}</h3>
        {action}
      </div>
      <Carousel label={title} rows={rows} empty={empty}>{children}</Carousel>
    </div>
  );
}

// ---------- tile ----------

export type TileData = { key: string; title: string; snippet?: string; badges?: Badge[]; meta?: string };

export function Tile({ t, flash, onOpen, wide }: { t: TileData; flash: boolean; onOpen: () => void; wide?: boolean }) {
  return (
    <button role="listitem" className={`tile ${flash ? "flash" : ""} ${wide ? "wide" : ""}`} onClick={onOpen} title="Open">
      <span className="tile-title">{t.title}</span>
      {t.snippet ? <span className="tile-snippet">{t.snippet.replace(/\[\[YOU:|\]\]/g, "").replace(/^#+\s*/gm, "")}</span> : null}
      <span className="tile-foot">
        {t.badges?.slice(0, 2).map((b, i) => <span key={i} className={`badge ${b.tone}`}>{b.text}</span>)}
        {t.meta ? <span className="tile-meta">{t.meta}</span> : null}
      </span>
    </button>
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
