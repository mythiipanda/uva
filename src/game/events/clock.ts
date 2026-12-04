import type { GameClock } from "./types";

/** True when hour falls inside [from, to); ranges may wrap past midnight. */
export function inHourRange(hour: number, from: number, to: number): boolean {
  const h = ((hour % 24) + 24) % 24;
  if (from <= to) return h >= from && h < to;
  return h >= from || h < to;
}

/** Broad night window used for ambience like Lighting of the Lawn. */
export function isNight(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 17, 6);
}
