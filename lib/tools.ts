// The MCP tools Claude / ChatGPT can call. The server stores and returns text;
// the AI does the thinking.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { buildContext, canSeeAccount } from "./context";
import { ownerLog } from "./ownerlog";
import { loadWorkspace, putItem, putAccount, putRun, putNote, logError, setConfig, deleteItem, getReplay, putReplay } from "./repo";
import { resolveAccount, normalizeSection, slugify, newId, now } from "./util";
import { linkAccount } from "./linking";
import { isUnavailable, RETRY } from "./db";
import { askPlace, questionFor, needsConfirmation, addPlace, isProject } from "./projects";
import { classifySection, classifyTask, TASK_TYPES, NON_CLIENT } from "./routing";
import { diagnoseText, normalizeSignals, axesOf } from "./accounts";
import { DEFAULT_KIT, KITS } from "./kits";
import type { Item, Scope, Outcome, Account, Note, RuleSpec } from "./types";
import { initialLessonStatus, OUTCOME_LABEL, lessonFlags, promotedByWin } from "./judging";
import { receipt, regenerationOf, sameRule } from "./brain";
import { addCandidate } from "./learn";
import { parseSpec, specOf, appliesTo, PRECEDENCE, SPEC_TYPES, type SpecInput } from "./specs";
import { createSkill } from "./skills";
import { moveFile, fileBytes, fileText, saveFile } from "./files";
import { parseDestination, placeLabel, destinationLabel, MAX_DIRECT_BYTES, canHandle } from "./files-shared";
import { makeUploadToken, UPLOAD_TTL_MS } from "./capture";
import { currentId } from "./scope";
import { placesFor } from "./cards";
import { kindOf } from "./twin";
import { planSetup, setupReply, LIMITS, type SetupIn } from "./setup";
import { partKeys, withCorrections } from "./model";
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { CARD, LEGACY_CARD, CARD_NOTE, cardHtml, type SaveData, reviewData, reviewText, mergeReview, learnedProfile, profileText, correctionBody, type CardKind } from "./cards";
import { registerRunTools } from "./run-tools";
import { registerSystemTools } from "./system-tools";
import { shaped, shapedList, leanServer } from "./lean";
import { renameRefs } from "./tool-names";
import { parseProcess, needsProcess, wantsSystem, suggestions, typeLabel, MAX_NEEDS } from "./systems";
import { parseDecisions } from "./precedents";
import { parseAnswers } from "./askfirst";
import { clipHandoff } from "./handoff";
import { overlapCheck } from "./overlap";

// What the user sees when a save can't happen from this app (ChatGPT plans that
// only allow read tools, or a member set to read-only in the vault).
export const READ_ONLY = "Saving isn't available in this app. Open the vault to save.";

// Sent to the AI when it connects. ChatGPT may ignore these, so the same rules
// are also in the tool descriptions and the standing instruction.
export const SERVER_INSTRUCTIONS = renameRefs(
  "Persona is the user's shared memory: their voice, clients and lessons. " +
  "1) Before any writing, research or planning task, call get_context (with the client or project name if there is one). " +
  "2) After the draft, call review_output with the run ID. Lessons and suggestions go in that card, never as questions in chat. " +
  "3) When the user corrects you or states a preference, call review_output again with only the new lessons. " +
  "When the user shares past work to teach you, follow save_onboarding, then show_learned_profile. " +
  "When you make the user a file, offer to save it (save_text_file; open_save_box for PDFs and images). " +
  `If a save tool isn't available or is refused, say exactly: "${READ_ONLY}"`);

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
// The AI sent something Persona won't save (a lesson spec that fails its checks): tell it what to fix; not a fault.
class Rejected extends Error {}

async function safely(tool: string, action: string, fn: () => Promise<string>) {
  try {
    return text(await fn());
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    if (e instanceof Rejected) {
      await ownerLog([{ kind: "rejected", tool, detail: reason }]);
      return { content: [{ type: "text" as const, text: `Rejected: ${reason}.` }], isError: true };
    }
    // No database: the user gets a plain retry message; the missing variable is named on /admin only.
    if (isUnavailable(e)) return { content: [{ type: "text" as const, text: `${RETRY} Tell the user exactly that; nothing else is wrong with the request.` }], isError: true };
    await logError(tool, reason);
    const db = /fetch|ECONN|timeout|upstash|redis|network|401|403|5\d\d/i.test(reason);
    const fix = db
      ? "Persona's database didn't respond. Wait a few seconds and try again; if it keeps failing, open the Persona home page, which checks the database connection."
      : "Try again. If it keeps failing, open the Persona home page, which lists the last errors.";
    return { content: [{ type: "text" as const, text: `Persona couldn't ${action}: ${reason}. ${fix}` }], isError: true };
  }
}

type ToolText = { content: { type: "text"; text: string }[]; isError?: boolean };

// A card tool: the full plain text for the AI (and as the fallback), plus the
// card's data for the chat app to render.
async function card(tool: string, action: string, fn: () => Promise<{ text: string; data: object }>) {
  let out: { text: string; data: object } | undefined;
  const r: ToolText = await safely(tool, action, async () => {
    out = await fn();
    return out.text;
  });
  return out && !r.isError ? { ...r, structuredContent: out.data as Record<string, unknown> } : r;
}

export type ToolOptions = { vault?: string };

// needs_from_you as sent: a plain string becomes {item, goes_to}; "X → Y" splits on the arrow.
function needsOf(v: (string | { item: string; goes_to?: string })[] | undefined): { item: string; goes_to: string }[] | undefined {
  if (!v) return undefined;
  return v.map((x) => {
    if (typeof x !== "string") return { item: x.item.trim(), goes_to: x.goes_to?.trim() || "unknown" };
    const [item, goes] = x.split(/\s*(?:→|->)\s*/);
    return { item: item.trim(), goes_to: goes?.trim() || "unknown" };
  }).filter((x) => x.item);
}

// Captured notes waiting for this user, appended to get_context.
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
export function notesBlock(notes: Note[], user: string): string {
  const open = notes.filter((n) => n.user === user && n.status === "unprocessed");
  if (!open.length) return "";
  const recent = [...open].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
  return [
    "",
    "",
    `## Captured notes`,
    `${open.length} unprocessed note${open.length === 1 ? "" : "s"}. After this task, offer to process them with persona-process-notes.`,
    ...recent.map((n) => `- ${clip(n.text.replace(/\s+/g, " "), 160)}${n.source_title ? ` (from ${clip(n.source_title, 60)})` : ""}`),
  ].join("\n");
} // the vault URL, for links in cards

// The hidden spec behind every lesson. Fields are optional here so a missing one gets a plain answer from
// parseSpec ("a lesson needs applies_when…") rather than a schema error; all but bends_when and strength are required.
const specObj = z.object({
  why: z.string().optional().describe("Required. Why the rule exists, in one line."),
  applies_when: z.union([z.object({
    task_types: z.union([z.array(z.string()), z.string()]).optional().describe(`Task types it applies to: ${SPEC_TYPES.join(", ")}. "any" = every type not in never_applies_to.`),
    audience: z.string().optional().describe('Who it\'s for, e.g. "gym owners".'),
    accounts_or_segments: z.union([z.array(z.string()), z.string()]).optional().describe('e.g. ["account: Acme"] or ["segment: Owner-led SMB"].'),
    channel: z.string().optional().describe('e.g. "email".'),
  }).passthrough(), z.string()]).optional().describe("Required. Where it applies. If you can't tell, use only the task type and the account or segment of the run it came from. Never everywhere."),
  never_applies_to: z.array(z.string()).optional().describe("Task types it must never fire on, e.g. build_prompt, code, internal_doc, school, personal, proposal."),
  checks: z.array(z.object({
    type: z.string().describe("word_limit, must_not_include, must_include (Persona checks these) or judgment (a question for you)."),
    max: z.number().optional().describe("word_limit only."),
    pattern: z.string().optional().describe('must_not_include / must_include: literal words or phrases separated by |, e.g. "calendar|cal.com".'),
    test: z.string().optional().describe("judgment only: a yes/no question about the draft."),
  })).optional().describe("Required, at least one."),
  strength: z.enum(["hard", "default", "soft"]).optional(),
  bends_when: z.string().optional().describe("When it's fine to break it."),
  examples: z.object({
    fires_on: z.string().optional().describe("A short draft or situation it should fire on."),
    does_not_fire_on: z.string().optional().describe("Situations it must not fire on, separated by ;. Persona runs the rule on each and rejects the spec if it fires."),
  }).optional().describe("Required: both."),
}).passthrough();
// A spec sent as a JSON string is read too (some apps send nested objects that way).
// The AI sees one compact shape (lean.ts); the full schema above still validates.
export const SPEC_SHAPE = `{why, applies_when: {task_types: [...], audience?, accounts_or_segments?: ["account: X" | "segment: Y"], channel?, stage?: first_touch|follow_up|reply}, never_applies_to: [...], ` +
  `checks: [{type: "word_limit", max} | {type: "must_include"|"must_not_include", pattern: "a|b"} | {type: "judgment", test: "yes/no question"}], examples: {fires_on, does_not_fire_on: "a; b"}, strength?: hard|default|soft, bends_when?}. ` +
  `Task types: ${SPEC_TYPES.join(", ")} ("any" needs never_applies_to). Default narrow: the run's task type and account. Rejected if a check fires on its own does_not_fire_on.`;
