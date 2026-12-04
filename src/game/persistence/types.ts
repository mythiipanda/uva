import type { QuestProgress } from "@/types/game";

/** Save schema version. v5 is the first product-truth schema: it stores only
 * legitimate walking-simulator progress and ignores retired hidden/collectible
 * fields when reading v1-v4 saves. */
export const SAVE_VERSION = 5;
export const DEFAULT_SAVE_KEY = "uva-simulator:save";

/** Non-transform gameplay stats and completion state persisted between sessions. */
export interface PersistedGameplay {
  bucketCompleted: string[];
  /** Count of paint jobs the local player personally applied. */
  paintsApplied: number;
  emotesUsed: string[];
  eventsAttended: string[];
  traditionsHonored: string[];
}

export interface PersistedSave {
  version: number;
  savedAt: string;
  progress: QuestProgress;
  gameplay: PersistedGameplay;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type LoadSource = "none" | "loaded" | "migrated" | "corrupt";

export interface LoadResult {
  save: PersistedSave | null;
  source: LoadSource;
}

export interface PersistenceSystem {
  load(): LoadResult;
  save(progress: QuestProgress, gameplay: PersistedGameplay): void;
  reset(): void;
  readonly storage: StorageLike;
}

export function defaultGameplay(): PersistedGameplay {
  return {
    bucketCompleted: [],
    paintsApplied: 0,
    emotesUsed: [],
    eventsAttended: [],
    traditionsHonored: [],
  };
}

export function defaultProgress(): QuestProgress {
  return {
    discoveredLandmarks: [],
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
