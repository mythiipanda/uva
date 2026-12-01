import type {
  GameSettings,
  PlayerCustomization,
  QualityLevel,
  Season,
} from "@/types/game";

export const INTERFACE_STORAGE_KEY = "uva-simulator:interface";
export const INTERFACE_STORAGE_VERSION = 1;

export interface PersistedSlice {
  settings: GameSettings;
  customization: PlayerCustomization;
  discoveredLandmarks: string[];
  foundMarks: string[];
}

const QUALITIES: QualityLevel[] = ["low", "medium", "high"];
const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];
const TIMES: GameSettings["timeOfDay"][] = ["live", "dawn", "day", "sunset", "night"];
const HATS: PlayerCustomization["hat"][] = ["none", "cap", "beanie", "cavalier"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isColor(value: unknown): value is string {
  return typeof value === "string" && /^(#[0-9a-fA-F]{3,8}|var\(|rgb|hsl|[a-zA-Z]+$)/.test(value.trim());
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function parseSettings(raw: unknown): GameSettings | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    quality: QUALITIES.includes(raw.quality as QualityLevel) ? (raw.quality as QualityLevel) : "high",
    season: SEASONS.includes(raw.season as Season) ? (raw.season as Season) : "autumn",
    timeOfDay: TIMES.includes(raw.timeOfDay as GameSettings["timeOfDay"])
      ? (raw.timeOfDay as GameSettings["timeOfDay"])
      : "day",
    sound: typeof raw.sound === "boolean" ? raw.sound : true,
    reducedMotion: typeof raw.reducedMotion === "boolean" ? raw.reducedMotion : false,
    firstPerson: typeof raw.firstPerson === "boolean" ? raw.firstPerson : false,
  };
}

function parseCustomization(raw: unknown): PlayerCustomization | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    displayName: typeof raw.displayName === "string" && raw.displayName.trim() ? raw.displayName.slice(0, 24) : "Wahoo",
    skinTone: isColor(raw.skinTone) ? raw.skinTone : "#C68642",
    shirtColor: isColor(raw.shirtColor) ? raw.shirtColor : "#E57200",
    pantsColor: isColor(raw.pantsColor) ? raw.pantsColor : "#232D4B",
    hat: HATS.includes(raw.hat as PlayerCustomization["hat"]) ? (raw.hat as PlayerCustomization["hat"]) : "cap",
  };
}

/**
 * Validates whatever landed in storage at the boundary. Unknown shapes are
 * dropped field by field rather than trusted, so a stale or hand-edited blob
 * can never wedge the shell.
 */
export function parsePersistedSlice(raw: unknown): Partial<PersistedSlice> {
  if (!isRecord(raw)) return {};
  const out: Partial<PersistedSlice> = {};
  const settings = parseSettings(raw.settings);
  if (settings) out.settings = settings;
  const customization = parseCustomization(raw.customization);
  if (customization) out.customization = customization;
  if (Array.isArray(raw.discoveredLandmarks)) out.discoveredLandmarks = stringList(raw.discoveredLandmarks);
  if (Array.isArray(raw.foundMarks)) out.foundMarks = stringList(raw.foundMarks);
  return out;
}

export function serializePersistedSlice(slice: PersistedSlice): string {
  return JSON.stringify(slice);
}
