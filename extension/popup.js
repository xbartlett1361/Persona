// Persona capture: the popup. Settings, the last capture (note + who it's
// for), and the last 5 captures with their status.
import { normalizeAddress, checkKey, sendCapture, appLabel, ago, preview, gmailView } from "./lib.js";
import { DEFAULT_ADDRESS } from "./config.js";

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;

function setStatus(el, text, ok) {
  el.textContent = text ?? "";
  el.className = `status ${text ? (ok ? "ok" : "err") : ""}`;
}

async function render() {
  const s = await store.get(["address", "key", "connectedAs", "history", "failed", "lastError"]);
  const setUp = !!(s.address && s.key);
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  $("address").value = s.address || DEFAULT_ADDRESS || "";
  $("setup").hidden = setUp && !showSettings;
  $("main").hidden = !setUp;
  if (!setUp) return;

  $("connected").textContent = s.connectedAs
    ? `Connected: notes go to ${s.connectedAs}'s Persona inbox.`
    : `Connected to ${s.address}.`;

  $("error").hidden = !(s.failed && s.lastError);
  $("error-text").textContent = s.lastError ? `Last capture failed. ${s.lastError}` : "";

  const history = Array.isArray(s.history) ? s.history : [];
  const last = history.find((h) => h.ok && h.id && h.kind !== "file");
  $("last").hidden = !last;
  if (last) {
    $("last-text").textContent = preview(last.preview, 220);
    $("last-meta").textContent = `${appLabel(last.app)} · ${ago(last.at)}${last.title ? ` · ${last.title}` : ""}`;
    for (const b of document.querySelectorAll("[data-hint]")) b.setAttribute("aria-pressed", String(b.dataset.hint === last.hint));
    if (document.activeElement !== $("note")) $("note").value = last.comment ?? "";
  }

  $("recent").hidden = !history.length;
  $("history").replaceChildren(...history.map((h) => {
    const li = document.createElement("li");
    const t = document.createElement("span");
    t.className = "t";
    t.textContent = (h.preview || "(nothing saved)");
    const m = document.createElement("span");
    m.className = "m";
    const st = document.createElement("span");
    st.className = h.ok ? "ok" : "err";
    st.textContent = h.ok ? "Saved ✓" : "Failed";
    m.append(`${appLabel(h.app)} · ${ago(h.at)} · `, st, h.hint ? ` · for ${h.hint === "account" ? "an account" : h.hint === "me" ? "me" : "the team"}` : "");
    li.append(t, m);
    if (!h.ok) {
      const why = document.createElement("span");
      why.className = "why";
      why.textContent = h.message;
      li.append(why);
    }
    return li;
  }));
}

async function updateLast(patch) {
  const s = await store.get(["address", "key", "history"]);
  const history = Array.isArray(s.history) ? s.history : [];
  const i = history.findIndex((h) => h.ok && h.id && h.kind !== "file");
  if (i < 0) return;
  const r = await sendCapture(s, { id: history[i].id, ...patch });
  setStatus($("last-status"), r.ok ? (patch.comment !== undefined ? "Note added in Persona." : "Updated in Persona.") : r.message, r.ok);
  if (r.ok) {
    history[i] = { ...history[i], ...patch };
    await store.set({ history });
    await render();
  }
}

let showSettings = false;

$("toggle-settings").addEventListener("click", async () => {
  showSettings = !showSettings;
  const s = await store.get(["key"]);
  $("key").value = s.key ?? "";
  await render();
});

$("save-settings").addEventListener("click", async () => {
  const btn = $("save-settings");
  const msg = document.querySelector("#setup .hint");
  const a = normalizeAddress($("address").value);
  const k = checkKey($("key").value);
  const err = a.error || k.error;
  let out = $("setup-status");
  if (!out) {
    out = document.createElement("p");
    out.id = "setup-status";
    out.setAttribute("role", "status");
    msg.before(out);
  }
  if (err) return setStatus(out, err, false);
  btn.disabled = true;
  setStatus(out, "Testing…", true);
  const r = await sendCapture({ address: a.address, key: k.key }, { check: true });
  btn.disabled = false;
  if (!r.ok) return setStatus(out, r.message, false);
  await store.set({ address: a.address, key: k.key, connectedAs: r.user ?? null });
  $("address").value = a.address;
  setStatus(out, `${r.message}${a.trimmed ? " (Only the address was kept, not the rest of the link.)" : ""}`, true);
  showSettings = false;
  await render();
  setStatus($("connected"), `${r.message}`, true);
});

