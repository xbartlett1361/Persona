// Persona capture: the popup. Settings, the last capture (note + who it's
// for), and the last 5 captures with their status.
import { normalizeAddress, checkKey, sendCapture, appLabel, ago, preview } from "./lib.js";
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
  const last = history.find((h) => h.ok && h.id);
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
    t.textContent = h.preview || "(nothing saved)";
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
  const i = history.findIndex((h) => h.ok && h.id);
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

// The shortcut as Chrome actually assigned it (it can be taken by another extension).
chrome.commands.getAll((cmds) => {
  const c = cmds.find((x) => x.name === "save-to-persona");
  $("shortcut").textContent = c?.shortcut
    ? `Or select text and press ${c.shortcut}, or right-click → Save to Persona.`
    : "Right-click → Save to Persona. (No keyboard shortcut set: open chrome://extensions/shortcuts to add one.)";
});

chrome.storage.onChanged.addListener(() => void render());
void render();
