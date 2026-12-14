// What a starter kit is: default axes, segments, plays, playbook items and a sample example for one kind of team.
// To add a kit: copy growth-agency.ts, change it, add one line to index.ts.
import type { Axis, ItemType, Rule, Formula, SegmentGroup, StandardArea } from "../types";

export type KitItem = {
  type: ItemType;
  title: string;
  body: string; // rendered from rules or formula when those are given
  tasks?: string[];
  always?: boolean;
  area?: StandardArea; // standards
  rules?: Omit<Rule, "sources">[];
  formula?: Formula;
};
export type KitExample = { title: string; body: string; patternNotes: string; why: string; signals: Record<string, string>; group: string; tasks: string[] };
export type KitPlay = { group: string; formula: string; angle: string; reason: string };

export type Kit = {
  id: string;
  name: string;
  description: string;
  label: "Client" | "Account"; // what an account is called on screen
  axes: Axis[]; // every axis stored as a fact
  active: string[]; // up to 3 axis ids that form the groups
  groups: SegmentGroup[];
  plays: KitPlay[]; // starter plays, one per group, clearly marked as defaults
  items: KitItem[];
  example?: KitExample;
  detect: RegExp; // the deliverable types in an upload that point to this kit
};
