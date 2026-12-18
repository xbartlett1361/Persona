// v8: System packs. Onboarding installs a role's highest-return recurring work as ready Systems on day one
// (GTM: outbound, research, call prep, follow-up, proposal, battlecard, posts, pipeline update). Each one is a
// full, valid System with an outcome and a time-saved estimate; the setup prompt then tunes them from the
// user's own past work (update_system). After day one, Systems are rare (the work ladder) and lessons daily.
// Generic by design: no client names, no client numbers (the repo is public, and parseSystem rejects both).
import type { Workspace, Item, SystemSpec, RuleCheck } from "./types";
import { parseSystem, explainSystem, type Preview } from "./systems";
import { newId, now } from "./util";

type Step = [step: string, purpose: string, stages?: { new: string; returning: string }];
type Choice = { rule: string; why: string; when?: Record<string, string>; otherwise: string };
type Section = [section: string, purpose: string, test: string];
type Need = [slot: string, goes_to: string, kind: "taste" | "relationship" | "judgment"];
export type PackSystem = {
  id: string; name: string; outcome: string; job: string; type: string; phrases: string[];
  ask?: string[]; research: Step[]; decisions: Choice[]; structure: Section[]; quality: string[]; you: Need[];
  checks?: RuleCheck[];
  from?: [system: string, use: string][]; // v9: the Systems whose latest output for this account it reads first
  passes?: string; // v9: what it hands to the next System
};
export type Pack = { id: string; name: string; who: string; systems: PackSystem[] };

const FRESH = { new: "full", returning: "only what changed since last time" };

