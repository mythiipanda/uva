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

/** Joggers loop the Lawn in the morning and early evening. */
export function joggersEnabled(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 6, 9.5) || inHourRange(clock.hourOfDay, 17, 20);
}

/** The Hokie heckler only makes the road trip during waking hours. */
export function hecklerHours(clock: GameClock): boolean {
  return inHourRange(clock.hourOfDay, 8, 23);
}

/**
 * Good-natured maroon-and-orange banter. The heckler teases the
 * architecture, the colors, and the vocabulary — never the person.
 */
export const HECKLER_LINES: readonly string[] = [
  "Nice columns! Did Jefferson order them on clearance?",
  "I hiked all the way from Blacksburg and your Lawn is STILL mid!",
  "Maroon and orange is a color scheme. Orange and blue is a cry for help!",
  "Your Rotunda is just a gazebo with a diploma!",
  "Behold, a wild Wahoo in its natural habitat: the brunch line!",
  "'Wahoowa' isn't a word. Ask anyone. ANYONE.",
  "I've seen steeper hills in a dining-hall tray!",
  "Gobble gobble, Cavalier! The turkey sends its regards!",
];

/**
 * Class-change rush: for roughly the ten minutes on either side of the
 * hour, Grounds crowds up and everyone hurries. Deep night never rushes.
 */
export function classRush(clock: GameClock): boolean {
  const hour = ((clock.hourOfDay % 24) + 24) % 24;
  if (inHourRange(hour, 23, 7)) return false;
  const fraction = hour % 1;
  return fraction >= 0.8 || fraction <= 0.2;
}

/** Extra walkers on Grounds during a class rush. */
export const RUSH_WALKER_BONUS = 6;

/** Walkers move this much faster while rushing between classes. */
export const RUSH_SPEED_FACTOR = 1.35;

export const WALKER_SPEED_MIN = 1.3;
export const WALKER_SPEED_MAX = 2.1;
export const MASCOT_SPEED = 1.8;
export const JOGGER_SPEED = 3.1;
export const JOGGER_COUNT = 4;
export const SHUTTLE_SPEED = 7.5;
export const SHUTTLE_DWELL_SECONDS = 4;
export const MASCOT_TAG_COOLDOWN_SECONDS = 15;
export const TAGGED_SECONDS = 2.5;

export const HECKLER_SPEED = 1.6;
export const HECKLER_FLEE_SPEED = 3.8;
/** Seconds between heckler spawn rolls while the player haunts a busy spot. */
export const HECKLER_CHECK_SECONDS = 5;
/** Low per-check chance; the heckler stays a rare treat, not a tour guide. */
export const HECKLER_SPAWN_CHANCE = 0.06;
/** Quiet stretch after a heckler leaves before another dares the trip. */
export const HECKLER_COOLDOWN_SECONDS = 150;
/** How close the player must be before the heckler starts chirping. */
export const HECKLER_TAUNT_RADIUS = 18;
/** How far the heckler will waddle toward a promising audience. */
export const HECKLER_APPROACH_RADIUS = 45;
export const HECKLER_TAUNT_SECONDS = 7;
/** Once ignored this long, the heckler gets bored and waddles home. */
export const HECKLER_LINGER_SECONDS = 90;
/** Theatrical spin-and-stagger after a bonk or a superior heckle. */
export const HECKLER_SURRENDER_SECONDS = 1.8;
export const HECKLER_FLEE_SECONDS = 5;
