// What the vault web page talks to.
//   GET                -> the whole workspace as JSON (polled every 2 seconds)
//   GET ?download=1    -> the same, as a downloadable file (Export JSON)
//   POST {action: ...} -> edit, delete, reset, save as demo start, clear all, demo mode
import { loadWorkspace, putItem, deleteItem, putAccount, deleteAccount, putRun, resetToDemoStart, saveAsDemoStart, clearAll, setConfig, logError } from "@/lib/repo";
import { storageMode } from "@/lib/kv";
import { isValidSecret, WRONG_SECRET, newId, now } from "@/lib/util";
import { initialLessonStatus } from "@/lib/judging";
import type { Item, Account, Axis, Outcome, Scope } from "@/lib/types";
import { kitItems, proposeGroupings } from "@/lib/accounts";
import { findKit } from "@/lib/kits";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string }> };
const deny = () => Response.json({ error: WRONG_SECRET }, { status: 404 });

export async function GET(req: Request, { params }: Ctx) {
  if (!isValidSecret((await params).secret)) return deny();
  const ws = await loadWorkspace();
  if (new URL(req.url).searchParams.get("download")) {
    return new Response(JSON.stringify(ws, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="persona-workspace-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  }
  return Response.json({ ws, storage: storageMode }, { headers: { "Cache-Control": "no-store" } });
}

type Body =
  | { action: "reset" | "saveStart" | "clear" }
  | { action: "demoMode"; on: boolean }
  | { action: "item.update"; id: string; patch: Partial<Item> }
  | { action: "item.delete"; id: string }
  | { action: "account.update"; slug: string; patch: Partial<Account> }
  | { action: "account.delete"; slug: string }
  | { action: "axes.set"; axes: Axis[] }
  | { action: "kit.apply"; kit: string }
  | { action: "groups.propose" }
  | { action: "groups.apply"; groups: { label: string; accounts: string[] }[] }
  | { action: "group.rename"; from: string; to: string }
  | { action: "run.outcome"; id: string; outcome: Outcome | null; note?: string }
  | { action: "lesson.keep"; id: string }
  | { action: "lesson.promote"; id: string }
  | { action: "lesson.fromRun"; runId: string; text: string; scope: "me" | "team" | "account" };

export async function POST(req: Request, { params }: Ctx) {
  if (!isValidSecret((await params).secret)) return deny();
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
      case "account.update": {
        const ws = await loadWorkspace();
        const a = ws.accounts.find((x) => x.slug === body.slug);
        if (!a) throw new Error("that account no longer exists");
        await putAccount({ ...a, ...body.patch, slug: a.slug });
        break;
      }
      case "account.delete": await deleteAccount(body.slug); break;
      case "axes.set": await setConfig({ axes: body.axes.filter((a) => a.name.trim()) }); break;
      case "kit.apply": {
        const kit = findKit(body.kit);
        if (!kit) throw new Error(`no starter kit called "${body.kit}"`);
        const ws = await loadWorkspace();
        await Promise.all(kitItems(ws, kit.id, "team").map(putItem));
        await setConfig({ kit: kit.id, axes: ws.config.axes.length ? ws.config.axes : kit.axes });
        break;
      }
      case "groups.propose": {
        const ws = await loadWorkspace();
        return Response.json({ ws, storage: storageMode, proposal: proposeGroupings(ws) });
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
      case "group.rename": {
        const ws = await loadWorkspace();
        await Promise.all(ws.accounts.filter((a) => a.group === body.from).map((a) => putAccount({ ...a, group: body.to.trim() })));
        break;
      }
      case "run.outcome": {
        const ws = await loadWorkspace();
        const r = ws.runs.find((x) => x.id === body.id);
        if (!r) throw new Error("that run no longer exists");
        await putRun(body.outcome
          ? { ...r, outcome: body.outcome, outcomeNote: body.note?.trim() || undefined, outcomeAt: now() }
          : { ...r, outcome: undefined, outcomeNote: undefined, outcomeAt: undefined });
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
  return Response.json({ ws: await loadWorkspace(), storage: storageMode });
}
