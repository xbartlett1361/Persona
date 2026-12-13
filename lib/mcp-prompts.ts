// MCP prompts: the five built-ins plus the prompts people add in the vault
// (team ones for everyone, personal ones for their owner). They appear in the
// connector's prompt menu (in Claude: the "+" menu → the Persona connector).
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { PERSONA_PROMPTS } from "./prompt-library";
import { loadWorkspace } from "./repo";
import { slugify } from "./util";
import type { Item } from "./types";

const message = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] });

// The prompts someone added in the vault that this user may use.
export function addedPrompts(items: Item[], user: string): Item[] {
  return items.filter((i) => i.type === "prompt" && !i.sample && i.status === "active" && (i.scope === "team" || (i.scope === "me" && i.owner === user)));
}

export const addedPromptName = (i: Item) => `${i.scope === "me" ? "my" : "team"}-${slugify(i.title).slice(0, 40) || i.id}`;

export async function registerPrompts(server: McpServer, user: string) {
  for (const p of PERSONA_PROMPTS) {
    if (p.args.length) {
      const shape = Object.fromEntries(p.args.map((a) => [a.name, a.required ? z.string().describe(a.description) : z.string().optional().describe(a.description)]));
      server.registerPrompt(p.id, { title: p.title, description: p.description, argsSchema: z.object(shape) }, (args) => message(p.text(args as Record<string, string>)));
    } else {
      server.registerPrompt(p.id, { title: p.title, description: p.description }, () => message(p.text({})));
    }
  }
  // Added prompts: best effort, so a database hiccup never breaks the connector.
  const items = await loadWorkspace().then((ws) => ws.items).catch(() => [] as Item[]);
  const used = new Set(PERSONA_PROMPTS.map((p) => p.id));
  for (const i of addedPrompts(items, user)) {
    const name = addedPromptName(i);
    if (used.has(name)) continue;
    used.add(name);
    server.registerPrompt(name, { title: i.title, description: i.description || (i.scope === "me" ? "Your prompt from the Persona vault" : "A team prompt from the Persona vault") }, () => message(i.body));
  }
}
