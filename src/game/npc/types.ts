import type { GameClock } from "@/game/events/types";

export type NpcKind = "walker" | "sitter" | "frisbee" | "singer" | "shuttle" | "mascot" | "jogger" | "heckler";

export type NpcActivity =
  | "walking"
  | "jogging"
  | "sitting"
  | "playing"
  | "singing"
  | "driving"
  | "parked"
  | "wandering"
  | "taunting"
  | "surrendering"
  | "tagged"
  | "fleeing";

export interface NpcState {
  id: string;
  kind: NpcKind;
  x: number;
  z: number;
  /** Facing in radians, world yaw convention. */
  heading: number;
  speed: number;
  activity: NpcActivity;
  /** Per-npc phase offset for animation. */
  phase: number;
  groupId?: string;
}

export interface DiscState {
  id: string;
  x: number;
  z: number;
  y: number;
  groupId: string;
}

export interface NpcContext {
  playerX: number;
  playerZ: number;
  clock: GameClock;
  /** Mascots only roam once the Society has armed the player. */
  foamSaberUnlocked: boolean;
}

export interface NpcSystemOptions {
  /** Deterministic random source for tests; defaults to a seeded LCG. */
  rng?: () => number;
  spawnRadius?: number;
  cullRadius?: number;
  mascotCap?: number;
}

/** Happenings the NPC sim queues for the gameplay runtime to surface. */
export type NpcEvent = { type: "heckler-taunt"; npcId: string; line: string };

export interface NpcSystem {
  readonly npcs: readonly NpcState[];
  readonly discs: readonly DiscState[];
  update(dtSeconds: number, ctx: NpcContext): void;
  /** Nonviolent tag: nearest mascot within reach takes a foam hit and flees. */
  tagNearestMascot(x: number, z: number, maxDistance: number): NpcState | null;
  /** Foam-bonk or out-heckle the heckler: it spins into a comic surrender. */
  bonkNearestHeckler(x: number, z: number, maxDistance: number): NpcState | null;
  /** Events queued since the last drain (heckler taunts). */
  drainEvents(): NpcEvent[];
}
