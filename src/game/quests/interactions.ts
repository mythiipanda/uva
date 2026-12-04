import { inHourRange } from "@/game/events/clock";
import type { GameplayWorld } from "@/game/events/types";
import { distance2D, resolveAnchor } from "@/game/events/world";
import { createBetaBridgeLayout } from "@/game/world/landmarks/beta-bridge-layout";
import { TRADITIONS } from "./catalog";
import type { InteractionDef, InteractionOffer, InteractionRegistry } from "./types";

export const TRADITION_PREFIX = "tradition:";
export const BETA_BRIDGE_INTERACTION = "beta-bridge";

/** Build the default interactable set for a world: bridge repainting and
 * tradition rituals. The optional compatibility argument is ignored; no
 * retired interaction list is read from it. */
export function defaultInteractionDefs(
  world: GameplayWorld,
  _legacyRuns?: readonly unknown[],
): InteractionDef[] {
  void _legacyRuns;
  const bridgeAnchor = resolveAnchor(world, { landmarkId: "beta-bridge", at: [350, -420] });
  const osmBridgeCenter = createBetaBridgeLayout().center;
  const bridge = distance2D(bridgeAnchor[0], bridgeAnchor[1], osmBridgeCenter[0], osmBridgeCenter[1]) <= 20
    ? osmBridgeCenter
    : bridgeAnchor;

  const defs: InteractionDef[] = [
    {
      id: BETA_BRIDGE_INTERACTION,
      label: "Repaint Beta Bridge",
      position: bridge,
      radius: 12,
      available: (view) => view.paintPhase === "set",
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
          offers.push({ id: def.id, label: def.label, distance, x: def.position[0], z: def.position[1], radius: def.radius });
        }
      }
      offers.sort((a, b) => a.distance - b.distance);
      return offers;
    },
  };
}
