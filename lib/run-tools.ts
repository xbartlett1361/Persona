// v10 Systems that run: the MCP tools. They register under their own names and answer as `system` (what
// "runnable", "schedule", "status", "start", "finish", "check_send", "answer", "undo", "lesson", "number")
// and `save` (what "goal"). Persona never runs anything: the user's scheduled task does, and calls these.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { loadWorkspace, putItem, putSysRun, putSendCheck, getSendCheck, setConfig } from "./repo";
import { newId, now } from "./util";
import { scoreDraft } from "./systems";
import { checkForSystem } from "./check";
import { shapedList } from "./lean";
import type { Helpers } from "./system-tools";
import type { SystemRun, Goal, GoalMetric, CardChoice, RunSpec } from "./types";
import {
  parseRunSpec, runSpecLines, pointerPrompt, cronOf, blocksOf, numbersOf, proposeNumbers, looksPasted, PASTED_FIX, prepareCards, decayNeeds,
  isQuiet, shouldNotify, goalMath, goalActual, goalStatus, answeredSince, headlineWithGoal, streak, missedRuns, missedCauses, MAX_CARDS, type CardInput,
} from "./runs";
import { findVisibleSystem, visibleRun, changeSystem, answerCard, undoAuto, decideCandidate, setRunStatus, decideNumber, RunRefused } from "./run-actions";

const CHOICE = ["confirm", "else", "discard"] as const;
const FINISH_SHAPE =
  "finish_run(run_id, headline (one line: what happened), summary?, ask_kind report|question|decision|blocked, needs_you? [one line each], " +
  `cards? [{kind, title (the thing itself), facts [2-3], goal_effect?, reversible, account?, big_account?, deadline?, numbers? [{name, value, normal? [lo, hi]}], based_on? [decision ids], key?}] (at most ${MAX_CARDS}; none on a good run), ` +
  "sent? [{what, to?, check_id}] (every send needs check_before_send first), assumptions? [], metrics? {name: number}, memory? [{text, source?, ref?}] (summaries only, never pasted messages), dedupe_key?)";

