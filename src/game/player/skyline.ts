import type { WorldSnapshot } from "@/types/world";
import { polygonCentroid } from "../world/geo";
import { resolveBuildingHeight } from "../world/massing";
import type { GrapplePoint } from "./PlayerController";

/**
 * A skyline hitch is a named grapple anchor: stand inside its radius and the
 * interaction prompt offers a rope ride up to the roof. Anchors sit just above
 * the collider crown (building.height) so arrival drops the player onto a
 * real walkable surface rather than into geometry.
 */
export interface SkylineHitch extends GrapplePoint {
  id: string;
  landmarkId: string;
  /** Short destination name, e.g. "Rotunda dome". */
  name: string;
  label: string;
  radius: number;
}

/** Landmarks that keep a bespoke anchor instead of a computed roof crown. */
const FIXED_HITCHES: Record<string, { name: string; y: number; radius: number }> = {
  rotunda: { name: "Rotunda dome", y: 19, radius: 18 },
  "scott-stadium": { name: "Scott Stadium rim", y: 16, radius: 26 },
};

/** Landmarks whose OSM building (or a 9 m fallback) hosts a roof hitch. */
const ROOF_HITCH_IDS = new Set([
  "pavilion-i",
  "pavilion-ii",
  "pavilion-iii",
  "pavilion-iv",
  "pavilion-v",
  "pavilion-vi",
  "pavilion-vii",
  "pavilion-viii",
  "pavilion-ix",
  "pavilion-x",
  "old-cabell-hall",
  "new-cabell-hall",
  "shannon-library",
  "newcomb-hall",
  "memorial-gymnasium",
  "mcintire-amphitheatre",
  "fralin-museum",
  "aquatic-fitness-center",
  "rice-hall",
  "davenport-field",
  "john-paul-jones-arena",
  "observatory-hill",
]);

const ROOF_ANCHOR_LIFT = 1.8;
const DEFAULT_HITCH_RADIUS = 16;
const FALLBACK_ROOF_HEIGHT = 9;

export function skylineInteractId(hitch: Pick<SkylineHitch, "landmarkId">): string {
  return `skyline:${hitch.landmarkId}`;
}

/**
 * Derives the Grounds' hitch network: the Rotunda dome, every pavilion roof
 * along the Lawn, and the tall halls beyond it. Placement is data-driven so a
 * rebuilt world pack keeps the anchors honest.
 */
export function buildSkylineHitches(
  world: Pick<WorldSnapshot, "landmarks" | "buildings">,
): SkylineHitch[] {
  const hitches: SkylineHitch[] = [];
  for (const landmark of world.landmarks) {
    const fixed = FIXED_HITCHES[landmark.id];
    if (fixed) {
      hitches.push({
        id: skylineInteractId({ landmarkId: landmark.id }),
        landmarkId: landmark.id,
        name: fixed.name,
        label: `Skyline hitch — ${fixed.name}`,
        x: landmark.position[0],
        y: fixed.y,
        z: landmark.position[1],
        radius: fixed.radius,
      });
      continue;
    }
    if (!ROOF_HITCH_IDS.has(landmark.id)) continue;
    const building = world.buildings.find((b) => b.landmarkId === landmark.id);
    const [cx, cz] = building ? polygonCentroid(building.footprint) : landmark.position;
    const roof = building ? resolveBuildingHeight(building) : FALLBACK_ROOF_HEIGHT;
    hitches.push({
      id: skylineInteractId({ landmarkId: landmark.id }),
      landmarkId: landmark.id,
      name: landmark.name,
      label: `Skyline hitch — ${landmark.name}`,
      x: cx,
      y: roof + ROOF_ANCHOR_LIFT,
      z: cz,
      radius: DEFAULT_HITCH_RADIUS,
    });
  }
  return hitches;
}
