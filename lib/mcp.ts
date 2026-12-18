// Builds the MCP request handler for one user. Used by the MCP route and by the
// health page's self-test.
import { createMcpHandler } from "mcp-handler";
import { registerTools, SERVER_INSTRUCTIONS, type ToolOptions } from "./tools";
import { registerPrompts } from "./mcp-prompts";
import { LEGACY, legacyCall } from "./tool-names";

// A call to one of the 23 old tool names (a chat's cached tool list, a card rendered before v9 P7)
// becomes a call to save / vault / system.
type Rpc = { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
export async function aliasOldTools(req: Request): Promise<Request> {
  if (req.method !== "POST") return req;
  const raw = await req.clone().text();
  if (!raw.includes('"tools/call"')) return req;
  let body: Rpc | Rpc[];
  try { body = JSON.parse(raw); } catch { return req; }
  let changed = false;
  for (const m of Array.isArray(body) ? body : [body]) {
    if (m?.method !== "tools/call" || !m.params?.name || !LEGACY[m.params.name]) continue;
    const c = legacyCall(m.params.name, m.params.arguments ?? {});
    m.params.name = c.name; m.params.arguments = c.args; changed = true;
  }
  if (!changed) return req;
  const headers = new Headers(req.headers);
  headers.delete("content-length"); // the body changed length
  return new Request(req.url, { method: "POST", headers, body: JSON.stringify(body) });
}

export function mcpHandler(user: string, opts: ToolOptions = {}) {
  const handler = createMcpHandler(async (server) => {
    registerTools(server, user, opts);
    await registerPrompts(server, user);
  }, {
    serverInfo: { name: "persona", version: "0.3.0" },
    instructions: SERVER_INSTRUCTIONS,
  });
  return async (req: Request) => handler(await aliasOldTools(req));
}

// Health check: ask our own MCP server for its tool list, in-process (no network).
export async function mcpSelfTest(): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await mcpHandler("healthcheck")(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    const body = await res.text();
    const line = body.split("\n").find((l) => l.startsWith("data:"));
    const json = JSON.parse(line ? line.slice(5) : body);
    const names: string[] = json.result?.tools?.map((t: { name: string }) => t.name) ?? [];
    return names.length
      ? { ok: true, detail: `${names.length} tools answering (${names.join(", ")})` }
      : { ok: false, detail: `no tools returned (HTTP ${res.status})` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
