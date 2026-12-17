import earcut from "earcut";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, ROOF_DARK, ROOF_SLATE, TRIM_WHITE } from "../materials/palette";
import { createSink, type GeometrySink } from "../render/merge";
import type { ChunkBuilder } from "./chunks";
import { pushGableRoof, pushHipRoof, pushPolygonCap } from "./extrude";
import { ensureCCW, hashString, outsetRing, polygonCentroid, simplifyRing, stripClosing } from "./geo";
import {
  computeSelectiveDepthWallTriangulation,
  geometricOpeningGridPhase,
  proceduralOpeningEdgeEligible,
  planFacadeOpenings,
  usesEvidenceBackedGeometricOpenings,
  pushBuildingArchitecture,
  type FacadeOpeningPlan,
} from "./architecture-details";
import { encodeFacadeShaderColorR, encodeFacadeShaderMeta, resolveFacade } from "./architecture/profiles";
import type { FrontageIndex } from "./frontage";
import { resolveBuildingHeight } from "./massing";
import { foundationColorForMaterial, pushTerrainConformingFoundation } from "./foundation";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";
import {
  architectureBuildingWithLawnRangeEvidence,
  LAWN_RANGE_CHIMNEY_CAP_ACROSS_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_CAP_ALONG_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_CAP_HEIGHT_METERS,
  LAWN_RANGE_CHIMNEY_CAP_TOP_ABOVE_ROOF_UPPER_METERS,
  LAWN_RANGE_CHIMNEY_SHAFT_ACROSS_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_SHAFT_ALONG_RANGE_METERS,
  LAWN_RANGE_CHIMNEY_SHAFT_EMBED_BELOW_PLATE_METERS,
  lawnRangeChimneyPlacementsForRing,
  lawnRangeMassingEvidenceFor,
} from "./lawn-range-evidence";
import { pushOrientedBox } from "./landmarks/classical";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "./measured-building-evidence";
import {
  measuredFlatRoofPlaneFor,
  measuredFlatRoofPlanePrepadY,
  measuredFlatRoofWallTopProfiles,
  pushMeasuredFlatRoofPlaneCap,
} from "./measured-flat-roof-planes";
import { applyEngineeringWayFacadeOwnership, engineeringWayOwnershipSpecFor, pushEngineeringWayOwnedDetails } from "./engineering-way-facade-ownership";
import { isMaePartUnionNestedPart, maeNestedPartUpperShellBottomLocalY } from "./mae-part-union";
import {
  buildStraightSkeletonRoof,
  pushStraightSkeletonRoof,
  type BuildingRoofOutcome,
  type RoofGenerationMethod,
} from "./roof-skeleton";
import { isChemistryMassingBuilding, pushChemistryUpperMassing } from "./chemistry-massing";
import { isClarkMassingBuilding, pushClarkMeasuredMassing } from "./clark-massing";
import { isRobertsonMassingBuilding, pushRobertsonMeasuredMassing } from "./robertson-massing";
import {
  GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS,
  isGraduateHotelMassingBuilding,
  pushGraduateHotelMeasuredMassing,
} from "./graduate-hotel-massing";
import {
  WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS,
  isWilsdorfMassingBuilding,
  pushWilsdorfMeasuredMassing,
} from "./wilsdorf-massing";
import {
  SAINT_PAUL_WALLPLATE_HEIGHT_METERS,
  isSaintPaulMassingBuilding,
  pushSaintPaulMeasuredMassing,
} from "./saint-paul-massing";
import { isCentralParkingMassingBuilding, pushCentralParkingMeasuredMassing } from "./central-parking-massing";
import { STACEY_HALL_WALLPLATE_HEIGHT_METERS, isStaceyHallMassingBuilding } from "./stacey-hall-massing";
import {
  DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS,
  isDraftsmanMassingBuilding,
  pushDraftsmanMeasuredMassing,
} from "./draftsman-massing";
import {
  BATTLE_LOWER_ENVELOPE_HEIGHT_METERS,
  isBattleMassingBuilding,
  pushBattleMeasuredMassing,
} from "./battle-massing";
import {
  cornerPairWallplateHeightMeters,
  isCornerPairMassingBuilding,
  pushCornerPairMeasuredMassing,
} from "./corner-pair-massing";
import {
  BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y,
  BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS,
  BOOKSTORE_PYRAMID_APEX_LOCAL_Y,
  bookstoreNestedPartUpperExteriorEdgeMask,
  bookstoreOuterShellPadBaseY,
  bookstorePyramidalRoofEvidenceFor,
  isBookstorePartUnionNestedPart,
  isBookstorePyramidalUnionPart,
  pushBookstorePyramidalRoof,
} from "./bookstore-part-union";
import {
  WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y,
  WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS,
  isWilsonLowerEnvelopeBuilding,
  isWilsonPartUnionNestedPart,
  pushWilsonMeasuredRoofscape,
  wilsonOuterShellPadBaseY,
} from "./wilson-part-union";
import {
  graduateCourtWallplateLocalY,
  isGraduateCourtMassingBuilding,
  pushGraduateCourtMeasuredMassing,
} from "./graduatecourt-massing";
import {
  THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y,
  THORNTON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS,
  THORNTON_PARENT_MEASURED_COURTYARD,
  THORNTON_PARENT_MEASURED_FOOTPRINT,
  isThorntonMeasuredRoofParent,
  isThorntonPartUnionNestedPart,
  pushThorntonMeasuredRoofscape,
  thorntonOuterOriginElevationMeters,
  thorntonOuterShellPadBaseY,
} from "./thornton-part-union";
import {
  createThorntonNestedUpperWallTopProfile,
  createThorntonTerminationProfile,
  THORNTON_NESTED_TRANSITION_MEASURED_LOWER_BOTTOM_LOCAL_Y,
  THORNTON_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y,
  type ThorntonWallTopProfile,
} from "./thornton-walltop-termination";
import {
  isMcCormickMeasuredRoofBuilding,
  mccormickFacadeTopProfiles,
  pushMcCormickMeasuredRoofscape,
} from "./mccormickroof-massing";
import {
  isPhysicsMeasuredRoofBuilding,
  physicsFacadeTopProfiles,
  pushPhysicsMeasuredRoofscape,
} from "./physicsroof-massing";
import {
  dellFacadeTopProfiles,
  dellMeasuredTerminationYAtPoint,
  dellNominalWallplateLocalY,
  isDellMeasuredRoofBuilding,
  pushDellMeasuredRoof,
} from "./dellroof-massing";
import {
  isElsonMeasuredRoofBuilding,
  elsonFacadeTopProfiles,
  pushElsonMeasuredRoofscape,
} from "./elsonroof-massing";
import {
  isNewcombMeasuredRoofBuilding,
  newcombFacadeTopProfiles,
  newcombMeasuredTerminationYAtPoint,
  pushNewcombMeasuredRoofscape,
} from "./newcombroof-massing";

/**
 * Same-footprint duplicate shells confirmed by the measured Engineering Way
 * polygon scan. In each pair the first OSM object is the canonical measured
 * building outline and the suppressed object is a second extrusion over the
 * same plan area: Olsson w44528325 / duplicate w341569770 and Jesser
 * w44528393 / duplicate w341688937. Rendering both shells mixes incompatible
 * roof/facade systems and produces coplanar wall artifacts. Collision still
 * consumes the authoritative world snapshot unchanged; this is only the
 * narrow renderer-side duplicate-shell consumption permitted for these two
 * measured overlaps.
 */
export const SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS = new Set([
  "w341569770",
  "w341688937",
]);

export function pitchedRoofEaveOverhang(building: WorldBuilding, halfWidth: number, minimumEdgeLength = Infinity): number {
  if ((building.roof !== "hipped" && building.roof !== "gabled") || halfWidth < 2.1) return 0;
  const facade = resolveFacade(building);
  const evidenceScale = facade.confidence === "fallback" ? 0.72 : facade.confidence === "inferred" ? 0.88 : 1;
  const dimensioned = Math.max(0.24, Math.min(0.36, halfWidth * 0.055));
  return Math.min(dimensioned * evidenceScale, minimumEdgeLength * 0.3);
}

function minimumRingEdgeLength(ring: readonly (readonly number[])[]): number {
  let minimum = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    minimum = Math.min(minimum, Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!));
  }
  return minimum;
}

export interface StableFacadeShaderEncoding {
  /** Height/grid/seed payload carried by the interpolated red vertex-color
   * channel. Keeping this below 2^13 leaves a wide float interpolation guard
   * around the shader's integer decode. */
  redMeta: number;
  /** Opening/material/confidence/roofline payload carried in guarded mixed-
   * radix intervals of the facade-local V channel below the wall-mode stride. */
  facadeDetailCode: number;
}

/** Repack the legacy 24-bit facade payload into spatially separated channels.
 * The legacy red-channel integer can exceed 6 million on ordinary brick fabric;
 * although every vertex of a wall triangle carries the same value, rasterizer
 * interpolation roundoff at that magnitude crosses integer bit boundaries and
 * reads as dense vertical barcode striping at grazing angles. The facade V
 * channel reserves 65536 units per wall mode while measured wall height uses
 * less than 41 units, leaving guarded mixed-radix room for opening, material,
 * confidence, and roofline. Red then carries only 13 bits with at least a
 * half-integer decode margin. Geometry, attributes, programs, textures, and draw calls are
 * unchanged: this is solely a numerical encoding ownership correction. */
export function stableFacadeShaderEncoding(meta: number): StableFacadeShaderEncoding {
  const take = (value: number, radix: number): [number, number] => {
    const field = value % radix;
    return [field, (value - field) / radix];
  };
  let rest = meta;
  let opening: number;
  let material: number;
  let confidence: number;
  let roofline: number;
  let heightQ: number;
  let gridQ: number;
  [opening, rest] = take(rest, 8);
  [material, rest] = take(rest, 8);
  [confidence, rest] = take(rest, 4);
  [roofline, rest] = take(rest, 8);
  [heightQ, rest] = take(rest, 64);
  [gridQ, rest] = take(rest, 64);
  const seed = rest;
  if (roofline > 5) throw new Error(`unsupported facade roofline metadata ${roofline}`);
  return {
    redMeta: heightQ + gridQ * 64 + seed * 4096,
    facadeDetailCode: opening + material * 8 + confidence * 40 + roofline * 160,
  };
}

