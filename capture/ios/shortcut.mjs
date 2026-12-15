// The one prebuilt "Save to Persona" shortcut, from source. No key inside it:
// Connect (on /capture) runs it once with the person's capture key, and it
// keeps the key in iCloud Drive → Shortcuts/Persona/key.txt.
//
//   If input is text starting with "pcap_" → save key, ping, show "Connected ✓", stop
//   Read key.txt (if missing → notification "Open Persona → Capture → Connect", stop)
//   If no input (Back Tap) → Take Screenshot
//   Ask for Input "Note? (optional)"
//   Repeat with each item:
//     URL   → POST /api/capture       (JSON: url, note, source=ios-share)
//     Text  → POST /api/capture       (JSON: text, note, source=ios-share)
//     Image → JPEG 0.8, long edge 2000, then as a file
//     else  → POST /api/capture/file  (Form: file, note, source=ios-share)
//     Show notification with the server's text reply
//
// scripts/build-shortcut.mjs writes it as capture/ios/save-to-persona.plist;
// scripts/sign-shortcut.sh signs it on a Mac (owner-only, once).

export const SHORTCUT_NAME = "Save to Persona";
export const KEY_PATH = "Persona/key.txt";
export const DEFAULT_SITE = "https://persona-demo-tau.vercel.app";
export const NO_KEY = "Key not connected. Open Persona → Capture → Connect.";
export const INPUT_CLASSES = ["WFImageContentItem", "WFGenericFileContentItem", "WFPDFContentItem", "WFURLContentItem", "WFStringContentItem"];

