// Card preview: /cards/YOUR_SECRET. The in-chat cards with sample data,
// rendered through the real MCP Apps bridge (this page plays the chat app).
// Buttons don't save here: the log shows the exact tool call each one makes.
import { pageAccess } from "@/lib/access";
import { headers } from "next/headers";
import { missesLine, fixPrompt } from "@/lib/check";
import { cardHtml, reviewText, profileText, placesFor, systemCardText, interviewText, type ReviewData, type ProfileData, type SaveData } from "@/lib/cards";
import { demoCards } from "@/lib/demo-system";
import { makeUploadToken, UPLOAD_TTL_MS } from "@/lib/capture";
import { loadWorkspace } from "@/lib/repo";
import { inWorkspace, currentId } from "@/lib/scope";
import { MAX_DIRECT_BYTES } from "@/lib/files-shared";
import CardsPreview from "./CardsPreview";

export const dynamic = "force-dynamic";

// Fictional sample data (the repo is public).
function samples(vault: string, save: SaveData) {
  const misses = [{ id: "l-sample-price", title: "Put the price on page 1", why: "price is on page 2" }];
  const review: ReviewData = {
    kind: "review", run_id: "r-sample1", vault, lessons_only: false, task_types: ["proposal"],
    receipt: "Applied 3 team lessons · avoided 1 past correction.",
    misses, misses_line: missesLine(misses), fix: fixPrompt("r-sample1", misses),
    account: { name: "Client A (sample)", url: vault },
    rationale: {
      account_type: "Who pays: SMB owner · Deal size: $5-50K · Group: Owner-led SMB",
      matched_past_work: "a past account in \"Owner-led SMB\"",
      matched: { name: "Fictional Bakery Co (sample)", url: vault },
      rules_applied: ["Price it as a two-week pilot", "One ask, near the end", "Open with one line about their news"],
    },
    overlap: { line: "the opener · 34% overlaps your Dec 3 draft", reused: ["We help owner-led businesses grow without long contracts."], opener: true, max: 0.34, fix: "Rewrite the opener so it reads fresh for this person, then call review_output with run_id \"r-sample1\", fixed: true and the new draft." },
    decisions: [{ choice: "Lead with a two-week pilot", over: "an annual plan", because: "owner-led buyers fear long contracts" }],
    taste_points: ["The opening line about their new location", "Which of the two pilot prices to lead with"],
    next_prompts: ["Make it half as long", "Write the follow-up for day 3", "Turn this into a one-pager"],
    lessons: [
      { text: "Lead with the pilot price, before the timeline", suggested_scope: "me", why: "You moved the price above the plan in your edit." },
      { text: "For owner-led SMBs, keep proposals to one page", suggested_scope: "team", why: "Your last two wins in this group were one page." },
      { text: "Mention their delivery partner by name", suggested_scope: "account", why: "Specific to this client's setup." },
    ],
    automations: [
      { title: "Prospect research brief", what_it_saves: "The tab-hopping before each prospect call", setup_questions: ["Which sources do you trust most?", "What should the brief always include?"] },
      { title: "Pilot pricing table", what_it_saves: "Rebuilding the same table for every proposal", setup_questions: ["What are your standard pilot lengths?"] },
    ],
  };
  const correction: ReviewData = {
    kind: "review", run_id: "r-sample1", vault, lessons_only: true, task_types: ["proposal"],
    account: { name: "Client A (sample)", url: vault }, taste_points: [], next_prompts: [], automations: [],
    lessons: [{ text: "Never use exclamation marks in proposals", suggested_scope: "team", why: "You removed all three in your correction." }],
  };
  // v8: a one-off (a widget build): no System, no automations, at most one general lesson.
  const oneOff: ReviewData = {
    kind: "review", run_id: "r-sample3", vault, lessons_only: false, task_types: ["code"],
    work: { tier: "one_off", line: "One-off: nothing to keep" },
    rationale: { account_type: "Personal build", rules_applied: [] },
    taste_points: [], next_prompts: ["Add a dark mode", "Refresh it every hour"], automations: [],
    lessons: [{ text: "Never use em dashes", suggested_scope: "me", why: "You removed them in your edit; it applies to all your work." }],
  };
  const profile: ProfileData = {
    kind: "profile", user: "xander", vault,
    label: "Client", max_corrections: 3,
    parts: [
      { key: "formulas", label: "Formulas", summary: "Pilot proposal · Cold email", lines: ["Pilot proposal: Their words → Diagnosis → Two-week pilot → Price → One ask", "Cold email: One fact about them → The problem it implies → One ask"], corrections: [] },
      { key: "voice", label: "Voice", summary: "Short and warm; one idea per paragraph", lines: ["Short and warm; one idea per paragraph", "Default: no exclamation marks (reads as salesy to owners)"], corrections: [] },
      { key: "segments", label: "Segments", summary: "Demand · Trust needed · starter", lines: ["Axes: Demand, Trust needed (starter kit)", "4 accounts: fewer than 5, so Persona uses the starter kit's axes and plays until there are 5.", "high-trust buyers (2): trust needed high-stakes"], corrections: [] },
      { key: "plays", label: "Plays", summary: "3 groups", lines: ["high-trust buyers → borrowed-trust intro (email) · starter", "not searching → work done up front (proposal) · starter", "already searching → fastest credible start (proposal) · starter"], corrections: [] },
    ],
    conflicts: [{ id: "c-cold-email-opener", topic: "Cold email opener", a: "Lead with ROI", b: "Lead with a peer reference" }],
  };
  return [
    { id: "review", title: "1 · Review card (after a draft)", tool: "review_output", html: cardHtml("review"), data: review, text: reviewText(review) },
    { id: "lessons", title: "2 · Review card, lessons only (after a correction)", tool: "review_output", html: cardHtml("review"), data: correction, text: reviewText(correction) },
    { id: "oneoff", title: "2b · Review card, one-off (a widget build)", tool: "review_output", html: cardHtml("review"), data: oneOff, text: reviewText(oneOff) },
    { id: "profile", title: "3 · What Persona learned about you", tool: "show_learned_profile", html: cardHtml("profile"), data: profile, text: profileText(profile) },
    { id: "save", title: "4 · Save box (this one really saves, as the first member)", tool: "open_save_box", html: cardHtml("save"), data: save, text: "The Persona save box is open in the chat." },
    { id: "rules", title: "5 · Rules tidied (Tidy my rules)", tool: "tidy_rules", html: cardHtml("rules"), data: rules(vault), text: "Saved 6 specs. 2 scopes changed." },
    ...systemSamples(vault),
  ];
}

