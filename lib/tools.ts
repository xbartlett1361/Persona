// The MCP tools Claude / ChatGPT can call. The server stores and returns text;
// the AI does the thinking.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { buildContext, canSeeAccount } from "./context";
import { loadWorkspace, putItem, putAccount, putRun, logError } from "./repo";
import { resolveAccount, normalizeSection, slugify, newId, now } from "./util";
import { linkAccount } from "./linking";
import { classifySection, TASK_TYPES } from "./routing";
import { diagnoseText, normalizeSignals, axesOf } from "./accounts";
import { DEFAULT_KIT } from "./kits";
import type { Item, Scope, Outcome, Account } from "./types";
import { initialLessonStatus, OUTCOME_LABEL, lessonFlags } from "./judging";
import { learnedRecords } from "./onboard-records";
import type { Learned } from "./prompts";

// What the user sees when a save can't happen from this app (ChatGPT plans that
// only allow read tools, or a member set to read-only in the vault).
export const READ_ONLY = "Saving isn't available in this app. Open the vault to save.";

// Sent to the AI when it connects. ChatGPT may ignore these, so the same rules
// are also in the tool descriptions and the standing instruction.
export const SERVER_INSTRUCTIONS =
  "Persona is the user's shared memory: who they are, who their clients are, and what they've learned. " +
  "Call get_context FIRST, before any writing, research or planning task, every time, and pass the client name if there is one. " +
  "When the user corrects you or states a preference, propose one short rule and ask 'Save this for you or for the team?', then call save_lesson. " +
  "When the user shares their own past work so you can learn how they work, follow the save_onboarding steps. " +
  `If this app won't let you call a save tool, or a save is refused, tell the user exactly: "${READ_ONLY}"`;

const scope = z.enum(["me", "team"]).describe('"me" = only this user. "team" = everyone on the team.');
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const notAssigned = (user: string, name: string) =>
  `${user} isn't assigned to ${name}. Ask the account's owner to assign it in the Persona vault (Team → People).`;

