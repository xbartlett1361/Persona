// What the vault web page talks to.
//   GET                -> the whole workspace as JSON (polled every 2 seconds)
//   GET ?download=1    -> the same, as a downloadable file (Export JSON)
//   POST {action: ...} -> edit, delete, reset, save as demo start, clear all, demo mode
import { loadWorkspace, putItem, deleteItem, putAccount, deleteAccount, resetToDemoStart, saveAsDemoStart, clearAll, setConfig, logError } from "@/lib/repo";
import { storageMode } from "@/lib/kv";
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import type { Item, Account, Axis } from "@/lib/types";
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
  | { action: "group.rename"; from: string; to: string };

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
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(`vault ${body.action}`, msg);
    return Response.json({ error: `Couldn't ${body.action.replace(".", " ")}: ${msg}` }, { status: 500 });
  }
  return Response.json({ ws: await loadWorkspace(), storage: storageMode });
}
