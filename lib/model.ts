// The onboarding model: standards, formulas, segments, accounts, plays, lessons, examples.
// Pure functions over a Workspace (no database), shared by get_context, save_onboarding,
// the learned-profile card and the vault. See the type comments in lib/types.ts.
import type { Workspace, Account, Item, Rule, Formula, Segments, SegmentGroup } from "./types";
import { findKit, DEFAULT_KIT } from "./kits";
import type { Kit } from "./kits/types";

// The workspace's kit: the one chosen at setup, else the default (unless "none").
export function kitOf(ws: Workspace): Kit | undefined {
  return ws.config.kit === "none" ? undefined : findKit(ws.config.kit) ?? DEFAULT_KIT;
}

// What an account is called on screen. "Account" is the generic label; each kit sets its own.
export function accountLabel(ws: Workspace): "Client" | "Account" {
  return findKit(ws.config.kit)?.label ?? "Account";
}

// ---------- rendering (the body get_context loads) ----------

export function renderRules(rules: Omit<Rule, "sources">[]): string {
  return rules
    .filter((r) => r.text.trim())
    .map((r) => `- ${r.text.trim()}${r.reason?.trim() ? ` Why: ${r.reason.trim()}` : ""}${r.bends?.trim() ? ` Bends: ${r.bends.trim()}` : ""}${r.guess ? " (guess)" : ""}`)
    .join("\n");
}

export function renderFormula(f: Formula): string {
  const g = (k: NonNullable<Formula["guessed"]>[number]) => (f.guessed?.includes(k) ? " (guess)" : "");
  const list = (xs: string[]) => xs.filter((s) => s.trim()).map((s) => `- ${s.trim()}`).join("\n");
  return [
    f.inputs.length ? `## Inputs${g("inputs")}\n${list(f.inputs)}` : "",
    f.steps.length ? `## Steps${g("steps")}\n${f.steps.filter((s) => s.trim()).map((s, i) => `${i + 1}. ${s.trim()}`).join("\n")}` : "",
    f.sections.length ? `## Sections, in order${g("sections")}\n${f.sections.filter((s) => s.trim()).map((s, i) => `${i + 1}. ${s.trim()}`).join("\n")}` : "",
    f.length?.trim() ? `## Length${g("length")}\n${f.length.trim()}` : "",
    f.varies?.trim() ? `## What varies by account${g("varies")}\n${f.varies.trim()}` : "",
  ].filter(Boolean).join("\n\n");
}

// ---------- segments and groups ----------

const norm = (v?: string) => (v ?? "").toLowerCase().replace(/[^a-z0-9$+]+/g, " ").trim();
export const sameLabel = (a?: string, b?: string) => !!a && !!b && norm(a) === norm(b);

// The active segments: learned at setup, else the kit's starter segments.
export function segmentsOf(ws: Workspace): Segments | undefined {
  if (ws.config.segments) return ws.config.segments;
  const kit = kitOf(ws);
  return kit ? { axes: kit.active, groups: kit.groups, from: "kit", why: "Starter segments from the kit, until setup learns yours." } : undefined;
}

export function matchesGroup(g: SegmentGroup, signals: Record<string, string>): boolean {
  const when = Object.entries(g.when ?? {});
  return when.length > 0 && when.every(([axis, v]) => norm(signals[axis]) === norm(v));
}

// An account's group: the one set on it, else the one its signals fit (shown, never saved silently).
export function groupFor(ws: Workspace, a: Pick<Account, "group" | "signals">): { label: string; how: "set" | "signals" } | undefined {
  if (a.group?.trim()) return { label: a.group.trim(), how: "set" };
  const hit = segmentsOf(ws)?.groups.find((g) => matchesGroup(g, a.signals ?? {}));
  return hit ? { label: hit.label, how: "signals" } : undefined;
}

// ---------- plays ----------

export const isLive = (ws: Workspace) => (i: Item) =>
  i.status !== "retired" && i.status !== "pending" && (!i.sample || ws.config.demoMode);

