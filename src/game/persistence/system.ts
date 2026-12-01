import { isRecord } from "@/types/realtime";
import type { QuestProgress } from "@/types/game";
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

function isQuestProgress(value: unknown): value is QuestProgress {
  if (!isRecord(value)) return false;
  const bestTimes = value.bestTimesMs;
  const bestTimesOk =
    isRecord(bestTimes) && Object.values(bestTimes).every((n) => typeof n === "number" && n > 0);
  return (
    isStringArray(value.discoveredLandmarks) &&
    isStringArray(value.foundSevenMarks) &&
    typeof value.unlockedGlide === "boolean" &&
    typeof value.unlockedFoamSaber === "boolean" &&
    bestTimesOk &&
    typeof value.betaBridgePaintIndex === "number" &&
    Number.isInteger(value.betaBridgePaintIndex) &&
    value.betaBridgePaintIndex >= 0
  );
}

/** Version-2 gameplay shape: everything but the traditions layer. */
interface PersistedGameplayV2 {
  sevenAwakened: boolean;
  bucketCompleted: string[];
  paintsApplied: number;
  saberTags: number;
  saberComboBest: number;
  emotesUsed: string[];
  runsCompleted: string[];
  eventsAttended: string[];
}

function isGameplayV2(value: unknown): value is PersistedGameplayV2 {
  if (!isRecord(value)) return false;
  return (
    typeof value.sevenAwakened === "boolean" &&
    isStringArray(value.bucketCompleted) &&
    typeof value.paintsApplied === "number" &&
    value.paintsApplied >= 0 &&
    typeof value.saberTags === "number" &&
    value.saberTags >= 0 &&
    typeof value.saberComboBest === "number" &&
    value.saberComboBest >= 0 &&
    isStringArray(value.emotesUsed) &&
    isStringArray(value.runsCompleted) &&
    isStringArray(value.eventsAttended)
  );
}

/** Version-3 gameplay shape: everything but the heckler tally. */
interface PersistedGameplayV3 extends PersistedGameplayV2 {
  echoesFound: string[];
  traditionsHonored: string[];
}

function isGameplayV3(value: unknown): value is PersistedGameplayV3 {
  if (!isRecord(value)) return false;
  return (
    isGameplayV2(value) &&
    isStringArray(value.echoesFound) &&
    isStringArray(value.traditionsHonored)
  );
}

function isGameplay(value: unknown): value is PersistedGameplay {
  if (!isRecord(value)) return false;
  return (
    isGameplayV3(value) &&
    typeof value.hecklersRepelled === "number" &&
    value.hecklersRepelled >= 0
  );
}

/** Version 1 shipped with only progress; gameplay fields fill from defaults. */
function migrateFromV1(raw: Record<string, unknown>): PersistedSave | null {
  if (!isQuestProgress(raw.progress)) return null;
  return {
    version: SAVE_VERSION,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date(0).toISOString(),
    progress: raw.progress,
    gameplay: defaultGameplay(),
  };
}

/** Version 2 predates echoes and traditions; the new lists start empty. */
function migrateFromV2(raw: Record<string, unknown>): PersistedSave | null {
  if (!isQuestProgress(raw.progress) || !isGameplayV2(raw.gameplay)) return null;
  return {
    version: SAVE_VERSION,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date(0).toISOString(),
    progress: raw.progress,
    gameplay: { ...raw.gameplay, echoesFound: [], traditionsHonored: [], hecklersRepelled: 0 },
  };
}

/** Version 3 predates the Hokie heckler; the repel tally starts at zero. */
function migrateFromV3(raw: Record<string, unknown>): PersistedSave | null {
  if (!isQuestProgress(raw.progress) || !isGameplayV3(raw.gameplay)) return null;
  return {
    version: SAVE_VERSION,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date(0).toISOString(),
    progress: raw.progress,
    gameplay: { ...raw.gameplay, hecklersRepelled: 0 },
  };
}

function parseSave(raw: unknown): PersistedSave | null {
  if (!isRecord(raw)) return null;
  if (raw.version === 1) return migrateFromV1(raw);
  if (raw.version === 2) return migrateFromV2(raw);
  if (raw.version === 3) return migrateFromV3(raw);
  if (raw.version !== SAVE_VERSION) return null;
  if (typeof raw.savedAt !== "string" || !isQuestProgress(raw.progress) || !isGameplay(raw.gameplay)) {
    return null;
  }
  return {
    version: SAVE_VERSION,
    savedAt: raw.savedAt,
    progress: raw.progress,
    gameplay: raw.gameplay,
  };
}

export interface PersistenceOptions {
  storage?: StorageLike;
  key?: string;
  /** Injectable clock for deterministic tests. */
  now?: () => string;
}

export function createPersistenceSystem(options: PersistenceOptions = {}): PersistenceSystem {
  const storage = resolveStorage(options.storage);
  const key = options.key ?? DEFAULT_SAVE_KEY;
  const now = options.now ?? (() => new Date().toISOString());

  function load(): LoadResult {
    let rawText: string | null;
    try {
      rawText = storage.getItem(key);
    } catch {
      return { save: defaultSave(now()), source: "recovered" };
    }
    if (rawText === null) return { save: defaultSave(now()), source: "default" };

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return { save: defaultSave(now()), source: "recovered" };
    }
    if (!isRecord(parsedJson)) return { save: defaultSave(now()), source: "recovered" };

    const parsed = parseSave(parsedJson);
    if (!parsed) return { save: defaultSave(now()), source: "recovered" };
    return { save: parsed, source: parsedJson.version === SAVE_VERSION ? "loaded" : "migrated" };
  }

  function save(save: PersistedSave): boolean {
    const stamped: PersistedSave = { ...save, savedAt: now() };
    try {
      storage.setItem(key, JSON.stringify(stamped));
      return true;
    } catch {
      return false;
    }
  }

  function reset(): PersistedSave {
    try {
      storage.removeItem(key);
    } catch {
      // A failed remove still yields a clean in-memory save.
    }
    return defaultSave(now());
  }

  function hasSave(): boolean {
    try {
      return storage.getItem(key) !== null;
    } catch {
      return false;
    }
  }

  return { load, save, reset, hasSave };
}
