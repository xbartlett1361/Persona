// Persona capture: the logic shared by the background worker, the popup and
// the tests. Nothing here touches chrome.* so it can be tested in Node.
//
// What leaves the browser, and only when you trigger a capture:
//   - any page:  the text you selected, the page's address and its title
//   - Gmail:     the open email's subject and sender, never the email itself
// Your vault link (with its secret) is never stored here: only the address.

export const MAX_TEXT = 20000;
export const TIMEOUT_MS = 15000;
export const HISTORY = 5;

export const NOT_SET_UP =
  "Persona isn't set up yet. Click the Persona icon in Chrome's toolbar, paste your capture key and click Save and test.";

const APP_LABEL = { linkedin: "LinkedIn", gmail: "Gmail", web: "Web", file: "File", page: "Page", screenshot: "Screenshot", download: "Download" };
export const appLabel = (app) => APP_LABEL[app] ?? "Web";

// "https://x.vercel.app/vault/SECRET?tab=…" -> "https://x.vercel.app".
// Everything after the address is dropped, so a pasted vault link's secret is never kept.
export function normalizeAddress(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return { error: "Paste your Persona address. It's on the capture page and starts with https://" };
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { error: "That isn't a web address. Copy the Persona address from the capture page." };
  }
  const local = u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (u.protocol !== "https:" && !local) return { error: "The Persona address must start with https://" };
  return { address: u.origin, trimmed: u.pathname !== "/" || !!u.search || !!u.hash };
}

export function checkKey(input) {
  const key = String(input ?? "").trim().replace(/^Bearer\s+/i, "");
  if (!key) return { error: "Paste your capture key. It starts with pcap_." };
  if (!/^pcap_[A-Za-z0-9_-]{20,64}$/.test(key)) {
    return { error: "That isn't a capture key (they start with pcap_). Make one in the Persona vault → You → Capture keys." };
  }
  return { key };
}

export function appFromUrl(url) {
  let host = "";
  try { host = new URL(url).hostname; } catch { /* not a web page */ }
  if (host === "mail.google.com") return "gmail";
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) return "linkedin";
  return "web";
}

// Runs inside the page, only when you trigger a capture (Chrome serialises
// this function, so it must not use anything from outside it).
export function grabPage() {
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const host = location.hostname;
  const url = location.href;

  if (host === "mail.google.com") {
    // Gmail: the open email's subject and sender only. The message text,
    // the rest of the thread and any selection are never read.
    const subject = clean(document.querySelector("h2.hP, h2[data-thread-perm-id]")?.textContent);
    const me = (document.title.match(/ - ([^\s@]+@[^\s]+) - /) || [])[1];
    const people = Array.from(document.querySelectorAll("span.gD[email]")).map((el) => ({
      name: clean(el.getAttribute("name") || el.textContent),
      email: clean(el.getAttribute("email")),
    }));
    const from = people.filter((p) => !me || p.email.toLowerCase() !== me.toLowerCase()).pop() || people.pop();
    const sender = from ? (from.name && from.name !== from.email ? `${from.name} <${from.email}>` : from.email) : "";
    return { app: "gmail", url, subject, sender };
  }

  let selection = "";
  const el = document.activeElement;
  if (el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|search|url|email)$/i.test(el.type || "text")))
      && typeof el.selectionStart === "number" && el.selectionEnd > el.selectionStart) {
    selection = el.value.slice(el.selectionStart, el.selectionEnd);
  }
  if (!selection && typeof window.getSelection === "function") selection = String(window.getSelection() ?? "");
  selection = selection.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  const linkedin = host === "linkedin.com" || host.endsWith(".linkedin.com");
  // LinkedIn puts an unread count in the title: "(3) Jane Doe | LinkedIn".
  const title = clean(document.title).replace(/^\(\d+\+?\)\s*/, "");
  return { app: linkedin ? "linkedin" : "web", url, title, selection };
}

// When Chrome won't let the extension into a page (its own pages, the Web
// Store, some PDFs): what Chrome itself told us about the tab.
export function pageFromTab(tab) {
  const url = tab?.url || "";
  const app = appFromUrl(url);
  if (app === "gmail") return { app, url, subject: "", sender: "" };
  return { app, url, title: String(tab?.title || "").replace(/^\(\d+\+?\)\s*/, "").trim(), selection: "" };
}

