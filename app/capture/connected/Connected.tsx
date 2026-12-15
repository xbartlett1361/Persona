"use client";
import { useEffect, useState } from "react";

type Status = "connected" | "waiting" | "unknown";

export default function Connected({ code }: { code: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (status === "connected" || tries > 30) return;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/capture/ping?c=${encodeURIComponent(code)}`, { cache: "no-store" });
        setStatus(((await r.json()).status as Status) ?? "unknown");
      } catch { setStatus("waiting"); }
      setTries((n) => n + 1);
    }, tries ? 1000 : 0);
    return () => clearTimeout(t);
  }, [code, status, tries]);

  const done = status === "connected";
  const gaveUp = !done && (status === "unknown" || tries > 30);
  return (
    <main className="admin capture connected">
      <section className="ws done-box" aria-live="polite">
        {done ? (
          <>
            <h1 data-testid="connected">Phone connected ✓</h1>
            <p className="big-line">Share any screenshot → <b>Save to Persona</b></p>
          </>
        ) : gaveUp ? (
          <>
            <h1>Not connected</h1>
            <p className="big-line">Open Persona → Capture → <b>Connect</b></p>
          </>
        ) : (
          <h1>Connecting…</h1>
        )}
      </section>
    </main>
  );
}
