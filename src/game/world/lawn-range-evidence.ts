import type { Vec2, WorldBuilding } from "@/types/world";
import { polygonCentroid } from "./geo";

/** Exact continuous Lawn student-room connector ranges whose HABS massing is
 * corrected by this lane. This table is intentionally keyed only by the eight
 * approved way IDs; it is not a spatial, material-color, typology, or Lawn-wide
 * selection mechanism. */
export interface LawnRangeChimneyEvidence {
  /** Census transcription count from the directly inspected HABS connector
   * elevations. This is deliberately redundant with axisPositionsMeters so a
   * malformed table cannot silently drop or duplicate a stack. */
  count: number;
  /** Binding Lawn-axis chainages in meters, transcribed from the HABS sheet and
   * rounded to 0.01m by the R3CHIMNEY0 audit. These are fixed evidence-derived
   * positions, not a cadence or generation rhythm. */
  axisPositionsMeters: readonly number[];
  censusLabel: string;
  inferenceLabel: string;
}

export interface LawnRangeMassingEvidence {
  buildingId: string;
  wallPlateMeters: 3.05;
  effectiveLevels: 1;
  maximumWallPlateMeters: 3.35;
  /** Exact packed source-ring edge indexes whose ground-floor opening cells
   * overlap the continuous custom colonnade door/window ownership. Shell
   * masonry remains fully emitted; only those duplicate opening cells are
   * suppressed. */
  colonnadeOpeningEdgeIndices: readonly number[];
  /** Exact edge indexes after the production ring is CCW-normalized and
   * simplified by `pushBuilding`. East connector stair-step vertex pairs merge
   * into one long simplified frontage edge, so these are not always the same
   * indexes as the packed source census. */
  simplifiedOpeningEdgeIndices: readonly number[];
  /** Low one-story plate reserve used only to preserve the already planned
   * ground-floor aperture row. The pre-existing 1.72m aperture metadata puts
   * its head at 2.62m, leaving 0.43m below the 3.05m plate. The 0.42m planner
   * reserve is a centimeter-conservative floating-point guard inside that physical
   * clearance, not a second-floor or new-fenestration claim. */
  openingTopReserveMeters: 0.42;
  chimneys: LawnRangeChimneyEvidence;
  evidenceLabel: string;
  inferenceLabel: string;
}

const LAWN_RANGE_EVIDENCE_LABEL = "HABS VA,2-CHAR,1B West Lawn elevation directly inspected; East Lawn elevation strip visually preflighted from the same measured sheet; committed HABS-derived colonnade order model";
const LAWN_RANGE_INFERENCE_LABEL = "bounded construction inference; wallplate aligned to the 3.02m colonnade order and rear-wall plate evidence, not lidar-measured";
const LAWN_RANGE_CHIMNEY_CENSUS_LABEL = "HABS VA,2-CHAR,1B connector chimney census transcription: counts and Lawn-axis chainages are fixed audit-derived evidence positions with approximately +/-0.5m absolute registration uncertainty";
const LAWN_RANGE_CHIMNEY_INFERENCE_LABEL = "cross-range depth is the footprint lateral midpoint by bounded inference; exact cross-range depth, flue count, cap construction, brick bond, and roof-pitch intersection are unresolved/inferred, not measured";

function lawnRangeEvidence(
  buildingId: string,
  colonnadeOpeningEdgeIndices: readonly number[],
  simplifiedOpeningEdgeIndices: readonly number[],
  chimneyAxisPositionsMeters: readonly number[],
): LawnRangeMassingEvidence {
  return Object.freeze({
    buildingId,
    wallPlateMeters: 3.05 as const,
    effectiveLevels: 1 as const,
    maximumWallPlateMeters: 3.35 as const,
    colonnadeOpeningEdgeIndices: Object.freeze([...colonnadeOpeningEdgeIndices]),
    simplifiedOpeningEdgeIndices: Object.freeze([...simplifiedOpeningEdgeIndices]),
    openingTopReserveMeters: 0.42 as const,
    chimneys: Object.freeze({
      count: chimneyAxisPositionsMeters.length,
      axisPositionsMeters: Object.freeze([...chimneyAxisPositionsMeters]),
      censusLabel: LAWN_RANGE_CHIMNEY_CENSUS_LABEL,
      inferenceLabel: LAWN_RANGE_CHIMNEY_INFERENCE_LABEL,
    }),
    evidenceLabel: LAWN_RANGE_EVIDENCE_LABEL,
    inferenceLabel: LAWN_RANGE_INFERENCE_LABEL,
  });
}

