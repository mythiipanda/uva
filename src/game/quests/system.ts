import { createEventRegistry } from "@/game/events/registry";
import type { EventRegistry, GameClock, GameplayWorld } from "@/game/events/types";
import { distance2D } from "@/game/events/world";
import type { PersistedGameplay } from "@/game/persistence/types";
import type { QuestProgress } from "@/types/game";
import { createPaintTracker } from "./beta-bridge";
import { BUCKET_LIST, EMOTE_COOLDOWN_MS, EMOTES, TRADITIONS, isBucketComplete } from "./catalog";
import { BETA_BRIDGE_INTERACTION, TRADITION_PREFIX, createInteractionRegistry, defaultInteractionDefs } from "./interactions";
import type {
  CapturedProgress,
  EmoteId,
  GameplayEvent,
  InteractionOffer,
  InteractionRegistry,
  QuestContext,
  QuestStateView,
  QuestSystem,
} from "./types";

/** Discovery feedback band: ping an undiscovered landmark inside
 * `radius * NEAR_SCALE_IN`, then re-arm only beyond `radius *
 * NEAR_SCALE_OUT` so the ping cannot flicker at the edge. */
const NEAR_SCALE_IN = 1.8;
const NEAR_SCALE_OUT = 2.6;

export interface QuestSystemOptions {
  events?: EventRegistry;
}

/**
 * Owns the product-true progression surfaces: landmark discovery, real event
 * attendance, honored traditions, Beta Bridge paint, and emotes. Chat is not
 * a progression input and walking the world never feeds hidden collectibles.
 */
