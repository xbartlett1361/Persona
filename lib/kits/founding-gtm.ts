// Starter kit: Founding GTM team (in-house GTM at seed to Series A AI startups).
// Accounts are called "Account". Generic defaults: everything is editable, and the
// team's own material (learned from their work) replaces it section by section.
import type { Kit } from "./types";
import { UNIVERSAL_AXES } from "./universal";

const kit: Kit = {
  id: "founding-gtm",
  name: "Founding GTM team",
  description: "For in-house GTM at seed to Series A AI startups: outbound, battlecards, exec briefings, launches and first calls.",
  label: "Account",
  // Three active axes form the groups; the universal six are stored as facts on every account.
  axes: [
    { id: "industry", name: "Industry", hint: "e.g. fintech / healthcare / logistics / dev tools" },
    { id: "buying_committee", name: "Buying committee size", hint: "1-2 / 3-5 / 6+" },
    { id: "incumbent", name: "Incumbent tool", hint: "none / spreadsheets / another vendor (name it in the brief)" },
    ...UNIVERSAL_AXES,
  ],
  active: ["industry", "buying_committee", "incumbent"],
  groups: [
    { label: "big buying committees", when: { buying_committee: "6+" } },
    { label: "replacing a vendor", when: { incumbent: "another vendor" } },
    { label: "no tool yet", when: { incumbent: "none" } },
  ],
  plays: [
    { group: "big buying committees", formula: "exec briefing", angle: "one page the champion forwards", reason: "With six or more people deciding, the champion needs something short to forward to the person who signs." },
    { group: "replacing a vendor", formula: "battlecard", angle: "switching cost first", reason: "They already pay for something, so the real objection is the risk of moving: lead with how the switch works, from public facts only." },
    { group: "no tool yet", formula: "outbound sequence", angle: "show the job done", reason: "There's nothing to displace, so the first touch shows their manual workflow already done for them." },
  ],
  detect: /\b(sequences?|cadences?|battle ?cards?|exec(utive)? briefings?|launch plans?|call prep|first[- ]call prep|discovery prep)\b/i,
  items: [
    {
      type: "profile_section", title: "hard rules", always: true, area: "hard_rules", body: "",
      rules: [
        { text: "Never invent customer logos or results. Use only customers and numbers the team has confirmed can be shared; otherwise write [ADD: proof].", reason: "One made-up logo ends the deal and the trust." },
        { text: "Keep competitive claims to public facts, each with its source and date (their site, docs, pricing page, changelog, public reviews).", reason: "Unsourced claims about a competitor get forwarded to them." },
        { text: "Mark the lines only a person can write as [[YOU: what goes here]].", reason: "A founder's own words close early deals." },
      ],
    },
    {
      type: "profile_section", title: "voice rules", always: true, area: "voice", body: "",
      rules: [
        { text: "Write like a founder talking to a peer: short sentences, plain verbs, first person.", reason: "Early buyers buy the team as much as the product.", bends: "Security reviews and procurement documents." },
        { text: "Lead with their situation, not our features.", reason: "Buyers act on their own problem, not on our roadmap." },
        { text: "Say what the product doesn't do yet when it matters to them.", reason: "Honesty about gaps is what makes the rest believable.", bends: "Public launch copy." },
      ],
    },
    {
      type: "skill", title: "outbound sequence", tasks: ["cold_email"], body: "",
      formula: {
        deliverable: "Outbound sequence",
        inputs: ["the account brief and its signals", "one trigger with a source and date (hiring, a launch, funding, a public post)", "the pain the trigger implies"],
        steps: ["Pick the one trigger that makes now the right time", "Write touch 1 around it, ending with the smallest ask", "Make every follow-up add one new thing", "Set the stop rule before sending"],
        sections: ["Touch 1: trigger, the problem it implies, one ask", "Touch 2: public proof or a useful fact", "Touch 3: something useful for free (a teardown, a benchmark)", "Touch 4: a short close-the-loop"],
        length: "4 touches over about 12 days; touch 1 under 90 words",
        varies: "Big buying committees get a forwardable one-pager by touch 2; accounts replacing a vendor get switching cost in touch 1.",
      },
    },
    {
      type: "skill", title: "battlecard", tasks: ["battlecard"], body: "",
      formula: {
        deliverable: "Battlecard",
        inputs: ["the competitor's public site, docs, pricing page and changelog", "public reviews", "our own product facts"],
        steps: ["Collect public facts with sources and dates", "Find where we win and where we lose, honestly", "Turn their pitch into questions that expose the gap", "Write one answer per objection"],
        sections: ["Their pitch in one line", "When we win", "When we lose", "Questions to ask", "Objections and answers", "Sources"],
        length: "One page",
        varies: "Accounts on spreadsheets get the cost of the manual work; accounts replacing a vendor get switching steps and timeline.",
      },
    },
    {
      type: "skill", title: "exec briefing", tasks: ["exec_briefing"], body: "",
      formula: {
        deliverable: "Exec briefing",
        inputs: ["the account brief", "call notes", "who is on the buying committee and what each cares about"],
        steps: ["State their situation in one line", "Put a cost on doing nothing, from their own numbers", "Show what changes and how risk is handled", "End with one decision to make"],
        sections: ["The situation", "What it costs now", "What changes", "Risks and how they're handled", "The decision we're asking for"],
        length: "One page",
        varies: "The more people on the committee, the more space for risk and who owns what.",
      },
    },
    {
      type: "skill", title: "launch plan", tasks: ["launch_plan"], body: "",
      formula: {
        deliverable: "Launch plan",
        inputs: ["the launch date", "who it's for", "the assets that exist", "channels and owners"],
        steps: ["Set one goal and the number that judges it", "Pick the audience that should care first", "Write the message in their words", "Assign each channel an owner and a date", "Set the rule for what happens after"],
        sections: ["Goal and metric", "Audience", "Message", "Channels and owners", "Timeline", "After launch"],
        length: "1-2 pages",
        varies: "Launches to existing accounts lead with what changes for them; launches to new markets lead with the problem.",
      },
    },
    {
      type: "skill", title: "first-call prep", tasks: ["call_script"], body: "",
      formula: {
        deliverable: "First-call prep",
        inputs: ["the account brief and its signals", "who is on the call and their roles", "anything they've said or posted publicly"],
        steps: ["Work out why they took the call", "List what we know, each with a source", "Pick three questions that find the buying process", "Prepare for the likely objections", "Decide the next step to ask for"],
        sections: ["Why they took the call", "What we know", "Three questions", "Likely objections", "The next step to ask for"],
        length: "Half a page",
        varies: "Big committees: ask who else decides. Accounts replacing a vendor: ask what they'd lose by switching.",
      },
    },
  ],
};

export default kit;
