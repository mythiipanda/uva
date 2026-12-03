import { inHourRange, isAfterDusk } from "@/game/events/clock";
import type { GameplayWorld } from "@/game/events/types";
import { distance2D, resolveAnchor } from "@/game/events/world";
import { createBetaBridgeLayout } from "@/game/world/landmarks/beta-bridge-layout";
import { TRADITIONS } from "./catalog";
import { START_RADIUS, type ResolvedRun } from "./timed-runs";
import type { InteractionDef, InteractionOffer, InteractionRegistry } from "./types";

export const RUN_START_PREFIX = "run-start:";
export const TRADITION_PREFIX = "tradition:";
export const BETA_BRIDGE_INTERACTION = "beta-bridge";
export const JEFFERSON_INTERACTION = "jefferson-statue";

/** Build the default interactable set for a world: bridge, statue,
 * tradition rituals, and run starts. */
export function defaultInteractionDefs(
  world: GameplayWorld,
  runs: readonly ResolvedRun[],
): InteractionDef[] {
  const bridgeAnchor = resolveAnchor(world, { landmarkId: "beta-bridge", at: [350, -420] });
  const osmBridgeCenter = createBetaBridgeLayout().center;
  const bridge = distance2D(bridgeAnchor[0], bridgeAnchor[1], osmBridgeCenter[0], osmBridgeCenter[1]) <= 20
    ? osmBridgeCenter
    : bridgeAnchor;
  const statue = resolveAnchor(world, { pointId: "jefferson-statue", landmarkId: "rotunda", at: [0, -34] });

  const defs: InteractionDef[] = [
    {
      id: BETA_BRIDGE_INTERACTION,
      label: "Repaint Beta Bridge",
      position: bridge,
      radius: 12,
      available: (view) => view.paintPhase === "set",
    },
    {
      id: JEFFERSON_INTERACTION,
      label: "Touch the statue",
      position: statue,
      radius: 6,
      available: (view, clock) => view.secretStage === "dormant" && isAfterDusk(clock),
    },
  ];

  for (const tradition of TRADITIONS) {
    const hours = tradition.hours;
    defs.push({
      id: `${TRADITION_PREFIX}${tradition.id}`,
      label: tradition.label,
      position: resolveAnchor(world, tradition.anchor),
      radius: tradition.radius,
      available: (view, clock) =>
        !view.traditionsHonored.includes(tradition.id) &&
        (hours === undefined || inHourRange(clock.hourOfDay, hours[0], hours[1])),
    });
  }

  for (const run of runs) {
    defs.push({
      id: `${RUN_START_PREFIX}${run.id}`,
      label: `Start ${run.name}`,
      position: run.startPosition,
      radius: START_RADIUS,
      available: (view) => view.activeRunId === null || view.activeRunId === run.id,
    });
  }
  return defs;
}

export function createInteractionRegistry(defs: readonly InteractionDef[]): InteractionRegistry {
  return {
    defs,
    query(x, z, view, clock) {
      const offers: InteractionOffer[] = [];
      for (const def of defs) {
        const distance = distance2D(x, z, def.position[0], def.position[1]);
        if (distance <= def.radius && def.available(view, clock)) {
          offers.push({ id: def.id, label: def.label, distance });
        }
      }
      offers.sort((a, b) => a.distance - b.distance);
      return offers;
    },
  };
}