export function createQuestSystem(world: GameplayWorld, options: QuestSystemOptions = {}): QuestSystem {
  const eventRegistry = options.events ?? createEventRegistry(world);
  const paintTracker = createPaintTracker(0);
  const registry: InteractionRegistry = createInteractionRegistry(defaultInteractionDefs(world));

  const discovered = new Set<string>();
  const bucketDone = new Set<string>();
  const emotesUsed = new Set<string>();
  const attended = new Set<string>();
  const traditionsDone = new Set<string>();
  /** Landmarks currently inside the nearby band; edge state for the
   * discovery ping. */
  const nearbyLandmarks = new Set<string>();

  let nowMs = 0;
  let paintsApplied = 0;
  let lastEmoteMs = -Infinity;

  function snapshot(): QuestStateView {
    return {
      discoveredLandmarks: [...discovered],
      paintIndex: paintTracker.index,
      paintPhase: paintTracker.phase,
      bucketCompleted: [...bucketDone],
      paintsApplied,
      emotesUsed: [...emotesUsed],
      eventsAttended: [...attended],
      traditionsHonored: [...traditionsDone],
    };
  }

  function evaluateBucket(events: GameplayEvent[]): void {
    const view = snapshot();
    for (const entry of BUCKET_LIST) {
      if (bucketDone.has(entry.id) || !isBucketComplete(entry.id, view)) continue;
      bucketDone.add(entry.id);
      events.push({ type: "bucket-item-completed", id: entry.id, title: entry.title });
    }
  }

  function update(dtSeconds: number, ctx: QuestContext): GameplayEvent[] {
    nowMs += dtSeconds * 1000;
    const events: GameplayEvent[] = [];

    const frame = eventRegistry.update(dtSeconds, {
      clock: ctx.clock,
      playerX: ctx.playerX,
      playerZ: ctx.playerZ,
    });
    for (const eventId of frame.entered) {
      attended.add(eventId);
      const def = eventRegistry.defs.find((candidate) => candidate.id === eventId);
      events.push({ type: "event-entered", eventId, title: def?.title ?? eventId });
    }
    for (const eventId of frame.exited) events.push({ type: "event-exited", eventId });
    for (const moment of frame.moments) {
      events.push({ type: "crowd-moment", eventId: moment.eventId, kind: moment.kind, index: moment.index });
    }

    for (const landmark of world.landmarks) {
      const distance = distance2D(ctx.playerX, ctx.playerZ, landmark.position[0], landmark.position[1]);
      if (discovered.has(landmark.id)) {
        nearbyLandmarks.delete(landmark.id);
        continue;
      }
      if (distance <= landmark.radius) {
        discovered.add(landmark.id);
        nearbyLandmarks.delete(landmark.id);
        events.push({ type: "landmark-discovered", landmarkId: landmark.id, name: landmark.name });
      } else if (distance <= landmark.radius * NEAR_SCALE_IN) {
        if (!nearbyLandmarks.has(landmark.id)) {
          nearbyLandmarks.add(landmark.id);
          events.push({ type: "landmark-nearby", landmarkId: landmark.id, name: landmark.name });
        }
      } else if (distance > landmark.radius * NEAR_SCALE_OUT) {
        nearbyLandmarks.delete(landmark.id);
      }
    }

    for (const event of paintTracker.tick(dtSeconds)) {
      if (event.type === "paint-applied" && !event.remote) paintsApplied += 1;
      events.push(event);
    }

    evaluateBucket(events);
    return events;
  }

  function interact(id: string, ctx: QuestContext): GameplayEvent[] {
    const events: GameplayEvent[] = [];
    if (id === BETA_BRIDGE_INTERACTION) {
      events.push(...paintTracker.begin());
    } else if (id.startsWith(TRADITION_PREFIX)) {
      const traditionId = id.slice(TRADITION_PREFIX.length);
      const def = registry.defs.find((candidate) => candidate.id === id);
      const tradition = TRADITIONS.find((candidate) => candidate.id === traditionId);
      if (
        tradition === undefined ||
        def === undefined ||
        !def.available(snapshot(), ctx.clock) ||
        distance2D(ctx.playerX, ctx.playerZ, def.position[0], def.position[1]) > def.radius
      ) {
        events.push({ type: "toast", text: "Nothing to do here.", tone: "info" });
      } else {
        traditionsDone.add(tradition.id);
        events.push({ type: "tradition-honored", traditionId: tradition.id, title: tradition.title });
        events.push({ type: "toast", text: tradition.toast, tone: "info" });
      }
    } else {
      events.push({ type: "toast", text: "Nothing to do here.", tone: "info" });
    }
    evaluateBucket(events);
    return events;
  }

  function interactions(x: number, z: number, clock: GameClock): InteractionOffer[] {
    return registry.query(x, z, snapshot(), clock);
  }

  function playEmote(id: string): GameplayEvent[] {
    const emote = EMOTES.find((candidate) => candidate.id === id);
    if (!emote) return [{ type: "toast", text: "Unknown emote.", tone: "warn" }];
    if (nowMs - lastEmoteMs < EMOTE_COOLDOWN_MS) return [];
    lastEmoteMs = nowMs;
    emotesUsed.add(emote.id);
    const events: GameplayEvent[] = [{ type: "emote", emote: emote.id }];
    evaluateBucket(events);
    return events;
  }

  function applyRemotePaint(index: number): GameplayEvent[] {
    return paintTracker.applyRemote(index);
  }

  function capture(): CapturedProgress {
    const view = snapshot();
    const progress: QuestProgress = {
      discoveredLandmarks: [...view.discoveredLandmarks],
      betaBridgePaintIndex: view.paintIndex,
    };
    const gameplay: PersistedGameplay = {
      bucketCompleted: [...view.bucketCompleted],
      paintsApplied,
      emotesUsed: [...view.emotesUsed],
      eventsAttended: [...view.eventsAttended],
      traditionsHonored: [...view.traditionsHonored],
    };
    return { progress, gameplay };
  }

  function restore(captured: CapturedProgress): void {
    const { progress, gameplay } = captured;
    discovered.clear();
    for (const id of progress.discoveredLandmarks) discovered.add(id);
    paintTracker.restore(progress.betaBridgePaintIndex);
    bucketDone.clear();
    const legitimateBuckets = new Set(BUCKET_LIST.map((entry) => entry.id));
    for (const id of gameplay.bucketCompleted) {
      // Retired checklist entries are dropped at the migration boundary even
      // when they arrive inside an otherwise valid legacy save.
      if (legitimateBuckets.has(id)) bucketDone.add(id);
    }
    emotesUsed.clear();
    for (const id of gameplay.emotesUsed) emotesUsed.add(id as EmoteId);
    attended.clear();
    for (const id of gameplay.eventsAttended) attended.add(id);
    traditionsDone.clear();
    for (const id of gameplay.traditionsHonored) traditionsDone.add(id);
    nearbyLandmarks.clear();
    paintsApplied = gameplay.paintsApplied;
    lastEmoteMs = -Infinity;
  }

  return {
    update,
    interact,
    interactions,
    playEmote,
    applyRemotePaint,
    snapshot,
    capture,
    restore,
  };
}