export const PACKS: Pack[] = [
  {
    id: "gtm", name: "GTM", who: "Founders, AEs and SDRs running outbound to close",
    systems: [
      {
        id: "outbound-sequence", name: "Outbound sequence", type: "cold_email", phrases: ["outbound sequence", "cold sequence"], from: [["Account research brief", "the trigger and the person to write to"]], passes: "the angle each touch used and the ask",
        outcome: "A four-touch outbound sequence for one account, ready to send.",
        job: "Writes a four-touch outbound sequence for one named person at one account, from a fact about them to a polite breakup.",
        ask: ["Who exactly is it for (name and role)?"],
        research: [["Find one recent, specific fact about the company", "The first line has to prove this isn't a blast", FRESH], ["Find what the person's role is measured on", "The ask has to tie to their goal, not ours"]],
        decisions: [
          { rule: "Open with borrowed trust: a mutual contact or a customer like them", why: "High-stakes buyers don't reply to strangers; borrowed trust is the shortest path", when: { trust: "high-stakes" }, otherwise: "For impulse or considered buys, open with the fact about them instead" },
          { rule: "Ask for a short call, not a demo", why: "A small ask gets more yeses from busy people", otherwise: "When they asked for a demo, offer the demo" },
          { rule: "Space the touches three, four and seven days apart", why: "Close enough to stay in mind, far enough not to annoy", otherwise: "With a hard deadline (an event, a quarter end), compress to two days" },
        ],
        structure: [["Touch 1", "The fact about them and one ask", "Names one fact only this account would recognise"], ["Touch 2", "Something useful: a teardown, a benchmark, an idea", "Gives before it asks"], ["Touch 3", "A story about a customer like them", "Names the type of company, never a client"], ["Touch 4", "The polite breakup", "Leaves the door open in one line"]],
        quality: ["Every touch could only be sent to this account", "One ask per touch"],
        you: [["The first line about them", "the opening of touch 1", "taste"]],
        checks: [{ type: "word_limit", max: 420 }, { type: "must_not_include", pattern: "I hope this finds you well" }],
      },
      {
        id: "account-research", name: "Account research brief", type: "research", phrases: ["research brief", "account research", "dossier"], passes: "the brief: the trigger, the people, the likely pain and the first move",
        outcome: "A one-page brief on one account: who matters, what changed, where to start.",
        job: "Researches one account before outreach or a call and writes a one-page brief: the people, the trigger, the likely pain and the first move.",
        research: [["Read the company's latest news, posts and hiring", "Find the trigger that makes now the right time", FRESH], ["Map the people who decide and who use it", "Know who to write to and who can block it"], ["Check what they use today", "The incumbent decides the pitch"]],
        decisions: [
          { rule: "Lead the brief with the trigger, not the company history", why: "The trigger is what earns a reply this week", otherwise: "When there's no trigger, say so and lead with the strongest pain" },
          { rule: "Go deep on the buying committee", why: "Big deals die on the person nobody briefed", when: { deal_size: "$50K+" }, otherwise: "For smaller deals, name the one person who decides and stop there" },
        ],
        structure: [["In one line", "Who they are and why now", "Readable in five seconds"], ["People", "Who decides, who uses it, who can block it", "Each person has a role and one note"], ["Likely pain", "What hurts, in their words where possible", "Ties to something found, not guessed"], ["First move", "The opener and the channel", "One move, not a menu"]],
        quality: ["Every claim has a source", "Fits on one page"],
        you: [["Anything you already know from a call or a friend", "the People section", "relationship"]],
        checks: [{ type: "word_limit", max: 450 }],
      },
      {
        id: "discovery-prep", name: "Discovery call prep", type: "call_script", phrases: ["call prep", "discovery call"], from: [["Account research brief", "the people and the trigger"], ["Outbound sequence", "the angle that got the meeting"]], passes: "the hypotheses and what the call must confirm",
        outcome: "A plan for one discovery call: the agenda, three hypotheses and the questions that qualify.",
        job: "Prepares one discovery call: what we believe about their problem, the questions that test it, and how to close the call with a next step.",
        ask: ["Who's on the call, and what did they say when they booked it?"],
        research: [["Read the account brief and any past notes", "Start from what's known, not from zero", FRESH], ["Find two companies like them that bought", "Have a story ready that sounds like their world"]],
        decisions: [
          { rule: "Open with their agenda, then ours", why: "People talk more when the call starts on their terms", otherwise: "If they booked a demo, confirm what they want to see first" },
          { rule: "Ask about budget and timing in the first call", why: "Considered buys stall when money comes up late", when: { trust: "considered|high-stakes" }, otherwise: "For impulse buys, skip budget and ask what would make them start today" },
        ],
        structure: [["Agenda", "Three lines to open the call", "Fits in thirty seconds"], ["Hypotheses", "Three guesses about their problem", "Each one can be proven wrong by a question"], ["Questions", "The questions that qualify", "Open-ended; no yes-or-no questions"], ["Close", "The next step to ask for", "A date, not a maybe"]],
        quality: ["Every question tests a hypothesis", "Ends with a concrete next step"],
        you: [["The personal note to open with", "the start of the agenda", "relationship"]],
        checks: [{ type: "judgment", test: "Does every question test one of the hypotheses?" }],
      },
      {
        id: "post-call-follow-up", name: "Post-call follow-up", type: "email", phrases: ["follow-up", "recap email"], from: [["Discovery call prep", "the hypotheses to confirm or drop"]], passes: "what they said, in their words, and the agreed next step",
        outcome: "A recap email after a call, with next steps and owners, ready to send the same day.",
        job: "Turns call notes into a short recap email: what we heard, what we agreed, who does what by when.",
        ask: ["What were the call notes, and what did they agree to?"],
        research: [["Pull the commitments out of the notes", "The email is a record of who promised what"]],
        decisions: [
          { rule: "Quote their words for the problem", why: "People agree with their own words", otherwise: "Without notes, ask before writing" },
          { rule: "Put the next step and its date in the first two lines", why: "Busy readers stop after two lines", otherwise: "When nothing was agreed, propose one step and a date" },
        ],
        structure: [["Next step", "Who does what by when", "Has a date and an owner"], ["What we heard", "Their problem in their words", "Quotes the call"], ["What we'll do", "Our side of the plan", "Three lines at most"]],
        quality: ["Sendable within the hour", "Nothing they'd have to correct"],
        you: [["A line only you would write about the call", "the sign-off", "relationship"]],
        checks: [{ type: "word_limit", max: 180 }],
      },
      {
        id: "proposal", name: "Proposal", type: "proposal", phrases: ["proposal", "plan for"], from: [["Post-call follow-up", "what they said and agreed"], ["Discovery call prep", "the pain the proposal must solve"]],
        outcome: "A short proposal for one account: their problem, the plan, the price, one ask.",
        job: "Writes a short proposal after a discovery call: their problem in their words, the plan in phases, the price and one ask.",
        ask: ["What did they say has to change, and by when?"],
        research: [["Re-read the call notes and the account brief", "The proposal must sound like the call", FRESH], ["Find the closest past proposal that won", "Reuse what worked, not what's newest"]],
        decisions: [
          { rule: "Put the price on page one", why: "Owners decide on price first and skim the rest", when: { who_pays: "SMB" }, otherwise: "For larger buyers, put the price after the plan and offer two options" },
          { rule: "Offer a short pilot before the full scope", why: "A pilot lowers the risk of saying yes", when: { trust: "high-stakes" }, otherwise: "For considered buys, offer the full scope with a clear first milestone" },
        ],
        structure: [["Their problem", "In their words", "Quotes the call"], ["The plan", "Phases with owners and dates", "Each phase has an outcome"], ["Price", "What it costs and what's included", "No surprises later"], ["The ask", "One next step", "A date to decide"]],
        quality: ["Reads in under five minutes", "Every phase ties to the problem"],
        you: [["The opening line about them", "the top of page one", "taste"], ["The price you're comfortable with", "the Price section", "judgment"]],
        checks: [{ type: "word_limit", max: 900 }],
      },
      {
        id: "battlecard", name: "Competitive battlecard", type: "battlecard", phrases: ["battlecard", "versus", "vs"],
        outcome: "A one-page battlecard against one competitor: where you win, where you lose, what to say.",
        job: "Builds a battlecard against one competitor for reps on calls: strengths, weaknesses, landmines and the lines that work.",
        research: [["Read the competitor's site, pricing page and reviews", "Know what buyers hear from them", FRESH], ["Collect what lost and won deals said about them", "Real objections beat guesses"]],
        decisions: [
          { rule: "Lead with where we lose, honestly", why: "Reps who admit a gap are believed on the rest", otherwise: "If we never lose to them, say who they're better for" },
          { rule: "Give each objection a one-line answer and a proof", why: "On a call there's no time for paragraphs", otherwise: "When there's no proof yet, mark it and ask the team" },
        ],
        structure: [["When we win", "The buyers and situations", "Specific, not generic"], ["When we lose", "Honest gaps", "At least one real gap"], ["Objections", "What they say → what we say", "One line each, with proof"], ["Landmines", "Questions that expose their weak spots", "Fair, not a smear"]],
        quality: ["A rep can use it mid-call", "Nothing a customer couldn't hear"],
        you: [["Which deals to cite", "the proof lines", "judgment"]],
        checks: [{ type: "word_limit", max: 500 }],
      },
      {
        id: "linkedin-post", name: "LinkedIn post", type: "post", phrases: ["linkedin post", "post about"],
        outcome: "One LinkedIn post in your voice from one idea: a hook, one story, one takeaway.",
        job: "Turns one idea, lesson or win into a LinkedIn post in the user's voice, with a hook that earns the click on See more.",
        ask: ["What's the one idea, and what happened that taught it to you?"],
        research: [["Read your last few posts that did well", "Match the voice and the length that works for you"]],
        decisions: [
          { rule: "Open with the outcome or the surprise, not the setup", why: "The first two lines decide whether anyone reads on", otherwise: "For a personal story, open with the moment it changed" },
          { rule: "End with one takeaway, not a question", why: "Engagement-bait questions read as filler", otherwise: "Ask a question only when you really want answers" },
        ],
        structure: [["Hook", "Two lines that earn the click", "Under twenty words"], ["Story", "What happened", "One scene, concrete"], ["Takeaway", "The one idea", "One sentence"]],
        quality: ["Sounds like you on a good day", "One idea only"],
        you: [["The story itself", "the Story section", "taste"]],
        checks: [{ type: "word_limit", max: 250 }, { type: "must_not_include", pattern: "Agree?" }],
      },
      {
        id: "pipeline-update", name: "Weekly pipeline update", type: "exec_briefing", phrases: ["pipeline update", "weekly update"],
        outcome: "A one-screen pipeline update: what moved, what's stuck, what you need.",
        job: "Writes the weekly pipeline update for the team or investors from the CRM and notes: movement, risks and asks.",
        ask: ["Which deals moved this week, and which are stuck?"],
        research: [["Compare this week's pipeline with last week's", "The update is about change, not the full list", FRESH]],
        decisions: [
          { rule: "Lead with the one number that matters this week", why: "Readers remember one number", otherwise: "When nothing moved, lead with what's stuck and why" },
          { rule: "Every stuck deal gets an owner and an ask", why: "An update without asks changes nothing", otherwise: "If there's no ask, say what you'll try next" },
        ],
        structure: [["Headline", "The one number and what it means", "One line"], ["Moved", "Deals that advanced", "Each with the next step"], ["Stuck", "Deals at risk", "Each with an owner and an ask"], ["Asks", "What you need from the reader", "Specific enough to say yes to"]],
        quality: ["Readable on a phone in one screen", "No deal listed without a next step"],
        you: [["Your read on the one risk that matters", "the Headline", "judgment"]],
        checks: [{ type: "word_limit", max: 300 }],
      },
    ],
  },
  {
    id: "agency", name: "Agency", who: "Agencies and consultants who pitch, deliver and report for clients",
    systems: [
      {
        id: "growth-plan", name: "Growth plan proposal", type: "proposal", phrases: ["growth plan", "proposal"], from: [["Cold email", "the angle that opened the conversation"]], passes: "what the plan promises and how it will be measured",
        outcome: "A growth plan for one prospective client: their bottleneck, three moves, the price.",
        job: "Writes a growth plan after a discovery call: the one bottleneck, three moves to fix it, and the price.",
        ask: ["What did they say is the one thing that has to change this quarter?"],
        research: [["Read their site, ads and reviews", "Find the bottleneck before they name it", FRESH], ["Find the closest past plan that won", "Reuse what worked"]],
        decisions: [
          { rule: "Name one bottleneck, not five", why: "A plan that fixes everything convinces no one", otherwise: "If there are two real bottlenecks, phase them" },
          { rule: "Start with work done up front (an audit, a mock-up)", why: "Buyers who aren't searching need proof before they pay", when: { demand: "not searching" }, otherwise: "For buyers already searching, start with the fastest credible win" },
        ],
        structure: [["The bottleneck", "In their words", "One problem"], ["Three moves", "What we'd do first, second, third", "Each move has an outcome"], ["Price", "What it costs", "Two options at most"], ["Next step", "One ask", "A date to decide"]],
        quality: ["Fits in two pages", "Every move ties to the bottleneck"],
        you: [["The opening line about them", "the top of page one", "taste"]],
        checks: [{ type: "word_limit", max: 900 }],
      },
      {
        id: "client-report", name: "Monthly client report", type: "exec_briefing", phrases: ["client report", "monthly report"], from: [["Growth plan proposal", "what was promised and how it is measured"]], passes: "what to change next month",
        outcome: "A monthly results report for one client: what we did, what it moved, what's next.",
        job: "Turns a month of work and numbers into a short report the client reads: results first, then work done, then next month.",
        ask: ["What were the month's numbers, and what did we ship?"],
        research: [["Compare this month with last month and the goal", "The report is about movement, not activity", FRESH]],
        decisions: [
          { rule: "Lead with the result against the goal, good or bad", why: "Clients trust reports that lead with the truth", otherwise: "If there's no goal yet, propose one in the report" },
          { rule: "Explain a miss with what you'll change", why: "A miss with a plan keeps the client; a miss with excuses loses them", otherwise: "When nothing missed, say what you'll push harder" },
        ],
        structure: [["Result", "Against the goal", "One line with the number"], ["What we did", "The work that moved it", "Short list"], ["What's next", "Next month's plan", "Each item has an outcome"]],
        quality: ["The client can forward it to their boss", "No jargon"],
        you: [["Your honest read of the month", "the Result line", "judgment"]],
        checks: [{ type: "word_limit", max: 400 }],
      },
      {
        id: "ad-plan", name: "Ad plan", type: "ad_plan", phrases: ["ad plan", "paid ads", "campaign plan"], from: [["Growth plan proposal", "the goal and the budget range"]], passes: "the channels, the audiences and the test plan",
        outcome: "A paid-ads plan for one client: audience, offers, budget split and the first tests.",
        job: "Plans a paid campaign for one client: who to reach, what to offer, how to split the budget, and the first tests to run.",
        ask: ["What's the budget, and what counts as a win?"],
        research: [["Look at what competitors run now", "Don't repeat what the market already ignores", FRESH], ["Read the client's best-converting page", "The ad has to match the page"]],
        decisions: [
          { rule: "Lead with short video", why: "A product that shows in seconds sells in seconds", when: { shows_3s: "visual" }, otherwise: "For products that need a demo, lead with a customer story" },
          { rule: "Test one variable at a time", why: "Small budgets can't read mixed tests", otherwise: "With a large budget, run two tests in parallel" },
        ],
        structure: [["Audience", "Who and where", "Specific enough to target"], ["Offers", "What we'll say", "Two offers at most"], ["Budget split", "Where the money goes", "Adds up"], ["First tests", "What we'll learn in two weeks", "Each test has a decision rule"]],
        quality: ["Every test has a decision rule", "Matches the landing page"],
        you: [["The offer the client can live with", "the Offers section", "judgment"]],
        checks: [{ type: "word_limit", max: 600 }],
      },
      {
        id: "agency-cold-email", name: "Cold email", type: "cold_email", phrases: ["cold email", "outreach"], passes: "the angle used and what the prospect cares about",
        outcome: "A short cold email to one prospect that names a fact about them and asks one thing.",
        job: "Writes one short cold email to a prospect, with one fact about their business and one small ask.",
        research: [["Find one fact about their marketing (an ad, a page, a review)", "Shows we looked", FRESH]],
        decisions: [
          { rule: "Offer a free teardown instead of a call", why: "Owners who aren't searching need value before time", when: { demand: "not searching" }, otherwise: "For owners already searching, ask for a short call" },
          { rule: "Keep it under ninety words", why: "Owners read on their phones", otherwise: "Never longer; cut instead" },
        ],
        structure: [["Fact", "One thing about them", "Only true of them"], ["Implication", "What it costs them", "One line"], ["Ask", "One small ask", "Easy to say yes to"]],
        quality: ["Only sendable to this prospect", "One ask"],
        you: [["The first line", "the top", "taste"]],
        checks: [{ type: "word_limit", max: 90 }],
      },
      {
        id: "client-posts", name: "Client social posts", type: "post", phrases: ["posts for", "content calendar", "social posts"],
        outcome: "A week of social posts for one client, in their voice.",
        job: "Drafts a week of social posts for one client from their news and goals, in the client's voice, not ours.",
        ask: ["What's happening at the client this week?"],
        research: [["Read the client's last month of posts", "Match their voice and what works for them", FRESH]],
        decisions: [
          { rule: "Mix: one proof, one teaching, one personal post", why: "A feed of offers trains people to scroll past", otherwise: "In a launch week, two proof posts" },
          { rule: "Write in the client's voice, never ours", why: "The audience follows the client", otherwise: "If the voice isn't known yet, ask for three posts they liked" },
        ],
        structure: [["Monday", "Proof", "A result or a customer"], ["Wednesday", "Teaching", "One useful idea"], ["Friday", "Personal", "A behind-the-scenes moment"]],
        quality: ["Each post stands alone", "Sounds like the client"],
        you: [["Which post to boost", "the plan's notes", "judgment"]],
        checks: [{ type: "word_limit", max: 600 }],
      },
      {
        id: "pitch-deck", name: "Pitch deck outline", type: "deck", phrases: ["pitch deck", "deck for"],
        outcome: "A pitch deck outline for one prospect meeting: their problem, our approach, proof, the ask.",
        job: "Outlines a pitch deck for one prospect meeting, slide by slide, with the one line each slide has to land.",
        ask: ["Who's in the room, and what do they need to believe by the end?"],
        research: [["Read the account brief and the call notes", "The deck is about them, not us", FRESH]],
        decisions: [
          { rule: "Open with their problem, not our credentials", why: "Rooms lean in when they see themselves", otherwise: "When they asked about us first, one credentials slide, then their problem" },
          { rule: "One idea per slide", why: "A crowded slide is read, not heard", otherwise: "Move detail to the appendix" },
        ],
        structure: [["Their problem", "What they told us", "Their words"], ["Our approach", "How we'd solve it", "Three steps"], ["Proof", "A result like theirs", "Names a company type, not a client"], ["The ask", "What we want them to decide", "One decision"]],
        quality: ["Each slide has one line it must land", "Ten slides or fewer"],
        you: [["The story you tell on the proof slide", "the Proof slide", "relationship"]],
        checks: [{ type: "word_limit", max: 500 }],
      },
    ],
  },
  {
    id: "founder", name: "Founder", who: "Founders who raise, launch and hire",
    systems: [
      {
        id: "investor-update", name: "Investor update", type: "exec_briefing", phrases: ["investor update", "monthly update"],
        outcome: "A monthly investor update: the numbers, wins, lowlights and asks.",
        job: "Writes the monthly investor update from the month's numbers and notes: honest, short and with specific asks.",
        ask: ["What were this month's numbers, wins and lowlights?"],
        research: [["Compare this month with last month and the plan", "Investors read for the trend", FRESH]],
        decisions: [
          { rule: "Share lowlights as plainly as wins", why: "Investors help most when they hear bad news early", otherwise: "Never skip them; say what you're doing about each" },
          { rule: "Make every ask specific enough to act on today", why: "Vague asks get no help", otherwise: "If there's no ask, say what would help most next month" },
        ],
        structure: [["Numbers", "The few that matter", "Same metrics every month"], ["Wins", "What went right", "Short list"], ["Lowlights", "What went wrong", "With what you'll do"], ["Asks", "Intros, hires, advice", "Each one specific"]],
        quality: ["Readable in two minutes", "Same format every month"],
        you: [["Your honest read of the month", "the top line", "judgment"]],
        checks: [{ type: "word_limit", max: 400 }],
      },
      {
        id: "investor-email", name: "Investor outreach", type: "cold_email", phrases: ["investor email", "fundraising email"], passes: "the angle used and what the investor asked",
        outcome: "A short email to one investor that earns a first meeting.",
        job: "Writes a short first email to one investor: why them, the one-line company, the traction and a small ask.",
        research: [["Read the investor's portfolio and recent posts", "Show why them, specifically", FRESH]],
        decisions: [
          { rule: "Open with a warm intro line when there is one", why: "Warm intros get read first", when: { trust: "high-stakes" }, otherwise: "Cold: open with why this investor, specifically" },
          { rule: "Lead with traction, not the vision", why: "Investors skim for proof", otherwise: "Pre-traction: lead with the insight only you have" },
        ],
        structure: [["Why you", "Why this investor", "Specific to their portfolio"], ["What we do", "One line", "A stranger understands it"], ["Proof", "Traction or insight", "One line"], ["Ask", "A short call", "Easy yes"]],
        quality: ["Readable on a phone", "Only sendable to this investor"],
        you: [["The line about why them", "the top", "relationship"]],
        checks: [{ type: "word_limit", max: 140 }],
      },
      {
        id: "launch-plan", name: "Launch plan", type: "launch_plan", phrases: ["launch plan", "launch"],
        outcome: "A launch plan for one release: audience, message, channels and the first week.",
        job: "Plans one launch: who it's for, the one message, the channels in order, and what happens each day of launch week.",
        ask: ["What's launching, and who's it for?"],
        research: [["Find where the audience already gathers", "Launch where they are, not where it's easy", FRESH]],
        decisions: [
          { rule: "Pick one message and repeat it everywhere", why: "People need to hear it several times to remember it", otherwise: "Split the message only for truly separate audiences" },
          { rule: "Line up borrowed reach (partners, communities) before launch day", why: "A launch to your own followers stays small", otherwise: "With a large audience of your own, start there" },
        ],
        structure: [["Audience", "Who it's for", "Specific"], ["Message", "The one line", "Under fifteen words"], ["Channels", "Where, in order", "Each with an owner"], ["Launch week", "Day by day", "Each day has one goal"]],
        quality: ["Every channel has an owner", "One message"],
        you: [["The message line", "the Message section", "taste"]],
        checks: [{ type: "word_limit", max: 700 }],
      },
      {
        id: "job-post", name: "Job post", type: "post", phrases: ["job post", "hiring post"],
        outcome: "A job post for one role that the right person would forward to a friend.",
        job: "Writes a job post for one role: what they'll own, who'll love it, who won't, and how to apply.",
        ask: ["What will this person own in their first ninety days?"],
        research: [["Read posts for similar roles that got shared", "Learn what candidates respond to"]],
        decisions: [
          { rule: "Lead with what they'll own, not the company", why: "Strong candidates choose the work", otherwise: "For a first hire, lead with the founder and the mission" },
          { rule: "Say who won't like it", why: "Honesty filters for fit and earns trust", otherwise: "Never skip it" },
        ],
        structure: [["What you'll own", "The work", "Concrete outcomes"], ["Who'll love it", "The person", "Specific traits"], ["Who won't", "Honest filter", "At least one line"], ["How to apply", "One step", "Simple"]],
        quality: ["A candidate can picture their first month", "No buzzwords"],
        you: [["Why you're hiring now", "the top", "judgment"]],
        checks: [{ type: "word_limit", max: 400 }, { type: "must_not_include", pattern: "rockstar|ninja" }],
      },
      {
        id: "founder-deck", name: "Fundraising deck outline", type: "deck", phrases: ["pitch deck", "fundraising deck"],
        outcome: "A fundraising deck outline: problem, product, traction, market, team, the ask.",
        job: "Outlines a fundraising deck slide by slide, with the one line each slide has to land, for one round.",
        ask: ["What are you raising, and what will it get done?"],
        research: [["Read the latest numbers and the last update", "The deck must match what investors already heard", FRESH]],
        decisions: [
          { rule: "Put traction on slide two when you have it", why: "Proof first makes the rest believable", otherwise: "Pre-traction: lead with the insight and the team" },
          { rule: "One idea per slide", why: "Partners skim decks fast", otherwise: "Move detail to the appendix" },
        ],
        structure: [["Problem", "Who hurts and how", "One line"], ["Product", "What it does", "Shown, not told"], ["Traction", "Proof", "The trend"], ["Market", "How big and why now", "Bottom-up"], ["Team", "Why you", "One line each"], ["Ask", "The round and the milestones", "Ties money to milestones"]],
        quality: ["Twelve slides or fewer", "Each slide lands one line"],
        you: [["The story behind the insight", "the Problem slide", "taste"]],
        checks: [{ type: "word_limit", max: 600 }],
      },
    ],
  },
];

