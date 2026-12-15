// Files: destinations and the auto-filing rules. No storage access, so the
// vault page, the server and tests all share it.
//
// Rules run first (free and instant). A file is filed automatically only when
// a rule is confident; otherwise it waits in Inbox with a suggested
// destination and one-tap ✓ / Move. Never regroup silently.
import type { Account, Destination, FileRecord, Workspace } from "./types";

export const AUTO_THRESHOLD = 0.7;
export const MAX_FILE_BYTES = 25 * 1024 * 1024; // the product limit
export const MAX_DIRECT_BYTES = 4_400_000; // one request to a Vercel function carries at most 4.5 MB

export type Kind = "pdf" | "docx" | "pptx" | "text" | "html" | "image" | "other";
const TEXT_EXT = new Set(["md", "markdown", "txt", "csv", "tsv", "json", "yaml", "yml", "js", "ts", "tsx", "jsx", "css", "py", "sql", "xml", "eml"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "svg"]);
export const extOf = (filename: string) => (filename.toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1] ?? "");
export function kindOf(filename: string, mime = ""): Kind {
  const ext = extOf(filename);
  const m = mime.toLowerCase();
  if (ext === "pdf" || m === "application/pdf") return "pdf";
  if (ext === "docx" || m.includes("wordprocessingml")) return "docx";
  if (ext === "pptx" || m.includes("presentationml")) return "pptx";
  if (ext === "html" || ext === "htm" || m.startsWith("text/html")) return "html";
  if (IMAGE_EXT.has(ext) || m.startsWith("image/")) return "image";
  if (TEXT_EXT.has(ext) || m.startsWith("text/") || m === "application/json") return "text";
  return "other";
}

export type Choice = Destination | "auto";

// Files from someone Persona doesn't know (an email from an unknown sender)
// belong to the team inbox: everyone can see and file them while they wait.
export const TEAM_INBOX = "inbox";
export const canHandle = (f: { owner: string }, user: string) => f.owner === user || f.owner === TEAM_INBOX;

export const FIXED: { id: Exclude<Destination, `account:${string}`> | "auto"; label: string; hint: string }[] = [
  { id: "auto", label: "Auto", hint: "Persona files it when it's sure; otherwise it waits in the Inbox with a suggestion" },
  { id: "inbox", label: "Inbox", hint: "Hold it for later: say \"Process my notes\" in Claude" },
  { id: "me", label: "Me", hint: "Your own files" },
  { id: "playbook", label: "Team playbook", hint: "Guides, SOPs, systems and prompts the team works from" },
  { id: "best", label: "Team best work", hint: "Work the team should match" },
  { id: "design", label: "Design", hint: "Style reference (DESIGN.md, brand guides): loads for PDF, deck and UI tasks" },
];

export function destinationLabel(ws: Pick<Workspace, "accounts">, d: Choice | undefined, viewerName = "Me"): string {
  if (!d || d === "auto") return "Auto";
  if (d.startsWith("account:")) {
    const slug = d.slice(8);
    return `${ws.accounts.find((a) => a.slug === slug)?.name ?? slug} → Files`;
  }
  if (d === "me") return viewerName === "Me" ? "Me" : `${viewerName} (Me)`;
  return FIXED.find((f) => f.id === d)?.label ?? d;
}