const specIn = shaped(z.union([specObj, z.string()]), `The rule's hidden spec: ${SPEC_SHAPE}`);
const specRef = shaped(z.union([specObj, z.string()]), "The rule's spec, shaped as in review_output's proposed_lessons.");

const monthYear = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", year: "numeric" });

export function registerTools(mcp: McpServer, user: string, opts: ToolOptions = {}) {
  const server = leanServer(mcp, { replay: { get: (k) => getReplay(`${user}:${k}`), put: (k, v) => putReplay(`${user}:${k}`, v) } });
  // The card resources (ui://persona/<version>/...), served as MCP Apps HTML.
  // The save box uploads straight to Persona, so its card may connect to this deployment.
  const origin = opts.vault ? new URL(opts.vault).origin : undefined;
  if (typeof (server as Partial<McpServer>).registerResource === "function") {
    for (const kind of Object.keys(CARD) as CardKind[]) {
      const meta = kind === "save" && origin ? { ui: { csp: { connectDomains: [origin] }, prefersBorder: true } } : undefined;
      for (const [uri, name] of [[CARD[kind], `Persona ${kind} card`], [LEGACY_CARD[kind], `Persona ${kind} card (old address)`]]) {
        registerAppResource(server, name, uri, { description: `The Persona ${kind} card`, ...(meta ? { _meta: meta } : {}) }, async () => ({
          contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: cardHtml(kind), ...(meta ? { _meta: meta } : {}) }],
        }));
      }
    }
  }

  const helpers = {
    safely, writing, card,
    reject: (m: string) => new Rejected(m),
    readOnly: async (u: string) => !!(await loadWorkspace().then((ws) => ws.members.find((x) => x.id === u)?.readOnly).catch(() => false)),
  };
  registerSystemTools(server, user, opts, helpers);
  registerRunTools(server, user, helpers);

  server.registerTool(
    "get_context",
    {
      title: "Get Persona context",
      description:
        "Call FIRST for any writing, research or planning task. Returns the voice, rules, brief and examples that apply, and a run ID for review_output. " +
        "Pass client, or project for a class, side project or personal work. If it answers needs_confirmation, ask the user that one question, call add_place, then call get_context again; never create an account yourself.",
      inputSchema: z.object({
        task: z.string().describe("What the user wants done, in a sentence."),
        client: z.string().optional(),
        project: z.string().optional().describe("A class, side project or personal work."),
        task_type: z.enum(Object.keys(TASK_TYPES) as [string, ...string[]]).optional()
          .describe("Only when Persona says the type is unclear, or to override it."),
        audience: z.string().optional().describe('e.g. "agency founders"; read from the task if left out.'),
        stage: z.enum(["first_touch", "follow_up", "reply"]).optional().describe("Outreach only; read from the task if left out."),
        user_instructions: z.string().optional()
          .describe("The user's own instructions, word for word, when longer than a one-line request."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ task, client, project, task_type, audience, stage, user_instructions }) =>
      safely("get_context", "load your context", async () => {
        const ws = await loadWorkspace();
        // Every run links to an account or project: the one given, or one named in the task.
        // A name Persona doesn't know is never created here: it becomes a question.
        const asked = project?.trim() || client?.trim();
        const link = linkAccount(ws, task, asked);
        const me = ws.members.find((m) => m.id === user);
        let ask: string | undefined;
        if (link?.isNew && !me?.readOnly) { // read-only members can't answer it (add_place saves)
          const prefer = project?.trim() ? "project" as const : undefined;
          const q = questionFor(ws, link.name, prefer);
          if (!q.declined) {
            await askPlace(link.name, user, prefer);
            ask = needsConfirmation(q);
          }
        }
        const r = buildContext(ws, { user, task, account: link && !link.isNew ? link.name : undefined, pending: ask ? link?.name : undefined, taskType: task_type, audience, stage, vault: opts.vault });
        // The same task asked again soon after = a regeneration: it counts as a correction on the first run.
        const root = regenerationOf(ws, r.run);
        if (root) await putRun({ ...root, regenerations: (root.regenerations ?? 0) + 1 });
        const instr = user_instructions?.trim().slice(0, 4000);
        await putRun({ ...r.run, ...(root ? { regenOf: root.id } : {}), ...(instr ? { instructions: instr } : {}) });
        // Skipped decisions never reach the AI; the owner sees them on /admin.
        if (r.skipped.length) await ownerLog(r.skipped.map((x) => ({ kind: "skip", run: r.run.id, tool: "get_context", detail: `${r.run.system?.name ?? "System"}: SKIP ${x.rule} (${x.because})` })));
        const md = r.markdown + notesBlock(ws.notes ?? [], user);
        return ask ? md.replace(/^(Run ID: .*)$/m, (line) => `${line}\n${ask}`) : md;
      }),
  );

  // ---------- Tidy my rules: a spec for every existing lesson ----------
  const myRules = (ws: Awaited<ReturnType<typeof loadWorkspace>>) => ws.items.filter((i) => i.type === "lesson" && (i.status === "active" || i.status === "trial") && (!i.sample || ws.config.demoMode)
    && (i.scope === "team" || (i.scope === "me" && i.owner === user) || (i.scope.startsWith("account:") && canSeeAccount(ws, user, i.scope.slice(8)))));

  server.registerTool(
    "list_rules",
    {
      title: "List lessons and their specs",
      description:
        "For persona-tidy-rules: the lessons you can see, where each applies now and where it came from. Read-only.",
      inputSchema: z.object({ only_missing: z.boolean().optional().describe("true = only lessons that have no written spec yet (default true).") }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ only_missing }) =>
      safely("list_rules", "list the rules", async () => {
        const ws = await loadWorkspace();
        const all = myRules(ws);
        const rules = only_missing === false ? all : all.filter((l) => !l.spec);
        if (!rules.length) return all.length ? `All ${all.length} lessons have a spec. Nothing to tidy.` : "No lessons yet.";
        const from = (l: Item) => {
          const runs = [...new Set([l.runId, ...(l.evidence ?? []).map((e) => e.run)].filter(Boolean))].map((id) => ws.runs.find((r) => r.id === id)).filter((r) => !!r);
          const types = [...new Set(runs.map((r) => r!.taskType).filter((t) => t && t !== "unclear"))];
          const accts = [...new Set(runs.map((r) => r!.account).filter(Boolean))].map((a) => ws.accounts.find((x) => x.slug === a)?.name ?? a);
          const groups = [...new Set(runs.map((r) => r!.group).filter(Boolean))];
          return [types.length ? `task types ${types.join(", ")}` : "", accts.length ? `accounts ${accts.join(", ")}` : "", groups.length ? `segments ${groups.join(", ")}` : ""].filter(Boolean).join("; ") || "no runs recorded";
        };
        return [
          `${rules.length} lesson${rules.length > 1 ? "s" : ""}${only_missing === false ? "" : " without a written spec"} (of ${all.length}). Precedence: ${PRECEDENCE}.`,
          "",
          ...rules.map((l) => {
            const sp = specOf(ws, l);
            const where = l.scope === "team" ? "team" : l.scope === "me" ? "yours" : `team · ${ws.accounts.find((a) => `account:${a.slug}` === l.scope)?.name ?? l.scope.slice(8)}`;
            return `- id ${l.id} · [${where}] ${l.title}\n  Now applies to: ${appliesTo(sp)}${sp.derived ? " (Persona's guess)" : ""}. Came from: ${from(l)}.`;
          }),
          "",
          "Write a spec for each (why, applies_when, never_applies_to, checks, bends_when, both examples). Default narrow: the task type and account or segment it came from. Then call tidy_rules once with all of them.",
        ].join("\n");
      }),
  );

  registerAppTool(
    server,
    "tidy_rules",
    {
      title: "Save rule specs",
      description:
        "For persona-tidy-rules: saves a spec per lesson (lesson_id from list_rules; spec shape as in review_output). A spec whose check fires on its own does_not_fire_on example is rejected with the reason: resend only those, fixed.",
      inputSchema: z.object({
        specs: z.array(z.object({ lesson_id: z.string(), spec: specRef })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.rules } },
    },
    async ({ specs }) => {
      const ws0 = await loadWorkspace().catch(() => undefined);
      if (ws0?.members.find((m) => m.id === user)?.readOnly) return text(READ_ONLY);
      return card("tidy_rules", "save the rule specs", async () => {
        const ws = await loadWorkspace();
        const mine = new Map(myRules(ws).map((l) => [l.id, l]));
        const changed: { rule: string; before: string; after: string }[] = [];
        const rejected: { rule: string; why: string }[] = [];
        let saved = 0;
        for (const { lesson_id, spec } of specs) {
          const l = mine.get(lesson_id.trim());
          if (!l) { rejected.push({ rule: lesson_id, why: "no lesson with that id (use list_rules)" }); continue; }
          const run = l.runId ? ws.runs.find((r) => r.id === l.runId) : undefined;
          const r = parseSpec(spec as SpecInput | string, { source: run ? `run ${run.id}, ${monthYear(run.createdAt)}` : `${l.source}, ${monthYear(l.createdAt)}`, runTypes: run ? [run.taskType] : undefined });
          if (!r.spec) { rejected.push({ rule: l.title, why: r.errors.join("; ") }); continue; }
          const before = appliesTo(specOf(ws, l)), after = appliesTo(r.spec);
          if (before !== after) changed.push({ rule: l.title, before, after });
          await putItem({ ...l, spec: r.spec, updatedAt: now() });
          saved++;
        }
        const left = myRules(await loadWorkspace()).filter((l) => !l.spec).length;
        const data = { kind: "rules" as const, vault: opts.vault, saved, changed, rejected, left };
        const out = [
          `Saved ${saved} spec${saved === 1 ? "" : "s"}. ${changed.length} scope${changed.length === 1 ? "" : "s"} changed.${left ? ` ${left} lesson${left > 1 ? "s" : ""} still without a spec.` : ""}`,
          "", CARD_NOTE, "", "--- plain-text version ---",
          ...(changed.length ? ["SCOPE CHANGED", ...changed.map((c) => `- ${c.rule}: ${c.before} → ${c.after}`)] : ["No scope changed."]),
          ...(rejected.length ? ["", "REJECTED (fix and call tidy_rules again with only these; don't show the user)", ...rejected.map((x) => `- ${x.rule}: ${x.why}`)] : []),
        ];
        return { text: out.join("\n"), data };
      });
    },
  );

  server.registerTool(
    "add_place",
    {
      title: "Add an account or project",
      description:
        "After the user answers needs_confirmation (Account / Project / Neither) for a name Persona didn't know: saves the answer; then call get_context again. Never call it without asking.",
      inputSchema: z.object({
        name: z.string().describe("The name exactly as in needs_confirmation, e.g. 'HIS 319'."),
        kind: z.enum(["account", "project", "neither"]).describe("The user's answer."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ name, kind }) => writing("add_place", "add that", user, async () => (await addPlace(name, kind, user)).text),
  );

  server.registerTool(
    "diagnose_account",
    {
      title: "Diagnose an account",
      description:
        "An account's signals on the grouping axes, its group and the closest past account. If signals are missing, research them and save them with save_client_brief.",
      inputSchema: z.object({ client: z.string().describe("The client or prospect's name.") }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ client }) =>
      safely("diagnose_account", "diagnose the account", async () => {
        const ws = await loadWorkspace();
        const slug = resolveAccount(ws, client);
        const a = ws.accounts.find((x) => x.slug === slug && (!x.sample || ws.config.demoMode));
        if (a && !canSeeAccount(ws, user, a.slug)) return notAssigned(user, a.name);
        if (isProject(a)) return `${a!.name} is a project: it has a brief, files and lessons, but no signals, segments or plays to diagnose.`;
        return diagnoseText(ws, a, client.trim());
      }),
  );

  server.registerTool(
    "save_lesson",
    {
      title: "Save a lesson",
      description:
        "Saves one lesson. The card's Me / Team buttons normally do this, so propose lessons in review_output instead. Call it yourself only when the user answers in chat. Needs a spec (shape as in review_output).",
      inputSchema: z.object({
        rule: z.string().describe("One short reusable rule, in the imperative."),
        spec: specRef.optional(),
        scope,
        client: z.string().optional().describe("Only if the rule is for that one client."),
        run_id: z.string().optional(),
        standing: z.boolean().optional().describe("true if the user called it a standing rule (otherwise new kinds of account start it as a trial)."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ rule, scope: who, client, standing, run_id, spec: specArg }) =>
      writing("save_lesson", "save the lesson", user, async () => {
        const ws = await loadWorkspace();
        const run = run_id ? ws.runs.find((r) => r.id === run_id) : undefined;
        // The spec: as sent, or the one proposed for this rule on this run's card.
        let spec: RuleSpec | undefined;
        if (specArg) {
          const r = parseSpec(specArg as SpecInput | string, { source: run ? `run ${run.id}, ${monthYear(run.createdAt)}` : `chat, ${monthYear(now())}`, runTypes: run ? [run.taskType] : undefined });
          if (!r.spec) throw new Rejected(r.errors.join("; "));
          spec = r.spec;
        } else {
          spec = run?.review?.lessons.find((l) => l.spec && sameRule(l.text, rule))?.spec
            ?? ws.items.find((i) => i.status === "pending" && i.spec && sameRule(i.title, rule) && i.evidence?.some((e) => e.run === run_id))?.spec;
          if (!spec) throw new Rejected("a lesson needs its spec with applies_when. If you can't tell where it applies, use only the task type and the account or segment of the run it came from; never everywhere");
        }
        const slug = client?.trim() ? resolveAccount(ws, client) : undefined;
        const name = slug ? ws.accounts.find((a) => a.slug === slug)?.name ?? client!.trim() : undefined;
        if (slug && ws.accounts.some((a) => a.slug === slug) && !canSeeAccount(ws, user, slug)) throw new Error(notAssigned(user, name!));
        const clean = rule.trim();
        const itemScope: Scope = who === "team" ? (slug ? `account:${slug}` : "team") : "me";
        const dupe = ws.items.some(
          (i) => i.type === "lesson" && !(i.status === "pending" && i.source === "learned") && i.title === clean && i.scope === itemScope && (who === "team" || (i.owner === user && i.account === slug)),
        );
        const status = initialLessonStatus(ws, slug, !!standing);
        const lessonId = newId("l-");
        const waiting = ws.items.filter((i) => i.status === "pending" && i.source === "learned" && sameRule(i.title, clean));
        for (const w of waiting) await deleteItem(w.id);
        const evidence = waiting.flatMap((w) => w.evidence ?? []);
        if (!dupe) {
          await putItem({
            id: lessonId, type: "lesson", scope: itemScope, owner: user, title: clean, body: "",
            account: who === "me" ? slug : undefined, source: run_id ? "card" : "chat", status, createdAt: now(), updatedAt: now(),
            runId: run ? run_id : undefined,
            ...(evidence.length ? { evidence } : {}),
            spec,
          });
        }
        const where = who === "team" ? "for the whole team" : `for ${user} only`;
        const trial = status === "trial" && !dupe ? " It starts as a trial because this is a new kind of account; one win promotes it." : "";
        return `Saved lesson ${where}${name ? `, ${name} only` : ", all clients"}: "${clean}". Applies to: ${appliesTo(spec)}. It's now in the Persona vault.${trial}${dupe ? "" : ` (id ${lessonId})`}`;
      }),
  );

  server.registerTool(
    "save_profile",
    {
      title: "Save a profile section",
      description:
        "Saves one section of how the user (scope me) or team (scope team) writes and works: voice, email, proposal structure, research, outbound. Overwrites the section, so include everything worth keeping.",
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
        `Saves or replaces a client's research brief (who, what, size, news, challenges, people) and its signals (${DEFAULT_KIT.axes.map((a) => a.id).join(", ")}). Call it after researching a client get_context had no brief for.`,
      inputSchema: z.object({
        client: z.string(),
        content: z.string().optional().describe("The brief, concise and factual. Leave out to update only signals."),
        signals: z.record(z.string(), z.string()).optional().describe('e.g. {"who_pays": "SMB", "deal_size": "$5–50K"}.'),
        group: z.string().optional().describe("Only if the user named one."),
        guessed: z.array(z.string()).optional().describe("Axes whose value is inferred, not stated."),
        sources: z.array(z.string()).optional().describe("URLs or file names."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ client, content, signals, group, guessed, sources }) =>
      writing("save_client_brief", "save the brief", user, async () => {
        const ws = await loadWorkspace();
        const slug = resolveAccount(ws, client);
        if (!slug) throw new Error("the client name is empty");
        const existing = ws.accounts.find((a) => a.slug === slug);
        if (existing && !canSeeAccount(ws, user, slug)) throw new Error(notAssigned(user, existing.name));
        // A name Persona doesn't know: ask first (add_place), never create it here.
        if (!existing) {
          await askPlace(client, user);
          return needsConfirmation(questionFor(await loadWorkspace(), client));
        }
        if (isProject(existing) && Object.keys(signals ?? {}).length) signals = {}; // projects have no signals
        const name = existing.name;
        const sig = { ...(existing?.signals ?? {}), ...normalizeSignals(ws, signals ?? {}) };
        const brief = content?.trim() || existing?.brief || "";
        const given = Object.keys(normalizeSignals(ws, signals ?? {}));
        const guess = Object.keys(normalizeSignals(ws, Object.fromEntries((guessed ?? []).map((g) => [g, "x"]))));
        const known = (existing?.guessed ?? []).filter((id) => !given.includes(id) || guess.includes(id));
        const marks = [...new Set([...known, ...guess.filter((id) => sig[id])])];
        const src = [...new Set([...(existing?.sources ?? []), ...(sources ?? []).map((x) => x.trim()).filter(Boolean)])];
        const extra = { guessed: marks.length ? marks : undefined, sources: src.length ? src : undefined };
        await putAccount({ ...existing, brief, signals: sig, group: isProject(existing) ? undefined : group?.trim() || existing.group, sample: undefined, ...extra });
        const axes = axesOf(ws);
        const missing = axes.filter((a) => !sig[a.id]).map((a) => a.name);
        if (isProject(existing)) return `Updated ${name}: brief ${content ? "saved" : "unchanged"}. It's a project, so it has no signals. Shared with the team; only loads for tasks about ${name}.`;
        return `Updated ${name}: brief ${content ? "saved" : "unchanged"}, ${Object.keys(sig).length} signals${missing.length ? ` (still missing: ${missing.join(", ")})` : ""}. Shared with the team; only loads for tasks about ${name}.`;
      }),
  );

  server.registerTool(
    "save_example",
    {
      title: "Save an approved example",
      description:
        "Saves an output the user approved, only after they say yes. Add pattern_notes and why_it_worked: similar accounts get those, never the content.",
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
        "Records how a run turned out when the user says (replied, meeting, won, lost, no response). Outcomes decide which lessons work for which accounts.",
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
        const proven = promotedByWin(after, run.id);
        await Promise.all(proven.map(putItem));
        const lessons = after.items.filter((i) => i.type === "lesson" && run.used.some((u) => u.id === i.id));
        const flags = lessons.flatMap((l) => lessonFlags(after, l).map((f) => `- "${l.title}": ${f.text}`));
        const acct = ws.accounts.find((a) => a.slug === run.account);
        return [
          `Recorded: ${OUTCOME_LABEL[outcome as Outcome]}${acct ? ` for ${acct.name}` : ""}. ${lessons.length} lesson${lessons.length === 1 ? "" : "s"} used in that run got a data point.`,
          ...(proven.length ? [`Proven by this win (trial → active): ${proven.map((l) => `"${l.title}"`).join(", ")}.`] : []),
          ...(flags.length ? ["", "Ask the user about these (they decide in the vault):", ...flags] : []),
        ].join("\n");
      }),
  );

  // Free onboarding: the AI the user already pays for reads their files in the
  // chat, and this tool only stores what it learned. No API credits involved.
  // The quality checks live here, not only in the prompt (lib/setup.ts).
  const src = (what: string) => z.array(z.string()).optional()
    .describe(`Source links for ${what}: the file names or email subjects it came from. Required: anything without one is rejected.`);
  const sig = () => z.array(z.object({ axis: z.string(), value: z.string(), guess: z.boolean().optional().describe("true if inferred rather than stated") })).optional()
    .describe("A value on every axis get_context lists, e.g. [{axis: 'who_pays', value: 'SMB'}], each marked guess: true when inferred.");
  const side = () => z.object({ text: z.string(), sources: src("this side") });
  server.registerTool(
    "save_onboarding",
    {
      title: "Save what you learned about me",
      description:
        "For persona-setup. First call with only inventory: Persona answers with the level, the starter kit and what to ask for. Then one call with steps 2-6. " +
        `Every standard, formula, play, past client, conflict side and starter lesson needs sources (the file names or email subjects it came from); formulas, plays and standards hold no client names, numbers or results; at most ${LIMITS.formulas} formulas, ${LIMITS.axes} axes, ${LIMITS.starterLessons} starter lessons. ` +
        "Rejected items come back with the reason: fix and resend them. Then call show_learned_profile.",
      inputSchema: z.object({
        // Each part advertised as a one-line shape (lean.ts); the full schema still validates. "sources" = the
        // file names or email subjects an item came from (the tool description says it once).
        inventory: shapedList(z.array(z.object({ name: z.string(), type: z.string(), account: z.string().optional() })),
          "Step 1: [{name: file name or email subject, type: proposal|cold email|sequence|battlecard|deck|playbook|template…, account?}], every piece supplied.").optional(),
        connected: z.array(z.string()).optional().describe("Systems you can read in this chat (CRM, Gmail…); any means level 3."),
        level: z.number().int().min(0).max(3).optional().describe("0 almost nothing · 1 scattered work · 2 a playbook or templates · 3 connected systems. Leave out: Persona works it out."),
        kit: z.string().optional().describe(`Only if the user picks a starter kit: ${KITS.map((k) => k.id).join(", ")}.`),
        share: z.enum(["me", "team"]).optional().describe('Who gets standards and formulas (default "me").'),
        standards: shapedList(z.array(z.object({
          area: z.enum(["voice", "design", "hard_rules"]), text: z.string(), reason: z.string().optional(), bends: z.string().optional(), sources: src("this rule"), guess: z.boolean().optional(),
        })), "Step 2: [{area: voice|design|hard_rules, text: the default, reason, bends (hard rules don't), sources, guess?}]. Hard rules only from explicit statements.").optional(),
        formulas: shapedList(z.array(z.object({
          deliverable: z.string(), task_types: z.array(z.string()).optional(), inputs: z.array(z.string()).optional(), steps: z.array(z.string()).optional(),
          sections: z.array(z.string()).optional(), length: z.string().optional(), varies: z.string().optional(),
          guessed: z.array(z.enum(["inputs", "steps", "sections", "length", "varies"])).optional(), sources: src("this formula"),
          structure: z.string().optional(), rules: z.array(z.string()).optional(), varies_by_client: z.string().optional(), // older format
        })), `Step 3, one per deliverable type (≤${LIMITS.formulas}): [{deliverable, task_types, inputs, steps, sections: in order, length, varies: what differed between accounts and why, guessed: [parts inferred], sources}].`).optional(),
        past_clients: shapedList(z.array(z.object({
          name: z.string(), signals: sig(), what_worked: z.string(), pattern: z.string().optional(), deliverable: z.string().optional(), angle: z.string().optional(), sources: src("this account"),
        })), "Step 4: [{name, signals: [{axis, value, guess?}] on every axis, what_worked, pattern: reusable reasoning without names, deliverable: a formula name, angle, sources}].").optional(),
        pipeline: shapedList(z.array(z.object({ name: z.string(), stage: z.string(), next_step: z.string(), signals: sig(), sources: src("this deal") })),
          "[{name, stage, next_step, signals, sources}]: open deals.").optional(),
        segments: shaped(z.object({
          axes: z.array(z.object({ name: z.string(), hint: z.string().optional() })),
          groups: z.array(z.object({ label: z.string(), when: z.record(z.string(), z.string()).optional(), accounts: z.array(z.string()).optional() })),
        }), `Step 5: {axes: [{name, hint}] (≤${LIMITS.axes} kept: only where opposite ends got different formulas or angles), groups: [{label, when: {"trust": "high-stakes"}, accounts}]}. With fewer than ${LIMITS.minAccounts} accounts Persona uses the kit's.`).optional(),
        plays: shapedList(z.array(z.object({
          group: z.string(), formula: z.string(), angle: z.string(), reason: z.string(), examples: z.array(z.string()).optional(), sources: src("this play"),
        })), "Step 5, one per group: [{group, formula, angle, reason: why they win here, examples: past clients that prove it, sources}].").optional(),
        conflicts: shapedList(z.array(z.object({ topic: z.string(), playbook: side(), sent: side() })),
          "Step 6: [{topic, playbook: {text, sources}, sent: {text, sources}}] where the playbook says one thing and the work sent another. List both; don't pick.").optional(),
        voice: shaped(z.object({ summary: z.string(), rules: z.array(z.string()), sources: src("these voice rules") }), "Older format: use standards.").optional(),
        templates: shapedList(z.array(z.object({ name: z.string(), structure: z.string(), used_for: z.string() })), "Older format: use formulas.").optional(),
        research: z.object({ summary: z.string(), steps: z.array(z.string()) }).optional().describe("How they research a prospect."),
        axes: shapedList(z.array(z.object({ name: z.string(), hint: z.string().optional() })), "[{name, hint}]: extra axes stored as facts on every account.").optional(),
        groups: shapedList(z.array(z.object({ label: z.string(), accounts: z.array(z.string()), why: z.string().optional() })), "Older format: use segments.").optional(),
        starter_lessons: shapedList(z.array(z.object({ text: z.string(), scope: z.enum(["me", "team"]).optional(), sources: src("this lesson") })),
          `[{text, scope?: me|team, sources}] (≤${LIMITS.starterLessons}): rules that clearly hold across the work.`).optional(),
        corrections: shapedList(z.array(z.object({ part: z.string(), text: z.string() })),
          `Step 7 (or level 0), ≤${LIMITS.corrections}: [{part: formulas|formula:<id>|voice|segments|plays|play:<id>, text: a short rule}]. Each becomes a lesson that overrides what was extracted.`).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) =>
      writing("save_onboarding", "save what you learned", user, async () => {
        const loaded = await loadWorkspace();
        const plan = planSetup(loaded, input as SetupIn, user, (text, given) => {
          const known = (given ?? []).map((t) => t.trim().toLowerCase().replace(/[\s-]+/g, "_")).filter((t) => TASK_TYPES[t]);
          return known.length ? known : classifyTask(text).slice(0, 2);
        });
        // Never touch an existing account this person isn't assigned to.
        const blocked = new Set(plan.accounts.filter((a) => loaded.accounts.some((x) => x.slug === a.slug) && !canSeeAccount(loaded, user, a.slug)).map((a) => a.slug));
        const okItems = plan.items.filter((i) => !i.account || !blocked.has(i.account));
        const okAccounts = plan.accounts.filter((a) => !blocked.has(a.slug));
        if (Object.keys(plan.config).length) await setConfig(plan.config);
        await Promise.all([...plan.remove.map(deleteItem), ...okItems.map(putItem), ...okAccounts.map(putAccount)]);
        await ownerLog(plan.rejected.map((r) => ({ kind: "rejected" as const, tool: "save_onboarding", detail: `${r.what}: ${r.why}` })));
        return setupReply(plan, okItems, okAccounts, blocked.size, input.share === "team" ? "the team" : user, axesOf(loaded).length);
      }),
  );

  // ---------- cards (MCP Apps) ----------
  const lessonIn = z.object({
    text: z.string().describe("One short reusable rule, in the imperative."),
    suggested_scope: z.enum(["me", "team", "account"]).describe('"account" = the team, for this account only.'),
    why: z.string().optional().describe("What in the draft or correction it comes from."),
    spec: specIn.optional(),
  });
  registerAppTool(
    server,
    "review_output",
    {
      title: "Persona review card",
      description:
        "REQUIRED after every draft, with the run ID from get_context: shows the user why the draft looks like this and the lessons worth saving. " +
        "Lessons and suggestions go here, never as questions in chat; afterwards one line pointing to the card is enough. When the user later corrects you, call it again with the same run ID and proposed_lessons only.",
      inputSchema: z.object({
        run_id: z.string(),
        account: z.string().optional(),
        // Persona fills the account type, matched work and play from the run itself; the AI sends only what it used.
        rationale: shaped(z.object({
          account_type: z.string().optional(),
          matched_past_work: z.string().optional(),
          rules_applied: z.array(z.string()),
          play: z.string().optional(),
        }), "{rules_applied: [the lessons and playbook rules you followed, as worded in get_context]}. Leave out on a lessons-only follow-up.").optional(),
        taste_points: z.array(z.string()).optional().describe("2-3 places only the user's taste can decide (the [[YOU: ...]] lines)."),
        next_prompts: z.array(z.string()).optional().describe("2-3 short prompts the user might send next, in their words."),
        proposed_lessons: z.array(lessonIn).optional().describe("Rules worth keeping from this draft or correction."),
        automation_ideas: shapedList(z.array(z.object({
          title: z.string(),
          what_it_saves: z.string(),
          setup_questions: z.array(z.string()),
        })).max(3), "[{title, what_it_saves: in steps, never a time or %, setup_questions: 1-3}]. Only for persona-find-my-30 (≤3) or recurring work with steps that aren't taste (≤2).").optional(),
        draft: z.string().optional().describe("The draft exactly as you showed it (Persona learns from what the user changes before sending)."),
        fixed: z.boolean().optional().describe("true only after the user tapped Fix on the previous card."),
        lesson_misses: shapedList(z.array(z.union([z.string(), z.object({
          lesson: z.string(),
          why: z.string().optional(),
        })])), "[{lesson: as worded in get_context, why}]: lessons this draft doesn't follow, if any.").optional(),
        file_proposals: shapedList(z.array(z.object({
          file_id: z.string(),
          destination: z.string(),
          summary: z.string().optional(),
          why: z.string().optional(),
        })), '[{file_id, destination: "me"|"playbook"|"best"|"design"|account name, summary, why}]. Only when processing the Inbox (persona-process-notes).').optional(),
        process: shaped(z.object({
          inputs_used: z.array(z.union([z.string(), z.object({ what: z.string(), source: z.string().optional() })])).optional().describe("What you used: notes, files, the brief, the CRM, and where each came from."),
          research_steps: z.array(z.union([z.string(), z.object({ step: z.string(), tool: z.string().optional(), why: z.string().optional(), found: z.string().optional() })])).optional(),
          user_instructions: z.array(z.union([z.string(), z.object({ text: z.string().describe("Word for word."), why: z.string().optional().describe("Why they asked, as they said it or (guess).") })])).optional(),
          corrections: z.array(z.object({ before: z.string(), after: z.string(), why: z.string() })).optional().describe("What the user changed during the chat, and why."),
          decisions: z.array(z.object({ choice: z.string(), alternatives: z.array(z.string()).optional(), reason: z.string(), attribute: z.string().optional().describe('The account attribute that drove it, e.g. "trust".') })).optional().describe("The choices that shaped the deliverable."),
          human_inputs: z.array(z.union([z.string(), z.object({ what: z.string(), why: z.string().optional() })])).optional().describe("What only the user supplied (a relationship detail, a number, their opener)."),
          effort: z.object({ turns: z.number().optional(), tool_calls: z.number().optional(), files: z.number().optional(), minutes: z.number().optional() }).optional(),
        }), "How the deliverable was made: {inputs_used: [{what, source}], research_steps: [{step, tool, why, found}], user_instructions: [{text: word for word, why}], corrections: [{before, after, why}], decisions: [{choice, alternatives, reason, attribute}], human_inputs: [{what, why}], effort: {turns, tool_calls, files, minutes}}. Only when Persona asks (PROCESS TRACE NEEDED).").optional(),
        wants_system: z.boolean().optional().describe('true when the user said "every week", "for every client" or "make this a system".'),
        recurrence: z.enum(["one_off", "recurring"]).optional().describe('"one_off": a single build or personal task (a widget, a fix, a trip): Persona keeps at most one general lesson and suggests no automation. "recurring": work that comes back. Leave out if unsure.'),
        audience: z.string().optional().describe("Only when get_context had it unknown or wrong."),
        stage: z.enum(["first_touch", "follow_up", "reply"]).optional().describe("Only when get_context had it unknown or wrong."),
        needs_from_you: shapedList(z.array(z.union([z.string(), z.object({ item: z.string(), goes_to: z.string().optional() })])),
          `[{item, goes_to}] (≤${MAX_NEEDS}): what only the user can add and where it goes. Ask in chat; never a "what I need" list inside the draft.`).optional(),
        batch_size: z.number().optional().describe("For a template sent to many ([First], [Company]): how many."),
        decisions: shapedList(z.array(z.union([z.string(), z.object({ choice: z.string(), over: z.string().optional(), because: z.string().optional(), attribute: z.string().optional() })])),
          "[{choice, over: the alternative, because}] (≤3): the choices that shaped the draft.").optional(),
        handoff: z.string().optional().describe("Only when get_context asks: what the next job on this account needs from this work."),
        answers: shapedList(z.array(z.union([z.string(), z.object({ q: z.string(), a: z.string() })])), "[{q, a}]: the user's answers to get_context's Ask first.").optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.review } },
    },
    async (input) =>
      card("review_output", "build the review card", async () => {
        const ws = await loadWorkspace();
        const found = ws.runs.find((r) => r.id === input.run_id.trim());
        // Audience and stage given here replace what get_context read from the task; needs and batch go on the run.
        const needs = needsOf(input.needs_from_you);
        const scope = {
          ...(input.audience?.trim() ? { audience: input.audience.trim().toLowerCase(), audienceFrom: "given" as const } : {}),
          ...(input.stage ? { stage: input.stage, stageFrom: "given" as const } : {}),
          ...(needs ? { needs } : {}),
          ...(input.batch_size && input.batch_size > 1 ? { batch: Math.round(input.batch_size) } : {}),
        };
        const run = found ? { ...found, ...scope } : undefined;
        // Plain strings where objects were expected are accepted; each fix-up goes to the owner log.
        const fixed: string[] = [];
        const proc = parseProcess(input.process, fixed);
        (input.lesson_misses ?? []).forEach((m, i) => { if (typeof m === "string") fixed.push(`lesson_misses[${i}]: a plain string, stored as {lesson}`); });
        (input.needs_from_you ?? []).forEach((m, i) => { if (typeof m === "string") fixed.push(`needs_from_you[${i}]: a plain string, stored as {item, goes_to}`); });
        const lessonMisses = input.lesson_misses?.map((m) => (typeof m === "string" ? { lesson: m } : m));
        // v9: the why-log, the handoff for the next job, and the answers to Ask first.
        const decisions = parseDecisions(input.decisions, fixed);
        const answers = parseAnswers(input.answers, fixed);
        const handoff = clipHandoff(input.handoff);
        const v9 = {
          ...(decisions ? { decisions } : {}),
          ...(answers ? { answers: [...(found?.answers ?? []).filter((x) => !answers.some((y) => sameRule(x.q, y.q))), ...answers] } : {}),
          ...(handoff ? { handoff: { text: handoff, at: now() } } : {}),
        };
        const data = reviewData(ws, run, { ...input, lesson_misses: lessonMisses, needs_from_you: needs, decisions }, opts.vault, user);
        if (handoff) data.handoff = true;
        if (answers?.length) data.asked = answers.length;
        await ownerLog([
          ...fixed.map((d) => ({ kind: "coerced" as const, run: input.run_id, tool: "review_output", detail: d })),
          ...(data.rejected ?? []).map((r) => ({ kind: "rejected" as const, run: input.run_id, tool: "review_output", detail: `lesson "${r.text.slice(0, 80)}": ${r.why}` })),
        ]);
        // Keep it on the run so the vault's run detail shows the same sections.
        const me = ws.members.find((m) => m.id === user);
        const only = !!proc && data.lessons_only && !data.lessons.length && !input.file_proposals?.length && !input.draft;
        if (run && !me?.readOnly && only) {
          // A process trace on its own (the nudge's follow-up): keep it, then see whether a System is worth suggesting.
          const said = input.wants_system || wantsSystem(run.task, run.instructions, ...proc!.user_instructions.map((x) => x.text));
          const upd = { ...run, ...v9, process: proc, ...(said ? { wantsSystem: true } : {}), ...(input.recurrence ? { recurrence: input.recurrence } : {}) };
          await putRun(upd);
          const next = { ...ws, runs: ws.runs.map((r) => (r.id === run.id ? upd : r)) };
          // Only the job just done: never another kind of work on this card.
          const sug = suggestions(next, user, Date.now(), run.taskType, upd);
          const out = { ...data, note: "Process saved ✓", ...(sug.length ? { suggestions: sug.slice(0, 1).map((x) => ({ task_type: x.task_type, label: x.label, line: x.line, reason: x.reason, preview: x.preview })) } : {}) };
          return { text: `${reviewText(out)}\nProcess saved on run ${run.id}.`, data: out };
        }
        if (run && !me?.readOnly) {
          const full = !data.lessons_only;
          const rec = full ? receipt(ws, run, input.rationale?.rules_applied) : undefined;
          // A second full card for the same run is a redraft (unless it's the revision a Fix asked for).
          const redraft = full && (run.drafts ?? 0) >= 1 && !input.fixed;
          const ov = full ? overlapCheck(ws, run, input.draft?.trim()) : undefined;
          const updated = {
            ...run, ...v9, review: mergeReview(run.review, data, rec),
            ...(ov ? { overlap: { max: ov.max, sentences: ov.reused.length, ...(ov.opener ? { opener: true } : {}) } } : {}),
            drafts: (run.drafts ?? 0) + (full ? 1 : 0),
            output: input.draft?.trim() ? input.draft.trim().slice(0, 40_000) : run.output,
            ...(data.misses?.length ? { checks: (run.checks ?? 0) + 1 } : {}),
            ...(proc ? { process: proc } : {}),
            ...(input.wants_system || wantsSystem(run.task, run.instructions, ...(proc?.user_instructions ?? []).map((x) => x.text)) ? { wantsSystem: true } : {}),
            ...(input.recurrence ? { recurrence: input.recurrence } : {}),
          };
          // v7: the first draft of a kind of client job needs its process trace (v8: not a one-off, not internal work).
          if (full && !proc && needsProcess(ws, run) && data.work?.tier !== "one_off" && !NON_CLIENT.has(run.taskType)) {
            data.process_nudge = `PROCESS TRACE NEEDED: this is the first ${typeLabel(run.taskType).toLowerCase()} Persona has seen from ${user}. Call review_output again with run_id "${run.id}" and only process: inputs_used, research_steps, user_instructions (word for word, with why), corrections, decisions (choice, alternatives, reason, and the account attribute that drove it), human_inputs, effort. Persona keeps it on the run and never shows it.`;
          }
          const root = run.regenOf ? ws.runs.find((r) => r.id === run.regenOf) : undefined;
          if (redraft && root) await putRun({ ...root, regenerations: (root.regenerations ?? 0) + 1 });
          await putRun(redraft && !root ? { ...updated, regenerations: (run.regenerations ?? 0) + 1 } : updated);
          // Every proposed lesson is a sighting. Saved from the card, it becomes a rule; skipped but proposed
          // again on another run, it waits in the vault inbox with its evidence ("seen 2×").
          let cur = ws;
          for (const l of data.lessons) {
            const scope = l.suggested_scope === "me" ? "me" : l.suggested_scope === "account" && run.account ? (`account:${run.account}` as const) : "team";
            if (cur.items.some((i) => i.type === "lesson" && i.evidence?.some((e) => e.kind === "proposed" && e.run === run.id) && sameRule(i.title, l.text))) continue;
            const it = addCandidate(cur, { text: l.text, scope, owner: user, spec: l.spec, evidence: { kind: "proposed", run: run.id, user, account: run.account, at: now(), detail: l.why?.slice(0, 200) } });
            if (!it) continue;
            await putItem(it);
            cur = { ...cur, items: [...cur.items.filter((i) => i.id !== it.id), it] };
          }
          // "Make this a system?": only for the job just done, only on the System rung (the work ladder).
          // Other jobs that qualify wait in the vault's To review, not on an unrelated card.
          if (full && data.work?.tier === "system") {
            const finalRun = redraft && !root ? { ...updated, regenerations: (run.regenerations ?? 0) + 1 } : updated;
            const sug = suggestions({ ...cur, runs: cur.runs.map((r) => (r.id === run.id ? finalRun : r)) }, user, Date.now(), run.taskType, finalRun);
            if (sug.length) data.suggestions = sug.slice(0, 1).map((x) => ({ task_type: x.task_type, label: x.label, line: x.line, reason: x.reason, preview: x.preview }));
          }
        }
        const missing = run ? "" : `\n(Note: no run "${input.run_id}" in Persona. Call get_context first next time so the card links to the run.)`;
        return { text: reviewText(data) + missing, data };
      }),
  );

  registerAppTool(
    server,
    "show_learned_profile",
    {
      title: "What Persona learned about you",
      description:
        "Shows what Persona has learned about how the user works (formulas, voice, research, client groups, pipeline), each part correctable. Call it after save_onboarding or when the user asks what Persona knows.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.profile } },
    },
    async () =>
      card("show_learned_profile", "show what it learned", async () => {
        const data = learnedProfile(await loadWorkspace(), user, opts.vault);
        return { text: profileText(data), data };
      }),
  );

  // ---------- saving files from chat ----------
  registerAppTool(
    server,
    "open_save_box",
    {
      title: "Persona save box",
      description:
        "Shows a box where the user drops or picks a file (PDF, image, DOCX, up to 4 MB) to save to Persona. For text you wrote, use save_text_file. Then one line pointing to the box.",
      inputSchema: z.object({
        suggested_destination: z.string().optional().describe('Where it probably goes: "auto" (default), "inbox", "me", "playbook", "best", "design", or an account\'s name.'),
        note: z.string().optional().describe("A note to prefill, e.g. what the file is."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.save } },
    },
    async ({ suggested_destination, note }) => {
      const ws = await loadWorkspace().catch(() => undefined);
      if (ws?.members.find((m) => m.id === user)?.readOnly) return text(READ_ONLY);
      return card("open_save_box", "open the save box", async () => {
        const w = ws ?? (await loadWorkspace());
        const dest = suggested_destination?.trim() ? parseDestination(w, suggested_destination) ?? "auto" : "auto";
        const data: SaveData = {
          kind: "save", user, vault: opts.vault,
          endpoint: origin ? `${origin}/api/capture/file` : undefined,
          token: makeUploadToken(user, await currentId()),
          expires: new Date(Date.now() + UPLOAD_TTL_MS).toISOString(),
          places: [{ id: "auto", label: "Auto (Persona files it)" }, ...placesFor(w, user)],
          suggested: dest, note: note?.trim() || undefined, max: MAX_DIRECT_BYTES,
        };
        return {
          text: `The Persona save box is open in the chat${dest !== "auto" ? ` (suggested place: ${destinationLabel(w, dest)})` : ""}. ` +
            "The user drops or picks a file there and clicks Save; the card reports where it went. " +
            'If the user says they can\'t see the box, tell them: "Drag the file into the Persona vault instead (or attach it here and I\'ll describe it)." Text files you made can be saved with save_text_file.',
          data,
        };
      });
    },
  );

  // The save box's fallback when the chat app won't let a card connect to Persona: the card sends the file through the chat app.
  registerAppTool(
    server,
    "save_upload",
    {
      title: "Save a file from the save box",
      description: "Used only by the Persona save box card.",
      inputSchema: z.object({
        filename: z.string(), content_base64: z.string(), mime: z.string().optional(),
        note: z.string().optional(), destination: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.save, visibility: ["app"] } },
    },
    async ({ filename, content_base64, mime, note, destination }) =>
      writing("save_upload", "save the file", user, async () => {
        const ws = await loadWorkspace();
        const dest = destination?.trim() ? parseDestination(ws, destination) : undefined;
        if (destination?.trim() && !dest) throw new Error(`"${destination}" isn't a place in Persona`);
        const bytes = new Uint8Array(Buffer.from(content_base64, "base64"));
        if (bytes.byteLength > MAX_DIRECT_BYTES) throw new Error(`the file is over ${Math.round(MAX_DIRECT_BYTES / 1_048_576 * 10) / 10} MB; drag it into the vault instead`);
        return (await saveFile({ filename, mime, bytes, owner: user, source: "chat-card", note, destination: dest })).message;
      }),
  );

  server.registerTool(
    "save_text_file",
    {
      title: "Save a text file to Persona",
      description:
        "Saves a text file you made (Markdown, plan, script, CSV, HTML) to Persona. Offer it when you make one; save when the user says yes. Leave destination out unless they said where.",
      inputSchema: z.object({
        filename: z.string().describe("With its extension, e.g. 'sparcle-pilot-plan.md'."),
        content: z.string().describe("The whole file."),
        destination: z.string().optional().describe('"auto" (default), "inbox", "me", "playbook", "best", "design", or an account\'s name.'),
        note: z.string().optional().describe("One line: what it is or why it matters."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ filename, content, destination, note }) =>
      writing("save_text_file", "save the file", user, async () => {
        const ws = await loadWorkspace();
        const dest = destination?.trim() ? parseDestination(ws, destination) : undefined;
        if (destination?.trim() && !dest) {
          throw new Error(`"${destination}" isn't a place in Persona. Use auto, inbox, me, playbook, best, design, or one of: ${ws.accounts.filter((a) => canSeeAccount(ws, user, a.slug)).map((a) => a.name).join(", ")}`);
        }
        if (!content.trim()) throw new Error("the file is empty");
        const name = /\.[a-z0-9]{1,5}$/i.test(filename.trim()) ? filename.trim() : `${filename.trim() || "untitled"}.md`;
        const r = await saveFile({ filename: name, bytes: new TextEncoder().encode(content), owner: user, source: "chat-text", note, destination: dest });
        return `${r.message}${opts.vault ? ` Open it: ${opts.vault}?file=${r.file.id}` : ""}`;
      }),
  );

  server.registerTool(
    "correct_profile",
    {
      title: "Correct part of the learned profile",
      description:
        "The learned-profile card's Correct field: the correction becomes a personal lesson that overrides what was extracted. For a conflict, part \"conflict:<id>\" and the winning side's text (a team lesson).",
      inputSchema: z.object({
        part: z.string().describe("The part key shown in the card, e.g. 'formulas', 'formula:<id>', 'voice', 'segments', 'plays' or 'conflict:<id>'."),
        label: z.string().optional(),
        text: z.string().describe("The correction, as a short rule."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
    async ({ part, label, text: fix }) =>
      writing("correct_profile", "save the correction", user, async () => {
        const ws = await loadWorkspace();
        const clean = fix.trim();
        const key = part.trim();
        if (!clean) throw new Error("the correction is empty");
        // A conflict's "Which wins?" choice: the winning side becomes a team lesson.
        if (key.startsWith("conflict:")) {
          const c = ws.config.conflicts?.find((x) => x.id === key.slice("conflict:".length));
          if (!c) throw new Error(`there's no conflict "${key}"`);
          const pick = clean === c.a.text || /^a$/i.test(clean) ? "a" : clean === c.b.text || /^b$/i.test(clean) ? "b" : undefined;
          if (!pick) throw new Error(`pick one side, as written: "${c.a.text}" or "${c.b.text}"`);
          const win = c[pick], lose = c[pick === "a" ? "b" : "a"];
          const id = c.lesson ?? newId("l-");
          await putItem({ id, type: "lesson", scope: "team", owner: user, title: win.text, body: `${correctionBody(key, c.topic)} Chosen over: "${lose.text}".`,
            sources: [...new Set([...win.sources, ...lose.sources])], source: "card", status: "active", createdAt: now(), updatedAt: now() });
          await setConfig({ conflicts: (ws.config.conflicts ?? []).map((x) => (x.id === c.id ? { ...x, chosen: pick, lesson: id } : x)) });
          return `Saved as a team lesson: "${win.text}" (wins over "${lose.text}" for ${c.topic}). It applies from the next draft.`;
        }
        const body = correctionBody(key, (label ?? part).trim());
        let lesson = ws.items.find((i) => i.type === "lesson" && i.owner === user && i.title === clean && i.body === body);
        if (!lesson) {
          lesson = { id: newId("l-"), type: "lesson", scope: "me", owner: user, title: clean, body, source: "card", status: "active", createdAt: now(), updatedAt: now() };
          await putItem(lesson);
        }
        // The correction overrides what was extracted: it's written into the part it corrects.
        const lessons = [...ws.items.filter((i) => i.type === "lesson" && i.owner === user && i.id !== lesson!.id), lesson];
        const hit = ws.items.filter((i) => partKeys(i).includes(key) && (i.scope === "team" || i.owner === user));
        await Promise.all(hit.map((i) => withCorrections(i, lessons)).filter((i, n) => i !== hit[n]).map(putItem));
        return `Saved as a personal lesson for ${user}: "${clean}" (correcting ${label ?? part}). It's in the Persona vault and applies from the next draft.`;
      }),
  );

  server.registerTool(
    "create_skill",
    {
      title: "Add a skill",
      description:
        "Adds a skill (a reusable way to do one kind of task) for the user or team, usually from the review card's Build buttons after the setup questions. get_context then loads it for those task types.",
      inputSchema: z.object({
        title: z.string(),
        scope: z.enum(["me", "team"]),
        task_types: z.array(z.string()).describe("Task types it serves (as in get_context); empty = Persona works it out."),
        body_markdown: z.string().describe("The skill: steps, structure and rules another writer could follow."),
        answers: shapedList(z.array(z.object({ question: z.string(), answer: z.string() })), "[{question, answer}]: the user's setup answers.").optional(),
        run_id: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ title, scope: who, task_types, body_markdown, answers, run_id }) =>
      writing("create_skill", "add the skill", user, async () => {
        const { id, name, tasks, updated } = await createSkill(user, { title, scope: who, task_types, body_markdown, answers, run_id }, run_id ? "card" : "chat");
        const loads = tasks.length ? tasks.map((t) => TASK_TYPES[t].label).join(", ") : "every task (no task type matched)";
        return `Skill ${updated ? "updated" : "added"} ${who === "me" ? `for ${user}` : "for the team"}: "${name}". Persona loads it for: ${loads}. It's in the Persona vault now. (id ${id})`;
      }),
  );

  // ---------- files ----------
  server.registerTool(
    "read_file",
    {
      title: "Read a saved file",
      description:
        "A saved file's text by id (from get_context or list_notes). Long files come in parts: pass offset. Images come back as images.",
      inputSchema: z.object({ file_id: z.string(), offset: z.number().int().min(0).optional().describe("Character to start from (default 0).") }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ file_id, offset }) => {
      try {
        const ws = await loadWorkspace();
        const f = ws.files?.find((x) => x.id === file_id.trim());
        const visible = f && (f.destination.startsWith("account:") ? canSeeAccount(ws, user, f.destination.slice(8))
          : f.destination === "me" ? f.owner === user : f.status === "holding" ? canHandle(f, user) : true);
        if (!f || !visible) throw new Error(`there's no file "${file_id}" you can read. get_context and list_notes list the ids`);
        const PART = 30_000;
        // A page screenshot also has the page's text: the first part comes with the image.
        if (kindOf(f.filename, f.mime) === "image" && !offset) {
          if (f.size > 3_500_000) return text(`${f.filename} is an image too big to send (${Math.round(f.size / 1_048_576)} MB). Ask the user to describe it.`);
          const { bytes } = await fileBytes(f.id);
          const pageText = f.text_chars ? (await fileText(f.id)).text : "";
          const more = pageText.length > PART ? `\n\n[… call read_file with offset ${PART} for more of the page's text]` : "";
          return { content: [
            { type: "text" as const, text: `${f.filename} (image${f.note ? `; note: ${f.note}` : ""}${f.source_url ? `; from ${f.source_url}` : ""})${pageText ? `\n\nThe page's text:\n${pageText.slice(0, PART)}${more}` : ""}` },
            { type: "image" as const, data: Buffer.from(bytes).toString("base64"), mimeType: f.mime },
          ] };
        }
        const { text: twin } = await fileText(f.id);
        if (!twin) return text(`${f.filename} has no readable text${f.note ? ` (note: ${f.note})` : ""}.`);
        const from = Math.min(offset ?? 0, twin.length);
        const part = twin.slice(from, from + PART);
        const more = from + PART < twin.length ? `\n\n[… part ends at ${from + PART} of ${twin.length}: call read_file with offset ${from + PART} for more]` : "";
        return text(`${f.filename} (id ${f.id}, version ${f.version}${f.note ? `, note: ${f.note}` : ""})\n\n${part}${more}`);
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        await logError("read_file", reason);
        return { content: [{ type: "text" as const, text: `Persona couldn't read the file: ${reason}.` }], isError: true };
      }
    },
  );

  server.registerTool(
    "file_to",
    {
      title: "File a saved file",
      description:
        "Files a saved file (usually from the Inbox) to \"me\", \"playbook\", \"best\", \"design\" or an account. The card's File it button normally does this; call it yourself only when the user answers in chat.",
      inputSchema: z.object({
        file_id: z.string(),
        destination: z.string(),
        summary: z.string().optional().describe("One or two lines on what it is (shown in the vault)."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ file_id, destination, summary }) =>
      writing("file_to", "file it", user, async () => {
        const ws = await loadWorkspace();
        const f = ws.files?.find((x) => x.id === file_id.trim());
        // Someone else's own or waiting file reads as missing, like read_file.
        const mine = f && (f.destination === "me" ? f.owner === user : f.status === "holding" ? canHandle(f, user)
          : f.destination.startsWith("account:") ? canSeeAccount(ws, user, f.destination.slice(8)) : true);
        if (!f || !mine) throw new Error(`there's no file "${file_id}". list_notes lists the files waiting in the Inbox`);
        const d = parseDestination(ws, destination);
        if (!d || d === "auto") throw new Error(`"${destination}" isn't a place. Use me, playbook, best, design, inbox or an account's name`);
        if (d.startsWith("account:") && !canSeeAccount(ws, user, d.slice(8))) throw new Error(notAssigned(user, d.slice(8)));
        const next = await moveFile(f.id, d, { summary, by: user });
        return `Filed ${next.filename} in ${placeLabel(ws, next)}. It's in the Persona vault now.`;
      }),
  );

  // ---------- captured notes ----------
  server.registerTool(
    "list_notes",
    {
      title: "List captured notes",
      description:
        "Notes the user captured (browser extension, Mac shortcut). For persona-process-notes: turn each into a lesson or skill via review_output, then call resolve_note.",
      inputSchema: z.object({
        status: z.enum(["unprocessed", "processed", "dismissed", "all"]).optional().describe('Default "unprocessed".'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ status }) =>
      safely("list_notes", "list your notes", async () => {
        const ws = await loadWorkspace();
        const want = status ?? "unprocessed";
        const list = (ws.notes ?? []).filter((n) => n.user === user && (want === "all" || n.status === want)).reverse();
        const holding = want === "unprocessed" || want === "all" ? (ws.files ?? []).filter((f) => f.status === "holding" && canHandle(f, user)).reverse() : [];
        const filesPart = holding.length ? [
          "",
          `${holding.length} file${holding.length === 1 ? "" : "s"} waiting in the Inbox (read each with read_file; propose where it goes with review_output's file_proposals):`,
          ...holding.map((f) => `- file ${f.id} · ${f.filename} · ${kindOf(f.filename, f.mime)}${f.text_chars ? ` · ${f.text_chars.toLocaleString()} characters` : ""} · ${f.created_at.slice(0, 10)}` +
            `${f.note ? `\n  Note: ${f.note}` : ""}${f.source_url ? `\n  Source: ${f.source_url}` : ""}${f.suggestion ? `\n  Persona's guess: ${f.suggestion.destination} (${f.suggestion.reason})` : ""}`),
        ] : [];
        if (!list.length) return (want === "unprocessed" ? "No unprocessed notes." : `No ${want} notes.`) + (filesPart.length ? filesPart.join("\n") : want === "unprocessed" ? " Capture some with the Persona extension or Mac shortcut." : "");
        return [
          `${list.length} ${want === "all" ? "" : `${want} `}note${list.length === 1 ? "" : "s"} for ${user} (newest first):`,
          ...list.map((n) => [
            `- id ${n.id} · ${n.app}${n.hint ? ` · hint: ${n.hint}` : ""}${n.status !== "unprocessed" ? ` · ${n.status}` : ""} · ${n.created_at.slice(0, 10)}`,
            `  ${n.text.replace(/\n+/g, "\n  ")}`,
            ...(n.comment ? [`  Comment: ${n.comment}`] : []),
            ...(n.source_url || n.source_title ? [`  Source: ${[n.source_title, n.source_url].filter(Boolean).join(" · ")}`] : []),
          ].join("\n")),
          ...filesPart,
        ].join("\n");
      }),
  );

  server.registerTool(
    "resolve_note",
    {
      title: "Mark a note processed or dismissed",
      description: 'After processing a captured note: status "processed" (pass result_item_id if it became a lesson or skill) or "dismissed" (fluff or a duplicate).',
      inputSchema: z.object({
        id: z.string(),
        status: z.enum(["processed", "dismissed", "unprocessed"]),
        result_item_id: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id, status, result_item_id }) =>
      writing("resolve_note", "update the note", user, async () => {
        const ws = await loadWorkspace();
        const n = (ws.notes ?? []).find((x) => x.id === id.trim());
        if (!n) throw new Error(`there's no note "${id}". Call list_notes for the ids`);
        if (n.user !== user && !ws.members.find((m) => m.id === user && m.role === "owner")) throw new Error(`that note belongs to ${n.user}`);
        const result = result_item_id && ws.items.some((i) => i.id === result_item_id) ? result_item_id : undefined;
        await putNote({ ...n, status, result_item_id: result ?? (status === "processed" ? n.result_item_id : undefined), resolved_at: status === "unprocessed" ? undefined : now() });
        return `Note ${n.id} marked ${status}${result ? ` (became ${result})` : ""}.`;
      }),
  );
}

