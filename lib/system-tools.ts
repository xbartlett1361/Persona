// v7 Systems: the MCP tools. The user's AI does the thinking (persona-build-system); these tools give it the
// inputs, validate what it compiles, show the dry run, and save only after it.
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { loadWorkspace, putItem, setConfig } from "./repo";
import { canSeeAccount } from "./context";
import { resolveAccount, newId, now } from "./util";
import { TASK_TYPES } from "./routing";
import { parseSpec, specOf, verify, wordCount, checkLine, verifiable } from "./specs";
import { CARD, systemCardText, interviewText, type SystemCardData, type InterviewData } from "./cards";
import type { Workspace, Item, Account, Scope, SystemSpec, Run } from "./types";
import {
  parseSystem, draftSystem, tracedRuns, attributesOf, dryRunText, fixtureAccount, previewOf, bump, specToDecision,
  playbookSections, ruleLines, lostRules, fromIds, typeLabel, readAttr, resolveSystem, systemMarkdown, MAX_DECISIONS, MAX_RESEARCH, MAX_NEEDS, scopeLabel, skipEntry, decisionLine, decisionCounts,
} from "./systems";
import { sameRule } from "./brain";
import { shaped } from "./lean";
import { keepRunState } from "./run-actions";

type Txt = { content: { type: "text"; text: string }[]; isError?: boolean };
export type Helpers = {
  safely: (tool: string, action: string, fn: () => Promise<string>) => Promise<Txt>;
  writing: (tool: string, action: string, user: string, fn: () => Promise<string>) => Promise<Txt>;
  card: (tool: string, action: string, fn: () => Promise<{ text: string; data: object }>) => Promise<Txt & { structuredContent?: Record<string, unknown> }>;
  reject: (msg: string) => Error;
  readOnly: (user: string) => Promise<boolean>;
};

const MAX_DRAFTS = 30;
const DRAFT_DAYS = 14;
const types = Object.keys(TASK_TYPES) as [string, ...string[]];

// The schema the builder compiles to. Loose here; parseSystem gives plain-sentence errors.
const systemIn = z.object({
  name: z.string().describe('Short, e.g. "Proposal PDF".'),
  outcome: z.string().optional().describe('What the user gets every time, in one line a person would say: "A growth-plan PDF for one owner-led business, ready for your opener." Shown first wherever the System appears.'),
  job: z.string().describe("What it produces, for whom, and what triggers it, in one or two sentences."),
  trigger: z.object({ task_types: z.array(z.string()).describe(`Of: ${types.join(", ")}.`), phrases: z.array(z.string()).optional().describe('e.g. ["growth plan"].') }),
  context_to_load: z.array(z.string()).optional(),
  ask_first: z.array(z.union([z.string(), z.object({ question: z.string(), unless: z.string().optional().describe('Skip when known: "signal:<axis>" or "brief".') })])).optional().describe("Only what can't be found. Resolved per account: known answers are dropped."),
  research: z.array(z.object({
    step: z.string(), purpose: z.string().describe("Why the step is done. Required."), sources: z.array(z.string()).optional(), output: z.string().optional(),
    depth: z.string().optional(), depth_by_stage: z.record(z.string(), z.string()).optional().describe('e.g. {"new": "full", "returning": "only what changed"}.'),
    skip_when: z.string().optional(), from: z.array(z.string()).optional(),
  })).optional().describe(`At most ${MAX_RESEARCH}.`),
  decisions: z.array(z.object({
    id: z.string().optional(), rule: z.string().describe("The choice, in the imperative."), why: z.string().describe("Required. From the contrast or the interview; mark (guess) if unconfirmed."),
    applies_when: z.object({
      task_types: z.array(z.string()).optional(), audience: z.string().optional(), accounts_or_segments: z.array(z.string()).optional(),
      attributes: z.record(z.string(), z.string()).optional().describe('The account attributes that make it right, e.g. {"trust": "high"}. Values can list alternatives: "high|medium".'),
    }).describe("Required: task types or attributes."),
    never_applies_to: z.array(z.string()).optional(),
    if_reason_absent: z.string().describe("Required: how to adapt when its reason doesn't hold."),
    checks: z.array(z.object({ type: z.string(), max: z.number().optional(), pattern: z.string().optional(), test: z.string().optional() })).optional(),
    strength: z.enum(["hard", "default", "soft"]).optional(),
    from: z.array(z.string()).optional().describe("Provenance: run ids, lesson ids, interview, or migrated rule lines (S1.R3)."),
  })).optional().describe(`At most ${MAX_DECISIONS}.`),
  structure: z.array(z.object({ section: z.string(), purpose: z.string(), test: z.string().describe("What it must pass."), length: z.string().optional(), from: z.array(z.string()).optional() })).optional(),
  quality_bar: z.array(z.union([z.string(), z.object({ text: z.string(), from: z.array(z.string()).optional() })])).optional().describe("What made the best runs good, testable. Quality, never the look."),
  style_reference: z.string().optional().describe("Optional. A look to match; kept separate from quality."),
  human_touch: z.array(z.object({ slot: z.string().describe("The [[YOU]] slot."), kind: z.enum(["taste", "relationship", "judgment"]).optional(), goes_to: z.string().describe("Where it goes in the draft."), from: z.array(z.string()).optional() })).optional().describe(`Required, at least one. Sent with each draft as review_output\'s needs_from_you (at most ${MAX_NEEDS}), never inside the draft.`),
  checks: z.array(z.object({ type: z.string(), max: z.number().optional(), pattern: z.string().optional(), test: z.string().optional() })).optional(),
  evals: z.array(z.union([z.string(), z.object({ name: z.string().optional(), input: z.string(), rubric: z.array(z.string()).optional(), negative: z.boolean().optional() })])).optional().describe("Golden cases from past runs, and at least one negative (a job it must not take)."),
  automation_hint: z.array(z.object({ step: z.string(), mode: z.enum(["fixed", "AI", "human"]) })).optional(),
  provenance: z.object({ runs: z.array(z.string()).optional(), examples: z.array(z.string()).optional(), interview: z.array(z.object({ q: z.string(), a: z.string() })).optional() }).optional(),
  inputs_from: z.array(z.union([z.string(), z.object({ system: z.string(), use: z.string().optional() })])).optional(),
  handoff: z.string().optional(),
});
// The AI reads the System as one compact shape; parseSystem and the schema above still check everything.
const SYSTEM_SHAPE = `{name, outcome: one line the user would say, job, trigger: {task_types: [${types.join(", ")}], phrases?}, context_to_load?, ` +
  `ask_first?: [{question, unless?: "signal:<axis>"|"brief"}] (only what can't be found), ` +
  `research?: [{step, purpose, sources?, output?, depth?, depth_by_stage?: {new, returning}, skip_when?, from?}] (≤${MAX_RESEARCH}), ` +
  `decisions: [{id?, rule, why ("(guess)" if unconfirmed), applies_when: {task_types?, audience?, accounts_or_segments?, attributes?: {trust: "high|medium"}}, never_applies_to?, if_reason_absent, checks?, strength?: hard|default|soft, from?: [run ids, lesson ids, "interview", "S1.R3"]}] (≤${MAX_DECISIONS}), ` +
  `structure?: [{section, purpose, test, length?, from?}], quality_bar?: [{text, from?}] (quality, never the look), style_reference?, ` +
  `human_touch: [{slot: the [[YOU]] slot, kind?: taste|relationship|judgment, goes_to, from?}] (≥1; sent as review_output's needs_from_you, never inside the draft), ` +
  `checks?: [{type, max?|pattern?|test?}], evals?: [{name?, input, rubric?, negative?}] (≥1 negative), automation_hint?: [{step, mode: fixed|AI|human}], provenance?: {runs?, examples?, interview?: [{q, a}]}, ` +
  `inputs_from?: [{system: another System's name, use: what it takes}] (its latest output for the account loads first), handoff?: what this one passes on}. ` +
  `No client names or client numbers anywhere: abstract them.`;
