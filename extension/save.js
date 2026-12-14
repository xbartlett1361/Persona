// Persona: the save sheet (its own small window). Opened by "Save link to
// Persona", "Save this page", a download's "Add note" and the region screenshot.
// Note (optional), where it goes (Auto by default; your last choice for this
// kind of save is remembered), Save. Enter saves.
import {
  PLACES, NOT_SET_UP, resolveLink, fetchFile, uploadFile, saveByUrl, hostOf, sizeLabel,
  nameFromTitle, MAX_UPLOAD, DRAG_INSTEAD, baseName,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const source = q.get("src") || "extension-link";
const store = chrome.storage.local;

let file = null; // {blob, filename, mime, text?, source_url}
let byUrl = null; // {url, filename?}: Persona fetches it at save time
let loading = null; // the fetch, still running
let choice = "auto";
let account = "";

function status(text, ok) {
  $("status").textContent = text ?? "";
  $("status").className = `status ${text ? (ok ? "ok" : "err") : ""}`;
}
function detail(text) {
  $("detail").textContent = text;
}
function showFile(name, mime, size, previewUrl) {
  $("name").textContent = name;
  const ext = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "").toLowerCase();
  if (previewUrl && /^image\//.test(mime)) {
    $("thumb").src = previewUrl;
    $("thumb").hidden = false;
    $("ext").textContent = "";
  } else {
    $("ext").textContent = ext || "file";
  }
  if (size) detail(`${sizeLabel(size)}${mime ? ` · ${mime.split("/").pop()}` : ""}`);
}

// --- where it goes ----------------------------------------------------------
async function renderPlaces() {
  const saved = (await store.get([`dest:${source}`, "accounts"]));
  const last = saved[`dest:${source}`];
  const dflt = source === "extension-screenshot" ? "inbox" : "auto";
  const remembered = last ?? dflt;
  if (remembered.startsWith("account:")) {
    choice = "account";
    account = remembered.slice(8);
  } else choice = remembered;
  const all = [...PLACES, { id: "account", label: "An account…" }];
  $("places").replaceChildren(...all.map((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.setAttribute("role", "radio");
    b.dataset.place = p.id;
    b.textContent = p.label;
    b.addEventListener("click", () => pick(p.id));
    return b;
  }));
  $("accounts").replaceChildren(...(saved.accounts ?? []).map((a) => Object.assign(document.createElement("option"), { value: a })));
  $("account").value = account;
  pick(choice, false);
}
function pick(id, focus = true) {
  choice = id;
  for (const b of $("places").children) b.setAttribute("aria-checked", String(b.dataset.place === id));
  $("account-box").hidden = id !== "account";
  if (id === "account" && focus) $("account").focus();
}
function destination() {
  if (choice === "account") return $("account").value.trim();
  return choice;
}

// --- getting the file -------------------------------------------------------
async function fromPending(id) {
  const key = `pending:${id}`;
  const p = (await chrome.storage.session.get(key))[key];
  if (!p) throw new Error("This save expired. Try again from the page.");
  await chrome.storage.session.remove(key);
  const blob = await (await fetch(p.dataUrl)).blob();
  file = { blob, filename: p.filename, mime: p.mime, text: p.text, source_url: p.source_url };
  showFile(p.filename, p.mime, blob.size, p.dataUrl);
  if (p.what === "page") detail(`${sizeLabel(blob.size)} · ${p.mime === "text/markdown" ? "the page's text" : "a screenshot of the whole page, plus its text"}`);
  if (p.what === "screenshot") detail(`${sizeLabel(blob.size)} · screenshot. Your AI looks at it when you process the Inbox; screenshots are deleted after 30 days unless pinned.`);
}

