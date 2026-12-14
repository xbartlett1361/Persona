"use client";
// Plays: for each group of accounts, which formula, which angle, and why.
// Team → Plays lists one row per group; a row opens the reason and the examples
// that prove it. An account's drawer shows its group and the play it gets.
import type { Workspace, Item, Account } from "@/lib/types";
import { playsOf, playFor, playLine } from "@/lib/model";
import { Card, type CardData } from "./Card";
import { Grid, Tile, type TileData } from "./ui";
import type { Send } from "./cards";

function playTile(p: Item): TileData {
  const pl = p.play!;
  return {
    key: `item:${p.id}`, title: pl.group,
    badges: [
      { text: pl.formula, tone: "type" },
      { text: pl.angle, tone: "client" },
      { text: String(pl.examples.length), tone: "team", label: `${pl.examples.length} example${pl.examples.length === 1 ? "" : "s"}` },
    ],
  };
}

export function PlaysList({ ws, isFlash, openKey }: { ws: Workspace; isFlash: (k: string) => boolean; openKey: (k: string) => void }) {
  const plays = playsOf(ws).sort((a, b) => Number(!!a.starter) - Number(!!b.starter) || a.play!.group.localeCompare(b.play!.group));
  return (
    <Grid label="Plays" empty="No plays yet">
      {plays.map((p) => <Tile key={p.id} t={playTile(p)} flash={isFlash(`item:${p.id}`)} onOpen={() => openKey(`item:${p.id}`)} />)}
    </Grid>
  );
}

function playCard(p: Item, send: Send): CardData {
  const pl = p.play!;
  return {
    key: `item:${p.id}`,
    title: playLine(p),
    body: pl.reason,
    badges: [{ text: pl.formula, tone: "type" }, ...(p.starter ? [{ text: "starter", tone: "client" as const }] : [])],
    meta: p.sources?.length ? `from ${p.sources.join(", ")}` : undefined,
    fields: [
      { name: "formula", label: "Formula", value: pl.formula },
      { name: "angle", label: "Angle", value: pl.angle },
      { name: "reason", label: "Why", value: pl.reason, multiline: true },
    ],
    onSave: async (d) => {
      const play = { ...pl, formula: d.formula.trim() || pl.formula, angle: d.angle.trim() || pl.angle, reason: d.reason.trim() || pl.reason };
      await send({ action: "item.update", id: p.id, patch: { play, title: `${play.group} → ${play.angle}`, body: play.reason } });
    },
    onDelete: () => send({ action: "item.delete", id: p.id }).then(() => undefined),
  };
}

export function PlayDetail({ ws, p, send, flash, openKey, isFlash }: { ws: Workspace; p: Item; send: Send; flash: boolean; openKey: (k: string) => void; isFlash: (k: string) => boolean }) {
  const examples = p.play!.examples.map((id) => ws.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const accounts = ws.accounts.filter((a) => a.group && a.group.toLowerCase() === p.play!.group.toLowerCase());
  return (
    <>
      <Card c={playCard(p, send)} flash={flash} />
      <h3>Examples <span className="count">{examples.length}</span></h3>
      <Grid label="Examples" empty="None yet">
        {examples.map((e) => <Tile key={e.id} t={{ key: `item:${e.id}`, title: e.title }} flash={isFlash(`item:${e.id}`)} onOpen={() => openKey(`item:${e.id}`)} />)}
      </Grid>
      {accounts.length > 0 && (
        <>
          <h3>In this group <span className="count">{accounts.length}</span></h3>
          <Grid label="Accounts">
            {accounts.map((a) => <Tile key={a.slug} t={{ key: `account:${a.slug}`, title: a.name }} flash={isFlash(`account:${a.slug}`)} onOpen={() => openKey(`account:${a.slug}`)} />)}
          </Grid>
        </>
      )}
    </>
  );
}

// The account's group and the play it gets.
export function AccountPlay({ ws, a, openKey }: { ws: Workspace; a: Account; openKey: (k: string) => void }) {
  const hit = playFor(ws, a);
  if (!hit && !a.group) return null;
  return (
    <div className="account-play" data-play={hit?.play.id ?? ""}>
      <h3>Play</h3>
      {hit ? (
        <Tile t={{ key: `item:${hit.play.id}`, title: playLine(hit.play), badges: [{ text: hit.play.play!.formula, tone: "type" }, ...(hit.how === "signals" ? [{ text: "by signals", tone: "client" as const }] : [])] }}
          flash={false} onOpen={() => openKey(`item:${hit.play.id}`)} />
      ) : (
        <p className="tile-empty">{a.group} · no play yet</p>
      )}
    </div>
  );
}
