// Status / health page. Public, so it never shows the secret itself, only its
// length and first 3 characters so you can check the deployed value.
import { googleEnabled } from "@/lib/google";
import { storageMode, kv } from "@/lib/kv";
import { expectedSecret, secretWarnings } from "@/lib/util";
import { recentErrors, type LoggedError } from "@/lib/repo";
import { mcpSelfTest } from "@/lib/mcp";
import { Brand } from "@/components/Brand";

export const dynamic = "force-dynamic";

export default async function Home() {
  const secret = expectedSecret();
  const warnings = secret ? secretWarnings() : [];

  let db = { ok: false, detail: storageMode === "memory" ? "local test mode (PERSONA_MEMORY_MODE=1): nothing is kept" : "not connected. Open /admin/YOUR_SECRET: it names the variable to add" };
  let errors: LoggedError[] = [];
  if (storageMode === "redis") {
    try {
      db = (await kv().ping()) ? { ok: true, detail: "connected" } : { ok: false, detail: "didn't answer ping" };
      errors = await recentErrors(5);
    } catch (e) {
      db = { ok: false, detail: `connection failed: ${e instanceof Error ? e.message : e}` };
    }
  }
  const mcp = await mcpSelfTest();
  const anthropic = process.env.ANTHROPIC_API_KEY?.trim();

  return (
    <main className="home">
      <h1 className="sr-only">Persona</h1>
      <Brand />
      <p className="muted">Health check for this deployment</p>
      <ul className="health">
        <li>
          {secret ? "✅" : "❌"} DEMO_SECRET{" "}
          {secret
            ? <>is set: <b>{secret.length} characters</b>, starts with <code>{secret.slice(0, 3)}</code></>
            : "is missing: add it in Vercel → Settings → Environment Variables, then redeploy"}
        </li>
        {warnings.map((w) => <li key={w}>⚠️ DEMO_SECRET {w}</li>)}
        <li>{db.ok ? "✅" : "❌"} Database: {db.detail}</li>
        <li>{mcp.ok ? "✅" : "❌"} MCP endpoint self-test: {mcp.detail}</li>
        <li>{anthropic ? "✅" : "➖"} ANTHROPIC_API_KEY {anthropic ? "is set: the optional upload-here path on /start can use API credits. Delete it to make sure nothing bills." : "not set (fine: onboarding runs free inside your AI chat)"}</li>
        <li>{googleEnabled() ? "✅ Google import is on" : "➖ Google import is off (optional; see SETUP.md)"}</li>
      </ul>
      <h2 className="h-small">Last tool errors</h2>
      {errors.length ? (
        <ul className="errors">
          {errors.map((e, i) => (
            <li key={i}><code>{new Date(e.at).toLocaleString()}</code> · <b>{e.where}</b>: {e.message}</li>
          ))}
        </ul>
      ) : <p className="muted">None.</p>}
      <div className="home-links">
        <span className="muted">Open the vault at <code>/vault/YOUR_SECRET</code> and onboarding at <code>/start/YOUR_SECRET</code>.</span>
      </div>
    </main>
  );
}
