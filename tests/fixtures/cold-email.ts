// The cold email misfire, rebuilt with fictional names. A team has three Systems (Cold email,
// Call prep, Reply email), a gym-owner decision inside Cold email (under 80 words, no calendar
// line), a plan-PDF decision, a follow-up rule, and a rule for replying to founders who DM.
// Then someone asks for a first-touch cold email to agency founders, with their calendar link.
import { parseSystem } from "../../lib/systems";
import type { Item, SystemSpec, Workspace } from "../../lib/types";
import { realWs, item, account, spec } from "../helpers";

const later = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();
const base = "2026-03-01T00:00:00.000Z";

export const TASK = "Write a first-touch cold email to agency founders inviting them to a 15-minute discovery call, with my calendar link";

// 150 words, a calendar link, no "What I need from you" in the email itself.
export const DRAFT = [
  "Hi Priya,",
  "",
  "I run outbound for small agencies, and I noticed Tidewater Studio just opened a second office in Lisbon, which usually means the founders are still the ones closing every deal.",
  "",
  "Most agency founders we talk to spend their mornings on proposals and their evenings on follow-ups, and the pipeline stalls the week a big client needs them. We fix that by writing and sending the first touch for them, in their voice, so the founder only steps in once someone replies and wants to talk.",
  "",
  "Two agencies your size started with us this spring. Both now book four to six intro calls a week without the founder writing a single cold email, and both kept their own tone.",
  "",
  "If it's useful, grab 15 minutes on my calendar here: cal.com/alex-rivera/intro. I'll bring a teardown of your current outbound.",
  "",
  "Best,",
  "Alex",
].join("\n");

function sys(input: Record<string, unknown>, ws: Workspace): SystemSpec {
  const r = parseSystem(input, ws);
  if (!r.system) throw new Error(`fixture System invalid: ${r.errors.join("; ")}`);
  return r.system;
}
const evals = [{ name: "Case", input: "A typical one", rubric: ["Follows the structure"] }, { name: "Not this job", input: "A build prompt for Claude Code", rubric: ["Doesn't load"], negative: true }];
const common = { quality_bar: ["Every line is specific to them"], evals, human_touch: [{ slot: "The first line about them", kind: "taste", goes_to: "the opening" }] };

export const GYM = "For gym owners: keep it under 80 words and leave out the calendar line";
export const PDF = "Make plan PDFs scannable like the outbound plan";
export const LEAD = "Lead with something true about them, not about us";
export const FOLLOW = "Every cold follow-up adds one new thing";
export const DM = "Answer founders who DM asking for advice in under 60 words";

export function coldEmailWs(): Workspace {
  const ws = realWs();
  ws.accounts = [account("northwind", "Northwind", "A fictional design agency.")];
  const cold = sys({
    name: "Cold email", job: "A first-touch cold email to one person at one company.",
    trigger: { task_types: ["cold_email"], phrases: ["cold email"] },
    research: [{ step: "Find one recent fact about the company", purpose: "The first line proves it isn't a blast" }],
    decisions: [
      { rule: LEAD, why: "People reply to emails about themselves", applies_when: { task_types: ["cold_email"] }, if_reason_absent: "Use the strongest pain you can name" },
      { rule: GYM, why: "Gym owners read on their phone between classes and distrust booking links", applies_when: { task_types: ["cold_email"], audience: "gym owners" }, if_reason_absent: "For other audiences, length and links follow the team default",
        checks: [{ type: "word_limit", max: 80 }, { type: "must_not_include", pattern: "calendar|cal.com" }] },
      { rule: PDF, why: "Owners skim plans on their phone", applies_when: { task_types: ["proposal"] }, if_reason_absent: "Keep the plan's own format" },
    ],
    structure: [{ section: "Opener", purpose: "The fact about them", test: "Only this company would recognise it" }, { section: "Ask", purpose: "One small ask", test: "One question" }],
    ...common,
  }, ws);
  const call = sys({
    name: "Call prep", job: "A one-page brief before a discovery call.",
    trigger: { task_types: ["call_script"], phrases: ["call prep"] },
    research: [{ step: "Read their last three posts", purpose: "Know what they care about" }],
    decisions: [{ rule: "Open the call with their trigger event", why: "It shows homework", applies_when: { task_types: ["call_script"] }, if_reason_absent: "Open with their stated goal" }],
    structure: [{ section: "Agenda", purpose: "Three questions", test: "Each question is open" }],
    ...common,
  }, ws);
  const reply = sys({
    name: "Reply email", job: "A reply to someone who wrote first.",
    trigger: { task_types: ["email"], phrases: ["reply"] },
    research: [{ step: "Reread their message", purpose: "Answer what they asked" }],
    decisions: [{ rule: "Answer their question in the first line", why: "They asked something", applies_when: { task_types: ["email"] }, if_reason_absent: "Thank them, then answer" }],
    structure: [{ section: "Answer", purpose: "The answer", test: "First line answers it" }],
    ...common,
  }, ws);
  const built = (id: string, s: SystemSpec, days: number): Item => item({ id, type: "built_system", title: s.name, system: s, tasks: s.trigger.task_types, createdAt: later(base, days), updatedAt: later(base, days) });
  ws.items = [
    item({ id: "voice", type: "profile_section", title: "voice", body: "Short, warm, specific.", always: true }),
    built("sys-cold", cold, 1),
    // Call prep and Reply email were edited more recently than Cold email.
    built("sys-call", call, 5),
    built("sys-reply", reply, 6),
    item({ id: "l-follow", type: "lesson", title: FOLLOW, spec: { ...specFor(["cold_email"], "a first cold email; a thank-you note"), checks: [{ type: "judgment", test: "Does this follow-up add one new thing the earlier emails didn't?" }, { type: "must_not_include", pattern: "just following up|circling back" }] } }),
    item({ id: "l-dm", type: "lesson", title: DM, spec: { ...specFor(["email"], "a cold email to someone who never wrote; a proposal"), applies_when: { task_types: ["email"], audience: "founders who DM asking for advice" }, checks: [{ type: "word_limit", max: 60 }] } }),
  ];
  ws.runs = [];
  return ws;
}

function specFor(types: string[], not: string) {
  const s = spec(types);
  return { ...s, applies_when: { task_types: types }, never_applies_to: ["build_prompt", "code"], strength: "default" as const, examples: { fires_on: s.examples.fires_on, does_not_fire_on: not } };
}
