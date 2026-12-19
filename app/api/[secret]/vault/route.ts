// What the vault web page talks to.
//   GET                -> the whole workspace as JSON (polled every 2 seconds)
//   GET ?download=1    -> the same, as a downloadable file (Export JSON)
//   GET ?format=zip    -> markdown files in a zip (plus the JSON)
//   GET ?format=csv    -> accounts with signals and group (Clay, Sheets)
//   GET ?format=member&id=NAME -> one member's offboarding export
//   GET ?format=skill&id=SYSTEM -> one System as a SKILL.md bundle (Agent Skills), zipped
//   POST {action: ...} -> edit, delete, reset, save as demo start, clear all, demo mode
import { loadWorkspace, putItem, deleteItem, putAccount, deleteAccount, putRun, putMember, putNote, writeWorkspace, resetToDemoStart, saveAsDemoStart, clearAll, setConfig, logError, putThumb, putFile } from "@/lib/repo";
import { moveFile, acceptSuggestion, undoAutoFile, deleteFile, updateFile } from "@/lib/files";
import { parseDestination } from "@/lib/files-shared";
import { blobMode } from "@/lib/blobstore";
import { hasKey } from "@/lib/llm";
import { createSkill, automationBody } from "@/lib/skills";
import { createCaptureKey, startConnect, revokeCaptureKey, listCaptureKeys } from "@/lib/capture";
import { accountsCsv, markdownZip, memberExport, parseImport } from "@/lib/exchange";
import { storageMode } from "@/lib/kv";
import { WRONG_SECRET, newId, now, normalizeUser } from "@/lib/util";
import { initialLessonStatus, promotedByWin } from "@/lib/judging";
import type { Item, Account, Axis, Outcome, Scope, Member, Workspace, Run } from "@/lib/types";
import { proposeGroupings, groupSuggestion } from "@/lib/accounts";
import { switchKit } from "@/lib/setup";
import { getWorkspace } from "@/lib/workspaces";
import { currentId } from "@/lib/scope";
import { scoped, currentAccess, denied } from "@/lib/access";
import { guarded } from "@/lib/db";
import { findKit } from "@/lib/kits";
import { addPlace, moveKind, keepAsAccount } from "@/lib/projects";
import { exportZip, skillName, suggestions, skipEntry } from "@/lib/systems";
import { TASK_TYPES } from "@/lib/routing";
import { PACKS, packView, installPack } from "@/lib/packs";
import { answerCard, undoAuto, decideCandidate, setRunStatus, decideNumber } from "@/lib/run-actions";

export const dynamic = "force-dynamic";

// Who is acting in the vault: the member picked in Settings, if they're in this workspace.
async function byOf(by?: string) {
  const ws = await loadWorkspace();
  const id = normalizeUser(by ?? "");
  return ws.members.find((m) => m.id === id && m.status !== "left")?.id ?? ws.members.find((m) => m.status !== "left")?.id ?? "xander";
}

type Ctx = { params: Promise<{ secret: string }> };
const deny = () => Response.json({ error: WRONG_SECRET }, { status: 403 });

const day = () => new Date().toISOString().slice(0, 10);
const file = (body: BodyInit, type: string, name: string) =>
  new Response(body, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });

