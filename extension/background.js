// Persona capture: background worker. Right-click "Save to Persona", the
// Alt+Shift+S shortcut and the popup's button all end up in capture().
// The page is read only when you trigger a capture (activeTab).
import {
  grabPage, pageFromTab, buildPayload, sendCapture, showToast,
  pushHistory, todayKey, preview, NOT_SET_UP,
  pageIsFile, readablePage, pickRegion, nameFromTitle, screenshotName, downloadPrompt,
  fetchFile, uploadFile, saveByUrl, hostOf, SCREENSHOT_WARNING, DEFAULT_DOWNLOAD_MODE, MAX_UPLOAD,
  gmailView, grabSentEmail, grabDraft, showMisses,
} from "./lib.js";
import { DEFAULT_ADDRESS } from "./config.js";

const MENU = "save-to-persona";
const LINK = "save-link";
const PAGE = "save-page";
const REGION = "region-shot";
const LEARN = "learn-sent";
const CHECK = "check-draft";
const GREEN = "#10b981";
const RED = "#d93025";

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU, title: "Save to Persona", contexts: ["selection"] });
    chrome.contextMenus.create({ id: LINK, title: "Save link to Persona", contexts: ["link", "image"] });
    chrome.contextMenus.create({ id: PAGE, title: "Save this page to Persona", contexts: ["page", "frame"] });
    chrome.contextMenus.create({ id: LEARN, title: "Persona: learn from this sent email", contexts: ["page", "frame"], documentUrlPatterns: ["https://mail.google.com/*"] });
    chrome.contextMenus.create({ id: CHECK, title: "Check with Persona", contexts: ["editable"], documentUrlPatterns: ["https://mail.google.com/*"] });
  });
  const { address } = await chrome.storage.local.get("address");
  if (!address && DEFAULT_ADDRESS) await chrome.storage.local.set({ address: DEFAULT_ADDRESS });
  await refreshBadge();
});

chrome.runtime.onStartup.addListener(refreshBadge);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU && tab) void capture(tab, { selectionText: info.selectionText });
  if (info.menuItemId === LINK) void openSheet({ link: info.linkUrl || info.srcUrl, src: "extension-link", from: tab?.url }, tab);
  if (info.menuItemId === PAGE && tab) void savePage(tab);
  if (info.menuItemId === LEARN && tab) void learnFromSent(tab);
  if (info.menuItemId === CHECK && tab) void checkDraft(tab);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  const t = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!t) return;
  if (command === MENU) void capture(t, {});
  if (command === PAGE) void savePage(t);
  if (command === REGION) void regionShot(t);
});

// From the popup: "Save from this tab".
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "refresh-badge") {
    refreshBadge().then(() => reply({ ok: true }));
    return true;
  }
  if (msg?.type === "save-page" || msg?.type === "region-shot") {
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      reply(tab ? await (msg.type === "save-page" ? savePage(tab) : regionShot(tab)) : { ok: false, message: "No tab to save." });
    })();
    return true;
  }
  if (msg?.type === "learn-sent" || msg?.type === "check-draft") {
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      reply(tab ? await (msg.type === "learn-sent" ? learnFromSent(tab) : checkDraft(tab)) : { ok: false, message: "No tab." });
    })();
    return true;
  }
  if (msg?.type === "file-saved") {
    recordFile(msg.result, msg.entry).then((count) => reply({ count }));
    return true;
  }
  if (msg?.type === "downloads-on") {
    listenForDownloads();
    reply({ ok: !!chrome.downloads });
    return false;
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
  await toast(tab, result.ok ? (payload?.app === "gmail" ? "Subject saved ✓" : "Saved ✓") : failWords(result.message), result.ok);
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

// Toasts are 3 words at most; the full reason is in the popup.
const failWords = (message) => (message === NOT_SET_UP ? "Not set up" : "Not saved");

async function toast(tab, text, ok) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: showToast, args: [text, ok] });
  } catch {
    // No toast on pages Chrome keeps closed; the badge and the popup still show the result.
  }
}