$("capture").addEventListener("click", async () => {
  const btn = $("capture");
  btn.disabled = true;
  btn.textContent = "Saving…";
  const r = await chrome.runtime.sendMessage({ type: "capture-active-tab" }).catch((e) => ({ ok: false, message: `Not saved: ${e.message}` }));
  btn.disabled = false;
  btn.textContent = "Save from this tab";
  await render();
  if (r && !r.ok) {
    $("error").hidden = false;
    $("error-text").textContent = r.message;
  }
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
  if (!comment) return setStatus($("last-status"), "Type a note first.", false);
  return updateLast({ comment });
});

// The shortcuts as Chrome actually assigned them (one can be taken by another extension).
chrome.commands.getAll((cmds) => {
  const key = (name) => cmds.find((x) => x.name === name)?.shortcut;
  const c = key("save-to-persona");
  $("shortcut").textContent = c
    ? `Or select text and press ${c}, or right-click → Save to Persona.`
    : "Right-click → Save to Persona. (No keyboard shortcut set: open chrome://extensions/shortcuts to add one.)";
  const p = key("save-page"), x = key("region-shot");
  $("file-shortcuts").textContent = `Links: right-click → Save link to Persona.${p ? ` Page: ${p}.` : ""}${x ? ` Region: ${x}.` : ""}`;
  if (!p || !x) {
    // Chrome skips a suggested key it keeps for itself; one click to set your own.
    const a = document.createElement("button");
    a.type = "button";
    a.className = "link";
    a.id = "set-keys";
    a.textContent = `Set keys for ${[!p && "page", !x && "region"].filter(Boolean).join(" and ")}`;
    a.addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
    $("file-shortcuts").append(" ", a, " (Chrome didn't give them Alt+Shift+P / Alt+Shift+X here).");
  }
});

// Save this page / Screenshot a region (the popup closes so the page is visible).
for (const [id, type] of [["save-page", "save-page"], ["region", "region-shot"]]) {
  $(id).addEventListener("click", async () => {
    const pending = chrome.runtime.sendMessage({ type });
    if (type === "region-shot") return setTimeout(() => window.close(), 50);
    const r = await pending.catch((e) => ({ ok: false, message: e.message }));
    if (r?.ok) window.close();
    else {
      $("error").hidden = false;
      $("error-text").textContent = r?.message ?? "Not saved.";
    }
  });
}

// Download prompts need two optional permissions, asked for only when you turn them on.
const DL = { permissions: ["downloads", "notifications"] };
async function renderDownloads() {
  const { downloadMode = "docs" } = await store.get("downloadMode");
  const granted = await chrome.permissions.contains(DL);
  $("download-mode").value = downloadMode;
  $("allow-downloads").hidden = downloadMode === "off" || granted;
  $("download-status").textContent = downloadMode === "off" ? "Off: Persona never asks."
    : granted ? `On: when ${downloadMode === "all" ? "any download" : "a PDF, DOCX or MD download"} finishes, a notification asks “Save it to Persona?”`
    : "Chrome needs your OK to see finished downloads and show the notification.";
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

// On Gmail's Sent view: "Learn from this" sends that one email so Persona can learn from your edits.
chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
  const view = gmailView(tab?.url);
  $("learn").hidden = view !== "sent";
  $("check").hidden = view !== "compose" && view !== "mail";
});
$("check").addEventListener("click", async () => {
  const btn = $("check");
  btn.disabled = true;
  const r = await chrome.runtime.sendMessage({ type: "check-draft" }).catch((e) => ({ ok: false, message: e.message }));
  btn.disabled = false;
  if (r?.ok) window.close();
  else if (r) { $("error").hidden = false; $("error-text").textContent = r.message; }
});
$("learn").addEventListener("click", async () => {
  const btn = $("learn");
  btn.disabled = true;
  const r = await chrome.runtime.sendMessage({ type: "learn-sent" }).catch((e) => ({ ok: false, message: e.message }));
  btn.disabled = false;
  btn.textContent = r?.ok ? (r.changes ? `Learned ${r.changes}` : "Nothing changed") : "No match";
  if (r && !r.ok) { $("error").hidden = false; $("error-text").textContent = r.message; }
});
