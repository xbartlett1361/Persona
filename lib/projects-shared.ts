// Projects, the parts the vault (browser) needs too. Server side: lib/projects.ts.
import type { Account, Workspace } from "./types";

export type Kind = "account" | "project";
export const isProject = (a?: Pick<Account, "kind"> | null) => a?.kind === "project";
export const kindOf = (a: Pick<Account, "kind">): Kind => (isProject(a) ? "project" : "account");

// A course code ("HIS 319", "EECS 280"), school words, or personal words.
const COURSE = /^[A-Z]{2,5}[\s-]?\d{3}[A-Z]?\b/;
const SCHOOL = /\b(class|course|homework|essay|thesis|dissertation|semester|midterm|final exam|lecture|seminar|school|university|college|assignment|lab report|syllabus)\b/i;
const PERSONAL = /\b(personal|my|family|wedding|birthday|vacation|holiday|trip|apartment|moving|climbing|fitness|workout|diet|journal|side project)\b/i;

export function looksLikeProject(name: string): { yes: boolean; why?: string } {
  const n = name.trim();
  if (COURSE.test(n)) return { yes: true, why: "it looks like a class" };
  if (SCHOOL.test(n)) return { yes: true, why: "it sounds like school work" };
  if (PERSONAL.test(n)) return { yes: true, why: "it sounds personal" };
  return { yes: false };
}

// What moving an account to Projects drops (the vault asks first when this isn't empty).
export function dropsOnMove(a: Account): { signals: number; group?: string } {
  return { signals: Object.values(a.signals ?? {}).filter((v) => v?.trim()).length, group: a.group };
}

// The one-time check: accounts that look like school or personal work, shown in
// the vault Inbox until someone moves them or keeps them as accounts.
export function projectCandidates(ws: Workspace): { a: Account; why: string }[] {
  return ws.accounts
    .filter((a) => !isProject(a) && !a.kindChecked && (!a.sample || ws.config.demoMode))
    .map((a) => ({ a, why: looksLikeProject(a.name).why }))
    .filter((x): x is { a: Account; why: string } => !!x.why);
}

