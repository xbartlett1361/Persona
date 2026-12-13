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

const APP_LABEL = { linkedin: "LinkedIn", gmail: "Gmail", web: "Web" };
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
export async function sendCapture(settings, body, fetchImpl = fetch, timeoutMs = TIMEOUT_MS) {
  const address = settings?.address;
  const key = settings?.key;
  if (!address || !key) return { ok: false, message: NOT_SET_UP };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${address}/api/capture`, {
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
    return { ok: res.ok && data.ok !== false, status: res.status, message: data.message, id: data.id, user: data.user };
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
