import type { GameClock } from "../events/types";

export type NpcKind = "walker" | "sitter" | "frisbee" | "singer" | "shuttle" | "jogger";

export type NpcActivity =
  | "walking"
  | "jogging"
  | "sitting"
  | "playing"
  | "singing"
  | "driving"
  | "parked"
  | "wandering";

export interface NpcState {
  id: string;
  kind: NpcKind;
  activity: NpcActivity;
  x: number;
  z: number;
  heading: number;
  speed: number;
  phase: number;
}

/** A frisbee in flight above a Lawn game. */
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
}

export interface NpcSystemOptions {
  rng?: () => number;
  spawnRadius?: number;
  cullRadius?: number;
}

export interface NpcSystem {
  readonly npcs: readonly NpcState[];
  readonly discs: readonly DiscState[];
  update(dtSeconds: number, ctx: NpcContext): void;
}
