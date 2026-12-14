// The only place Persona calls Claude (server-side, with ANTHROPIC_API_KEY).
// Tests swap in a fake with useLlm(), so no test ever calls the real API.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Axis } from "./types";
import {
  MODEL, LearnedSchema, DiagnosisSchema, DraftSchema, type Learned, type Diagnosis, type Draft,
  learnSystem, learnUser, diagnoseSystem, diagnoseUser, DRAFT_SYSTEM, draftUser,
} from "./prompts";

export interface Llm {
  learn(docs: string, axes: Axis[]): Promise<Learned>;
  diagnose(prospect: string, notes: string, axes: Axis[]): Promise<Diagnosis>;
  draft(p: { context: string; prospect: string; notes: string; task: string; correction?: string }): Promise<Draft>;
  // Optional file filing (off by default; the vault's ⋯ menu turns it on).
  fileDestination?(f: FileAsk): Promise<FileVerdict>;
}

export type FileAsk = { filename: string; note?: string; text: string; accounts: { slug: string; name: string }[] };
const FileVerdictSchema = z.object({
  destination: z.string().describe('One of: "inbox", "me", "playbook", "best", "design", or "account:<slug>" for one of the listed accounts'),
  confidence: z.number().describe("0 to 1: how sure you are"),
  reason: z.string().describe("One short clause, e.g. 'a proposal for Acme'"),
  role: z.enum(["deliverable", "research"]).optional(),
  best_candidate: z.boolean().optional(),
});
export type FileVerdict = z.infer<typeof FileVerdictSchema>;
const FILE_SYSTEM = `You file documents into a team's shared memory. Places: "account:<slug>" (work or research for one client; role "deliverable" for proposals, plans, decks, emails; "research" for notes and briefs), "best" (strong deliverables the team should match), "playbook" (guides, SOPs, systems, prompts), "design" (design systems, style or brand guides), "me" (personal), "inbox" (unclear). Only pick an account from the list. Give a low confidence when unsure.`;

export const NO_KEY =
  "This optional upload-here step needs an Anthropic API key (billed per use). The free way is to do onboarding inside your own AI chat (Claude, ChatGPT or another): see steps 1-3 on this page. To use this step anyway, in Vercel: Settings → Environment Variables → add ANTHROPIC_API_KEY (from platform.claude.com → API keys), tick Production, save, then redeploy.";

export const hasKey = () => !!process.env.ANTHROPIC_API_KEY?.trim();

let override: Llm | null = null;
export function useLlm(l: Llm | null) {
  override = l;
}
export function llm(): Llm {
  return override ?? anthropicLlm();
}

let client: Anthropic | null = null;
function anthropic() {
  if (!hasKey()) throw new Error(NO_KEY);
  // Vercel functions here may run up to 300s; leave room for one retry of a short call.
  client ??= new Anthropic({ timeout: 240_000, maxRetries: 1 });
  return client;
}

async function ask<S extends z.ZodType>(schema: S, system: string, user: string, effort: "low" | "medium" | "high"): Promise<z.infer<S>> {
  let res;
  try {
    res = await anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // If a safety check declines, the API retries on Anthropic's recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort, format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content: user }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error(`the Anthropic API key was rejected. ${NO_KEY}`);
    if (e instanceof Anthropic.RateLimitError) throw new Error("Claude is rate-limited right now. Wait a minute and try again.");
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw new Error("Claude took too long. Try again with fewer or smaller files.");
    if (e instanceof Anthropic.APIError) throw new Error(`Claude returned an error (${e.status ?? "no status"}): ${e.message}`);
    throw e;
  }
  if (res.stop_reason === "refusal") throw new Error("Claude declined this request. Try rephrasing, or remove unusual content from the files.");
  if (res.stop_reason === "max_tokens") throw new Error("Claude's answer was too long and got cut off. Try with fewer files.");
  if (!res.parsed_output) throw new Error("Claude's answer couldn't be read. Try again.");
  return res.parsed_output as z.infer<S>;
}

function anthropicLlm(): Llm {
  return {
    learn: (docs, axes) => ask(LearnedSchema, learnSystem(axes), learnUser(docs), "medium"),
    diagnose: (prospect, notes, axes) => ask(DiagnosisSchema, diagnoseSystem(axes), diagnoseUser(prospect, notes), "low"),
    draft: (p) => ask(DraftSchema, DRAFT_SYSTEM, draftUser(p), "high"),
    fileDestination: (f) => ask(FileVerdictSchema, FILE_SYSTEM,
      `Accounts: ${f.accounts.map((a) => `${a.slug} (${a.name})`).join(", ") || "none"}\nFilename: ${f.filename}\nNote: ${f.note ?? "none"}\n\n<document>\n${f.text}\n</document>`, "low"),
  };
}
