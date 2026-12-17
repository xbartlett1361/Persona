// Task types and the keyword rules that recognise them.
// Every skill/system is tagged with the task types it serves; get_context picks
// items by classifying the task text (or using the task_type the AI passes).
// To teach Persona a new kind of task, add a line here.

export const TASK_TYPES: Record<string, { label: string; keywords: RegExp }> = {
  // Work that isn't for a client. A build prompt or code is what's being made, even when it talks about emails.
  build_prompt: { label: "Build prompt", keywords: /\b(build prompts?|(write|draft) (a |the |me a )?prompt|prompt for (claude|claude code|cursor|codex|chatgpt|an? (ai|agent|llm|coding agent))|claude code|cursor|codex|system prompt|agent prompt|implementation prompt|spec for (claude|cursor|codex|an? (ai|agent)))\b/ },
  code: { label: "Code", keywords: /\b(code|coding|debug|refactor|bug ?fix|typescript|javascript|python|sql query|regex|unit tests?|pull request|stack trace|api endpoint)\b/ },
  proposal: { label: "Proposal / plan", keywords: /\b(proposals?|growth plan|outbound plan|plan pdf|statement of work|sow|scope of work|pitch doc|strategy doc)\b/ },
  cold_email: { label: "Cold email / outbound", keywords: /\b(cold (e-?mails?|outreach|messages?)|outbound|outreach|prospecting|sequence|first touch)\b/ },
  email: { label: "Email / reply", keywords: /\b(e-?mails?|reply|follow[- ]?up|intro note|thank[- ]you note|nudge)\b/ },
  call_script: { label: "Call script / call prep", keywords: /\b(call scripts?|cold call|discovery call|call prep|talk track|objections?)\b/ },
  research: { label: "Research", keywords: /\b(research|look up|dossier|competitors?|analy[sz]e|teardown|find out)\b/ },
  ad_plan: { label: "Ad plan", keywords: /\b(ads?|meta|facebook|instagram ads|paid social|ad plan|creatives?|campaign)\b/ },
  one_pager: { label: "One-pager", keywords: /\b(one[- ]?pager|leave[- ]?behind|onepager|case study)\b/ },
  deck: { label: "Deck / slides", keywords: /\b(deck|slides?|presentation)\b/ },
  battlecard: { label: "Battlecard", keywords: /\b(battle ?cards?|competitive (card|comparison|positioning)|competitor comparison)\b/ },
  exec_briefing: { label: "Exec briefing", keywords: /\b(exec(utive)? (briefing|brief|summary)|briefing|board (memo|update))\b/ },
  launch_plan: { label: "Launch plan", keywords: /\b(launch plan|launch|go[- ]to[- ]market plan|gtm plan|release plan)\b/ },
  post: { label: "Social post", keywords: /\b(linkedin post|post|tweet|thread|caption|content calendar)\b/ },
  internal_doc: { label: "Internal doc", keywords: /\b(internal (docs?|notes?|memo|update|wiki|faq)|meeting notes|team update|standup|retro|sop|runbook|notes for (the |my )?team)\b/ },
  school: { label: "School work", keywords: /\b(essays?|homework|assignment|problem set|pset|lecture|exam|midterm|syllabus|professor|thesis|term paper|reading response|for (my|a) class)\b/ },
  personal: { label: "Personal", keywords: /\b(personal|my (mom|dad|mother|father|family|girlfriend|boyfriend|partner|wife|husband|friend|landlord)|birthday|wedding|vacation|journal|workout|diet|grocery|apartment)\b/ },
  other: { label: "Other", keywords: /(?!)/ }, // never detected; the AI passes it
};

// Not client work: client rules (emails, proposals, ads...) never load for these unless a rule names them.
export const NON_CLIENT = new Set(["build_prompt", "code", "internal_doc", "school", "personal", "other"]);
// What's being made, whatever it talks about: "a build prompt for the email feature" is a build prompt.
const DOMINANT = new Set(["build_prompt", "code"]);
const COURSE = /\b[A-Z]{2,5}[\s-]?\d{3}[A-Z]?\b/; // HIS 319
export const shortLabel = (t: string) => (TASK_TYPES[t]?.label ?? t).split(" / ")[0].toLowerCase();

