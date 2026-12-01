import type { Season } from "../../types/game.js";
import type { WorldSnapshot } from "../../types/world.js";

/**
 * The slice of a WorldSnapshot that gameplay systems read. WorldSnapshot
 * satisfies this structurally, and tests can hand in minimal worlds.
 */
export interface GameplayWorld {
  landmarks: WorldSnapshot["landmarks"];
  points: WorldSnapshot["points"];
  areas: WorldSnapshot["areas"];
  bounds: WorldSnapshot["bounds"];
  /** Optional: NPC systems use road lines for shuttle routes. */
  lines?: WorldSnapshot["lines"];
}

/** Hours are fractional 0-24 local game time. */
export interface GameClock {
  hourOfDay: number;
  season: Season;
}

export interface EventContext {
  clock: GameClock;
  playerX: number;
  playerZ: number;
}

/**
 * A scheduled world event. isWindow is true while the event is live on
 * Grounds anywhere; isActive is true while the player is inside its
 * footprint and actually experiencing it.
 */
export interface WorldEventDef {
  id: string;
  title: string;
  isWindow(clock: GameClock, world: GameplayWorld): boolean;
  isActive(ctx: EventContext, world: GameplayWorld): boolean;
  /** Repeating ambient beat while the event is active. */
  moment?: { kind: string; everySeconds: number };
}

export interface EventMoment {
  eventId: string;
  kind: string;
  /** Counts up from 0 while the event stays active. */
  index: number;
}

export interface EventFrame {
  /** Event ids whose schedule window is open. */
  windows: string[];
  /** Event ids the player is currently inside. */
  active: string[];
  /** Became active this update. */
  entered: string[];
  /** Stopped being active this update. */
  exited: string[];
  moments: EventMoment[];
}

export interface EventRegistry {
  update(dtSeconds: number, ctx: EventContext): EventFrame;
  readonly defs: readonly WorldEventDef[];
}
