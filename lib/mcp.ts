// Builds the MCP request handler for one user. Used by the MCP route and by the
// health page's self-test.
import { createMcpHandler } from "mcp-handler";
import { registerTools, SERVER_INSTRUCTIONS } from "./tools";

export function mcpHandler(user: string) {
  return createMcpHandler((server) => registerTools(server, user), {
    serverInfo: { name: "persona", version: "0.2.0" },
    instructions: SERVER_INSTRUCTIONS,
  });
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