// ---------------------------------------------------------------------------
// Files

// The save sheet, in a small window of its own (it stays open while you type a note).
export async function openSheet(params, tab) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  let pos = {};
  try {
    const w = tab?.windowId !== undefined ? await chrome.windows.get(tab.windowId) : await chrome.windows.getLastFocused();
    if (w?.left !== undefined && w.width) pos = { left: Math.max(0, w.left + w.width - 470), top: (w.top ?? 0) + 70 };
  } catch { /* default position */ }
  const opts = { url: `save.html?${q}`, type: "popup", width: 440, height: 600, focused: true };
  // Near the top right of your window; where Chrome picks if that's off screen.
  return chrome.windows.create({ ...opts, ...pos }).catch(() => chrome.windows.create(opts));
}

async function setUp() {
  const s = await chrome.storage.local.get(["address", "key"]);
  return !!(s.address && s.key);
}

async function stash(payload) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await chrome.storage.session.set({ [`pending:${id}`]: payload });
  return id;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The image-shrinking rule every save path shares (see lib/shrink-shared.ts).
const SHRINK_EDGE = 2000;
const SHRINK_OVER = 600_000;
const blobToDataUrl = async (blob) => {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(bin)}`;
};
// Chrome allows two captures a second: wait and retry instead of failing.
async function captureTab(windowId, opts) {
  for (let i = 0; ; i++) {
    try {
      return await chrome.tabs.captureVisibleTab(windowId, opts);
    } catch (e) {
      if (i >= 3 || !/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/.test(String(e?.message ?? e))) throw e;
      await wait(600);
    }
  }
}
const bitmapOf = async (dataUrl) => createImageBitmap(await (await fetch(dataUrl)).blob());

// "Save this page": a PDF, GitHub file or Google Doc is saved as the file itself.
// Anything else (Claude artifacts included): its readable text plus a full-page screenshot.
export async function savePage(tab) {
  if (!(await setUp())) {
    await toast(tab, "Not set up", false);
    return { ok: false, message: NOT_SET_UP };
  }
  if (pageIsFile(tab.url || "")) {
    await openSheet({ link: tab.url, src: "extension-page", title: tab.title }, tab);
    return { ok: true, message: "file" };
  }
  if (!/^https?:/i.test(tab.url || "")) {
    const message = "Chrome doesn't let extensions save its own pages. Open a web page and try again.";
    await recordFile({ ok: false, message }, { name: tab.title || "page", app: "page" });
    return { ok: false, message };
  }
  let text = "";
  let title = tab.title || "";
  try {
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: readablePage });
    const parts = frames.map((f) => f?.result).filter((r) => r?.text);
    text = parts.map((r) => r.text).filter((t, i, a) => a.indexOf(t) === i).join("\n\n");
    title = frames[0]?.result?.title || title;
  } catch { /* the screenshot still works */ }
  let shot = null;
  try {
    shot = await fullPageShot(tab);
  } catch (e) {
    console.warn("Persona: full-page screenshot failed", e);
  }
  const header = `# ${title || tab.url}\n\n${tab.url}\n\n`;
  const pending = shot
    ? { filename: screenshotName(title).replace(/\.png$/, ".jpg"), mime: "image/jpeg", dataUrl: shot, text: header + text, title, source_url: tab.url, src: "extension-page", what: "page" }
    : { filename: nameFromTitle(title || hostOf(tab.url), ".md"), mime: "text/markdown", dataUrl: `data:text/markdown;base64,${btoa(unescape(encodeURIComponent(header + text)))}`, title, source_url: tab.url, src: "extension-page", what: "page" };
  if (!shot && !text) {
    const message = "Not saved: Chrome wouldn't let Persona read this page.";
    await toast(tab, "Not saved", false);
    return { ok: false, message };
  }
  await openSheet({ p: await stash(pending), src: "extension-page" }, tab);
  return { ok: true, message: "sheet" };
}

