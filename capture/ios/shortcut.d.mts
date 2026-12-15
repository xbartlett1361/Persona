// Types for shortcut.mjs (plain JS so the build script can run it without a compiler).
export const SHORTCUT_NAME: string;
export const KEY_PATH: string;
export const DEFAULT_SITE: string;
export const NO_KEY: string;
export const INPUT_CLASSES: string[];
export function buildShortcut(site?: string): Record<string, unknown> & { WFWorkflowActions: unknown[] };
export function toPlist(obj: unknown): string;