export const packOf = (id: string) => PACKS.find((p) => p.id === id);
// The pack that matches a starter kit, for the default role.
export const packForKit = (kit?: string) => (kit === "founding-gtm" ? "gtm" : kit === "growth-agency" ? "agency" : "gtm");

// The System input parseSystem validates (evals: a golden case from the outcome and a negative one).
export function packInput(p: PackSystem): Record<string, unknown> {
  return {
    name: p.name, outcome: p.outcome, job: p.job,
    trigger: { task_types: [p.type], phrases: p.phrases },
    ask_first: (p.ask ?? []).map((question) => ({ question, unless: "brief" })),
    research: p.research.map(([step, purpose, stages]) => ({ step, purpose, sources: [], ...(stages ? { depth_by_stage: stages } : {}) })),
    decisions: p.decisions.map((d) => ({ rule: d.rule, why: d.why, applies_when: d.when ? { attributes: d.when } : { task_types: [p.type] }, if_reason_absent: d.otherwise })),
    structure: p.structure.map(([section, purpose, test]) => ({ section, purpose, test })),
    quality_bar: p.quality,
    human_touch: p.you.map(([slot, goes_to, kind]) => ({ slot, goes_to, kind })),
    checks: p.checks ?? [],
    evals: [
      { name: "A typical request", input: `${p.name} for a new account`, rubric: p.quality },
      { name: "Not this job", input: "A build prompt for Claude Code", rubric: ["The System doesn't load"], negative: true },
    ],
    automation_hint: [...p.research.map(([step]) => ({ step, mode: "AI" })), ...p.you.map(([slot]) => ({ step: slot, mode: "human" }))],
    ...(p.from?.length ? { inputs_from: p.from.map(([system, use]) => ({ system, use })) } : {}),
    ...(p.passes ? { handoff: p.passes } : {}),
  };
}

