import type { WorldBuilding } from "@/types/world";
import { hashString, mulberry32, signedArea } from "./geo";
import { LAWN_RANGE_MASSING_EVIDENCE_BY_ID } from "./lawn-range-evidence";
import { MEASURED_BUILDING_HEIGHT_BY_ID, MEASURED_BUILDING_HEIGHT_IDS } from "./measured-building-evidence";

export const BRANDON_BOUNDED_INFERRED_HEIGHT_BY_ID: ReadonlyMap<string, number> = new Map([
  ["w1316238491", 19.3],
  ["w1316238492", 23.2],
  ["w856078339", 22.7],
]);

const KIND_DEFAULT_HEIGHT: Record<WorldBuilding["kind"], number> = {
  academic: 11,
  residential: 9,
  athletics: 14,
  medical: 15,
  parking: 8,
  religious: 13,
  commercial: 9,
  service: 5,
  landmark: 12,
  other: 9,
};

const KIND_HEIGHT_SPREAD: Record<WorldBuilding["kind"], number> = {
  academic: 1.5,
  residential: 1.35,
  athletics: 1.8,
  medical: 2.1,
  parking: 1.1,
  religious: 1.35,
  commercial: 1.65,
  service: 0.75,
  landmark: 0,
  other: 1.5,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function resolveBuildingHeight(building: WorldBuilding): number {
  const lawnRangeEvidence = LAWN_RANGE_MASSING_EVIDENCE_BY_ID.get(building.id);
  if (lawnRangeEvidence) {
    if (lawnRangeEvidence.wallPlateMeters > lawnRangeEvidence.maximumWallPlateMeters) {
      throw new Error(`Lawn connector ${building.id} evidence exceeds the bounded wallplate cap`);
    }
    return lawnRangeEvidence.wallPlateMeters;
  }
  const measured = MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id);
  if (measured) return Math.max(1.5, measured.heightMeters);
  const boundedInferred = BRANDON_BOUNDED_INFERRED_HEIGHT_BY_ID.get(building.id);
  if (boundedInferred !== undefined) return Math.max(1.5, boundedInferred);
  const base = Math.max(1.5, building.height);
  if (MEASURED_BUILDING_HEIGHT_IDS.has(building.id) || building.levels !== undefined || building.kind === "landmark") return base;
  const canonical = KIND_DEFAULT_HEIGHT[building.kind];
  if (Math.abs(building.height - canonical) > 0.051) return base;
  const area = Math.abs(signedArea(building.footprint));
  if (area < 24) return base;

  const rng = mulberry32(hashString(`${building.id}:massing-height`));
  const spread = KIND_HEIGHT_SPREAD[building.kind];
  const centered = rng() * 2 - 1;
  const sizeLift = clamp((area - 180) / 850, 0, 1) * spread * 0.42;
  const smallDrop = clamp((70 - area) / 70, 0, 1) * spread * 0.35;
  const stepped = Math.round((centered * spread + sizeLift - smallDrop) * 2) / 2;
  const minimum = building.kind === "service" ? 2.8 : building.kind === "residential" ? 5.8 : 4.8;
  const maximum = canonical + spread + (building.kind === "academic" || building.kind === "medical" ? 1.5 : 1);
  return clamp(base + stepped, minimum, maximum);
}
