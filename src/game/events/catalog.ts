import { inHourRange, isNight } from "./clock";
import type { WorldEventDef } from "./types";
import { withinLandmark } from "./world";

const LAWN_FALLBACK = { position: [-66, 156] as const, radius: 110 };
const STADIUM_FALLBACK = { position: [-895, 515] as const, radius: 130 };

/**
 * Lighting of the Lawn: a winter-evening staple. Live on winter nights;
 * the player attends by standing on or near the Lawn.
 */
const lightingOfTheLawn: WorldEventDef = {
  id: "lighting-of-the-lawn",
  title: "Lighting of the Lawn",
  isWindow: (clock) => clock.season === "winter" && isNight(clock),
  isActive: (ctx, world) => withinLandmark(world, ctx, "the-lawn", 1.25, LAWN_FALLBACK),
};

/**
 * Scott Stadium crowd: simulated game-day afternoons. The stadium roars
 * periodically while the player is anywhere near the bowl.
 */
const scottStadiumCrowd: WorldEventDef = {
  id: "scott-stadium-crowd",
  title: "Scott Stadium Crowd",
  isWindow: (clock) => inHourRange(clock.hourOfDay, 12, 18),
  isActive: (ctx, world) => withinLandmark(world, ctx, "scott-stadium", 1.6, STADIUM_FALLBACK),
  moment: { kind: "roar", everySeconds: 90 },
};

export const WORLD_EVENT_DEFS: readonly WorldEventDef[] = [lightingOfTheLawn, scottStadiumCrowd];