const BLANK = { version: 2, items: [], accounts: [], runs: [], members: [], notes: [], files: [], config: {} } as unknown as Workspace;
export function packSystem(p: PackSystem, pack: string): SystemSpec {
  const r = parseSystem(packInput(p), BLANK);
  if (!r.system) throw new Error(`pack System ${p.id}: ${r.errors.join("; ")}`);
  return { ...r.system, pack };
}


// What the setup page and the vault show: each System explained. No time-saved figures: Persona shows a time
// only when it's measured on real runs.
export type PackView = { id: string; name: string; who: string; systems: { id: string; name: string; type: string; preview: Preview; installed: boolean }[] };
export function packView(ws: Workspace, pack: Pack): PackView {
  const have = new Set(ws.items.filter((i) => i.type === "built_system" && i.status === "active" && i.system && (!i.sample || ws.config.demoMode)).flatMap((i) => [i.system!.name.toLowerCase(), ...i.system!.trigger.task_types]));
  return {
    id: pack.id, name: pack.name, who: pack.who,
    systems: pack.systems.map((s) => {
      const sys = packSystem(s, pack.id);
      return { id: s.id, name: s.name, type: s.type, preview: explainSystem(sys), installed: have.has(s.name.toLowerCase()) || have.has(s.type) };
    }),
  };
}