async function getImpl(req: Request, { params }: Ctx) {
  if (!currentAccess()) return deny();
  const ws = await loadWorkspace();
  const q = new URL(req.url).searchParams;
  try {
    if (q.get("download")) return file(JSON.stringify(ws, null, 2), "application/json", `persona-workspace-${day()}.json`);
    if (q.get("format") === "zip") return file(new Blob([markdownZip(ws) as BlobPart]), "application/zip", `persona-markdown-${day()}.zip`);
    if (q.get("format") === "csv") return file(accountsCsv(ws), "text/csv; charset=utf-8", `persona-accounts-${day()}.csv`);
    if (q.get("format") === "skill") {
      const i = ws.items.find((x) => x.id === q.get("id") && x.type === "built_system" && x.system);
      if (!i) return Response.json({ error: "No such System." }, { status: 404 });
      return file(new Blob([exportZip(i.system!) as BlobPart]), "application/zip", `${skillName(i.system!)}.zip`);
    }
    if (q.get("format") === "member") {
      const id = normalizeUser(q.get("id") ?? "");
      return file(JSON.stringify(memberExport(ws, id), null, 2), "application/json", `persona-${id}-export-${day()}.json`);
    }
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
  return Response.json(await payload(ws), { headers: { "Cache-Control": "no-store" } });
}

type Body =
  | { action: "reset" | "saveStart" | "clear" }
  | { action: "demoMode"; on: boolean }
  | { action: "item.update"; id: string; patch: Partial<Item> }
  | { action: "item.delete"; id: string }
  | { action: "note.dismiss" | "note.restore"; id: string }
  | { action: "capture.create"; user: string; label?: string }
  | { action: "capture.connect"; user: string }
  | { action: "capture.revoke"; key: string }
  | { action: "prompt.add"; title: string; description?: string; body: string; scope: "team" | "me"; owner: string }
  | { action: "account.update"; slug: string; patch: Partial<Account> }
  | { action: "account.delete"; slug: string }
  | { action: "account.kind"; slug: string; kind: "account" | "project" }
  | { action: "account.keep"; slug: string }
  | { action: "place.add"; name: string; kind: "account" | "project" | "neither"; by?: string }
  | { action: "axes.set"; axes: Axis[] }
  | { action: "kit.apply"; kit: string }
  | { action: "systems.install"; pack: string; ids?: string[]; by?: string }
  | { action: "system.skip"; task_type: string }
  | { action: "groups.propose" }
  | { action: "groups.apply"; groups: { label: string; accounts: string[] }[] }
  | { action: "group.rename"; from: string; to: string }
  | { action: "groups.dismiss"; key: string }
  | { action: "run.outcome"; id: string; outcome: Outcome | null; note?: string }
  | { action: "lesson.keep"; id: string }
  | { action: "lesson.promote"; id: string }
  | { action: "lesson.fromRun"; runId: string; text: string; scope: "me" | "team" | "account" }
  | { action: "skill.fromRun"; runId: string; title: string; scope: "me" | "team"; what_it_saves?: string; answers?: { question: string; answer: string }[] }
  | { action: "member.add"; member: Partial<Member> }
  | { action: "member.update"; id: string; patch: Partial<Member> }
  | { action: "member.offboard" | "member.reactivate"; id: string }
  | { action: "inbox.approve"; id: string; scope: Scope; owner?: string }
  | { action: "lesson.conflict"; id: string; keep: "new" | "old" }
  | { action: "lesson.retire"; id: string }
  | { action: "suggestion.dismiss"; key: string }
  | { action: "suggestion.merge"; key: string; items: string[]; text: string }
  | { action: "suggestion.gap"; key: string; taskType: string; text: string }
  | { action: "suggestion.skill"; key: string; runs: string[]; title: string; body: string; scope: "me" | "team"; owner: string }
  | { action: "import"; ws: Workspace }
  | { action: "file.move"; id: string; destination: string; role?: "deliverable" | "research"; by?: string }
  | { action: "file.accept" | "file.undo" | "file.delete"; id: string; by?: string }
  | { action: "file.update"; id: string; patch: { note?: string; best_candidate?: boolean; pinned?: boolean; role?: "deliverable" | "research"; filename?: string } }
  | { action: "file.thumb"; id: string; dataUrl: string }
  | { action: "aiFiling"; on: boolean }
  | { action: "shortcuts"; mac?: string; ios?: string; chrome?: string }
  | { action: "refresh" }
  | { action: "run.answer"; run: string; card: string; choice: "confirm" | "else" | "discard"; text?: string; by?: string }
  | { action: "run.undo"; run: string; card: string; by?: string }
  | { action: "run.lesson"; run: string; candidate: string; choice: "update" | "me" | "skip"; by?: string }
  | { action: "run.status"; system: string; do: "pause" | "resume" | "retire" | "keep"; local?: boolean; by?: string }
  | { action: "run.number"; system: string; number: string; do: "use_observed" | "keep" | "source"; source?: string; by?: string };

async function postImpl(req: Request, { params }: Ctx) {
  if (!currentAccess()) return deny();
  const body = (await req.json()) as Body;
  try {
    switch (body.action) {
      case "reset": await resetToDemoStart(); break;
      case "saveStart": await saveAsDemoStart(); break;
      case "clear": await clearAll(); break;
      case "demoMode": await setConfig({ demoMode: body.on }); break;
      case "item.update": {
        const ws = await loadWorkspace();
        const item = ws.items.find((i) => i.id === body.id);
        if (!item) throw new Error("that item no longer exists (it may have been deleted)");
        await putItem({ ...item, ...body.patch, id: item.id });
        break;
      }
      case "item.delete": await deleteItem(body.id); break;
      case "note.dismiss":
      case "note.restore": {
        const ws = await loadWorkspace();
        const n = ws.notes?.find((x) => x.id === body.id);
        if (!n) throw new Error("that note no longer exists");
        await putNote({ ...n, status: body.action === "note.dismiss" ? "dismissed" : "unprocessed", resolved_at: body.action === "note.dismiss" ? now() : undefined });
        break;
      }
      case "capture.create": {
        const k = await createCaptureKey(body.user, body.label);
        const ws = await loadWorkspace();
        return Response.json({ ...(await payload(ws)), created: k });
      }
      // Connect (iPhone and Mac): the person's newest key (made if there's none) and a one-time code for /capture/connected.
      case "capture.connect": {
        const user = normalizeUser(body.user ?? "") || "xander";
        const k = (await listCaptureKeys(user)).at(-1) ?? await createCaptureKey(user, "iPhone and Mac");
        const code = await startConnect(k.key);
        const ws = await loadWorkspace();
        return Response.json({ ...(await payload(ws)), connect: { key: k.key, code } });
      }
      case "capture.revoke": await revokeCaptureKey(body.key); break;
      case "prompt.add": {
        const title = body.title?.trim(), text = body.body?.trim();
        if (!title || !text) throw new Error("a prompt needs a name and its text");
        const owner = normalizeUser(body.owner ?? "") || "xander";
        await putItem({
          id: newId("p-"), type: "prompt", scope: body.scope === "me" ? "me" : "team", owner, title, description: body.description?.trim() || undefined,
          body: text, source: "manual", status: "active", createdAt: now(), updatedAt: now(),
        });
        break;
      }
      case "account.update": {
        const ws = await loadWorkspace();
        const a = ws.accounts.find((x) => x.slug === body.slug);
        if (!a) throw new Error("that account no longer exists");
        await putAccount({ ...a, ...body.patch, slug: a.slug });
        break;
      }
      case "account.delete": await deleteAccount(body.slug); break;
      // Projects: move between Accounts and Projects (files, lessons, examples stay), keep as an account, or answer "New account: X?".
      case "account.kind": await moveKind(body.slug, body.kind === "project" ? "project" : "account"); break;
      case "account.keep": await keepAsAccount(body.slug); break;
      case "place.add": {
        if (!["account", "project", "neither"].includes(body.kind)) throw new Error("pick Account, Project or Neither");
        await addPlace(body.name ?? "", body.kind, normalizeUser(body.by ?? "") || "xander");
        break;
      }
      case "axes.set": await setConfig({ axes: body.axes.filter((a) => a.name.trim()) }); break;
      case "kit.apply": {
        const kit = findKit(body.kit);
        if (!kit) throw new Error(`no starter kit called "${body.kit}"`);
        // Switching kits swaps the starter items and axes; anything the team learned stays.
        const ws = await loadWorkspace();
        const sw = switchKit(ws, kit, "team");
        await Promise.all([...sw.remove.map(deleteItem), ...sw.add.map(putItem)]);
        await setConfig({ kit: kit.id, axes: sw.axes, ...(ws.config.segments?.from === "learned" ? {} : { segments: undefined }) });
        break;
      }
      case "systems.install": {
        // v8: onboarding (or Settings) installs a role's System pack. Kinds of job that already have a System keep it.
        const ws = await loadWorkspace();
        const { items } = installPack(ws, body.pack, body.ids, body.by || ws.members[0]?.id || "team");
        await Promise.all(items.map(putItem));
        break;
      }
      case "system.skip": {
        // "Not now" on a System idea in the vault: the same hold as the skip_system tool (2 more runs).
        if (!TASK_TYPES[body.task_type]) throw new Error("Unknown kind of job.");
        const ws = await loadWorkspace();
        await setConfig({ systemSkips: skipEntry(ws, body.task_type, now()) });
        break;
      }
      case "groups.propose": {
        const ws = await loadWorkspace();
        return Response.json({ ...(await payload(ws)), proposal: proposeGroupings(ws) });
      }
      case "groups.apply": {
        const ws = await loadWorkspace();
        for (const g of body.groups) {
          for (const slug of g.accounts) {
            const a = ws.accounts.find((x) => x.slug === slug);
            if (a) await putAccount({ ...a, group: g.label.trim() });
          }
        }
        break;
      }
      case "groups.dismiss": {
        const ws = await loadWorkspace();
        await setConfig({ dismissedGroupings: [...(ws.config.dismissedGroupings ?? []), body.key].slice(-20) });
        break;
      }
      case "group.rename": {
        const ws = await loadWorkspace();
        await Promise.all(ws.accounts.filter((a) => a.group === body.from).map((a) => putAccount({ ...a, group: body.to.trim() })));
        break;
      }
      case "run.outcome": {
        const ws = await loadWorkspace();
        const r = ws.runs.find((x) => x.id === body.id);
        if (!r) throw new Error("that run no longer exists");
        const next: Run = body.outcome
          ? { ...r, outcome: body.outcome, outcomeNote: body.note?.trim() || undefined, outcomeAt: now() }
          : { ...r, outcome: undefined, outcomeNote: undefined, outcomeAt: undefined };
        await putRun(next);
        await Promise.all(promotedByWin({ ...ws, runs: ws.runs.map((x) => (x.id === r.id ? next : x)) }, r.id).map(putItem));
        break;
      }
      case "lesson.keep":
      case "lesson.promote": {
        const ws = await loadWorkspace();
        const l = ws.items.find((i) => i.id === body.id);
        if (!l) throw new Error("that lesson no longer exists");
        await putItem(body.action === "lesson.keep" ? { ...l, flagKeptAt: now() } : { ...l, status: "active" });
        break;
      }
      case "member.add": {
        const ws = await loadWorkspace();
        const id = normalizeUser(body.member.id ?? body.member.name ?? "");
        if (!id) throw new Error("give the member a name (letters, numbers or dashes)");
        if (ws.members.some((m) => m.id === id)) throw new Error(`there's already a member called "${id}"`);
        await putMember({
          id, name: body.member.name?.trim() || id, role: body.member.role?.trim() || "member",
          accounts: (body.member.accounts ?? []).filter((a) => ws.accounts.some((x) => x.slug === a)),
          allAccounts: !!body.member.allAccounts, status: "active", email: body.member.email?.trim().toLowerCase() || undefined, createdAt: now(),
        });
        break;
      }
      case "member.update":
      case "member.offboard":
      case "member.reactivate": {
        const ws = await loadWorkspace();
        const m = ws.members.find((x) => x.id === body.id);
        if (!m) throw new Error("that member no longer exists");
        const next: Member =
          body.action === "member.update" ? { ...m, ...body.patch, id: m.id, email: body.patch.email?.trim().toLowerCase() || (body.patch.email === "" ? undefined : m.email) }
          : body.action === "member.offboard" ? { ...m, status: "left", leftAt: now() }
          : { ...m, status: "active", leftAt: undefined };
        await putMember(next);
        break;
      }
      case "inbox.approve": {
        const ws = await loadWorkspace();
        const l = ws.items.find((i) => i.id === body.id);
        if (!l) throw new Error("that lesson no longer exists");
        const owner = body.scope === "me" ? normalizeUser(body.owner ?? "") : l.owner;
        if (body.scope === "me" && !owner) throw new Error("pick whose personal lesson this is");
        if (body.scope.startsWith("account:") && !ws.accounts.some((a) => `account:${a.slug}` === body.scope)) throw new Error("that account no longer exists");
        // A lesson Persona caught by itself starts as a trial; one win proves it.
        await putItem({ ...l, scope: body.scope, owner: owner === "inbox" ? "team" : owner, status: l.source === "learned" ? "trial" : "active", conflict: undefined });
        break;
      }
      case "lesson.conflict": {
        // The user picks which rule wins: the new one replaces the old (retired), or the new one is dropped.
        const ws = await loadWorkspace();
        const l = ws.items.find((i) => i.id === body.id);
        if (!l?.conflict) throw new Error("that lesson no longer has a conflict");
        const old = ws.items.find((i) => i.id === l.conflict!.with);
        if (body.keep === "new") {
          await putItem({ ...l, status: "active", conflict: undefined, owner: l.owner === "inbox" ? "team" : l.owner });
          if (old) await putItem({ ...old, status: "retired" });
        } else await deleteItem(l.id);
        break;
      }
      case "lesson.retire": {
        const ws = await loadWorkspace();
        const l = ws.items.find((i) => i.id === body.id);
        if (!l) throw new Error("that lesson no longer exists");
        await putItem({ ...l, status: "retired" });
        break;
      }
      case "suggestion.dismiss": {
        const ws = await loadWorkspace();
        await setConfig({ dismissed: [...new Set([...(ws.config.dismissed ?? []), body.key])].slice(-500) });
        break;
      }
      case "suggestion.merge": {
        // The same fix from 2+ people: one team lesson; the personal copies retire.
        const ws = await loadWorkspace();
        const mine = ws.items.filter((i) => body.items.includes(i.id));
        if (mine.length < 2) throw new Error("those lessons no longer exist");
        await putItem({
          id: newId("l-"), type: "lesson", scope: "team", owner: mine[0].owner, title: body.text.trim() || mine[0].title, body: "",
          source: "learned", status: "active", createdAt: now(), updatedAt: now(),
          evidence: mine.map((l) => ({ kind: "fix" as const, run: l.runId, user: l.owner, account: l.account, at: l.createdAt })),
        });
        await Promise.all(mine.map((l) => putItem({ ...l, status: "retired" })));
        break;
      }
      case "suggestion.gap": {
        const ws = await loadWorkspace();
        const text = body.text.trim();
        if (!text) throw new Error("the lesson is empty");
        await putItem({ id: newId("l-"), type: "lesson", scope: "team", owner: "team", title: text, body: "", tasks: [body.taskType], source: "manual", status: "trial", createdAt: now(), updatedAt: now() });
        await setConfig({ dismissed: [...new Set([...(ws.config.dismissed ?? []), body.key])] });
        break;
      }
      case "suggestion.skill": {
        const ws = await loadWorkspace();
        const r = ws.runs.find((x) => body.runs.includes(x.id));
        if (!r) throw new Error("those runs no longer exist");
        await createSkill(normalizeUser(body.owner || r.user), {
          title: body.title.trim() || "My format", scope: body.scope === "team" ? "team" : "me",
          task_types: r.taskType !== "unclear" ? [r.taskType] : [], body_markdown: body.body, run_id: r.id,
        }, "manual");
        await setConfig({ dismissed: [...new Set([...(ws.config.dismissed ?? []), body.key])] });
        break;
      }
      case "file.move": {
        const ws = await loadWorkspace();
        const d = parseDestination(ws, body.destination);
        if (!d || d === "auto") throw new Error(`"${body.destination}" isn't a place in the vault`);
        await moveFile(body.id, d, { role: body.role, by: body.by });
        break;
      }
      case "file.accept": await acceptSuggestion(body.id, body.by); break;
      case "file.undo": await undoAutoFile(body.id); break;
      case "file.delete": await deleteFile(body.id); break;
      case "file.update": await updateFile(body.id, body.patch ?? {}); break;
      case "file.thumb": {
        // The vault renders page 1 of a PDF once (pdf.js) and keeps the small image here.
        if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.dataUrl ?? "") || body.dataUrl.length > 200_000) throw new Error("that thumbnail isn't a small image");
        const ws = await loadWorkspace();
        const f = ws.files?.find((x) => x.id === body.id);
        if (!f) throw new Error("that file no longer exists");
        await putThumb(body.id, body.dataUrl);
        await putFile({ ...f, thumb: true });
        return Response.json({ ok: true });
      }
      case "aiFiling": await setConfig({ aiFiling: !!body.on }); break;
      case "shortcuts": {
        // Only iCloud links to shortcuts: the capture page shows them as Install buttons.
        const link = (v: unknown) => {
          const t = typeof v === "string" ? v.trim() : "";
          if (!t) return undefined;
          if (!/^https:\/\/www\.icloud\.com\/shortcuts\/[A-Za-z0-9]{16,64}(#.*)?$/.test(t)) throw new Error("That isn't an iCloud shortcut link (it starts with https://www.icloud.com/shortcuts/). In Shortcuts: right-click the shortcut → Share → Copy iCloud Link.");
          return t;
        };
        // The extension's Chrome Web Store page (unlisted is fine).
        const store = (v: unknown) => {
          const t = typeof v === "string" ? v.trim() : "";
          if (!t) return undefined;
          if (!/^https:\/\/(chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail)\/([^/?#]+\/)?[a-p]{32}([/?#].*)?$/.test(t)) throw new Error("That isn't a Chrome Web Store link (it starts with https://chromewebstore.google.com/detail/). Copy it from the item's page in the developer dashboard.");
          return t;
        };
        await setConfig({ shortcutLinks: { mac: link(body.mac), ios: link(body.ios), chrome: store(body.chrome) } });
        break;
      }
      case "import": {
        // Replaces everything, so the caller confirms first; the JSON export is the backup.
        await writeWorkspace(parseImport(body.ws));
        break;
      }
      case "skill.fromRun": {
        // "Your 30%" in the run detail: Build for me / Build for the team.
        const ws = await loadWorkspace();
        const r = ws.runs.find((x) => x.id === body.runId);
        if (!r) throw new Error("that run no longer exists");
        const answers = (body.answers ?? []).map((a) => ({ question: String(a.question), answer: String(a.answer ?? "") }));
        await createSkill(r.user, {
          title: String(body.title ?? ""), scope: body.scope === "me" ? "me" : "team",
          task_types: r.taskType && r.taskType !== "unclear" ? [r.taskType] : [],
          body_markdown: automationBody(String(body.what_it_saves ?? ""), answers), answers, run_id: r.id,
        }, "manual");
        break;
      }
      // v10: the same actions the run tools use, as the person viewing the vault.
      case "run.answer": await answerCard(await byOf(body.by), body.run, body.card, body.choice, body.text); break;
      case "run.undo": await undoAuto(await byOf(body.by), body.run, body.card); break;
      case "run.lesson": await decideCandidate(await byOf(body.by), body.run, body.candidate, body.choice); break;
      case "run.status": await setRunStatus(await byOf(body.by), body.system, body.do, body.local); break;
      case "run.number": await decideNumber(await byOf(body.by), body.system, body.number, body.do, body.source); break;
      case "lesson.fromRun": {
        // A correction to a line of a run's rationale becomes a lesson.
        const ws = await loadWorkspace();
        const r = ws.runs.find((x) => x.id === body.runId);
        if (!r) throw new Error("that run no longer exists");
        const text = body.text.trim();
        if (!text) throw new Error("the lesson is empty");
        if (body.scope === "account" && !r.account) throw new Error("this run wasn't for an account");
        const scope: Scope = body.scope === "me" ? "me" : body.scope === "team" ? "team" : `account:${r.account}`;
        await putItem({
          id: newId("l-"), type: "lesson", scope, owner: r.user, title: text, body: "", runId: r.id,
          source: "manual", status: initialLessonStatus(ws, body.scope === "account" ? r.account : undefined, false),
          createdAt: now(), updatedAt: now(),
        });
        break;
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(`vault ${body.action}`, msg);
    return Response.json({ error: `Couldn't ${body.action.replace(".", " ")}: ${msg}` }, { status: 500 });
  }
  return Response.json(await payload(await loadWorkspace()));
}

// The workspace this request is in (never its secret: the page already has the one it was opened with).
async function thisWorkspace() {
  const id = await currentId();
  const { secret: _s, ...meta } = (await getWorkspace(id)) ?? { id, name: "My workspace", kind: "mine" as const, owner: "", createdAt: "" };
  return meta;
}

// What the vault page gets: the workspace, which workspace it is, and any
// pending grouping suggestion.
async function payload(ws: Workspace) {
  return {
    ws, storage: storageMode, workspace: await thisWorkspace(), suggestion: groupSuggestion(ws), captureKeys: await listCaptureKeys(),
    // v8: Systems the work ladder says are worth making (for To review), and the packs to install.
    systemIdeas: suggestions(ws, ws.members[0]?.id ?? "").map(({ task_type, label, line, reason, preview }) => ({ task_type, label, line, reason, preview })),
    packs: PACKS.map((p) => packView(ws, p)),
    files: { blob: blobMode(), anthropicKey: hasKey() },
  };
}

// Pinned to the workspace that was active when the request arrived.
export const GET = (req: Request, ctx: Ctx) => guarded(async () => scoped((await ctx.params).secret, () => getImpl(req, ctx), deny, req));

// Pinned to the workspace that was active when the request arrived.
export const POST = (req: Request, ctx: Ctx) => guarded(async () => scoped((await ctx.params).secret, () => postImpl(req, ctx), deny, req));
