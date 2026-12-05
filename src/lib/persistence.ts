import { DEFAULT_GAME_SETTINGS } from "@/types/game";
import type {
  GameSettings,
  PlayerCustomization,
  QualityPreference,
  Season,
} from "@/types/game";
import { DEFAULT_CUSTOMIZATION, defaultSettings } from "./interface";

export const INTERFACE_STORAGE_KEY = "uva-simulator:interface";
export const INTERFACE_STORAGE_VERSION = 2;

export interface PersistedSlice {
  settings: GameSettings;
  customization: PlayerCustomization;
  discoveredLandmarks: string[];
}

const QUALITY_PREFERENCES: QualityPreference[] = ["auto", "low", "medium", "high"];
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
    qualityPreference: QUALITY_PREFERENCES.includes(raw.qualityPreference as QualityPreference)
      ? (raw.qualityPreference as QualityPreference)
      : DEFAULT_GAME_SETTINGS.qualityPreference,
    season: SEASONS.includes(raw.season as Season) ? (raw.season as Season) : DEFAULT_GAME_SETTINGS.season,
    timeOfDay: TIMES.includes(raw.timeOfDay as GameSettings["timeOfDay"])
      ? (raw.timeOfDay as GameSettings["timeOfDay"])
      : DEFAULT_GAME_SETTINGS.timeOfDay,
    sound: typeof raw.sound === "boolean" ? raw.sound : DEFAULT_GAME_SETTINGS.sound,
    reducedMotion: typeof raw.reducedMotion === "boolean" ? raw.reducedMotion : DEFAULT_GAME_SETTINGS.reducedMotion,
    firstPerson: typeof raw.firstPerson === "boolean" ? raw.firstPerson : DEFAULT_GAME_SETTINGS.firstPerson,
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
  return out;
}

function renameV1QualitySetting(raw: unknown): unknown {
  if (!isRecord(raw) || !isRecord(raw.settings)) return raw;
  if ("qualityPreference" in raw.settings || !("quality" in raw.settings)) return raw;
  const settings: Record<string, unknown> = { ...raw.settings, qualityPreference: raw.settings.quality };
  delete settings.quality;
  return { ...raw, settings };
}

export function migratePersistedSlice(raw: unknown, version: number): PersistedSlice {
  const renamed = version < INTERFACE_STORAGE_VERSION ? renameV1QualitySetting(raw) : raw;
  const parsed = parsePersistedSlice(renamed);
  return {
    settings: parsed.settings ?? defaultSettings(),
    customization: parsed.customization ?? DEFAULT_CUSTOMIZATION,
    discoveredLandmarks: parsed.discoveredLandmarks ?? [],
  };
}

export function serializePersistedSlice(slice: PersistedSlice): string {
  return JSON.stringify(slice);
}
