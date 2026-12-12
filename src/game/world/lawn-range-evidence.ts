import type { WorldBuilding } from "@/types/world";

/** Exact continuous Lawn student-room connector ranges whose HABS massing is
 * corrected by this lane. This table is intentionally keyed only by the eight
 * approved way IDs; it is not a spatial, material-color, typology, or Lawn-wide
 * selection mechanism. */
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
  evidenceLabel: string;
  inferenceLabel: string;
}

const LAWN_RANGE_EVIDENCE_LABEL = "HABS VA,2-CHAR,1B West Lawn elevation directly inspected; East Lawn elevation strip visually preflighted from the same measured sheet; committed HABS-derived colonnade order model";
const LAWN_RANGE_INFERENCE_LABEL = "bounded construction inference; wallplate aligned to the 3.02m colonnade order and rear-wall plate evidence, not lidar-measured";

function lawnRangeEvidence(
  buildingId: string,
  colonnadeOpeningEdgeIndices: readonly number[],
  simplifiedOpeningEdgeIndices: readonly number[],
): LawnRangeMassingEvidence {
  return Object.freeze({
    buildingId,
    wallPlateMeters: 3.05 as const,
    effectiveLevels: 1 as const,
    maximumWallPlateMeters: 3.35 as const,
    colonnadeOpeningEdgeIndices: Object.freeze([...colonnadeOpeningEdgeIndices]),
    simplifiedOpeningEdgeIndices: Object.freeze([...simplifiedOpeningEdgeIndices]),
    openingTopReserveMeters: 0.42 as const,
    evidenceLabel: LAWN_RANGE_EVIDENCE_LABEL,
    inferenceLabel: LAWN_RANGE_INFERENCE_LABEL,
  });
}

export const LAWN_RANGE_MASSING_EVIDENCE_ENTRIES: readonly LawnRangeMassingEvidence[] = Object.freeze([
  lawnRangeEvidence("w339379991", [2], [2]),
  lawnRangeEvidence("w339379993", [2], [2]),
  lawnRangeEvidence("w339379992", [2], [2]),
  lawnRangeEvidence("w339379990", [3], [3]),
  lawnRangeEvidence("w339377833", [3, 4], [0]),
  lawnRangeEvidence("w339377834", [3, 4], [0]),
  lawnRangeEvidence("w339377828", [3, 4], [0]),
  lawnRangeEvidence("w339377830", [3, 4], [0]),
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
