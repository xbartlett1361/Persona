// The Chrome extension as a zip, with this Persona's address filled in: the
// popup starts with it, and it's the only site the extension may talk to.
import { zipSync, strToU8 } from "fflate";
import { EXTENSION_FILES, EXTENSION_VERSION } from "./extension-files.generated";

export { EXTENSION_VERSION };
export const EXTENSION_FOLDER = "persona-extension";

// Chrome match patterns ignore the port, so "http://localhost/*" covers localhost:3000.
export function hostPattern(origin: string) {
  const u = new URL(origin);
  return `${u.protocol}//${u.hostname}/*`;
}

// The Chrome Web Store wants manifest.json at the zip's root, and nothing that isn't the extension.
const NOT_FOR_STORE = new Set(["README.md", "lib.d.ts"]);

export function extensionFiles(origin: string, opts: { store?: boolean } = {}): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const [path, f] of Object.entries(EXTENSION_FILES)) {
    if (opts.store && NOT_FOR_STORE.has(path)) continue;
    let text = f.text;
    if (path === "manifest.json" && text) {
      const m = JSON.parse(text);
      m.host_permissions = [hostPattern(origin)];
      text = JSON.stringify(m, null, 2) + "\n";
    }
    if (path === "config.js" && text) {
      text = text.replace(/export const DEFAULT_ADDRESS = ".*";/, `export const DEFAULT_ADDRESS = ${JSON.stringify(new URL(origin).origin)};`);
    }
    out[opts.store ? path : `${EXTENSION_FOLDER}/${path}`] = text !== undefined ? strToU8(text) : Uint8Array.from(Buffer.from(f.b64 ?? "", "base64"));
  }
  return out;
}

export function extensionZip(origin: string, opts: { store?: boolean } = {}): Uint8Array {
  return zipSync(extensionFiles(origin, opts), { level: 6 });
}
