// The admin page's server side: list, create, clone, switch, reset and delete workspaces.
//   GET                 -> every workspace with counts, plus starter kits
//   POST {action: ...}  -> create | activate | rename | reset | saveStart | delete | expiry
import { WRONG_SECRET } from "@/lib/util";
import { resolveAccess } from "@/lib/access";
import { listWorkspaces, createWorkspace, deleteWorkspace, setActive, renameWorkspace, resetWorkspace, saveWorkspaceStart, purgeExpired, workspaceStats, setExpiry, createFor, newInviteFor, ensureDemo, moveDemoOut } from "@/lib/workspaces";
import { activeId } from "@/lib/scope";
import { KITS } from "@/lib/kits";
import { logError } from "@/lib/repo";
import { blobMode, OWNER_STORAGE_LINE } from "@/lib/blobstore";
import { kv } from "@/lib/kv";
import { dbHealth } from "@/lib/health";
import { recentOwnerLog } from "@/lib/ownerlog";
import { stageMetrics } from "@/lib/metrics";
import { loadWorkspace } from "@/lib/repo";
import { inWorkspace } from "@/lib/scope";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string }> };
const deny = () => Response.json({ error: WRONG_SECRET }, { status: 403 });

async function state(purged: string[] = []) {
  const health = await dbHealth();
  // No database: show the red banner alone (every other number would come from the database).
  if (!health.connected) return { workspaces: [], kits: KITS.map((k) => ({ id: k.id, name: k.name })), purged, health };
  const active = await activeId();
  const list = await listWorkspaces();
  // Never the workspace secrets: a lost link is replaced with a new invite.
  const workspaces = await Promise.all(list.map(async ({ secret: _s, ...w }) => ({ ...w, active: w.id === active, stats: await workspaceStats(w.id) })));
  // Demo data still in My workspace (before the one-time move): what would move, so you can check first.
  const pending = await moveDemoOut({ dryRun: true });
  const demo = pending.moved.items.length + pending.moved.accounts.length + pending.moved.runs.length ? pending : undefined;
  // Owner-only: file storage isn't connected, or it refused uploads lately (they went to the database instead).
  const failing = blobMode() === "vercel" ? (await kv().lrange<{ at: string }>("persona:storage-errors", 1))[0] : undefined;
  const storage = blobMode() !== "vercel" ? OWNER_STORAGE_LINE
    : failing && Date.parse(failing.at) > Date.now() - 86_400_000 ? `File storage refused an upload ${failing.at.slice(0, 16).replace("T", " ")} UTC: Vercel → Storage → Blob → check the store` : undefined;
  // First-stage numbers, per workspace (never the Demo: it's sample data).
  const metrics = await Promise.all(list.filter((w) => w.kind !== "demo").map(async (w) => ({ id: w.id, name: w.name, ...stageMetrics(await inWorkspace(w.id, loadWorkspace), w) })));
  return { workspaces, kits: KITS.map((k) => ({ id: k.id, name: k.name })), purged, storage, health, log: await recentOwnerLog(), demo, metrics };
}

// Owner only: a workspace secret or a session never opens /admin.
const isOwner = async (req: Request, ctx: Ctx) => (await resolveAccess((await ctx.params).secret, req))?.owner === true;

export async function GET(req: Request, ctx: Ctx) {
  if (!(await isOwner(req, ctx))) return deny();
  const up = (await dbHealth()).connected;
  const purged = up ? await purgeExpired() : [];
  if (up) await ensureDemo(); // the Demo workspace exists from the first visit
  return Response.json(await state(purged), { headers: { "Cache-Control": "no-store" } });
}

type Body =
  | { action: "create"; name: string; kind?: "mine" | "prospect"; from: string; days?: number | null }
  | { action: "activate" | "reset" | "saveStart" | "delete"; id: string }
  | { action: "rename"; id: string; name: string }
  | { action: "expiry"; id: string; days: number | null }
  | { action: "invite"; name: string; from: string }
  | { action: "newInvite"; id: string }
  | { action: "demoMove" };

export async function POST(req: Request, ctx: Ctx) {
  if (!(await isOwner(req, ctx))) return deny();
  const b = (await req.json()) as Body;
  const origin = new URL(req.url).origin;
  const fromOf = (f: string) => (f === "mine" ? { mine: true as const } : f.startsWith("kit:") ? { kit: f.slice(4) } : { empty: true as const });
  try {
    switch (b.action) {
      case "create": {
        const w = await createWorkspace({ name: b.name, kind: b.kind, from: fromOf(b.from), deleteAfterDays: b.days });
        return Response.json({ ...(await state()), message: `Created "${w.name}".` });
      }
      case "activate": await setActive(b.id); break;
      case "rename": await renameWorkspace(b.id, b.name); break;
      case "reset": await resetWorkspace(b.id); break;
      case "saveStart": await saveWorkspaceStart(b.id); break;
      case "expiry": await setExpiry(b.id, b.days); break;
      case "delete": {
        const name = (await listWorkspaces()).find((w) => w.id === b.id)?.name ?? b.id;
        const r = await deleteWorkspace(b.id);
        return Response.json({ ...(await state()), message: `Deleted "${name}": ${r.removedKeys} keys and ${r.removedBlobs} files removed · ${r.left} keys left.`, left: r.left });
      }
      case "invite": {
        const { meta, invite } = await createFor(b.name, fromOf(b.from === "mine" ? "empty" : b.from));
        return Response.json({ ...(await state()), message: `Created "${meta.name}". Send them the link below.`, invite: { id: meta.id, name: meta.name, link: `${origin}/join/${invite}` } });
      }
      case "newInvite": {
        const t = await newInviteFor(b.id);
        const name = (await listWorkspaces()).find((w) => w.id === b.id)?.name ?? b.id;
        return Response.json({ ...(await state()), message: "New one-time link below. Older unused links still work until they expire.", invite: { id: b.id, name, link: `${origin}/join/${t}` } });
      }
      case "demoMove": {
        const r = await moveDemoOut();
        return Response.json({ ...(await state()), message: `Moved to Demo: ${r.moved.items.length} items, ${r.moved.accounts.length} accounts, ${r.moved.runs.length} runs. My workspace: ${r.before.items} → ${r.after.items} items.` });
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(`admin ${b.action}`, msg);
    return Response.json({ error: `Couldn't ${b.action}: ${msg}` }, { status: 500 });
  }
  return Response.json(await state());
}
