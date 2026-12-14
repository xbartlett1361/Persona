// Fetch a public file by URL for a save ("Save link to Persona", a download
// Persona is asked to save). Used when the browser couldn't fetch it itself,
// so public files need no extra Chrome permission.
// Only public http(s) addresses: no localhost, private networks or cloud
// metadata, checked again on every redirect.
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { MAX_FILE_BYTES } from "./files-shared";
import { mb } from "./blobstore";
import { resolveLink, filenameFromHeaders } from "../extension/lib.js";

export type Fetched = { bytes: Uint8Array; mime: string; filename: string; url: string; text?: string };
type Lookup = (host: string) => Promise<{ address: string }[]>;
type Deps = { fetchImpl?: typeof fetch; lookup?: Lookup; timeoutMs?: number; maxBytes?: number };

const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

export function privateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^::ffff:/, "");
  if (isIP(v) === 4) {
    const [a, b] = v.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
}

async function checkHost(u: URL, lookup: Lookup) {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("only web addresses (http or https) can be fetched");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("that address uses an unusual port, so Persona won't fetch it");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new Error("that's a private address, so Persona won't fetch it");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host).catch(() => {
    throw new Error(`couldn't find ${host}`);
  });
  if (!addrs.length || addrs.some((a) => privateAddress(a.address))) throw new Error("that's a private address, so Persona won't fetch it");
}

export const filenameFrom = filenameFromHeaders;

async function getOnce(url: string, d: Required<Deps>): Promise<Fetched> {
  let current = new URL(url);
  for (let hop = 0; hop < 6; hop++) {
    await checkHost(current, d.lookup);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), d.timeoutMs);
    let res: Response;
    try {
      res = await d.fetchImpl(current.toString(), { redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": "Persona file saver", Accept: "*/*" } });
    } catch {
      clearTimeout(timer);
      throw new Error(ctrl.signal.aborted ? `${current.hostname} didn't answer within ${Math.round(d.timeoutMs / 1000)} seconds` : `couldn't reach ${current.hostname}`);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      clearTimeout(timer);
      current = new URL(res.headers.get("location")!, current);
      continue;
    }
    try {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        throw new Error(`${current.hostname} answered ${res.status}: it may need you to be signed in. Download the file and drag it into the vault`);
      }
      if (!res.ok) throw new Error(`${current.hostname} answered ${res.status}`);
      const len = Number(res.headers.get("content-length") ?? 0);
      if (len > d.maxBytes) throw new Error(`the file is ${mb(len)}; the limit is ${mb(d.maxBytes)}`);
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = res.body?.getReader();
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > d.maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`the file is over ${mb(d.maxBytes)}, the limit`);
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
      const mime = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim();
      if (/text\/html/.test(mime) && /google\.com$/.test(current.hostname)) {
        throw new Error("Google asked for a sign-in, so this document isn't public. Save it from Chrome (Persona asks for permission to read Google Docs once)");
      }
      return { bytes, mime, url: current.toString(), filename: filenameFrom(res.headers.get("content-disposition"), current.toString(), mime) };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("too many redirects");
}

// GitHub file pages become the raw file; Google Docs become a PDF plus its text.
export async function fetchUrl(url: string, deps: Deps = {}): Promise<Fetched> {
  const d: Required<Deps> = { fetchImpl: deps.fetchImpl ?? fetch, lookup: deps.lookup ?? defaultLookup, timeoutMs: deps.timeoutMs ?? 20_000, maxBytes: deps.maxBytes ?? MAX_FILE_BYTES };
  let link;
  try {
    link = resolveLink(url);
  } catch {
    throw new Error("that isn't a web address");
  }
  const got = await getOnce(link.fileUrl, d);
  if (link.filename) got.filename = link.filename;
  if (link.textUrl) {
    const t = await getOnce(link.textUrl, d).catch(() => undefined);
    if (t) got.text = new TextDecoder().decode(t.bytes);
  }
  return got;
}

// Tests swap this to avoid the network.
let impl = fetchUrl;
export const urlFetcher = () => impl;
export function setUrlFetcher(f: typeof fetchUrl) {
  impl = f;
}