// Scroll and capture the page a screen at a time, then stitch the screens
// into one JPEG (at most 10 screens and 1280 px wide, so it fits one upload).
export async function fullPageShot(tab, maxScreens = 10) {
  const run = async (func, args = []) => (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }))[0]?.result;
  const m = await run(() => {
    const el = document.scrollingElement || document.documentElement;
    return { h: el.scrollHeight, vh: innerHeight, vw: innerWidth, x: scrollX, y: scrollY };
  });
  const screens = Math.max(1, Math.min(maxScreens, Math.ceil(m.h / m.vh)));
  const shots = [];
  try {
    for (let i = 0; i < screens; i++) {
      const y = await run((to, first) => {
        // After the first screen, hide sticky headers so they don't repeat down the page.
        if (!first && !window.__personaHidden) {
          window.__personaHidden = [];
          for (const el of document.querySelectorAll("body *")) {
            const p = getComputedStyle(el).position;
            if (p === "fixed" || p === "sticky") { window.__personaHidden.push([el, el.style.visibility]); el.style.visibility = "hidden"; }
          }
        }
        scrollTo(0, to);
        return scrollY;
      }, [i * m.vh, i === 0]);
      await wait(i === 0 ? 150 : 550); // Chrome allows two captures a second
      shots.push({ y, url: await captureTab(tab.windowId, { format: "jpeg", quality: 80 }) });
      if (y + m.vh >= m.h) break;
    }
  } finally {
    await run((x, y) => {
      for (const [el, v] of window.__personaHidden ?? []) el.style.visibility = v;
      delete window.__personaHidden;
      scrollTo(x, y);
    }, [m.x, m.y]).catch(() => {});
  }
  const first = await bitmapOf(shots[0].url);
  const scale = Math.min(1, 1280 / first.width) * (first.width / m.vw);
  const last = shots[shots.length - 1];
  const height = Math.min(Math.round((last.y + m.vh) * scale), 16000);
  const canvas = new OffscreenCanvas(Math.round(m.vw * scale), height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const s of shots) {
    const bmp = s === shots[0] ? first : await bitmapOf(s.url);
    ctx.drawImage(bmp, 0, Math.round(s.y * scale), canvas.width, Math.round(m.vh * scale));
  }
  for (const q of [0.72, 0.55, 0.4]) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: q });
    if (blob.size <= MAX_UPLOAD - 300_000) return blobToDataUrl(blob);
  }
  throw new Error("the page is too long to screenshot in one upload");
}

// Alt+Shift+X: drag a box; the box is saved as an image (default place: the Inbox).
export async function regionShot(tab) {
  if (!(await setUp())) {
    await toast(tab, "Not set up", false);
    return { ok: false, message: NOT_SET_UP };
  }
  let box;
  try {
    [{ result: box }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pickRegion, args: [SCREENSHOT_WARNING] });
  } catch {
    const message = "Chrome doesn't let extensions capture this page. Open a web page and try again.";
    return { ok: false, message };
  }
  if (!box) return { ok: false, message: "Cancelled." };
  const full = await captureTab(tab.windowId, { format: "png" });
  const bmp = await bitmapOf(full);
  const k = box === "full" ? 1 : box.dpr || 1;
  const sx = box === "full" ? 0 : Math.max(0, Math.round(box.x * k)), sy = box === "full" ? 0 : Math.max(0, Math.round(box.y * k));
  const sw = box === "full" ? bmp.width : Math.min(bmp.width - sx, Math.round(box.w * k)), sh = box === "full" ? bmp.height : Math.min(bmp.height - sy, Math.round(box.h * k));
  // Shrink before upload, like every other path: small crops stay PNG; anything
  // over 600 KB becomes a JPEG (0.8) with its long edge at most 2000 px.
  const fit = Math.min(1, SHRINK_EDGE / Math.max(sw, sh));
  const c = new OffscreenCanvas(Math.max(1, Math.round(sw * fit)), Math.max(1, Math.round(sh * fit)));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  let blob = fit === 1 ? await c.convertToBlob({ type: "image/png" }) : null;
  if (!blob || blob.size > SHRINK_OVER) blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.8 });
  const dataUrl = await blobToDataUrl(blob);
  const jpeg = dataUrl.startsWith("data:image/jpeg");
  const name = screenshotName(tab.title);
  await openSheet({ p: await stash({ filename: jpeg ? name.replace(/\.png$/, ".jpg") : name, mime: jpeg ? "image/jpeg" : "image/png", dataUrl, title: tab.title, source_url: tab.url, src: "extension-screenshot", what: "screenshot" }), src: "extension-screenshot" }, tab);
  return { ok: true, message: "sheet" };
}

