// Home page: a setup check, so you can confirm the deploy worked.
// It shows the secret's length and first 3 characters (never the whole thing),
// so you can confirm the deployed value matches what you're typing.
import { storageMode, expectedSecret, secretWarnings } from "@/lib/store";

export const dynamic = "force-dynamic";

export default function Home() {
  const secret = expectedSecret();
  const warnings = secret ? secretWarnings() : [];
  const dbSet = storageMode === "redis";
  return (
    <main className="home">
      <h1>Persona</h1>
      <p className="muted">Demo server status</p>
      <ul>
        <li>
          {secret ? "✅" : "❌"} DEMO_SECRET{" "}
          {secret
            ? <>is set: <b>{secret.length} characters</b>, starts with <code>{secret.slice(0, 3)}</code></>
            : "is missing: add it in Vercel → Settings → Environment Variables, then redeploy"}
        </li>
        {warnings.map((w) => <li key={w}>⚠️ DEMO_SECRET {w}</li>)}
        <li>{dbSet ? "✅" : "❌"} Upstash Redis {dbSet ? "is connected" : "is not connected: add it in Vercel → Storage, then redeploy"}</li>
      </ul>
      <p className="muted">Open the vault at /vault/YOUR_SECRET</p>
    </main>
  );
}
