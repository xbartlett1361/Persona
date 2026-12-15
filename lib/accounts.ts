// Accounts: grouping axes, signals, similarity, diagnosis, proposed groupings, starter kits.
// Pure functions over a Workspace (no database), so they're easy to test.
import type { Workspace, Account, Axis, Item, Run } from "./types";
import { DEFAULT_KIT, findKit } from "./kits";
import { slugify, now } from "./util";
import { renderRules, renderFormula, kitPlayItems, sameLabel } from "./model";

// The workspace's axes. Until a kit is chosen or axes are edited, the default kit's axes apply.
export function axesOf(ws: Workspace): Axis[] {
  if (ws.config.axes.length) return ws.config.axes;
  return ws.config.kit === "none" ? [] : (findKit(ws.config.kit) ?? DEFAULT_KIT).axes;
}

// Accept signal keys as axis ids ("deal_size") or names ("Deal size").
export function normalizeSignals(ws: Workspace, input: Record<string, string>): Record<string, string> {
  const axes = axesOf(ws);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!String(v ?? "").trim()) continue;
    const key = slugify(k).replace(/-/g, "_");
    const axis = axes.find((a) => a.id === key || slugify(a.name).replace(/-/g, "_") === key);
    out[axis ? axis.id : key] = String(v).trim();
  }
  return out;
}

const norm = (v?: string) => (v ?? "").toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();

// How alike two accounts are: the share of axes where both have the same value.
export function similarity(ws: Workspace, a: Pick<Account, "signals" | "group">, b: Pick<Account, "signals" | "group">): number {
  const axes = axesOf(ws);
  let compared = 0, same = 0;
  for (const ax of axes) {
    const x = norm(a.signals?.[ax.id]), y = norm(b.signals?.[ax.id]);
    if (!x || !y) continue;
    compared++;
    if (x === y) same++;
  }
  const groupBonus = a.group && b.group && norm(a.group) === norm(b.group) ? 0.25 : 0;
  return compared ? Math.min(1, same / axes.length + groupBonus) : groupBonus;
}

// The closest past account (never itself, never a sample one outside demo mode).
export function closestAccount(ws: Workspace, target: Account): { account: Account; score: number } | undefined {
  let best: { account: Account; score: number } | undefined;
  if (target.kind === "project") return undefined; // projects have no signals
  for (const a of ws.accounts) {
    if (a.slug === target.slug || (a.sample && !ws.config.demoMode) || a.kind === "project") continue;
    const score = similarity(ws, target, a);
    if (score > 0 && (!best || score > best.score)) best = { account: a, score };
  }
  return best;
}

export function missingAxes(ws: Workspace, a: Account): Axis[] {
  return axesOf(ws).filter((ax) => !a.signals?.[ax.id]?.trim());
}

// diagnose_account's answer. Names the matched account only as "a past account
// in group X", so one client's name never appears in another client's work.
export function diagnoseText(ws: Workspace, a: Account | undefined, askedName: string): string {
  const axes = axesOf(ws);
  if (!a) {
    return [
      `No account called "${askedName}" yet.`,
      `Research it on the web, then call save_client_brief with a brief AND signals for these axes: ${axes.map((x) => `${x.id} (${x.name}${x.hint ? `: ${x.hint}` : ""})`).join("; ")}.`,
    ].join("\n");
  }
  const lines = [`## Diagnosis: ${a.name}`];
  for (const ax of axes) lines.push(`- ${ax.name}: ${a.signals?.[ax.id] || "MISSING"}`);
  lines.push(`- Group: ${a.group || "not grouped yet"}`);
  const missing = missingAxes(ws, a);
  const match = closestAccount(ws, a);
  if (match) lines.push(`- Closest past account: one in group "${match.account.group || "ungrouped"}" (similarity ${Math.round(match.score * 100)}%). Its pattern notes load with get_context.`);
  if (missing.length) {
    lines.push(
      "",
      `Missing signals: ${missing.map((m) => m.name).join(", ")}. Research them, then call save_client_brief for ${a.name} with signals {${missing.map((m) => `"${m.id}": "…"`).join(", ")}} (keep the existing brief text or improve it).`,
    );
  }
  lines.push("", "State this diagnosis in one line before writing anything for this account.");
  return lines.join("\n");
}

// ---------- learned groupings ----------

export type GroupingProposal = {
  axes: string[];
  explanation: string;
  groups: { label: string; accounts: string[] }[];
};

const WIN = new Set(["won", "meeting", "replied"]);