// Saved files count toward today's badge and show in the popup's Recent list.
async function recordFile(result, entry) {
  const s = await chrome.storage.local.get(["history", "day", "count"]);
  const day = todayKey();
  const count = (s.day === day ? s.count ?? 0 : 0) + (result?.ok ? 1 : 0);
  await chrome.storage.local.set({
    history: pushHistory(s.history, {
      kind: "file", id: result?.id, at: new Date().toISOString(), ok: !!result?.ok, message: result?.message,
      preview: entry?.name ?? "file", app: entry?.app ?? "file", url: entry?.url,
    }),
    day, count, failed: !result?.ok, lastError: result?.ok ? null : result?.message,
  });
  await refreshBadge();
  return count;
}

// Downloads (optional permissions "downloads" and "notifications", asked for
// in the popup when you turn the prompt on).
const pendingDownloads = new Map();
let listening = false;

export function listenForDownloads() {
  if (listening || !chrome.downloads?.onChanged || !chrome.notifications) return;
  listening = true;
  chrome.downloads.onChanged.addListener(onDownloadChanged);
  chrome.notifications.onButtonClicked.addListener(onNotificationButton);
  chrome.notifications.onClicked.addListener((nid) => void onNotificationButton(nid, 1));
}
listenForDownloads();
chrome.permissions.onAdded.addListener(() => listenForDownloads());

async function onDownloadChanged(delta) {
  if (delta.state?.current !== "complete") return;
  const [item] = await chrome.downloads.search({ id: delta.id });
  await promptForDownload(item);
}

export async function promptForDownload(item) {
  const { downloadMode } = await chrome.storage.local.get("downloadMode");
  const p = downloadPrompt(item, downloadMode ?? DEFAULT_DOWNLOAD_MODE, chrome.runtime.id);
  if (!p) return null;
  const nid = `dl:${item.id}:${Date.now()}`;
  await chrome.storage.session.set({ [nid]: { url: p.url, name: p.name, mime: item.mime, kind: p.kind } });
  const opts = { type: "basic", iconUrl: "icons/icon128.png", title: p.title, message: p.message, priority: 1 };
  if (p.buttons.length) opts.buttons = p.buttons.map((title) => ({ title }));
  await chrome.notifications.create(nid, opts);
  pendingDownloads.set(nid, p);
  return { id: nid, ...p };
}

async function onNotificationButton(nid, index) {
  if (!nid.startsWith("dl:")) return;
  const d = (await chrome.storage.session.get(nid))[nid];
  await chrome.storage.session.remove(nid);
  chrome.notifications.clear(nid);
  if (!d || d.kind !== "refetch") return;
  if (index === 1) return void openSheet({ link: d.url, src: "extension-download", name: d.name });
  await quickSaveDownload(d);
}