/** Appends only detail triangles wholly at or above a pad-relative ownership
 * plane. This deliberately drops crossing lower facade fragments instead of
 * clipping them into invented partial sills or courses; upper windows, roofline
 * bands, coping, and rooftop massing remain intact because they are complete
 * additive-part details. */
function appendSinkTrianglesAboveY(target: GeometrySink, source: GeometrySink, minimumY: number): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    if (
      (source.positions[offset + 1] ?? -Infinity) < minimumY - 1e-6
      || (source.positions[offset + 4] ?? -Infinity) < minimumY - 1e-6
      || (source.positions[offset + 7] ?? -Infinity) < minimumY - 1e-6
    ) continue;
    target.positions.push(...source.positions.slice(offset, offset + 9));
    target.normals.push(...source.normals.slice(offset, offset + 9));
    target.colors.push(...source.colors.slice(offset, offset + 9));
    target.triangleCount += 1;
  }
}

/** Appends only detail triangles wholly at or below a pad-relative ownership
 * plane. This is the inverse ownership filter used when a false pitched roof is
 * replaced by a lower measured cap: complete facade/cornice fragments survive,
 * while complete chimney/vent masses authored for the removed roof volume are
 * not clipped into floating partial fragments. */
function appendSinkTrianglesBelowY(target: GeometrySink, source: GeometrySink, maximumY: number): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    if (
      (source.positions[offset + 1] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 4] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 7] ?? Infinity) > maximumY + 1e-6
    ) continue;
    target.positions.push(...source.positions.slice(offset, offset + 9));
    target.normals.push(...source.normals.slice(offset, offset + 9));
    target.colors.push(...source.colors.slice(offset, offset + 9));
    target.triangleCount += 1;
  }
}

/** Append complete additive facade/detail triangles only where every vertex is
 * below the measured Thornton termination line nearest in plan. Whole-triangle
 * ownership avoids clipping trim into invented partial fragments; the piecewise
 * encoded wall itself remains continuous below the measured termination. */
function appendSinkTrianglesBelowThorntonTermination(
  target: GeometrySink,
  source: GeometrySink,
  outerProfile: ThorntonWallTopProfile,
  courtyardProfile?: ThorntonWallTopProfile,
): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    const x = ((source.positions[offset] ?? 0) + (source.positions[offset + 3] ?? 0) + (source.positions[offset + 6] ?? 0)) / 3;
    const z = ((source.positions[offset + 2] ?? 0) + (source.positions[offset + 5] ?? 0) + (source.positions[offset + 8] ?? 0)) / 3;
    const outer = outerProfile.projectPoint([x, z]);
    const courtyard = courtyardProfile?.projectPoint([x, z]);
    const useCourtyard = courtyard !== undefined && courtyard.lateralDistanceMeters < outer.lateralDistanceMeters;
    const profile = useCourtyard ? courtyardProfile! : outerProfile;
    const projection = useCourtyard ? courtyard! : outer;
    const maximumY = profile.heightAtRingDistance(projection.ringDistanceMeters) + 0.08;
    if (
      (source.positions[offset + 1] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 4] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 7] ?? Infinity) > maximumY + 1e-6
    ) continue;
    target.positions.push(...source.positions.slice(offset, offset + 9));
    target.normals.push(...source.normals.slice(offset, offset + 9));
    target.colors.push(...source.colors.slice(offset, offset + 9));
    target.triangleCount += 1;
  }
}

/** Append complete additive facade/detail triangles only where every vertex is
 * below the measured Dell wall/roof termination nearest in plan. Whole-triangle
 * ownership avoids clipping windows/courses into invented partial fragments;
 * the piecewise encoded wall itself remains continuous to the measured roof. */
function appendSinkTrianglesBelowDellTermination(
  target: GeometrySink,
  source: GeometrySink,
  buildingId: string,
  ring: readonly (readonly number[])[],
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    const x = ((source.positions[offset] ?? 0) + (source.positions[offset + 3] ?? 0) + (source.positions[offset + 6] ?? 0)) / 3;
    const z = ((source.positions[offset + 2] ?? 0) + (source.positions[offset + 5] ?? 0) + (source.positions[offset + 8] ?? 0)) / 3;
    const maximumY = dellMeasuredTerminationYAtPoint(buildingId, ring as readonly [number, number][], [x, z], parentPadBaseY, terrain) + 0.08;
    if (
      (source.positions[offset + 1] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 4] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 7] ?? Infinity) > maximumY + 1e-6
    ) continue;
    target.positions.push(...source.positions.slice(offset, offset + 9));
    target.normals.push(...source.normals.slice(offset, offset + 9));
    target.colors.push(...source.colors.slice(offset, offset + 9));
    target.triangleCount += 1;
  }
}

/** Append complete additive facade/detail triangles only where every vertex is
 * below the measured Newcomb wall/roof termination nearest in plan. This is
 * whole-triangle ownership, not partial geometric clipping. */
function appendSinkTrianglesBelowNewcombTermination(
  target: GeometrySink,
  source: GeometrySink,
  ring: readonly (readonly number[])[],
  profiles: readonly (readonly PiecewiseWallTopNode[])[],
): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    const x = ((source.positions[offset] ?? 0) + (source.positions[offset + 3] ?? 0) + (source.positions[offset + 6] ?? 0)) / 3;
    const z = ((source.positions[offset + 2] ?? 0) + (source.positions[offset + 5] ?? 0) + (source.positions[offset + 8] ?? 0)) / 3;
    const maximumY = newcombMeasuredTerminationYAtPoint(ring as readonly [number, number][], profiles, [x, z]) + 0.08;
    if (
      (source.positions[offset + 1] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 4] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 7] ?? Infinity) > maximumY + 1e-6
    ) continue;
    target.positions.push(...source.positions.slice(offset, offset + 9));
    target.normals.push(...source.normals.slice(offset, offset + 9));
    target.colors.push(...source.colors.slice(offset, offset + 9));
    target.triangleCount += 1;
  }
}

/** Emit the exact HABS connector chimney census into the owning building's
 * existing solid sink. Positions are footprint/axis-derived; only the vertical
 * roof-contact relationship is measured from the just-emitted roof triangles so
 * the shafts move with the same roof construction semantics as the connector
 * itself. The two oriented boxes cost 18 triangles per chimney and add no mesh,
 * material, texture, program, or draw-call ownership. */
function pushLawnRangeChimneys(
  solid: GeometrySink,
  buildingId: string,
  ring: readonly (readonly number[])[],
  wallPlateY: number,
  roofGeometryStartTriangle: number,
): void {
  const placements = lawnRangeChimneyPlacementsForRing(buildingId, ring as readonly [number, number][]);
  if (placements.length === 0) return;
  const roofTriangles = solid.triangleCount - roofGeometryStartTriangle;
  if (roofTriangles <= 0) throw new Error(`Lawn connector ${buildingId} chimney census requires emitted roof geometry`);
  let roofUpperY = -Infinity;
  for (let triangle = roofGeometryStartTriangle; triangle < solid.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    roofUpperY = Math.max(
      roofUpperY,
      solid.positions[offset + 1] ?? -Infinity,
      solid.positions[offset + 4] ?? -Infinity,
      solid.positions[offset + 7] ?? -Infinity,
    );
  }
  if (!Number.isFinite(roofUpperY)) throw new Error(`Lawn connector ${buildingId} chimney census requires a finite roof envelope`);
  const shaftBottomY = wallPlateY - LAWN_RANGE_CHIMNEY_SHAFT_EMBED_BELOW_PLATE_METERS;
  const capTopY = roofUpperY + LAWN_RANGE_CHIMNEY_CAP_TOP_ABOVE_ROOF_UPPER_METERS;
  const capBottomY = capTopY - LAWN_RANGE_CHIMNEY_CAP_HEIGHT_METERS;
  for (const placement of placements) {
    pushOrientedBox(
      solid,
      placement.x,
      placement.z,
      placement.axisDx,
      placement.axisDz,
      LAWN_RANGE_CHIMNEY_SHAFT_ALONG_RANGE_METERS,
      LAWN_RANGE_CHIMNEY_SHAFT_ACROSS_RANGE_METERS,
      shaftBottomY,
      capBottomY,
      BRICK,
      false,
    );
    pushOrientedBox(
      solid,
      placement.x,
      placement.z,
      placement.axisDx,
      placement.axisDz,
      LAWN_RANGE_CHIMNEY_CAP_ALONG_RANGE_METERS,
      LAWN_RANGE_CHIMNEY_CAP_ACROSS_RANGE_METERS,
      capBottomY,
      capTopY,
      BRICK_DARK,
      true,
    );
  }
}

function simplifyRingWithSourceIndices(points: readonly Vec2[], epsilon: number): { points: Vec2[]; sourceIndices: number[] } {
  const open = stripClosing(points).map((p) => [p[0]!, p[1]!] as Vec2);
  if (open.length <= 4 || epsilon <= 0) return { points: open, sourceIndices: open.map((_, i) => i) };
  const simplified = simplifyRing(open, epsilon);
  const sourceByKey = new Map<string, number>();
  for (let i = 0; i < open.length; i += 1) sourceByKey.set(`${open[i]![0]!.toFixed(9)},${open[i]![1]!.toFixed(9)}`, i);
  const sourceIndices = simplified.map((p) => sourceByKey.get(`${p[0]!.toFixed(9)},${p[1]!.toFixed(9)}`) ?? -1);
  if (sourceIndices.some((i) => i < 0)) return { points: open, sourceIndices: open.map((_, i) => i) };
  return { points: simplified.map((p) => [p[0]!, p[1]!] as Vec2), sourceIndices };
}

/** Reindex piecewise termination profiles after topology-preserving collinear
 * simplification. Original along-edge distances are concatenated over each merged
 * chain and scaled onto the simplified chord; the 0.02m XY tolerance is far below
 * the 0.5m LAZ ownership cell while vertical knots/steps remain ordered. */
