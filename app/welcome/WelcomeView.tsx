"use client";
// The welcome page's copy buttons. The connector link and the capture key are shown masked.
import { useState } from "react";
import { Brand } from "@/components/Brand";
import { maskKey } from "@/lib/capture-shared";

const maskLink = (url: string) => url.replace(/\/api\/([^/]+)\//, (_, s: string) => `/api/${maskKey(decodeURIComponent(s))}/`);

function Copy({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button className="btn" onClick={async () => {
      try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 2000); }
      catch { prompt("Copy this:", value); }
    }}>{done ? "Copied ✓" : label}</button>
  );
}

export default function WelcomeView({ name, connector, captureKey, vault }: { name: string; connector: string; captureKey: string; vault: string }) {
  return (
    <main className="home join welcome">
      <Brand />
      <h1>{name}</h1>
      <ol className="welcome-steps">
        <li>
          <h2>Add Persona to Claude</h2>
          <p>Claude → Settings → Connectors → <b>Add custom connector</b>. Name: Persona. Paste this link.</p>
          <p className="welcome-value"><code data-testid="connector">{maskLink(connector)}</code><Copy value={connector} label="Copy link" /></p>
        </li>
        <li>
          <h2>Ask for a draft</h2>
          <p>In a new chat with Persona on, ask for something you write often, like &quot;Write a cold email to a gym owner about our booking app.&quot; Claude shows a review card under the draft. Correct it once; Persona remembers.</p>
        </li>
        <li>
          <h2>Optional: save notes from your phone or browser</h2>
          <p>Your capture key can only add notes. It can&apos;t read anything.</p>
          <p className="welcome-value"><code data-testid="capture-key">{maskKey(captureKey)}</code><Copy value={captureKey} label="Copy key" /></p>
        </li>
      </ol>
      <p><a className="btn primary" href={vault}>Open my vault</a></p>
      <p className="muted">Keep the link private: anyone with it can use your Persona.</p>
    </main>
  );
}
