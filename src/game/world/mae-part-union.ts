import type { Vec2 } from "@/types/world";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "./measured-building-evidence";
import { ensureCCW, simplifyRing } from "./geo";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

/**
 * Evidence-labelled ownership model for the Mechanical/Aerospace Engineering
 * measured building-part cluster.
 *
 * measured: the three OSM footprints/heights and four entrance nodes are present
 * in the shipped world snapshot. w44528421 is the outer measured building shell;
 * w341569723 and w341569725 are nested measured parts with taller roofplate
 * evidence.
 *
 * derived: the nested polygons are almost entirely inside the outer shell and
 * share exterior boundary segments with it. Treating all three as independent
 * full-height shells therefore creates two owners for the same lower envelope.
 * The outer shell owns the lower exterior envelope and all four measured entry
 * nodes; each nested part contributes measured massing and complete upper
 * architectural surfaces above the outer shell's wall-to-roof intersection.
 *
 * inferred: this is a renderer ownership union, not a claim about unavailable
 * OSM building:part/min_level semantics. The nested parts are not deleted and
 * their measured roofplate heights remain authoritative.
 *
 * unknown: the exact original construction split/terrace design. No stair,
 * retaining-wall, canopy, planting, or hardscape architecture is invented here.
 */
export const MAE_PART_UNION_CLUSTER = Object.freeze({
  parentId: "w44528421",
  partIds: Object.freeze(["w341569723", "w341569725"] as const),
  measuredEntranceNodeIds: Object.freeze(["n3455085316", "n3455085317", "n3455085318", "n2732040430"] as const),
  evidence: Object.freeze({
    measured: Object.freeze([
      "https://www.openstreetmap.org/way/44528421",
      "https://www.openstreetmap.org/way/341569723",
      "https://www.openstreetmap.org/way/341569725",
      "https://www.openstreetmap.org/node/3455085316",
      "https://www.openstreetmap.org/node/3455085317",
      "https://www.openstreetmap.org/node/3455085318",
      "https://www.openstreetmap.org/node/2732040430",
    ]),
    derived: Object.freeze([
      "nested-part-containment-about-99.7-percent",
      "shared-exterior-boundary-segments",
      "outer-shell-wall-to-roof-intersection-is-the-lower-envelope-owner-top",
    ]),
    inferred: Object.freeze(["renderer-building-part-union"]),
    unknown: Object.freeze(["unpreserved-osm-building-part-level-semantics", "exact-split-level-terrace-construction"]),
  }),
});

/** Measured outer-shell footprint copied as evidence so the nested part clip
 * plane is derived from the same terrain-pad algorithm as the production parent
 * shell rather than hardcoded as a single elevation. A regression test compares
 * this evidence copy with the immutable shipped world record. */
export const MAE_PARENT_MEASURED_FOOTPRINT: readonly Vec2[] = Object.freeze([
  [-653.9000000000001, 306.90000000000003],
  [-656.2, 312.70000000000005],
  [-647.1, 316.6],
  [-667.1, 365.90000000000003],
  [-673, 363.5],
  [-675.9000000000001, 362.3],
  [-677.9000000000001, 366.70000000000005],
  [-683.7, 364.1],
  [-686.1, 363],
  [-685.3000000000001, 361.40000000000003],
  [-689.3000000000001, 359.6],
  [-688.1, 357.20000000000005],
  [-687.4000000000001, 355.6],
  [-697.7, 351.3],
  [-677.6, 304],
  [-668.1, 308.1],
  [-667.1, 305.90000000000003],
  [-665.5, 302],
  [-660.1, 304.3],
] as const);

function halfWidth(ring: readonly Vec2[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

/** The exact deterministic simplified outer ring consumed by the ordinary
 * building emitter. The pad datum must come from this production ring, not the
 * unsimplified evidence ring, because pushBuilding measures terrain after the
 * same simplification. */
export function maeParentProductionRing(): Vec2[] {
  const ring = ensureCCW(MAE_PARENT_MEASURED_FOOTPRINT.map((point) => [point[0], point[1]] as Vec2));
  const width = halfWidth(ring);
  return simplifyRing(ring, Math.min(0.5, Math.max(0.15, width * 0.04))) as Vec2[];
}

export function isMaePartUnionNestedPart(buildingId: string): boolean {
  return (MAE_PART_UNION_CLUSTER.partIds as readonly string[]).includes(buildingId);
}

function measuredHeightMeters(buildingId: string): number {
  const measured = MEASURED_BUILDING_HEIGHT_BY_ID.get(buildingId);
  if (!measured) throw new Error(`MAE union member ${buildingId} is missing measured height evidence`);
  return measured.heightMeters;
}

/** Absolute world Y of the outer shell's wall-to-roof intersection. The parent
 * pad is recomputed from measured footprint evidence and the live terrain
 * sampler, so future terrain/stair grading changes move this derived plane with
 * the owning shell instead of stranding a hardcoded clip elevation. */
export function maeOuterShellWallTopAbsoluteY(terrain?: TerrainSampler): number {
  const parentPadBase = terrain ? measureTerrainPad(terrain, maeParentProductionRing()).base : 0;
  return parentPadBase + measuredHeightMeters(MAE_PART_UNION_CLUSTER.parentId);
}

/** Bottom of the nested part's additive upper shell in that part's ordinary
 * pad-relative coordinate system. Everything below this plane is inside the
 * lower envelope already owned by w44528421 and must not be emitted a second
 * time by the nested part. */
export function maeNestedPartUpperShellBottomLocalY(buildingId: string, partPadBase: number, terrain?: TerrainSampler): number {
  if (!isMaePartUnionNestedPart(buildingId)) return -Infinity;
  return maeOuterShellWallTopAbsoluteY(terrain) - partPadBase;
}

export function maeNestedPartMeasuredRoofplateLocalY(buildingId: string): number {
  return measuredHeightMeters(buildingId);
}
