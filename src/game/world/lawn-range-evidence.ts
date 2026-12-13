import type { Vec2, WorldBuilding } from "@/types/world";
import { ensureCCW, hashString, polygonCentroid, simplifyRing } from "./geo";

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

/** Walk-facing student-room door census transcribed from the full-resolution
 * HABS VA,2-CHAR,1B elevation strips. Pixel centers were read in the rotated
 * sheet strips and registered to Lawn-axis chainage with the already binding
 * connector chimney centers as same-strip fiducials. The values are therefore
 * fixed transcription derivations, not a modulo colonnade cadence and not the
 * distorted production footprint axis envelopes. Estimated absolute registration
 * uncertainty remains approximately +/-0.5m; relative irregular spacing is
 * intentionally preserved. */
export interface LawnRangeDoorEvidence {
  buildingId: string;
  side: 1 | -1;
  count: number;
  axisPositionsMeters: readonly number[];
  /** Broad registration envelope used only as an ownership sanity check. It is
   * not a measured connector endpoint pair; the parent audit explicitly forbids
   * treating the compressed footprint axis envelopes as measured HABS spans. */
  axisRegistrationEnvelopeMeters: readonly [number, number];
  censusLabel: string;
  transcriptionLabel: string;
  inferenceLabel: string;
}

const LAWN_RANGE_DOOR_CENSUS_LABEL = "HABS VA,2-CHAR,1B connector door census: exactly one full-height six-panel door per student room in the eight continuous Lawn connector ranges";
const LAWN_RANGE_DOOR_TRANSCRIPTION_LABEL = "full-resolution HABS rotated elevation-strip transcription calibrated per connector against the binding chimney-chainage fiducials; positions rounded to 0.01m and not derived from production footprint envelopes or continuous colonnade modulo cadence";
const LAWN_RANGE_DOOR_INFERENCE_LABEL = "exact scanned joinery dimensions unresolved; no connector center is generated by continuous colonnade modulo cadence";
const LAWN_RANGE_DOOR_E4_TRANSCRIPTION_LABEL = "full-resolution HABS rotated elevation-strip transcription calibrated against binding chimney-chainage fiducials: eight leaf centers are directly resolved; census position roomIndex 4 is a bounded inferred center in the terrace/pier interruption, with the ninth-door total fixed by the room census rather than cadence; not derived from production footprint envelopes";
const LAWN_RANGE_DOOR_E4_INFERENCE_LABEL = "w339377830 roomIndex 4 (axis 164.41m) is bounded inference because the scanned elevation has an unresolved terrace/pier interruption there; exact scanned joinery dimensions remain unresolved";

function lawnRangeDoorEvidence(
  buildingId: string,
  side: 1 | -1,
  axisPositionsMeters: readonly number[],
  axisRegistrationEnvelopeMeters: readonly [number, number],
  transcriptionLabel: string = LAWN_RANGE_DOOR_TRANSCRIPTION_LABEL,
  inferenceLabel: string = LAWN_RANGE_DOOR_INFERENCE_LABEL,
): LawnRangeDoorEvidence {
  return Object.freeze({
    buildingId,
    side,
    count: axisPositionsMeters.length,
    axisPositionsMeters: Object.freeze([...axisPositionsMeters]),
    axisRegistrationEnvelopeMeters: Object.freeze([...axisRegistrationEnvelopeMeters]) as readonly [number, number],
    censusLabel: LAWN_RANGE_DOOR_CENSUS_LABEL,
    transcriptionLabel,
    inferenceLabel,
  });
}

