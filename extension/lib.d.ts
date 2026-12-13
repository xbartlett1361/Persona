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
export function sendCapture(settings: { address?: string; key?: string }, body: unknown, fetchImpl?: FetchLike, timeoutMs?: number): Promise<SendResult>;
export function todayKey(d?: Date): string;
export function pushHistory<T>(list: T[] | undefined, entry: T): T[];
export function preview(text: string, max?: number): string;
export function ago(iso: string, now?: number): string;
export function showToast(text: string, ok: boolean): void;
