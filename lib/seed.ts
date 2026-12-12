// Starter data so the vault isn't empty after deploy. "Reset demo" restores exactly this.
// Edit freely: it's just text. Everything here is fictional.
import type { Vault } from "./types";

// These users always show up on the vault page, even before they've saved anything.
export const DEFAULT_USERS = ["xander", "teammate"];

export function seedVault(): Vault {
  return {
    profiles: {},
    team: {
      voice:
        "Northlight Studio is a small brand and growth agency. We write like a sharp senior strategist talking to a founder: plain words, short sentences, specific numbers. Confident and warm, never salesy. Lead with the client's problem, not our credentials. Banned words: synergy, leverage, cutting-edge, best-in-class, solutions.",
      proposal:
        "How we write proposals:\n1. The problem in the client's own words (2-3 sentences, cite something they said or published).\n2. What we'd do: 3 phases max, each with a concrete deliverable and a timeline in weeks.\n3. What success looks like: 2-3 measurable outcomes.\n4. Investment: one number or a simple range, no menus of options.\n5. Next step: one clear ask with a date.\nKeep it under 600 words. No cover-page fluff.",
      email:
        "How we write emails: subject line under 6 words, lowercase is fine. First line is about them, not us. One ask per email. Under 120 words. Sign off with first name only.",
    },
    // The key must equal clientSlug(name). tests/context.test.ts checks this.
    clients: {
      "brightwater-outdoors": {
        name: "Brightwater Outdoors",
        brief:
          "DTC outdoor gear brand (tents, packs), ~$12M revenue, founded 2019 in Boulder, CO. Growth has stalled since 2024; paid social CAC up ~40%. New CMO hired 3 months ago and is reviewing agencies. Brand voice is rugged but friendly. Main competitors: REI Co-op house brands, Cotopaxi. Opportunity: owned content and community (trail guides, ambassador program).",
      },
    },
    lessons: [],
    examples: [],
  };
}