export function registerRunTools(server: McpServer, user: string, H: Helpers) {
  const wrap = (tool: string, action: string, fn: () => Promise<string>) =>
    H.writing(tool, action, user, async () => { try { return await fn(); } catch (e) { if (e instanceof RunRefused) throw H.reject(e.message); throw e; } });
  const sysOf = async (ref: string) => {
    const ws = await loadWorkspace();
    const item = findVisibleSystem(ws, user, ref);
    if (!item) throw H.reject(`no System "${ref}" you can see`);
    return { ws, item, sys: item.system! };
  };

  // ---------- Phase 1: make a System runnable ----------
  server.registerTool(
    "make_runnable",
    {
      title: "Make a System runnable",
      description: "After the interview (when, reads, lands, notify, never): saves how the System runs and returns the whole spec, a made-up example card and a two-turn \"why this one?\" exchange. Then ask \"Run it on a schedule?\" Yes / Change.",
      inputSchema: z.object({
        system_id: z.string(),
        trigger: z.string().describe('"Mondays 8am", "weekdays 9:30am" or "on_request".'),
        tz: z.string().optional().describe('IANA, e.g. "America/New_York".'),
        reads: z.array(z.string()).optional().describe('Connectors besides Persona, e.g. ["Gmail"].'),
        does: z.array(z.string()).describe("The steps of one run."),
        lands: z.enum(["report", "decisions", "drafts", "tasks"]),
        notify: z.enum(["vault_only", "one_message_when_needed"]).optional(),
        never: z.array(z.string()).optional().describe("The user's own limits (the two defaults are always on)."),
        local_only: z.boolean().optional(),
        goal_id: z.string().optional(),
        metric: z.enum(["replies", "meetings", "wins", "runs"]).optional(),
        numbers: z.array(z.object({ text: z.string().optional(), name: z.string().optional(), value: z.number().optional(), source: z.string() })).optional().describe("Sources for numbers in its rules; the rest are marked as assumptions."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (a) =>
      wrap("make_runnable", "make the System runnable", async () => {
        const { ws, item, sys } = await sysOf(a.system_id);
        const { run, errors } = parseRunSpec(a, sys.run);
        if (!run) throw H.reject(errors.join("; "));
        const goals = ws.config.goals ?? [];
        if (a.goal_id && !goals.some((g) => g.id === a.goal_id)) throw H.reject(`no goal "${a.goal_id}". Goals: ${goals.map((g) => `${g.id} ${g.name}`).join(", ") || "none yet (save what \"goal\")"}`);
        const numbers = numbersOf(sys, a.numbers, sys.numbers);
        const edit = !!sys.run;
        const next = { ...sys, run, numbers, ...(a.goal_id ? { goal: a.goal_id } : {}), ...(a.metric ? { metric: a.metric as GoalMetric } : {}) };
        const b = await changeSystem(item, next, `${edit ? "~" : "+"} runs ${run.trigger}, lands ${run.lands}`, edit ? `you changed how it runs (${run.trigger}, ${run.lands})` : `you made it runnable: ${run.trigger}, lands as ${run.lands}`);
        const assumed = numbers.filter((n) => n.assumption);
        const withNum = sys.decisions.find((d) => numbers.some((n) => n.where === d.id));
        const n0 = numbers.find((n) => n.where === withNum?.id);
        return [
          `${sys.name} v${b.version}, id ${item.id}`,
          ...runSpecLines(run).map((l) => `- ${l}`),
          ...(assumed.length ? [`- Assumptions (no source yet): ${assumed.map((n) => `${n.text} (${n.name})`).join(", ")}. Cards built on them show an "assumption" badge; after 4 runs Persona proposes your real number.`] : []),
          "",
          "Example card (made up, fictional account):",
          run.lands === "decisions"
            ? `> **Pause the "short subject" variant** · Bounce 2.6% on 180 sends (normal 0.5-2) · Replies 1.1% vs 2.4% for the other variant · Frees 40 sends a week for what's working · [Confirm] [Something else] [Discard]`
            : `> **${run.lands === "drafts" ? "6 follow-up drafts saved in Gmail" : run.lands === "tasks" ? "3 tasks for this week" : "Week of the 14th: 2 replies, 1 meeting"}** · ${run.lands === "drafts" ? "Each one is a draft; nothing was sent" : "One line each, no action needed"}`,
          "",
          "> You: Why this one?",
          `> Persona: ${n0 ? `It crossed ${n0.text}, the line in "${withNum!.rule.slice(0, 80)}"${n0.assumption ? " (an assumption until your runs show the real number)" : ""}.` : "It's the one thing this run found that changes what you do this week."} Discard it with a reason and the next run won't raise it under the same conditions.`,
          "",
          edit && run.status === "active"
            ? "Saved. The next run uses this version; the scheduled task doesn't change (it holds only the System's id)."
            : 'Ask the user: "Run it on a schedule?" Yes / Change. On Yes call schedule_system with the connectors you verified.',
        ].join("\n");
      }),
  );

  server.registerTool(
    "schedule_system",
    {
      title: "Schedule a System",
      description: "The user said Yes to \"Run it on a schedule?\". Checks the connectors you verified and returns scheduled_task {name, prompt, schedule}: create it as a cloud task (a desktop task if it runs only on their computer or there's no cloud).",
      inputSchema: z.object({
        system_id: z.string(),
        host: z.enum(["cloud", "desktop", "none"]).optional().describe("What this app can create."),
        connectors: z.array(z.object({ name: z.string(), ok: z.boolean(), how: z.string().optional().describe('How you verified it, e.g. "listed 1 draft". Without it, it counts as unchecked.') })).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ system_id, host, connectors }) =>
      wrap("schedule_system", "schedule the System", async () => {
        const { item, sys } = await sysOf(system_id);
        const r = sys.run;
        if (!r) throw H.reject(`${sys.name} isn't runnable yet: call make_runnable first`);
        if (!r.slots) return `${sys.name} runs when asked, so there's nothing to schedule. Say "Run ${sys.name}" any time.`;
        const at = now();
        const checked: NonNullable<RunSpec["connectors"]> = r.reads.filter((x) => x !== "Persona").map((name) => {
          const c = connectors?.find((x) => x.name.toLowerCase() === name.toLowerCase());
          const ok = !!c?.ok && !!c.how?.trim();
          return { name, ok, ...(c?.how ? { how: c.how.slice(0, 120) } : {}), ...(ok ? {} : { blocks: blocksOf(r, name) }), at };
        });
        const where = r.local_only ? "desktop" : host === "desktop" ? "desktop" : "cloud";
        const run: RunSpec = { ...r, status: "active", scheduled_at: r.status === "active" && r.scheduled_at ? r.scheduled_at : at, connectors: checked };
        const b = await changeSystem(item, { ...sys, run }, `~ scheduled ${r.trigger}`, `you scheduled it: ${r.trigger}`);
        const task = { name: `Persona: ${sys.name}`, prompt: pointerPrompt(item.id), schedule: { plain: r.trigger, tz: r.tz, cron: cronOf(r) }, where };
        const bad = checked.filter((c) => !c.ok);
        return [
          `Scheduled: ${sys.name} v${b.version}, ${r.trigger}${r.tz ? ` (${r.tz})` : ""}.`,
          ...(bad.length ? ["Not verified yet:", ...bad.map((c) => `- ${c.name}: ${c.how ? "failed" : "unchecked (say how you checked, e.g. listed 1 draft)"}. ${c.blocks}.`)] : []),
          "",
          "scheduled_task:",
          JSON.stringify(task),
          "",
          host === "none"
            ? `This app can't create scheduled tasks. Walk the user through it one step at a time, asking "Looks right / Looks wrong?" after each: 1. Open the Claude app's scheduled tasks (Claude Code: /schedule; desktop: Scheduled). 2. New task named "${task.name}". 3. Paste the prompt exactly. 4. Set ${r.trigger}${r.tz ? ` ${r.tz}` : ""}. 5. Save, then run it once now.`
            : `Create it as a ${where} scheduled task with exactly that prompt and schedule${where === "cloud" ? "; if this app has no cloud tasks, a desktop task" : ""}.`,
          "Then tell the user in one line: keep the task on \"ask before acting\", prefer read-only connections, and Persona can only flag a send after the fact.",
        ].join("\n");
      }),
  );

  server.registerTool(
    "system_status",
    {
      title: "Pause, resume or retire a System",
      description: "Pause, resume or retire a runnable System, or switch \"Run only on my computer\". Takes effect on the next run.",
      inputSchema: z.object({ system_id: z.string(), action: z.enum(["pause", "resume", "retire"]), local_only: z.boolean().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ system_id, action, local_only }) => wrap("system_status", "change the System", () => setRunStatus(user, system_id, action, local_only)),
  );

  // ---------- Phase 2: the run protocol ----------
  server.registerTool(
    "start_run",
    {
      title: "Start a System run",
      description: "First call of every scheduled run. Returns the brief: the System's current version, its memory, its last 3 runs, every card answered since the last run with the user's reason, and the goals it serves.",
      inputSchema: z.object({ system_id: z.string(), trigger: z.enum(["schedule", "on_request", "retry"]).optional(), dedupe_key: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ system_id, trigger, dedupe_key }) =>
      wrap("start_run", "start the run", async () => {
        const { ws, item, sys: s0 } = await sysOf(system_id);
        const r = s0.run;
        if (!r) throw H.reject(`${s0.name} isn't runnable yet: make it runnable first`);
        if (r.status === "paused" || r.status === "retired") return `${s0.name} is ${r.status}. Do nothing this time and don't message the user.`;
        const all = ws.sysruns ?? [];
        const again = dedupe_key ? all.find((x) => x.system === item.id && x.dedupe_key === dedupe_key) : undefined;
        const at = now();
        // Numbers marked as assumptions: after 4 runs that report them, propose the user's own.
        const mine = all.filter((x) => x.system === item.id && x.finishedAt).sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
        let sys = s0;
        const proposed = proposeNumbers(s0, mine, at);
        if (JSON.stringify(proposed) !== JSON.stringify(s0.numbers ?? [])) { sys = { ...s0, numbers: proposed }; await putItem({ ...item, system: sys }); }
        const run: SystemRun = again ?? { id: newId("sr-"), system: item.id, name: sys.name, version: sys.version, user, trigger: trigger ?? "schedule", ...(dedupe_key ? { dedupe_key } : {}), startedAt: at, needs_you: [], cards: [], sent: [], assumptions: [], createdAt: at };
        if (!again) await putSysRun(run);
        const last = mine[0];
        const answered = answeredSince(all, item.id, last?.finishedAt).slice(-20);
        const stillOpen = last ? last.cards.filter((c) => c.status === "open" || c.status === "quiet") : [];
        const goal = sys.goal ? (ws.config.goals ?? []).find((g) => g.id === sys.goal) : undefined;
        const gs = goal ? goalStatus(goal, goalActual(goal, ws.runs, all, ws.items), Date.now()) : undefined;
        const assumed = (sys.numbers ?? []).filter((n) => n.assumption);
        const bad = (r.connectors ?? []).filter((c) => !c.ok);
        return [
          `Run ${run.id} · ${sys.name} v${sys.version}${again ? " (same run: this dedupe_key already started it)" : ""}. You do the steps; Persona only keeps score. Call finish_run last.`,
          "",
          "## The System",
          `Job: ${sys.job}`,
          ...runSpecLines(r).map((l) => `- ${l}`),
          ...sys.decisions.map((d) => `- ${d.id}: ${d.rule}${assumed.some((n) => n.where === d.id) ? " [assumption]" : ""}`),
          ...(sys.quality_bar.length ? [`Quality bar: ${sys.quality_bar.map((q) => q.text).join("; ")}`] : []),
          ...((sys.suppress ?? []).length ? [`Don't raise: ${sys.suppress!.map((x) => `"${x.kind}" when ${x.when}`).join("; ")}`] : []),
          ...((sys.always_raise ?? []).length ? [`Always raise (never decide alone): ${sys.always_raise!.join(", ")}`] : []),
          ...(bad.length ? ["", "## Connectors not verified", ...bad.map((c) => `- ${c.blocks ?? c.name}. Check it this run; if it fails, say so with ask_kind "blocked".`)] : []),
          ...((sys.memory ?? []).length ? ["", "## Memory", ...sys.memory!.slice(-10).map((m) => `- ${m.text}${m.source ? ` (${m.source}${m.ref ? ` ${m.ref}` : ""})` : ""}`)] : []),
          "", "## Last 3 runs",
          ...(mine.length ? mine.slice(0, 3).map((m) => `- ${m.finishedAt!.slice(0, 10)}: ${m.headline ?? "(no headline)"}`) : ["- none yet: this is the first"]),
          "", "## Answered since the last run (follow every one; a Discard with a reason means don't raise it again under those conditions)",
          ...(answered.length ? answered.map(({ card }) => `- "${card.title}" (${card.kind}): ${card.answer!.choice === "else" ? "Something else" : card.answer!.choice === "discard" ? "Discard" : "Confirm"}${card.answer!.text ? `: "${card.answer!.text}"` : ""}`) : ["- nothing"]),
          ...(stillOpen.length ? ["", "## Still unanswered (raise again only if still true, with the same key; it goes quiet after 3 runs and drops after 5)", ...stillOpen.map((c) => `- key "${c.key}": ${c.title} (run ${c.age})`)] : []),
          ...(gs ? ["", "## Goal", `- ${gs.line}. Raise a goal card only when a number crosses a line.`] : []),
          "", "## Finish",
          FINISH_SHAPE,
          "A good run: no cards, one headline, nothing else. Write drafts, never send. Never put a pasted email or chat into any field.",
        ].join("\n");
      }),
  );

  const cardIn = z.object({
    kind: z.string(), title: z.string(), facts: z.array(z.string()).optional(), goal_effect: z.string().optional(), reversible: z.boolean().optional(),
    account: z.string().optional(), big_account: z.boolean().optional(), deadline: z.string().optional(),
    numbers: z.array(z.object({ name: z.string(), value: z.number(), normal: z.array(z.number()).optional() })).optional(), based_on: z.array(z.string()).optional(), key: z.string().optional(),
  });
  server.registerTool(
    "finish_run",
    {
      title: "Finish a System run",
      description: "Last call of every run (its shape is in start_run's reply). Quiet by default: a good run has no cards and no message.",
      inputSchema: z.object({
        run_id: z.string(), headline: z.string(), summary: z.string().optional(), ask_kind: z.enum(["report", "question", "decision", "blocked"]).optional(),
        needs_you: z.array(z.string()).optional(), cards: shapedList(z.array(cardIn), "As in start_run's reply.").optional(),
        sent: z.array(z.object({ what: z.string(), to: z.string().optional(), check_id: z.string().optional() })).optional(),
        assumptions: z.array(z.string()).optional(), metrics: z.record(z.string(), z.number()).optional(),
        memory: z.array(z.object({ text: z.string(), source: z.string().optional(), ref: z.string().optional() })).optional(),
        dedupe_key: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (a) =>
      wrap("finish_run", "finish the run", async () => {
        const ws = await loadWorkspace();
        const { run, sys: item } = (() => { try { return visibleRun(ws, user, a.run_id); } catch (e) { throw H.reject((e as Error).message); } })();
        // A retry replays: one run, never two.
        if (run.finishedAt) return `Already finished: ${run.headline}. Nothing stored twice.`;
        const sys = item.system!;
        const texts: [string, string][] = [["headline", a.headline], ["summary", a.summary ?? ""], ...(a.needs_you ?? []).map((t) => ["needs_you", t] as [string, string]),
          ...(a.cards ?? []).flatMap((c) => [["card", c.title], ...(c.facts ?? []).map((f) => ["card fact", f])] as [string, string][]), ...(a.memory ?? []).map((m) => ["memory", m.text] as [string, string])];
        for (const [field, t] of texts) { const why = looksPasted(t); if (why) throw H.reject(`${field}: looks like a pasted message (${why}). ${PASTED_FIX}`); }
        const at = now();
        const all = ws.sysruns ?? [];
        const prev = all.filter((x) => x.system === item.id && x.finishedAt).sort((x, y) => (y.finishedAt ?? "").localeCompare(x.finishedAt ?? ""))[0];
        const { cards, capped } = prepareCards(ws, item, (a.cards ?? []).slice(0, 12) as CardInput[], all, Date.now());
        const sent: SystemRun["sent"] = [];
        for (const s of a.sent ?? []) {
          const c = s.check_id ? await getSendCheck(s.check_id.trim()) : null;
          sent.push({ what: s.what.slice(0, 160), ...(s.to ? { to: s.to.slice(0, 120) } : {}), ...(s.check_id ? { check_id: s.check_id } : {}), checked: !!c && c.pass && c.system === item.id });
        }
        const goal = sys.goal ? (ws.config.goals ?? []).find((g) => g.id === sys.goal) : undefined;
        const gs = goal ? goalStatus(goal, goalActual(goal, ws.runs, all, ws.items), Date.now()) : undefined;
        const done: SystemRun = {
          ...run, finishedAt: at, finish_key: a.dedupe_key, headline: headlineWithGoal(a.headline, gs && goal ? { status: gs.status, name: goal.name } : undefined),
          ...(a.summary ? { summary: a.summary.slice(0, 1200) } : {}), ask_kind: a.ask_kind ?? "report",
          needs_you: decayNeeds(a.needs_you ?? [], prev), cards, sent, ...(sent.some((s) => !s.checked) ? { sent_unchecked: true } : {}),
          assumptions: (a.assumptions ?? []).map((x) => x.slice(0, 160)).slice(0, 10),
          ...(a.metrics ? { metrics: Object.fromEntries(Object.entries(a.metrics).slice(0, 20)) } : {}),
          ...(gs ? { goal_status: gs.status } : {}),
        };
        done.notified = shouldNotify(sys.run, done);
        await putSysRun(done);
        if (a.memory?.length) await putItem({ ...item, system: { ...sys, memory: [...(sys.memory ?? []), ...a.memory.map((m) => ({ text: m.text.slice(0, 200), ...(m.source ? { source: m.source.slice(0, 40) } : {}), ...(m.ref ? { ref: m.ref.slice(0, 120) } : {}), at }))].slice(-20) } });
        const open = cards.filter((c) => c.status === "open");
        const auto = cards.filter((c) => c.status === "auto");
        const st = streak([...all.filter((x) => x.id !== done.id), done], item.id);
        if (isQuiet(done)) return [`Logged: ${done.headline}. A quiet run: don't message the user.`, ...(auto.length ? [`Decided for you (logged, never sent): ${auto.map((c) => c.title).join("; ")}.`] : [])].join("\n");
        return [
          `Logged: ${done.headline}.`,
          ...(open.length ? [`${open.length} card${open.length > 1 ? "s" : ""} in To review.`] : []),
          ...(capped ? [`${capped} more went to "Still open": a run raises at most ${MAX_CARDS}.`] : []),
          ...(auto.length ? [`Decided for you (logged, never sent, one-tap undo in the vault): ${auto.map((c) => `${c.title} (${c.auto!.basis})`).join("; ")}.`] : []),
          ...(done.sent_unchecked ? [`SENT UNCHECKED: ${sent.filter((s) => !s.checked).map((s) => s.what).join("; ")}. Every send needs check_before_send first; this run is marked red in the vault.`] : []),
          `Streak: ${st.streak} run${st.streak === 1 ? "" : "s"} with at most one correction${st.eligible ? " (eligible for unattended runs; sending is never automatic)" : ""}.`,
          done.notified ? `Send the user one short message: "${done.headline}"${open.length ? `, ${open.length} to review` : ""}.` : "Don't message the user: it's in the vault.",
        ].join("\n");
      }),
  );

  // ---------- Phase 5: the pre-send check ----------
  server.registerTool(
    "check_before_send",
    {
      title: "Check before sending",
      description: "Before anything leaves (if the user sends it themselves): runs the pre-send check for this System's kind of job and returns a check_id. finish_run's sent[] needs a passing one.",
      inputSchema: z.object({ system_id: z.string(), draft: z.string(), account: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ system_id, draft, account }) =>
      wrap("check_before_send", "check the draft", async () => {
        const { ws, item, sys } = await sysOf(system_id);
        const lessons = checkForSystem(ws, user, draft, sys.trigger.task_types, account);
        const own = scoreDraft(ws, sys, draft, { account, taskType: sys.trigger.task_types[0], task: sys.job } as never).misses
          .filter((m) => !/needs_from_you/.test(m.why)); // what only the user adds is asked in chat, not checked on a send
        const misses = [...lessons.map((m) => `${m.title}: ${m.why}`), ...own.map((m) => `${m.title}: ${m.why}`)].slice(0, 8);
        const c = { id: newId("chk-"), system: item.id, user, at: now(), pass: !misses.length, misses, words: draft.split(/\s+/).filter(Boolean).length };
        await putSendCheck(c);
        return c.pass ? `Passes. check_id ${c.id}` : `Doesn't pass (check_id ${c.id} won't count): ${misses.join("; ")}. Fix it and check again.`;
      }),
  );

  // ---------- Phase 3-4: answers, undo, lessons, numbers ----------
  server.registerTool(
    "answer_card",
    {
      title: "Answer a run card",
      description: "The user's answer to a run card: confirm, else (with what they'd do instead) or discard (with one line why, optional). The next run reads it.",
      inputSchema: z.object({ run_id: z.string(), card_id: z.string(), choice: z.enum(CHOICE), text: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ run_id, card_id, choice, text }) => wrap("answer_card", "save the answer", () => answerCard(user, run_id, card_id, choice as CardChoice, text)),
  );
  server.registerTool(
    "undo_auto",
    {
      title: "Undo a decided-for-you card",
      description: "Undo a card Persona decided alone: that kind is always raised from now on.",
      inputSchema: z.object({ run_id: z.string(), card_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ run_id, card_id }) => wrap("undo_auto", "undo", () => undoAuto(user, run_id, card_id)),
  );
  server.registerTool(
    "run_lesson",
    {
      title: "Keep a lesson from a run",
      description: "A lesson from the user's answers: update (fold into the System), me (keep for this person) or skip.",
      inputSchema: z.object({ run_id: z.string(), candidate_id: z.string(), choice: z.enum(["update", "me", "skip"]) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ run_id, candidate_id, choice }) => wrap("run_lesson", "keep the lesson", () => decideCandidate(user, run_id, candidate_id, choice)),
  );
  server.registerTool(
    "run_number",
    {
      title: "Settle an assumed number",
      description: "An assumed number in a System's rules: use_observed (what the user's runs show), keep, or source (with where it comes from).",
      inputSchema: z.object({ system_id: z.string(), number_id: z.string(), action: z.enum(["use_observed", "keep", "source"]), source: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ system_id, number_id, action, source }) => wrap("run_number", "settle the number", () => decideNumber(user, system_id, number_id, action, source)),
  );

  // ---------- Phase 6: goals ----------
  server.registerTool(
    "save_goal",
    {
      title: "Save a goal",
      description: "One of 1-3 goals with a number and a date. Persona checks the math out loud; say its pushback to the user before moving on.",
      inputSchema: z.object({
        name: z.string(), metric: z.enum(["replies", "meetings", "wins", "runs"]), target: z.number(), by: z.string().describe("A date, e.g. 2027-03-31."),
        from: z.number().optional().describe("What it comes from, e.g. 4000 (sends)."), from_what: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (g) =>
      wrap("save_goal", "save the goal", async () => {
        const m = goalMath(g, Date.now());
        if (!m.ok) throw H.reject(m.line);
        const ws = await loadWorkspace();
        const goals = ws.config.goals ?? [];
        const same = goals.find((x) => x.owner === user && x.name.toLowerCase() === g.name.trim().toLowerCase());
        if (!same && goals.filter((x) => x.owner === user).length >= 3) throw H.reject("3 goals already: replace one (same name) or drop one in the vault");
        const goal: Goal = { id: same?.id ?? newId("g-"), name: g.name.trim().slice(0, 80), metric: g.metric, target: g.target, by: g.by.slice(0, 10), start: same?.start ?? now(), ...(g.from ? { from: g.from } : {}), ...(g.from_what ? { from_what: g.from_what.slice(0, 40) } : {}), check: [m.line, m.push].filter(Boolean).join(" "), owner: user };
        await setConfig({ goals: [...goals.filter((x) => x.id !== goal.id), goal] });
        return `Saved goal ${goal.id}: ${goal.name}. ${m.line}${m.push ? ` ${m.push}` : ""} Link a System to it with make_runnable(goal_id).`;
      }),
  );
}

// For the vault and /admin: missed runs for every runnable System.
export function missedFor(ws: { items: import("./types").Item[]; sysruns?: SystemRun[] }, nowMs: number) {
  return ws.items.filter((i) => i.type === "built_system" && i.system?.run).flatMap((i) => missedRuns(i, ws.sysruns ?? [], nowMs).map((m) => ({ system: i.id, name: i.system!.name, ...m, causes: missedCauses(i.system!.run!) })));
}
export { streak };