// Suggest groups from the accounts and outcomes so far. Never applied silently:
// the vault shows it and the user confirms, renames or rejects.
export function proposeGroupings(ws: Workspace): GroupingProposal | null {
  const accounts = ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && a.kind !== "project");
  const axes = axesOf(ws);
  const outcomes = outcomesByAccount(ws.runs);
  const scored = axes
    .map((ax) => {
      const byValue = new Map<string, Account[]>();
      for (const a of accounts) {
        const v = a.signals?.[ax.id]?.trim();
        if (v) byValue.set(v, [...(byValue.get(v) ?? []), a]);
      }
      if (byValue.size < 2) return { ax, score: -1, byValue };
      // With outcomes: how differently each value wins. Without: how evenly it splits.
      const rates = [...byValue.values()].map((list) => {
        const r = list.flatMap((a) => outcomes.get(a.slug) ?? []);
        return r.length ? r.filter((o) => WIN.has(o)).length / r.length : null;
      }).filter((x): x is number => x !== null);
      const spread = rates.length >= 2 ? Math.max(...rates) - Math.min(...rates) : 0;
      const balance = 1 - Math.max(...[...byValue.values()].map((l) => l.length)) / accounts.length;
      return { ax, score: spread * 2 + balance, byValue, spread };
    })
    .filter((s) => s.score >= 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;

  const top = scored.slice(0, 2);
  const groups = new Map<string, string[]>();
  for (const a of accounts) {
    const parts = top.map((t) => a.signals?.[t.ax.id]?.trim()).filter(Boolean);
    if (parts.length !== top.length) continue;
    const label = parts.join(" · ");
    groups.set(label, [...(groups.get(label) ?? []), a.slug]);
  }
  const names = top.map((t) => t.ax.name.toLowerCase()).join(" and ");
  const hasOutcomes = top.some((t) => (t as { spread?: number }).spread);
  return {
    axes: top.map((t) => t.ax.id),
    explanation: hasOutcomes ? `Your wins split by ${names}.` : `No outcomes yet, so this splits your accounts most evenly: by ${names}.`,
    groups: [...groups].map(([label, accts]) => ({ label, accounts: accts })),
  };
}

// With 3+ accounts, Persona proposes groupings on its own and shows them as a
// pending suggestion. Nothing regroups until someone confirms it. A rejected
// suggestion doesn't come back unless the proposal changes.
export const SUGGEST_AT = 3;
export function suggestionKey(p: NonNullable<GroupingProposal>): string {
  return JSON.stringify(p.groups.map((g) => [g.label, [...g.accounts].sort()]).sort());
}
export function groupSuggestion(ws: Workspace): (NonNullable<GroupingProposal> & { key: string }) | null {
  const visible = ws.accounts.filter((a) => (!a.sample || ws.config.demoMode) && a.kind !== "project");
  if (visible.length < SUGGEST_AT) return null;
  const p = proposeGroupings(ws);
  if (!p || !p.groups.length || p.groups.every((g) => g.accounts.length < 2)) return null;
  const already = p.groups.every((g) => g.accounts.every((slug) => ws.accounts.find((a) => a.slug === slug)?.group === g.label));
  if (already) return null;
  const key = suggestionKey(p);
  if (ws.config.dismissedGroupings?.includes(key)) return null;
  return { ...p, key };
}

export function outcomesByAccount(runs: Run[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const r of runs) if (r.account && r.outcome) m.set(r.account, [...(m.get(r.account) ?? []), r.outcome]);
  return m;
}

// ---------- starter kits ----------

// The items a kit adds. Sections the workspace already has (by title) are skipped:
// the user's own material always wins over kit defaults.
export function kitItems(ws: Workspace, kitId: string, owner: string): Item[] {
  const kit = findKit(kitId);
  if (!kit) return [];
  const have = new Set(ws.items.filter((i) => i.scope === "team").map((i) => i.title.toLowerCase().trim()));
  const at = now();
  const items: Item[] = kit.items
    .filter((k) => !have.has(k.title.toLowerCase()))
    .map((k) => ({
      id: `kit-${kit.id}-${slugify(k.title)}`, type: k.type, scope: "team", owner, title: k.title,
      body: k.rules ? renderRules(k.rules) : k.formula ? renderFormula(k.formula) : k.body,
      tasks: k.tasks, always: k.always, source: "starter-kit", status: "active", createdAt: at, updatedAt: at,
      starter: true, sources: [`Starter kit: ${kit.name}`],
      ...(k.area ? { area: k.area } : {}),
      ...(k.rules ? { rules: k.rules.map((r) => ({ ...r, sources: [`Starter kit: ${kit.name}`] })) } : {}),
      ...(k.formula ? { formula: k.formula } : {}),
    }));
  if (kit.example && !ws.items.some((i) => i.id === `kit-${kit.id}-example`)) {
    const e = kit.example;
    // The sample example belongs to a fictional account that doesn't exist, so its
    // content never loads; only its pattern notes travel to similar accounts.
    items.push({
      id: `kit-${kit.id}-example`, type: "example", scope: `account:kit-sample-${kit.id}`, account: `kit-sample-${kit.id}`,
      owner, title: e.title, body: e.body, patternNotes: e.patternNotes, why: e.why, signals: e.signals, group: e.group,
      tasks: e.tasks, source: "starter-kit", status: "active", createdAt: at, updatedAt: at, starter: true, sources: [`Starter kit: ${kit.name}`],
    });
  }
  // Starter plays, one per starter group (a group that already has a play keeps it).
  const hasPlay = (group: string) => ws.items.some((i) => i.type === "play" && i.status !== "retired" && sameLabel(i.play?.group, group));
  items.push(...kitPlayItems(kit, owner, at, kit.example ? `kit-${kit.id}-example` : undefined).filter((p) => !hasPlay(p.play!.group) && !ws.items.some((i) => i.id === p.id)));
  return items;
}
