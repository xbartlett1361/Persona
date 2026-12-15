// Saving, versioning, moving and deleting files. Every save path ends here:
// the vault, the capture endpoint (extension, Mac, iPhone), the chat save box,
// save_text_file and email-in.
import type { Destination, FileRecord, FileSource, Workspace } from "./types";
import { loadWorkspace, putFile, deleteFileRecord, putFileText, getFileText, logError, dropThumb } from "./repo";
import { putBlob, getBlob, delBlobs, MAX_FILE_BYTES, TOO_BIG } from "./blobstore";
import { shrinkImage } from "./shrink";
import { textTwin, kindOf, mimeOf, EXCERPT } from "./twin";
import { classifyFile, AUTO_THRESHOLD, shortPlace, GENERIC_NAME, screenshotName, extOf, type Choice, type Verdict, TEAM_INBOX } from "./files-shared";
import { createHash } from "node:crypto";
import { currentId, inWorkspace } from "./scope";
import { newId, now } from "./util";
import { hasKey, llm } from "./llm";

export const FILE_SOURCES: FileSource[] = [
  "extension-link", "extension-page", "extension-download", "extension-screenshot", "chat-card", "chat-text",
  "mac-finder", "mac-downloads", "ios-share", "email-in", "vault-upload",
];
export const sourceOf = (s: unknown, fallback: FileSource): FileSource => (FILE_SOURCES.includes(s as FileSource) ? (s as FileSource) : fallback);
export const SCREENSHOT_DAYS = 30;

export type SaveInput = {
  filename: string;
  mime?: string | null;
  bytes: Uint8Array;
  owner: string;
  source: FileSource;
  source_url?: string;
  note?: string;
  destination?: Choice; // undefined = auto
  key?: string; // capture-key fingerprint
  text?: string; // a text twin the sender already has (a page's readable text for its screenshot)
  stored?: string; // already in blob storage (big uploads go from the browser straight to Vercel Blob)
};
export type SaveResult = { file: FileRecord; message: string; newVersion: boolean };

