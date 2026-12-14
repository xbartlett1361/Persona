// The universal six: every account gets a value on each, in every kit, stored as facts.
import type { Axis } from "../types";

export const UNIVERSAL_AXES: Axis[] = [
  { id: "who_pays", name: "Who pays", hint: "consumer / SMB / mid-market / enterprise / government" },
  { id: "deal_size", name: "Deal size", hint: "under $50 / $50–5K / $5–50K / $50K+" },
  { id: "demand", name: "Demand", hint: "searching (capture) / not searching (create)" },
  { id: "shows_3s", name: "Shows in 3 seconds", hint: "visual / needs a demo / invisible" },
  { id: "trust", name: "Trust needed", hint: "impulse / considered / high-stakes" },
  { id: "time_to_value", name: "Time to value", hint: "minutes / days / months" },
];
