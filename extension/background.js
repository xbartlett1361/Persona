// Persona capture: background worker. Right-click "Save to Persona", the
// Alt+Shift+S shortcut and the popup's button all end up in capture().
// The page is read only when you trigger a capture (activeTab).
import {
  grabPage, pageFromTab, buildPayload, sendCapture, showToast,
  pushHistory, todayKey, preview, NOT_SET_UP,
} from "./lib.js";
import { DEFAULT_ADDRESS } from "./config.js";

const MENU = "save-to-persona";
const GREEN = "#10b981";
const RED = "#d93025";

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU, title: "Save to Persona", contexts: ["selection", "page", "link"] });
  });
  const { address } = await chrome.storage.local.get("address");
  if (!address && DEFAULT_ADDRESS) await chrome.storage.local.set({ address: DEFAULT_ADDRESS });
  await refreshBadge();
});

chrome.runtime.onStartup.addListener(refreshBadge);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU && tab) void capture(tab, { selectionText: info.selectionText });
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== MENU) return;
  const t = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (t) void capture(t, {});
});

// From the popup: "Save from this tab".
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "refresh-badge") {
    refreshBadge().then(() => reply({ ok: true }));
    return true;
  }
  if (msg?.type !== "capture-active-tab") return false;
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    reply(tab ? await capture(tab, {}) : { ok: false, message: "Not saved: no tab to save from." });
  })();
  return true;
});

export async function capture(tab, extra = {}) {
  const settings = await chrome.storage.local.get(["address", "key"]);
  let result;
  let payload;
  if (!settings.address || !settings.key) {
    // Not set up: don't read the page at all.
    result = { ok: false, message: NOT_SET_UP };
  } else {
    let page;
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPage });
      page = r?.result;
    } catch {
      // Chrome's own pages, the Web Store and some PDFs can't be read by any extension.
    }
    const built = buildPayload(page ?? pageFromTab(tab), extra);
    payload = built.payload;
    result = built.error ? { ok: false, message: built.error } : await sendCapture(settings, payload);
  }
  const count = await record(result, payload);
  const text = result.ok
    ? `${payload?.app === "gmail" ? "Saved the subject and sender to Persona" : "Saved to Persona"} ✓  (${count} today). Click the Persona icon to add a note.`
    : result.message;
  await toast(tab, text, result.ok);
  return { ...result, count };
}

async function record(result, payload) {
  const s = await chrome.storage.local.get(["history", "day", "count"]);
  const day = todayKey();
  const count = (s.day === day ? s.count ?? 0 : 0) + (result.ok ? 1 : 0);
  const entry = {
    id: result.id,
    at: new Date().toISOString(),
    ok: !!result.ok,
    message: result.message,
    preview: preview(payload?.text ?? ""),
    app: payload?.app ?? "web",
    title: payload?.source_title,
    url: payload?.source_url,
  };
  await chrome.storage.local.set({
    history: pushHistory(s.history, entry),
    day,
    count,
    failed: !result.ok,
    lastError: result.ok ? null : result.message,
  });
  await refreshBadge();
  return count;
}

export async function refreshBadge() {
  const s = await chrome.storage.local.get(["day", "count", "failed"]);
  const n = s.day === todayKey() ? s.count ?? 0 : 0;
  await chrome.action.setBadgeBackgroundColor({ color: s.failed ? RED : GREEN });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  await chrome.action.setBadgeText({ text: s.failed ? "!" : n ? String(n) : "" });
  await chrome.action.setTitle({ title: s.failed ? "Persona: the last capture failed. Click for details." : `Persona: ${n} saved today` });
}

async function toast(tab, text, ok) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: showToast, args: [text, ok] });
  } catch {
    // No toast on pages Chrome keeps closed; the badge and the popup still show the result.
  }
}

// For the automated tests (they can't click Chrome's own menus).
globalThis.personaCapture = capture;
globalThis.personaRefreshBadge = refreshBadge;
