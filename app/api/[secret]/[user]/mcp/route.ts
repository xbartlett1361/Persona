// The MCP endpoint Claude and ChatGPT connect to:
//   https://YOUR-APP.vercel.app/api/YOUR_SECRET/xander/mcp
// The secret proves it's you; the user name decides whose personal profile and lessons are used.
import { createMcpHandler } from "mcp-handler";
import { registerTools, SERVER_INSTRUCTIONS } from "@/lib/tools";
import { isValidSecret, normalizeUser } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ secret: string; user: string }> };

async function handle(req: Request, { params }: Ctx) {
  const { secret, user } = await params;
  if (!isValidSecret(secret)) return new Response("Not found", { status: 404 });

  // Build a small MCP server for this request, with the user baked in.
  const handler = createMcpHandler((server) => registerTools(server, normalizeUser(user)), {
    serverInfo: { name: "persona", version: "0.1.0" },
    instructions: SERVER_INSTRUCTIONS,
  });
  return handler(req);
}

export { handle as GET, handle as POST, handle as DELETE };