const systemArg = shaped(systemIn, `The compiled System: ${SYSTEM_SHAPE}`);
const systemRef = shaped(systemIn, "A System, shaped as in dry_run_system.");

const preview = (ws: Workspace, sys: SystemSpec, draftId: string, scope: Scope, account: Account): SystemCardData["drafts"][number] => {
  const { resolved } = dryRunText(ws, sys, account);
  return {
    draft_id: draftId, name: sys.name, version: sys.version, scope: scopeLabel(ws, scope), preview: previewOf(sys),
    dry: {
      account: `${account.name}: ${resolved.diagnosis}`,
      counts: decisionCounts(resolved),
      lines: [
        ...resolved.decisions.map(decisionLine),
        ...resolved.research.map((r) => `Research: ${r.step}${r.depth ? ` (${r.depth})` : ""}`),
        ...resolved.ask.map((q) => `Ask first: ${q}`),
      ],
      needs: resolved.needs.map((x) => `${x.slot} → ${x.goes_to}`),
    },
  };
};

export function registerSystemTools(server: McpServer, user: string, opts: { vault?: string }, H: Helpers) {
  const visibleAccount = (ws: Workspace, name?: string): Account | undefined => {
    const slug = name?.trim() ? resolveAccount(ws, name.trim()) : undefined;
    const a = slug ? ws.accounts.find((x) => x.slug === slug) : undefined;
    return a && (!a.sample || ws.config.demoMode) && canSeeAccount(ws, user, a.slug) ? a : undefined;
  };
  const mySystems = (ws: Workspace) => ws.items.filter((i) => i.type === "built_system" && i.system && i.status === "active" && (!i.sample || ws.config.demoMode)
    && (i.scope === "team" || (i.scope === "me" && i.owner === user) || (i.scope.startsWith("account:") && canSeeAccount(ws, user, i.scope.slice(8)))));
  const findSystem = (ws: Workspace, ref: string) => {
    const r = ref.trim().toLowerCase();
    const all = mySystems(ws);
    return all.find((i) => i.id === ref.trim()) ?? all.find((i) => i.system!.name.toLowerCase() === r) ?? all.find((i) => i.system!.name.toLowerCase().includes(r));
  };
  type Draft = NonNullable<Workspace["config"]["systemDrafts"]>[number];
  // Every draft of the last 14 days, including ones already saved or replaced (so an older card can say why).
  const allDrafts = (ws: Workspace) => (ws.config.systemDrafts ?? []).filter((d) => Date.now() - Date.parse(d.at) < DRAFT_DAYS * 86_400_000);
  // Drafts still waiting for Save or Approve.
  const freshDrafts = (ws: Workspace) => allDrafts(ws).filter((d) => !d.replacedBy && !d.savedAs);
  // Keep every waiting draft, then the newest finished ones, up to MAX_DRAFTS.
  const keep = (list: Draft[]) => {
    const live = list.filter((d) => !d.replacedBy && !d.savedAs);
    const done = list.filter((d) => d.replacedBy || d.savedAs);
    return [...done.slice(-Math.max(0, MAX_DRAFTS - live.length)), ...live].sort((a, b) => a.at.localeCompare(b.at));
  };
  const sectionsOf = (d: Draft) => d.system.provenance.migrated_from ?? [];
  const overlaps = (a: Draft, ids: string[]) => sectionsOf(a).some((x) => ids.includes(x));
  // Why a card can't save any more, in words for the person.
  const gone = (ws: Workspace, d: Draft | undefined, what: string) => {
    if (!d) return `that ${what} is more than ${DRAFT_DAYS} days old or was never made: ask for it again`;
    const saved = ws.items.find((i) => i.id === d.savedAs);
    if (saved) return `already saved as ${saved.system?.name ?? saved.title} v${saved.system?.version ?? 1}`;
    if (d.replacedBy === "approved") return "replaced: you approved another card that covers the same sections, so nothing was saved from this one";
    return "replaced by the newer card below: tap that one. Nothing was saved from this one";
  };
  const runsSeen = (ws: Workspace, t: string) => tracedRuns(ws, t).filter((r) => r.user === user || (r.account && canSeeAccount(ws, user, r.account)) || !r.account);

  // ---------- 1. the inputs: traces, deliverables, outcomes, lessons, examples, attributes ----------
  server.registerTool(
    "system_inputs",
    {
      title: "Inputs for building a System",
      description:
        "Step 1 of persona-build-system: everything Persona has for one kind of job (runs with traces and outcomes, account attributes, lessons, examples, contrast pairs with interview questions) and a starting draft. Read-only.",
      inputSchema: z.object({
        task_type: z.enum(types).describe("The kind of job."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ task_type }) =>
      H.safely("system_inputs", "load the System inputs", async () => {
        const ws = await loadWorkspace();
        const runs = runsSeen(ws, task_type);
        const label = typeLabel(task_type);
        const acct = (r: Run) => ws.accounts.find((a) => a.slug === r.account);
        const attrs = (r: Run) => Object.entries(attributesOf(ws, acct(r))).map(([k, v]) => `${k}: ${v}`).join(", ") || "no attributes";
        const lessons = ws.items.filter((i) => i.type === "lesson" && (i.status === "active" || i.status === "trial") && (!i.sample || ws.config.demoMode) && specOf(ws, i).applies_when.task_types.includes(task_type)
          && (i.scope === "team" || (i.scope === "me" && i.owner === user) || (i.scope.startsWith("account:") && canSeeAccount(ws, user, i.scope.slice(8)))));
        const examples = ws.items.filter((i) => i.type === "example" && i.status === "active" && (i.tasks ?? []).includes(task_type) && (!i.sample || ws.config.demoMode));
        const draft = draftSystem({ ...ws, runs }, task_type);
        // Contrast pairs: two runs whose decisions differ on the same attribute.
        const pairs: string[] = [];
        const qs: string[] = [];
        const traced = runs.filter((r) => r.process);
        for (let i = 0; i < traced.length; i++) for (let j = i + 1; j < traced.length; j++) {
          const a = traced[i], b = traced[j];
          for (const da of a.process!.decisions) for (const db of b.process!.decisions) {
            if (!da.attribute || da.attribute !== db.attribute || sameRule(da.choice, db.choice)) continue;
            const va = readAttr(attributesOf(ws, acct(a)), da.attribute) ?? "?", vb = readAttr(attributesOf(ws, acct(b)), db.attribute) ?? "?";
            pairs.push(`- ${acct(a)?.name ?? "a run"} (${da.attribute}: ${va}) → ${da.choice}; ${acct(b)?.name ?? "another run"} (${db.attribute}: ${vb}) → ${db.choice}`);
            qs.push(`Why ${da.choice.toLowerCase()} for ${acct(a)?.name ?? "the first"} but ${db.choice.toLowerCase()} for ${acct(b)?.name ?? "the second"}? Was it the ${da.attribute}?`);
          }
        }
        const bad = runs.filter((r) => r.outcome === "no_response" || r.outcome === "lost");
        for (const r of bad.slice(0, 2)) qs.push(`The ${label.toLowerCase()} for ${acct(r)?.name ?? "one account"} got ${r.outcome === "lost" ? "lost" : "no response"}. What would you do differently?`);
        if (traced.length < 2) qs.push(`What changes when the account is different (bigger, colder, more technical)? With one run, every why is a guess.`);
        const out = [
          `Building a System for ${label}: ${runs.length} run${runs.length === 1 ? "" : "s"} (${traced.length} with a process trace), ${lessons.length} lesson${lessons.length === 1 ? "" : "s"}, ${examples.length} example${examples.length === 1 ? "" : "s"}.`,
          traced.length < 2 ? "Only one traced run: there's nothing to contrast, so mark every why (guess) unless the interview confirms it." : "",
          "",
          "## Runs",
          ...runs.slice(0, 8).flatMap((r) => [
            `### ${r.createdAt.slice(0, 10)} · ${acct(r)?.name ?? "no account"} · ${attrs(r)} · outcome: ${r.outcome ?? "none yet"}`,
            `Task: ${r.task}`,
            ...(r.process ? [
              ...(r.process.inputs_used.length ? [`Inputs: ${r.process.inputs_used.map((x) => `${x.what} (${x.source})`).join("; ")}`] : []),
              ...(r.process.research_steps.length ? [`Research: ${r.process.research_steps.map((x) => `${x.step}${x.why ? ` (why: ${x.why})` : ""}`).join("; ")}`] : []),
              ...(r.process.user_instructions.length ? [`Instructions: ${r.process.user_instructions.map((x) => `"${x.text}" (why: ${x.why})`).join("; ")}`] : []),
              ...(r.process.corrections.length ? [`Corrections: ${r.process.corrections.map((x) => `${x.before} → ${x.after} (why: ${x.why})`).join("; ")}`] : []),
              ...(r.process.decisions.length ? [`Decisions: ${r.process.decisions.map((x) => `${x.choice}${x.attribute ? ` [${x.attribute}]` : ""} (why: ${x.reason})`).join("; ")}`] : []),
              ...(r.process.human_inputs.length ? [`From the user: ${r.process.human_inputs.map((x) => x.what).join("; ")}`] : []),
              `Effort: ${Object.entries(r.process.effort).map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(", ") || "not recorded"}`,
            ] : ["(no process trace)"]),
            ...(r.output ? [`Deliverable (start): ${r.output.slice(0, 600).replace(/\s+/g, " ")}`] : []),
          ]),
          "",
          "## Lessons for this job",
          ...(lessons.length ? lessons.map((l) => `- id ${l.id} · ${l.title} (why: ${specOf(ws, l).why || "not stated"})`) : ["none"]),
          "",
          "## Approved examples",
          ...(examples.length ? examples.map((e) => `- id ${e.id} · ${e.title}${e.why ? ` (why it worked: ${e.why})` : ""}`) : ["none"]),
          "",
          "## Contrast pairs",
          ...(pairs.length ? pairs.slice(0, 6) : ["none: no two runs chose differently on the same attribute"]),
          "",
          `## Interview questions (at most 5; ask with system_interview)`,
          ...qs.slice(0, 5).map((q, i) => `${i + 1}. ${q}`),
          "",
          "## Persona's starting draft (refine it; don't just resend it)",
          "```json",
          JSON.stringify({ ...draft, changelog: undefined, version: undefined }, null, 1),
          "```",
          "",
          "Next: interview (system_interview), compile (abstract client names and numbers; keep quality separate from the look), self-test against the evals, then dry_run_system.",
        ];
        return out.filter((l, i) => l !== "" || out[i - 1] !== "").join("\n");
      }),
  );

  // ---------- 2. the interview card ----------
  registerAppTool(
    server,
    "system_interview",
    {
      title: "Persona interview",
      description:
        "Step 3 of persona-build-system: a card with at most 5 contrast or failure questions, one at a time, each skippable. The card sends the answers back; don't ask them in chat too.",
      inputSchema: z.object({
        name: z.string().describe('The System being built, e.g. "Proposal PDF".'),
        questions: z.array(z.object({ q: z.string(), why: z.string().optional().describe("What the answer decides."), options: z.array(z.string()).max(5).optional().describe("Choice buttons.") })).min(1).max(5),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.interview } },
    },
    async ({ name, questions }) =>
      H.card("system_interview", "show the interview", async () => {
        const data: InterviewData = { kind: "interview", name: name.trim().slice(0, 60), questions: questions.slice(0, 5).map((q) => ({ q: q.q.trim().slice(0, 300), ...(q.why ? { why: q.why.slice(0, 200) } : {}), ...(q.options?.length ? { options: q.options.map((o) => o.trim().slice(0, 40)).filter(Boolean).slice(0, 5) } : {}) })) };
        return { text: interviewText(data), data };
      }),
  );

  // ---------- 4. the dry run (always, before any save) ----------
  registerAppTool(
    server,
    "dry_run_system",
    {
      title: "Persona System dry run",
      description:
        "Step 6 of persona-build-system, required before any save: validates the System and runs it on an account (each decision applies, adapts, needs a check or skips; research sized to the account; what only the user adds). The card has one Save.",
      inputSchema: z.object({
        system: systemArg,
        account: z.string().optional().describe("An account to run it on; leave out for a fictional one that exercises every adaptation."),
        scope: z.enum(["me", "team", "account"]).optional().describe('Who gets it: "team" (default), "me", or "account" (only for the account named).'),
        replaces: z.string().optional().describe("The id of the System this rebuilds (it keeps its history and bumps its version)."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.system } },
    },
    async ({ system, account, scope, replaces }) =>
      H.card("dry_run_system", "dry-run the System", async () => {
        if (await H.readOnly(user)) throw H.reject("read-only members can't build Systems");
        const ws = await loadWorkspace();
        const prev = replaces ? findSystem(ws, replaces) : undefined;
        if (replaces && !prev) throw H.reject(`no System "${replaces}" you can see`);
        const r = parseSystem(system as Record<string, unknown>, ws, prev?.system ? { ...prev.system, version: prev.system.version + 1 } : undefined);
        if (!r.system) throw H.reject(r.errors.join("; "));
        const a = visibleAccount(ws, account) ?? fixtureAccount(r.system);
        const sc: Scope = scope === "me" ? "me" : scope === "account" && a.slug !== "fixture-brightline" ? `account:${a.slug}` : (prev?.scope ?? "team");
        const id = newId("sd-");
        const { text } = dryRunText(ws, r.system, a);
        const drafts = keep([...allDrafts(ws).map((d) => d.by === user && d.system.name === r.system!.name && !d.savedAs && !d.replacedBy ? { ...d, replacedBy: id } : d), { id, by: user, at: now(), system: r.system, scope: sc, dryRun: text, ...(prev ? { replaces: prev.id } : {}) }]);
        await setConfig({ systemDrafts: drafts });
        const data: SystemCardData = { kind: "system", vault: opts.vault, drafts: [preview(ws, r.system, id, sc, a)] };
        return { text: systemCardText(data), data };
      }),
  );

  // ---------- save, skip, update ----------
  const saveDraft = async (ws: Workspace, d: NonNullable<Workspace["config"]["systemDrafts"]>[number]): Promise<Item> => {
    const prev = d.replaces ? ws.items.find((i) => i.id === d.replaces && i.type === "built_system" && i.system) : undefined;
    const at = now();
    const system: SystemSpec = prev?.system
      ? keepRunState({ ...d.system, version: prev.system.version + 1, uses: prev.system.uses, tests: prev.system.tests, changelog: [...prev.system.changelog, { version: prev.system.version + 1, diff: `Rebuilt: ${d.system.decisions.length} decisions, ${d.system.research.length} research steps`, at }] }, prev.system)
      : { ...d.system, version: 1, changelog: [{ version: 1, diff: d.migration ? "Made from the playbook" : "First version", at }] };
    const item: Item = {
      ...(prev ?? { id: newId("sys-"), createdAt: at, owner: user, source: d.migration ? "migration" : "chat" }),
      type: "built_system", scope: d.scope, status: "active", updatedAt: at,
      title: system.name, body: system.job, tasks: system.trigger.task_types, system,
    } as Item;
    await putItem(item);
    return item;
  };

  server.registerTool(
    "save_system",
    {
      title: "Save a System",
      description: "Saves a System after its dry run (the draft_id from dry_run_system). There is no other way to save one.",
      inputSchema: z.object({ draft_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ draft_id }) =>
      H.writing("save_system", "save the System", user, async () => {
        const ws = await loadWorkspace();
        const any = allDrafts(ws).find((x) => x.id === draft_id.trim());
        const d = freshDrafts(ws).find((x) => x.id === draft_id.trim());
        if (!d && any?.savedAs) return `Saved: ${gone(ws, any, "dry run").replace(/^already saved as /, "")} (already).`;
        if (!d) throw H.reject(any ? gone(ws, any, "dry run") : `no dry run "${draft_id}": call dry_run_system first (dry runs last ${DRAFT_DAYS} days)`);
        const item = await saveDraft(ws, d);
        await setConfig({ systemDrafts: keep((ws.config.systemDrafts ?? []).map((x) => x.id === d.id ? { ...x, savedAs: item.id } : x)) });
        const s = item.system!;
        return `Saved: ${s.name} v${s.version} · ${scopeLabel(ws, item.scope)}. It loads in get_context for ${s.trigger.task_types.map((t) => typeLabel(t).toLowerCase()).join(", ")}, resolved for each account. id ${item.id}`;
      }),
  );

  server.registerTool(
    "skip_system",
    {
      title: "Skip a System suggestion",
      description: "The user tapped Skip on 'Make this a system?'. Persona asks again after 2 more runs of that kind of job.",
      inputSchema: z.object({ task_type: z.enum(types) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ task_type }) =>
      H.writing("skip_system", "skip the suggestion", user, async () => {
        const ws = await loadWorkspace();
        await setConfig({ systemSkips: skipEntry(ws, task_type, now()) });
        return `Skipped. Persona asks again after 2 more ${typeLabel(task_type).toLowerCase()} runs.`;
      }),
  );

  server.registerTool(
    "update_system",
    {
      title: "Update a System",
      description:
        "Folds one correction into a System as a new or changed decision, with a one-line diff and a version bump: from the review card's Update, or when the user approves a change in chat. Pass the lesson's spec if there is one.",
      inputSchema: z.object({
        system_id: z.string().describe("The System's id or name."),
        rule: z.string().describe("The decision, in the imperative."),
        spec: z.object({}).passthrough().optional().describe("The lesson's hidden spec, as proposed on the card."),
        why: z.string().optional().describe("Without a spec: why."),
        attributes: z.record(z.string(), z.string()).optional().describe('The account attributes it depends on, e.g. {"trust": "low"}.'),
        if_reason_absent: z.string().optional(),
        replaces_decision: z.string().optional().describe("The id of the decision this changes (d3), if any."),
        run_id: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ system_id, rule, spec, why, attributes, if_reason_absent, replaces_decision, run_id }) =>
      H.writing("update_system", "update the System", user, async () => {
        const ws = await loadWorkspace();
        const item = findSystem(ws, system_id);
        if (!item) throw H.reject(`no System "${system_id}" you can see`);
        const sys = item.system!;
        const parsed = spec ? parseSpec(spec as never, { source: run_id ? `run ${run_id}` : undefined }) : undefined;
        if (spec && !parsed?.spec) throw H.reject(parsed!.errors.join("; "));
        const sp = parsed?.spec ?? { why: why?.trim() || "(guess) from a correction", applies_when: { task_types: sys.trigger.task_types }, never_applies_to: [], checks: [{ type: "rule_text" as const }], strength: "default" as const, examples: { fires_on: "", does_not_fire_on: "" }, ...(if_reason_absent ? { bends_when: if_reason_absent } : {}) };
        const { decision, line } = specToDecision(rule.trim(), sp, sys, attributes);
        if (replaces_decision) decision.id = replaces_decision;
        if (if_reason_absent) decision.if_reason_absent = if_reason_absent;
        if (run_id) decision.from = [run_id];
        const old = replaces_decision ? sys.decisions.find((d) => d.id === replaces_decision) : sys.decisions.find((d) => sameRule(d.rule, rule));
        const diff = old ? `~ ${old.rule} → ${line}` : `+ ${line}`;
        const next = bump(sys, diff, { decision: old ? { ...decision, id: old.id } : decision });
        const v = parseSystem(next as unknown as Record<string, unknown>, ws, next);
        if (!v.system) throw H.reject(v.errors.join("; "));
        await putItem({ ...item, system: keepRunState({ ...v.system, version: next.version, changelog: next.changelog }, sys) });
        return `Updated: ${sys.name} v${next.version} · ${diff}`;
      }),
  );

  // ---------- backtest (on demand) ----------
  const checklist = (sys: SystemSpec): { n: number; text: string; auto?: (d: string) => string | undefined }[] => {
    const out: { n: number; text: string; auto?: (d: string) => string | undefined }[] = [];
    const add = (text: string, auto?: (d: string) => string | undefined) => out.push({ n: out.length + 1, text, auto });
    for (const s of sys.structure) add(`${s.section}: ${s.test}`);
    for (const q of sys.quality_bar) add(q.text);
    for (const c of [...sys.checks, ...sys.decisions.flatMap((d) => d.checks ?? [])].filter(verifiable)) add(checkLine(c), (d) => verify(c, d, wordCount(d)));
    // "What I need from you" goes in review_output's needs_from_you, not in the draft: no text search here.
    add(`Says what only the user can add (at most ${MAX_NEEDS} items, each saying where it goes), in chat and never inside the draft`);
    return out.slice(0, 20);
  };

  server.registerTool(
    "test_system",
    {
      title: "Backtest a System",
      description:
        "On demand: a past run's task and account, the System resolved for it and a numbered checklist. Regenerate from the System alone, compare on each check (never on looking identical), then call grade_system_test.",
      inputSchema: z.object({ system_id: z.string().describe("The System's id or name."), run_id: z.string().optional().describe("A past run to test on. Leave out for its best one.") }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ system_id, run_id }) =>
      H.safely("test_system", "start the backtest", async () => {
        const ws = await loadWorkspace();
        const item = findSystem(ws, system_id);
        if (!item) throw H.reject(`no System "${system_id}" you can see`);
        const sys = item.system!;
        const RANK: Record<string, number> = { won: 4, meeting: 3, replied: 2 };
        const pool = ws.runs.filter((r) => r.output && sys.trigger.task_types.includes(r.taskType) && (!r.account || canSeeAccount(ws, user, r.account)));
        const run = run_id ? pool.find((r) => r.id === run_id.trim()) : [...pool].sort((a, b) => (RANK[b.outcome ?? ""] ?? 0) - (RANK[a.outcome ?? ""] ?? 0) || b.createdAt.localeCompare(a.createdAt))[0];
        if (!run) throw H.reject(run_id ? `run ${run_id} has no saved deliverable for this System's job` : "no past run with a saved deliverable for this job yet");
        const account = run.account ? ws.accounts.find((a) => a.slug === run.account) : undefined;
        const r = resolveSystem(ws, sys, { account, taskTypes: [run.taskType] });
        return [
          `Backtest: ${sys.name} v${sys.version} on run ${run.id} (${run.createdAt.slice(0, 10)}${account ? `, ${account.name}` : ""}${run.outcome ? `, ${run.outcome}` : ""}).`,
          `Task: ${run.task}`,
          ...systemMarkdown(item, r),
          "",
          "## Checklist (grade each pass or fail; Persona checks the countable ones itself)",
          ...checklist(sys).map((c) => `${c.n}. ${c.text}${c.auto ? " (Persona checks)" : ""}`),
          "",
          "1. Write the deliverable for this task from the System alone. Don't look at the original until you're done.",
          "2. Then compare with the original below on each check: does yours meet it as well as the original did? Never grade on looking identical.",
          `3. Call grade_system_test(system_id "${item.id}", run_id "${run.id}", draft, results [{n, pass, note}]).`,
          "",
          "## The original",
          run.output!.slice(0, 12_000),
        ].join("\n");
      }),
  );

  server.registerTool(
    "grade_system_test",
    {
      title: "Grade a backtest",
      description: "After test_system: your regenerated draft and a pass or fail per checklist number. Persona checks the countable ones itself and keeps the score on the System.",
      inputSchema: z.object({
        system_id: z.string(), run_id: z.string(), draft: z.string(),
        results: z.array(z.object({ n: z.number().int(), pass: z.boolean(), note: z.string().optional() })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ system_id, run_id, draft, results }) =>
      H.writing("grade_system_test", "grade the backtest", user, async () => {
        const ws = await loadWorkspace();
        const item = findSystem(ws, system_id);
        if (!item) throw H.reject(`no System "${system_id}" you can see`);
        const list = checklist(item.system!);
        const graded = list.map((c) => {
          if (c.auto) { const why = c.auto(draft); return { c, pass: !why, note: why }; }
          const r = results.find((x) => x.n === c.n);
          return { c, pass: !!r?.pass, note: r ? r.note : "not graded" };
        });
        const passed = graded.filter((g) => g.pass).length;
        const misses = graded.filter((g) => !g.pass).map((g) => `${g.c.text.slice(0, 80)}${g.note ? ` (${g.note})` : ""}`);
        const line = `Matches your original on ${passed}/${list.length} checks.${misses.length ? ` Misses: ${misses.slice(0, 3).join("; ")}${misses.length > 3 ? `; +${misses.length - 3} more` : ""}.` : ""}`;
        const s = item.system!;
        await putItem({ ...item, system: { ...s, tests: [...(s.tests ?? []), { at: now(), run: run_id, passed, total: list.length, misses }].slice(-10) } });
        return line;
      }),
  );

  // ---------- migration: the hand-written playbook → Systems ----------
  server.registerTool(
    "playbook_sections",
    {
      title: "Playbook sections to convert",
      description: "For persona-migrate-playbook: every team playbook section with its rule lines numbered (S1.R1…), and the lessons that apply to each job. Read-only.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () =>
      H.safely("playbook_sections", "list the playbook", async () => {
        const ws = await loadWorkspace();
        const secs = playbookSections(ws);
        if (!secs.length) return "No playbook sections to convert.";
        const lessons = ws.items.filter((i) => i.type === "lesson" && i.status === "active" && i.scope === "team" && (!i.sample || ws.config.demoMode));
        return [
          `${secs.length} sections. Every numbered line must land in some System element's from (e.g. "from": ["S2.R4"]), or the migration is rejected.`,
          ...secs.flatMap((s, i) => [
            "", `## S${i + 1} · ${s.title} (id ${s.id}${s.tasks?.length ? `, for ${s.tasks.join(", ")}` : s.always ? ", always loaded" : ""})`,
            ...ruleLines(s, i + 1).map((r) => `${r.id} ${r.text}`),
          ]),
          "", "## Team lessons (link each into a decision of the System for its job, with from: [lesson id])",
          ...(lessons.length ? lessons.map((l) => `- id ${l.id} · ${l.title} · for ${specOf(ws, l).applies_when.task_types.join(", ")}`) : ["none"]),
        ].join("\n");
      }),
  );

  registerAppTool(
    server,
    "migrate_playbook",
    {
      title: "Persona: make Systems from the playbook",
      description:
        "For persona-migrate-playbook: one System per job (shape as in dry_run_system), each element's from naming the rule lines (S1.R1…) it came from; every numbered line must land somewhere. " +
        "Persona links lessons, dry-runs each and shows one approval card; old sections stay read-only until deleted. Send the whole plan in one call and show the user only the newest card.",
      inputSchema: z.object({
        systems: z.array(z.object({ system: systemRef, sections: z.array(z.string()).min(1).describe("The section ids it replaces.") })).min(1).max(10),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CARD.system } },
    },
    async ({ systems }) =>
      H.card("migrate_playbook", "convert the playbook", async () => {
        if (await H.readOnly(user)) throw H.reject("read-only members can't change the playbook");
        const ws = await loadWorkspace();
        const secs = playbookSections(ws);
        const errors: string[] = [];
        const built: { system: SystemSpec; sections: string[] }[] = [];
        let linked = 0;
        for (const [k, x] of systems.entries()) {
          const unknown = x.sections.filter((id) => !secs.some((s) => s.id === id));
          if (unknown.length) { errors.push(`System ${k + 1}: no playbook section ${unknown.join(", ")}`); continue; }
          const r = parseSystem({ ...(x.system as Record<string, unknown>), provenance: { ...((x.system as { provenance?: object }).provenance ?? {}), migrated_from: x.sections } }, ws);
          if (!r.system) { errors.push(`${(x.system as { name?: string }).name ?? `System ${k + 1}`}: ${r.errors.join("; ")}`); continue; }
          const sys = r.system;
          // Link lessons for this job into decisions by their spec (the ones the AI didn't already link).
          const have = fromIds(sys);
          for (const l of ws.items.filter((i) => i.type === "lesson" && i.status === "active" && i.scope === "team" && (!i.sample || ws.config.demoMode) && !have.has(i.id))) {
            const sp = specOf(ws, l);
            if (sp.applies_when.task_types.includes("any") || !sp.applies_when.task_types.some((t) => sys.trigger.task_types.includes(t))) continue;
            if (sys.decisions.length >= MAX_DECISIONS || sys.decisions.some((d) => sameRule(d.rule, l.title))) continue;
            const { decision } = specToDecision(l.title, sp, sys);
            sys.decisions.push({ ...decision, from: [l.id] });
            linked++;
          }
          built.push({ system: sys, sections: x.sections });
        }
        // Zero rules lost: every numbered line of every converted section is in some System's from.
        const all = new Set(built.flatMap((b) => [...fromIds(b.system)]));
        const ids = [...new Set(built.flatMap((b) => b.sections))];
        const lost = lostRules(ws, all, ids);
        if (lost.length) errors.push(`${lost.length} rule${lost.length > 1 ? "s" : ""} lost: ${lost.slice(0, 8).map((r) => `${r.id} "${r.text.slice(0, 60)}"`).join("; ")}. Put each in a decision, research step, structure test, quality bar or need, with its id in from`);
        if (errors.length) throw H.reject(errors.join(". "));
        const fixture = (s: SystemSpec) => fixtureAccount(s);
        const at = now();
        const drafts = built.map((b) => ({ id: newId("sd-"), by: user, at, system: b.system, scope: "team" as Scope, dryRun: dryRunText(ws, b.system, fixture(b.system)).text, migration: true }));
        // A newer plan replaces older cards that convert any of the same sections; their Approve then says so.
        await setConfig({ systemDrafts: keep([...allDrafts(ws).map((d) => d.migration && !d.savedAs && !d.replacedBy && overlaps(d, ids) ? { ...d, replacedBy: drafts[0].id } : d), ...drafts]) });
        const rules = ids.reduce((n, id) => n + ruleLines(secs.find((s) => s.id === id)!, secs.findIndex((s) => s.id === id) + 1).length, 0);
        const data: SystemCardData = {
          kind: "system", vault: opts.vault,
          drafts: drafts.map((d) => preview(ws, d.system, d.id, "team", fixture(d.system))),
          migration: { sections: ids.length, rules, lost: 0 },
        };
        const left = secs.filter((s) => !ids.includes(s.id)).map((s) => s.title);
        return { text: `${systemCardText(data)}\n\nRules checked: ${rules}, lost 0. Lessons linked: ${linked}.${left.length ? ` Left as text: ${left.join(", ")}.` : ""}`, data };
      }),
  );

  server.registerTool(
    "approve_systems",
    {
      title: "Approve the migrated Systems",
      description: "The user tapped Approve on the migration card. Saves every System and keeps the old sections as read-only reference until the user deletes them.",
      inputSchema: z.object({ draft_ids: z.array(z.string()).min(1) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ draft_ids }) =>
      H.writing("approve_systems", "save the Systems", user, async () => {
        const ws = await loadWorkspace();
        const asked = allDrafts(ws).filter((d) => draft_ids.includes(d.id));
        const ds = asked.filter((d) => !d.replacedBy && !d.savedAs);
        if (!ds.length) {
          // Tapped twice: it's done. Replaced or expired: say why, plainly.
          if (asked.length && asked.every((d) => d.savedAs)) return `Already saved: ${asked.map((d) => gone(ws, d, "plan").replace(/^already saved as /, "")).join(", ")}.`;
          throw H.reject(gone(ws, asked.find((d) => !d.savedAs), "plan"));
        }
        // A section another approved card already turned into a System isn't converted twice.
        const done = ds.filter((d) => sectionsOf(d).some((x) => ws.items.some((i) => i.id === x && i.readOnly)));
        if (done.length) throw H.reject(`replaced: ${done.map((d) => d.system.name).join(", ")} covers sections you already approved in another card, so nothing was saved from this one. Ask for a new plan if you want them rebuilt`);
        const saved: Item[] = [];
        for (const d of ds) saved.push(await saveDraft(ws, d));
        const sectionIds = new Set(ds.flatMap(sectionsOf));
        for (const s of ws.items.filter((i) => sectionIds.has(i.id))) await putItem({ ...s, readOnly: true });
        const ids = [...sectionIds];
        await setConfig({ systemDrafts: keep((ws.config.systemDrafts ?? []).map((x) => {
          const k = ds.findIndex((d) => d.id === x.id);
          if (k >= 0) return { ...x, savedAs: saved[k].id };
          return x.migration && !x.savedAs && !x.replacedBy && overlaps(x, ids) ? { ...x, replacedBy: "approved" } : x;
        })) });
        return `Saved ${saved.length} Systems: ${saved.map((i) => `${i.system!.name} v${i.system!.version}`).join(", ")}. ${sectionIds.size} old sections kept read-only in the vault until you delete them.`;
      }),
  );

}
