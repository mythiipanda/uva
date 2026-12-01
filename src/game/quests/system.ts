import { isAfterDusk } from "@/game/events/clock";
import { createEventRegistry } from "@/game/events/registry";
import type { EventRegistry, GameClock, GameplayWorld } from "@/game/events/types";
import { distance2D, resolveAnchor } from "@/game/events/world";
import type { PersistedGameplay } from "@/game/persistence/types";
import type { QuestProgress } from "@/types/game";
import { createPaintTracker } from "./beta-bridge";
import {
  BUCKET_LIST,
  EMOTE_COOLDOWN_MS,
  EMOTES,
  MARK_COLLECT_RADIUS,
  SEVEN_MARKS,
  TIMED_RUNS,
  isBucketComplete,
} from "./catalog";
import {
  BETA_BRIDGE_INTERACTION,
  JEFFERSON_INTERACTION,
  RUN_START_PREFIX,
  createInteractionRegistry,
  defaultInteractionDefs,
} from "./interactions";
import { containsSecretPhrase, createSecretSocietyTracker } from "./secret-society";
import { createRunTracker, resolveRuns } from "./timed-runs";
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

const SABER_COMBO_WINDOW_MS = 10_000;

export interface QuestSystemOptions {
  events?: EventRegistry;
}

/**
 * Owns landmark discovery, the bucket list, timed runs, Beta Bridge paint,
 * the Seven Society progression, emotes, saber scoring, and event attendance.
 * Emits GameplayEvents; the engine maps them onto its own event channel.
 */
