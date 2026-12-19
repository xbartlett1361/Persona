// v10 Systems that run: the run spec, the run protocol, cards that teach, earned autonomy, checks in code,
// goals, missed runs and decay. Every call goes through the real MCP route as the AI would make it
// (system what "start" etc.). All companies, people and numbers here are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryKV, useKV } from "../lib/kv";
import { writeWorkspace, loadWorkspace } from "../lib/repo";
import { inWorkspace, MAIN } from "../lib/scope";
import { sampleWorkspace } from "../lib/migrate";
import { parseSystem } from "../lib/systems";
import { POST as mcpPOST } from "../app/api/[secret]/[user]/mcp/route";
import { parseSchedule, dueTimes, missedRuns, goalMath, looksPasted, numbersIn, parseCondition, prepareCards } from "../lib/runs";
import type { Item, SystemRun, SystemSpec } from "../lib/types";
import { account, item } from "./helpers";

process.env.DEMO_SECRET = "v10-secret-for-tests";
const S = process.env.DEMO_SECRET;
const tick = () => new Promise((r) => setTimeout(r, 3));

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const res = await mcpPOST(new Request(`http://localhost/api/${S}/xander/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }), { params: Promise.resolve({ secret: S, user: "xander" }) });
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : body);
}
const sys = async (what: string, args: Record<string, unknown>) => {
  const r = (await rpc("tools/call", { name: "system", arguments: { what, ...args } })).result;
  return { text: r.content[0].text as string, error: !!r.isError };
};
const ws = () => inWorkspace(MAIN, loadWorkspace);

const RAISE = "Raise volume when reply rate is above 3%";
const PAUSE = "Pause a variant when bounce is over 2%";
function outreach(): SystemSpec {
  const r = parseSystem({
    name: "Discovery outreach",
    job: "Weekly cold outreach to owner-led clinics: read replies, then draft follow-ups as Gmail drafts.",
    trigger: { task_types: ["cold_email"] },
    decisions: [
      { rule: RAISE, why: "(guess) more sends only pay when people answer", applies_when: { task_types: ["cold_email"] }, if_reason_absent: "Hold volume" },
      { rule: PAUSE, why: "(guess) bounces hurt the domain", applies_when: { task_types: ["cold_email"] }, if_reason_absent: "Keep it running" },
    ],
    quality_bar: ["Every follow-up names something the person said"],
    human_touch: [{ slot: "The first line", goes_to: "the opener" }],
    evals: [{ input: "Follow up with a fictional clinic" }, { input: "A build prompt", negative: true }],
  }, sampleWorkspace());
  assert.ok(r.system, r.errors.join("; "));
  return { ...r.system!, version: 1, changelog: [{ version: 1, diff: "First version", at: new Date().toISOString() }] };
}

async function fresh(extra: Partial<Item> = {}) {
  useKV(new MemoryKV());
  await inWorkspace(MAIN, async () => {
    const w = sampleWorkspace();
    await writeWorkspace({
      ...w, runs: [], sysruns: [], config: { ...w.config, demoMode: false },
      accounts: [account("fernhill-dental", "Fernhill Dental (fictional)"), account("big-clinic", "Northgate Health (fictional)", "", { big: true })],
      items: [...w.items.filter((i) => i.type !== "built_system"), item({ id: "sys-out", type: "built_system", title: "Discovery outreach", system: outreach(), tasks: ["cold_email"], ...extra })],
    });
  });
}
const SPEC = { system_id: "sys-out", trigger: "Mondays 8am", tz: "America/New_York", reads: ["Gmail"], does: ["Read last week's replies in Gmail", "Draft follow-ups as Gmail drafts"], lands: "decisions", notify: "one_message_when_needed", never: ["Never email anyone marked do-not-contact"] };
const runOnce = async (finish: Record<string, unknown>, key?: string) => {
  const s = await sys("start", { system_id: "sys-out", ...(key ? { dedupe_key: key } : {}) });
  assert.ok(!s.error, s.text);
  const id = s.text.match(/Run (sr-\S+)/)![1];
  const f = await sys("finish", { run_id: id, headline: "Week done", ...finish });
  await tick();
  return { id, start: s.text, finish: f };
};
const lastRun = async () => { const w = await ws(); return [...(w.sysruns ?? [])].sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""))[0]; };
const card = (p: Record<string, unknown> = {}) => ({ kind: "pause variant", title: "Pause the short-subject variant", facts: ["Bounce 2.4% on 180 sends", "Replies 1.1%"], reversible: true, numbers: [{ name: "bounce", value: 2.4 }], ...p });

test("v10 1. a run spec has all six parts; the task's prompt holds only the System's id; an edit changes the next run, not the task", async () => {
  await fresh();
  const made = await sys("runnable", SPEC);
  assert.ok(!made.error, made.text);
  assert.match(made.text, /Run it on a schedule\?" Yes \/ Change/);
  assert.match(made.text, /Example card \(made up/);
  assert.match(made.text, /You: Why this one\?/);
  const r = (await ws()).items.find((i) => i.id === "sys-out")!.system!.run!;
  assert.equal(r.trigger, "Mondays 8am");
  assert.deepEqual(r.reads, ["Persona", "Gmail"]);
  assert.equal(r.does.length, 2);
  assert.equal(r.lands, "decisions");
  assert.equal(r.notify, "one_message_when_needed");
  assert.deepEqual(r.never.slice(0, 2), ["sends nothing outside, writes drafts only", "never stores pasted messages"]);
  assert.equal(r.never[2], "Never email anyone marked do-not-contact");
  assert.deepEqual(r.slots, { days: [1], hour: 8, minute: 0 });
  const sch = await sys("schedule", { system_id: "sys-out", host: "cloud", connectors: [{ name: "Gmail", ok: true, how: "listed 1 draft" }] });
  assert.ok(!sch.error, sch.text);
  const task = JSON.parse(sch.text.split("scheduled_task:\n")[1].split("\n")[0]);
  assert.match(task.prompt, /^Run my Persona System sys-out\. Call system \(what "start"\) first and system \(what "finish"\) last\.$/);
  assert.doesNotMatch(task.prompt, /Monday|Gmail|draft/i, "the prompt holds only the id");
  assert.equal(task.schedule.cron, "0 8 * * 1");
  assert.match(sch.text, /ask before acting/);
  // Edit: the next run's brief has the new schedule; the task (its prompt) is the same.
  const edit = await sys("runnable", { ...SPEC, trigger: "Sundays 11am" });
  assert.match(edit.text, /the scheduled task doesn't change/);
  const s = await sys("start", { system_id: "sys-out" });
  assert.match(s.text, /When: Sundays 11am/);
  const v = (await ws()).items.find((i) => i.id === "sys-out")!.system!;
  assert.ok(v.changelog.every((c, i) => i === 0 || c.why), "every change has a why");
  // A connector the user only said was "done" isn't verified.
  const unverified = await sys("schedule", { system_id: "sys-out", connectors: [{ name: "Gmail", ok: true }] });
  assert.match(unverified.text, /Gmail: unchecked.*Without Gmail, this System can't read last week's replies in Gmail/);
});

test("v10 2. start returns cards answered since the last run with reasons; a Discard becomes a scoped candidate; once accepted, the card isn't re-raised under the same conditions", async () => {
  await fresh();
  await sys("runnable", SPEC);
  const one = await runOnce({ ask_kind: "decision", cards: [card({ kind: "raise volume", title: "Raise volume on the clinic list", numbers: [{ name: "bounce", value: 2.4 }] })] });
  const ans = await sys("answer", { run_id: one.id, card_id: "c1", choice: "discard", text: "bounce over 2%" });
  assert.ok(!ans.error, ans.text);
  const cand = (await lastRun()).candidates![0];
  assert.match(cand.rule, /In Discovery outreach, don't raise "raise volume" cards when bounce over 2%/);
  assert.deepEqual(cand.spec.applies_when.task_types, ["cold_email"], "scoped to the System's job, never global");
  assert.deepEqual(cand.suppress, { kind: "raise volume", when: "bounce over 2%", metric: "bounce", op: ">", value: 2 });
  const two = await sys("start", { system_id: "sys-out" });
  assert.match(two.text, /"Raise volume on the clinic list" \(raise volume\): Discard: "bounce over 2%"/);
  const lesson = await sys("lesson", { run_id: one.id, candidate_id: cand.id, choice: "update" });
  assert.match(lesson.text, /Updated: Discovery outreach v\d+\. v\d+: you discarded 1 "raise volume" card when bounce was over 2/);
  const v = (await ws()).items.find((i) => i.id === "sys-out")!.system!;
  assert.match(v.changelog.at(-1)!.why!, /you discarded 1 "raise volume" card when bounce was over 2/);
  const id2 = two.text.match(/Run (sr-\S+)/)![1];
  await sys("finish", { run_id: id2, headline: "Week 2", cards: [card({ kind: "raise volume", title: "Raise volume again", numbers: [{ name: "bounce", value: 2.6 }] }), card({ kind: "raise volume", title: "Raise volume, clean list", numbers: [{ name: "bounce", value: 1.2 }] })] });
  const r = await lastRun();
  assert.equal(r.cards[0].status, "suppressed", "same conditions: not raised");
  assert.equal(r.cards[1].status, "open", "bounce under 2%: raised");
});

test("v10 3. a good run has zero cards and sends no notification", async () => {
  await fresh();
  await sys("runnable", SPEC);
  const { finish } = await runOnce({ summary: "6 follow-up drafts saved in Gmail." });
  assert.match(finish.text, /A quiet run: don't message the user/);
  const r = await lastRun();
  assert.equal(r.cards.length, 0);
  assert.equal(r.notified, false);
  // A run with a card does notify (one_message_when_needed).
  await runOnce({ ask_kind: "decision", cards: [card()] });
  assert.equal((await lastRun()).notified, true);
});

test("v10 4. three identical Confirms on a reversible kind: the 4th is decided for you with an undo; a big account is raised anyway; an undo makes it always-raise", async () => {
  await fresh();
  await sys("runnable", SPEC);
  for (let i = 0; i < 3; i++) {
    const { id } = await runOnce({ ask_kind: "decision", cards: [card()] });
    const a = await sys("answer", { run_id: id, card_id: "c1", choice: "confirm" });
    assert.ok(!a.error, a.text);
  }
  const four = await runOnce({ ask_kind: "decision", cards: [card({ title: "Pause the long-subject variant" }), card({ title: "Pause the variant at Northgate", account: "big-clinic" })] });
  const r = await lastRun();
  assert.equal(r.cards[0].status, "auto");
  assert.match(r.cards[0].auto!.basis, /You chose Confirm the last 3 times for "pause variant"; it can be undone; nothing unusual/);
  assert.match(four.finish.text, /Decided for you \(logged, never sent, one-tap undo/);
  assert.equal(r.cards[1].status, "open", "a big account is raised");
  assert.equal(r.cards[1].raised, "big account");
  // Not reversible: never decided alone.
  await runOnce({ cards: [card({ title: "Pause the third variant", reversible: false })] });
  assert.equal((await lastRun()).cards[0].status, "open");
  const undo = await sys("undo", { run_id: four.id, card_id: "c1" });
  assert.match(undo.text, /"pause variant" cards are always raised now/);
  const w = await ws();
  assert.deepEqual(w.items.find((i) => i.id === "sys-out")!.system!.always_raise, ["pause variant"]);
  assert.ok(w.items.some((i) => i.type === "lesson" && /always show me "pause variant" cards/.test(i.title)), "the undo is saved as a lesson");
  await runOnce({ cards: [card({ title: "Pause a fourth variant" })] });
  const after = await lastRun();
  assert.equal(after.cards[0].status, "open");
  assert.equal(after.cards[0].raised, "you asked to always see these");
});

test("v10 5. a send without a passing check ID is marked sent unchecked; a checked one isn't", async () => {
  await fresh();
  await sys("runnable", SPEC);
  const bad = await runOnce({ sent: [{ what: "Follow-up to Fernhill Dental (fictional)" }] });
  assert.match(bad.finish.text, /SENT UNCHECKED: Follow-up to Fernhill Dental/);
  assert.equal((await lastRun()).sent_unchecked, true);
  const chk = await sys("check_send", { system_id: "sys-out", draft: "Hi Dana, a quick follow-up on the scheduling gap you mentioned. Worth a call Tuesday?" });
  assert.match(chk.text, /^Passes\. check_id/);
  const id = chk.text.match(/check_id (chk-\S+)/)![1];
  const good = await runOnce({ sent: [{ what: "Follow-up", check_id: id }] });
  assert.doesNotMatch(good.finish.text, /SENT UNCHECKED/);
  assert.equal((await lastRun()).sent_unchecked, undefined);
  // A check ID from another System doesn't count.
  await runOnce({ sent: [{ what: "Follow-up", check_id: "chk-made-up" }] });
  assert.equal((await lastRun()).sent_unchecked, true);
});

test("v10 6. a number with no source is an assumption; its cards show the badge; after 4 runs Persona proposes the observed number", async () => {
  await fresh();
  await sys("runnable", { ...SPEC, numbers: [{ text: "2%", source: "Our deliverability vendor's limit (fictional)" }] });
  const nums = (await ws()).items.find((i) => i.id === "sys-out")!.system!.numbers!;
  const three = nums.find((n) => n.text === "3%")!;
  assert.equal(three.assumption, true);
  assert.equal(three.name, "reply rate");
  assert.equal(nums.find((n) => n.text === "2%")!.assumption, false, "a sourced number isn't an assumption");
  for (const v of [1.2, 1.6, 1.4, 1.5]) await runOnce({ metrics: { reply_rate: v }, cards: [card({ kind: "raise volume", title: "Raise volume", based_on: [three.where], numbers: [] })] });
  assert.equal((await lastRun()).cards[0].assumption, true, "built on an assumption: the badge");
  const s = await sys("start", { system_id: "sys-out" });
  assert.match(s.text, /Raise volume when reply rate is above 3% \[assumption\]/);
  const p = (await ws()).items.find((i) => i.id === "sys-out")!.system!.numbers!.find((n) => n.id === three.id)!;
  assert.deepEqual({ value: p.proposed?.value, runs: p.proposed?.runs }, { value: 1.5, runs: 4 });
  const use = await sys("number", { system_id: "sys-out", number_id: three.id, action: "use_observed" });
  assert.match(use.text, /uses 1\.5% \(your runs\), not the assumed 3%/);
  const after = (await ws()).items.find((i) => i.id === "sys-out")!.system!;
  assert.ok(after.decisions.some((d) => d.rule === "Raise volume when reply rate is above 1.5%"));
  assert.equal(after.numbers!.find((n) => n.id === three.id)!.assumption, false);
});

test("v10 7. a due run with no start 2 hours later shows Missed", () => {
  const slots = parseSchedule("Sundays 11am") as { days: number[]; hour: number; minute: number };
  assert.deepEqual(slots, { days: [0], hour: 11, minute: 0 });
  // Sunday Dec 13 2026, 11am New York = 16:00 UTC.
  assert.deepEqual(dueTimes(slots, "America/New_York", Date.parse("2026-12-12T00:00:00Z"), Date.parse("2026-12-14T00:00:00Z")).map((d) => new Date(d).toISOString()), ["2026-12-13T16:00:00.000Z"]);
  const sysItem = item({ id: "sys-out", type: "built_system", title: "x", system: { ...outreach(), run: { trigger: "Sundays 11am", tz: "America/New_York", slots, reads: ["Persona"], does: ["x"], lands: "report", notify: "vault_only", never: [], status: "active", scheduled_at: "2026-12-10T00:00:00Z" } } });
  const at = (iso: string) => Date.parse(iso);
  assert.deepEqual(missedRuns(sysItem, [], at("2026-12-13T17:30:00Z")), [], "within 2 hours: not missed yet");
  assert.deepEqual(missedRuns(sysItem, [], at("2026-12-13T18:01:00Z")).map((m) => m.label), ["Sunday 11am"]);
  const started = { system: "sys-out", startedAt: "2026-12-13T16:20:00Z" } as SystemRun;
  assert.deepEqual(missedRuns(sysItem, [started], at("2026-12-13T19:00:00Z")), [], "it ran");
  // Paused: nothing is missed.
  assert.deepEqual(missedRuns({ ...sysItem, system: { ...sysItem.system!, run: { ...sysItem.system!.run!, status: "paused" } } }, [], at("2026-12-13T19:00:00Z")), []);
});

test("v10 8. unanswered for 3 runs moves to Still open; after 5 it's gone (unless past its deadline)", async () => {
  await fresh();
  await sys("runnable", SPEC);
  const statuses: string[] = [];
  for (let i = 0; i < 5; i++) {
    await runOnce({ needs_you: ["Pick the January list"], cards: [card({ title: "Pause the short-subject variant", reversible: false }), card({ title: "Renew the list before the deadline", kind: "list", reversible: false, deadline: "2026-01-02" })] });
    const r = await lastRun();
    statuses.push(`${r.cards[0].age}:${r.cards[0].status}`);
    if (i === 4) assert.equal(r.cards[1].status, "open", "past its deadline: never dropped");
  }
  assert.deepEqual(statuses, ["1:open", "2:open", "3:quiet", "4:quiet", "5:dropped"]);
  // needs_you decays the same way.
  assert.deepEqual((await lastRun()).needs_you.map((n) => `${n.age}:${n.status}`), ["5:dropped"]);
});

test("v10 10. retrying finish with the same dedupe_key stores one run; a retried save replays", async () => {
  await fresh();
  await sys("runnable", SPEC);
  const s1 = await sys("start", { system_id: "sys-out", dedupe_key: "2026-12-14T08:00" });
  const s2 = await sys("start", { system_id: "sys-out", dedupe_key: "2026-12-14T08:00" });
  const id = s1.text.match(/Run (sr-\S+)/)![1];
  assert.equal(s2.text.match(/Run (sr-\S+)/)![1], id, "the same run");
  const f1 = await sys("finish", { run_id: id, headline: "Week done", cards: [card()], dedupe_key: "fin-1" });
  const f2 = await sys("finish", { run_id: id, headline: "Week done", cards: [card()], dedupe_key: "fin-1" });
  assert.equal(f2.text, f1.text);
  const w = await ws();
  assert.equal((w.sysruns ?? []).length, 1);
  assert.equal(w.sysruns![0].cards[0].age, 1, "not processed twice");
  // A generic write: the same key replays the first answer.
  const save = async () => (await rpc("tools/call", { name: "save", arguments: { what: "goal", name: "Demos (fictional)", metric: "meetings", target: 100, by: "2027-06-30", from: 4000, dedupe_key: "goal-1" } })).result.content[0].text as string;
  assert.equal(await save(), await save());
  assert.equal(((await ws()).config.goals ?? []).length, 1);
});

test("v10 pasted messages are refused; summaries with a source are kept", async () => {
  await fresh();
  await sys("runnable", SPEC);
  const s = await sys("start", { system_id: "sys-out" });
  const id = s.text.match(/Run (sr-\S+)/)![1];
  const bad = await sys("finish", { run_id: id, headline: "Week", summary: "From: Dana Reyes <dana@example.com>\nSubject: Re: scheduling\nSounds good, Tuesday works." });
  assert.ok(bad.error);
  assert.match(bad.text, /looks like a pasted message \(it has email header lines/);
  const mem = await sys("finish", { run_id: id, headline: "Week", memory: [{ text: "Fernhill (fictional) asked to talk after the holidays", source: "Gmail", ref: "thread 18c2" }] });
  assert.ok(!mem.error, mem.text);
  assert.equal((await ws()).items.find((i) => i.id === "sys-out")!.system!.memory![0].ref, "thread 18c2");
  assert.equal(looksPasted("On Mon, Dec 14, 2026 at 9:02 AM Dana wrote:\n> hi"), 'it has a quoted reply ("On … wrote:")');
  assert.equal(looksPasted("[9:02] Dana: hi\n[9:03] Sam: hey"), "it has timestamped chat lines");
  assert.equal(looksPasted("Dana wants Tuesday; she'll bring the ops lead."), undefined);
});

test("v10 goals: the math is checked out loud against general benchmarks, and a run headline says on track or at risk", async () => {
  const now = Date.parse("2026-12-19T00:00:00Z");
  const m = goalMath({ name: "Demos", metric: "meetings", target: 100, by: "2027-03-31", from: 4000 }, now);
  assert.match(m.line, /100 meetings from 4,000 sends needs about 2\.5% booked; typical is 1-3% of cold sends \(a general benchmark, not your data\)/);
  assert.equal(m.push, undefined);
  const hard = goalMath({ name: "Demos", metric: "meetings", target: 200, by: "2027-03-31", from: 4000 }, now);
  assert.match(hard.push!, /above the usual range\. At a typical 2% you'd need about 10,000 sends, or a target near 120/);
  assert.equal(goalMath({ name: "x", metric: "wins", target: 3, by: "2026-01-01" }, now).ok, false);
  await fresh();
  const g = await rpc("tools/call", { name: "save", arguments: { what: "goal", name: "Demos (fictional)", metric: "meetings", target: 100, by: "2027-06-30", from: 4000 } });
  const gid = (g.result.content[0].text as string).match(/Saved goal (g-\S+):/)![1];
  await sys("runnable", { ...SPEC, goal_id: gid, metric: "meetings" });
  // Backdate the goal so the elapsed time counts: no meetings yet means at risk.
  await inWorkspace(MAIN, async () => { const w = await loadWorkspace(); const { setConfig } = await import("../lib/repo"); await setConfig({ goals: w.config.goals!.map((x) => ({ ...x, start: "2026-10-01T00:00:00Z" })) }); });
  const { finish } = await runOnce({});
  assert.match(finish.text, /Week done · Demos \(fictional\) at risk/);
});

test("v10 units: schedules, numbers, conditions, card caps", () => {
  assert.deepEqual(parseSchedule("weekdays 9:30am"), { days: [1, 2, 3, 4, 5], hour: 9, minute: 30 });
  assert.deepEqual(parseSchedule("daily 14:00"), { days: [0, 1, 2, 3, 4, 5, 6], hour: 14, minute: 0 });
  assert.deepEqual(parseSchedule("Mon and Thu at noon"), { days: [1, 4], hour: 12, minute: 0 });
  assert.equal(parseSchedule("on_request"), "on_request");
  assert.equal(parseSchedule("sometimes"), undefined);
  assert.deepEqual(numbersIn("Keep it under 80 words").map((n) => [n.value, n.name]), [[80, "word"]]);
  assert.deepEqual(numbersIn("Pause a variant when bounce is over 2%").map((n) => [n.value, n.unit, n.name]), [[2, "%", "bounce"]]);
  assert.deepEqual(parseCondition("reply rate under 1.5%"), { metric: "reply rate", op: "<", value: 1.5 });
  const w = sampleWorkspace();
  const si = item({ id: "s", type: "built_system", title: "x", system: outreach() });
  const many = Array.from({ length: 7 }, (_, i) => ({ kind: "k", title: `Card ${"abcdefg"[i]}`, reversible: false }));
  const { cards, capped } = prepareCards(w, si, many, [], Date.now());
  assert.equal(cards.filter((c) => c.status === "open").length, 5);
  assert.equal(capped, 2);
});

test("v10 9. every onboarding question is asked where it says and read by a feature", async () => {
  const { readFileSync } = await import("node:fs");
  const { ONBOARDING_QUESTIONS } = await import("../lib/onboarding-questions");
  const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const unread: string[] = [];
  for (const q of ONBOARDING_QUESTIONS) {
    assert.ok(src(q.where).includes(q.ask), `"${q.ask}" isn't asked in ${q.where}`);
    for (const [f, pat] of q.readBy) if (!new RegExp(pat).test(src(f))) unread.push(`${q.id}: nothing in ${f} matches /${pat}/`);
  }
  assert.deepEqual(unread, [], "a question nothing reads: delete it");
  // Every question the setup prompt and the run interview ask is in the registry.
  const asked = [...src("lib/prompt-library.ts").matchAll(/"([A-Z][^"]{6,80}\?)"/g)].map((m) => m[1]).filter((q) => !/Run it on a schedule\?|Which wins\?|Looks right/.test(q));
  const known = ONBOARDING_QUESTIONS.map((q) => q.ask);
  const missing = asked.filter((q) => !known.some((k) => k.includes(q) || q.includes(k)) && !/[Ww]hy X for A|what went wrong/.test(q));
  assert.deepEqual(missing, [], "a question onboarding asks with no reader listed");
});