function remapPiecewiseProfilesForSimplifiedRing(
  profiles: readonly (readonly PiecewiseWallTopNode[])[],
  originalRing: readonly Vec2[],
  simplifiedRing: readonly Vec2[],
  sourceIndices: readonly number[],
): readonly (readonly PiecewiseWallTopNode[])[] {
  const count = simplifiedRing.length;
  const originalCount = originalRing.length;
  const out: PiecewiseWallTopNode[][] = [];
  for (let edge = 0; edge < count; edge += 1) {
    const start = sourceIndices[edge]!;
    const end = sourceIndices[(edge + 1) % count]!;
    const chain: number[] = [];
    for (let original = start; ; original = (original + 1) % originalCount) {
      chain.push(original);
      if ((original + 1) % originalCount === end) break;
      if (chain.length > originalCount) return profiles;
    }
    const lengths = chain.map((original) => {
      const a = originalRing[original]!;
      const b = originalRing[(original + 1) % originalCount]!;
      return Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    });
    const chainLength = lengths.reduce((sum, value) => sum + value, 0);
    const a = simplifiedRing[edge]!;
    const b = simplifiedRing[(edge + 1) % count]!;
    const simpleLength = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    const scale = chainLength > 1e-9 ? simpleLength / chainLength : 1;
    const merged: PiecewiseWallTopNode[] = [];
    let chainS = 0;
    for (let part = 0; part < chain.length; part += 1) {
      const profile = profiles[chain[part]!] ?? [];
      for (const node of profile) {
        const sAlong = (chainS + Math.max(0, Math.min(lengths[part]!, node.s))) * scale;
        const previous = merged[merged.length - 1];
        if (!previous || Math.abs(previous.s - sAlong) > 1e-8 || Math.abs(previous.y - node.y) > 1e-8) merged.push({ s: sAlong, y: node.y });
      }
      chainS += lengths[part]!;
    }
    if (merged.length >= 2) {
      merged[0] = { ...merged[0]!, s: 0 };
      merged[merged.length - 1] = { ...merged[merged.length - 1]!, s: simpleLength };
    }
    out.push(merged);
  }
  return out;
}

/**
 * R5 scalar-contract flat membrane corrections. Only these two measured
 * horizontal roofplanes are reclassified; the Dell pair and all other packed
 * pitched shells are deliberate negative controls and must not be added here.
 */
export const MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS = ["w44528308", "w44528604"] as const;
const MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_ID_SET: ReadonlySet<string> = new Set(MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS);

/**
 * R5BAVAROROOF1 measured roof-family correction. Bavaro's dense replicated
 * LAZ planes are two opposed gable slopes across the short axis; only this
 * shell is reclassified at emission time. The packed world record, collision
 * ownership, adjacent w341556544, and all unrelated roof IDs remain unchanged.
 */
export const MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS = ["w240441117"] as const;
const MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_ID_SET: ReadonlySet<string> = new Set(MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS);

/**
 * R5W44528642ROOF1 measured roof-family correction. The unnamed circular
 * academic tower's dense replicated LAZ evidence is one broad horizontal
 * roofplate (center z172.437m NAVD88, slope 0.088deg) with walltop/eave
 * closure around 100% of the circular shell boundary, not the packed hipped
 * shell roughly 14.4m lower. Only this shell is reclassified at emission time
 * so the ordinary polygon flat cap owns the full circular shell at the
 * measured scalar wallplate. The packed world record, collision ownership, and
 * all unrelated roof IDs remain unchanged; no dome, cone, or invented seam is
 * emitted, and the 0.27m central cap plane is explicitly outside this narrow
 * scalar correction.
 */
export const MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS = ["w44528642"] as const;
const MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_ID_SET: ReadonlySet<string> = new Set(MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS);