// "Save" on the notification: fetch it again and file it with your usual place for downloads.
export async function quickSaveDownload(d) {
  const settings = await chrome.storage.local.get(["address", "key", "dest:extension-download"]);
  const destination = settings["dest:extension-download"] || "auto";
  let r;
  if (!settings.address || !settings.key) r = { ok: false, message: NOT_SET_UP };
  else {
    const origin = `${new URL(d.url).origin}/*`;
    const signedIn = await chrome.permissions.contains({ origins: [origin] }).catch(() => false);
    const got = await fetchFile(d.url, { credentials: signedIn ? "include" : "omit" });
    const base = { filename: d.name, destination, source: "extension-download", source_url: d.url };
    r = got.ok && got.blob.size <= MAX_UPLOAD
      ? await uploadFile(settings, { ...base, blob: got.blob })
      : await saveByUrl(settings, { ...base, url: d.url });
  }
  await recordFile(r, { name: d.name, app: "download", url: d.url });
  await chrome.notifications.create(`done:${Date.now()}`, {
    type: "basic", iconUrl: "icons/icon128.png", title: r.ok ? "Saved ✓" : "Not saved", message: r.ok ? d.name : r.message, priority: r.ok ? 0 : 2,
  }).catch(() => {});
  return r;
}

// For the automated tests (they can't click Chrome's own menus, notifications or shortcuts).
globalThis.personaCapture = capture;
globalThis.personaRefreshBadge = refreshBadge;
globalThis.personaSavePage = savePage;
globalThis.personaRegionShot = regionShot;
globalThis.personaOpenSheet = openSheet;
globalThis.personaPromptForDownload = promptForDownload;
globalThis.personaQuickSaveDownload = quickSaveDownload;
globalThis.personaListenForDownloads = listenForDownloads;

// ---------------------------------------------------------------------------
// Gmail: "Learn from this" on a sent email. Sends that one email's body, only when tapped;
// Persona compares it with the AI draft it came from and keeps what changed.
export async function learnFromSent(tab) {
  const settings = await chrome.storage.local.get(["address", "key"]);
  if (!settings.address || !settings.key) return { ok: false, message: NOT_SET_UP };
  if (gmailView(tab.url) !== "sent") {
    await toast(tab, "Open a sent email", false);
    return { ok: false, message: "Open a sent email in Gmail first." };
  }
  let email;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabSentEmail });
    email = r?.result;
  } catch { /* Gmail not readable right now */ }
  if (!email?.text) {
    await toast(tab, "No email open", false);
    return { ok: false, message: "Open a sent email in Gmail first." };
  }
  const r = await sendCapture(settings, { subject: email.subject, to: email.to, text: email.text }, fetch, 20000, "/api/capture/sent");
  await toast(tab, r.ok ? (r.changes ? `Learned ${r.changes} change${r.changes === 1 ? "" : "s"}` : "Nothing changed") : r.status === 200 ? "No matching draft" : "Not sent", r.ok);
  return r;
}
globalThis.personaLearnFromSent = learnFromSent;

// Gmail: "Check with Persona" on a draft. Reads the draft being written, only when tapped,
// and shows the lessons it breaks in a small box on the page. Nothing is stored.
export async function checkDraft(tab) {
  const settings = await chrome.storage.local.get(["address", "key"]);
  if (!settings.address || !settings.key) return { ok: false, message: NOT_SET_UP };
  if (!gmailView(tab.url)) {
    await toast(tab, "Open Gmail", false);
    return { ok: false, message: "Open a draft in Gmail first." };
  }
  let draft;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabDraft });
    draft = r?.result;
  } catch { /* Gmail not readable right now */ }
  if (!draft?.text) {
    await toast(tab, "No draft open", false);
    return { ok: false, message: "Open a draft in Gmail first." };
  }
  const r = await sendCapture(settings, { subject: draft.subject, text: draft.text }, fetch, 20000, "/api/capture/check");
  if (!r.ok) {
    await toast(tab, "Not checked", false);
    return r;
  }
  const misses = r.misses || [];
  const title = misses.length ? `Breaks ${misses.length} lesson${misses.length > 1 ? "s" : ""}` : "All lessons followed";
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: showMisses, args: [misses, title] }).catch(() => {});
  return { ...r, misses, message: title };
}
globalThis.personaCheckDraft = checkDraft;
