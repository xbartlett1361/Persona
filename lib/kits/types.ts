// What a starter kit is: default axes, playbook items and a sample example for one vertical.
// To add a kit for a new vertical: copy growth-agency.ts, change it, add one line to index.ts.
import type { Axis, ItemType } from "../types";

export type KitItem = { type: ItemType; title: string; body: string; tasks?: string[]; always?: boolean };
export type KitExample = { title: string; body: string; patternNotes: string; why: string; signals: Record<string, string>; group: string; tasks: string[] };

export type Kit = {
  id: string;
  name: string;
  description: string;
  axes: Axis[];
  items: KitItem[];
  example?: KitExample;
};
