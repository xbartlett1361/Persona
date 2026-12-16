"use client";
// Plays the chat app for the card preview: loads each card in a sandboxed
// iframe, connects through the MCP Apps bridge (AppBridge), sends it the tool
// result, and logs every tool call the card makes instead of saving.
import { useEffect, useRef, useState } from "react";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Brand } from "@/components/Brand";

type CardSpec = { id: string; title: string; tool: string; html: string; data: object; text: string };
type LogLine = { card: string; tool: string; args: unknown };

function Frame({ c, onCall }: { c: CardSpec; onCall: (l: LogLine) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  const [status, setStatus] = useState("connecting…");

  useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let bridge: AppBridge | undefined;
    // Connect before the card loads: the card says hello as soon as its script runs.
    const start = async () => {
      const win = iframe.contentWindow;
      if (!win) return;
      bridge = new AppBridge(null, { name: "Persona card preview", version: "1.0.0" }, { openLinks: {}, serverTools: {}, updateModelContext: { text: {} }, message: { text: {} } });
      bridge.oncalltool = async (params) => {
        onCall({ card: c.id, tool: params.name, args: params.arguments });
        return { content: [{ type: "text", text: `Preview only: ${params.name} was not saved.` }] };
      };
      bridge.onmessage = async (params) => {
        const text = (params.content ?? []).map((x) => ("text" in x ? x.text : "")).join("\n");
        onCall({ card: c.id, tool: "message", args: text });
        return {};
      };
      bridge.onopenlink = async ({ url }) => { window.open(url, "_blank"); return {}; };
      bridge.onupdatemodelcontext = async () => ({});
      bridge.onsizechange = ({ height: h }) => { if (h) setHeight(Math.ceil(h) + 2); };
      bridge.oninitialized = () => {
        setStatus("connected");
        void bridge!.sendToolInput({ arguments: {} });
        void bridge!.sendToolResult({ content: [{ type: "text", text: c.text }], structuredContent: c.data as Record<string, unknown> });
      };
      await bridge.connect(new PostMessageTransport(win, win));
      iframe.srcdoc = c.html;
    };
    void start();
    return () => { void bridge?.close(); };
  }, [c, onCall]);

  return (
    <div className="card-frame" data-card={c.id}>
      <div className="card-frame-head"><b>{c.title}</b> <span className={`live-dot ${status === "connected" ? "" : "off"}`} role="img" aria-label={status} title={`${c.tool} · ${status}`} /></div>
      <iframe ref={ref} title={c.title} sandbox="allow-scripts allow-forms allow-popups" style={{ height }} />
      <details className="fold">
        <summary>Text</summary>
        <pre>{c.text}</pre>
      </details>
    </div>
  );
}

export default function CardsPreview({ secret, cards }: { secret: string; cards: CardSpec[] }) {
  const [log, setLog] = useState<LogLine[]>([]);
  const onCall = useRef((l: LogLine) => setLog((x) => [...x, l])).current;
  return (
    <main className="admin cards-preview">
      <header className="top">
        <Brand><span className="ws-name">Cards</span></Brand>
        <a className="btn" href={`/vault/${encodeURIComponent(secret)}`}>Vault</a>
      </header>
      <div className="cards-grid">
        {cards.map((c) => <Frame key={c.id} c={c} onCall={onCall} />)}
      </div>
      <details className="fold call-fold" open={log.length > 0}>
        <summary>Log · {log.length}</summary>
        <ol className="call-log">
          {log.map((l, i) => <li key={i}><code>{l.tool}</code> from card {l.card}: <code>{JSON.stringify(l.args)}</code></li>)}
        </ol>
      </details>
    </main>
  );
}
