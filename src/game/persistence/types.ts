import type { QuestProgress } from "../../types/game.js";

export const SAVE_VERSION = 4;
export const DEFAULT_SAVE_KEY = "uva-simulator:save";

/** Gameplay progress beyond the shared QuestProgress contract. */
export interface PersistedGameplay {
  sevenAwakened: boolean;
  bucketCompleted: string[];
  paintsApplied: number;
  saberTags: number;
  saberComboBest: number;
  emotesUsed: string[];
  runsCompleted: string[];
  eventsAttended: string[];
  echoesFound: string[];
  traditionsHonored: string[];
  hecklersRepelled: number;
}

/** Current on-disk save shape. */
export interface PersistedSave {
  version: typeof SAVE_VERSION;
  savedAt: string;
  progress: QuestProgress;
  gameplay: PersistedGameplay;
}

/** Minimal storage contract so tests and SSR can inject a stand-in. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type LoadSource = "default" | "loaded" | "migrated" | "recovered";

export interface LoadResult {
  save: PersistedSave;
  source: LoadSource;
}

export interface PersistenceSystem {
  load(): LoadResult;
  save(save: PersistedSave): boolean;
  reset(): PersistedSave;
  hasSave(): boolean;
}

export function defaultGameplay(): PersistedGameplay {
  return {
    sevenAwakened: false,
    bucketCompleted: [],
    paintsApplied: 0,
    saberTags: 0,
    saberComboBest: 0,
    emotesUsed: [],
    runsCompleted: [],
    eventsAttended: [],
    echoesFound: [],
    traditionsHonored: [],
    hecklersRepelled: 0,
  };
}

export function defaultProgress(): QuestProgress {
  return {
    discoveredLandmarks: [],
    foundSevenMarks: [],
    unlockedGlide: false,
    unlockedFoamSaber: false,
    bestTimesMs: {},
    betaBridgePaintIndex: 0,
  };
}

export function defaultSave(savedAt: string): PersistedSave {
  return {
    version: SAVE_VERSION,
    savedAt,
    progress: defaultProgress(),
    gameplay: defaultGameplay(),
  };
}
