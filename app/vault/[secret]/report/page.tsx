// The Monday report: /vault/YOUR_SECRET/report. One screen, five lines; each opens its detail.
import { isValidSecret, cleanSecret, decodeSegment } from "@/lib/util";
import { loadWorkspace } from "@/lib/repo";
import { pinned } from "@/lib/scope";
import { activeWorkspace } from "@/lib/workspaces";
import { mondayReport } from "@/lib/report";
import { Brand } from "@/components/Brand";

export const dynamic = "force-dynamic";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default async function ReportPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!isValidSecret(secret)) return <main className="home"><h1>Wrong secret</h1></main>;
  const safe = encodeURIComponent(cleanSecret(decodeSegment(secret)));
  const { ws, meta } = await pinned(async () => ({ ws: await loadWorkspace(), meta: await activeWorkspace() }));
  const r = mondayReport(ws);
  const vault = `/vault/${safe}`;
  const href = (d: { run?: string; account?: string }) => (d.run ? `${vault}?run=${encodeURIComponent(d.run)}` : d.account ? `${vault}?account=${encodeURIComponent(d.account)}` : undefined);
  return (
    <main className="report">
      <header className="top">
        <Brand><span className="ws-name">{meta.name}</span></Brand>
        <a className="btn" href={vault}>Vault</a>
      </header>
      <h1>{day(r.from)} – {day(r.to)}</h1>
      <ol className="report-lines">
        {r.lines.map((l) => (
          <li key={l.key} data-line={l.key}>
            <details>
              <summary>
                <span className="report-label">{l.label}</span>
                <b className="report-value">{l.value}</b>
                {l.key === "learned" && l.detail.length > 0 && (
                  <span className="report-top">{l.detail.slice(0, 3).map((d) => d.text).join(" · ")}</span>
                )}
              </summary>
              {l.detail.length ? (
                <ul className="report-detail">
                  {l.detail.map((d, i) => {
                    const h = href(d);
                    return <li key={i}>{h ? <a href={h}>{d.text}</a> : d.text}{d.sub && <span className="muted"> · {d.sub}</span>}</li>;
                  })}
                </ul>
              ) : <p className="muted">None</p>}
            </details>
          </li>
        ))}
      </ol>
    </main>
  );
}