// Install: one built_system item per picked System, for the team. A kind of job that already has a System
// keeps it (nothing is replaced silently); the reply says which were skipped and why.
export function installPack(ws: Workspace, packId: string, ids: string[] | undefined, owner: string): { items: Item[]; skipped: { name: string; why: string }[] } {
  const pack = packOf(packId);
  if (!pack) throw new Error(`no pack "${packId}"`);
  const pick = pack.systems.filter((s) => !ids?.length || ids.includes(s.id));
  const active = ws.items.filter((i) => i.type === "built_system" && i.status === "active" && i.system && (!i.sample || ws.config.demoMode));
  const items: Item[] = [];
  const skipped: { name: string; why: string }[] = [];
  const at = now();
  for (const s of pick) {
    const same = active.find((i) => i.system!.name.toLowerCase() === s.name.toLowerCase());
    const covers = active.find((i) => i.system!.trigger.task_types.includes(s.type)) ?? items.find((i) => i.system!.trigger.task_types.includes(s.type));
    if (same) { skipped.push({ name: s.name, why: "already installed" }); continue; }
    if (covers) { skipped.push({ name: s.name, why: `you already have ${covers.system!.name} for this kind of job` }); continue; }
    const sys = packSystem(s, pack.id);
    const system: SystemSpec = { ...sys, version: 1, changelog: [{ version: 1, diff: `Installed from the ${pack.name} pack`, at }] };
    items.push({ id: newId("sys-"), type: "built_system", scope: "team", status: "active", owner, source: "pack", createdAt: at, updatedAt: at, title: system.name, body: system.job, tasks: system.trigger.task_types, system } as Item);
  }
  return { items, skipped };
}
