// The MCP endpoint Claude and ChatGPT connect to:
//   https://YOUR-APP.vercel.app/api/YOUR_SECRET/xander/mcp
// The secret proves it's you; the user name decides whose personal items are used.
import { mcpHandler } from "@/lib/mcp";
import { loadWorkspace } from "@/lib/repo";
import { normalizeUser, WRONG_SECRET } from "@/lib/util";
import { scoped } from "@/lib/access";
import { guarded } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ secret: string; user: string }> };

async function handle(req: Request, { params }: Ctx) {
  const { secret, user } = await params;
  const who = normalizeUser(user);
  // Offboarded members are cut off. (If the database is down, let the tools report it.)
  const m = await loadWorkspace().then((ws) => ws.members.find((x) => x.id === who)).catch(() => undefined);
  if (m?.status === "left") {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: `${m.name} has left the team, so this Persona connector is switched off. An admin can reactivate them in the vault.` } }, { status: 403 });
  }
  // Cards link back to the vault on the same domain the connector uses.
  return mcpHandler(who, { vault: `${new URL(req.url).origin}/vault/${secret}` })(req);
}

// The master secret follows the workspace marked active on the admin page; a workspace secret opens
// only its own workspace. A wrong secret gets a readable JSON-RPC error, so the chat shows what's wrong.
const wrong = () => Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: WRONG_SECRET } }, { status: 403 });
const route = (req: Request, ctx: Ctx) => guarded(async () => scoped((await ctx.params).secret, () => handle(req, ctx), wrong, req));
export { route as GET, route as POST, route as DELETE };