// Fixed ids, so the file is the same every build.
let n = 0;
const uuid = () => `9E1A0000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

const OBJ = "￼"; // where a variable sits inside a text field
const att = (v) => ({ Value: v, WFSerializationType: "WFTextTokenAttachment" });
const input = () => ({ Type: "ExtensionInput" });
const named = (name) => ({ Type: "Variable", VariableName: name });
const out = (uuid, name) => ({ Type: "ActionOutput", OutputUUID: uuid, OutputName: name });
// Text with variables: parts are strings or variable references.
function text(...parts) {
  let string = "";
  const attachmentsByRange = {};
  for (const p of parts) {
    if (typeof p === "string") string += p;
    else { attachmentsByRange[`{${string.length}, 1}`] = p; string += OBJ; }
  }
  return { Value: { string, attachmentsByRange }, WFSerializationType: "WFTextTokenString" };
}
const dict = (items) => ({
  Value: { WFDictionaryFieldValueItems: items.map(([k, v, type = 0]) => ({ WFItemType: type, WFKey: text(k), WFValue: typeof v === "string" ? text(v) : v.WFSerializationType ? v : type === 5 ? att(v) : text(v) })) },
  WFSerializationType: "WFDictionaryFieldValue",
});
const act = (id, params = {}) => ({ WFWorkflowActionIdentifier: `is.workflow.actions.${id}`, WFWorkflowActionParameters: params });
const cond = { is: 4, beginsWith: 8, hasAnyValue: 100, hasNoValue: 101 };

function ifBlock(subject, condition, value, then, otherwise) {
  const g = uuid();
  const start = { WFControlFlowMode: 0, GroupingIdentifier: g, WFCondition: condition, WFInput: { Type: "Variable", Variable: att(subject) } };
  if (value !== undefined) start.WFConditionalActionString = value;
  return [
    act("conditional", start),
    ...then,
    ...(otherwise ? [act("conditional", { WFControlFlowMode: 1, GroupingIdentifier: g }), ...otherwise] : []),
    act("conditional", { WFControlFlowMode: 2, GroupingIdentifier: g, UUID: uuid() }),
  ];
}

function post(site, path, bodyType, fields) {
  const id = uuid();
  const params = {
    UUID: id, WFURL: `${site}${path}?reply=text`, WFHTTPMethod: "POST", ShowHeaders: true,
    WFHTTPHeaders: dict([["Authorization", text("Bearer ", named("key"))]]),
    WFHTTPBodyType: bodyType,
  };
  params[bodyType === "JSON" ? "WFJSONValues" : "WFFormValues"] = dict(fields);
  return { id, action: act("downloadurl", params) };
}
const notify = (body) => act("notification", { WFNotificationActionTitle: "Persona", WFNotificationActionBody: body });
const stop = () => act("exit");

export function buildShortcut(site = DEFAULT_SITE) {
  n = 0;
  site = site.replace(/\/+$/, "");
  const note = named("note");
  const item = named("Repeat Item");

  // 1. Connect: the key arrives as text.
  const named1 = uuid(), ping = post(site, "/api/capture/ping", "JSON", [["source", "ios-shortcut"]]);
  const connect = [
    act("setvariable", { WFVariableName: "key", WFInput: att(input()) }),
    act("setitemname", { UUID: named1, WFInput: att(input()), WFName: "key.txt" }),
    act("documentpicker.save", { WFInput: att(out(named1, "Renamed Item")), WFAskWhereToSave: false, WFFileDestinationPath: KEY_PATH, WFSaveFileOverwrite: true }),
    ping.action,
    notify(text(out(ping.id, "Contents of URL"))),
    stop(),
  ];

  // 2. The saved key (none: say how to connect, and stop).
  const getFile = uuid(), keyText = uuid();
  const readKey = [
    act("documentpicker.open", { UUID: getFile, WFGetFilePath: KEY_PATH, WFFileErrorIfNotFound: false, WFShowFilePicker: false }),
    ...ifBlock(out(getFile, "File"), cond.hasNoValue, undefined, [notify(text(NO_KEY)), stop()]),
    act("detect.text", { UUID: keyText, WFInput: att(out(getFile, "File")) }),
    act("setvariable", { WFVariableName: "key", WFInput: att(out(keyText, "Text")) }),
  ];

  // 3. What to save: what was shared, or (Back Tap, no input) a screenshot.
  const shot = uuid();
  const items = ifBlock(input(), cond.hasAnyValue, undefined,
    [act("setvariable", { WFVariableName: "items", WFInput: att(input()) })],
    [act("takescreenshot", { UUID: shot }), act("setvariable", { WFVariableName: "items", WFInput: att(out(shot, "Screenshot")) })]);

  // 4. One optional note for everything shared at once.
  const ask = uuid();
  const askNote = [
    act("ask", { UUID: ask, WFAskActionPrompt: "Note? (optional)", WFInputType: "Text", WFAskActionDefaultAnswer: "" }),
    act("setvariable", { WFVariableName: "note", WFInput: att(out(ask, "Provided Input")) }),
  ];

  // 5. Each item: a link or text is a note; anything else is a file (images shrunk first).
  const type = uuid(), resized = uuid(), jpeg = uuid();
  const url = post(site, "/api/capture", "JSON", [["url", text(item)], ["note", text(note)], ["source", "ios-share"]]);
  const txt = post(site, "/api/capture", "JSON", [["text", text(item)], ["note", text(note)], ["source", "ios-share"]]);
  const file = post(site, "/api/capture/file", "Form", [["file", named("file"), 5], ["note", text(note)], ["source", "ios-share"]]);
  const g = uuid();
  const each = [
    act("repeat.each", { WFControlFlowMode: 0, GroupingIdentifier: g, WFInput: att(named("items")) }),
    act("getitemtype", { UUID: type, WFInput: att(item) }),
    ...ifBlock(out(type, "Type"), cond.is, "URL", [url.action, notify(text(out(url.id, "Contents of URL")))], [
      ...ifBlock(out(type, "Type"), cond.is, "Text", [txt.action, notify(text(out(txt.id, "Contents of URL")))], [
        ...ifBlock(out(type, "Type"), cond.is, "Image", [
          act("image.resize", { UUID: resized, WFImage: att(item), WFImageResizeKey: "Longest Edge", WFImageResizeLength: "2000" }),
          act("image.convert", { UUID: jpeg, WFInput: att(out(resized, "Resized Image")), WFImageFormat: "JPEG", WFImageCompressionQuality: 0.8, WFImagePreserveMetadata: false }),
          act("setvariable", { WFVariableName: "file", WFInput: att(out(jpeg, "Converted Image")) }),
        ], [act("setvariable", { WFVariableName: "file", WFInput: att(item) })]),
        file.action,
        notify(text(out(file.id, "Contents of URL"))),
      ]),
    ]),
    act("repeat.each", { WFControlFlowMode: 2, GroupingIdentifier: g, UUID: uuid() }),
  ];

  return {
    WFWorkflowName: SHORTCUT_NAME,
    WFWorkflowClientVersion: "2302.0.4",
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 255, WFWorkflowIconGlyphNumber: 59511 },
    WFWorkflowImportQuestions: [],
    WFWorkflowTypes: ["ActionExtension", "QuickActions"],
    WFQuickActionSurfaces: ["Finder", "Services"],
    WFWorkflowInputContentItemClasses: INPUT_CLASSES,
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowActions: [
      ...ifBlock(input(), cond.beginsWith, "pcap_", connect),
      ...readKey,
      ...items,
      ...askNote,
      ...each,
    ],
  };
}

// XML property list.
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function node(v, pad) {
  const p = "\t".repeat(pad);
  if (Array.isArray(v)) return v.length ? `${p}<array>\n${v.map((x) => node(x, pad + 1)).join("")}${p}</array>\n` : `${p}<array/>\n`;
  if (v === true || v === false) return `${p}<${v}/>\n`;
  if (typeof v === "number") return Number.isInteger(v) ? `${p}<integer>${v}</integer>\n` : `${p}<real>${v}</real>\n`;
  if (typeof v === "string") return `${p}<string>${esc(v)}</string>\n`;
  const keys = Object.keys(v);
  if (!keys.length) return `${p}<dict/>\n`;
  return `${p}<dict>\n${keys.map((k) => `${p}\t<key>${esc(k)}</key>\n${node(v[k], pad + 1)}`).join("")}${p}</dict>\n`;
}
export function toPlist(obj) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${node(obj, 0)}</plist>\n`;
}