export function playsOf(ws: Workspace): Item[] {
  return ws.items.filter((i) => i.type === "play" && i.play && isLive(ws)(i));
}

// The play for an account's group. A play learned from the team's work beats a starter default.
export function playFor(ws: Workspace, a: Pick<Account, "group" | "signals">): { play: Item; group: string; how: "set" | "signals" } | undefined {
  const g = groupFor(ws, a);
  if (!g) return undefined;
  const play = playsOf(ws)
    .filter((p) => sameLabel(p.play!.group, g.label))
    .sort((x, y) => Number(!!x.starter) - Number(!!y.starter))[0];
  return play ? { play, group: g.label, how: g.how } : undefined;
}

// "high-trust buyers → borrowed-trust intro"
export const playLine = (p: Item) => `${p.play!.group} → ${p.play!.angle}`;

// The starter plays a kit adds, linked to the kit's sample example when the groups match.
export function kitPlayItems(kit: Kit, owner: string, at: string, exampleId?: string): Item[] {
  return kit.plays.map((p) => ({
    id: `kit-${kit.id}-play-${norm(p.group).replace(/[^a-z0-9]+/g, "-")}`,
    type: "play" as const, scope: "team" as const, owner, source: "starter-kit" as const, status: "active" as const, createdAt: at, updatedAt: at,
    title: `${p.group} → ${p.angle}`, body: p.reason, starter: true, sources: [`Starter kit: ${kit.name}`],
    play: { ...p, examples: exampleId && sameLabel(kit.example?.group, p.group) ? [exampleId] : [] },
  }));
}

// Plays as get_context shows them, with the formula they use.
export function playMarkdown(ws: Workspace, p: Item, group: string, how: "set" | "signals"): string[] {
  const pl = p.play!;
  const examples = pl.examples.length;
  return [
    `## Play for this group: ${playLine(p)}`,
    `- Group: ${group}${how === "signals" ? " (fits by its signals; not set on the account yet)" : ""}`,
    `- Formula: ${pl.formula}`,
    `- Angle: ${pl.angle}`,
    `- Why: ${pl.reason}`,
    p.starter ? "- Starter default from the kit: not yet proven on this team's work." : `- Proven by ${examples} example${examples === 1 ? "" : "s"}.`,
  ];
}

// ---------- corrections (teach-back) ----------
// A correction is a lesson whose body names the card part it corrects, e.g. "formula:<id>" or "voice".

export const PART_PREFIX = "Correction to profile part ";
export const correctionBody = (key: string, label: string) => `${PART_PREFIX}${key} (${label}).`;
export const correctionKey = (body: string) => (body.startsWith(PART_PREFIX) ? body.slice(PART_PREFIX.length).split(" (")[0] : undefined);

// The card parts an item belongs to: a correction to any of them overrides it.
export function partKeys(i: Item): string[] {
  if (i.type === "skill" && i.formula) return [`formula:${i.id}`, "formulas"];
  if (i.type === "play") return [`play:${i.id}`, "plays"];
  if (i.type === "profile_section") {
    if (i.area === "voice" || /-learned-voice$/.test(i.id)) return ["voice", "standards"];
    if (i.area) return [i.area, "standards"];
    if (/-learned-templates$/.test(i.id)) return ["templates", "formulas"];
    if (/-learned-research$/.test(i.id)) return ["research"];
  }
  return [];
}

export const CORRECTED = "\n\nCorrections (these win over the above):";

// Append the corrections that apply to an item. Corrections from teach-back override what was extracted.
export function withCorrections(i: Item, lessons: Item[]): Item {
  const keys = partKeys(i);
  const base = i.body.split(CORRECTED)[0];
  const fixes = keys.length
    ? [...new Set(lessons.filter((l) => l.type === "lesson" && l.status !== "retired" && keys.includes(correctionKey(l.body) ?? "")).map((l) => l.title))]
    : [];
  const body = fixes.length ? `${base}${CORRECTED}\n${fixes.map((f) => `- ${f}`).join("\n")}` : base;
  return body === i.body ? i : { ...i, body };
}