const cleanName = (s: string) => s.replace(/[\u0000-\u001f\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || "untitled";
const cleanUrl = (s?: string) => (s && /^https?:\/\//i.test(s.trim()) ? s.trim().slice(0, 2000) : undefined);
const cleanNote = (s?: string) => s?.trim().slice(0, 2000) || undefined;

// Optional: ask Claude where a file goes (Settings: "Classify files with the
// Anthropic API on save"). Only for files the rules weren't sure about.
async function aiVerdict(ws: Workspace, f: { filename: string; text: string; note?: string }, rules: Verdict): Promise<Verdict> {
  const l = llm();
  if (!l.fileDestination) return rules;
  try {
    const v = await l.fileDestination({ filename: f.filename, note: f.note, text: f.text.slice(0, 12_000), accounts: ws.accounts.map((a) => ({ slug: a.slug, name: a.name })) });
    const dest = v.destination as Destination;
    const ok = ["inbox", "me", "playbook", "best", "design"].includes(dest) || (dest.startsWith("account:") && ws.accounts.some((a) => `account:${a.slug}` === dest));
    if (!ok) return rules;
    return { destination: dest, confidence: Math.max(0, Math.min(1, v.confidence)), reason: `Claude: ${v.reason}`, role: v.role, best_candidate: v.best_candidate || undefined };
  } catch (e) {
    await logError("files ai-filing", e instanceof Error ? e.message : String(e));
    return rules;
  }
}

// Where a new file lands, from the sender's choice and the rules' verdict.
function place(choice: Choice | undefined, v: Verdict, by: "rules" | "ai"): Pick<FileRecord, "destination" | "status" | "suggestion" | "auto" | "role" | "best_candidate"> {
  const suggestion = v.destination === "inbox" ? undefined : { destination: v.destination, reason: v.reason, confidence: v.confidence, role: v.role, best_candidate: v.best_candidate };
  if (!choice || choice === "auto") {
    if (v.destination !== "inbox" && v.confidence >= AUTO_THRESHOLD) {
      return { destination: v.destination, status: "filed", auto: { confidence: v.confidence, reason: v.reason, by }, role: v.role, best_candidate: v.best_candidate };
    }
    return { destination: "inbox", status: "holding", suggestion };
  }
  if (choice === "inbox") return { destination: "inbox", status: "holding", suggestion };
  const sameAccount = choice.startsWith("account:") && v.destination === choice;
  return {
    destination: choice, status: "filed",
    role: choice.startsWith("account:") ? (sameAccount ? v.role : undefined) ?? "deliverable" : undefined,
    best_candidate: choice.startsWith("account:") && sameAccount ? v.best_candidate : undefined,
  };
}

// The one-line answer a phone notification or the vault shows: at most 12 words,
// never storage talk or version numbers.
export function message(ws: Pick<Workspace, "accounts">, f: FileRecord, already = false): string {
  // A named document saved again: say so, in two words. Screenshots never version.
  const v = !already && f.version > 1 ? ` Version ${f.version}.` : "";
  if (already) return f.status === "holding" ? "Already in Inbox ✓" : `Already in ${shortPlace(ws, f.destination)} ✓`;
  if (f.status === "holding") return `Saved to Inbox ✓${f.suggestion ? ` Suggested: ${shortPlace(ws, f.suggestion.destination)}.` : ""}${v}`;
  return `Filed to ${shortPlace(ws, f.destination)} ✓${v}`;
}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const TZ = () => process.env.PERSONA_TIMEZONE?.trim() || "America/New_York";

export async function saveFile(input: SaveInput): Promise<SaveResult> {
  if (!input.bytes.byteLength) throw new Error("the file is empty");
  if (input.bytes.byteLength > MAX_FILE_BYTES) throw new Error(TOO_BIG(input.bytes.byteLength));
  // Big images are shrunk before they're stored (unless the browser already stored them).
  const small = input.stored ? undefined : await shrinkImage(input.bytes, mimeOf(cleanName(input.filename), input.mime), cleanName(input.filename));
  if (small?.shrunk) input = { ...input, bytes: small.bytes, mime: small.mime, filename: small.filename };
  const size = input.bytes.byteLength;
  const hash = sha(input.bytes);
  // Screenshots and phone photos all arrive as "Image.png": give each its own name and never version them.
  const generic = input.source === "ios-share" || GENERIC_NAME.test(cleanName(input.filename));
  const filename = generic && kindOf(cleanName(input.filename), input.mime ?? "") === "image"
    ? cleanName(screenshotName(input.note, extOf(cleanName(input.filename)) || "jpg", new Date(), TZ()))
    : cleanName(input.filename);
  const mime = mimeOf(filename, input.mime);
  const source_url = cleanUrl(input.source_url);
  const note = cleanNote(input.note);
  const ws = await loadWorkspace();
  const workspace = await currentId();

  const twin = input.text !== undefined ? { text: input.text.slice(0, 200_000) } : await textTwin(filename, mime, input.bytes);
  const image = kindOf(filename, mime) === "image";
  let verdict = classifyFile(ws, { filename, text: twin.text, note, source_url, image });
  let by: "rules" | "ai" = "rules";
  if ((!input.destination || input.destination === "auto") && verdict.confidence < AUTO_THRESHOLD && !image && ws.config.aiFiling !== false && hasKey()) {
    verdict = await aiVerdict(ws, { filename, text: twin.text, note }, verdict);
    by = "ai";
  }
  const where = place(input.destination, verdict, by);

  // The same bytes again: nothing new to save.
  const files = ws.files ?? [];
  const same = files.find((f) => f.hash === hash);
  if (same && !input.stored) return { file: same, message: message(ws, same, true), newVersion: false };

  // Same source URL or filename, same place → a new version, not a duplicate.
  // (Never for screenshots and phone shares: those are always new files.)
  const sameName = (f: FileRecord) => f.filename.toLowerCase() === filename.toLowerCase();
  const sameUrl = (f: FileRecord) => !!source_url && f.source_url === source_url;
  const explicit = input.destination && input.destination !== "auto";
  const existing = generic ? undefined : explicit
    ? files.find((f) => (sameUrl(f) || sameName(f)) && (input.destination === "inbox" ? f.status === "holding" : f.destination === input.destination && f.status === "filed"))
    : files.find(sameUrl) ?? files.find((f) => sameName(f) && (f.status === where.status && f.destination === where.destination));

  const at = now();
  if (existing) {
    const version = existing.version + 1;
    const blob = input.stored ?? await putBlob(workspace, existing.id, version, filename, input.bytes, mime);
    const old = { version: existing.version, blob: existing.blob, size: existing.size, mime: existing.mime, filename: existing.filename, created_at: existing.updated_at || existing.created_at, note: existing.note };
    const next: FileRecord = {
      ...existing, filename, mime, size, blob, version, versions: [...existing.versions, old],
      text_chars: twin.text.length, excerpt: twin.text.slice(0, EXCERPT) || undefined,
      note: note ?? existing.note, source_url: source_url ?? existing.source_url, updated_at: at, thumb: undefined, hash,
    };
    await dropThumb(next.id); // page 1 may have changed: the vault draws it again
    await putFileText(next.id, twin.text);
    await putFile(next);
    return { file: next, message: message(ws, next), newVersion: true };
  }

  const id = newId("f-");
  const blob = input.stored ?? await putBlob(workspace, id, 1, filename, input.bytes, mime);
  const file: FileRecord = {
    id, workspace, owner: input.owner, filename, mime, size, blob,
    text_chars: twin.text.length, excerpt: twin.text.slice(0, EXCERPT) || undefined,
    source: input.source, source_url, note, ...where,
    version: 1, versions: [], key: input.key, hash, created_at: at, updated_at: at,
  };
  try {
    await putFileText(id, twin.text);
    await putFile(file);
  } catch (e) {
    await delBlobs([blob]).catch(() => {});
    throw e;
  }
  return { file, message: message(ws, file), newVersion: false };
}

async function find(id: string): Promise<{ ws: Workspace; f: FileRecord }> {
  const ws = await loadWorkspace();
  const f = ws.files?.find((x) => x.id === id);
  if (!f) throw new Error("that file no longer exists");
  return { ws, f };
}

function validDestination(ws: Workspace, d: Destination) {
  if (d.startsWith("account:") && !ws.accounts.some((a) => `account:${a.slug}` === d)) throw new Error("that account no longer exists");
  if (!d.startsWith("account:") && !["inbox", "me", "playbook", "best", "design"].includes(d)) throw new Error(`"${d}" isn't a place in the vault`);
}

// "Move to…" (and Change). Moving to the Inbox puts it back in Inbox.
export async function moveFile(id: string, destination: Destination, opts: { role?: "deliverable" | "research"; summary?: string; by?: string } = {}): Promise<FileRecord> {
  const { ws, f } = await find(id);
  validDestination(ws, destination);
  const text = destination === "inbox" ? await getFileText(id) : "";
  const v = destination === "inbox" ? classifyFile(ws, { filename: f.filename, text, note: f.note, source_url: f.source_url, image: kindOf(f.filename, f.mime) === "image" }) : undefined;
  const next: FileRecord = destination === "inbox"
    ? { ...f, destination, status: "holding", auto: undefined, role: undefined, suggestion: v && v.destination !== "inbox" ? { destination: v.destination, reason: v.reason, confidence: v.confidence, role: v.role, best_candidate: v.best_candidate } : undefined }
    : {
      ...f, destination, status: "filed", auto: undefined, suggestion: undefined,
      role: destination.startsWith("account:") ? opts.role ?? f.role ?? f.suggestion?.role ?? "deliverable" : undefined,
      best_candidate: destination.startsWith("account:") ? f.best_candidate ?? f.suggestion?.best_candidate : undefined,
    };
  if (opts.summary?.trim()) next.summary = opts.summary.trim().slice(0, 600);
  // Filed under "Me" by someone: it's theirs, so it shows under their You → Files.
  if (destination === "me" && opts.by && (f.owner === TEAM_INBOX || f.status === "holding")) next.owner = opts.by;
  await putFile(next);
  return next;
}

export async function acceptSuggestion(id: string, by?: string): Promise<FileRecord> {
  const { f } = await find(id);
  if (!f.suggestion) throw new Error("this file has no suggestion: pick a place with Change");
  return moveFile(id, f.suggestion.destination, { role: f.suggestion.role, by });
}

// "Auto-filed · Undo": back to Inbox, with where it was as the suggestion.
export async function undoAutoFile(id: string): Promise<FileRecord> {
  const { f } = await find(id);
  if (!f.auto) throw new Error("this file wasn't filed automatically");
  const next: FileRecord = { ...f, status: "holding", suggestion: { destination: f.destination, reason: f.auto.reason, confidence: f.auto.confidence, role: f.role, best_candidate: f.best_candidate }, destination: "inbox", auto: undefined };
  await putFile(next);
  return next;
}

export async function updateFile(id: string, patch: { note?: string; best_candidate?: boolean; pinned?: boolean; summary?: string; role?: "deliverable" | "research"; filename?: string }): Promise<FileRecord> {
  const { f } = await find(id);
  const next: FileRecord = {
    ...f,
    note: patch.note === undefined ? f.note : cleanNote(patch.note),
    best_candidate: patch.best_candidate === undefined ? f.best_candidate : patch.best_candidate || undefined,
    pinned: patch.pinned === undefined ? f.pinned : patch.pinned || undefined,
    summary: patch.summary === undefined ? f.summary : patch.summary.trim().slice(0, 600) || undefined,
    role: patch.role ?? f.role,
    filename: patch.filename?.trim() ? cleanName(patch.filename) : f.filename,
  };
  await putFile(next);
  return next;
}

export async function deleteFile(id: string) {
  const { f } = await find(id);
  await delBlobs([f.blob, ...f.versions.map((v) => v.blob)]);
  await deleteFileRecord(id);
}

export async function fileBytes(id: string, version?: number): Promise<{ bytes: Uint8Array; mime: string; filename: string }> {
  const { f } = await find(id);
  const v = version && version !== f.version ? f.versions.find((x) => x.version === version) : undefined;
  if (version && version !== f.version && !v) throw new Error(`there's no version ${version} of this file`);
  const ref = v?.blob ?? f.blob;
  return { bytes: await getBlob(ref), mime: v?.mime ?? f.mime, filename: v?.filename ?? f.filename };
}

export async function fileText(id: string): Promise<{ file: FileRecord; text: string }> {
  const { f } = await find(id);
  return { file: f, text: await getFileText(id) };
}

// Screenshots: deleted 30 days after capture unless pinned. Daily (cron).
export async function purgeOldScreenshots(workspaceIds: string[], at = Date.now()): Promise<number> {
  let n = 0;
  for (const w of workspaceIds) {
    await inWorkspace(w, async () => {
      const ws = await loadWorkspace();
      for (const f of ws.files ?? []) {
        if (f.source === "extension-screenshot" && !f.pinned && Date.parse(f.created_at) < at - SCREENSHOT_DAYS * 86_400_000) {
          await deleteFile(f.id).catch(() => {});
          n++;
        }
      }
    });
  }
  return n;
}