export const LAWN_RANGE_MASSING_EVIDENCE_ENTRIES: readonly LawnRangeMassingEvidence[] = Object.freeze([
  lawnRangeEvidence("w339379991", [2], [2], [38.35, 46.37]),
  lawnRangeEvidence("w339379993", [2], [2], [66.67, 70.92, 80.99, 85.49]),
  lawnRangeEvidence("w339379992", [2], [2], [109.22, 113.97, 122.97, 131.48]),
  lawnRangeEvidence("w339379990", [3], [3], [149.73, 156.28, 162.82, 169.78, 175.92]),
  lawnRangeEvidence("w339377833", [3, 4], [0], [36.04, 45.85]),
  lawnRangeEvidence("w339377834", [3, 4], [0], [66.04, 70.54, 81.21, 85.82]),
  lawnRangeEvidence("w339377828", [3, 4], [0], [106.34, 115.34, 122.29, 130.87]),
  lawnRangeEvidence("w339377830", [3, 4], [0], [150.9, 159.07, 169.54, 173.87]),
]);

export const LAWN_RANGE_MASSING_TARGET_IDS: readonly string[] = Object.freeze(
  LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.map((entry) => entry.buildingId),
);

export const LAWN_RANGE_MASSING_EVIDENCE_BY_ID: ReadonlyMap<string, LawnRangeMassingEvidence> = new Map(
  LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.map((entry) => [entry.buildingId, entry]),
);

export function lawnRangeMassingEvidenceFor(buildingId: string): LawnRangeMassingEvidence | undefined {
  return LAWN_RANGE_MASSING_EVIDENCE_BY_ID.get(buildingId);
}

/** Frozen registration of the production Rotunda-to-Old-Cabell Lawn axis in
 * PR143 world coordinates. The runtime generation path receives one building at
 * a time and therefore cannot reconstruct the two-landmark axis without
 * importing the packed world snapshot. This is only an axis registration, not a
 * set of frozen chimney x/z positions: every chimney center below is derived
 * from its owning footprint cross-section at the evidence chainage. A focused
 * test proves this registration agrees with `lawnAxis(world)`. */
export const LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION = Object.freeze({
  ox: -0.03876699246457678,
  oz: 0.4448510271856776,
  dx: -0.3916348343665067,
  dz: 0.9201207293125826,
  length: 332.62107539630955,
});

export interface LawnRangeChimneyAxis {
  ox: number;
  oz: number;
  dx: number;
  dz: number;
  length: number;
}

export interface LawnRangeChimneyPlacement {
  buildingId: string;
  /** Fixed evidence chainage along the Lawn axis. */
  tMeters: number;
  /** Bounded-inference lateral midpoint of the owning footprint cross-section. */
  lateralMeters: number;
  /** Footprint/axis-derived world center. These are outputs, not authored constants. */
  x: number;
  z: number;
  axisDx: number;
  axisDz: number;
}

function chimneyAxisCoords(axis: LawnRangeChimneyAxis, x: number, z: number): { t: number; l: number } {
  const rx = x - axis.ox;
  const rz = z - axis.oz;
  return { t: rx * axis.dx + rz * axis.dz, l: rx * axis.dz + rz * -axis.dx };
}

function chimneyAxisPoint(axis: LawnRangeChimneyAxis, t: number, l: number): Vec2 {
  return [axis.ox + axis.dx * t + axis.dz * l, axis.oz + axis.dz * t + -axis.dx * l];
}

/** Resolve exact census chainages against the owning source footprint.
 * The scanline intersection uses the production Lawn-axis relationship. If a
 * census chainage does not produce a footprint interval containing the
 * footprint centroid, generation fails explicitly rather than approximating a
 * chimney outside the approved ownership boundary. */
