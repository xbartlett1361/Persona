// Persona capture: the popup. One Save, Page and Region (Learn or Check on Gmail),
// the last 3 captures, and everything else behind the gear.
import { normalizeAddress, checkKey, sendCapture, gmailView } from "./lib.js";
import { DEFAULT_ADDRESS } from "./config.js";

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
const RECENT = 3;

function setStatus(el, text, ok) {
  el.textContent = text ?? "";
  el.className = `status ${text ? (ok ? "ok" : "err") : ""}`;
}
function showError(message) {
  $("error").hidden = false;
  $("error-text").textContent = message ?? "Not saved";
}

let showSettings = false;
let editKey = false;
let showAll = false;

// A capture's name: the file name, else the page title, else the start of the text.
const nameOf = (h) => h.name || h.title || h.preview || "(nothing saved)";

async function render() {
  const s = await store.get(["address", "key", "connectedAs", "history", "failed", "lastError"]);
  const setUp = !!(s.address && s.key);
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  if (document.activeElement !== $("address")) $("address").value = s.address || DEFAULT_ADDRESS || "";
  $("setup").hidden = setUp && !editKey;
  $("main").hidden = !setUp || showSettings || editKey;
  $("settings").hidden = !setUp || !showSettings || editKey;
  $("toggle-settings").hidden = !setUp;
  $("toggle-settings").setAttribute("aria-expanded", String(showSettings));
  const dot = $("dot");
  dot.className = `dot ${!setUp ? "" : s.failed ? "err" : "on"}`;
  dot.setAttribute("aria-label", !setUp ? "Not connected" : s.failed ? "Last save failed" : "Connected");
  dot.title = dot.getAttribute("aria-label");
  if (!setUp) return;

  $("connected").textContent = s.connectedAs ?? new URL(s.address).host;
  $("error").hidden = !(s.failed && s.lastError);
  $("error-text").textContent = s.lastError ?? "";

  const history = Array.isArray(s.history) ? s.history : [];
  $("recent").hidden = !history.length;
  $("history").replaceChildren(...history.slice(0, RECENT).map((h) => row(h, false)));
  $("all").setAttribute("aria-expanded", String(showAll));
  $("all-panel").hidden = !showAll;
  $("history-all").replaceChildren(...history.map((h) => row(h, true)));

  const last = history.find((h) => h.ok && h.id && h.kind !== "file");
  $("last").hidden = !last;
  if (last) {
    $("last-text").textContent = nameOf(last);
    for (const b of document.querySelectorAll("[data-hint]")) b.setAttribute("aria-pressed", String(b.dataset.hint === last.hint));
    if (document.activeElement !== $("note")) $("note").value = last.comment ?? "";
  }
}

function row(h, full) {
  const li = document.createElement("li");
  const t = document.createElement("span");
  t.className = "t";
  t.textContent = nameOf(h);
  const st = document.createElement("span");
  st.className = h.ok ? "ok" : "err";
  st.textContent = h.ok ? "✓" : "✕";
  st.setAttribute("aria-label", h.ok ? "Saved" : "Failed");
  li.append(t, st);
  if (full && !h.ok && h.message) {
    const why = document.createElement("span");
    why.className = "why";
    why.textContent = h.message;
    li.append(why);
  }
  return li;
}

async function updateLast(patch) {
  const s = await store.get(["address", "key", "history"]);
  const history = Array.isArray(s.history) ? s.history : [];
  const i = history.findIndex((h) => h.ok && h.id && h.kind !== "file");
  if (i < 0) return;
  const r = await sendCapture(s, { id: history[i].id, ...patch });
  setStatus($("last-status"), r.ok ? (patch.comment !== undefined ? "Note added ✓" : "Updated ✓") : r.message, r.ok);
  if (r.ok) {
    history[i] = { ...history[i], ...patch };
    await store.set({ history });
    await render();
  }
}

$("toggle-settings").addEventListener("click", async () => {
  showSettings = !showSettings;
  await render();
});
$("edit-key").addEventListener("click", async () => {
  editKey = true;
  const s = await store.get(["key"]);
  $("key").value = s.key ?? "";
  await render();
});
$("all").addEventListener("click", async () => {
  showAll = !showAll;
  await render();
});

