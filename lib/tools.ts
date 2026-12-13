// The MCP tools Claude / ChatGPT can call. The server stores and returns text;
// the AI does the thinking.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { buildContext } from "./context";
import { loadWorkspace, putItem, putAccount, logError } from "./repo";
import { resolveAccount, normalizeSection, slugify, newId, now } from "./util";
import { classifySection, TASK_TYPES } from "./routing";
import { diagnoseText, normalizeSignals, axesOf } from "./accounts";
import { DEFAULT_KIT } from "./kits";
import type { Item, Scope } from "./types";

// Sent to the AI when it connects. ChatGPT may ignore these, so the same rules
// are also in the tool descriptions and the standing instruction.
export const SERVER_INSTRUCTIONS =
  "Persona is the user's shared memory: who they are, who their clients are, and what they've learned. " +
  "Call get_context FIRST, before any writing, research or planning task, every time, and pass the client name if there is one. " +
  "When the user corrects you or states a preference, propose one short rule and ask 'Save this for you or for the team?', then call save_lesson.";

const scope = z.enum(["me", "team"]).describe('"me" = only this user. "team" = everyone on the team.');
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

// Every tool runs inside this: on failure the AI gets what failed and what to do,
// and the error is logged for the health page.
async function safely(tool: string, action: string, fn: () => Promise<string>) {
  try {
    return text(await fn());
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    await logError(tool, reason);
    const db = /fetch|ECONN|timeout|upstash|redis|network|401|403|5\d\d/i.test(reason);
    const fix = db
      ? "Persona's database didn't respond. Wait a few seconds and try again; if it keeps failing, open the Persona home page, which checks the database connection."
      : "Try again. If it keeps failing, open the Persona home page, which lists the last errors.";
    return { content: [{ type: "text" as const, text: `Persona couldn't ${action}: ${reason}. ${fix}` }], isError: true };
  }
}

