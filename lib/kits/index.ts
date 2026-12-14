// The list of starter kits. Add a kit by adding a file and one line here.
import growthAgency from "./growth-agency";
import foundingGtm from "./founding-gtm";
import type { Kit } from "./types";

export const KITS: Kit[] = [growthAgency, foundingGtm];
export const DEFAULT_KIT = growthAgency;
export const findKit = (id?: string) => KITS.find((k) => k.id === id);
