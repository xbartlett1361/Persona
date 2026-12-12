// The five MCP tools Claude / ChatGPT can call. The server does no AI work:
// it only stores and returns text. The AI does all the thinking.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { buildContext } from "./context";
import {
  getVault, updateVault, resolveClient, normalizeSection, newId, clientName, scopeLabel,
} from "./store";

// Sent to the AI when it connects. Claude reads these; ChatGPT may not, which is
// why the same rules are also in the tool descriptions and the standing instruction.
export const SERVER_INSTRUCTIONS =
  "Persona is the user's shared memory: who they are, who their clients are, and what they've learned. " +
  "Call get_context FIRST, before any writing, research or planning task, every time, and pass the client name if there is one. " +
  "When the user corrects you or states a preference, propose one short rule and ask 'Save this for you or for the team?', then call save_lesson.";

const scope = z.enum(["me", "team"]).describe('"me" = only this user. "team" = everyone on the team.');

// Every tool returns plain text. Errors come back as a readable message instead of crashing the chat.
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (e: unknown) => ({
  content: [{ type: "text" as const, text: `Persona error: ${e instanceof Error ? e.message : String(e)}` }],
  isError: true,
});

export function registerTools(server: McpServer, user: string) {
  // 1. get_context: the only read tool. Marked read-only so ChatGPT allows it everywhere.
  server.registerTool(
    "get_context",
    {
      title: "Get Persona context",
      description:
        "Call this FIRST, before starting any writing, research or planning task, every time. " +
        "Returns the user's voice, the team's skills, saved lessons (hard rules), the client brief and approved examples relevant to this task. " +
        "Pass the client's name whenever the task is for a specific client.",
      inputSchema: z.object({
        task: z.string().describe("What the user wants done, in a sentence, e.g. 'Draft a proposal for Acme'."),
        client: z.string().optional().describe("The client or prospect this task is for, if any."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ task, client }) => {
      try {
        return text(buildContext(await getVault(), user, task, client));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. save_lesson
  server.registerTool(
    "save_lesson",
    {
      title: "Save a lesson",
      description:
        "When the user corrects your output or states a preference, propose the lesson as one short rule and ask 'Save this for you or for the team?' Only call this after they answer. " +
        "Pass client only if the rule applies to that one client.",
      inputSchema: z.object({
        rule: z.string().describe("One short, reusable rule in the imperative, e.g. 'Put pricing before the timeline in proposals.'"),
        scope,
        client: z.string().optional().describe("Only if the rule is specific to one client."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ rule, scope, client }) => {
      try {
        const slug = client?.trim() ? resolveClient(await getVault(), client) : undefined;
        const clean = rule.trim();
        const v = await updateVault((v) => {
          // Skip exact duplicates (e.g. if the AI retries).
          const dupe = v.lessons.some(
            (l) => l.rule === clean && l.scope === scope && l.client === slug && (scope === "team" || l.user === user),
          );
          if (!dupe) {
            v.lessons.push({ id: newId(), rule: clean, scope, user, client: slug, createdAt: new Date().toISOString() });
          }
        });
        const where = scope === "team" ? "for the whole team" : `for ${user} only`;
        const forClient = slug ? `, ${clientName(v, slug)} only` : ", all clients";
        return text(`Saved lesson ${where}${forClient}: "${clean}". It's now in the Persona vault (${scopeLabel(scope, user)}).`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. save_profile
  server.registerTool(
    "save_profile",
    {
      title: "Save a profile section",
      description:
        "Save how the user or team writes and works: voice, email style, proposal structure, PDF format, research method, outbound, etc. " +
        "Use this after analysing their finished work. Overwrites that section, so include everything worth keeping. " +
        'scope "me" = this user\'s personal profile; scope "team" = the agency\'s shared voice and skills.',
      inputSchema: z.object({
        section: z.string().describe("Short section name, e.g. 'voice', 'proposal', 'email', 'research', 'pdf format', 'outbound'."),
        content: z.string().describe("The full guidance for this section, written as instructions another writer could follow."),
        scope,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ section, content, scope }) => {
      try {
        const name = normalizeSection(section);
        let replaced = false;
        await updateVault((v) => {
          if (scope === "team") {
            replaced = name in v.team;
            v.team[name] = content.trim();
          } else {
            v.profiles[user] ??= {};
            replaced = name in v.profiles[user];
            v.profiles[user][name] = content.trim();
          }
        });
        const where = scope === "team" ? "the team profile" : `${user}'s personal profile`;
        return text(`${replaced ? "Updated" : "Saved"} "${name}" in ${where} (${content.trim().length} characters).`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. save_client_brief
  server.registerTool(
    "save_client_brief",
    {
      title: "Save a client brief",
      description:
        "Save or replace the research brief for a client or prospect: who they are, what they do, size, recent news, challenges, opportunities, key people. " +
        "Call this after researching a client get_context had no brief for.",
      inputSchema: z.object({
        client: z.string().describe("The client's name, e.g. 'Acme Inc'."),
        content: z.string().describe("The brief, concise and factual."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ client, content }) => {
      try {
        const slug = resolveClient(await getVault(), client);
        if (!slug) return fail("Client name is empty.");
        let existed = false;
        const v = await updateVault((v) => {
          existed = !!v.clients[slug];
          v.clients[slug] = { name: v.clients[slug]?.name ?? client.trim().replace(/\.+$/, ""), brief: content.trim() };
        });
        return text(`${existed ? "Updated" : "Saved"} the client brief for ${v.clients[slug].name}. It's shared with the team and only loads for tasks about ${v.clients[slug].name}.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. save_example
  server.registerTool(
    "save_example",
    {
      title: "Save an approved example",
      description:
        "When the user approves a final output, offer to save it as an example. Only call this after they say yes. " +
        "Pass client if the work was for a specific client.",
      inputSchema: z.object({
        title: z.string().describe("Short title, e.g. 'Proposal: Acme rebrand'."),
        content: z.string().describe("The full approved text."),
        client: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ title, content, client }) => {
      try {
        const slug = client?.trim() ? resolveClient(await getVault(), client) : undefined;
        const v = await updateVault((v) => {
          v.examples.push({
            id: newId(), title: title.trim(), content: content.trim(), client: slug, user, createdAt: new Date().toISOString(),
          });
        });
        return text(`Saved example "${title.trim()}"${slug ? ` for ${clientName(v, slug)}` : " (general, any client)"} to the Persona vault.`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
