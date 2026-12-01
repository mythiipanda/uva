export { createMemoryStorage, createPersistenceSystem } from "./system";
export type { PersistenceOptions } from "./system";
export {
  DEFAULT_SAVE_KEY,
  SAVE_VERSION,
  defaultGameplay,
  defaultProgress,
  defaultSave,
} from "./types";
export type {
  LoadResult,
  LoadSource,
  PersistedGameplay,
  PersistedSave,
  PersistenceSystem,
  StorageLike,
} from "./types";