export function lawnRangeChimneyPlacementsForRing(
  buildingId: string,
  ring: readonly Vec2[],
  axis: LawnRangeChimneyAxis = LAWN_RANGE_CHIMNEY_AXIS_REGISTRATION,
): readonly LawnRangeChimneyPlacement[] {
  const evidence = lawnRangeMassingEvidenceFor(buildingId);
  if (!evidence) return [];
  if (ring.length < 3) throw new Error(`Lawn connector ${buildingId} chimney census requires a polygonal footprint`);
  const axisRing = ring.map((point) => chimneyAxisCoords(axis, point[0], point[1]));
  const [centroidX, centroidZ] = polygonCentroid(ring);
  const centroid = chimneyAxisCoords(axis, centroidX, centroidZ);
  return evidence.chimneys.axisPositionsMeters.map((tMeters) => {
    const intersections: number[] = [];
    for (let index = 0; index < axisRing.length; index += 1) {
      const a = axisRing[index]!;
      const b = axisRing[(index + 1) % axisRing.length]!;
      if ((a.t <= tMeters && b.t > tMeters) || (b.t <= tMeters && a.t > tMeters)) {
        const fraction = (tMeters - a.t) / (b.t - a.t);
        intersections.push(a.l + (b.l - a.l) * fraction);
      }
    }
    intersections.sort((a, b) => a - b);
    if (intersections.length < 2 || intersections.length % 2 !== 0) {
      throw new Error(`Lawn connector ${buildingId} chimney chainage ${tMeters} produced ${intersections.length} footprint intersections`);
    }
    let interval: readonly [number, number] | undefined;
    for (let index = 0; index + 1 < intersections.length; index += 2) {
      const low = intersections[index]!;
      const high = intersections[index + 1]!;
      if (centroid.l >= low - 1e-7 && centroid.l <= high + 1e-7) {
        interval = [low, high] as const;
        break;
      }
    }
    if (!interval) {
      throw new Error(`Lawn connector ${buildingId} chimney chainage ${tMeters} has no footprint interval containing the centroid`);
    }
    const lateralMeters = (interval[0] + interval[1]) / 2;
    const [x, z] = chimneyAxisPoint(axis, tMeters, lateralMeters);
    return Object.freeze({
      buildingId,
      tMeters,
      lateralMeters,
      x,
      z,
      axisDx: axis.dx,
      axisDz: axis.dz,
    });
  });
}

export const LAWN_RANGE_CHIMNEY_SHAFT_ALONG_RANGE_METERS = 0.85;
export const LAWN_RANGE_CHIMNEY_SHAFT_ACROSS_RANGE_METERS = 0.75;
export const LAWN_RANGE_CHIMNEY_CAP_ALONG_RANGE_METERS = 1.0;
export const LAWN_RANGE_CHIMNEY_CAP_ACROSS_RANGE_METERS = 0.9;
export const LAWN_RANGE_CHIMNEY_CAP_HEIGHT_METERS = 0.12;
/** Bounded silhouette exposure above the emitted local roof upper envelope,
 * including the existing ridge cap where present. */
export const LAWN_RANGE_CHIMNEY_CAP_TOP_ABOVE_ROOF_UPPER_METERS = 1.02;
/** Deep masonry intersection below the wall plate so shafts cannot hover or
 * merely touch the slope at a coplanar point. */
export const LAWN_RANGE_CHIMNEY_SHAFT_EMBED_BELOW_PLATE_METERS = 0.35;
/** Eight shaft side triangles plus eight cap side triangles and two cap top
 * triangles. Hidden shaft top/bottom and cap underside faces are intentionally
 * omitted inside the solid masonry/roof intersection. */
export const LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY = 18;
export const LAWN_RANGE_CHIMNEY_TOTAL_CENSUS = LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.reduce(
  (total, entry) => total + entry.chimneys.count,
  0,
);
export const LAWN_RANGE_CHIMNEY_TOTAL_TRIANGLES = LAWN_RANGE_CHIMNEY_TOTAL_CENSUS * LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY;

/** Architectural/opening planning clone for the renderer. The packed world
 * snapshot remains immutable; only the exact evidence-owned connector cohort
 * receives effective one-level planning. All footprint, roof, material,
 * collision, terrain, and facade metadata fields pass through unchanged. */
export function architectureBuildingWithLawnRangeEvidence(building: WorldBuilding, resolvedHeight: number): WorldBuilding {
  const evidence = lawnRangeMassingEvidenceFor(building.id);
  if (!evidence) return { ...building, height: resolvedHeight };
  return {
    ...building,
    height: resolvedHeight,
    levels: evidence.effectiveLevels,
  };
}
