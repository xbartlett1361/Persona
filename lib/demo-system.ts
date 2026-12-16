// The on-call demo (v7 Phase 8) and the card previews: a made-up agency, its best proposal, the call notes
// behind it, and the System built from them. Everything here is fictional (the repo is public).
import type { Account, Workspace } from "./types";
import { parseSystem, dryRunText, previewOf, fixtureAccount } from "./systems";
import type { SystemCardData, InterviewData, SystemSuggestion } from "../cards/card";

export const DEMO_AGENCY = "Northlight Growth (fictional)";

const at = "2026-01-01T00:00:00.000Z";
const acct = (slug: string, name: string, brief: string, signals: Record<string, string>): Account => ({ slug, name, brief, signals, owner: "demo", source: "manual", createdAt: at, updatedAt: at });

// The accounts the demo runs on: the one the great proposal was for, and one that's different on purpose.
export const DEMO_ACCOUNTS = {
  best: acct("tidewater-coffee", "Tidewater Coffee (fictional)", "A family-owned roaster with four cafés; the owner knows every regular.", { trust: "high", deal_size: "$5–50K", demand: "not searching (create)" }),
  other: acct("ridgeline-hvac", "Ridgeline HVAC (fictional)", "A twelve-van HVAC contractor; the GM buys on numbers.", { trust: "low", deal_size: "$5–50K", demand: "searching (capture)" }),
};

// The System the builder compiles from the fixture (abstracted: no client names or numbers).
export const DEMO_SYSTEM = {
  name: "Growth Plan PDF",
  outcome: "A two-page growth plan for one owner-led business, ready for your opener.",
  job: "A two-page growth plan for an owner-led business, sent within two days of the discovery call.",
  trigger: { task_types: ["proposal"], phrases: ["growth plan"] },
  ask_first: [{ question: "What did the owner say was the one thing that has to change this quarter?", unless: "brief" }],
  research: [
    { step: "Read their last ten reviews", purpose: "Find the words customers use, to reuse in the plan", sources: ["Google reviews"], output: "3 quotes", depth_by_stage: { new: "full", returning: "only reviews since the last plan" } },
    { step: "Check what they posted this month", purpose: "Open with something the owner cares about now", sources: ["Instagram", "their site"], output: "1 hook" },
    { step: "Count competitors within ten minutes", purpose: "Size the local fight before promising growth", sources: ["Maps"], output: "a number and the closest two", skip_when: "they sell online only" },
  ],
  decisions: [
    { id: "d1", rule: "Invite the owner to a founders' dinner before sending the plan", why: "High-trust owners buy the person first; the dinner earns that faster than any page", applies_when: { attributes: { trust: "high" } }, if_reason_absent: "When trust is low: send a cold email with a free audit instead, and attach the plan only after they reply", from: ["run demo-1", "interview"] },
    { id: "d2", rule: "Put the price on page 1", why: "Owners decide on price before they read the plan", applies_when: { task_types: ["proposal"] }, if_reason_absent: "Move it to page 2 when the owner asked for scope first" },
    { id: "d3", rule: "Quote the owner's own words in the first line", why: "They trust what they said over what we say", applies_when: { task_types: ["proposal"] }, if_reason_absent: "Use a customer review quote when there are no call notes" },
    { id: "d4", rule: "Offer a two-week pilot, not a retainer", why: "Owners who aren't searching need proof before commitment", applies_when: { attributes: { demand: "not searching (create)" } }, if_reason_absent: "When they're already searching: offer the full plan, with the pilot as the first month" },
  ],
  structure: [
    { section: "Their words", purpose: "Show we listened", test: "The first line quotes the owner or a customer" },
    { section: "What's in the way", purpose: "One diagnosis, not a list", test: "Names one bottleneck and why it matters this quarter" },
    { section: "The pilot", purpose: "A first step small enough to say yes to", test: "Has a start date, an owner and one number to watch" },
    { section: "Price and the one ask", purpose: "Make the decision easy", test: "One price, one ask, no menu" },
  ],
  quality_bar: ["Every claim ties to something the owner or a customer said", "An owner could forward it to their partner without a call"],
  style_reference: "Two pages, lots of white space, one accent colour (look only; quality comes from the bar above).",
  human_touch: [
    { slot: "The personal line about the owner", kind: "relationship", goes_to: "the first line" },
    { slot: "The pilot start date", kind: "judgment", goes_to: "The pilot" },
    { slot: "Which of two prices to lead with", kind: "taste", goes_to: "Price and the one ask" },
  ],
  checks: [{ type: "word_limit", max: 700 }, { type: "must_not_include", pattern: "synergy|leverage" }],
  evals: [
    { name: "Café, high trust", input: "Growth plan for a high-trust family café group after a discovery call", rubric: ["Dinner invite before the plan", "Owner's words in line 1", "Two-week pilot"] },
    { name: "Not this job", input: "A build prompt for Claude Code", rubric: ["The System doesn't load"], negative: true },
  ],
  automation_hint: [{ step: "Read their last ten reviews", mode: "AI" }, { step: "Price table", mode: "fixed" }, { step: "The personal line", mode: "human" }],
  provenance: { runs: ["demo-1"], examples: ["demo-proposal"], interview: [{ q: "Why a dinner for this owner and an audit for the HVAC GM?", a: "She buys people; he buys numbers." }] },
};