// Where in the vault a file shows (for messages like "filed in Sparcle → Brief").
export function placeLabel(ws: Pick<Workspace, "accounts">, f: Pick<FileRecord, "destination" | "role" | "status">): string {
  if (f.status === "holding") return "Inbox";
  if (f.destination.startsWith("account:")) {
    const name = ws.accounts.find((a) => a.slug === f.destination.slice(8))?.name ?? f.destination.slice(8);
    return `${name} → ${f.role === "research" ? "Brief" : "Files"}`;
  }
  return { me: "You → My files", playbook: "Team → Files → Playbook", best: "Team → Files → Best work", design: "Team → Files → Design", inbox: "Inbox" }[f.destination as string] ?? f.destination;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Names to look for: "Acme Inc." also matches "Acme". Short names (< 3 letters) never match by content.
function namesOf(a: Account): string[] {
  const base = a.name.replace(/\b(inc|llc|ltd|co|corp|gmbh|plc)\.?$/i, "").trim();
  return [...new Set([a.name, base, a.slug.replace(/-/g, " ")])].filter((n) => n.length >= 3);
}
const hits = (text: string, name: string) => (norm(text).match(new RegExp(`(^|[^a-z0-9])${esc(norm(name))}($|[^a-z0-9])`, "g")) ?? []).length;

// Text a person or the AI typed ("Sparcle", "to: team best work", "design") → a destination.
export function parseDestination(ws: Pick<Workspace, "accounts">, raw: unknown): Choice | undefined {
  if (typeof raw !== "string") return undefined;
  const t = norm(raw).replace(/^(to|for|file (it )?(in|to|under)|destination)\s*:?\s*/, "").trim().replace(/[.!]$/, "");
  if (!t) return undefined;
  if (t.startsWith("account:")) {
    const slug = t.slice(8).trim();
    return ws.accounts.some((a) => a.slug === slug) ? (`account:${slug}` as Destination) : undefined;
  }
  if (/^(auto|automatic)$/.test(t)) return "auto";
  if (/^(inbox|holding|later)$/.test(t)) return "inbox";
  if (/^(me|mine|my files|personal|private)$/.test(t)) return "me";
  if (/^(team )?(playbook|sops?|guides?)$/.test(t)) return "playbook";
  if (/^(team )?best( work)?$/.test(t)) return "best";
  if (/^(team )?(design|style|brand)( reference| guide)?$/.test(t)) return "design";
  const exact = ws.accounts.find((a) => namesOf(a).some((n) => norm(n) === t) || a.slug === t);
  if (exact) return `account:${exact.slug}`;
  const partial = ws.accounts.filter((a) => namesOf(a).some((n) => norm(n).startsWith(t) || t.startsWith(norm(n))));
  return partial.length === 1 ? `account:${partial[0].slug}` : undefined;
}

// The place in a notification: a few words ("My files", "Sparcle").
export function shortPlace(ws: Pick<Workspace, "accounts">, d: Destination): string {
  if (d.startsWith("account:")) {
    const name = ws.accounts.find((a) => a.slug === d.slice(8))?.name ?? d.slice(8);
    return name.split(/\s+/).slice(0, 4).join(" ");
  }
  return { me: "My files", playbook: "Playbook", best: "Best work", design: "Design", inbox: "Inbox" }[d as string] ?? d;
}

// Names every phone and screenshot tool reuses ("Image.png", "IMG_0042.JPG",
// "Screenshot 2026-12-15 at 01.07.png"): never a new version of an older file.
export const GENERIC_NAME = /^(image|img[_\s-]?\d*|photo|screenshot|screen shot|capture)\b[^/]*\.(png|jpe?g|heic|gif|webp)$/i;

// A readable name for a screenshot: the note's first 5 words, else "Screenshot Dec 15, 1:07 AM".
export function screenshotName(note: string | undefined, ext: string, at = new Date(), timeZone = "America/New_York"): string {
  const words = (note ?? "").replace(/^\s*to\s*:.*$/gim, "").replace(/[^\p{L}\p{N}'&\s-]+/gu, " ").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.length) return `${words.join(" ")}.${ext}`;
  const when = at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
  return `Screenshot ${when.replace(/\u202f/g, " ")}.${ext}`;
}

// "to: Sparcle" on its own line (email-in, notes).
export function destinationLine(text: string): string | undefined {
  return text.match(/^\s*to\s*:\s*(.+?)\s*$/im)?.[1];
}

export type Verdict = {
  destination: Destination;
  confidence: number; // 0-1
  reason: string;
  role?: "deliverable" | "research";
  best_candidate?: boolean;
};

const DESIGN_NAME = /(^|[\/_\-. ])(design(\.md|[-_ ]?system|[-_ ]?tokens|[-_ ]?guide(lines)?)|style[-_ ]?guide|brand[-_ ]?(guide(lines)?|book|book))([\/_\-. ]|$)/i;
const DESIGN_TEXT = /^#{1,3}\s*(design (system|tokens|principles)|typography|colou?r palette|brand (guidelines|colours?|colors))\b/im;
const PLAYBOOK = /\b(guide|playbook|sop|standard operating procedure|system|prompts?|process|how[- ]to|checklist|framework|template|runbook|gtm)\b/i;
const DELIVERABLE = /\b(proposals?|plan|deck|one[- ]?pager|pitch|sow|statement of work|case study|leave[- ]?behind)\b/i;
const RESEARCH = /\b(research|brief|notes?|analysis|teardown|competitors?|market|dossier|profile|interview|call notes)\b/i;
const BEST_NOTE = /\b(best|winning|won|great|gold standard|model answer|our strongest)\b/i;

const shortName = (s: string) => s.replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[_\-]+/g, " ");

// The rules. Inputs: what's known when a file arrives.
export function classifyFile(ws: Pick<Workspace, "accounts">, f: { filename: string; text?: string; note?: string; source_url?: string; image?: boolean }): Verdict {
  const name = shortName(f.filename);
  const head = (f.text ?? "").slice(0, 4000);
  const note = f.note ?? "";
  const url = f.source_url ?? "";

  // 1. Design reference.
  if (/(^|\/)design\.md$/i.test(f.filename) || /\/design\.md(\?|$)/i.test(url)) {
    return { destination: "design", confidence: 0.97, reason: "it's a DESIGN.md file" };
  }
  if (DESIGN_NAME.test(` ${f.filename} `) || DESIGN_NAME.test(` ${note} `)) return { destination: "design", confidence: 0.85, reason: "its name says it's a design system or style guide" };

  // 2. An account it names.
  const scored = ws.accounts
    .map((a) => {
      const ns = namesOf(a);
      const inName = ns.some((n) => hits(`${name} ${url}`, n) > 0);
      const inNote = ns.some((n) => hits(note, n) > 0);
      const inText = Math.max(0, ...ns.map((n) => (n.length >= 4 ? hits(head, n) : 0)));
      const score = inName || inNote ? 0.9 : inText >= 2 ? 0.75 : inText === 1 ? 0.55 : 0;
      return { a, score, why: inName ? "its name" : inNote ? "your note" : `the text (${inText} mention${inText === 1 ? "" : "s"})` };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score);
  const deliverable = DELIVERABLE.test(name) || DELIVERABLE.test(note) || /^#{1,2}\s.*\b(proposal|plan)\b/im.test(head);
  const research = !deliverable && (RESEARCH.test(name) || RESEARCH.test(note));
  if (scored.length) {
    const top = scored[0];
    const tie = scored.length > 1 && scored[1].score >= top.score;
    const confidence = tie ? Math.min(top.score, 0.6) : top.score;
    return {
      destination: `account:${top.a.slug}`, confidence,
      reason: tie ? `it mentions more than one account (${scored.slice(0, 3).map((s) => s.a.name).join(", ")})` : `${top.why} matches ${top.a.name}`,
      role: research ? "research" : "deliverable",
      best_candidate: deliverable || BEST_NOTE.test(note) || undefined,
    };
  }

  // 3. Team best work, when the note says so.
  if (deliverable && BEST_NOTE.test(note)) return { destination: "best", confidence: 0.8, reason: "your note calls it best work", best_candidate: true };

  // 4. Team playbook: guides, SOPs, systems, prompts.
  if (PLAYBOOK.test(name) || PLAYBOOK.test(note)) return { destination: "playbook", confidence: 0.8, reason: "its name says it's a guide, SOP, system or prompt" };
  if (DESIGN_TEXT.test(head)) return { destination: "design", confidence: 0.6, reason: "it reads like a design system" };
  if (/^#{1,2}\s.*\b(guide|playbook|sop|process|system|prompts?)\b/im.test(head)) return { destination: "playbook", confidence: 0.6, reason: "its heading reads like a guide or playbook" };

  // 5. A deliverable with no account: probably best work.
  if (deliverable) return { destination: "best", confidence: 0.5, reason: "it looks like a deliverable, but no account matches", best_candidate: true };

  // Nothing matched: suggest the person's own files (the safe default), never auto-file.
  if (f.image) return { destination: "me", confidence: 0.2, reason: "an image; your AI looks at it when you process the Inbox" };
  return { destination: "me", confidence: 0.2, reason: "nothing matched an account, the playbook or design, so your own files" };
}