async function fromLink(raw) {
  let link;
  try {
    link = resolveLink(raw);
  } catch {
    throw new Error(`Persona can't save that link (${raw.slice(0, 80)}). ${DRAG_INSTEAD}`);
  }
  const title = q.get("title");
  const google = ["gdoc", "gslides", "gsheet"].includes(link.kind);
  const hinted = q.get("name") || link.filename || (google && title ? nameFromTitle(title, ".pdf") : "") || baseName(new URL(link.fileUrl).pathname);
  showFile(hinted || hostOf(raw), "", 0);
  detail(`Getting it from ${hostOf(link.fileUrl)}…`);
  const origin = link.permission ?? `${new URL(link.fileUrl).origin}/*`;
  const signedIn = await chrome.permissions.contains({ origins: [origin] }).catch(() => false);

  const tryFetch = async (credentials) => {
    const got = await fetchFile(link.fileUrl, { credentials });
    if (!got.ok) return got;
    let text;
    if (link.textUrl) {
      const t = await fetchFile(link.textUrl, { credentials });
      if (t.ok) text = await t.blob.text();
    }
    const filename = google && title ? nameFromTitle(title, ".pdf") : link.filename || got.filename;
    return { ...got, filename, text };
  };

  // Google needs you signed in: offer the permission first (Persona can still fetch public docs).
  if (link.permission === "https://docs.google.com/*" && !signedIn) {
    byUrl = { url: raw, filename: hinted };
    detail("Persona fetches it when you save, if it's shared publicly.");
    $("permission-text").textContent = "To save Google Docs only you can open, allow Persona to read docs.google.com (asked once).";
    $("permission").hidden = false;
    $("allow").onclick = () => grant(link, origin, tryFetch);
    return;
  }
  let got = await tryFetch(signedIn ? "include" : "omit");
  if (got.ok && got.blob.size > MAX_UPLOAD) {
    // Too big to send from Chrome: Persona fetches it itself, if it's public.
    byUrl = { url: link.fileUrl, filename: got.filename };
    showFile(got.filename, got.mime, got.blob.size);
    detail(`${sizeLabel(got.blob.size)}: Persona fetches it from ${hostOf(link.fileUrl)} when you save.`);
    return;
  }
  if (got.ok) {
    file = { blob: got.blob, filename: got.filename, mime: got.mime, text: got.text, source_url: raw };
    showFile(got.filename, got.mime, got.blob.size, /^image\//.test(got.mime) ? URL.createObjectURL(got.blob) : undefined);
    return;
  }
  // Chrome couldn't fetch it: Persona fetches public files itself...
  byUrl = { url: raw, filename: hinted };
  detail(`Persona fetches it from ${hostOf(link.fileUrl)} when you save.`);
  // ...and if it needs you signed in, you can let the extension fetch it.
  if (got.blocked && !signedIn) {
    $("permission-text").textContent = `If it needs you signed in to ${hostOf(link.fileUrl)}, allow Persona to fetch it.`;
    $("permission").hidden = false;
    $("allow").onclick = () => grant(link, origin, tryFetch);
  }
}

async function grant(link, origin, tryFetch) {
  const ok = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
  if (!ok) {
    status(`Not allowed, so Persona can only fetch public files from ${hostOf(link.fileUrl)}.`, false);
    return;
  }
  $("permission").hidden = true;
  detail("Getting it…");
  const got = await tryFetch("include");
  if (got.ok) {
    byUrl = null;
    file = { blob: got.blob, filename: got.filename, mime: got.mime, text: got.text, source_url: q.get("link") };
    showFile(got.filename, got.mime, got.blob.size);
    status("");
  } else {
    status(`Still couldn't get it: ${got.message}. ${DRAG_INSTEAD}`, false);
  }
}

// --- saving -----------------------------------------------------------------
async function save(e) {
  e?.preventDefault();
  const btn = $("save");
  if (btn.disabled) return;
  const dest = destination();
  if (choice === "account" && !dest) {
    status("Type the account's name, or pick another place.", false);
    return $("account").focus();
  }
  btn.disabled = true;
  btn.textContent = "Saving…";
  status("");
  try {
    if (loading) await loading;
    const settings = await store.get(["address", "key"]);
    const base = { note: $("note").value.trim() || undefined, destination: dest, source };
    let r;
    if (file) r = await uploadFile(settings, { ...base, blob: file.blob, filename: file.filename, text: file.text, source_url: file.source_url });
    else if (byUrl) r = await saveByUrl(settings, { ...base, url: byUrl.url, filename: byUrl.filename || undefined, source_url: q.get("link") || byUrl.url });
    else r = { ok: false, message: $("status").textContent || `Nothing to save. ${DRAG_INSTEAD}` };
    const name = file?.filename ?? byUrl?.filename ?? $("name").textContent;
    await chrome.runtime.sendMessage({ type: "file-saved", result: r, entry: { name, app: source === "extension-screenshot" ? "screenshot" : source === "extension-page" ? "page" : source === "extension-download" ? "download" : "file", url: q.get("link") || file?.source_url } }).catch(() => {});
    if (!r.ok) {
      status(r.message, false);
      return;
    }
    await store.set({ [`dest:${source}`]: choice === "account" ? `account:${dest}` : dest });
    if (choice === "account") {
      const { accounts = [] } = await store.get("accounts");
      await store.set({ accounts: [dest, ...accounts.filter((a) => a.toLowerCase() !== dest.toLowerCase())].slice(0, 20) });
    }
    status(r.message, true);
    $("form").hidden = true;
    setTimeout(() => window.close(), 2600);
  } finally {
    btn.disabled = false;
    btn.textContent = "Save";
  }
}

$("form").addEventListener("submit", save);
$("account").addEventListener("keydown", (e) => { if (e.key === "Enter") save(e); });

(async () => {
  await renderPlaces();
  $("note").focus();
  const s = await store.get(["address", "key"]);
  if (!s.address || !s.key) {
    status(NOT_SET_UP, false);
    $("save").disabled = true;
    return;
  }
  loading = (async () => {
    try {
      if (q.get("p")) await fromPending(q.get("p"));
      else if (q.get("link")) await fromLink(q.get("link"));
      else throw new Error("Nothing to save.");
    } catch (err) {
      detail("");
      status(err instanceof Error ? err.message : String(err), false);
    }
  })();
})();

// For the automated tests.
globalThis.personaSheet = { save, pick, state: () => ({ file: file && { name: file.filename, size: file.blob.size, mime: file.mime, text: file.text?.slice(0, 200) }, byUrl, choice }) };
