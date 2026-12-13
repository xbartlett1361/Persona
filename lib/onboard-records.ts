// Turning what was learned at onboarding into vault records. Shared by the
// paid upload path (/start) and the free in-chat path (the save_onboarding tool).
import type { Workspace, Item, Account, Axis } from "./types";
import type { Learned } from "./prompts";
import { axesOf } from "./accounts";
import { resolveAccount, newId, now } from "./util";
import { PARTS, MAX_CORRECTIONS, type Part } from "./onboard-shared";

export const toSignals = (axes: Axis[], list: { axis: string; value: string }[]) =>
  Object.fromEntries(list.filter((s) => s.value.trim() && axes.some((a) => a.id === s.axis)).map((s) => [s.axis, s.value.trim()]));

// What "Save" writes: personal profile sections, accounts with signals, pattern
// notes for past work, and one lesson per correction.
export function learnedRecords(ws: Workspace, l: Learned, user: string, corrections: { part: Part; text: string }[]) {
  const axes = axesOf(ws);
  const at = now();
  const base = { owner: user, source: "onboarding" as const, status: "active" as const, createdAt: at, updatedAt: at };
  const bullets = (xs: string[]) => xs.filter(Boolean).map((x) => `- ${x}`).join("\n");
  const items: Item[] = [];
  const section = (key: string, title: string, body: string) => {
    if (body.trim()) items.push({ ...base, id: `me-${user}-learned-${key}`, type: "profile_section", scope: "me", always: true, title, body });
  };
  section("voice", "voice (learned from my files)", [l.voice.summary, bullets(l.voice.rules)].filter(Boolean).join("\n\n"));
  section("templates", "templates and structures I reuse", l.templates.map((t) => `### ${t.name}\nUsed for: ${t.used_for}\n${t.structure}`).join("\n\n"));
  section("research", "how I research", [l.research.summary, bullets(l.research.steps)].filter(Boolean).join("\n\n"));

  const accounts = new Map<string, Account>();
  const upsert = (name: string, signals: Record<string, string>, brief: string) => {
    const slug = resolveAccount(ws, name);
    if (!slug) return undefined;
    const prev = accounts.get(slug) ?? ws.accounts.find((a) => a.slug === slug);
    accounts.set(slug, prev
      ? { ...prev, signals: { ...signals, ...prev.signals }, brief: prev.brief || brief, sample: undefined }
      : { slug, name: name.trim(), brief, signals, owner: user, source: "onboarding", createdAt: at, updatedAt: at });
    return slug;
  };
  for (const c of l.past_clients) {
    const sig = toSignals(axes, c.signals);
    const slug = upsert(c.name, sig, `Past client. What worked: ${c.what_worked}`);
    if (slug && (c.pattern.trim() || c.what_worked.trim())) {
      items.push({
        ...base, id: `onb-${slug}`, type: "example", scope: `account:${slug}`, account: slug,
        title: `What worked with ${c.name.trim()}`, body: c.what_worked, patternNotes: c.pattern.trim() || undefined,
        signals: Object.keys(sig).length ? sig : undefined,
      });
    }
  }
  for (const d of l.pipeline) upsert(d.name, toSignals(axes, d.signals), `Open pipeline. Stage: ${d.stage}. Next step: ${d.next_step}`);

  for (const c of corrections.filter((x) => x.text.trim()).slice(0, MAX_CORRECTIONS)) {
    items.push({ ...base, id: newId("l-"), type: "lesson", scope: "me", title: c.text.trim(), body: `Correction to "${PARTS.find((p) => p.id === c.part)?.label ?? c.part}" during onboarding.` });
  }
  return { items, accounts: [...accounts.values()] };
}


// ---------- persona-setup extras (formulas, axes, groups, starter lessons) ----------

export type SetupExtras = {
  share?: "me" | "team"; // who gets the formulas, voice and research
  formulas?: {
    deliverable: string;
    task_types?: string[];
    inputs?: string[];
    steps?: string[];
    structure?: string;
    rules?: string[];
    varies_by_client?: string;
  }[];
  axes?: { name: string; hint?: string }[];
  groups?: { label: string; accounts: string[]; why?: string }[];
  starter_lessons?: { text: string; scope?: "me" | "team" }[];
};

const axisId = (name: string) => slugifyId(name);
function slugifyId(s: string) {
  return s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32);
}

// New axes go after the ones the workspace already uses.
export function mergedAxes(ws: Workspace, extra: SetupExtras["axes"]): Axis[] {
  const have = axesOf(ws);
  const out = [...have];
  for (const a of extra ?? []) {
    const id = axisId(a.name);
    if (!id || out.some((x) => x.id === id || x.name.toLowerCase() === a.name.trim().toLowerCase())) continue;
    out.push({ id, name: a.name.trim(), hint: a.hint?.trim() || undefined });
  }
  return out;
}

export function setupRecords(ws: Workspace, x: SetupExtras, user: string, taskTypesFor: (text: string, given?: string[]) => string[]) {
  const at = now();
  const team = x.share === "team";
  const base = { owner: user, status: "active" as const, createdAt: at, updatedAt: at };
  const items: Item[] = [];
  for (const f of x.formulas ?? []) {
    const name = f.deliverable.trim();
    if (!name) continue;
    const list = (xs?: string[]) => (xs ?? []).filter((s) => s.trim()).map((s) => `- ${s.trim()}`).join("\n");
    const body = [
      f.inputs?.length ? `## Inputs\n${list(f.inputs)}` : "",
      f.steps?.length ? `## Steps\n${f.steps.filter((s) => s.trim()).map((s, i) => `${i + 1}. ${s.trim()}`).join("\n")}` : "",
      f.structure?.trim() ? `## Structure\n${f.structure.trim()}` : "",
      f.rules?.length ? `## Voice and format rules\n${list(f.rules)}` : "",
      f.varies_by_client?.trim() ? `## What changes between clients, and why\n${f.varies_by_client.trim()}` : "",
    ].filter(Boolean).join("\n\n");
    items.push({
      ...base, source: "onboarding", id: `formula-${axisId(name).replace(/_/g, "-")}-${team ? "team" : user}`, type: "skill",
      scope: team ? "team" : "me", title: name, body, tasks: taskTypesFor(name, f.task_types),
    });
  }
  for (const l of x.starter_lessons ?? []) {
    if (!l.text.trim()) continue;
    items.push({ ...base, source: "onboarding", id: newId("l-"), type: "lesson", scope: l.scope === "team" ? "team" : "me", title: l.text.trim(), body: "Starter lesson from setup." });
  }
  // Groups: account slug -> label.
  const groups = new Map<string, string>();
  for (const g of x.groups ?? []) {
    for (const n of g.accounts) {
      const slug = resolveAccount(ws, n);
      if (slug && g.label.trim()) groups.set(slug, g.label.trim());
    }
  }
  return { items, groups };
}

// With share "team", the learned voice, templates and research become the team's playbook.
export function shareLearned(items: Item[], share?: "me" | "team"): Item[] {
  if (share !== "team") return items;
  return items.map((i) => (i.type === "profile_section" && i.id.includes("-learned-") ? { ...i, scope: "team" as const, id: `team-learned-${i.id.split("-learned-")[1]}` } : i));
}
