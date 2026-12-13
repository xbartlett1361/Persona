// People have a display name ("Xander", "Jordan Lee": any capitals) and a link
// id ("xander", "jordan-lee") used in their connector URL. Ids are lowercase so
// "Xander" and "xander" are always the same person and old links keep working.
// Browser-safe (no server imports).
import type { Workspace } from "./types";

export function userId(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]+/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
}

// The name to show for an id: the member's display name, else the id itself.
export function displayName(ws: Pick<Workspace, "members">, id: string): string {
  return ws.members.find((m) => m.id === id)?.name || id;
}
