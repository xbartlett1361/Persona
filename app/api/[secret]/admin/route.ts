// The admin page's server side: list, create, clone, switch, reset and delete workspaces.
//   GET                 -> every workspace with counts, plus starter kits
//   POST {action: ...}  -> create | activate | rename | reset | saveStart | delete | expiry
import { isValidSecret, WRONG_SECRET } from "@/lib/util";
import { listWorkspaces, createWorkspace, deleteWorkspace, setActive, renameWorkspace, resetWorkspace, saveWorkspaceStart, purgeExpired, workspaceStats, setExpiry } from "@/lib/workspaces";
import { activeId } from "@/lib/scope";
import { KITS } from "@/lib/kits";
import { logError } from "@/lib/repo";
import { blobMode, OWNER_STORAGE_LINE } from "@/lib/blobstore";
import { kv } from "@/lib/kv";
import { dbHealth } from "@/lib/health";
import { recentOwnerLog } from "@/lib/ownerlog";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string }> };
const deny = () => Response.json({ error: WRONG_SECRET }, { status: 403 });

async function state(purged: string[] = []) {
  const health = await dbHealth();
  // No database: show the red banner alone (every other number would come from the database).
  if (!health.connected) return { workspaces: [], kits: KITS.map((k) => ({ id: k.id, name: k.name })), purged, health };
  const active = await activeId();
  const list = await listWorkspaces();
  const workspaces = await Promise.all(list.map(async (w) => ({ ...w, active: w.id === active, stats: await workspaceStats(w.id) })));
  // Owner-only: file storage isn't connected, or it refused uploads lately (they went to the database instead).
  const failing = blobMode() === "vercel" ? (await kv().lrange<{ at: string }>("persona:storage-errors", 1))[0] : undefined;
  const storage = blobMode() !== "vercel" ? OWNER_STORAGE_LINE
    : failing && Date.parse(failing.at) > Date.now() - 86_400_000 ? `File storage refused an upload ${failing.at.slice(0, 16).replace("T", " ")} UTC: Vercel → Storage → Blob → check the store` : undefined;
  return { workspaces, kits: KITS.map((k) => ({ id: k.id, name: k.name })), purged, storage, health, log: await recentOwnerLog() };
}

export async function GET(_req: Request, { params }: Ctx) {
  if (!isValidSecret((await params).secret)) return deny();
  const purged = (await dbHealth()).connected ? await purgeExpired() : [];
  return Response.json(await state(purged), { headers: { "Cache-Control": "no-store" } });
}

type Body =
  | { action: "create"; name: string; kind?: "mine" | "prospect"; from: string; days?: number | null }
  | { action: "activate" | "reset" | "saveStart" | "delete"; id: string }
  | { action: "rename"; id: string; name: string }
  | { action: "expiry"; id: string; days: number | null };

export async function POST(req: Request, { params }: Ctx) {
  if (!isValidSecret((await params).secret)) return deny();
  const b = (await req.json()) as Body;
  try {
    switch (b.action) {
      case "create": {
        const from = b.from === "mine" ? { mine: true as const } : b.from.startsWith("kit:") ? { kit: b.from.slice(4) } : { empty: true as const };
        const w = await createWorkspace({ name: b.name, kind: b.kind, from, deleteAfterDays: b.days });
        return Response.json({ ...(await state()), message: `Created "${w.name}".` });
      }
      case "activate": await setActive(b.id); break;
      case "rename": await renameWorkspace(b.id, b.name); break;
      case "reset": await resetWorkspace(b.id); break;
      case "saveStart": await saveWorkspaceStart(b.id); break;
      case "expiry": await setExpiry(b.id, b.days); break;
      case "delete": {
        await deleteWorkspace(b.id);
        return Response.json({ ...(await state()), message: "Deleted, nothing kept." });
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(`admin ${b.action}`, msg);
    return Response.json({ error: `Couldn't ${b.action}: ${msg}` }, { status: 500 });
  }
  return Response.json(await state());
}