export const LAWN_RANGE_DOOR_EVIDENCE_ENTRIES: readonly LawnRangeDoorEvidence[] = Object.freeze([
  lawnRangeDoorEvidence("w339379991", -1, [36.4, 40.39, 44.36, 48.35], [34, 51]),
  lawnRangeDoorEvidence("w339379993", -1, [64.88, 68.91, 72.97, 79.1, 83.1, 87.19], [62, 90]),
  lawnRangeDoorEvidence("w339379992", -1, [107.43, 111.85, 116.25, 120.7, 125.1, 129.42, 133.85], [104, 135]),
  lawnRangeDoorEvidence("w339379990", -1, [148.07, 151.41, 154.71, 157.93, 161.24, 164.54, 167.85, 171.17, 174.47], [146, 177]),
  lawnRangeDoorEvidence("w339377833", 1, [34.06, 38.01, 43.93, 47.88], [31, 51]),
  lawnRangeDoorEvidence("w339377834", 1, [64.19, 68.49, 72.78, 79.29, 83.54, 87.83], [62, 90]),
  lawnRangeDoorEvidence("w339377828", 1, [104.35, 108.79, 113.31, 120.04, 124.5, 128.87, 133.34], [102, 135]),
  lawnRangeDoorEvidence("w339377830", 1, [148.85, 153.01, 157.09, 161.27, 164.41, 167.52, 171.7, 175.88, 180.21], [145, 182], LAWN_RANGE_DOOR_E4_TRANSCRIPTION_LABEL, LAWN_RANGE_DOOR_E4_INFERENCE_LABEL),
]);

export const LAWN_RANGE_DOOR_EVIDENCE_BY_ID: ReadonlyMap<string, LawnRangeDoorEvidence> = new Map(
  LAWN_RANGE_DOOR_EVIDENCE_ENTRIES.map((entry) => [entry.buildingId, entry]),
);

export const LAWN_RANGE_DOOR_TOTAL_CENSUS = LAWN_RANGE_DOOR_EVIDENCE_ENTRIES.reduce(
  (total, entry) => total + entry.count,
  0,
);

export const LAWN_RANGE_MASSING_EVIDENCE_BY_ID: ReadonlyMap<string, LawnRangeMassingEvidence> = new Map(
  LAWN_RANGE_MASSING_EVIDENCE_ENTRIES.map((entry) => [entry.buildingId, entry]),
);

export function lawnRangeMassingEvidenceFor(buildingId: string): LawnRangeMassingEvidence | undefined {
  return LAWN_RANGE_MASSING_EVIDENCE_BY_ID.get(buildingId);
}

export interface LawnRangeDoorMassingPlane {
  buildingId: string;
  simplifiedEdgeIndex: number;
  ax: number;
  az: number;
  cx: number;
  cz: number;
  tx: number;
  tz: number;
  outwardX: number;
  outwardZ: number;
  wallOutsetMeters: number;
}

function approximateRingHalfWidth(ring: readonly Vec2[]): number {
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

/** Exact visible outer shell plane for the connector edge whose generic opening
 * cells are suppressed. This is not an opening-endpoint transcription: the
 * chainage census remains HABS-derived. The plane is only the runtime occlusion
 * registration surface, reproducing `pushBuilding` ring simplification and its
 * deterministic millimetre wall-outset jitter so surface-mounted joinery can be
 * registered to the wall that actually occludes it. */
export function lawnRangeDoorMassingPlaneForBuilding(building: WorldBuilding): LawnRangeDoorMassingPlane | undefined {
  const evidence = lawnRangeMassingEvidenceFor(building.id);
  const edgeIndex = evidence?.simplifiedOpeningEdgeIndices[0];
  if (!evidence || edgeIndex === undefined || building.footprint.length < 3) return undefined;
  const ring = ensureCCW(building.footprint);
  const halfW = approximateRingHalfWidth(ring);
  const epsilon = Math.min(0.5, Math.max(0.15, halfW * 0.04));
  const simple = simplifyRing(ring, epsilon);
  const a = simple[edgeIndex];
  const c = simple[(edgeIndex + 1) % simple.length];
  if (!a || !c) return undefined;
  const ex = c[0] - a[0];
  const ez = c[1] - a[1];
  const length = Math.hypot(ex, ez);
  if (length < 1e-6) return undefined;
  const outwardX = ez / length;
  const outwardZ = -ex / length;
  const wallOutsetMeters = (hashString(`${building.id}:wall-outset`) % 9) * 0.0011;
  return Object.freeze({
    buildingId: building.id,
    simplifiedEdgeIndex: edgeIndex,
    ax: a[0] + outwardX * wallOutsetMeters,
    az: a[1] + outwardZ * wallOutsetMeters,
    cx: c[0] + outwardX * wallOutsetMeters,
    cz: c[1] + outwardZ * wallOutsetMeters,
    tx: ex / length,
    tz: ez / length,
    outwardX,
    outwardZ,
    wallOutsetMeters,
  });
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
