// Types for lib.js (used by the repo's tests; not part of the extension).
export type Page =
  | { app: "gmail"; url: string; subject: string; sender: string }
  | { app: "linkedin" | "web"; url: string; title: string; selection: string };
export type Payload = { text: string; source_url?: string; source_title?: string; app: "gmail" | "linkedin" | "web" };
export type SendResult = { ok: boolean; message: string; status?: number; id?: string; user?: string };
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;

export const MAX_TEXT: number;
export const TIMEOUT_MS: number;
export const HISTORY: number;
export const NOT_SET_UP: string;
export function appLabel(app: string): string;
export function normalizeAddress(input: unknown): { address?: string; trimmed?: boolean; error?: string };
export function checkKey(input: unknown): { key?: string; error?: string };
export function appFromUrl(url: string): "gmail" | "linkedin" | "web";
export function grabPage(): Page;
export function pageFromTab(tab: { url?: string; title?: string }): Page;
export function buildPayload(page: Page | undefined, extra?: { selectionText?: string }): { payload?: Payload; error?: string };
export function sendCapture(settings: { address?: string; key?: string }, body: unknown, fetchImpl?: FetchLike, timeoutMs?: number, path?: string): Promise<SendResult>;
export function gmailView(url: string | undefined): "" | "sent" | "compose" | "mail";
export function grabSentEmail(): { subject?: string; to?: string[]; text: string };
export function grabDraft(): { subject?: string; text: string };
export function showMisses(misses: { title: string; why?: string }[], title: string): void;
export function todayKey(d?: Date): string;
export function pushHistory<T>(list: T[] | undefined, entry: T): T[];
export function preview(text: string, max?: number): string;
export function ago(iso: string, now?: number): string;
export function showToast(text: string, ok: boolean): void;

export type Link = { kind: "github" | "gdoc" | "gslides" | "gsheet" | "file"; fileUrl: string; textUrl?: string; filename?: string; permission?: string };
export type DownloadItemLike = { id?: number; filename?: string; url?: string; finalUrl?: string; mime?: string; state?: string; byExtensionId?: string };
export type Prompt = { kind: "refetch" | "manual"; name: string; url: string; title: string; message: string; buttons: string[] };
export type FileResult = { ok: boolean; message: string; status?: number; id?: string; tooBig?: boolean; [k: string]: unknown };
export type FileFetchLike = (url: string, init: RequestInit) => Promise<Response>;
export const MAX_UPLOAD: number;
export const DOWNLOAD_MODES: string[];
export const DEFAULT_DOWNLOAD_MODE: string;
export const DRAG_INSTEAD: string;
export const SCREENSHOT_WARNING: string;
export const PLACES: { id: string; label: string }[];
export function sizeLabel(n: number): string;
export function baseName(path: unknown): string;
export function resolveLink(url: string): Link;
export function pageIsFile(url: string): boolean;
export function nameFromTitle(title: unknown, ext?: string): string;
export function screenshotName(title: unknown, d?: Date): string;
export function downloadPrompt(item: DownloadItemLike | undefined, mode?: string, ownId?: string): Prompt | null;
export function fetchFile(url: string, opts?: { credentials?: RequestCredentials; fetchImpl?: FileFetchLike; timeoutMs?: number; max?: number }):
  Promise<{ ok: true; blob: Blob; mime: string; filename: string; url: string } | { ok: false; message: string; blocked?: boolean; status?: number }>;
export function hostOf(url: string): string;
export function filenameFromHeaders(disposition: string | null | undefined, url: string, mime?: string): string;
export function uploadFile(settings: { address?: string; key?: string }, f: { blob: Blob; filename: string; note?: string; destination?: string; source?: string; source_url?: string; text?: string }, fetchImpl?: FileFetchLike, timeoutMs?: number): Promise<FileResult>;
export function saveByUrl(settings: { address?: string; key?: string }, f: { url: string; filename?: string; note?: string; destination?: string; source?: string; source_url?: string }, fetchImpl?: FileFetchLike, timeoutMs?: number): Promise<FileResult>;
export function readablePage(): { title: string; url: string; text: string };
export function pickRegion(warning: string): Promise<{ x: number; y: number; w: number; h: number; dpr: number } | "full" | null>;