// What gets sent. On Gmail, only the subject and sender, whatever else was passed in.
export function buildPayload(page, extra = {}) {
  const url = /^https?:\/\//i.test(page?.url || "") ? page.url : undefined;
  if (page?.app === "gmail") {
    if (!page.subject) {
      return { error: "Not saved: open an email first. On Gmail, Persona saves only the subject and sender, never the email itself." };
    }
    const text = page.sender ? `Email from ${page.sender}: “${page.subject}”` : `Email: “${page.subject}”`;
    return { payload: { text, source_url: url, source_title: page.subject.slice(0, 300), app: "gmail" } };
  }
  const selected = String(page?.selection || extra.selectionText || "").trim();
  const title = String(page?.title || "").trim();
  if (!selected && !title && !url) return { error: "Not saved: select some text first." };
  const text = selected || `Page: ${title || url}`;
  return {
    payload: {
      text: text.slice(0, MAX_TEXT),
      source_url: url,
      source_title: title ? title.slice(0, 300) : undefined,
      app: page?.app === "linkedin" ? "linkedin" : "web",
    },
  };
}

// POST to Persona. Always resolves to {ok, message, ...}: never throws, never silent.
export async function sendCapture(settings, body, fetchImpl = fetch, timeoutMs = TIMEOUT_MS, path = "/api/capture") {
  const address = settings?.address;
  const key = settings?.key;
  if (!address || !key) return { ok: false, message: NOT_SET_UP };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${address}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch {
    return {
      ok: false,
      message: ctrl.signal.aborted
        ? `Not saved: Persona didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Try again.`
        : `Not saved: couldn't reach Persona at ${address}. Check your internet connection and the address in the extension.`,
    };
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not Persona, or not JSON */ }
  if (data && typeof data.message === "string") {
    return { ok: res.ok && data.ok !== false, status: res.status, message: data.message, id: data.id, user: data.user, misses: data.misses, changes: data.changes };
  }
  if (res.status >= 500) return { ok: false, status: res.status, message: `Not saved: Persona had a problem (${res.status}). Try again in a minute.` };
  return {
    ok: false,
    status: res.status,
    message: `Not saved: ${address} doesn't look like a Persona address (it answered ${res.status}). Check the address in the extension.`,
  };
}

export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function pushHistory(list, entry) {
  return [entry, ...(Array.isArray(list) ? list : [])].slice(0, HISTORY);
}