// v7 Systems: the suggestion on a review card, the interview, the dry run and the migration approval.
function systemSamples(vault: string) {
  const d = demoCards(vault);
  const suggest: ReviewData = {
    kind: "review", run_id: "r-sample2", vault, lessons_only: false, task_types: ["proposal"],
    receipt: "Applied 2 team lessons.", account: { name: "Client B (sample)", url: vault },
    taste_points: [], next_prompts: [], automations: [], lessons: [], suggestions: [d.suggestion],
  };
  return [
    { id: "suggest", title: "6 · Make this a system? (on a review card)", tool: "review_output", html: cardHtml("review"), data: suggest, text: reviewText(suggest) },
    { id: "interview", title: "7 · Interview (Build a System)", tool: "system_interview", html: cardHtml("interview"), data: d.interview, text: interviewText(d.interview) },
    { id: "system", title: "8 · System dry run", tool: "dry_run_system", html: cardHtml("system"), data: d.dry, text: systemCardText(d.dry) },
    { id: "migrate", title: "9 · Make Systems from the playbook", tool: "migrate_playbook", html: cardHtml("system"), data: d.migration, text: systemCardText(d.migration) },
  ];
}

// Fictional rules, as tidy_rules shows them: only the ones whose scope changed.
const rules = (vault: string) => ({
  kind: "rules" as const, vault, saved: 6, left: 0, rejected: [],
  changed: [
    { rule: "Keep cold emails to gym owners under 80 words", before: "cold emails, emails", after: "cold emails to gym owners" },
    { rule: "Never use exclamation marks", before: "any work", after: "any client work" },
  ],
});

export default async function CardsPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const p = await pageAccess(secret);
  if (!p) {
    return <main className="home"><h1>Wrong secret</h1><p className="muted">Open /cards/ followed by the same secret you use for the vault.</p></main>;
  }
  const clean = p.secret;
  const vault = `/vault/${encodeURIComponent(clean)}`;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const save = await inWorkspace(p.access.ws, async () => {
    const ws = await loadWorkspace();
    const user = ws.members[0]?.id ?? "me";
    const data: SaveData = {
      kind: "save", user, vault, endpoint: `${origin}/api/capture/file`, token: makeUploadToken(user, await currentId()),
      expires: new Date(Date.now() + UPLOAD_TTL_MS).toISOString(), places: [{ id: "auto", label: "Auto (Persona files it)" }, ...placesFor(ws, user)],
      suggested: "auto", max: MAX_DIRECT_BYTES,
    };
    return data;
  });
  return <CardsPreview secret={clean} cards={samples(vault, save)} />;
}
