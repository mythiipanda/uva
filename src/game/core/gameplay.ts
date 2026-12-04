import type { GameClock, GameplayWorld } from "../events/types";
import { createSeededRng } from "../npc/schedule";
import { createNpcSystem } from "../npc/system";
import type { DiscState, NpcContext, NpcState, NpcSystem } from "../npc/types";
import { createPersistenceSystem } from "../persistence/system";
import type { LoadSource, StorageLike } from "../persistence/types";
import { createQuestSystem } from "../quests/system";
import type {
  GameplayEvent,
  InteractionOffer,
  QuestContext,
  QuestStateView,
  QuestSystem,
} from "../quests/types";

/** Autosave interval: progress is written at milestones immediately, and any
 * dirty state flushes on this cadence so a closed tab loses little. */
const AUTOSAVE_SECONDS = 25;

export interface GameplayRuntime {
  load(): { source: LoadSource; view: QuestStateView };
  update(dtSeconds: number, ctx: QuestContext): GameplayEvent[];
  updateNpcs(dtSeconds: number, ctx: NpcContext): GameplayEvent[];
  offers(x: number, z: number, clock: GameClock): InteractionOffer[];
  interact(id: string, ctx: QuestContext): GameplayEvent[];
  playEmote(id: string): GameplayEvent[];
  applyRemotePaint(index: number): GameplayEvent[];
  questView(): QuestStateView;
  npcStates(): readonly NpcState[];
  discStates(): readonly DiscState[];
  flush(): void;
  reset(): QuestStateView;
  dispose(): void;
}

export interface GameplayRuntimeOptions {
  storage?: StorageLike;
  now?: () => string;
  rng?: () => number;
}

/**
 * Composition root for the legitimate simulation: quest/event progression,
 * ambient NPCs, and persistence. No hidden collectibles, traversal unlocks,
 * combat actors, or timed challenges are constructed here.
 */
export function createGameplayRuntime(
  world: GameplayWorld,
  options: GameplayRuntimeOptions = {},
): GameplayRuntime {
  const quests: QuestSystem = createQuestSystem(world);
  const persistenceOptions: { storage?: StorageLike; now?: () => string } = {};
  if (options.storage !== undefined) persistenceOptions.storage = options.storage;
  if (options.now !== undefined) persistenceOptions.now = options.now;
  const persistence = createPersistenceSystem(persistenceOptions);
  const npcs: NpcSystem = createNpcSystem(world, { rng: options.rng ?? createSeededRng(1819) });

  let lastSavedAt = 0;
  let accumulated = 0;
  let loaded = false;
  let dirty = false;

  /** Events that represent durable player-visible milestones. */
  const DIRTY_EVENTS = new Set([
    "landmark-discovered",
    "bucket-item-completed",
    "paint-applied",
    "emote",
    "event-entered",
    "tradition-honored",
  ]);
  /** Milestones worth an immediate flush so a refresh doesn't regress state. */
  const FLUSH_EVENTS = new Set(["landmark-discovered", "paint-applied", "tradition-honored"]);

  function writeSave(): void {
    const captured = quests.capture();
    persistence.save(captured.progress, captured.gameplay);
    dirty = false;
    lastSavedAt = accumulated;
  }

  function collect(events: GameplayEvent[]): GameplayEvent[] {
    if (events.some((event) => DIRTY_EVENTS.has(event.type))) dirty = true;
    if (loaded && events.some((event) => FLUSH_EVENTS.has(event.type))) writeSave();
    return events;
  }

  function load(): { source: LoadSource; view: QuestStateView } {
    const { save, source } = persistence.load();
    if (save) {
      quests.restore({ progress: save.progress, gameplay: save.gameplay });
    }
    loaded = true;
    dirty = false;
    lastSavedAt = accumulated;
    return { source, view: quests.snapshot() };
  }

  function update(dtSeconds: number, ctx: QuestContext): GameplayEvent[] {
    accumulated += dtSeconds;
    const events = quests.update(dtSeconds, ctx);
    const out = collect(events);
    if (loaded && dirty && accumulated - lastSavedAt >= AUTOSAVE_SECONDS) writeSave();
    return out;
  }

  function updateNpcs(dtSeconds: number, ctx: NpcContext): GameplayEvent[] {
    npcs.update(dtSeconds, ctx);
    return [];
  }

  function offers(x: number, z: number, clock: GameClock): InteractionOffer[] {
    return quests.interactions(x, z, clock);
  }

  function interact(id: string, ctx: QuestContext): GameplayEvent[] {
    return collect(quests.interact(id, ctx));
  }

  function playEmote(id: string): GameplayEvent[] {
    return collect(quests.playEmote(id));
  }

  function applyRemotePaint(index: number): GameplayEvent[] {
    return collect(quests.applyRemotePaint(index));
  }

  function questView(): QuestStateView {
    return quests.snapshot();
  }

  function npcStates(): readonly NpcState[] {
    return npcs.npcs;
  }

  function discStates(): readonly DiscState[] {
    return npcs.discs;
  }

  function flush(): void {
    if (loaded && dirty) writeSave();
  }

  function reset(): QuestStateView {
    persistence.reset();
    quests.restore({
      progress: { discoveredLandmarks: [], betaBridgePaintIndex: 0 },
      gameplay: {
        bucketCompleted: [],
        paintsApplied: 0,
        emotesUsed: [],
        eventsAttended: [],
        traditionsHonored: [],
      },
    });
    loaded = true;
    dirty = false;
    lastSavedAt = accumulated;
    return quests.snapshot();
  }

  return {
    load,
    update,
    updateNpcs,
    offers,
    interact,
    playEmote,
    applyRemotePaint,
    questView,
    npcStates,
    discStates,
    flush,
    reset,
    dispose: flush,
  };
}