export function preview(text, max = 140) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function ago(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

// Runs inside the page: a small notice in the corner, gone after a few seconds.
export function showToast(text, ok) {
  const ID = "persona-capture-toast";
  document.getElementById(ID)?.remove();
  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; right: 20px; bottom: 20px;";
  const root = host.attachShadow({ mode: "open" });
  const box = document.createElement("div");
  box.setAttribute("role", ok ? "status" : "alert");
  box.textContent = text;
  box.style.cssText = [
    "font: 600 14px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    "color: #fff",
    `background: ${ok ? "#111" : "#b42318"}`,
    `border-left: 5px solid ${ok ? "#10b981" : "#fff"}`,
    "padding: 12px 16px",
    "border-radius: 12px",
    "box-shadow: 0 6px 24px rgba(0,0,0,.25)",
    "max-width: 380px",
    "cursor: pointer",
  ].join(";");
  box.title = "Click to close";
  box.addEventListener("click", () => host.remove());
  root.append(box);
  document.documentElement.append(host);
  setTimeout(() => host.remove(), ok ? 4500 : 9000);
}

// ---------------------------------------------------------------------------
// Files: links, pages, downloads and screenshots go to /api/capture/file.

export const MAX_UPLOAD = 4_400_000; // one request to Persona carries at most this much
export const DOWNLOAD_MODES = ["all", "docs", "off"];
export const DEFAULT_DOWNLOAD_MODE = "docs";
export const DRAG_INSTEAD = "Drag it into the vault or the chat save box.";
export const SCREENSHOT_WARNING = "Screenshots can include private info; drag a box instead of capturing the whole screen.";

// Where a save can go. Accounts are typed (a capture key can't read the vault's account list).
export const PLACES = [
  { id: "auto", label: "Auto" },
  { id: "inbox", label: "Inbox" },
  { id: "me", label: "Me" },
  { id: "playbook", label: "Team playbook" },
  { id: "best", label: "Team best work" },
  { id: "design", label: "Design" },
];

const mb = (n) => (n >= 1_000_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const sizeLabel = mb;

export function baseName(path) {
  return String(path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
}

// A link as the file behind it:
//   GitHub file page  → the raw file (raw.githubusercontent.com)
//   Google Doc/Slides → PDF export, plus a text export as its text twin
//   Google Sheet      → PDF export, plus CSV as its text
//   anything else     → itself
// `permission` is the optional Chrome permission that lets the extension fetch it signed in.
export function resolveLink(url) {
  const u = new URL(String(url));
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("not a web address");
  if (u.hostname === "github.com") {
    const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
    if (m) {
      const path = m[3].split("/").map(decodeURIComponent).map(encodeURIComponent).join("/");
      return {
        kind: "github", fileUrl: `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${path}`,
        filename: decodeURIComponent(m[3].split("/").pop()), permission: "https://raw.githubusercontent.com/*",
      };
    }
  }
  if (u.hostname === "docs.google.com") {
    const m = u.pathname.match(/^\/(document|presentation|spreadsheets)\/d\/([A-Za-z0-9_-]{10,})/);
    if (m) {
      const base = `https://docs.google.com/${m[1]}/d/${m[2]}`;
      const [file, text] = m[1] === "document" ? [`${base}/export?format=pdf`, `${base}/export?format=txt`]
        : m[1] === "presentation" ? [`${base}/export/pdf`, `${base}/export/txt`]
        : [`${base}/export?format=pdf`, `${base}/export?format=csv`];
      return { kind: m[1] === "document" ? "gdoc" : m[1] === "presentation" ? "gslides" : "gsheet", fileUrl: file, textUrl: text, permission: "https://docs.google.com/*" };
    }
  }
  return { kind: "file", fileUrl: u.toString() };
}

// "Save this page": a PDF, a GitHub file or a Google Doc is saved as the file itself.
export function pageIsFile(url) {
  try {
    const link = resolveLink(url);
    if (link.kind !== "file") return true;
    return /\.(pdf|docx|pptx|md|markdown|txt)$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

// Titles like "Plan - Google Docs" or "x.md at main · org/repo" → a file name.
export function nameFromTitle(title, ext) {
  const t = String(title ?? "").replace(/ - Google (Docs|Slides|Sheets)$/, "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  return ext && !t.toLowerCase().endsWith(ext) ? `${t}${ext}` : t;
}

export function screenshotName(title, d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${nameFromTitle(title || "Screenshot")} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.png`;
}

const DOC_EXT = /\.(pdf|docx|md|markdown)$/i;
const DOC_MIME = /^(application\/pdf|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|text\/markdown)$/i;

// What to ask when a download finishes. null = ask nothing.
//   mode: "all" (every download), "docs" (PDF, DOCX, MD: the default), "off"
// http(s) downloads can be fetched again; blob: and data: ones were made by the
// page inside the browser, so the person is told how to save them instead.
export function downloadPrompt(item, mode = DEFAULT_DOWNLOAD_MODE, ownId) {
  if (!item || item.state !== "complete" || mode === "off") return null;
  if (ownId && item.byExtensionId === ownId) return null;
  const name = baseName(item.filename) || baseName(item.finalUrl || item.url) || "the download";
  if (mode !== "all" && !DOC_EXT.test(name) && !DOC_MIME.test(item.mime ?? "")) return null;
  const url = item.finalUrl || item.url || "";
  const refetch = /^https?:\/\//i.test(url);
  if (!refetch) {
    return {
      kind: "manual", name, url,
      title: `Save ${name} to Persona?`,
      message: `This file was made inside the page, so Persona can't fetch it again. ${DRAG_INSTEAD}`,
      buttons: [],
    };
  }
  return { kind: "refetch", name, url, title: `Save ${name} to Persona?`, message: "Save it as is, or add a note and pick where it goes.", buttons: ["Save", "Add note"] };
}

// The extension fetches the file itself (signed in, when it has the site's permission).
// Resolves to {ok, blob, mime, filename} or {ok:false, message, blocked}.
export async function fetchFile(url, { credentials = "omit", fetchImpl = fetch, timeoutMs = 30000, max = 25 * 1024 * 1024 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, { credentials, signal: ctrl.signal, redirect: "follow" });
  } catch {
    clearTimeout(timer);
    // CORS refusals and network errors look the same from here.
    return { ok: false, blocked: !ctrl.signal.aborted, message: ctrl.signal.aborted ? "the site didn't answer in time" : `Chrome couldn't fetch it from ${hostOf(url)}` };
  }
  try {
    if (!res.ok) return { ok: false, status: res.status, blocked: res.status === 401 || res.status === 403, message: `${hostOf(url)} answered ${res.status}` };
    const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (/text\/html/.test(mime) && /google\.com$/.test(hostOf(url))) return { ok: false, blocked: true, message: "Google asked for a sign-in" };
    const blob = await res.blob();
    if (blob.size > max) return { ok: false, message: `it's ${mb(blob.size)}; the limit is ${mb(max)}` };
    return { ok: true, blob, mime: mime || blob.type, filename: filenameFromHeaders(res.headers.get("content-disposition"), res.url || url, mime), url: res.url || url };
  } finally {
    clearTimeout(timer);
  }
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return "that site"; }
}

export function filenameFromHeaders(disposition, url, mime = "") {
  const star = disposition?.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  const plain = disposition?.match(/filename\s*=\s*"?([^";]+)"?/);
  let name = "";
  try { name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : decodeURIComponent(baseName(new URL(url).pathname)); } catch { /* keep */ }
  name = name.trim() || hostOf(url);
  if (!/\.[a-z0-9]{1,5}$/i.test(name)) {
    name += /pdf/.test(mime) ? ".pdf" : /markdown/.test(mime) ? ".md" : /html/.test(mime) ? ".html" : /plain/.test(mime) ? ".txt" : /png/.test(mime) ? ".png" : /jpe?g/.test(mime) ? ".jpg" : "";
  }
  return name;
}

async function post(settings, init, fetchImpl, timeoutMs) {
  const address = settings?.address;
  const key = settings?.key;
  if (!address || !key) return { ok: false, message: NOT_SET_UP };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${address}/api/capture/file`, { method: "POST", ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) }, signal: ctrl.signal });
  } catch {
    return {
      ok: false,
      message: ctrl.signal.aborted
        ? `Not saved: Persona didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Try again.`
        : `Not saved: couldn't reach Persona at ${address}. Check your internet connection and the address in the extension.`,
    };
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not Persona */ }
  if (data && typeof data.message === "string") return { ...data, ok: res.ok && data.ok !== false, status: res.status };
  if (res.status === 413) return { ok: false, status: 413, message: `Not saved: too big to send from Chrome (${mb(MAX_UPLOAD)} at most). ${DRAG_INSTEAD}` };
  if (res.status >= 500) return { ok: false, status: res.status, message: `Not saved: Persona had a problem (${res.status}). Try again in a minute.` };
  return { ok: false, status: res.status, message: `Not saved: ${address} doesn't look like a Persona address (it answered ${res.status}).` };
}

