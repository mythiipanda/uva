import { isRecord } from "@/types/realtime";
import type { QuestProgress } from "@/types/game";
import { BUCKET_LIST } from "../quests/catalog";
import {
  DEFAULT_SAVE_KEY,
  SAVE_VERSION,
  defaultGameplay,
  defaultSave,
} from "./types";
import type {
  LoadResult,
  PersistedGameplay,
  PersistedSave,
  PersistenceSystem,
  StorageLike,
} from "./types";

export function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

function resolveStorage(storage?: StorageLike): StorageLike {
  if (storage) return storage;
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Sandboxed or privacy-mode storage can throw on access.
  }
  return createMemoryStorage();
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function stringArrayOrDefault(record: Record<string, unknown>, key: keyof PersistedGameplay & string): string[] | null {
  const value = record[key];
  if (value === undefined) return [];
  return isStringArray(value) ? [...value] : null;
}

function nonNegativeNumberOrDefault(record: Record<string, unknown>, key: "paintsApplied"): number | null {
  const value = record[key];
  if (value === undefined) return 0;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Read the durable portion of progress while deliberately discarding every
 * retired hidden/collectible field from v1-v4 saves. Presence of those legacy
 * fields is tolerated for backward compatibility; they are not copied into the
 * new object identity or exposed downstream. */
function sanitizeProgress(value: unknown): QuestProgress | null {
  if (!isRecord(value)) return null;
  if (!isStringArray(value.discoveredLandmarks)) return null;
  if (
    typeof value.betaBridgePaintIndex !== "number" ||
    !Number.isInteger(value.betaBridgePaintIndex) ||
    value.betaBridgePaintIndex < 0
  ) {
    return null;
  }
  return {
    discoveredLandmarks: [...value.discoveredLandmarks],
    betaBridgePaintIndex: value.betaBridgePaintIndex,
  };
}

/** Read legitimate gameplay counters from any supported save generation.
 * Missing arrays are filled with defaults because v1 had no gameplay object
 * and intermediate versions added surfaces incrementally. Malformed fields
 * invalidate the save rather than guessing at data loss. */
function sanitizeGameplay(value: unknown): PersistedGameplay | null {
  if (value === undefined) return defaultGameplay();
  if (!isRecord(value)) return null;
  const bucketCompleted = stringArrayOrDefault(value, "bucketCompleted");
  const emotesUsed = stringArrayOrDefault(value, "emotesUsed");
  const eventsAttended = stringArrayOrDefault(value, "eventsAttended");
  const traditionsHonored = stringArrayOrDefault(value, "traditionsHonored");
  const paintsApplied = nonNegativeNumberOrDefault(value, "paintsApplied");
  if (
    bucketCompleted === null ||
    emotesUsed === null ||
    eventsAttended === null ||
    traditionsHonored === null ||
    paintsApplied === null
  ) {
    return null;
  }
  const legitimateBucketIds = new Set(BUCKET_LIST.map((entry) => entry.id));
  return {
    bucketCompleted: bucketCompleted.filter((id) => legitimateBucketIds.has(id)),
    paintsApplied,
    emotesUsed,
    eventsAttended,
    traditionsHonored,
  };
}

function sanitizeSave(raw: Record<string, unknown>): PersistedSave | null {
  const progress = sanitizeProgress(raw.progress);
  const gameplay = sanitizeGameplay(raw.gameplay);
  if (progress === null || gameplay === null) return null;
  return {
    version: SAVE_VERSION,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date(0).toISOString(),
    progress,
    gameplay,
  };
}

function parseSave(rawText: string): { save: PersistedSave; migrated: boolean } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.version !== "number") return null;
  if (parsed.version < 1 || parsed.version > SAVE_VERSION) return null;
  const save = sanitizeSave(parsed);
  if (save === null) return null;
  return { save, migrated: parsed.version < SAVE_VERSION };
}

export interface PersistenceOptions {
  key?: string;
  storage?: StorageLike;
  now?: () => string;
}

export function createPersistenceSystem(options: PersistenceOptions = {}): PersistenceSystem {
  const key = options.key ?? DEFAULT_SAVE_KEY;
  const storage = resolveStorage(options.storage);
  const now = options.now ?? (() => new Date().toISOString());

  function load(): LoadResult {
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      return { save: null, source: "corrupt" };
    }
    if (raw === null) return { save: null, source: "none" };
    const parsed = parseSave(raw);
    if (parsed === null) {
      return { save: null, source: "corrupt" };
    }
    if (parsed.migrated) {
      try {
        storage.setItem(key, JSON.stringify(parsed.save));
      } catch {
        // A read-only or full backend still receives the sanitized in-memory save.
      }
    }
    return { save: parsed.save, source: parsed.migrated ? "migrated" : "loaded" };
  }

  function save(progress: QuestProgress, gameplay: PersistedGameplay): void {
    const payload: PersistedSave = {
      version: SAVE_VERSION,
      savedAt: now(),
      progress: {
        discoveredLandmarks: [...progress.discoveredLandmarks],
        betaBridgePaintIndex: progress.betaBridgePaintIndex,
      },
      gameplay: {
        bucketCompleted: [...gameplay.bucketCompleted],
        paintsApplied: gameplay.paintsApplied,
        emotesUsed: [...gameplay.emotesUsed],
        eventsAttended: [...gameplay.eventsAttended],
        traditionsHonored: [...gameplay.traditionsHonored],
      },
    };
    try {
      storage.setItem(key, JSON.stringify(payload));
    } catch {
      // Quota or serialization failure: progression stays in memory, which is
      // the accepted degradation for local saves.
    }
  }

  function reset(): void {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage backend failures on reset.
    }
  }

  return { load, save, reset, storage };
}

export { DEFAULT_SAVE_KEY, SAVE_VERSION, defaultGameplay, defaultSave };
