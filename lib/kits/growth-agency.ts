// Starter kit: Growth agency / GTM consultant. Accounts are called "Client".
// Generic defaults. Everything here is editable, and the user's own material
// (learned from their work) replaces it section by section.
import type { Kit } from "./types";
import { UNIVERSAL_AXES } from "./universal";

const kit: Kit = {
  id: "growth-agency",
  name: "Growth agency / GTM consultant",
  description: "For agencies and consultants who diagnose a company's growth problem, then pitch plans, outbound and ads.",
  label: "Client",
  axes: UNIVERSAL_AXES,
  active: ["demand", "trust"],
  groups: [
    { label: "high-trust buyers", when: { trust: "high-stakes" } },
    { label: "not searching", when: { demand: "not searching" } },
    { label: "already searching", when: { demand: "searching" } },
  ],
  plays: [
    { group: "high-trust buyers", formula: "email", angle: "borrowed-trust intro", reason: "High-stakes buyers don't act on a stranger's claim, so the first touch borrows trust from a peer, partner or referral." },
    { group: "not searching", formula: "proposal", angle: "work done up front", reason: "Nobody is looking for a fix, so proof has to be created per account: run the product on their data and lead with the result." },
    { group: "already searching", formula: "proposal", angle: "fastest credible start", reason: "They're already comparing options, so win on speed and proof: a dated start and one result from a similar account." },
  ],
  detect: /\b(proposals?|sows?|statements? of work|pitch(es| decks?)?|growth plans?|audits?)\b/i,
  items: [
    {
      type: "profile_section", title: "hard rules", always: true, area: "hard_rules", body: "",
      rules: [
        { text: "Diagnose before you write: state the account's diagnosis (its signals and group) in one line, then draft.", reason: "The diagnosis picks the play; skipping it gives a generic draft." },
        { text: "Reuse reasoning, never sentences. Past work for other clients is a pattern to learn from, not text to copy.", reason: "A client's work stays theirs." },
        { text: "Facts are locked. Never invent a claim, number or result. Write [ADD: …] for anything missing and [CHECK: …] for anything that conflicts.", reason: "One invented fact costs the deal." },
        { text: "Never name one client in another client's work.", reason: "Confidentiality." },
        { text: "Mark the lines only a person can write as [[YOU: what goes here]].", reason: "Those lines are where taste shows." },
      ],
    },
    {
      type: "profile_section", title: "voice rules", always: true, area: "voice", body: "",
      rules: [
        { text: "Write like a sharp operator talking to a founder: plain verbs, first person, concrete numbers.", reason: "Founders skim; specifics earn the next line.", bends: "Formal documents for legal or procurement." },
        { text: "Own one opinion plainly, and say honestly how sure you are.", reason: "A clear call is more useful than hedging." },
        { text: "A human, slightly imperfect sentence beats a polished one that reads as AI.", reason: "Polish reads as a template.", bends: "Contracts and specs, where precision wins." },
        { text: "Avoid stock openers and closers, reader-steering phrases (\"here's the thing\") and rhythm-only lists of three.", reason: "They signal a template.", bends: "When the client's own brand voice uses them." },
      ],
    },
    {
      type: "profile_section", title: "design", always: true, area: "design", body: "",
      rules: [
        { text: "Documents pass the 10-second test: every page has a big plain header, a one-line subtitle and a highlighted takeaway box.", reason: "Buyers skim before they read.", bends: "Appendices and contracts." },
        { text: "Visuals (cards, columns, mockups) instead of paragraphs. Show the finished copy or ad itself rather than describing it.", reason: "Showing beats describing." },
        { text: "One accent color per client.", reason: "It feels made for them." },
        { text: "Variables are color-coded: what an agent fills, the client's data, and the lines a person writes.", reason: "Reviewers see at a glance what still needs a person." },
      ],
    },
    {
      type: "system", title: "gtm diagnostic", tasks: ["proposal", "ad_plan", "research", "one_pager", "deck", "call_script"],
      body: [
        "Run before choosing any channel:",
        "1. Is it a growth problem at all? If retention never flattens, it's a product problem.",
        "2. Write the business in one line on the workspace axes: who pays, deal size, demand (searching or not), shows in 3 seconds, trust needed, time to value.",
        "3. Find the one binding bottleneck (demand, conversion, activation, retention, pricing, sales motion, capacity).",
        "4. Find who has pull and why now: the narrowest segment where not buying would be strange.",
        "5. Let each trait pick the channel: deal size caps acquisition cost; demand decides capture vs create; visual products suit short video, high-trust products need borrowed trust (referrals, partners), clustered buyers suit events and outbound.",
        "6. Say why the obvious alternatives don't fit.",
      ].join("\n"),
    },
    {
      type: "system", title: "outbound system", tasks: ["cold_email", "call_script", "proposal"],
      body: [
        "1. Offer beats copy: spend the effort on who, why now and what you hand them.",
        "2. Work backwards from 3 real accounts; if you can't find 3 where the play clearly fits, drop it.",
        "3. Each play gives value up front (data about them, work done on their behalf, a useful intro) before any ask.",
        "4. Personalization is researched facts with a source and date, not flattery.",
        "5. Smallest possible ask. Every follow-up adds one new thing.",
        "6. Test the offer first, then segment, then hook. Set the kill rule before sending.",
      ].join("\n"),
    },
    {
      type: "system", title: "meta ads system", tasks: ["ad_plan", "proposal"],
      body: [
        "1. Do the math first: max acquisition cost = deal value × payback share; check the budget buys enough conversions per week for the platform to learn.",
        "2. The ad is the targeting: describe the buyer's situation so precisely they recognise themselves; keep targeting broad.",
        "3. Variety beats repetition: ads must differ in situation, angle or format.",
        "4. Use buyer words from calls, reviews and replies.",
        "5. Fit test: too few reachable accounts or no proof assets means ads aren't the first channel yet. Say so.",
      ].join("\n"),
    },
    {
      type: "skill", title: "proposal", tasks: ["proposal", "one_pager", "deck"],
      body: [
        "1. Open with what the client said, quoted, then what you changed because of it.",
        "2. Diagnosis page: the business in one line, the binding constraint, where pull is.",
        "3. One page per play: why this trait picks it, three ways to run it, the finished message.",
        "4. Timeline with dated commitments, how it's judged, the kill rule.",
        "5. Asks page: the biggest open question, numbered approvals.",
        "Scope to what they asked for; extras go in a separate note. Include one piece of real work on their data.",
      ].join("\n"),
    },
    {
      type: "skill", title: "research", tasks: ["research", "proposal", "cold_email", "call_script"],
      body: "Depth matches the stage: one specific, current, public fact (with a number and a date) for a cold email; a dossier on the people, product, gaps and deal math before a call; a crawl of the site, competitors, their product used on real data and named target accounts before a proposal. Every fact has a source and a date; mark anything over 12 months old as stale; never guess.",
    },
    {
      type: "skill", title: "email", tasks: ["email", "cold_email"],
      body: "One ask per email, near the end, matched to the stage (cold: a 15–20 minute call). Lead with one specific fact about them and the problem it implies. Prose, not bullets. Targets, not caps: cold ~120 words, follow-up ~60 words that adds one new thing. Plain, specific subject lines in sentence case.",
    },
  ],
  example: {
    title: "Sample: outbound plan for a B2B workflow tool (fictional)",
    tasks: ["proposal"],
    signals: { who_pays: "SMB", deal_size: "$5–50K", demand: "not searching", shows_3s: "invisible", trust: "considered", time_to_value: "days" },
    group: "not searching",
    body: "(Fictional sample. Client content is never shown to other accounts; only the pattern notes travel.)",
    patternNotes:
      "Structure: diagnosis page first (business in one line → binding constraint = demand creation), then two plays, then a dated 14-day sprint and numbered approvals. Angle: because the product is invisible and buyers aren't searching, the lead play ran the product on each prospect's own data and sent the result as the first touch; ads were ruled out on reach and proof. Human slots: the personal opening line and the founder's own story.",
    why: "Invisible product + no active demand means proof has to be created per account; doing the work up front earned replies that a generic pitch wouldn't.",
  },
};

export default kit;
