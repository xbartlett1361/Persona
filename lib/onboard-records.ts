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

