// Onboarding bits used by both the server and the /start page (no server imports here).
import type { Learned } from "./prompts";

export type Part = "voice" | "templates" | "research" | "past_clients" | "pipeline";
export const PARTS: { id: Part; label: string }[] = [
  { id: "voice", label: "Your voice" },
  { id: "templates", label: "Templates and structures you reuse" },
  { id: "research", label: "How you research" },
  { id: "past_clients", label: "Past clients, grouped by signal" },
  { id: "pipeline", label: "Open pipeline" },
];
export const MAX_CORRECTIONS = 3;

// The card shows all five parts, even when one came back empty.
export function cardParts(l: Learned): { id: Part; label: string; lines: string[] }[] {
  return PARTS.map((p) => ({
    ...p,
    lines:
      p.id === "voice" ? [l.voice.summary, ...l.voice.rules].filter(Boolean)
      : p.id === "templates" ? l.templates.map((t) => `${t.name} (${t.used_for}): ${t.structure}`)
      : p.id === "research" ? [l.research.summary, ...l.research.steps].filter(Boolean)
      : p.id === "past_clients" ? l.past_clients.map((c) => `${c.name}: ${c.signals.map((s) => s.value).join(" · ") || "no signals"}. ${c.what_worked}`)
      : l.pipeline.map((d) => `${d.name}: ${d.stage}. Next: ${d.next_step}`),
  }));
}

export const TASKS: Record<string, (name: string) => string> = {
  cold_email: (n) => `Write a cold email to ${n}`,
  proposal: (n) => `Draft a proposal for ${n}`,
  call_script: (n) => `Write a discovery call script for ${n}`,
};