export function createQuestSystem(world: GameplayWorld, options: QuestSystemOptions = {}): QuestSystem {
  const eventRegistry = options.events ?? createEventRegistry(world);
  const resolvedRuns = resolveRuns(TIMED_RUNS, (anchor) => resolveAnchor(world, anchor));
  const runTracker = createRunTracker(resolvedRuns);
  const paintTracker = createPaintTracker(0);
  const society = createSecretSocietyTracker();
  const markPositions = new Map(
    SEVEN_MARKS.map((mark) => [mark.id, resolveAnchor(world, mark.anchor)] as const),
  );
  const registry: InteractionRegistry = createInteractionRegistry(
    defaultInteractionDefs(world, resolvedRuns),
  );

  const discovered = new Set<string>();
  const bucketDone = new Set<string>();
  const emotesUsed = new Set<string>();
  const attended = new Set<string>();

  let nowMs = 0;
  let paintsApplied = 0;
  let saberTags = 0;
  let saberCombo = 0;
  let saberComboBest = 0;
  let lastTagMs = -Infinity;
  let lastEmoteMs = -Infinity;

  function snapshot(): QuestStateView {
    const stage = society.stage;
    return {
      discoveredLandmarks: [...discovered],
      foundMarks: [...society.foundMarks],
      secretStage: stage,
      unlockedGlide: stage === "sealed",
      unlockedFoamSaber: stage === "sealed",
      bestTimesMs: Object.fromEntries(runTracker.bestTimes),
      paintIndex: paintTracker.index,
      paintPhase: paintTracker.phase,
      activeRunId: runTracker.activeRunId,
      bucketCompleted: [...bucketDone],
      paintsApplied,
      saberTags,
      saberCombo,
      saberComboBest,
      emotesUsed: [...emotesUsed],
      runsCompleted: [...runTracker.completed],
      eventsAttended: [...attended],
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
      if (discovered.has(landmark.id)) continue;
      const distance = distance2D(ctx.playerX, ctx.playerZ, landmark.position[0], landmark.position[1]);
      if (distance <= landmark.radius) {
        discovered.add(landmark.id);
        events.push({ type: "landmark-discovered", landmarkId: landmark.id, name: landmark.name });
      }
    }

    events.push(...runTracker.tick(nowMs, ctx.playerX, ctx.playerZ));

    for (const event of paintTracker.tick(dtSeconds)) {
      if (event.type === "paint-applied" && !event.remote) paintsApplied += 1;
      events.push(event);
    }

    if (society.stage === "awakened") {
      for (const mark of SEVEN_MARKS) {
        if (society.foundMarks.has(mark.id)) continue;
        const position = markPositions.get(mark.id);
        if (!position) continue;
        if (distance2D(ctx.playerX, ctx.playerZ, position[0], position[1]) <= MARK_COLLECT_RADIUS) {
          events.push(...society.collectMark(mark.id));
        }
      }
    }

    evaluateBucket(events);
    return events;
  }

  function handleChatMessage(text: string): GameplayEvent[] {
    const events: GameplayEvent[] = [];
    if (containsSecretPhrase(text)) events.push(...society.awaken("phrase"));
    evaluateBucket(events);
    return events;
  }

  function interact(id: string, ctx: QuestContext): GameplayEvent[] {
    const events: GameplayEvent[] = [];
    if (id === BETA_BRIDGE_INTERACTION) {
      events.push(...paintTracker.begin());
    } else if (id === JEFFERSON_INTERACTION) {
      if (society.stage !== "dormant") {
        events.push({ type: "toast", text: "The statue holds its silence.", tone: "info" });
      } else if (isAfterDusk(ctx.clock)) {
        events.push(...society.awaken("statue"));
      } else {
        events.push({ type: "toast", text: "The marble keeps its counsel until dusk.", tone: "info" });
      }
    } else if (id.startsWith(RUN_START_PREFIX)) {
      const runId = id.slice(RUN_START_PREFIX.length);
      events.push(...runTracker.start(runId, nowMs, ctx.playerX, ctx.playerZ));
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

  function recordSaberTag(): GameplayEvent[] {
    if (society.stage !== "sealed") {
      return [{ type: "toast", text: "The foam saber is still sealed away.", tone: "warn" }];
    }
    saberTags += 1;
    saberCombo = nowMs - lastTagMs <= SABER_COMBO_WINDOW_MS ? saberCombo + 1 : 1;
    lastTagMs = nowMs;
    saberComboBest = Math.max(saberComboBest, saberCombo);
    const events: GameplayEvent[] = [{ type: "saber-tag", combo: saberCombo, total: saberTags }];
    evaluateBucket(events);
    return events;
  }

  function applyRemotePaint(index: number): GameplayEvent[] {
    return paintTracker.applyRemote(index);
  }

  function cancelRun(): GameplayEvent[] {
    return runTracker.cancel();
  }

  function capture(): CapturedProgress {
    const view = snapshot();
    const progress: QuestProgress = {
      discoveredLandmarks: [...view.discoveredLandmarks],
      foundSevenMarks: [...view.foundMarks],
      unlockedGlide: view.unlockedGlide,
      unlockedFoamSaber: view.unlockedFoamSaber,
      bestTimesMs: { ...view.bestTimesMs },
      betaBridgePaintIndex: view.paintIndex,
    };
    const gameplay: PersistedGameplay = {
      sevenAwakened: view.secretStage !== "dormant",
      bucketCompleted: [...view.bucketCompleted],
      paintsApplied,
      saberTags,
      saberComboBest,
      emotesUsed: [...view.emotesUsed],
      runsCompleted: [...view.runsCompleted],
      eventsAttended: [...view.eventsAttended],
    };
    return { progress, gameplay };
  }

  function restore(captured: CapturedProgress): void {
    const { progress, gameplay } = captured;
    discovered.clear();
    for (const id of progress.discoveredLandmarks) discovered.add(id);
    society.restore(progress.foundSevenMarks.length > 0 || gameplay.sevenAwakened, progress.foundSevenMarks);
    paintTracker.restore(progress.betaBridgePaintIndex);
    runTracker.restoreTimes(progress.bestTimesMs, gameplay.runsCompleted);
    bucketDone.clear();
    for (const id of gameplay.bucketCompleted) bucketDone.add(id);
    emotesUsed.clear();
    for (const id of gameplay.emotesUsed) emotesUsed.add(id as EmoteId);
    attended.clear();
    for (const id of gameplay.eventsAttended) attended.add(id);
    paintsApplied = gameplay.paintsApplied;
    saberTags = gameplay.saberTags;
    saberComboBest = gameplay.saberComboBest;
    saberCombo = 0;
    lastTagMs = -Infinity;
  }

  return {
    update,
    handleChatMessage,
    interact,
    interactions,
    playEmote,
    recordSaberTag,
    applyRemotePaint,
    cancelRun,
    snapshot,
    capture,
    restore,
  };
}
