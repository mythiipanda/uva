import { inHourRange } from "@/game/events/clock";
import type { GameClock } from "@/game/events/types";

/** Deterministic PRNG (mulberry32) so NPC schedules are testable. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Student density on Grounds by hour. */
export function targetWalkers(clock: GameClock): number {
  const h = clock.hourOfDay;
  if (inHourRange(h, 23, 6)) return 2;
  if (inHourRange(h, 6, 9)) return 8;
  if (inHourRange(h, 9, 17)) return 14;
  if (inHourRange(h, 17, 22)) return 8;
  return 4;
}

/** Lawn sitters appear in daylight, roughly 08:00-19:00. */
export function sittersEnabled(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 8, 19);
}

/** Frisbee on the Lawn is a daytime fair-weather habit. */
export function frisbeeEnabled(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 9, 19) && clock.season !== "winter";
}

/** A cappella groups rehearse from mid-morning into the evening. */
export function singersEnabled(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 9, 22);
}

/** The shuttle drives 06:00-24:00, then parks at its depot. */
export function shuttleRunning(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 6, 24);
}

export const WALKER_SPEED_MIN = 1.3;
export const WALKER_SPEED_MAX = 2.1;
export const MASCOT_SPEED = 1.8;
export const SHUTTLE_SPEED = 7.5;
export const SHUTTLE_DWELL_SECONDS = 4;
export const MASCOT_TAG_COOLDOWN_SECONDS = 15;
export const TAGGED_SECONDS = 2.5;
