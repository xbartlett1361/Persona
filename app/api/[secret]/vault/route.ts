// What the vault web page talks to.
//   GET                -> the whole workspace as JSON (polled every 2 seconds)
//   GET ?download=1    -> the same, as a downloadable file (Export JSON)
//   POST {action: ...} -> edit, delete, reset, save as demo start, clear all, demo mode
import { loadWorkspace, putItem, deleteItem, putAccount, deleteAccount, resetToDemoStart, saveAsDemoStart, clearAll, setConfig, logError } from "@/lib/repo";
import { storageMode } from "@/lib/kv";
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import type { Item, Account } from "@/lib/types";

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
  | { action: "account.delete"; slug: string };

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
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(`vault ${body.action}`, msg);
    return Response.json({ error: `Couldn't ${body.action.replace(".", " ")}: ${msg}` }, { status: 500 });
  }
  return Response.json({ ws: await loadWorkspace(), storage: storageMode });
}
