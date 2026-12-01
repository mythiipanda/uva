import type { GameClock, GameplayWorld } from "@/game/events";
import { distance2D, resolveAnchor } from "@/game/events";
import { createNpcSystem } from "@/game/npc";
import type { DiscState, NpcContext, NpcState, NpcSystem, NpcSystemOptions } from "@/game/npc";
import { createPersistenceSystem, defaultGameplay, defaultProgress, SAVE_VERSION } from "@/game/persistence";
import type { LoadSource, PersistedSave, PersistenceOptions, PersistenceSystem, StorageLike } from "@/game/persistence";
import { createQuestSystem, defaultInteractionDefs, TIMED_RUNS } from "@/game/quests";
import { resolveRuns } from "@/game/quests/timed-runs";
import type {
  GameplayEvent,
  InteractionDef,
  QuestContext,
  QuestStateView,
  QuestSystem,
} from "@/game/quests";

/** A quest interaction offer enriched with the world geometry the
 * player-side proximity registry needs. */
export interface RuntimeOffer {
  id: string;
  label: string;
  x: number;
  z: number;
  radius: number;
  distance: number;
}

export interface GameplayRuntimeOptions {
  /** Injectable storage; defaults to localStorage when available. */
  storage?: StorageLike;
  /** Injectable timestamp source for deterministic saves. */
  now?: () => string;
  /** Deterministic RNG for NPC scheduling; seeded by default. */
  rng?: () => number;
}

export interface LoadOutcome {
  source: LoadSource;
  view: QuestStateView;
}

/**
 * Headless composition of the standalone gameplay systems for the engine:
 * quest progression, ambient NPC simulation, the proximity interaction
 * catalog, and save lifecycle. Owns no rendering or DOM beyond injected
 * storage, so the whole integration surface is testable without WebGL.
 */
export interface GameplayRuntime {
  /** Advance quests, timers, and world events; returns this tick's events. */
  update(dtSeconds: number, ctx: QuestContext): GameplayEvent[];
  /** Advance ambient NPC simulation; returns events the NPCs queued
   * (heckler taunts ride out as toast-ready gameplay events). */
  updateNpcs(dtSeconds: number, ctx: NpcContext): GameplayEvent[];
  /** Currently available proximity interactions near a position. */
  offers(x: number, z: number, clock: GameClock): RuntimeOffer[];
  interact(id: string, ctx: QuestContext): GameplayEvent[];
  /** Chat box path; wakes the Seven Society on the secret phrase. */
  submitChat(text: string): GameplayEvent[];
  playEmote(id: string): GameplayEvent[];
  /** Remote repaint arriving over the wire; applies immediately. */
  applyRemotePaint(index: number): GameplayEvent[];
  cancelRun(): GameplayEvent[];
  /** Foam-saber swing: tags the nearest mascot in reach and scores it. */
  swing(x: number, z: number): GameplayEvent[];
  /** Load the persisted save into quest state. */
  load(): LoadOutcome;
  /** Write progress to storage if anything changed since the last write. */
  flush(): void;
  /** Clear stored and live progress; returns the fresh view. */
  reset(): QuestStateView;
  questView(): QuestStateView;
  /** Live NPC sim rows for render sync; read-only, do not retain. */
  npcStates(): readonly NpcState[];
  discStates(): readonly DiscState[];
  /** Foam-saber unlock state, cheap enough for per-frame NPC context. */
  foamSaberUnlocked(): boolean;
  /** Final flush; safe to call on engine teardown. */
  dispose(): void;
}

const AUTOSAVE_SECONDS = 25;
const SABER_REACH = 2.75;
/** Banter range for the heckle-back prompt; the heckler holds court
 * farther out, so the player still has to walk up to it. */
export const HECKLE_BACK_INTERACTION = "heckle-back";
const HECKLE_RADIUS = 6;

/** Events that change persisted fields; anything else is transient UI. */
const DIRTY_EVENTS = new Set<GameplayEvent["type"]>([
  "landmark-discovered",
  "bucket-item-completed",
  "run-finished",
  "seven-awakened",
  "seven-mark-found",
  "seven-complete",
  "unlock-granted",
  "paint-applied",
  "saber-tag",
  "emote",
  "event-entered",
  "echo-collected",
  "echoes-complete",
  "tradition-honored",
  "heckler-repelled",
]);

/** Milestones worth an immediate write rather than waiting for autosave. */
const FLUSH_EVENTS = new Set<GameplayEvent["type"]>([
  "landmark-discovered",
  "run-finished",
  "seven-awakened",
  "seven-mark-found",
  "seven-complete",
  "unlock-granted",
  "paint-applied",
  "saber-tag",
  "echo-collected",
  "echoes-complete",
  "tradition-honored",
  "heckler-repelled",
]);

