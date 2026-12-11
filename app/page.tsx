// Home page: a setup check, so you can confirm the deploy worked without exposing the secret.
import { storageMode } from "@/lib/store";

export const dynamic = "force-dynamic";

export default function Home() {
  const secretSet = !!process.env.DEMO_SECRET;
  const dbSet = storageMode === "redis";
  return (
    <main className="home">
      <h1>Persona</h1>
      <p className="muted">Demo server status</p>
      <ul>
        <li>{secretSet ? "✅" : "❌"} DEMO_SECRET {secretSet ? "is set" : "is missing: add it in Vercel → Settings → Environment Variables, then redeploy"}</li>
        <li>{dbSet ? "✅" : "❌"} Upstash Redis {dbSet ? "is connected" : "is not connected: add it in Vercel → Storage, then redeploy"}</li>
      </ul>
      <p className="muted">Open the vault at /vault/YOUR_SECRET</p>
    </main>
  );
}
