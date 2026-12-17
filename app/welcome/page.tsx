// After an invite: the connector link for Claude, the capture key (masked) and the way to the vault.
// Only the workspace the session cookie opens, nothing else.
import { headers } from "next/headers";
import { pageAccess, ME } from "@/lib/access";
import { getWorkspace } from "@/lib/workspaces";
import { inWorkspace } from "@/lib/scope";
import { listCaptureKeys, createCaptureKey } from "@/lib/capture";
import { Brand } from "@/components/Brand";
import WelcomeView from "./WelcomeView";

export const dynamic = "force-dynamic";

export default async function Welcome() {
  const p = await pageAccess(ME);
  if (!p) {
    return (
      <main className="home join">
        <Brand />
        <h1>Open your invite link first</h1>
        <p>This browser isn&apos;t signed in to a Persona workspace. Open the invite link you were sent and press the button.</p>
      </main>
    );
  }
  const meta = await getWorkspace(p.access.ws);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const key = await inWorkspace(p.access.ws, async () => (await listCaptureKeys(p.user)).at(-1) ?? createCaptureKey(p.user, "iPhone and Mac"));
  return (
    <WelcomeView
      name={meta?.name ?? "Your workspace"}
      connector={`${origin}/api/${encodeURIComponent(p.secret)}/${p.user}/mcp`}
      captureKey={key.key}
      vault="/vault/me"
    />
  );
}
