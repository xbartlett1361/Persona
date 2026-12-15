// Projects: a place for work that isn't a client (a class, a side project,
// something personal). A project has a brief, files, lessons and examples,
// never signals, segments or plays. It lives next to accounts (same slug
// space, same `account:slug` scope for its lessons and files), marked
// kind: "project".
//
// Nothing is ever created silently: a name Persona doesn't know becomes a
// question ("New account: HIS 319? Account / Project / Neither") in the
// vault Inbox and in the chat, and add_place answers it.
import type { Account, Workspace, PlaceQuestion } from "./types";
import { isProject, kindOf, looksLikeProject, dropsOnMove, type Kind } from "./projects-shared";
export * from "./projects-shared";
import { loadWorkspace, putAccount, setConfig } from "./repo";
import { now, resolveAccount } from "./util";

const clean = (name: string) => name.trim().replace(/\.+$/, "").slice(0, 120);

// The question for a name Persona doesn't know. Recorded once per name (so the
// vault Inbox can show it); a name the user said "Neither" to is never asked again.
export function questionFor(ws: Workspace, name: string, prefer?: Kind): { name: string; suggested: Kind; why?: string; declined: boolean } {
  const n = clean(name);
  const slug = resolveAccount(ws, n);
  const q = (ws.config.placeQuestions ?? []).find((x) => x.slug === slug);
  const look = looksLikeProject(n);
  const suggested: Kind = prefer ?? (look.yes ? "project" : "account");
  return { name: n, suggested, why: prefer === "project" ? "you asked for a project" : look.why, declined: q?.status === "declined" };
}

export async function askPlace(name: string, by: string, prefer?: Kind): Promise<ReturnType<typeof questionFor>> {
  const ws = await loadWorkspace();
  const q = questionFor(ws, name, prefer);
  const slug = resolveAccount(ws, q.name);
  if (!slug || q.declined) return q;
  const list = ws.config.placeQuestions ?? [];
  if (!list.some((x) => x.slug === slug)) {
    const entry: PlaceQuestion = { slug, name: q.name, suggested: q.suggested, why: q.why, by, at: now(), status: "pending" };
    await setConfig({ placeQuestions: [...list, entry].slice(-50) });
  }
  return q;
}

// The chat text get_context / save_client_brief return instead of creating anything.
export function needsConfirmation(q: { name: string; suggested: Kind; why?: string }): string {
  const label = q.suggested === "project" ? "Project" : "Account";
  return [
    `needs_confirmation: "${q.name}" isn't in Persona yet, so Persona created nothing and loaded nothing for it.`,
    `Ask the user one question with three answers: New account: ${q.name}? Account / Project / Neither. (Suggested: ${label}${q.why ? `, ${q.why}` : ""}.)`,
    `Then call add_place(name: "${q.name}", kind: "account", "project" or "neither"), and call get_context again. Accounts are clients and prospects; projects are classes, side projects and personal work (brief, files and lessons; no signals or plays).`,
  ].join("\n");
}

// The answer: make it an account or a project, or remember "Neither".
export async function addPlace(name: string, kind: Kind | "neither", by: string): Promise<{ account?: Account; text: string }> {
  const ws = await loadWorkspace();
  const n = clean(name);
  const slug = resolveAccount(ws, n);
  if (!slug) throw new Error("the name is empty");
  const list = ws.config.placeQuestions ?? [];
  const existing = ws.accounts.find((a) => a.slug === slug);
  if (kind === "neither") {
    await setConfig({ placeQuestions: [...list.filter((x) => x.slug !== slug), { slug, name: n, suggested: "account", by, at: now(), status: "declined" }] });
    return { text: `OK: "${n}" isn't an account or a project. Persona won't ask again.` };
  }
  await setConfig({ placeQuestions: list.filter((x) => x.slug !== slug) });
  if (existing) {
    if (kindOf(existing) === kind) return { account: existing, text: `${existing.name} is already ${kind === "project" ? "a project" : "an account"}.` };
    const moved = await moveKind(slug, kind);
    return { account: moved.account, text: moved.text };
  }
  const a: Account = { slug, name: n, brief: "", signals: {}, owner: by, source: "chat", createdAt: now(), updatedAt: now(), ...(kind === "project" ? { kind: "project" as const } : {}) };
  await putAccount(a);
  return { account: a, text: kind === "project" ? `Project ${n} added. It has a brief, files and lessons; no signals or plays.` : `Account ${n} added.` };
}

// Move between Accounts and Projects. Files, lessons and examples stay (same slug).
// To Projects: signals, group (and so its play) and guesses are dropped.
export async function moveKind(slug: string, kind: Kind): Promise<{ account: Account; text: string }> {
  const ws = await loadWorkspace();
  const a = ws.accounts.find((x) => x.slug === slug);
  if (!a) throw new Error("that account or project no longer exists");
  const next: Account = kind === "project"
    ? { ...a, kind: "project", signals: {}, group: undefined, guessed: undefined, kindChecked: true }
    : { ...a, kind: undefined, kindChecked: true };
  await putAccount(next);
  const d = dropsOnMove(a);
  const dropped = kind === "project" && (d.signals || d.group) ? ` Dropped ${d.signals} signal${d.signals === 1 ? "" : "s"}${d.group ? ` and the "${d.group}" play` : ""}.` : "";
  return { account: next, text: `${a.name} moved to ${kind === "project" ? "Projects" : "Accounts"}. Files, lessons and examples stay.${dropped}` };
}

export async function keepAsAccount(slug: string) {
  const ws = await loadWorkspace();
  const a = ws.accounts.find((x) => x.slug === slug);
  if (a) await putAccount({ ...a, kindChecked: true });
}
