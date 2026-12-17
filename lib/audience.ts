// Who a run is for (audience) and where it sits in a conversation (stage), so rules and System
// decisions load only where they apply. A gym-owner rule once fired on a cold email to agency founders,
// and a follow-up rule on a first email.
//
// audience: free text ("agency founders"). The AI passes it, or Persona reads it from the task text.
// stage: for outreach (cold emails and emails) only: first_touch, follow_up or reply. Passed, or read
// from the task; a cold email with no follow-up or reply words is a first touch.
import { contentWords, stem } from "./brain";

export const STAGES = ["first_touch", "follow_up", "reply"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = { first_touch: "a first touch", follow_up: "a follow-up", reply: "a reply" };
export const OUTREACH = new Set(["cold_email", "email"]);

const FOLLOW = /\b(follow[- ]?ups?|following up|(second|third|fourth|2nd|3rd|4th|next) (touch|email|message|nudge)|bump(ing)?|nudge|touch [2-9]|re-?engag(e|ing)|circl(e|ing) back|no reply yet|didn'?t (reply|respond|answer)|hasn'?t (replied|responded))\b/i;
const REPLY = /\b(repl(y|ies|ying)|respond(ing)? to|answer(ing)? (their|his|her|a|the)|wrote back|got back to (me|us)|their (message|email|dm|question)|inbound|dm(s|ed)?|direct messages?|who (wrote|emailed|messaged|reached out))\b/i;
const FIRST = /\b(first[- ]touch|first (email|message|outreach)|cold (e-?mails?|outreach|messages?|intro)|intro(duction)? (email|note)|reach(ing)? out to|outbound|prospect(ing)?)\b/i;

// The stage a text names. explicitOnly: only when it says so (used for a rule's own examples).
export function inferStage(text: string, taskTypes: string[], explicitOnly = false): Stage | undefined {
  if (!explicitOnly && !taskTypes.some((t) => OUTREACH.has(t))) return undefined;
  if (FOLLOW.test(text)) return "follow_up";
  if (REPLY.test(text)) return "reply";
  if (FIRST.test(text)) return "first_touch";
  if (explicitOnly) return undefined;
  return taskTypes[0] === "cold_email" ? "first_touch" : undefined;
}

// Words that name people by role, so "to agency founders" is an audience and "to page 2" isn't.
const ROLE = "founders?|co-?founders?|owners?|ceos?|cmos?|ctos?|cfos?|coos?|vps?|heads? of [a-z-]+|directors?|managers?|marketers?|leaders?|buyers?|teams?|agencies|agency owners?|clinics?|gyms?|studios?|startups?|restaurants?|dentists?|doctors?|lawyers?|recruiters?|operators?|partners?|investors?|engineers?|developers?|designers?|consultants?|coaches|creators?|sellers?|reps?|sdrs?|aes?|executives?|execs?|principals?|teachers?|schools?|nonprofits?|brands?|retailers?|landlords?|realtors?|agents?";
const AUDIENCE = new RegExp(`\\b(?:to|for|targeting|aimed at|at)\\s+(?:the\\s+|our\\s+|my\\s+)?((?:[a-z][a-z'&-]*\\s+){0,3}?(?:${ROLE}))\\b`, "i");

// "Write a cold email to agency founders inviting them…" -> "agency founders". Numbers and stray tokens are dropped.
// A capitalised word inside the match is a name ("for Juniper Clinic"), not an audience: that's the account.
export function inferAudience(text: string): string | undefined {
  const m = text.match(AUDIENCE)?.[1];
  if (!m || /(^|\s)[A-Z][a-z]/.test(m)) return undefined;
  const words = m.split(/\s+/).filter((w) => /^[a-z][a-z&-]*$/i.test(w) && !/^(a|an|the|our|my|their|some|all|every|each)$/i.test(w));
  return words.length ? words.join(" ").toLowerCase() : undefined;
}

// Content words, minus generic people words ("owners", "people", "clients"): "gym owners" -> [gym].
const PEOPLE = new Set(["owner", "people", "person", "team", "client", "customer", "buyer", "prospect", "lead", "user", "folk", "contact", "company", "business", "who", "ask", "asking", "advice"].map(stem));
export const audienceWords = (a: string) => contentWords(a).map(stem).filter((w) => !PEOPLE.has(w) && w.length > 2);

// Does a run's audience match the audience a rule is for? unknown when the run has none.
export function audienceFit(want: string, have: string | undefined): "yes" | "no" | "unknown" {
  if (!have?.trim()) return "unknown";
  const w = audienceWords(want), h = new Set(audienceWords(have));
  if (!w.length) return "yes";
  return w.some((x) => h.has(x)) ? "yes" : "no";
}

// "applies only if the audience is gym owners" -> "Is this for gym owners?"; "… if this is a follow-up" -> "Is this a follow-up?"
export function ifScope(why: string): string {
  const aud = why.match(/audience is (.+)$/)?.[1];
  if (aud) return `Is this for ${aud}?`;
  const st = why.match(/if this is (.+)$/)?.[1];
  if (st) return `Is this ${st}?`;
  return `Does this apply here (${why})?`;
}
