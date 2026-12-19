// The persona-setup run, server side: level and kit detection, the quality checks
// save_onboarding enforces, the divergence test for segments, plays and conflicts.
// Pure functions over a Workspace (no database), so they're easy to test.
import type { Workspace, Item, Axis, Segments, SegmentGroup, Conflict, StandardArea, Formula, Account as Acct, Config } from "./types";
import { KITS, findKit, DEFAULT_KIT } from "./kits";
import type { Kit } from "./kits/types";
import { axesOf, kitItems, normalizeSignals } from "./accounts";
import { mergedAxes, learnedRecords, shareLearned } from "./onboard-records";
import { PARTS } from "./onboard-shared";
import type { Learned } from "./prompts";
import { slugify, now, resolveAccount, newId } from "./util";
import { renderRules, renderFormula, sameLabel, kitOf, groupFor, correctionBody, withCorrections } from "./model";

// ---------- inputs (what the AI sends) ----------

export type Piece = { name: string; type: string; account?: string };
export type StandardIn = { area: StandardArea; text: string; reason?: string; bends?: string; sources?: string[]; guess?: boolean };
export type FormulaIn = {
  deliverable: string; task_types?: string[];
  inputs?: string[]; steps?: string[]; sections?: string[]; length?: string; varies?: string;
  guessed?: Formula["guessed"]; sources?: string[];
  // older copies of the setup prompt
  structure?: string; rules?: string[]; varies_by_client?: string;
};
export type PlayIn = { group: string; formula: string; angle: string; reason: string; examples?: string[]; sources?: string[] };
export type SideIn = { text: string; sources?: string[] };
export type ConflictIn = { topic: string; playbook: SideIn; sent: SideIn };
export type SegmentsIn = { axes: { name: string; hint?: string }[]; groups: { label: string; when?: Record<string, string>; accounts?: string[] }[] };
export type WorkIn = { name: string; deliverable?: string; angle?: string };

export const LIMITS = { formulas: 5, axes: 3, starterLessons: 10, corrections: 3, minAccounts: 5, minPieces: 3 } as const;

// ---------- step 1: level and kit ----------

const PLAYBOOK = /\b(playbooks?|templates?|guides?|sops?|handbooks?|frameworks?|style ?guides?|brand (book|guide))\b/i;
export const isPlaybook = (p: Piece) => PLAYBOOK.test(p.type) || PLAYBOOK.test(p.name);

// 0 = almost nothing · 1 = scattered work · 2 = a playbook or templates · 3 = connected systems
export function detectLevel(pieces: Piece[], connected: string[] = []): 0 | 1 | 2 | 3 {
  if (connected.some((c) => c.trim())) return 3;
  if (pieces.some(isPlaybook)) return 2;
  return pieces.length >= 2 ? 1 : 0;
}

const typeKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/s$/, "");

// Pieces of real work by deliverable type (playbooks and templates don't count).
export function piecesByType(pieces: Piece[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of pieces.filter((x) => !isPlaybook(x))) m.set(typeKey(p.type), (m.get(typeKey(p.type)) ?? 0) + 1);
  return m;
}

// "Ask only for what's missing to reach 3 pieces of one deliverable type."
export function missingAsk(pieces: Piece[]): string | undefined {
  const by = [...piecesByType(pieces)].sort((a, b) => b[1] - a[1]);
  if (by.length && by[0][1] >= LIMITS.minPieces) return undefined;
  if (!by.length) return `${LIMITS.minPieces} past pieces of their most common deliverable`;
  const [type, n] = by[0];
  return `${LIMITS.minPieces - n} more ${type}${LIMITS.minPieces - n === 1 ? "" : "s"} (to reach ${LIMITS.minPieces} of one type)`;
}

// Which starter kit fits what was uploaded: proposals point to the agency kit,
// sequences or battlecards to the founding GTM kit. A tie keeps the current kit.
export function detectKit(pieces: Piece[], current?: string): Kit | undefined {
  const scores = KITS.map((k) => ({ k, n: pieces.filter((p) => k.detect.test(p.type) || k.detect.test(p.name)).length }));
  const best = Math.max(0, ...scores.map((s) => s.n));
  if (!best) return undefined;
  const top = scores.filter((s) => s.n === best);
  return (top.find((s) => s.k.id === current) ?? top[0]).k;
}

// ---------- quality checks ----------

export type Rejection = { what: string; why: string };