// Which task types a piece of text asks for. Order matters only for the "main" type.
export function classifyTask(text: string): string[] {
  const t = text.toLowerCase();
  // "cold email" also matches plain "email": both are kept (cold first, by list order).
  // The main type is the one the text names first ("Write my essay on why proposals fail" is school work, not a
  // proposal; "a cold email … inviting them to a call" is a cold email, not call prep). Ties keep list order.
  const at = (k: string, v: { keywords: RegExp }) => Math.min(...[t.search(v.keywords), k === "school" ? text.search(COURSE) : -1].filter((i) => i >= 0), Infinity);
  const hits = Object.entries(TASK_TYPES).map(([k, v], n) => ({ k, i: at(k, v), n })).filter((x) => x.i < Infinity).sort((a, b) => a.i - b.i || a.n - b.n).map((x) => x.k);
  const lead = hits.filter((k) => DOMINANT.has(k));
  if (lead.length) return lead;
  let out = hits;
  // A cold email is a first touch, not a reply: "email" (replies, follow-ups to a thread) stays out.
  if (out.includes("cold_email")) out = out.filter((k) => k !== "email");
  // A cold email that invites them to a call isn't call prep.
  if (out[0] === "cold_email") out = out.filter((k) => k !== "call_script");
  // Research is a step when something else is being made ("research each agency, then draft cold emails").
  if (out.some((k) => k !== "research")) out = out.filter((k) => k !== "research");
  return out;
}

// Should this item load for these task types? Always-items and untagged items: yes.
// No task type recognised: only what has no task-type limit; get_context then asks for the type.
export function routeItem(item: { always?: boolean; tasks?: string[]; title?: string; type?: string }, taskTypes: string[]): { ok: boolean; why: string } {
  if (item.always) return { ok: true, why: "always included (voice, design or hard rules)" };
  // An untagged skill or system named for a job ("Call prep") serves that job, not every task.
  const tasks = item.tasks?.length ? item.tasks : (item.type === "skill" || item.type === "system") && item.title ? classifyTask(item.title) : [];
  if (!tasks.length) return { ok: true, why: "not tagged to a task type, so always included" };
  if (!taskTypes.length) return { ok: false, why: "" };
  const hit = tasks.find((t) => taskTypes.includes(t));
  return hit ? { ok: true, why: `serves ${TASK_TYPES[hit]?.label.toLowerCase() ?? hit} tasks` } : { ok: false, why: "" };
}

// Sections that are always included, whatever the task: voice, design, hard rules.
export const ALWAYS_SECTION = /\b(voice|tone|design|format|brand|style guide|hard rules?|about)\b/;
export const SYSTEM_SECTION = /\b(system|map|diagnostic|framework|playbook|method)\b/;

// Known section names from the original data, with the tasks they serve.
// Anything not listed is tagged from its name with classifyTask; if nothing
// matches it's included always (safer than silently dropping it).
const KNOWN: Record<string, { type: "skill" | "system" | "profile_section"; tasks?: string[]; always?: boolean }> = {
  voice: { type: "profile_section", always: true },
  "pdf design": { type: "profile_section", always: true },
  "pdf format": { type: "profile_section", always: true },
  design: { type: "profile_section", always: true },
  email: { type: "skill", tasks: ["email", "cold_email"] },
  proposal: { type: "skill", tasks: ["proposal", "one_pager", "deck"] },
  research: { type: "skill", tasks: ["research", "proposal", "cold_email", "call_script"] },
  outbound: { type: "skill", tasks: ["cold_email", "call_script"] },
  "gtm diagnostic": { type: "system", tasks: ["proposal", "ad_plan", "research", "one_pager", "deck", "call_script"] },
  "diagnostic map": { type: "system", tasks: ["proposal", "ad_plan", "research", "one_pager", "deck", "call_script"] },
  "outbound system": { type: "system", tasks: ["cold_email", "call_script", "proposal"] },
  "meta ads system": { type: "system", tasks: ["ad_plan", "proposal"] },
};

export function classifySection(name: string): { type: "skill" | "system" | "profile_section"; tasks?: string[]; always?: boolean } {
  const n = name.toLowerCase().trim();
  if (KNOWN[n]) return KNOWN[n];
  if (ALWAYS_SECTION.test(n)) return { type: "profile_section", always: true };
  const tasks = classifyTask(n);
  const type = SYSTEM_SECTION.test(n) ? "system" : "skill";
  return tasks.length ? { type, tasks } : { type, always: true };
}