export function pushBuilding(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  frontage?: FrontageIndex,
  terrain?: TerrainSampler,
  onRoofOutcome?: (outcome: BuildingRoofOutcome) => void,
): void {
  if (building.footprint.length < 3) return;
  if (SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS.has(building.id)) return;
  // R3ENGCHEMMASSING1/R3CLARKMASSING1/R3ROBERTSONROOF1: NAIP/nDSM evidence
  // falsifies the baked continuous hip for Chemistry, Clark, and Robertson.
  // Reclassifying only these emissions as flat lets the existing ordinary
  // flat-cap path own the Chemistry/Clark lower envelope while measured upper
  // volumes replace the false roof structure. Robertson has a lower measured
  // courtyard/terrace deck instead of a full-height flat cap, so its standard
  // cap is suppressed below. The input world records, collision, and every
  // other building are unchanged.
  const chemistryMassing = isChemistryMassingBuilding(building.id);
  const clarkMassing = isClarkMassingBuilding(building.id);
  const robertsonMassing = isRobertsonMassingBuilding(building.id);
  const graduateHotelMassing = isGraduateHotelMassingBuilding(building.id);
  const wilsdorfMassing = isWilsdorfMassingBuilding(building.id);
  // R3SAINTPAULMASSING1: unlike the flat-roof massing lanes, Saint Paul's
  // packed cross-shaped intersecting gable family is NAIP-plausible and is
  // preserved. The correction lowers only the wallplate datum to the measured
  // ridge-derived height and adds the measured compact tower/steeple mass; no
  // roof-form reclassification proxy is applied.
  const saintPaulMassing = isSaintPaulMassingBuilding(building.id);
  // R3CENTRALPARKINGMASSING1: the packed two-level lower shell and garage
  // facade remain unchanged. The measured correction adds exactly one bounded
  // canopy/deck upper envelope over the contiguous high nDSM component while
  // preserving the low southeast appendage at its measured two-level datum.
  const centralParkingMassing = isCentralParkingMassingBuilding(building.id);
  // R3STACEYMASSING1: Stacey Hall's packed 15.8 m wallplate plus hipped
  // skeleton roof is a categorical roof-form and overheight falsehood. NAIP
  // and the absolute MSHR surface show one nearly horizontal flat roof plane
  // (q10-q90 spread 0.18 m) over ground falling about 4 m across the
  // footprint. The hipped emission is suppressed completely by the flat-roof
  // proxy below and the wallplate is replaced by the measured
  // terrain-corrected datum; the ordinary flat-cap path then owns the single
  // horizontal deck. No upper service volume is represented.
  const staceyHallMassing = isStaceyHallMassingBuilding(building.id);
  // R3DRAFTSMANMASSING1: the packed uniform 10.3 m slab is falsified by
  // terrain-corrected nDSM/NAIP evidence. Draftsman remains a flat-roof lower
  // envelope, but its wallplate drops to the measured low southwest datum while
  // exactly four bounded tower/podium/step roof-mass shells replace the missing
  // measured high-rise composition. Collision/input world ownership is unchanged.
  const draftsmanMassing = isDraftsmanMassingBuilding(building.id);
  // R3BATTLEMASSING1: Battle's packed uniform 22.2 m flat slab is a false
  // height datum. Terrain-corrected nDSM/NAIP evidence supports a low exposed
  // minority plane plus bounded eastern/southern middle and dominant central/
  // western high flat roof masses. The standard cap is suppressed below and
  // replaced by measured chunk-merged massing; collision/input ownership is unchanged.
  const battleMassing = isBattleMassingBuilding(building.id);
  // R3CORNERPAIRMASSING1: the north Corner pair's packed flat slabs are
  // falsified by terrain-corrected nDSM surface slopes and NAIP red pitched
  // roof planes. Their outer footprints and facade ownership remain unchanged;
  // the standard flat caps are suppressed below and exactly one measured
  // existing-family pitched roof piece per shell is chunk-merge emitted.
  const cornerPairMassing = isCornerPairMassingBuilding(building.id);
  // R5GRADUATEROOF1P: Graduate Court uses measured LAZ planes only where the
  // registered seam/ownership evidence is sufficient. Its OSM height is a
  // total-height reference, not the wallplate; the measured wallplate is
  // converted after the terrain pad is recomputed below.
  const graduateCourtMassing = isGraduateCourtMassingBuilding(building.id);
  // R5MCCORMICKROOF2: the merged McCormick shell's uniform packed wallplate
  // and scalar gable are falsified by the complete 20-plane LAZ ownership,
  // piecewise termination, transition, and open-light-well evidence chain. Plan
  // XY, facade ownership, openings, collision, and neighbor shells are unchanged.
  const mccormickMeasuredRoof = isMcCormickMeasuredRoofBuilding(building.id);
  // R5PHYSICSROOF1: the Physics shell's uniform packed hip is replaced by the
  // measured hybrid steep/flat/low-connector/penthouse roofscape and the explicit
  // unroofed interior void. Source plan ownership, collision, openings, and neighbor
  // shells are unchanged; wall emission uses only a disclosed 0.02m collinear consolidation.
  const physicsMeasuredRoof = isPhysicsMeasuredRoofBuilding(building.id);
  // R5DELLROOF1: the Dell pair's packed hipped straight-skeleton family is a
  // measured roof-family falsehood. Exactly two LAZ planar surfaces per shell
  // replace it; plan XY, openings, collision, and neighbors are unchanged.
  const dellMeasuredRoof = isDellMeasuredRoofBuilding(building.id);
  // R5ELSONROOF1: the Elson shell's uniform packed hipped massing is
  // categorically false spatially against the complete LAZ hybrid roofscape
  // evidence: low z156.7 flat perimeter/eave field, z157.1 parapet strips,
  // articulated 24.7-35.7deg steep upper planes, upper flat fragments, and the
  // measured dense nonplanar raised central cap. Plan XY, facade ownership,
  // openings, collision, and neighbor shells are unchanged.
  const elsonMeasuredRoof = isElsonMeasuredRoofBuilding(building.id);
  // R5NEWCOMBROOF1: Newcomb's packed flat 10.2m shell is falsified by the
  // measured multi-level pitched/flat terrace roofscape and explicit northern
  // courtyard void. Source plan ownership, collision, openings, and neighbor
  // shells are unchanged; wall emission uses the same 0.02m collinear discipline
  // as the proven measured-roof lanes.
  const newcombMeasuredRoof = isNewcombMeasuredRoofBuilding(building.id);
  const nestedBookstorePart = isBookstorePartUnionNestedPart(building.id);
  const bookstorePyramidalPart = isBookstorePyramidalUnionPart(building.id);
  // R3WILSONMASSING1: Wilson uses the same nested-part ownership discipline as
  // the Bookstore cluster, but its evidence supports a lower level outer roof
  // cap plus one flat-topped upper roofscape rather than upper point pyramids.
  const wilsonLowerEnvelope = isWilsonLowerEnvelopeBuilding(building.id);
  const nestedWilsonPart = isWilsonPartUnionNestedPart(building.id);
  // R5THORNTONROOF2: Thornton uses the same nested-part union discipline, but
  // the falsified generic hip family is replaced once at parent-cluster level by
  // the measured 44-plane LAZ roofscape. The nested high wing owns only upper
  // exterior walls and emits no second independent roof.
  const thorntonMeasuredRoofParent = isThorntonMeasuredRoofParent(building.id);
  const nestedThorntonPart = isThorntonPartUnionNestedPart(building.id);
  // World-pack buildings expose footprint/holes through prototype getters for
  // lazy binary decoding. A plain object spread would sever those getters in
  // the worker path, so the single-building roof override must proxy rather
  // than clone the record.
  const measuredFlatRoofPlane = measuredFlatRoofPlaneFor(building.id);
  const measuredFlatRoofOverride = MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_ID_SET.has(building.id) || MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_ID_SET.has(building.id) || measuredFlatRoofPlane !== undefined;
  const measuredGabledRoofOverride = MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_ID_SET.has(building.id);
  const emissionBuilding: WorldBuilding = chemistryMassing || clarkMassing || robertsonMassing || wilsdorfMassing || staceyHallMassing || measuredFlatRoofOverride || measuredGabledRoofOverride
    ? new Proxy(building, {
        get(target, property, receiver) {
          if (property === "roof") return measuredGabledRoofOverride ? "gabled" : "flat";
          return Reflect.get(target, property, receiver);
        },
      })
    : building;
  const ring = ensureCCW(emissionBuilding.footprint);
  const centroid = polygonCentroid(ring);
  const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
  const glazing = chunks.sinkFor(centroid[0], centroid[1], "window");
  // Interior Bookstore parts are union massing in the parent shell's datum,
  // not independent ground-founded shells. Their local vertical coordinates
  // therefore use the parent lower-envelope datum directly; the final pad
  // translation below is also the parent shell pad.
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const h = nestedBookstorePart
    ? BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y
    : nestedWilsonPart
      ? WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y
      : nestedThorntonPart
        ? THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y
        : graduateHotelMassing
      ? GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS
      : wilsdorfMassing
        ? WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS
        : saintPaulMassing
          ? SAINT_PAUL_WALLPLATE_HEIGHT_METERS
          : staceyHallMassing
            ? STACEY_HALL_WALLPLATE_HEIGHT_METERS
            : draftsmanMassing
              ? DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS
              : battleMassing
                ? BATTLE_LOWER_ENVELOPE_HEIGHT_METERS
                : cornerPairMassing
                  ? cornerPairWallplateHeightMeters(building.id)
                  : graduateCourtMassing
                    ? graduateCourtWallplateLocalY(pad.base)
                    : dellMeasuredRoof
                      ? dellNominalWallplateLocalY(building.id, pad.base, terrain)
                      : measuredFlatRoofPlane
                        ? measuredFlatRoofPlanePrepadY(building.id, centroid[0], centroid[1], pad.base)
                        : resolveBuildingHeight(building);
  const thorntonClusterPadBaseY = thorntonMeasuredRoofParent || nestedThorntonPart ? thorntonOuterShellPadBaseY(terrain) : 0;
  // The walltop contract knots are stored in the evidence snapshot's pre-pad
  // datum. Convert them into the live terrain/provenance datum instead of
  // freezing that snapshot constant; with current production terrain this
  // correction is exactly zero, and tests pin that equivalence.
  const thorntonTerminationVerticalOffset = (thorntonMeasuredRoofParent || nestedThorntonPart) && terrain
    ? THORNTON_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y - (thorntonOuterOriginElevationMeters(terrain) + thorntonClusterPadBaseY)
    : 0;
  const solidStart = solid.positions.length;
  const glazingStart = glazing.positions.length;

  const halfW = approximateHalfWidth(ring);
  const epsilon = Math.min(0.5, Math.max(0.15, halfW * 0.04));
  // The small measured Bookstore part polygons share exact boundary segments.
  // Wilson's nested ring likewise carries measured re-entrant roofscape edges.
  // Retain those vertices so ownership and plan-face derivation stay exact;
  // the ordinary half-meter simplification would move walls across measured
  // part boundaries or collapse Wilson's evidence-bearing roofscape shape.
  // Physics keeps the measured shell within 0.02m (far below the 0.5m LAZ
  // ownership cell) but collapses only numerical/near-collinear teeth. This avoids
  // turning scan-resolution facade teeth into dozens of unrelated procedural detail
  // triangles while the remapped measured termination retains vertical knots/steps.
  const physicsSimplified = physicsMeasuredRoof ? simplifyRingWithSourceIndices(ring, 0.02) : undefined;
  // The contracted simple flat roofs and the Dell measured shells bind the
  // unchanged OSM shell vertices exactly, including sawteeth. Do not run the
  // ordinary half-metre simplification across their evidence-bearing perimeter.
  const newcombSimplified = newcombMeasuredRoof ? simplifyRingWithSourceIndices(ring, 0.02) : undefined;
  const simple: Vec2[] = nestedBookstorePart || nestedWilsonPart || nestedThorntonPart || mccormickMeasuredRoof || dellMeasuredRoof || measuredFlatRoofPlane || elsonMeasuredRoof ? ring : physicsSimplified ? physicsSimplified.points : newcombSimplified ? newcombSimplified.points : simplifyRing(ring, epsilon);
  if (measuredGabledRoofOverride && simple.length !== 4) {
    throw new Error(`Measured gabled override ${building.id} requires the contracted four-edge simplified shell, got ${simple.length}`);
  }
  const holes = building.holes
    ?.map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
    .filter((hole) => hole.length >= 3);
  const facadeMeta = stableFacadeShaderEncoding(encodeFacadeShaderMeta(
    resolveFacade(emissionBuilding),
    emissionBuilding.kind === "landmark" ? "brick" : emissionBuilding.material,
    h,
    hashString(`${building.id}:facade-shader`) & 1,
  ));

  const architectureBuilding = architectureBuildingWithLawnRangeEvidence(emissionBuilding, h);
  const lawnRangeEvidence = lawnRangeMassingEvidenceFor(building.id);
  const suppressedOpeningEdgeIndices = lawnRangeEvidence?.simplifiedOpeningEdgeIndices;
  const frontEdgeIndex = frontage?.chooseEdgeIndex(simple);
  const entranceAnchor = frontEdgeIndex === undefined ? undefined : frontage?.chooseEntranceAnchor(simple, frontEdgeIndex);
  const nestedMaePart = isMaePartUnionNestedPart(building.id);
  const nestedUnionPart = nestedMaePart || nestedBookstorePart || nestedWilsonPart || nestedThorntonPart;
  // Nested MAE/Bookstore/Wilson parts are measured upper massing, not independent
  // lower shells. They consequently have no opening census of their own: the
  // outer measured shell owns every measured entrance and lower facade plane.
  // Passing a null plan here is ownership suppression, not deletion of the part.
  const openingPlan = nestedUnionPart ? null : applyEngineeringWayFacadeOwnership(architectureBuilding, simple, h, planFacadeOpenings(architectureBuilding, simple, h, {
    ...(frontEdgeIndex === undefined ? {} : { frontEdgeIndex }),
    ...(entranceAnchor === undefined ? {} : { entranceAlongMeters: entranceAnchor.centeredAlongMeters }),
    ...(suppressedOpeningEdgeIndices === undefined ? {} : { suppressedOpeningEdgeIndices }),
    ...(lawnRangeEvidence === undefined ? {} : { openingTopReserveMeters: lawnRangeEvidence.openingTopReserveMeters }),
  }), terrain);
  // The flat-pair contract's zero horizontal shell movement tolerance also
  // applies at the wall/roof contact; keep these two walls exactly on the shell
  // rather than using the ordinary millimetre-scale z-fighting jitter.
  const wallOutsetJitter = measuredFlatRoofPlane ? 0 : (hashString(`${building.id}:wall-outset`) % 9) * 0.0011;
  const bookstoreUpperEdgeMask = nestedBookstorePart ? bookstoreNestedPartUpperExteriorEdgeMask(building.id, simple) : undefined;
  // Thornton's nested OSM polygon is not uniformly exterior upper wall: the
  // walltop evidence falsifies the long boundary-sharing portions as separate
  // nested walltop ownership because the parent shell/courtyard closure below
  // already owns those exact measured lines. Edges 0-1 and 3-4 are the measured
  // high/lower contact connectors; edges 5-6 are the unchanged nested east end
  // wall needed to keep those connectors physically continuous. Boundary eave
  // closure is emitted once at the parent shell/courtyard line rather than
  // duplicated here.
  const thorntonNestedUpperEdgeMask = nestedThorntonPart
    ? simple.map((_, edgeIndex) => edgeIndex === 0 || edgeIndex === 1 || edgeIndex === 3 || edgeIndex === 4 || edgeIndex === 5 || edgeIndex === 6)
    : undefined;
  const wallBottom = nestedMaePart
    ? Math.min(h - 0.05, maeNestedPartUpperShellBottomLocalY(building.id, pad.base, terrain))
    : nestedBookstorePart
      ? BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS
      : nestedWilsonPart
        ? WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS
        : nestedThorntonPart
          ? THORNTON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS
          : -pad.skirtDepth;
  // R5THORNTONROOF2: the LAZ walltop evidence falsifies Thornton's uniform
  // parent plate. The parent remains the lower-envelope owner, so its wall top
  // is the measured termination height capped at the inherited 8.3m lower
  // envelope; nested upper-wall ownership handles measured higher terminations.
  const thorntonOuterWallTopProfile = thorntonMeasuredRoofParent
    ? createThorntonTerminationProfile(simple, "outerShell", h, thorntonTerminationVerticalOffset)
    : undefined;
  // On the two measured high/lower contact clusters, the nested upper wall
  // continues downward behind the lower roofscape. The adjoining east end-wall
  // edges 5-6 use the same conservative hidden continuation so the measured
  // connectors are physically continuous; this lower extension is occluded by
  // the lower roof rather than a new exposed facade claim.
  const thorntonNestedWallBottomAtEdge = nestedThorntonPart
    ? (edgeIndex: number) => edgeIndex === 0 || edgeIndex === 1 || edgeIndex === 3 || edgeIndex === 4 || edgeIndex === 5 || edgeIndex === 6
      ? THORNTON_NESTED_TRANSITION_MEASURED_LOWER_BOTTOM_LOCAL_Y + thorntonTerminationVerticalOffset
      : wallBottom
    : undefined;
  const thorntonNestedWallTopProfile = nestedThorntonPart
    ? createThorntonNestedUpperWallTopProfile(simple, THORNTON_PARENT_MEASURED_FOOTPRINT, THORNTON_PARENT_MEASURED_COURTYARD, h, thorntonTerminationVerticalOffset)
    : undefined;
  const mccormickTopProfiles = mccormickMeasuredRoof ? mccormickFacadeTopProfiles(pad.base, terrain) : undefined;
  const elsonTopProfiles = elsonMeasuredRoof ? elsonFacadeTopProfiles(pad.base, terrain) : undefined;
  // R5ELSONROOF1: Elson's measured piecewise termination (locally 3.8-7.7m)
  // replaces the false packed 15.5m wallplate, so the procedural opening census
  // for the packed upper stories would float above the measured eaves or punch
  // holes through the measured roofscape. Openings are ownership-filtered to the
  // cells fully below the measured termination at their exact along position;
  // lower measured facade openings are unchanged and no opening is invented.
  const elsonTerminationFilteredOpeningPlan = (() => {
    if (!elsonMeasuredRoof || !openingPlan || !elsonTopProfiles) return openingPlan;
    const topAt = (edgeIndex: number, along: number): number => {
      const profile = elsonTopProfiles[edgeIndex];
      if (!profile || profile.length < 2) return h;
      const clamped = Math.max(0, Math.min(profile[profile.length - 1]!.s, along));
      for (let nodeIndex = 0; nodeIndex + 1 < profile.length; nodeIndex += 1) {
        const a = profile[nodeIndex]!;
        const b = profile[nodeIndex + 1]!;
        if (clamped <= b.s + 1e-8) {
          const span = b.s - a.s;
          if (span <= 1e-8) return b.y;
          const t = Math.max(0, Math.min(1, (clamped - a.s) / span));
          return a.y * (1 - t) + b.y * t;
        }
      }
      return profile[profile.length - 1]!.y;
    };
    return {
      ...openingPlan,
      edges: openingPlan.edges.map((edge) => ({
        ...edge,
        openings: edge.openings.filter((opening) => {
          const termination = topAt(edge.edgeIndex, opening.alongMeters);
          return opening.centerYMeters + opening.ownershipHeightMeters / 2 <= termination - 0.02;
        }),
      })),
    };
  })();
  const physicsTopProfiles = physicsMeasuredRoof && physicsSimplified ? remapPiecewiseProfilesForSimplifiedRing(physicsFacadeTopProfiles(pad.base, terrain), ring, simple, physicsSimplified.sourceIndices) : undefined;
  const dellTopProfiles = dellMeasuredRoof ? dellFacadeTopProfiles(building.id, simple, pad.base, terrain) : undefined;
  const measuredFlatTopProfiles = measuredFlatRoofPlane ? measuredFlatRoofWallTopProfiles(building.id, simple, pad.base) : undefined;
  const newcombTopProfiles = newcombMeasuredRoof && newcombSimplified ? remapPiecewiseProfilesForSimplifiedRing(newcombFacadeTopProfiles(pad.base, terrain), ring, simple, newcombSimplified.sourceIndices) : undefined;
  pushExtrudedWallsEncoded(solid, simple, wallBottom, h, facadeMeta, wallOutsetJitter, 1, elsonTerminationFilteredOpeningPlan, [], [], bookstoreUpperEdgeMask ?? thorntonNestedUpperEdgeMask, thorntonOuterWallTopProfile ?? thorntonNestedWallTopProfile, thorntonNestedWallBottomAtEdge, measuredFlatTopProfiles ?? mccormickTopProfiles ?? physicsTopProfiles ?? dellTopProfiles ?? elsonTopProfiles ?? newcombTopProfiles, physicsMeasuredRoof || dellMeasuredRoof || newcombMeasuredRoof);
  if (thorntonMeasuredRoofParent) {
    // Above the inherited lower envelope, measured closure belongs at the
    // unchanged boundary XY. These strips are the vertical roof-to-wall
    // termination surface: they vanish where the measured eave is at/below
    // 8.3m and rise to piecewise measured high eaves/gable profiles where the
    // LAZ evidence places them. They are not a redrawn facade plan or a second
    // nested shell.
    pushExtrudedWallsEncoded(
      solid,
      simple,
      h,
      h,
      facadeMeta,
      wallOutsetJitter,
      1,
      null,
      [],
      [],
      undefined,
      createThorntonTerminationProfile(simple, "outerShell", Infinity, thorntonTerminationVerticalOffset),
    );
  }
  if (holes) {
    for (const hole of holes) {
      const holeOpeningGridPhases = hole.map((a, index) => {
        const b = hole[(index + 1) % hole.length]!;
        return geometricOpeningGridPhase(architectureBuilding, hole, Math.hypot(b[0] - a[0], b[1] - a[1]));
      });
      const holeProceduralOpeningEdgeEligibility = hole.map((a, index) => {
        const b = hole[(index + 1) % hole.length]!;
        return proceduralOpeningEdgeEligible(architectureBuilding, hole, Math.hypot(b[0] - a[0], b[1] - a[1]));
      });
      pushExtrudedWallsEncoded(
        solid,
        hole,
        -pad.skirtDepth,
        h,
        facadeMeta,
        0,
        -1,
        null,
        holeOpeningGridPhases,
        holeProceduralOpeningEdgeEligibility,
        undefined,
        thorntonMeasuredRoofParent ? createThorntonTerminationProfile(hole, "courtyardRing", h, thorntonTerminationVerticalOffset) : undefined,
      );
      if (thorntonMeasuredRoofParent) {
        pushExtrudedWallsEncoded(
          solid,
          hole,
          h,
          h,
          facadeMeta,
          0,
          -1,
          null,
          [],
          [],
          undefined,
          createThorntonTerminationProfile(hole, "courtyardRing", Infinity, thorntonTerminationVerticalOffset),
        );
      }
    }
  }
  if (terrain && building.kind !== "landmark" && !building.landmarkId && !nestedUnionPart) {
    const foundationOpeningOwnership = elsonTerminationFilteredOpeningPlan?.edges.flatMap((edge) => edge.openings
      .filter((opening) => opening.key.includes(":measured-engineering-way:") && opening.representation === "deep-geometric")
      .map((opening) => ({
        edgeIndex: edge.edgeIndex,
        alongMeters: opening.alongMeters,
        widthMeters: opening.ownershipWidthMeters,
        y0Meters: opening.centerYMeters - opening.ownershipHeightMeters / 2,
        y1Meters: opening.centerYMeters + opening.ownershipHeightMeters / 2,
      }))) ?? [];
    pushTerrainConformingFoundation(solid, simple, terrain, pad, foundationColorForMaterial(building.material), {
      ...(foundationOpeningOwnership.length > 0 ? { openingOwnership: foundationOpeningOwnership } : {}),
    });
  }
  const standardPitchedRoof = emissionBuilding.roof === "hipped" || emissionBuilding.roof === "custom" || emissionBuilding.roof === "gabled";
  const pitched = standardPitchedRoof && !bookstorePyramidalPart && !nestedWilsonPart && !wilsonLowerEnvelope && !graduateCourtMassing && !thorntonMeasuredRoofParent && !nestedThorntonPart && !mccormickMeasuredRoof && !physicsMeasuredRoof && !dellMeasuredRoof && !elsonMeasuredRoof && !newcombMeasuredRoof;
  if (!pitched && !robertsonMassing && !graduateHotelMassing && !wilsdorfMassing && !draftsmanMassing && !battleMassing && !cornerPairMassing && !bookstorePyramidalPart && !nestedWilsonPart && !graduateCourtMassing && !thorntonMeasuredRoofParent && !nestedThorntonPart && !mccormickMeasuredRoof && !physicsMeasuredRoof && !dellMeasuredRoof && !elsonMeasuredRoof && !newcombMeasuredRoof) {
    if (measuredFlatRoofPlane) {
      pushMeasuredFlatRoofPlaneCap(solid, building.id, simple, holes, pad.base, ROOF_SLATE);
    } else {
      pushPolygonCap(solid, simple, holes, h, emissionBuilding.roof === "flat" || wilsonLowerEnvelope ? ROOF_SLATE : 0x2e3238);
    }
  }

  if (nestedUnionPart) {
    // The measured part still owns its additive upper architectural surface:
    // upper punched openings, roofline/parapet construction, coping, vents, and
    // rooftop massing. It does not own any entry census. Emitting into scratch
    // sinks lets the union drop complete lower-shell detail systems without
    // clipping them into invented partial fragments.
    const upperDetailSolid = createSink();
    const upperDetailGlazing = createSink();
    if (!nestedThorntonPart) {
      pushBuildingArchitecture(
        upperDetailSolid,
        upperDetailGlazing,
        architectureBuilding,
        simple,
        h,
        {
          ...(frontEdgeIndex === undefined ? {} : { frontEdgeIndex }),
          ...(entranceAnchor === undefined ? {} : { entranceAlongMeters: entranceAnchor.centeredAlongMeters }),
          ...(holes && holes.length > 0 ? { holes } : {}),
          openingPlan: null,
          skipEntrance: true,
          // Wilson's measured roofscape starts directly at the upper wallplate;
          // the generic gable/cornice roofline would be an unmeasured intersection
          // artifact there. Parent Wilson facade roofline behavior is unchanged.
          ...(nestedWilsonPart ? { skipRoofline: true } : {}),
          ...(suppressedOpeningEdgeIndices === undefined ? {} : { suppressedOpeningEdgeIndices }),
        },
      );
      appendSinkTrianglesAboveY(solid, upperDetailSolid, wallBottom);
      appendSinkTrianglesAboveY(glazing, upperDetailGlazing, wallBottom);
    }
    // Thornton nested ownership is narrower still: only the measured upper
    // exterior wall planes survive. Its false independent hip, roofline,
    // chimney/vent, opening, glazing, and lower-shell detail systems all belong
    // to the suppressed duplicate shell rather than the measured roof cluster.
  } else {
    const architectureOptions = {
      ...(frontEdgeIndex === undefined ? {} : { frontEdgeIndex }),
      ...(entranceAnchor === undefined ? {} : { entranceAlongMeters: entranceAnchor.centeredAlongMeters }),
      ...(holes && holes.length > 0 ? { holes } : {}),
      openingPlan: elsonTerminationFilteredOpeningPlan,
      ...(suppressedOpeningEdgeIndices === undefined ? {} : { suppressedOpeningEdgeIndices }),
      ...(lawnRangeEvidence === undefined ? {} : { openingTopReserveMeters: lawnRangeEvidence.openingTopReserveMeters }),
      ...(engineeringWayOwnershipSpecFor(building.id) ? { skipEntrance: true } : {}),
      // The flat-emission override must not activate the generic flat-roof
      // parapet/coping system for Chemistry: its height and projection are
      // typology-inferred rather than measured for this roof. Suppressing it
      // is part of replacing the false hip; the evidence-supported flat deck
      // and measured upper shells remain. Lower wall courses/openings are
      // unaffected.
      ...(chemistryMassing || clarkMassing || robertsonMassing || graduateHotelMassing || wilsdorfMassing || staceyHallMassing || draftsmanMassing || battleMassing || cornerPairMassing || graduateCourtMassing || thorntonMeasuredRoofParent || mccormickMeasuredRoof || physicsMeasuredRoof || dellMeasuredRoof || measuredFlatRoofPlane || elsonMeasuredRoof || newcombMeasuredRoof ? { skipRoofline: true } : {}),
    };
    if (wilsonLowerEnvelope || thorntonMeasuredRoofParent || dellMeasuredRoof || newcombMeasuredRoof) {
      // Wilson's false continuous hip is replaced by the measured lower cap;
      // Thornton's false continuous hip is replaced by the measured LAZ plane
      // roofscape, and the Dell pair's false hips are replaced by measured
      // two-plane roofs. Chimneys/vents generated for those removed hip volumes
      // must not float above the measured ownership. Facade, entrance, wall-course,
      // opening, and cornice fragments below the wall-to-roof intersection are
      // preserved complete.
      const lowerDetailSolid = createSink();
      const lowerDetailGlazing = createSink();
      pushBuildingArchitecture(lowerDetailSolid, lowerDetailGlazing, architectureBuilding, simple, h, architectureOptions);
      if (thorntonMeasuredRoofParent && thorntonOuterWallTopProfile) {
        const thorntonCourtyardWallTopProfile = holes?.[0] ? createThorntonTerminationProfile(holes[0], "courtyardRing", h, thorntonTerminationVerticalOffset) : undefined;
        appendSinkTrianglesBelowThorntonTermination(solid, lowerDetailSolid, thorntonOuterWallTopProfile, thorntonCourtyardWallTopProfile);
        appendSinkTrianglesBelowThorntonTermination(glazing, lowerDetailGlazing, thorntonOuterWallTopProfile, thorntonCourtyardWallTopProfile);
      } else if (dellMeasuredRoof) {
        appendSinkTrianglesBelowDellTermination(solid, lowerDetailSolid, building.id, simple, pad.base, terrain);
        appendSinkTrianglesBelowDellTermination(glazing, lowerDetailGlazing, building.id, simple, pad.base, terrain);
      } else if (newcombMeasuredRoof && newcombTopProfiles) {
        appendSinkTrianglesBelowNewcombTermination(solid, lowerDetailSolid, simple, newcombTopProfiles);
        appendSinkTrianglesBelowNewcombTermination(glazing, lowerDetailGlazing, simple, newcombTopProfiles);
      } else {
        appendSinkTrianglesBelowY(solid, lowerDetailSolid, h + 0.08);
        appendSinkTrianglesBelowY(glazing, lowerDetailGlazing, h + 0.08);
      }
    } else {
      pushBuildingArchitecture(
        solid,
        glazing,
        architectureBuilding,
        simple,
        h,
        architectureOptions,
      );
    }
    pushEngineeringWayOwnedDetails(solid, glazing, architectureBuilding, simple, h, elsonTerminationFilteredOpeningPlan, terrain);
  }

  if (chemistryMassing || clarkMassing || robertsonMassing || graduateHotelMassing || wilsdorfMassing || saintPaulMassing || centralParkingMassing || draftsmanMassing || battleMassing || cornerPairMassing) {
    const pushUpperEncodedWall = (shellRing: readonly (readonly number[])[], y0: number, y1: number) => {
      pushExtrudedWallsEncoded(
        solid,
        shellRing,
        y0,
        y1,
        facadeMeta,
        0,
        1,
        null,
        [],
        shellRing.map(() => false),
      );
    };
    if (chemistryMassing) pushChemistryUpperMassing(solid, h, pushUpperEncodedWall);
    if (clarkMassing) pushClarkMeasuredMassing(solid, simple, h, pushUpperEncodedWall);
    if (robertsonMassing) pushRobertsonMeasuredMassing(solid, simple, pushUpperEncodedWall);
    if (graduateHotelMassing) pushGraduateHotelMeasuredMassing(solid, simple, pushUpperEncodedWall);
    if (wilsdorfMassing) pushWilsdorfMeasuredMassing(solid, simple, pushUpperEncodedWall);
    if (saintPaulMassing) pushSaintPaulMeasuredMassing(solid, h, pushUpperEncodedWall);
    if (centralParkingMassing) pushCentralParkingMeasuredMassing(solid, h, pushUpperEncodedWall);
    if (draftsmanMassing) pushDraftsmanMeasuredMassing(solid, simple, pushUpperEncodedWall);
    if (battleMassing) pushBattleMeasuredMassing(solid, simple, pushUpperEncodedWall);
    if (cornerPairMassing) pushCornerPairMeasuredMassing(solid, building.id, simple, h, 0);
  }
  if (graduateCourtMassing) pushGraduateCourtMeasuredMassing(solid, pad.base);

  if (bookstorePyramidalPart) {
    const evidence = bookstorePyramidalRoofEvidenceFor(building.id);
    if (!evidence) throw new Error(`Bookstore pyramidal part ${building.id} is missing measured apex evidence`);
    pushBookstorePyramidalRoof(solid, simple, h, BOOKSTORE_PYRAMID_APEX_LOCAL_Y, evidence, ROOF_SLATE);
  }
  if (nestedWilsonPart) {
    pushWilsonMeasuredRoofscape(solid, simple, h, ROOF_SLATE);
  }
  if (thorntonMeasuredRoofParent) {
    pushThorntonMeasuredRoofscape(solid, pad.base, thorntonOuterOriginElevationMeters(terrain), ROOF_SLATE);
  }
  if (mccormickMeasuredRoof) {
    pushMcCormickMeasuredRoofscape(solid, pad.base, terrain, ROOF_SLATE, BRICK);
  }
  if (physicsMeasuredRoof) {
    pushPhysicsMeasuredRoofscape(solid, pad.base, terrain, ROOF_SLATE, BRICK);
  }
  if (dellMeasuredRoof) {
    pushDellMeasuredRoof(solid, building.id, simple, pad.base, terrain, ROOF_SLATE);
  }
  if (elsonMeasuredRoof) {
    pushElsonMeasuredRoofscape(solid, pad.base, terrain, ROOF_SLATE, BRICK);
  }
  if (newcombMeasuredRoof) {
    pushNewcombMeasuredRoofscape(solid, pad.base, terrain, ROOF_SLATE, BRICK);
  }

  const rise = Math.min(halfW * 0.42, h * 0.45, 5.5);
  const eaveOverhang = pitchedRoofEaveOverhang(emissionBuilding, halfW, minimumRingEdgeLength(simple));
  const holeCount = holes?.length ?? 0;
  const roofGeometryStartTriangle = solid.triangleCount;
  const skeletonCandidate = pitched && !building.landmarkId && building.kind !== "landmark" && (simple.length > 4 || holeCount > 0);
  let roofOutcome: BuildingRoofOutcome | undefined;
  let skeletonRoof = false;
  if (skeletonCandidate) {
    const skeletonBuild = buildStraightSkeletonRoof({
      buildingId: building.id,
      outline: simple,
      ...(holes && holes.length > 0 ? { holes } : {}),
      wallHeight: h,
      overhang: eaveOverhang,
    });
    const model = skeletonBuild.model;
    if (model) {
      const triangles = pushStraightSkeletonRoof(solid, model, h, ROOF_SLATE);
      const coarse = model.quality === "coarse";
      const noHoles = model.holeMode === "dropped";
      const method: RoofGenerationMethod = coarse
        ? noHoles ? "straight-skeleton-coarse-no-holes" : "straight-skeleton-coarse"
        : noHoles ? "straight-skeleton-no-holes" : "straight-skeleton";
      roofOutcome = {
        roof: emissionBuilding.roof as BuildingRoofOutcome["roof"],
        method,
        holeCount,
        holesPreserved: model.holeMode === "preserved",
        skeletonAttempts: skeletonBuild.attempts,
        triangles,
        pitch: model.pitch,
        rise: model.rise,
        maxDistance: model.maxDistance,
        measuredEvidence: MEASURED_BUILDING_HEIGHT_BY_ID.has(building.id),
      };
      skeletonRoof = true;
    } else {
      roofOutcome = {
        roof: emissionBuilding.roof as BuildingRoofOutcome["roof"],
        method: "legacy-fallback",
        holeCount,
        holesPreserved: false,
        skeletonAttempts: skeletonBuild.attempts,
        triangles: 0,
        pitch: 0,
        rise,
        maxDistance: 0,
        measuredEvidence: MEASURED_BUILDING_HEIGHT_BY_ID.has(building.id),
      };
    }
  }
  if (!skeletonRoof && pitched) {
    const roofRing = eaveOverhang > 0 ? outsetRing(simple, eaveOverhang) : simple;
    const eaveDrop = eaveOverhang > 0 ? Math.min(0.18, (rise * eaveOverhang) / Math.max(0.1, halfW)) : 0;
    const roofBaseY = h - eaveDrop;
    const roofRise = rise + eaveDrop;
    const roofStart = solid.triangleCount;
    if (emissionBuilding.roof === "hipped" || emissionBuilding.roof === "custom") {
      pushHipRoof(solid, roofRing, roofBaseY, roofRise, ROOF_SLATE, ROOF_DARK);
    } else if (emissionBuilding.roof === "gabled") {
      pushGableRoof(solid, roofRing, roofBaseY, roofRise, ROOF_SLATE, emissionBuilding.material === "brick" ? BRICK : TRIM_WHITE, ROOF_DARK, measuredGabledRoofOverride);
    }
    if (roofOutcome) roofOutcome.triangles = solid.triangleCount - roofStart;
    if (!roofOutcome && measuredGabledRoofOverride) {
      // The contract licenses the ordinary four-edge gable family, not a
      // straight-skeleton hip fallback. Report that narrow emission explicitly
      // so audits can distinguish it from both skeleton roofs and silent legacy
      // emission; pitch/maxDistance stay zero because no skeleton solver ran.
      roofOutcome = {
        roof: emissionBuilding.roof as BuildingRoofOutcome["roof"],
        method: "legacy-simple",
        holeCount,
        holesPreserved: false,
        skeletonAttempts: 0,
        triangles: solid.triangleCount - roofStart,
        pitch: 0,
        rise,
        maxDistance: 0,
        measuredEvidence: MEASURED_BUILDING_HEIGHT_BY_ID.has(building.id),
      };
    }
  }
  if (lawnRangeEvidence) {
    if (!pitched) throw new Error(`Lawn connector ${building.id} chimney census requires pitched connector roof geometry`);
    pushLawnRangeChimneys(solid, building.id, ring, h, roofGeometryStartTriangle);
  }
  if (roofOutcome && onRoofOutcome) onRoofOutcome(roofOutcome);
  const verticalPadBase = nestedBookstorePart
    ? bookstoreOuterShellPadBaseY(terrain)
    : nestedWilsonPart
      ? wilsonOuterShellPadBaseY(terrain)
      : nestedThorntonPart
        ? thorntonOuterShellPadBaseY(terrain)
        : pad.base;
  if (verticalPadBase !== 0) {
    for (const [sink, start] of [[solid, solidStart], [glazing, glazingStart]] as const) {
      for (let i = start + 1; i < sink.positions.length; i += 3) sink.positions[i] = (sink.positions[i] ?? 0) + verticalPadBase;
    }
  }
}

