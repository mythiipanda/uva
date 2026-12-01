import type { GameClock } from "../events/types.js";
import type { QuestProgress } from "../../types/game.js";
import type { PersistedGameplay } from "../persistence/types.js";

export type { GameClock };

export type SecretStage = "dormant" | "awakened" | "sealed";
export type SecretTrigger = "phrase" | "statue";
export type BridgePaintPhase = "set" | "painting" | "drying";
export type RunMedal = "gold" | "silver" | "bronze" | "finished";
export type EmoteId = "wave" | "cheer" | "dance" | "point";

/** Read-only snapshot of everything quest state holds, for HUD and tests. */
export interface QuestStateView {
  discoveredLandmarks: readonly string[];
  foundMarks: readonly string[];
  secretStage: SecretStage;
  unlockedGlide: boolean;
  unlockedFoamSaber: boolean;
  bestTimesMs: Readonly<Record<string, number>>;
  paintIndex: number;
  paintPhase: BridgePaintPhase;
  activeRunId: string | null;
  bucketCompleted: readonly string[];
  paintsApplied: number;
  saberTags: number;
  saberCombo: number;
  saberComboBest: number;
  emotesUsed: readonly string[];
  runsCompleted: readonly string[];
  eventsAttended: readonly string[];
  /** Grounds echoes heard so far. */
  echoesFound: readonly string[];
  /** Once-per-save traditions already honored. */
  traditionsHonored: readonly string[];
  /** Sprint-speed unlock granted for hearing every echo. */
  unlockedStride: boolean;
  /** Hokie hecklers bonked or out-heckled into surrender. */
  hecklersRepelled: number;
  /** The Gobbler Feather collectible dropped by the first repelled heckler. */
  hokieFeather: boolean;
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
  | { type: "run-started"; runId: string; name: string }
  | { type: "run-finished"; runId: string; name: string; elapsedMs: number; medal: RunMedal; best: boolean }
  | { type: "run-abandoned"; runId: string; name: string }
  | { type: "seven-awakened"; how: SecretTrigger }
  | { type: "seven-mark-found"; markId: string; remaining: number }
  | { type: "seven-complete" }
  | { type: "unlock-granted"; unlock: "glide" | "foam-saber" }
  | { type: "paint-started"; index: number }
  | { type: "paint-applied"; index: number; name: string; remote: boolean }
  | { type: "emote"; emote: EmoteId }
  | { type: "saber-tag"; combo: number; total: number }
  | { type: "event-entered"; eventId: string; title: string }
  | { type: "event-exited"; eventId: string }
  | { type: "crowd-moment"; eventId: string; kind: string; index: number }
  | { type: "echo-collected"; echoId: string; name: string; remaining: number }
  | { type: "echoes-complete" }
  | { type: "tradition-honored"; traditionId: string; title: string }
  | { type: "heckler-taunt"; npcId: string; line: string }
  | { type: "heckler-repelled"; manner: "bonk" | "heckle" }
  /** Transient hint that an undiscovered landmark is close; discovery
   *  feedback for map/HUD surfaces, never persisted. */
  | { type: "landmark-nearby"; landmarkId: string; name: string }
  | { type: "toast"; text: string; tone: "info" | "secret" | "warn" };

export interface InteractionOffer {
  id: string;
  label: string;
  distance: number;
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
  handleChatMessage(text: string): GameplayEvent[];
  interact(id: string, ctx: QuestContext): GameplayEvent[];
  interactions(x: number, z: number, clock: GameClock): InteractionOffer[];
  playEmote(id: string): GameplayEvent[];
  recordSaberTag(): GameplayEvent[];
  /** A heckler was sent home by foam bonk or by superior heckling. */
  recordHecklerRepel(manner: "bonk" | "heckle"): GameplayEvent[];
  applyRemotePaint(index: number): GameplayEvent[];
  cancelRun(): GameplayEvent[];
  snapshot(): QuestStateView;
  capture(): CapturedProgress;
  restore(captured: CapturedProgress): void;
}