// Write tools: refuse politely for read-only members, otherwise run normally.
async function writing(tool: string, action: string, user: string, fn: () => Promise<string>) {
  const m = await loadWorkspace().then((ws) => ws.members.find((x) => x.id === user)).catch(() => undefined);
  if (m?.readOnly) return text(READ_ONLY);
  return safely(tool, action, fn);
}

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
        "Pass the client's name whenever the task is for a specific client. " +
        "Diagnose the account first, reuse reasoning but never sentences from another client, and end your output with the 'Persona rationale' block it gives you. " +
        "It returns a run ID: keep it for record_outcome.",
      inputSchema: z.object({
        task: z.string().describe("What the user wants done, in a sentence, e.g. 'Draft a proposal for Acme'."),
        client: z.string().optional().describe("The client or prospect this task is for, if any."),
        task_type: z.enum(Object.keys(TASK_TYPES) as [string, ...string[]]).optional()
          .describe("Optional. Persona detects the task type from the task text; pass this only to override it."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ task, client, task_type }) =>
      safely("get_context", "load your context", async () => {
        let ws = await loadWorkspace();
        // Every run links to an account: the client given, one named in the task,
        // or a new account for a company named in the task.
        const link = linkAccount(ws, task, client);
        let created: Account | undefined;
        const me = ws.members.find((m) => m.id === user);
        if (link?.isNew && !me?.readOnly) {
          const slug = resolveAccount(ws, link.name);
          if (slug && !ws.accounts.some((a) => a.slug === slug)) {
            created = { slug, name: link.name.replace(/\.+$/, ""), brief: "", signals: {}, owner: user, source: "chat", createdAt: now(), updatedAt: now() };
            await putAccount(created);
            ws = { ...ws, accounts: [...ws.accounts, created] };
          }
        }
        const r = buildContext(ws, { user, task, account: link?.name, taskType: task_type });
        await putRun(r.run);
        if (!created) return r.markdown;
        const axes = axesOf(ws);
        const note = `New account: Persona created "${created.name}" for this run. Before drafting, research ${created.name} and call save_client_brief with a short brief and every signal (${axes.map((a) => a.id).join(", ")}). Mark anything you can't confirm as a guess. diagnose_account shows what's still missing.`;
        return r.markdown.replace(/^(Run ID: .*)$/m, `$1\n${note}`);
      }),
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
        if (a && !canSeeAccount(ws, user, a.slug)) return notAssigned(user, a.name);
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
        standing: z.boolean().optional()
          .describe("true if the user said this is a standing rule. Otherwise a lesson for a new kind of account starts as a trial until it wins."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ rule, scope: who, client, standing }) =>
      writing("save_lesson", "save the lesson", user, async () => {
        const ws = await loadWorkspace();
        const slug = client?.trim() ? resolveAccount(ws, client) : undefined;
        const name = slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? client!.trim() : undefined;
        if (slug && ws.accounts.some((a) => a.slug === slug) && !canSeeAccount(ws, user, slug)) throw new Error(notAssigned(user, name!));
        const clean = rule.trim();
        const itemScope: Scope = who === "team" ? (slug ? `account:${slug}` : "team") : "me";
        const dupe = ws.items.some(
          (i) => i.type === "lesson" && i.title === clean && i.scope === itemScope && (who === "team" || (i.owner === user && i.account === slug)),
        );
        const status = initialLessonStatus(ws, slug, !!standing);
        if (!dupe) {
          await putItem({
            id: newId("l-"), type: "lesson", scope: itemScope, owner: user, title: clean, body: "",
            account: who === "me" ? slug : undefined, source: "chat", status, createdAt: now(), updatedAt: now(),
          });
        }
        const where = who === "team" ? "for the whole team" : `for ${user} only`;
        const trial = status === "trial" && !dupe ? " It starts as a trial because this is a new kind of account; one win promotes it." : "";
        return `Saved lesson ${where}${name ? `, ${name} only` : ", all clients"}: "${clean}". It's now in the Persona vault.${trial}`;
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
      writing("save_profile", "save that section", user, async () => {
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
      writing("save_client_brief", "save the brief", user, async () => {
        const ws = await loadWorkspace();
        const slug = resolveAccount(ws, client);
        if (!slug) throw new Error("the client name is empty");
        const existing = ws.accounts.find((a) => a.slug === slug);
        if (existing && !canSeeAccount(ws, user, slug)) throw new Error(notAssigned(user, existing.name));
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
        "Pass client if the work was for a specific client. Also pass pattern_notes (the reusable structure and angle, with no client names or sentences) " +
        "and why_it_worked: other similar accounts get those notes, never the content.",
      inputSchema: z.object({
        title: z.string().describe("Short title, e.g. 'Proposal: Acme rebrand'."),
        content: z.string().describe("The full approved text."),
        client: z.string().optional(),
        pattern_notes: z.string().optional()
          .describe("The reasoning to reuse: structure, angle, order of arguments. No client names, no copied sentences."),
        why_it_worked: z.string().optional().describe("One or two lines on why this worked for this kind of account."),
        run_id: z.string().optional().describe("The run ID get_context gave you for this work, if you have it."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ title, content, client, pattern_notes, why_it_worked, run_id }) =>
      writing("save_example", "save the example", user, async () => {
        const ws = await loadWorkspace();
        const slug = client?.trim() ? resolveAccount(ws, client) : undefined;
        const acct = slug ? ws.accounts.find((a) => a.slug === slug) : undefined;
        if (acct && !canSeeAccount(ws, user, acct.slug)) throw new Error(notAssigned(user, acct.name));
        const run = run_id ? ws.runs.find((r) => r.id === run_id.trim()) : undefined;
        await putItem({
          id: newId("e-"), type: "example", scope: slug ? `account:${slug}` : "team", account: slug, owner: user,
          title: title.trim(), body: content.trim(), source: "chat", status: "active", createdAt: now(), updatedAt: now(),
          patternNotes: pattern_notes?.trim() || undefined, why: why_it_worked?.trim() || undefined,
          // Snapshot the account's signals so the notes still match similar accounts if the account changes later.
          signals: acct?.signals && Object.keys(acct.signals).length ? { ...acct.signals } : undefined,
          group: acct?.group, tasks: run && run.taskType !== "unclear" ? [run.taskType] : undefined, runId: run?.id,
        });
        const name = acct?.name ?? (slug ? client : undefined);
        const notes = pattern_notes?.trim() ? " Its pattern notes will help similar accounts; its text stays with this client." : slug ? " Tip: add pattern_notes so similar accounts can learn from it." : "";
        return `Saved example "${title.trim()}"${name ? ` for ${name}` : " (general, any client)"} to the Persona vault.${notes}`;
      }),
  );

  server.registerTool(
    "record_outcome",
    {
      title: "Record how it went",
      description:
        "When the user says how a piece of work turned out (they replied, booked a meeting, won, lost, or got no response), record it against the run ID get_context gave you. " +
        "Persona uses outcomes to judge which lessons work for which kinds of accounts.",
      inputSchema: z.object({
        run_id: z.string().describe("The run ID from get_context, e.g. 'r-…'."),
        outcome: z.enum(["replied", "meeting", "won", "lost", "no_response"]),
        note: z.string().optional().describe("Optional short note, e.g. 'they asked for a smaller pilot'."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ run_id, outcome, note }) =>
      writing("record_outcome", "record the outcome", user, async () => {
        const ws = await loadWorkspace();
        const run = ws.runs.find((r) => r.id === run_id.trim());
        if (!run) throw new Error(`no run with ID "${run_id}". Use the run ID from the top of the get_context result`);
        if (run.account && !canSeeAccount(ws, user, run.account)) throw new Error(notAssigned(user, run.account));
        const updated = { ...run, outcome: outcome as Outcome, outcomeNote: note?.trim() || undefined, outcomeAt: now() };
        await putRun(updated);
        const after = { ...ws, runs: ws.runs.map((r) => (r.id === run.id ? updated : r)) };
        const lessons = after.items.filter((i) => i.type === "lesson" && run.used.some((u) => u.id === i.id));
        const flags = lessons.flatMap((l) => lessonFlags(after, l).map((f) => `- "${l.title}": ${f.text}`));
        const acct = ws.accounts.find((a) => a.slug === run.account);
        return [
          `Recorded: ${OUTCOME_LABEL[outcome as Outcome]}${acct ? ` for ${acct.name}` : ""}. ${lessons.length} lesson${lessons.length === 1 ? "" : "s"} used in that run got a data point.`,
          ...(flags.length ? ["", "Ask the user about these (they decide in the vault):", ...flags] : []),
        ].join("\n");
      }),
  );

  // Free onboarding: the AI the user already pays for reads their files in the
  // chat, and this tool only stores what it learned. No API credits involved.
  const sig = () => z.array(z.object({ axis: z.string(), value: z.string() })).optional()
    .describe("Signals on the grouping axes get_context lists, e.g. [{axis: 'who_pays', value: 'SMB'}]. Leave out what the files don't show.");
  server.registerTool(
    "save_onboarding",
    {
      title: "Save what you learned about me",
      description:
        "Onboarding. Use when the user shares their own past work (proposals, emails, decks) and asks you to learn how they work. " +
        "First show them 'Here's what I learned about you' in five parts: voice, templates, research, past clients grouped by signal, open pipeline. " +
        "Let them correct up to 3 things, then call this once with all five parts and their corrections. " +
        "Saves to their personal profile; past clients and pipeline become shared accounts. Then ask 'Who are you pitching this week?' and call get_context for that prospect.",
      inputSchema: z.object({
        voice: z.object({ summary: z.string(), rules: z.array(z.string()) }).optional().describe("How they write: a two-sentence summary and 4-8 concrete rules."),
        templates: z.array(z.object({ name: z.string(), structure: z.string(), used_for: z.string() })).optional()
          .describe("Structures they reuse, each with numbered steps."),
        research: z.object({ summary: z.string(), steps: z.array(z.string()) }).optional().describe("How they research a prospect."),
        past_clients: z.array(z.object({
          name: z.string(), signals: sig(), what_worked: z.string(),
          pattern: z.string().optional().describe("The reusable reasoning, with no client names or identifying details."),
        })).optional(),
        pipeline: z.array(z.object({ name: z.string(), stage: z.string(), next_step: z.string(), signals: sig() })).optional(),
        corrections: z.array(z.object({
          part: z.enum(["voice", "templates", "research", "past_clients", "pipeline"]),
          text: z.string().describe("The correction as a short rule, e.g. 'I never use bullet points in cold emails.'"),
        })).optional().describe("Up to 3. Each becomes a personal lesson."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) =>
      writing("save_onboarding", "save what you learned", user, async () => {
        const ws = await loadWorkspace();
        const learned = toLearned(ws, input);
        const { items, accounts } = learnedRecords(ws, learned, user, input.corrections ?? []);
        // Never touch an existing account this person isn't assigned to.
        const blocked = new Set(accounts.filter((a) => ws.accounts.some((x) => x.slug === a.slug) && !canSeeAccount(ws, user, a.slug)).map((a) => a.slug));
        const okItems = items.filter((i) => !i.account || !blocked.has(i.account));
        const okAccounts = accounts.filter((a) => !blocked.has(a.slug));
        await Promise.all([...okItems.map(putItem), ...okAccounts.map(putAccount)]);
        const sections = okItems.filter((i) => i.type === "profile_section").length;
        const lessons = okItems.filter((i) => i.type === "lesson").length;
        const examples = okItems.filter((i) => i.type === "example").length;
        return [
          `Saved for ${user}: ${sections} profile section${sections === 1 ? "" : "s"}, ${okAccounts.length} account${okAccounts.length === 1 ? "" : "s"}, ${examples} past-work pattern${examples === 1 ? "" : "s"}, ${lessons} lesson${lessons === 1 ? "" : "s"} from corrections. It's in the Persona vault now.`,
          ...(blocked.size ? [`Skipped ${blocked.size} account${blocked.size === 1 ? "" : "s"} ${user} isn't assigned to.`] : []),
          "",
          "Next: ask the user \"Who are you pitching this week?\", then call get_context with that client and draft for them.",
        ].join("\n");
      }),
  );
}

type SigIn = { axis: string; value: string }[] | undefined;
type OnboardingIn = {
  voice?: Learned["voice"]; templates?: Learned["templates"]; research?: Learned["research"];
  past_clients?: { name: string; signals?: SigIn; what_worked: string; pattern?: string }[];
  pipeline?: { name: string; stage: string; next_step: string; signals?: SigIn }[];
};

// Fill gaps and map axis names ("Who pays") to their ids ("who_pays").
export function toLearned(ws: Parameters<typeof normalizeSignals>[0], x: OnboardingIn): Learned {
  const sigs = (list: SigIn) =>
    Object.entries(normalizeSignals(ws, Object.fromEntries((list ?? []).map((s) => [s.axis, s.value])))).map(([axis, value]) => ({ axis, value }));
  return {
    voice: x.voice ?? { summary: "", rules: [] },
    templates: x.templates ?? [],
    research: x.research ?? { summary: "", steps: [] },
    past_clients: (x.past_clients ?? []).map((c) => ({ name: c.name, signals: sigs(c.signals), what_worked: c.what_worked, pattern: c.pattern ?? "" })),
    pipeline: (x.pipeline ?? []).map((d) => ({ name: d.name, stage: d.stage, next_step: d.next_step, signals: sigs(d.signals) })),
  };
}