export function registerTools(server: McpServer, user: string) {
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
        task_type: z.enum(Object.keys(TASK_TYPES) as [string, ...string[]]).optional()
          .describe("Optional. Persona detects the task type from the task text; pass this only to override it."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ task, client, task_type }) =>
      safely("get_context", "load your context", async () =>
        buildContext(await loadWorkspace(), { user, task, account: client, taskType: task_type }).markdown),
  );

  server.registerTool(
    "diagnose_account",
    {
      title: "Diagnose an account",
      description:
        "Returns an account's signals on the workspace's grouping axes (e.g. who pays, deal size, demand, trust needed), its group, and the closest past account. " +
        "If signals are missing, research them and save them with save_client_brief. Call this before drafting for a new account.",
      inputSchema: z.object({ client: z.string().describe("The client or prospect's name.") }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ client }) =>
      safely("diagnose_account", "diagnose the account", async () => {
        const ws = await loadWorkspace();
        const slug = resolveAccount(ws, client);
        const a = ws.accounts.find((x) => x.slug === slug && (!x.sample || ws.config.demoMode));
        return diagnoseText(ws, a, client.trim());
      }),
  );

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
    async ({ rule, scope: who, client }) =>
      safely("save_lesson", "save the lesson", async () => {
        const ws = await loadWorkspace();
        const slug = client?.trim() ? resolveAccount(ws, client) : undefined;
        const name = slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? client!.trim() : undefined;
        const clean = rule.trim();
        const itemScope: Scope = who === "team" ? (slug ? `account:${slug}` : "team") : "me";
        const dupe = ws.items.some(
          (i) => i.type === "lesson" && i.title === clean && i.scope === itemScope && (who === "team" || (i.owner === user && i.account === slug)),
        );
        if (!dupe) {
          await putItem({
            id: newId("l-"), type: "lesson", scope: itemScope, owner: user, title: clean, body: "",
            account: who === "me" ? slug : undefined, source: "chat", status: "active", createdAt: now(), updatedAt: now(),
          });
        }
        const where = who === "team" ? "for the whole team" : `for ${user} only`;
        return `Saved lesson ${where}${name ? `, ${name} only` : ", all clients"}: "${clean}". It's now in the Persona vault.`;
      }),
  );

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
    async ({ section, content, scope: who }) =>
      safely("save_profile", "save that section", async () => {
        const ws = await loadWorkspace();
        const name = normalizeSection(section);
        const existing = ws.items.find(
          (i) => ["profile_section", "skill", "system", "prompt"].includes(i.type) && normalizeSection(i.title) === name &&
            (who === "team" ? i.scope === "team" : i.scope === "me" && i.owner === user),
        );
        const c = classifySection(name);
        const item: Item = existing
          ? { ...existing, body: content.trim(), sample: undefined }
          : who === "team"
            ? { id: `team-${slugify(name)}`, type: c.type, tasks: c.tasks, always: c.always, scope: "team", owner: user, title: name, body: content.trim(), source: "chat", status: "active", createdAt: now(), updatedAt: now() }
            : { id: `me-${user}-${slugify(name)}`, type: "profile_section", always: true, scope: "me", owner: user, title: name, body: content.trim(), source: "chat", status: "active", createdAt: now(), updatedAt: now() };
        await putItem(item);
        const where = who === "team" ? "the team profile" : `${user}'s personal profile`;
        return `${existing ? "Updated" : "Saved"} "${item.title}" in ${where} (${content.trim().length} characters).`;
      }),
  );

  server.registerTool(
    "save_client_brief",
    {
      title: "Save a client brief",
      description:
        "Save or replace the research brief for a client or prospect: who they are, what they do, size, recent news, challenges, opportunities, key people. " +
        "Call this after researching a client get_context had no brief for. Include signals for the grouping axes when you know them " +
        `(default axes: ${DEFAULT_KIT.axes.map((a) => `${a.id} = ${a.name}`).join(", ")}).`,
      inputSchema: z.object({
        client: z.string().describe("The client's name, e.g. 'Acme Inc'."),
        content: z.string().optional().describe("The brief, concise and factual. Leave out to keep the existing brief and only update signals."),
        signals: z.record(z.string(), z.string()).optional()
          .describe('The account\'s value on each grouping axis, e.g. {"who_pays": "SMB", "deal_size": "$5–50K", "demand": "not searching"}.'),
        group: z.string().optional().describe("Only if the user named a group for this account."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ client, content, signals, group }) =>
      safely("save_client_brief", "save the brief", async () => {
        const ws = await loadWorkspace();
        const slug = resolveAccount(ws, client);
        if (!slug) throw new Error("the client name is empty");
        const existing = ws.accounts.find((a) => a.slug === slug);
        const name = existing?.name ?? client.trim().replace(/\.+$/, "");
        const sig = { ...(existing?.signals ?? {}), ...normalizeSignals(ws, signals ?? {}) };
        const brief = content?.trim() || existing?.brief || "";
        await putAccount(
          existing
            ? { ...existing, brief, signals: sig, group: group?.trim() || existing.group, sample: undefined }
            : { slug, name, brief, signals: sig, group: group?.trim() || undefined, owner: user, source: "chat", createdAt: now(), updatedAt: now() },
        );
        const axes = axesOf(ws);
        const missing = axes.filter((a) => !sig[a.id]).map((a) => a.name);
        return `${existing ? "Updated" : "Saved"} ${name}: brief ${content ? "saved" : "unchanged"}, ${Object.keys(sig).length} signals${missing.length ? ` (still missing: ${missing.join(", ")})` : ""}. Shared with the team; only loads for tasks about ${name}.`;
      }),
  );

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
    async ({ title, content, client }) =>
      safely("save_example", "save the example", async () => {
        const ws = await loadWorkspace();
        const slug = client?.trim() ? resolveAccount(ws, client) : undefined;
        await putItem({
          id: newId("e-"), type: "example", scope: slug ? `account:${slug}` : "team", account: slug, owner: user,
          title: title.trim(), body: content.trim(), source: "chat", status: "active", createdAt: now(), updatedAt: now(),
        });
        const name = slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? client : undefined;
        return `Saved example "${title.trim()}"${name ? ` for ${name}` : " (general, any client)"} to the Persona vault.`;
      }),
  );
}
