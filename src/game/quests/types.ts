import type { GameClock } from "../events/types.js";
import type { QuestProgress } from "../../types/game.js";
import type { PersistedGameplay } from "../persistence/types.js";

export type { GameClock };

export type BridgePaintPhase = "set" | "painting" | "drying";
export type EmoteId = "wave" | "cheer" | "dance" | "point";

/** Read-only snapshot of legitimate Grounds progress, for HUD and tests. */
export interface QuestStateView {
  discoveredLandmarks: readonly string[];
  paintIndex: number;
  paintPhase: BridgePaintPhase;
  bucketCompleted: readonly string[];
  paintsApplied: number;
  emotesUsed: readonly string[];
  eventsAttended: readonly string[];
  /** Once-per-save traditions already honored. */
  traditionsHonored: readonly string[];
}

export interface QuestContext {
  playerX: number;
  playerZ: number;
  clock: GameClock;
}

/** Everything persistence needs to rebuild quest state. */
export interface CapturedProgress {
  progress: QuestProgress;
  gameplay: PersistedGameplay;
}

export type GameplayEvent =
  | { type: "landmark-discovered"; landmarkId: string; name: string }
  | { type: "bucket-item-completed"; id: string; title: string }
  | { type: "paint-started"; index: number }
  | { type: "paint-applied"; index: number; name: string; remote: boolean }
  | { type: "emote"; emote: EmoteId }
  | { type: "event-entered"; eventId: string; title: string }
  | { type: "event-exited"; eventId: string }
  | { type: "crowd-moment"; eventId: string; kind: string; index: number }
  | { type: "tradition-honored"; traditionId: string; title: string }
  /** Transient hint that an undiscovered landmark is close; discovery
   *  feedback for map/HUD surfaces, never persisted. */
  | { type: "landmark-nearby"; landmarkId: string; name: string }
  | { type: "toast"; text: string; tone: "info" | "warn" };

export interface InteractionOffer {
  id: string;
  label: string;
  distance: number;
  x: number;
  z: number;
  radius: number;
}

export interface InteractionDef {
  id: string;
  label: string;
  position: readonly [number, number];
  radius: number;
  available(view: QuestStateView, clock: GameClock): boolean;
}

export interface InteractionRegistry {
  readonly defs: readonly InteractionDef[];
  query(x: number, z: number, view: QuestStateView, clock: GameClock): InteractionOffer[];
}

export interface QuestSystem {
  update(dtSeconds: number, ctx: QuestContext): GameplayEvent[];
  interact(id: string, ctx: QuestContext): GameplayEvent[];
  interactions(x: number, z: number, clock: GameClock): InteractionOffer[];
  playEmote(id: string): GameplayEvent[];
  applyRemotePaint(index: number): GameplayEvent[];
  snapshot(): QuestStateView;
  capture(): CapturedProgress;
  restore(captured: CapturedProgress): void;
}