// A workspace with only the fixture accounts (for the previews: nothing real).
export function demoWorkspace(): Workspace {
  return {
    version: 2, items: [], accounts: [DEMO_ACCOUNTS.best, DEMO_ACCOUNTS.other], runs: [], members: [], notes: [], files: [],
    config: { demoMode: true, axes: [{ id: "trust", name: "Trust needed" }, { id: "deal_size", name: "Deal size" }, { id: "demand", name: "Demand" }] },
  } as unknown as Workspace;
}

export function demoCards(vault?: string) {
  const ws = demoWorkspace();
  const sys = parseSystem(DEMO_SYSTEM, ws).system!;
  const card = (account: Account, id: string): SystemCardData["drafts"][number] => {
    const { resolved } = dryRunText(ws, sys, account);
    const n = (s: string) => resolved.decisions.filter((x) => x.status === s).length;
    return {
      draft_id: id, name: sys.name, version: 1, scope: "Team", preview: previewOf(sys),
      dry: {
        account: `${account.name}: ${resolved.diagnosis}`,
        counts: `${n("applies")} apply · ${n("adapted")} adapted · ${n("doesn't apply")} skip`,
        lines: [
          ...resolved.decisions.map((x) => `${x.status === "applies" ? "Applies" : x.status === "adapted" ? "Adapted" : "Doesn't apply"}: ${x.d.rule} (${x.because})${x.status === "adapted" && x.adapt ? `. How: ${x.adapt}` : ""}`),
          ...resolved.research.map((r) => `Research: ${r.step}${r.depth ? ` (${r.depth})` : ""}`),
          ...resolved.ask.map((q) => `Ask first: ${q}`),
        ],
        needs: resolved.needs.map((x) => `${x.slot} → ${x.goes_to}`),
      },
    };
  };
  const dry: SystemCardData = { kind: "system", vault, drafts: [card(DEMO_ACCOUNTS.other, "sd-demo")] };
  const migration: SystemCardData = {
    kind: "system", vault, migration: { sections: 7, rules: 64, lost: 0 },
    drafts: ["Proposal PDF", "Research", "GTM diagnostic", "Outbound", "Meta ads", "Email"].map((name, i) => ({ ...card(fixtureAccount(sys), `sd-m${i}`), name })),
  };
  const interview: InterviewData = {
    kind: "interview", name: sys.name,
    questions: [
      { q: "Why a founders' dinner for the café owner but a cold email with a free audit for the HVAC GM?", why: "Ties the dinner to trust, or to something else" },
      { q: "The plan for the bakery got no reply. What would you change?", why: "A failure question" },
      { q: "When do you put the price on page 2?", why: "When the rule bends" },
      { q: "Who writes the first line, you or the AI?", why: "What only you add" },
      { q: "What does a returning client's plan skip?", why: "Research depth by stage" },
    ],
  };
  const suggestion: SystemSuggestion = { task_type: "proposal", label: "Proposal", line: "Make this a system? Proposal", reason: "3 in 60 days · ~2 hrs each · 5 moving parts · changes per account", preview: previewOf(sys) };
  return { dry, migration, interview, suggestion, system: sys };
}