$("save-settings").addEventListener("click", async () => {
  const btn = $("save-settings");
  const out = $("setup-status");
  const a = normalizeAddress($("address").value);
  const k = checkKey($("key").value);
  const err = a.error || k.error;
  if (err) return setStatus(out, err, false);
  btn.disabled = true;
  setStatus(out, "Testing…", true);
  const r = await sendCapture({ address: a.address, key: k.key }, { check: true });
  btn.disabled = false;
  if (!r.ok) return setStatus(out, r.message, false);
  // Connected: a failure from before (such as "not set up") no longer applies.
  await store.set({ address: a.address, key: k.key, connectedAs: r.user ?? null, failed: false, lastError: null });
  await chrome.runtime.sendMessage({ type: "refresh-badge" }).catch(() => {});
  $("address").value = a.address;
  setStatus(out, "", true);
  editKey = false;
  showSettings = false;
  await render();
});

$("capture").addEventListener("click", async () => {
  const btn = $("capture");
  btn.disabled = true;
  btn.textContent = "Saving…";
  const r = await chrome.runtime.sendMessage({ type: "capture-active-tab" }).catch((e) => ({ ok: false, message: `Not saved: ${e.message}` }));
  btn.disabled = false;
  btn.textContent = "Save";
  await render();
  if (r && !r.ok) showError(r.message);
});

$("error-dismiss").addEventListener("click", async () => {
  await store.set({ failed: false, lastError: null });
  await chrome.runtime.sendMessage({ type: "refresh-badge" }).catch(() => {});
  await render();
});

for (const b of document.querySelectorAll("[data-hint]")) {
  b.addEventListener("click", () => updateLast({ hint: b.dataset.hint }));
}
$("add-note").addEventListener("click", () => {
  const comment = $("note").value.trim();
  if (!comment) return setStatus($("last-status"), "Type a note", false);
  return updateLast({ comment });
});

// The shortcuts as Chrome actually assigned them (Chrome skips a suggested key it keeps for itself).
chrome.commands.getAll((cmds) => {
  const key = (name) => cmds.find((x) => x.name === name)?.shortcut;
  const rows = [["Save", key("save-to-persona")], ["Page", key("save-page")], ["Region", key("region-shot")]];
  $("keys").replaceChildren(...rows.map(([label, k]) => {
    const li = document.createElement("li");
    const kbd = document.createElement("kbd");
    kbd.textContent = k || "–";
    li.append(label, kbd);
    return li;
  }));
  if (rows.some(([, k]) => !k)) {
    const li = document.createElement("li");
    const a = document.createElement("button");
    a.type = "button";
    a.className = "btn wide";
    a.id = "set-keys";
    a.textContent = "Set keys";
    a.addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
    li.append(a);
    $("keys").append(li);
  }
});

// Page / Region (the popup closes so the page is visible).
for (const [id, type] of [["save-page", "save-page"], ["region", "region-shot"]]) {
  $(id).addEventListener("click", async () => {
    const pending = chrome.runtime.sendMessage({ type });
    if (type === "region-shot") return setTimeout(() => window.close(), 50);
    const r = await pending.catch((e) => ({ ok: false, message: e.message }));
    if (r?.ok) window.close();
    else showError(r?.message);
  });
}

// Download prompts need two optional permissions, asked for only when you turn them on.
const DL = { permissions: ["downloads", "notifications"] };
async function renderDownloads() {
  const { downloadMode = "docs" } = await store.get("downloadMode");
  const granted = await chrome.permissions.contains(DL);
  $("download-mode").value = downloadMode;
  $("allow-downloads").hidden = downloadMode === "off" || granted;
  setStatus($("download-status"), downloadMode === "off" ? "" : granted ? "On ✓" : "Needs Chrome's OK", granted);
}
async function allowDownloads() {
  const ok = await chrome.permissions.request(DL).catch(() => false);
  if (ok) await chrome.runtime.sendMessage({ type: "downloads-on" }).catch(() => {});
  await renderDownloads();
}
$("download-mode").addEventListener("change", async () => {
  await store.set({ downloadMode: $("download-mode").value });
  if ($("download-mode").value !== "off" && !(await chrome.permissions.contains(DL))) return allowDownloads();
  await renderDownloads();
});
$("allow-downloads").addEventListener("click", allowDownloads);
void renderDownloads();

chrome.storage.onChanged.addListener(() => void render());
void render();

// On Gmail, Page becomes Learn (a sent email) or Check (a draft): saving Gmail's page would send the email.
chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
  const view = gmailView(tab?.url);
  $("learn").hidden = view !== "sent";
  $("check").hidden = view !== "compose" && view !== "mail";
  $("save-page").hidden = !!view;
});
for (const [id, type] of [["check", "check-draft"], ["learn", "learn-sent"]]) {
  $(id).addEventListener("click", async () => {
    const btn = $(id);
    btn.disabled = true;
    const r = await chrome.runtime.sendMessage({ type }).catch((e) => ({ ok: false, message: e.message }));
    btn.disabled = false;
    if (r?.ok) window.close();
    else if (r) showError(r.message);
  });
}
