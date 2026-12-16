"use client";
// v8 onboarding: pick your role, get its System pack. Each System shows what you get every time and what it
// saves; tap one to see how it works. One tap installs the picked ones for the team.
import { useEffect, useState } from "react";
import { hoursLabel, packForKit, type PackView } from "@/lib/packs";
import { SystemExplain } from "../../vault/[secret]/Systems";

export function PackPicker({ api, by, onInstalled, compact }: { api: string; by: string; onInstalled?: (n: number) => void; compact?: boolean }) {
  const [packs, setPacks] = useState<PackView[] | null>(null);
  const [pack, setPack] = useState("gtm");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    fetch(api).then((r) => r.json()).then((d) => { setPacks(d.packs ?? []); setPack(packForKit(d.ws?.config?.kit)); })
      .catch(() => setMsg({ ok: false, text: "Couldn't load the Systems. Reload to try again." }));
  }, [api]);
  const p = packs?.find((x) => x.id === pack);
  if (!p) return <p className="one" data-testid="packs-loading">{msg?.text ?? "Loading…"}</p>;
  const picked = p.systems.filter((s) => !s.installed && !off.has(s.id));
  const total = picked.reduce((n, s) => n + s.minutes, 0);
  const toggle = (id: string) => setOff((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const install = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "systems.install", pack: p.id, ids: picked.map((s) => s.id), by }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "failed");
      setPacks(d.packs ?? packs);
      setMsg({ ok: true, text: `✓ ${picked.length} System${picked.length === 1 ? "" : "s"} installed` });
      onInstalled?.(picked.length);
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="packs" data-testid="packs">
      <div className="seg" role="group" aria-label="Your role">
        {packs!.map((x) => <button key={x.id} className={`pill ${x.id === pack ? "dark" : "ring"}`} aria-pressed={x.id === pack} onClick={() => { setPack(x.id); setOpen(null); setMsg(null); }}>{x.name}</button>)}
      </div>
      {!compact && <p className="pack-who">{p.who}</p>}
      <p className="pack-total" data-testid="pack-total"><b>{picked.length} System{picked.length === 1 ? "" : "s"}</b>{total ? <> · <span className="gain">{hoursLabel(total)} a week back</span></> : null}</p>
      <ul className="pack-list">
        {p.systems.map((s) => (
          <li key={s.id} className={`pack-sys${s.installed ? " done" : ""}${open === s.id ? " open" : ""}`} data-sys={s.id}>
            <input type="checkbox" aria-label={`Install ${s.name}`} checked={s.installed || !off.has(s.id)} disabled={s.installed} onChange={() => toggle(s.id)} />
            <button className="pack-name" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
              <span className="pack-line"><b>{s.name}</b><span className="pack-saves">{s.installed ? "Installed" : s.saves.replace(/^Saves /, "")}</span></span>
              <span className="pack-out">{s.preview.outcome}</span>
            </button>
            {open === s.id && <SystemExplain p={s.preview} />}
          </li>
        ))}
      </ul>
      <button className="pill dark wide" data-testid="pack-install" disabled={!picked.length || busy} onClick={install}>
        {busy ? "Installing…" : picked.length ? `Install ${picked.length} System${picked.length === 1 ? "" : "s"}` : "All installed"}
      </button>
      {msg && <p className={msg.ok ? "ok-line" : "err-line"} role="status">{msg.text}</p>}
    </div>
  );
}
