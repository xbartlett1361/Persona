// Which saved files get_context shows for a task. Text only: each file's
// excerpt (the start of its text twin) and its id, so the AI can read the rest
// with read_file. Binaries never go to the AI.
//
// Privacy is the same as everything else: an account's files only for that
// account (and only for people who can see it), other people's "Me" files
// never, and team files with other clients' names scrubbed.
import type { FileRecord, RunItem, Workspace } from "./types";
import { classifyTask } from "./routing";
import { canHandle } from "./files-shared";

const DESIGN_TASKS = ["proposal", "one_pager", "deck", "ad_plan"];
const DESIGN_WORDS = /\b(pdf|ui|ux|design|layout|slides?|deck|landing page|website|web page|mockup|brand|one[- ]?pager|format)\b/i;
const EXCERPT_CHARS = 900;

export type FilePick = { f: FileRecord; why: string; excerpt: boolean };

export function pickFiles(ws: Workspace, user: string, accountSlug: string | undefined, taskTypes: string[], task: string) {
  const files = (ws.files ?? []).filter((f) => f.status === "filed");
  const tasksOf = (f: FileRecord) => classifyTask(`${f.filename.replace(/[_\-.]+/g, " ")} ${f.note ?? ""} ${(f.excerpt ?? "").slice(0, 300)}`);
  const hitsTask = (f: FileRecord) => !taskTypes.length || tasksOf(f).some((t) => taskTypes.includes(t));
  const newest = (a: FileRecord, b: FileRecord) => b.updated_at.localeCompare(a.updated_at);
  const picks: FilePick[] = [];

  if (accountSlug) {
    const mine = files.filter((f) => f.destination === `account:${accountSlug}`).sort(newest);
    for (const f of mine.filter((x) => x.role === "research").slice(0, 3)) picks.push({ f, why: "research for this account", excerpt: true });
    const work = mine.filter((x) => x.role !== "research");
    work.slice(0, 5).forEach((f, i) => picks.push({ f, why: "a file for this account", excerpt: i < 2 && hitsTask(f) }));
  }
  if (DESIGN_TASKS.some((t) => taskTypes.includes(t)) || DESIGN_WORDS.test(task)) {
    for (const f of files.filter((x) => x.destination === "design").sort(newest).slice(0, 2)) picks.push({ f, why: "design reference (PDF, deck and UI tasks)", excerpt: true });
  }
  const playbook = files.filter((x) => x.destination === "playbook").sort(newest);
  for (const f of playbook.filter(hitsTask).slice(0, 3)) picks.push({ f, why: "team playbook file for this kind of task", excerpt: !!taskTypes.length && tasksOf(f).length > 0 });
  const best = files.filter((x) => x.destination === "best").sort(newest);
  for (const f of best.filter((x) => taskTypes.length && tasksOf(x).some((t) => taskTypes.includes(t))).slice(0, 2)) picks.push({ f, why: "team best work of this kind", excerpt: true });
  for (const f of files.filter((x) => x.destination === "me" && x.owner === user && hitsTask(x)).sort(newest).slice(0, 3)) picks.push({ f, why: "your own file", excerpt: false });

  const holding = (ws.files ?? []).filter((f) => f.status === "holding" && canHandle(f, user));
  return { picks, holding };
}

export const fileRunItems = (picks: FilePick[]): RunItem[] => picks.map(({ f, why }) => ({ id: f.id, type: "file", title: f.filename, why }));

// The markdown section. scrub removes other clients' names from team files.
export function filesMarkdown(picks: FilePick[], holding: FileRecord[], scrub: (t: string) => string, vault?: string): string[] {
  const out: string[] = [];
  if (picks.length) {
    out.push("", "## Saved files (text only; call read_file with the id for the full text)");
    for (const { f, why, excerpt } of picks) {
      const team = !f.destination.startsWith("account:");
      const name = team ? scrub(f.filename) : f.filename;
      const link = vault ? ` · open: ${vault}?file=${encodeURIComponent(f.id)}` : "";
      out.push(`### ${name} (id ${f.id}, ${why}${f.version > 1 ? `, version ${f.version}` : ""})`);
      if (f.note) out.push(`Note: ${team ? scrub(f.note) : f.note}`);
      if (f.summary) out.push(`Summary: ${team ? scrub(f.summary) : f.summary}`);
      if (excerpt && f.excerpt) {
        const ex = f.excerpt.slice(0, EXCERPT_CHARS).trim();
        out.push((team ? scrub(ex) : ex) + (f.text_chars > ex.length ? `\n[… ${f.text_chars.toLocaleString()} characters in all: read_file("${f.id}")]` : ""));
      } else if (!f.text_chars) {
        out.push("(No text: an image or a file Persona can't read.)");
      }
      if (link) out.push(link.slice(3));
    }
  }
  if (holding.length) {
    out.push("", "## Files waiting in the Inbox holding space");
    out.push(`${holding.length} file${holding.length === 1 ? "" : "s"} saved but not filed yet. After this task, offer to process them with persona-process-notes.`);
    for (const f of holding.slice(-5).reverse()) out.push(`- ${f.filename} (id ${f.id})${f.suggestion ? `: suggested ${f.suggestion.destination}` : ""}`);
  }
  return out;
}
