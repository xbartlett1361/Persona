// The MCP endpoint Claude and ChatGPT connect to:
//   https://YOUR-APP.vercel.app/api/YOUR_SECRET/xander/mcp
// The secret proves it's you; the user name decides whose personal items are used.
import { mcpHandler } from "@/lib/mcp";
import { isValidSecret, normalizeUser, WRONG_SECRET } from "@/lib/util";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ secret: string; user: string }> };

async function handle(req: Request, { params }: Ctx) {
  const { secret, user } = await params;
  if (!isValidSecret(secret)) {
    // A readable JSON-RPC error instead of a bare 404, so the chat shows what's wrong.
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: WRONG_SECRET } }, { status: 404 });
  }
  return mcpHandler(normalizeUser(user))(req);
}

export { handle as GET, handle as POST, handle as DELETE };