// Names that must never appear inside formulas, plays or standards.
export function clientNames(ws: Workspace, extra: string[] = []): string[] {
  const names = [...ws.accounts.filter((a) => !a.sample).map((a) => a.name), ...extra];
  const out = new Set<string>();
  for (const n of names) {
    const t = n.trim().replace(/\.+$/, "");
    for (const v of [t, t.replace(/\s*\((fictional|sample)\)$/i, ""), t.replace(/\b(inc|llc|ltd|co|corp|gmbh)\.?$/i, "").trim()]) if (v.length >= 3) out.add(v);
  }
  return [...out];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MONEY = /[$€£]\s?\d|\b\d[\d,.]*\s?(k|m|bn|million|billion)\b/i;
const PERCENT = /\d\s?%|\bpercent\b/i;
const MULTIPLE = /\b\d+(\.\d+)?\s?x\b/i;
const RESULT = /\b(grew|increased|boosted|doubled|tripled|generated|booked|closed|raised|cut|saved|lifted|drove|added)\b[^.;]{0,40}\d/i;

// Why a piece of text can't go into a formula, play or standard, if it can't.
export function dirty(text: string, names: string[]): string | undefined {
  const name = names.find((n) => new RegExp(`(^|[^a-z0-9])${esc(n)}([^a-z0-9]|$)`, "i").test(text));
  if (name) return `names a client ("${name}")`;
  if (MONEY.test(text) || PERCENT.test(text) || MULTIPLE.test(text)) return "has a client number (money, a percentage or a multiple)";
  if (RESULT.test(text)) return "states a client result";
  return undefined;
}

const hasSource = (s?: string[]) => !!s?.some((x) => x.trim());
const cleanSources = (s?: string[]) => [...new Set((s ?? []).map((x) => x.trim()).filter(Boolean))];

// ---------- step 2: standards ----------

export function standardItems(ws: Workspace, list: StandardIn[], names: string[], user: string, team: boolean, rejected: Rejection[]): Item[] {
  const at = now();
  const byArea = new Map<StandardArea, StandardIn[]>();
  for (const s of list) {
    const what = `${s.area.replace("_", " ")} rule "${s.text.trim().slice(0, 60)}"`;
    if (!s.text.trim()) continue;
    if (!hasSource(s.sources)) { rejected.push({ what, why: "has no source link" }); continue; }
    const why = dirty([s.text, s.reason, s.bends].filter(Boolean).join(" "), names);
    if (why) { rejected.push({ what, why }); continue; }
    byArea.set(s.area, [...(byArea.get(s.area) ?? []), s]);
  }
  const TITLE: Record<StandardArea, string> = { voice: "voice", design: "design", hard_rules: "hard rules" };
  return [...byArea].map(([area, rules]) => {
    const r = rules.map((x) => ({ text: x.text.trim(), reason: x.reason?.trim() || undefined, bends: area === "hard_rules" ? undefined : x.bends?.trim() || undefined, sources: cleanSources(x.sources), guess: x.guess || undefined }));
    return {
      id: `std-${area.replace("_", "-")}-${team ? "team" : user}`, type: "profile_section", scope: team ? "team" : "me", owner: user,
      title: `${TITLE[area]} (learned)`, body: renderRules(r), always: true, area, rules: r,
      sources: [...new Set(r.flatMap((x) => x.sources))], source: "onboarding", status: "active", createdAt: at, updatedAt: at,
    } satisfies Item;
  });
}

// ---------- step 3: formulas ----------

export function formulaItems(list: FormulaIn[], names: string[], user: string, team: boolean, tasksFor: (name: string, given?: string[]) => string[], rejected: Rejection[]): Item[] {
  const at = now();
  const out: Item[] = [];
  for (const f of list) {
    const name = f.deliverable.trim();
    if (!name) continue;
    const what = `formula "${name}"`;
    if (out.length >= LIMITS.formulas) { rejected.push({ what, why: `over the cap of ${LIMITS.formulas} formulas` }); continue; }
    if (!hasSource(f.sources)) { rejected.push({ what, why: "has no source link" }); continue; }
    const legacySections = (f.structure ?? "").split(/\n|(?=\b\d+[.)]\s)/).map((s) => s.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
    const formula: Formula = {
      deliverable: name, inputs: f.inputs ?? [], steps: f.steps ?? [], sections: f.sections?.length ? f.sections : legacySections,
      length: f.length?.trim() || undefined, varies: (f.varies ?? f.varies_by_client)?.trim() || undefined,
      guessed: f.guessed?.length ? f.guessed : undefined,
    };
    const why = dirty([name, ...formula.inputs, ...formula.steps, ...formula.sections, formula.length, formula.varies, ...(f.rules ?? [])].filter(Boolean).join(" \n "), names);
    if (why) { rejected.push({ what, why }); continue; }
    // Older copies of the setup prompt send structure and rules: keep their layout.
    const legacy = !!(f.structure?.trim() || f.rules?.length || f.varies_by_client?.trim());
    const list2 = (xs?: string[]) => (xs ?? []).filter((s) => s.trim()).map((s) => `- ${s.trim()}`).join("\n");
    const body = legacy
      ? [
          formula.inputs.length ? `## Inputs\n${list2(formula.inputs)}` : "",
          formula.steps.length ? `## Steps\n${formula.steps.filter((s) => s.trim()).map((s, i) => `${i + 1}. ${s.trim()}`).join("\n")}` : "",
          f.structure?.trim() ? `## Structure\n${f.structure.trim()}` : "",
          f.rules?.length ? `## Voice and format rules\n${list2(f.rules)}` : "",
          formula.varies ? `## What changes between clients, and why\n${formula.varies}` : "",
        ].filter(Boolean).join("\n\n")
      : renderFormula(formula);
    out.push({
      id: `formula-${slugify(name)}-${team ? "team" : user}`, type: "skill", scope: team ? "team" : "me", owner: user,
      title: name, body, tasks: tasksFor(name, f.task_types), formula, sources: cleanSources(f.sources),
      guess: f.guessed?.length ? true : undefined, source: "onboarding", status: "active", createdAt: at, updatedAt: at,
    });
  }
  return out;
}

// ---------- step 5: segments (the divergence test) and plays ----------

const norm = (v?: string) => (v ?? "").toLowerCase().replace(/[^a-z0-9$+]+/g, " ").trim();

export type Worked = { slug: string; signals: Record<string, string>; work: string };

// Keep only axes where opposite ends got different work (formula or angle). Cap at 3.
export function divergentAxes(candidates: Axis[], accounts: Worked[]): { kept: Axis[]; dropped: { axis: string; why: string }[] } {
  const dropped: { axis: string; why: string }[] = [];
  const scored: { ax: Axis; n: number }[] = [];
  for (const ax of candidates) {
    const buckets = new Map<string, string[]>();
    for (const a of accounts) {
      const v = norm(a.signals[ax.id]);
      if (v && a.work) buckets.set(v, [...(buckets.get(v) ?? []), norm(a.work)]);
    }
    if (buckets.size < 2) { dropped.push({ axis: ax.name, why: "every account has the same value on it" }); continue; }
    const works = new Set([...buckets.values()].flat());
    if (works.size < 2) { dropped.push({ axis: ax.name, why: "every account got the same work" }); continue; }
    // The work most common at each end of the axis.
    const top = [...buckets.values()].map((ws) => [...new Set(ws)].sort((x, y) => ws.filter((w) => w === y).length - ws.filter((w) => w === x).length)[0]);
    const distinct = new Set(top).size;
    if (distinct < 2) { dropped.push({ axis: ax.name, why: "both ends got the same work" }); continue; }
    scored.push({ ax, n: distinct });
  }
  scored.sort((a, b) => b.n - a.n);
  for (const s of scored.slice(LIMITS.axes)) dropped.push({ axis: s.ax.name, why: `over the cap of ${LIMITS.axes} active axes` });
  return { kept: scored.slice(0, LIMITS.axes).map((s) => s.ax), dropped };
}

export function kitSegments(kit: Kit, why: string): Segments {
  return { axes: kit.active.slice(0, LIMITS.axes), groups: kit.groups, from: "kit", why };
}

// Plays: one per group, with the examples and sources that prove it.
export function playItems(ws: Workspace, list: PlayIn[], groups: SegmentGroup[], names: string[], exampleFor: (account: string) => string | undefined, user: string, rejected: Rejection[]): Item[] {
  const at = now();
  const out: Item[] = [];
  for (const p of list) {
    const what = `play "${p.group} → ${p.angle}"`;
    if (!p.group.trim() || !p.angle.trim()) continue;
    const group = groups.find((g) => sameLabel(g.label, p.group));
    if (!group) { rejected.push({ what, why: "its group isn't one of the active groups" }); continue; }
    if (out.some((x) => sameLabel(x.play!.group, group.label))) { rejected.push({ what, why: "that group already has a play (one per group)" }); continue; }
    if (!hasSource(p.sources)) { rejected.push({ what, why: "has no source link" }); continue; }
    const why = dirty([p.formula, p.angle, p.reason].join(" \n "), names);
    if (why) { rejected.push({ what, why }); continue; }
    const examples = [...new Set((p.examples ?? []).map(exampleFor).filter((x): x is string => !!x))];
    out.push({
      id: `play-${slugify(group.label)}`, type: "play", scope: "team", owner: user, source: "onboarding", status: "active", createdAt: at, updatedAt: at,
      title: `${group.label} → ${p.angle.trim()}`, body: p.reason.trim(), sources: cleanSources(p.sources),
      play: { group: group.label, formula: p.formula.trim(), angle: p.angle.trim(), reason: p.reason.trim(), examples },
    });
  }
  return out;
}

// ---------- step 6: conflicts (listed, never picked) ----------

export function conflictList(ws: Workspace, list: ConflictIn[], rejected: Rejection[]): Conflict[] {
  const at = now();
  const kept = (ws.config.conflicts ?? []).filter((c) => c.chosen);
  const out: Conflict[] = [];
  for (const c of list) {
    const what = `conflict "${c.topic}"`;
    if (!c.topic.trim() || !c.playbook.text.trim() || !c.sent.text.trim()) continue;
    if (!hasSource(c.playbook.sources) || !hasSource(c.sent.sources)) { rejected.push({ what, why: "each side needs a source link" }); continue; }
    const id = `c-${slugify(c.topic)}`;
    if (kept.some((k) => k.id === id) || out.some((k) => k.id === id)) continue;
    out.push({ id, topic: c.topic.trim(), at,
      a: { text: c.playbook.text.trim(), sources: cleanSources(c.playbook.sources) },
      b: { text: c.sent.text.trim(), sources: cleanSources(c.sent.sources) } });
  }
  return [...kept, ...out];
}

// ---------- applying a kit ----------

// Switch the workspace to a kit: its axes (merged with any the team added), its starter
// items in place of another kit's, and its starter segments unless setup learned its own.
export function switchKit(ws: Workspace, kit: Kit, owner: string): { axes: Axis[]; add: Item[]; remove: string[] } {
  const prev = ws.config.kit && ws.config.kit !== "none" ? findKit(ws.config.kit) : undefined;
  const fromPrev = new Set((prev ?? DEFAULT_KIT).axes.map((a) => a.id));
  const custom = ws.config.axes.filter((a) => !fromPrev.has(a.id) && !kit.axes.some((k) => k.id === a.id));
  const axes = [...kit.axes, ...custom];
  const remove = prev && prev.id !== kit.id ? ws.items.filter((i) => i.id.startsWith(`kit-${prev.id}-`)).map((i) => i.id) : [];
  const kept = { ...ws, items: ws.items.filter((i) => !remove.includes(i.id)) };
  return { axes, add: kitItems(kept, kit.id, owner), remove };
}


// ---------- the whole save_onboarding run ----------


type SigIn = { axis: string; value: string; guess?: boolean }[] | undefined;
export type SetupIn = {
  inventory?: Piece[]; connected?: string[]; level?: 0 | 1 | 2 | 3; kit?: string; share?: "me" | "team";
  standards?: StandardIn[];
  voice?: { summary: string; rules: string[]; sources?: string[] };
  templates?: Learned["templates"]; research?: Learned["research"];
  formulas?: FormulaIn[];
  past_clients?: { name: string; signals?: SigIn; what_worked: string; pattern?: string; deliverable?: string; angle?: string; sources?: string[] }[];
  pipeline?: { name: string; stage: string; next_step: string; signals?: SigIn; sources?: string[] }[];
  segments?: SegmentsIn; plays?: PlayIn[]; conflicts?: ConflictIn[];
  axes?: { name: string; hint?: string }[];
  groups?: { label: string; accounts: string[]; why?: string }[];
  starter_lessons?: { text: string; scope?: "me" | "team"; sources?: string[] }[];
  corrections?: { part: string; text: string }[];
};

export type SetupPlan = {
  config: Partial<Config>;
  items: Item[];
  accounts: Acct[];
  remove: string[];
  rejected: Rejection[];
  skipped: string[];
  level?: 0 | 1 | 2 | 3;
  kit?: Kit;
  kitChanged: boolean;
  segments?: Segments;
  newAxes: number;
  conflicts: number;
  ask?: string;
  inventoryOnly: boolean;
};

const LEVEL_NAME = ["almost nothing", "scattered work", "a playbook or templates", "connected systems"];
export const levelName = (l: number) => LEVEL_NAME[l] ?? "";

export function planSetup(loaded: Workspace, x: SetupIn, user: string, tasksFor: (name: string, given?: string[]) => string[]): SetupPlan {
  const rejected: Rejection[] = [];
  const skipped: string[] = [];
  const at = now();
  const team = x.share === "team";
  const pieces = x.inventory ?? [];
  const level = x.level ?? (pieces.length || x.connected?.length ? detectLevel(pieces, x.connected) : loaded.config.level);
  const zero = level === 0;

  // Step 1: the kit. Named by the user (a switch), else detected from the upload.
  // Level 0 drafts from a starter kit, so it always has one.
  let ws = loaded;
  let kit = x.kit ? findKit(x.kit) : pieces.length ? detectKit(pieces, ws.config.kit) : undefined;
  if (x.kit && !kit) skipped.push(`kit "${x.kit}" (no such kit: ${KITS.map((k) => k.id).join(", ")})`);
  if (!kit && zero) kit = kitOf(ws) ?? DEFAULT_KIT;
  const kitChanged = !!kit && kit.id !== ws.config.kit;
  let items: Item[] = [];
  let remove: string[] = [];
  const config: Partial<Config> = {};
  if (kit && kitChanged) {
    const sw = switchKit(ws, kit, "team");
    items.push(...sw.add);
    remove = sw.remove;
    config.kit = kit.id;
    config.axes = sw.axes;
    // Starter segments follow the kit; segments learned from the team's work stay.
    const keep = ws.config.segments?.from === "learned" ? ws.config.segments : undefined;
    if (!keep) config.segments = undefined;
    ws = { ...ws, config: { ...ws.config, kit: kit.id, axes: sw.axes, segments: keep }, items: [...ws.items.filter((i) => !remove.includes(i.id)), ...sw.add] };
  }
  if (level !== undefined) config.level = level;

  const inventoryOnly = !x.standards?.length && !x.voice && !x.templates?.length && !x.research && !x.formulas?.length && !x.past_clients?.length &&
    !x.pipeline?.length && !x.segments && !x.plays?.length && !x.conflicts?.length && !x.axes?.length && !x.groups?.length && !x.starter_lessons?.length && !x.corrections?.length;

  // Level 0: skip steps 3-6 (formulas, accounts, segments and plays, conflicts).
  if (zero) {
    const drop = (k: keyof SetupIn, label: string) => { if ((x[k] as unknown[] | object | undefined) && (!Array.isArray(x[k]) || (x[k] as unknown[]).length)) skipped.push(`${label} (level 0 skips steps 3-6)`); };
    drop("formulas", "formulas"); drop("past_clients", "past clients"); drop("pipeline", "pipeline"); drop("segments", "segments"); drop("plays", "plays"); drop("conflicts", "conflicts");
    x = { ...x, formulas: undefined, past_clients: undefined, pipeline: undefined, segments: undefined, plays: undefined, conflicts: undefined, groups: undefined, axes: undefined };
  }

  // Axes: every axis is a stored fact; new ones (legacy axes, segment axes) go after the existing ones.
  const before = axesOf(ws).length;
  const axes = mergedAxes(ws, [...(x.axes ?? []), ...(x.segments?.axes ?? [])]);
  if (axes.length !== before) { config.axes = axes; ws = { ...ws, config: { ...ws.config, axes } }; }

  const names = clientNames(ws, [...(x.past_clients ?? []).map((c) => c.name), ...(x.pipeline ?? []).map((p) => p.name), ...pieces.map((p) => p.account ?? "").filter(Boolean)]);

  // Step 2: standards. Voice and format are defaults with reasons; hard rules only from explicit statements.
  const standards = standardItems(ws, x.standards ?? [], names, user, team, rejected);
  items.push(...standards);
  // The team's own standards replace the kit's voice and design (hard rules add to the kit's).
  if (team) for (const area of new Set(standards.map((s) => s.area)))
    if (area !== "hard_rules") for (const k of ws.items.filter((i) => i.starter && i.area === area && i.status === "active")) items.push({ ...k, status: "retired", updatedAt: at });

  // Older copies of the prompt: voice, templates and research as text. Voice rules still need a source.
  let voice = x.voice;
  if (voice?.rules.length && !hasSource(voice.sources)) {
    for (const r of voice.rules) rejected.push({ what: `voice rule "${r.slice(0, 60)}"`, why: "has no source link" });
    voice = { ...voice, rules: [] };
  }
  const sigs = (list: SigIn) => Object.entries(normalizeSignals(ws, Object.fromEntries((list ?? []).map((s) => [s.axis, s.value])))).map(([axis, value]) => ({ axis, value }));
  const guessed = (list: SigIn) => Object.keys(normalizeSignals(ws, Object.fromEntries((list ?? []).filter((s) => s.guess).map((s) => [s.axis, s.value]))));
  const learned: Learned = {
    voice: voice ?? { summary: "", rules: [] }, templates: x.templates ?? [], research: x.research ?? { summary: "", steps: [] },
    past_clients: (x.past_clients ?? []).map((c) => ({ name: c.name, signals: sigs(c.signals), what_worked: c.what_worked, pattern: c.pattern ?? "" })),
    pipeline: (x.pipeline ?? []).map((d) => ({ name: d.name, stage: d.stage, next_step: d.next_step, signals: sigs(d.signals) })),
  };
  const base = learnedRecords(ws, learned, user, []);
  const voiceSources = cleanSources(x.voice?.sources);
  items.push(...shareLearned(base.items.map((i) => (/-learned-voice$/.test(i.id) && voiceSources.length ? { ...i, sources: voiceSources } : i)), x.share));

  // Step 4: accounts and their signals, each known or guessed, with source links; examples record the work each got.
  const accounts = new Map(base.accounts.map((a) => [a.slug, a]));
  for (const c of [...(x.past_clients ?? []), ...(x.pipeline ?? [])]) {
    const slug = resolveAccount(ws, c.name);
    const a = slug ? accounts.get(slug) : undefined;
    if (!a) continue;
    const g = guessed(c.signals);
    accounts.set(a.slug, { ...a, sources: cleanSources([...(a.sources ?? []), ...(c.sources ?? [])]), guessed: g.length ? [...new Set([...(a.guessed ?? []).filter((id) => !(c.signals ?? []).some((s) => !s.guess && normalizeSignals(ws, { [s.axis]: s.value })[id])), ...g])] : a.guessed });
  }
  for (const c of x.past_clients ?? []) {
    const slug = resolveAccount(ws, c.name);
    const e = items.find((i) => i.id === `onb-${slug}`);
    if (!slug || !e) continue;
    Object.assign(e, { sources: cleanSources(c.sources), tasks: c.deliverable ? tasksFor(c.deliverable) : e.tasks,
      work: c.deliverable || c.angle ? { formula: c.deliverable?.trim() ?? "", angle: c.angle?.trim() || undefined } : undefined });
  }

  // Step 3: formulas, worked backward (at most 5).
  items.push(...formulaItems(x.formulas ?? [], names, user, team, tasksFor, rejected));

  // Starter lessons (at most 10), each with a source.
  let starters = 0;
  for (const l of x.starter_lessons ?? []) {
    if (!l.text.trim()) continue;
    const what = `starter lesson "${l.text.trim().slice(0, 60)}"`;
    if (starters >= LIMITS.starterLessons) { rejected.push({ what, why: `over the cap of ${LIMITS.starterLessons} starter lessons` }); continue; }
    if (!hasSource(l.sources)) { rejected.push({ what, why: "has no source link" }); continue; }
    starters++;
    items.push({ id: newId("l-"), type: "lesson", scope: l.scope === "team" ? "team" : "me", owner: user, title: l.text.trim(), body: "Starter lesson from setup.",
      sources: cleanSources(l.sources), source: "onboarding", status: "active", createdAt: at, updatedAt: at });
  }

  // Step 5: segments and plays. The divergence test needs 5 accounts whose work Persona has seen.
  let segments: Segments | undefined;
  const examples = [...ws.items, ...items].filter((i, n, all) => i.type === "example" && !i.sample && !i.starter && i.account && all.findIndex((x) => x.id === i.id) === n);
  const workOf = new Map<string, string>();
  for (const e of examples) if (e.account && e.work) workOf.set(e.account, `${e.work.formula}|${e.work.angle ?? ""}`);
  const worked: Worked[] = [...new Set(examples.map((e) => e.account!))].map((slug) => ({
    slug, work: workOf.get(slug) ?? "", signals: (accounts.get(slug) ?? ws.accounts.find((a) => a.slug === slug))?.signals ?? {},
  }));
  const k = kitOf({ ...ws, config: { ...ws.config, ...("kit" in config ? { kit: config.kit } : {}) } }) ?? DEFAULT_KIT;
  if (!zero && (x.segments || x.plays?.length)) {
    const n = worked.length;
    if (n < LIMITS.minAccounts) {
      segments = kitSegments(k, `${n} account${n === 1 ? "" : "s"}: fewer than ${LIMITS.minAccounts}, so Persona uses the starter kit's axes and plays until there are ${LIMITS.minAccounts}.`);
      if (x.plays?.length) skipped.push(`${x.plays.length} play${x.plays.length === 1 ? "" : "s"} (fewer than ${LIMITS.minAccounts} accounts: the starter plays apply)`);
    } else {
      const ids = (x.segments?.axes ?? []).map((a) => axes.find((ax) => ax.name.toLowerCase() === a.name.trim().toLowerCase() || ax.id === slugify(a.name).replace(/-/g, "_"))).filter((a): a is Axis => !!a);
      const { kept, dropped } = divergentAxes(ids, worked);
      if (!kept.length) {
        segments = { ...kitSegments(k, "No axis split the work between accounts, so Persona uses the starter kit's axes and plays."), dropped };
      } else {
        const keptIds = new Set(kept.map((a) => a.id));
        const groups: SegmentGroup[] = [];
        for (const g of x.segments?.groups ?? []) {
          const when = normalizeSignals(ws, g.when ?? {});
          if (!g.label.trim()) continue;
          if (Object.keys(when).some((id) => !keptIds.has(id))) { dropped.push({ axis: g.label, why: "this group uses a dropped axis" }); continue; }
          groups.push({ label: g.label.trim(), when, sources: undefined });
          for (const nm of g.accounts ?? []) {
            const slug = resolveAccount(ws, nm);
            const a = slug ? accounts.get(slug) ?? ws.accounts.find((y) => y.slug === slug) : undefined;
            if (a && !a.group) accounts.set(a.slug, { ...a, group: g.label.trim() });
          }
        }
        segments = { axes: kept.map((a) => a.id), groups, from: "learned", dropped: dropped.length ? dropped : undefined };
        const exampleFor = (nm: string) => { const s = resolveAccount(ws, nm); return examples.find((e) => e.account === s)?.id; };
        const plays = playItems(ws, x.plays ?? [], groups, names, exampleFor, user, rejected);
        items.push(...plays);
        // Learned segments: the kit's starter plays step aside.
        for (const p of ws.items.filter((i) => i.type === "play" && i.starter && i.status === "active")) items.push({ ...p, status: "retired", updatedAt: at });
      }
    }
    config.segments = segments;
  }

  // Legacy groups: a label and the accounts in it.
  for (const g of x.groups ?? []) for (const nm of g.accounts) {
    const slug = resolveAccount(ws, nm);
    const a = slug ? accounts.get(slug) ?? ws.accounts.find((y) => y.slug === slug) : undefined;
    if (a && !a.group && g.label.trim()) accounts.set(a.slug, { ...a, group: g.label.trim() });
  }
  // Setup fills in the group of an account that has none (shown on the teach-back card); never regroups.
  const segWs = { ...ws, config: { ...ws.config, segments: segments ?? ws.config.segments } };
  if (!zero) for (const a of [...accounts.values()]) if (!a.group) {
    const g = groupFor(segWs, a);
    if (g) accounts.set(a.slug, { ...a, group: g.label });
  }
  for (const e of items) if (e.type === "example" && e.account && accounts.get(e.account)?.group) e.group = accounts.get(e.account)!.group;

  // Step 6: conflicts, listed with both sides, never picked.
  if (x.conflicts?.length) config.conflicts = conflictList(ws, x.conflicts, rejected);

  // Step 7 corrections (at most 3) become lessons. At level 0 they are the formula and standards.
  const fixes: Item[] = [];
  for (const c of (x.corrections ?? []).filter((y) => y.text.trim())) {
    if (fixes.length >= LIMITS.corrections) { rejected.push({ what: `correction "${c.text.trim().slice(0, 60)}"`, why: `over the cap of ${LIMITS.corrections} corrections` }); continue; }
    const part = c.part.trim() || "general";
    const label = PARTS.find((p) => p.id === part)?.label ?? part;
    fixes.push({ id: newId("l-"), type: "lesson", scope: zero && team ? "team" : "me", owner: user, title: c.text.trim(),
      body: zero ? correctionBody(part, "Level 0 setup: part of the formula and standards") : correctionBody(part, label),
      source: "onboarding", status: "active", createdAt: at, updatedAt: at });
  }
  items.push(...fixes);
  // Corrections override what was extracted: re-apply every correction to the parts it names.
  const lessons = [...ws.items.filter((i) => i.type === "lesson" && i.owner === user), ...fixes];
  items = items.map((i) => (i.type === "lesson" ? i : withCorrections(i, lessons)));

  return {
    config, items, accounts: [...accounts.values()], remove, rejected, skipped, level, kit, kitChanged, segments,
    newAxes: Math.max(0, axes.length - before), conflicts: (config.conflicts ?? []).filter((c) => !c.chosen).length,
    ask: level !== undefined && !zero ? missingAsk(pieces) : undefined, inventoryOnly,
  };
}

// ---------- what save_onboarding answers ----------

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const WEEK_QUESTION = "Who are you working on this week?";

export function setupReply(plan: SetupPlan, items: Item[], accounts: Acct[], blocked: number, who: string, axesBefore: number): string {
  const fresh = items.filter((i) => i.status !== "retired" && !i.starter);
  const count = (f: (i: Item) => boolean) => fresh.filter(f).length;
  const sections = count((i) => i.type === "profile_section");
  const lessons = count((i) => i.type === "lesson");
  const examples = count((i) => i.type === "example");
  const formulas = count((i) => i.type === "skill");
  const plays = count((i) => i.type === "play");
  const grouped = accounts.filter((a) => a.group).length;
  const extras = [
    formulas ? `${plural(formulas, "formula")} (as skills)` : "",
    plan.newAxes ? plural(plan.newAxes, "new axis", "new axes") : "",
    grouped ? plural(grouped, "grouped account") : "",
    plays ? plural(plays, "play") : "",
    plan.conflicts ? plural(plan.conflicts, "conflict") : "",
  ].filter(Boolean);
  const out: string[] = [];
  if (!plan.inventoryOnly) {
    out.push(`Saved for ${who}: ${plural(sections, "profile section")}, ${plural(accounts.length, "account")}, ${plural(examples, "past-work pattern")}, ${plural(lessons, "lesson")}${extras.length ? `, ${extras.join(", ")}` : ""}. It's in the Persona vault now.`);
  }
  if (plan.level !== undefined) out.push(`Level ${plan.level}: ${levelName(plan.level)}.`);
  if (plan.kit) out.push(`Starter kit: ${plan.kit.name} (accounts are called "${plan.kit.label}")${plan.kitChanged ? ", picked from what was uploaded. Tell the user; they can switch (call save_onboarding with kit)" : ""}.`);
  if (blocked) out.push(`Skipped ${plural(blocked, "account")} this person isn't assigned to.`);
  if (plan.rejected.length) {
    out.push("", `Rejected ${plan.rejected.length} (fix these and resend them in another save_onboarding call):`, ...plan.rejected.map((r) => `- ${r.what}: ${r.why}`));
  }
  if (plan.skipped.length) out.push("", "Not saved:", ...plan.skipped.map((s) => `- ${s}`));
  if (plan.segments) {
    const s = plan.segments;
    out.push("", `Segments (${s.from === "kit" ? "starter kit" : "learned"}): ${s.axes.join(", ") || "none"}; groups: ${s.groups.map((g) => g.label).join(", ") || "none"}.${s.why ? ` ${s.why}` : ""}`);
    for (const d of s.dropped ?? []) out.push(`- Dropped ${d.axis}: ${d.why}.`);
  }
  out.push("");
  if (plan.level === 0) {
    const fixes = fresh.filter((i) => i.type === "lesson").length;
    out.push(
      fixes ? `Saved ${plural(fixes, "correction")} as the formula and standards.` : "",
      `Level 0: draft and correct. Skip steps 3-6. Ask "${WEEK_QUESTION}", research that account (save_client_brief with its signals, each known or guessed), call get_context with it, and draft its most common deliverable from the starter kit's formula and play, ending with review_output (the receipt line and the Persona card). Then save the person's first ${LIMITS.corrections} corrections with save_onboarding (corrections): they become the formula and standards.`,
    );
  } else if (plan.inventoryOnly) {
    out.push(plan.ask
      ? `Step 1: ask the user only for ${plan.ask}. Nothing else. Then run steps 2-6 and call save_onboarding again with everything.`
      : "Step 1 done: there's enough to work from. Run steps 2-6, then call save_onboarding again with everything.");
  } else {
    out.push(
      `Next: call show_learned_profile so the user can check formulas, voice, segments, plays and conflicts (each conflict has a "Which wins?" choice). Accept up to ${LIMITS.corrections} corrections (correct_profile): they override what was extracted.`,
      `Then ask "${WEEK_QUESTION}", research that account, call get_context with it (it names the play), and draft its most common deliverable using the play, ending with review_output (the receipt line and the Persona card).`,
      "Last, ask for 1-3 goals, each with a number and a date, and save each with save_goal: say its math check out loud.",
    );
  }
  return out.filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== "")).join("\n").trim();
}