// Upload a file (a Blob) with its note and place. Never throws, never silent.
export async function uploadFile(settings, f, fetchImpl = fetch, timeoutMs = 60000) {
  if (!f?.blob?.size) return { ok: false, message: "Not saved: the file is empty." };
  if (f.blob.size > MAX_UPLOAD) {
    return { ok: false, tooBig: true, message: `Not saved: ${f.filename} is ${mb(f.blob.size)}, and Chrome can send at most ${mb(MAX_UPLOAD)}. ${DRAG_INSTEAD} (The vault takes up to 25 MB.)` };
  }
  const form = new FormData();
  form.append("file", f.blob, f.filename);
  form.append("filename", f.filename);
  for (const k of ["note", "destination", "source", "source_url", "text"]) if (f[k]) form.append(k, f[k]);
  return post(settings, { body: form }, fetchImpl, timeoutMs);
}

// Ask Persona to fetch a public file itself (no Chrome permission needed, up to 25 MB).
export async function saveByUrl(settings, f, fetchImpl = fetch, timeoutMs = 60000) {
  const body = { url: f.url, filename: f.filename, note: f.note, destination: f.destination, source: f.source, source_url: f.source_url ?? f.url };
  return post(settings, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, fetchImpl, timeoutMs);
}

// Runs inside the page (and its frames) when you save a page: its readable
// text, without menus, scripts and footers.
export function readablePage() {
  const root = document.querySelector("main, article, [role=main]") || document.body;
  if (!root) return { title: document.title, url: location.href, text: "" };
  const copy = root.cloneNode(true);
  copy.querySelectorAll("script, style, noscript, svg, iframe, template, nav, footer, header, aside, form, button, [aria-hidden=true]").forEach((e) => e.remove());
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-99999px;top:0;width:900px;";
  holder.append(copy);
  document.documentElement.append(holder);
  const text = String(holder.innerText || copy.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
  holder.remove();
  return { title: document.title, url: location.href, text };
}

// Runs inside the page: the region picker. Resolves to the box in CSS pixels, "full", or null.
export function pickRegion(warning) {
  return new Promise((resolve) => {
    const ID = "persona-region-picker";
    document.getElementById(ID)?.remove();
    const host = document.createElement("div");
    host.id = ID;
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair;";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      .tint{position:fixed;inset:0;background:rgba(17,17,17,.28)}
      .box{position:fixed;border:2px solid #10b981;background:rgba(255,255,255,.08);box-shadow:0 0 0 9999px rgba(17,17,17,.28);display:none}
      .bar{position:fixed;left:50%;top:16px;transform:translateX(-50%);background:#111;color:#fff;font:600 13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:10px 14px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.25);max-width:560px;cursor:default}
      .bar small{display:block;font-weight:500;color:#d0d4de;margin-top:2px}
      .bar button{all:unset;cursor:pointer;text-decoration:underline;color:#fff;margin-left:8px;font-weight:600}
    </style><div class="tint"></div><div class="box"></div>
    <div class="bar" role="dialog">Drag a box to save it to Persona. Esc cancels.<small></small><span><button data-a="full">Whole visible tab</button><button data-a="cancel">Cancel</button></span></div>`;
    root.querySelector("small").textContent = warning;
    const tint = root.querySelector(".tint"), box = root.querySelector(".box");
    let start = null;
    const finish = (v) => {
      window.removeEventListener("keydown", onKey, true);
      host.remove();
      // Two frames so the picker is gone from the screen before the capture.
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(v), 30)));
    };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); finish(null); } };
    window.addEventListener("keydown", onKey, true);
    root.querySelector(".bar").addEventListener("mousedown", (e) => e.stopPropagation());
    root.querySelector(".bar").addEventListener("click", (e) => {
      const a = e.target?.dataset?.a;
      if (a === "full") finish("full");
      if (a === "cancel") finish(null);
    });
    host.addEventListener("mousedown", (e) => {
      start = { x: e.clientX, y: e.clientY };
      tint.style.display = "none";
      Object.assign(box.style, { display: "block", left: `${start.x}px`, top: `${start.y}px`, width: "0px", height: "0px" });
    });
    host.addEventListener("mousemove", (e) => {
      if (!start) return;
      Object.assign(box.style, { left: `${Math.min(start.x, e.clientX)}px`, top: `${Math.min(start.y, e.clientY)}px`, width: `${Math.abs(e.clientX - start.x)}px`, height: `${Math.abs(e.clientY - start.y)}px` });
    });
    host.addEventListener("mouseup", (e) => {
      if (!start) return;
      const r = { x: Math.min(start.x, e.clientX), y: Math.min(start.y, e.clientY), w: Math.abs(e.clientX - start.x), h: Math.abs(e.clientY - start.y) };
      start = null;
      if (r.w < 8 || r.h < 8) { tint.style.display = "block"; box.style.display = "none"; return; }
      finish({ ...r, dpr: window.devicePixelRatio || 1 });
    });
    document.documentElement.append(host);
  });
}

// ---------------------------------------------------------------------------
// Gmail: learn from a sent email, check a draft. Each reads one thing, only when tapped.

// "https://mail.google.com/mail/u/0/#sent/FMfcg…" = a sent email is open.
export function gmailView(url) {
  if (appFromUrl(url || "") !== "gmail") return "";
  const hash = (url.split("#")[1] || "").split("?")[0];
  if (/compose=/.test(url)) return "compose";
  if (/^sent\/[A-Za-z0-9]+/.test(hash)) return "sent";
  return "mail";
}

// Runs inside Gmail when "Learn from this" is tapped: the open sent email's
// subject, recipients and body (without the quoted thread or the signature).
export function grabSentEmail() {
  const clean = (s) => String(s ?? "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const bodies = Array.from(document.querySelectorAll("div.a3s")).filter((el) => el.offsetParent !== null);
  const last = bodies[bodies.length - 1];
  if (!last) return { text: "" };
  const copy = last.cloneNode(true);
  copy.querySelectorAll(".gmail_quote, .gmail_signature, blockquote, .yj6qo, .adL").forEach((x) => x.remove());
  const box = last.closest(".adn, .h7") || document;
  const to = Array.from(box.querySelectorAll("span.g2[email], .hb span[email]")).map((el) => el.getAttribute("email")).filter(Boolean);
  const subject = clean(document.querySelector("h2.hP")?.textContent);
  document.body.append(copy); copy.style.cssText = "position:fixed;left:-99999px;top:0;white-space:pre-wrap";
  const text = clean(copy.innerText);
  copy.remove();
  return { subject, to: [...new Set(to)], text };
}

// Runs inside Gmail when "Check" is tapped: the draft being written (the
// compose box that has focus, else the last one open), never anything else.
export function grabDraft() {
  const boxes = Array.from(document.querySelectorAll('div[contenteditable="true"][aria-label], div[contenteditable="true"].editable')).filter((el) => el.offsetParent !== null);
  const box = boxes.find((el) => el.contains(document.activeElement)) || boxes[boxes.length - 1];
  if (!box) return { text: "" };
  const form = box.closest("form, .M9, .AD") || document;
  const subject = form.querySelector('input[name="subjectbox"]')?.value || "";
  const copy = box.cloneNode(true);
  copy.querySelectorAll(".gmail_quote, .gmail_signature, blockquote").forEach((x) => x.remove());
  document.body.append(copy); copy.style.cssText = "position:fixed;left:-99999px;top:0;white-space:pre-wrap";
  const text = String(copy.innerText || "").replace(/\u00a0/g, " ").trim();
  copy.remove();
  return { subject, text };
}

// A small overlay on the page listing what a check found (or a one-word all-clear).
export function showMisses(misses, title) {
  const id = "persona-check";
  document.getElementById(id)?.remove();
  const host = document.createElement("div");
  host.id = id;
  const root = host.attachShadow({ mode: "open" });
  const items = (misses || []).map((m) => `<li><b></b><span></span></li>`).join("");
  root.innerHTML = `<style>
    .box{position:fixed;right:20px;bottom:20px;z-index:2147483647;width:340px;max-width:calc(100vw - 40px);background:#fff;color:#000;border:2px solid #000;border-radius:16px;padding:16px 18px;font:17px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.18)}
    h2{font-size:20px;margin:0 0 8px} ul{margin:0;padding:0;list-style:none} li{padding:8px 0;border-top:1px solid #ddd} li b{display:block} li span{color:#444;font-size:15px}
    button{margin-top:10px;width:100%;min-height:48px;border-radius:999px;border:2px solid #000;background:#000;color:#fff;font:700 17px system-ui;cursor:pointer}
  </style><div class="box" role="dialog" aria-label="Persona check"><h2></h2><ul>${items}</ul><button type="button">OK</button></div>`;
  root.querySelector("h2").textContent = title;
  root.querySelectorAll("li").forEach((li, i) => { li.querySelector("b").textContent = misses[i].title; li.querySelector("span").textContent = misses[i].why || ""; });
  root.querySelector("button").addEventListener("click", () => host.remove());
  document.documentElement.append(host);
  if (!misses?.length) setTimeout(() => host.remove(), 2500);
}