function approximateHalfWidth(ring: readonly (readonly number[])[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]!);
    maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!);
    maxZ = Math.max(maxZ, p[1]!);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

interface EncodedWallVertex {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
}

function pushEncodedWallTriangle(
  sink: GeometrySink,
  metaR: number,
  nx: number,
  nz: number,
  a: EncodedWallVertex,
  b: EncodedWallVertex,
  c: EncodedWallVertex,
): void {
  sink.positions.push(
    a.x, a.y, a.z,
    b.x, b.y, b.z,
    c.x, c.y, c.z,
  );
  for (let i = 0; i < 3; i += 1) {
    sink.normals.push(nx, 0, nz);
  }
  sink.colors.push(
    metaR, a.u, a.v,
    metaR, b.u, b.v,
    metaR, c.u, c.v,
  );
  sink.triangleCount += 1;
}

const FACADE_SHADER_V_MODE_STRIDE = 65536;
const SELECTIVE_DEPTH_SHADER_V_OFFSET = FACADE_SHADER_V_MODE_STRIDE;

interface PiecewiseWallTopNode {
  readonly s: number;
  readonly y: number;
}

function pushExtrudedWallsEncoded(
  sink: GeometrySink,
  ring: readonly (readonly number[])[],
  y0: number,
  y1: number,
  meta: StableFacadeShaderEncoding,
  outset = 0,
  normalSign = 1,
  openingPlan?: FacadeOpeningPlan | null,
  openingGridPhases: readonly number[] = [],
  proceduralOpeningEdgeEligibility: readonly boolean[] = [],
  exteriorEdgeOwnership: readonly boolean[] = [],
  piecewiseTopProfile?: ThorntonWallTopProfile,
  bottomYAtEdge?: (edgeIndex: number) => number,
  piecewiseWallTopProfiles?: readonly (readonly PiecewiseWallTopNode[])[],
  useEarcutPiecewiseWallTriangulation = false,
): void {
  const metaR = encodeFacadeShaderColorR(meta.redMeta);
  for (let i = 0; i < ring.length; i += 1) {
    if (normalSign === 1 && exteriorEdgeOwnership[i] === false) continue;
    const a = ring[i]!;
    const c = ring[(i + 1) % ring.length]!;
    const ex = c[0]! - a[0]!;
    const ez = c[1]! - a[1]!;
    const len = Math.hypot(ex, ez);
    if (len < 1e-6) continue;
    const nx = (ez / len) * normalSign;
    const nz = (-ex / len) * normalSign;
    const ax = a[0]! + nx * outset;
    const az = a[1]! + nz * outset;
    const cx = c[0]! + nx * outset;
    const cz = c[1]! + nz * outset;
    const ux = ex / len;
    const uz = ez / len;
    const centerX = (ax + cx) / 2;
    const centerZ = (az + cz) / 2;
    const plannedEdgeForUv = normalSign === 1 ? openingPlan?.edges.find((candidate) => candidate.edgeIndex === i) : undefined;
    const gridPhase = (plannedEdgeForUv?.xPhase ?? openingGridPhases[i] ?? 0) * normalSign;
    const pointAt = (u: number, y: number, suppressShader: boolean) => {
      const alongT = (u + len / 2) / len;
      const px = alongT <= 0 ? ax : alongT >= 1 ? cx : ax + (cx - ax) * alongT;
      const pz = alongT <= 0 ? az : alongT >= 1 ? cz : az + (cz - az) * alongT;
      return {
        x: px,
        y,
        z: pz,
        u: u + gridPhase,
        v: y - meta.facadeDetailCode * 64 + (suppressShader ? SELECTIVE_DEPTH_SHADER_V_OFFSET : 0) + ((normalSign === 1 && openingPlan ? (plannedEdgeForUv?.openings.length ?? 0) === 0 : proceduralOpeningEdgeEligibility[i] === false) ? FACADE_SHADER_V_MODE_STRIDE * 2 : 0),
      };
    };
    const rawTopProfile = normalSign === 1 ? piecewiseWallTopProfiles?.[i] : undefined;
    const topProfile = rawTopProfile && rawTopProfile.length >= 2
      ? rawTopProfile.filter((node) => Number.isFinite(node.s) && Number.isFinite(node.y)).sort((a, b) => a.s - b.s)
      : undefined;
    const topYAtAlong = (along: number): number => {
      if (!topProfile || topProfile.length < 2) return y1;
      const clamped = Math.max(0, Math.min(len, along));
      if (clamped <= topProfile[0]!.s) return topProfile[0]!.y;
      for (let nodeIndex = 0; nodeIndex + 1 < topProfile.length; nodeIndex += 1) {
        const a = topProfile[nodeIndex]!;
        const b = topProfile[nodeIndex + 1]!;
        if (clamped <= b.s + 1e-8) {
          const span = b.s - a.s;
          if (span <= 1e-8) return b.y;
          const t = Math.max(0, Math.min(1, (clamped - a.s) / span));
          return a.y * (1 - t) + b.y * t;
        }
      }
      return topProfile[topProfile.length - 1]!.y;
    };
    const topYAtU = (u: number): number => topYAtAlong(u + len / 2);
    const pushProfiledWallQuad = (u0: number, u1: number, rectY0: number) => {
      const startBottom = pointAt(u0, rectY0, false);
      const startTop = pointAt(u0, topYAtU(u0), false);
      const endBottom = pointAt(u1, rectY0, false);
      const endTop = pointAt(u1, topYAtU(u1), false);
      if (normalSign === 1) {
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, startTop, endTop);
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, endBottom);
      } else {
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endBottom, endTop);
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, startTop);
      }
    };
    const pushProfiledWallPolygon = (rectY0: number, suppressShader: boolean): boolean => {
      if (!useEarcutPiecewiseWallTriangulation || !topProfile || topProfile.length < 2) return false;
      const nodes = topProfile
        .map((node) => ({ s: Math.max(0, Math.min(len, node.s)), y: node.y }))
        .sort((a, b) => a.s - b.s);
      if (nodes.length < 2 || nodes[0]!.s > 2e-4 || len - nodes[nodes.length - 1]!.s > 2e-4) return false;
      const deduped = nodes.filter((node, index) => index === 0 || node.s - nodes[index - 1]!.s > 1e-7 || Math.abs(node.y - nodes[index - 1]!.y) > 1e-7);
      if (deduped.length < 2) return false;
      deduped[0]!.s = 0;
      deduped[deduped.length - 1]!.s = len;
      const vertices = [
        pointAt(-len / 2, rectY0, suppressShader),
        ...deduped.map((node) => pointAt(node.s - len / 2, Math.max(rectY0, node.y), suppressShader)),
        pointAt(len / 2, rectY0, suppressShader),
      ];
      const flat: number[] = [];
      for (const vertex of vertices) flat.push(vertex.u, vertex.y);
      const indices = earcut(flat);
      for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
        const ia = indices[triangle]!;
        const ib = indices[triangle + 1]!;
        const ic = indices[triangle + 2]!;
        // earcut returns the opposite winding from the clockwise BL→top→BR
        // wall polygon used here. Restore the same outward winding as the
        // rectangular wall path; otherwise exact upper strips are backface-culled
        // and read as missing triangular wall ownership in walking-scale views.
        if (normalSign === 1) pushEncodedWallTriangle(sink, metaR, nx, nz, vertices[ic]!, vertices[ib]!, vertices[ia]!);
        else pushEncodedWallTriangle(sink, metaR, nx, nz, vertices[ia]!, vertices[ib]!, vertices[ic]!);
      }
      return true;
    };
    const pushPiecewiseWall = () => {
      if (!topProfile || topProfile.length < 2) {
        pushRect(-len / 2, len / 2, y0, y1, false);
        return;
      }
      if (pushProfiledWallPolygon(y0, false)) return;
      const breakpoints = [0];
      for (const node of topProfile) {
        const clamped = Math.max(0, Math.min(len, node.s));
        if (clamped - breakpoints[breakpoints.length - 1]! > 1e-7) breakpoints.push(clamped);
      }
      if (len - breakpoints[breakpoints.length - 1]! > 1e-7) breakpoints.push(len);
      for (let part = 0; part + 1 < breakpoints.length; part += 1) {
        const s0 = breakpoints[part]!;
        const s1 = breakpoints[part + 1]!;
        if (s1 - s0 <= 1e-7) continue;
        pushProfiledWallQuad(s0 - len / 2, s1 - len / 2, y0);
      }
    };
    const pushRect = (u0: number, u1: number, rectY0: number, rectY1: number, suppressShader: boolean) => {
      const startBottom = pointAt(u0, rectY0, suppressShader);
      const startTop = pointAt(u0, rectY1, suppressShader);
      const endBottom = pointAt(u1, rectY0, suppressShader);
      const endTop = pointAt(u1, rectY1, suppressShader);
      if (normalSign === 1) {
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, startTop, endTop);
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, endBottom);
      } else {
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endBottom, endTop);
        pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, startTop);
      }
    };
    // Piecewise walltops are planar vertical strips: along one straight edge the
    // termination height is linear between measured boundary chainage knots.
    // Splitting at those knots preserves gable/rake profiles instead of
    // flattening them, while ordinary buildings keep the original two-triangle
    // rectangular path because they never pass this optional profile.
    const pushPiecewiseTopRect = (u0: number, u1: number, rectY0: number, suppressShader: boolean) => {
      if (!piecewiseTopProfile) return;
      const edgeT0 = Math.max(0, Math.min(1, (u0 + len / 2) / len));
      const edgeT1 = Math.max(0, Math.min(1, (u1 + len / 2) / len));
      const interior = piecewiseTopProfile.breakpointsForEdge(i).filter((t) => t > edgeT0 + 1e-7 && t < edgeT1 - 1e-7);
      const stops = [edgeT0, ...interior, edgeT1];
      for (let stop = 0; stop + 1 < stops.length; stop += 1) {
        const ta = stops[stop]!;
        const tb = stops[stop + 1]!;
        if (tb - ta < 1e-7) continue;
        const ua = -len / 2 + ta * len;
        const ub = -len / 2 + tb * len;
        const ya = piecewiseTopProfile.heightAtEdge(i, ta);
        const yb = piecewiseTopProfile.heightAtEdge(i, tb);
        if (Math.max(ya, yb) - rectY0 < 1e-5) continue;
        const startBottom = pointAt(ua, rectY0, suppressShader);
        const startTop = pointAt(ua, Math.max(rectY0, ya), suppressShader);
        const endBottom = pointAt(ub, rectY0, suppressShader);
        const endTop = pointAt(ub, Math.max(rectY0, yb), suppressShader);
        if (normalSign === 1) {
          pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, startTop, endTop);
          pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, endBottom);
        } else {
          pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endBottom, endTop);
          pushEncodedWallTriangle(sink, metaR, nx, nz, startBottom, endTop, startTop);
        }
      }
    };

    const edgeY0 = bottomYAtEdge?.(i) ?? y0;
    const edgePlan = normalSign === 1 ? openingPlan?.edges.find((candidate) => candidate.edgeIndex === i) : undefined;
    const geometricPrimary = edgePlan?.openings.filter((opening) =>
      opening.representation === "applied-geometric" || opening.representation === "deep-geometric"
    ) ?? [];
    const overlapsPrimaryOwnership = (opening: NonNullable<typeof edgePlan>["openings"][number]) => geometricPrimary.some((primary) => {
      const overlapX = Math.abs(opening.alongMeters - primary.alongMeters) < (opening.ownershipWidthMeters + primary.ownershipWidthMeters) / 2 - 1e-5;
      const overlapY = Math.abs(opening.centerYMeters - primary.centerYMeters) < (opening.ownershipHeightMeters + primary.ownershipHeightMeters) / 2 - 1e-5;
      return overlapX && overlapY;
    });
    // Omitted cells are plain masonry suppression patches, but a deep entrance
    // or storefront already owns any cell it overlaps. Do not emit duplicate
    // holes in that shared ownership area.
    const geometricOwned = [
      ...geometricPrimary,
      ...(edgePlan?.openings.filter((opening) => opening.representation === "omitted" && !overlapsPrimaryOwnership(opening)) ?? []),
    ];
    if (normalSign === 1 && edgePlan && geometricOwned.length > 0) {
      const ownershipHoles = geometricOwned.map((opening) => ({
        alongMeters: opening.alongMeters,
        widthMeters: opening.ownershipWidthMeters,
        y0Meters: opening.centerYMeters - opening.ownershipHeightMeters / 2,
        y1Meters: opening.centerYMeters + opening.ownershipHeightMeters / 2,
      }));
      // Geometric openings are low facade apertures, while the measured
      // termination evidence owns the wall/roof contact. Split the edge at a
      // horizontal line just above the deepest aperture ownership: the lower
      // conforming mesh remains the existing rectangular-opening triangulation,
      // and the upper strip is segmented at every measured profile breakpoint.
      // This is exact piecewise vertical ownership rather than a linear
      // interpolation across breakpoints hidden inside earcut's outer ring.
      const highestOpeningY = Math.max(...ownershipHoles.map((opening) => opening.y1Meters), edgeY0 + 0.05);
      const stripBaseY = Math.min(y1 - 0.05, highestOpeningY + 0.05);
      const minimumProfileY = topProfile ? Math.min(...topProfile.map((node) => node.y)) : y1;
      const canUseExactProfileStrip = topProfile !== undefined && stripBaseY > edgeY0 + 0.05 && minimumProfileY > stripBaseY + 0.01;
      const triangulationTopY = canUseExactProfileStrip ? stripBaseY : y1;
      const triangulation = computeSelectiveDepthWallTriangulation(len, edgeY0, triangulationTopY, ownershipHoles);
      const vertices = triangulation.vertices.map((vertex) => {
        // Fallback-only compatibility for apertures that genuinely reach the
        // measured roof contact. Normal McCormick geometric openings use the
        // exact split strip above and therefore have no re-owned vertices here.
        const y = !canUseExactProfileStrip && Math.abs(vertex.y - y1) < 1e-7 ? topYAtU(vertex.u) : vertex.y;
        return pointAt(vertex.u, y, false);
      });
      for (let triangle = 0; triangle + 2 < triangulation.indices.length; triangle += 3) {
        pushEncodedWallTriangle(
          sink,
          metaR,
          nx,
          nz,
          vertices[triangulation.indices[triangle]!]!,
          vertices[triangulation.indices[triangle + 1]!]!,
          vertices[triangulation.indices[triangle + 2]!]!,
        );
      }
      if (canUseExactProfileStrip) {
        if (!pushProfiledWallPolygon(stripBaseY, false)) {
          const breakpoints = [0];
          for (const node of topProfile!) {
            const clamped = Math.max(0, Math.min(len, node.s));
            if (clamped - breakpoints[breakpoints.length - 1]! > 1e-7) breakpoints.push(clamped);
          }
          if (len - breakpoints[breakpoints.length - 1]! > 1e-7) breakpoints.push(len);
          for (let part = 0; part + 1 < breakpoints.length; part += 1) {
            const s0 = breakpoints[part]!;
            const s1 = breakpoints[part + 1]!;
            if (s1 - s0 > 1e-7) pushProfiledWallQuad(s0 - len / 2, s1 - len / 2, stripBaseY);
          }
        }
      }

      for (const opening of geometricOwned) {
        const outerU0 = opening.alongMeters - opening.ownershipWidthMeters / 2;
        const outerU1 = opening.alongMeters + opening.ownershipWidthMeters / 2;
        const outerY0 = opening.centerYMeters - opening.ownershipHeightMeters / 2;
        const outerY1 = opening.centerYMeters + opening.ownershipHeightMeters / 2;
        if (opening.representation === "applied-geometric" || opening.representation === "omitted") {
          // Applied trim/glass owns the aperture and its casing influence;
          // omitted cells are plain masonry. In both cases the coplanar
          // owner-mode backing closes the wall hole but carries none of the
          // procedural fill/frame/mullion/lintel/sill signal.
          pushRect(outerU0, outerU1, outerY0, outerY1, true);
          continue;
        }
        const innerU0 = opening.alongMeters - opening.widthMeters / 2;
        const innerU1 = opening.alongMeters + opening.widthMeters / 2;
        const innerY0 = opening.centerYMeters - opening.heightMeters / 2;
        const innerY1 = opening.centerYMeters + opening.heightMeters / 2;
        // Deep openings keep only the masonry annulus at the exterior plane;
        // the aperture itself remains open for the existing recessed jambs and
        // glass. Rectangles are clipped defensively because entrance and
        // storefront apertures can approach the wall bottom.
        if (innerU0 - outerU0 > 1e-5) pushRect(outerU0, innerU0, outerY0, outerY1, true);
        if (outerU1 - innerU1 > 1e-5) pushRect(innerU1, outerU1, outerY0, outerY1, true);
        if (innerY0 - outerY0 > 1e-5) pushRect(innerU0, innerU1, outerY0, innerY0, true);
        if (outerY1 - innerY1 > 1e-5) pushRect(innerU0, innerU1, innerY1, outerY1, true);
      }
    } else if (piecewiseTopProfile) {
      pushPiecewiseTopRect(-len / 2, len / 2, edgeY0, false);
    } else {
      if (piecewiseWallTopProfiles?.[i]) {
        pushPiecewiseWall();
      } else {
        pushRect(-len / 2, len / 2, edgeY0, y1, false);
      }
    }
  }
}


