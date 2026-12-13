// Getting data out of Persona and back in: full JSON, a markdown zip, a CSV of
// accounts for Clay or a spreadsheet, a member's offboarding export, and import.
import { zipSync, strToU8 } from "fflate";
import type { Workspace, Item, Account } from "./types";
import { axesOf } from "./accounts";
import { slugify } from "./util";

// ---------- CSV (Clay, Sheets, Excel) ----------

const cell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function accountsCsv(ws: Workspace): string {
  const axes = axesOf(ws);
  const rows = ws.accounts.filter((a) => !a.sample || ws.config.demoMode);
  const head = ["name", "slug", "group", ...axes.map((a) => a.name), "owner", "brief", "updated_at"];
  const body = rows.map((a) => [a.name, a.slug, a.group ?? "", ...axes.map((x) => a.signals?.[x.id] ?? ""), a.owner, a.brief, a.updatedAt].map(cell).join(","));
  return [head.map(cell).join(","), ...body].join("\r\n") + "\r\n";
}

// ---------- markdown zip ----------

const front = (o: Record<string, unknown>) =>
  `---\n${Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\n`;

function itemMd(i: Item): string {
  return front({ id: i.id, type: i.type, scope: i.scope, owner: i.owner, status: i.status, source: i.source, tasks: i.tasks, account: i.account, sample: i.sample || undefined, updated: i.updatedAt })
    + `# ${i.title}\n\n${i.body}\n`
    + (i.patternNotes ? `\n## Pattern notes\n\n${i.patternNotes}\n` : "")
    + (i.why ? `\n## Why it worked\n\n${i.why}\n` : "");
}
function accountMd(a: Account, ws: Workspace): string {
  const axes = axesOf(ws);
  return front({ slug: a.slug, group: a.group, owner: a.owner, sample: a.sample || undefined, updated: a.updatedAt })
    + `# ${a.name}\n\n${a.brief}\n\n## Signals\n\n${axes.map((x) => `- ${x.name}: ${a.signals?.[x.id] ?? "?"}`).join("\n")}\n`;
}

const folder = (i: Item) =>
  i.scope === "team" ? `team/${i.type}s` : i.scope === "me" ? `people/${i.owner}/${i.type}s` : `accounts/${i.scope.slice(8)}/${i.type}s`;

export function markdownZip(ws: Workspace, filter: (i: Item) => boolean = () => true): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  const put = (path: string, text: string) => {
    let p = path, n = 2;
    while (used.has(p)) p = path.replace(/\.md$/, `-${n++}.md`);
    used.add(p);
    files[p] = strToU8(text);
  };
  for (const i of ws.items.filter(filter)) put(`${folder(i)}/${slugify(i.title).slice(0, 60) || i.id}.md`, itemMd(i));
  for (const a of ws.accounts) put(`accounts/${a.slug}/brief.md`, accountMd(a, ws));
  put("README.md", `# Persona export\n\nExported ${new Date().toISOString()}.\n\n- team/: the shared playbook, lessons and examples\n- people/NAME/: personal sections and lessons\n- accounts/SLUG/: each account's brief, lessons and examples\n\nThe JSON export (persona-workspace.json) is the one to import back.\n`);
  put("persona-workspace.json", JSON.stringify(ws, null, 2));
  return zipSync(files, { level: 6 });
}

// ---------- offboarding ----------

// Everything that belongs to one person: their personal items, lessons and
// examples they saved, and their runs. Team material isn't theirs to take.
export function memberExport(ws: Workspace, id: string) {
  const m = ws.members.find((x) => x.id === id);
  if (!m) throw new Error(`no member called "${id}"`);
  return {
    exportedAt: new Date().toISOString(),
    member: m,
    personal: ws.items.filter((i) => i.scope === "me" && i.owner === id),
    savedToTeam: ws.items.filter((i) => i.scope !== "me" && i.owner === id && (i.type === "lesson" || i.type === "example")),
    runs: ws.runs.filter((r) => r.user === id),
  };
}

// ---------- import ----------

// Accepts a full JSON export. Checks the shape before anything is replaced.
export function parseImport(data: unknown): Workspace {
  const w = data as Partial<Workspace>;
  const bad = (why: string) => new Error(`that file isn't a Persona export (${why})`);
  if (!w || typeof w !== "object") throw bad("not JSON object");
  if (!w.config || w.config.schema !== 2) throw bad("missing config, or from an older version");
  for (const k of ["items", "accounts", "members", "runs"] as const) if (!Array.isArray(w[k])) throw bad(`no ${k} list`);
  for (const i of w.items!) if (!i.id || !i.type || !i.scope || typeof i.title !== "string") throw bad(`an item is missing id, type, scope or title`);
  for (const a of w.accounts!) if (!a.slug || !a.name) throw bad("an account is missing slug or name");
  for (const m of w.members!) if (!m.id) throw bad("a member is missing an id");
  for (const r of w.runs!) if (!r.id) throw bad("a run is missing an id");
  return w as Workspace;
}