export function createGameplayRuntime(
  world: GameplayWorld,
  options: GameplayRuntimeOptions = {},
): GameplayRuntime {
  const npcOptions: NpcSystemOptions = {};
  if (options.rng !== undefined) npcOptions.rng = options.rng;
  const persistenceOptions: PersistenceOptions = {};
  if (options.storage !== undefined) persistenceOptions.storage = options.storage;
  if (options.now !== undefined) persistenceOptions.now = options.now;

  const quests: QuestSystem = createQuestSystem(world);
  const npcSystem: NpcSystem = createNpcSystem(world, npcOptions);
  const persistence: PersistenceSystem = createPersistenceSystem(persistenceOptions);
  const defs: readonly InteractionDef[] = defaultInteractionDefs(
    world,
    resolveRuns(TIMED_RUNS, (anchor) => resolveAnchor(world, anchor)),
  );
  const defsById = new Map(defs.map((def) => [def.id, def] as const));

  let dirty = false;
  let saveTimer = 0;

  function buildSave(): PersistedSave {
    const { progress, gameplay } = quests.capture();
    return { version: SAVE_VERSION, savedAt: "", progress, gameplay };
  }

  function flush(): void {
    if (!dirty) return;
    if (persistence.save(buildSave())) dirty = false;
    saveTimer = 0;
  }

  function record(events: GameplayEvent[]): GameplayEvent[] {
    let immediate = false;
    for (const event of events) {
      if (DIRTY_EVENTS.has(event.type)) dirty = true;
      if (FLUSH_EVENTS.has(event.type)) immediate = true;
    }
    if (immediate) flush();
    return events;
  }

  /** Bonk or out-heckle the heckler currently holding court, then let the
   * quest layer score the repel and mint the feather collectible. */
  function repelNearestHeckler(x: number, z: number, manner: "bonk" | "heckle"): GameplayEvent[] {
    const range = manner === "heckle" ? HECKLE_RADIUS : SABER_REACH;
    const repelled = npcSystem.bonkNearestHeckler(x, z, range);
    if (!repelled) return [{ type: "toast", text: "No heckler within earshot.", tone: "info" }];
    return quests.recordHecklerRepel(manner);
  }

  return {
    update(dtSeconds, ctx) {
      const events = record(quests.update(dtSeconds, ctx));
      saveTimer += dtSeconds;
      if (saveTimer >= AUTOSAVE_SECONDS && dirty) flush();
      return events;
    },

    updateNpcs(dtSeconds, ctx) {
      npcSystem.update(dtSeconds, ctx);
      const events: GameplayEvent[] = [];
      for (const npcEvent of npcSystem.drainEvents()) {
        if (npcEvent.type === "heckler-taunt") {
          events.push({ type: "heckler-taunt", npcId: npcEvent.npcId, line: npcEvent.line });
          events.push({ type: "toast", text: `Hokie Heckler: “${npcEvent.line}”`, tone: "info" });
        }
      }
      return record(events);
    },

    offers(x, z, clock) {
      const resolved: RuntimeOffer[] = [];
      for (const offer of quests.interactions(x, z, clock)) {
        const def = defsById.get(offer.id);
        if (!def) continue;
        resolved.push({
          id: offer.id,
          label: offer.label,
          x: def.position[0],
          z: def.position[1],
          radius: def.radius,
          distance: offer.distance,
        });
      }
      const heckler = npcSystem.npcs.find((npc) => npc.kind === "heckler" && npc.activity === "taunting");
      if (heckler) {
        const distance = distance2D(x, z, heckler.x, heckler.z);
        if (distance <= HECKLE_RADIUS) {
          resolved.push({
            id: HECKLE_BACK_INTERACTION,
            label: "Heckle back",
            x: heckler.x,
            z: heckler.z,
            radius: HECKLE_RADIUS,
            distance,
          });
          resolved.sort((a, b) => a.distance - b.distance);
        }
      }
      return resolved;
    },

    interact(id, ctx) {
      if (id === HECKLE_BACK_INTERACTION) {
        return record(repelNearestHeckler(ctx.playerX, ctx.playerZ, "heckle"));
      }
      return record(quests.interact(id, ctx));
    },

    submitChat(text) {
      return record(quests.handleChatMessage(text));
    },

    playEmote(id) {
      return record(quests.playEmote(id));
    },

    applyRemotePaint(index) {
      return record(quests.applyRemotePaint(index));
    },

    cancelRun() {
      return record(quests.cancelRun());
    },

    swing(x, z) {
      if (!quests.snapshot().unlockedFoamSaber) return [];
      const heckler = npcSystem.bonkNearestHeckler(x, z, SABER_REACH);
      if (heckler) return record(quests.recordHecklerRepel("bonk"));
      const tagged = npcSystem.tagNearestMascot(x, z, SABER_REACH);
      if (!tagged) return [];
      return record(quests.recordSaberTag());
    },

    load() {
      const result = persistence.load();
      quests.restore({ progress: result.save.progress, gameplay: result.save.gameplay });
      if (result.source === "migrated" || result.source === "recovered") {
        // Re-stamp under the current schema so later loads stay clean.
        dirty = true;
        flush();
      }
      return { source: result.source, view: quests.snapshot() };
    },

    flush,

    reset() {
      persistence.reset();
      quests.restore({ progress: defaultProgress(), gameplay: defaultGameplay() });
      dirty = false;
      saveTimer = 0;
      return quests.snapshot();
    },

    questView() {
      return quests.snapshot();
    },

    npcStates() {
      return npcSystem.npcs;
    },

    discStates() {
      return npcSystem.discs;
    },

    foamSaberUnlocked() {
      return quests.snapshot().unlockedFoamSaber;
    },

    dispose() {
      flush();
    },
  };
}
