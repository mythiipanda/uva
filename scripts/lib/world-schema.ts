import type { Vec2, WorldSnapshot } from "../../src/types/world";
import { signedRingArea } from "./geo";

export const ROTUNDA_LAT = 38.03564;
export const ROTUNDA_LON = -78.50339;
export const ATTRIBUTION = "© OpenStreetMap contributors, available under the Open Database License";

export function emptyWorldSnapshot(): WorldSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: "placeholder",
    attribution: ATTRIBUTION,
    origin: { lat: ROTUNDA_LAT, lon: ROTUNDA_LON, label: "rotunda" },
    bounds: { minX: -1300, minZ: -1800, maxX: 1400, maxZ: 1600 },
    names: [],
    buildings: [],
    lines: [],
    areas: [],
    points: [],
    landmarks: [],
    stats: { buildingCount: 0, lineCount: 0, areaCount: 0, pointCount: 0, treeCount: 0 },
  };
}

export interface ValidateOptions {
  requiredLandmarks?: readonly string[];
  minBuildings?: number;
  minTrees?: number;
}

function finiteRing(ring: readonly Vec2[]): boolean {
  return ring.every(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
}

export function validateWorldSnapshot(world: WorldSnapshot, options: ValidateOptions = {}): string[] {
  const errors: string[] = [];
  if (world.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!world.attribution.includes("OpenStreetMap")) errors.push("missing OpenStreetMap attribution");
  if (world.bounds.minX >= world.bounds.maxX || world.bounds.minZ >= world.bounds.maxZ) {
    errors.push("invalid bounds");
  }

  const nameCount = world.names.length;
  const nameIndexBad = (entity: string, index: number | undefined) => {
    if (index !== undefined && (index < 0 || index >= nameCount || !Number.isInteger(index))) {
      errors.push(`${entity} has out-of-range nameIndex ${index}`);
    }
  };

  for (const building of world.buildings) {
    if (building.footprint.length < 3) errors.push(`building ${building.id} has fewer than three footprint points`);
    if (!finiteRing(building.footprint)) errors.push(`building ${building.id} footprint has non-finite coordinates`);
    if (building.footprint.length >= 3 && Math.abs(signedRingArea(building.footprint)) < 1) {
      errors.push(`building ${building.id} footprint is degenerate (area < 1 m²)`);
    }
    for (const [holeIndex, hole] of (building.holes ?? []).entries()) {
      if (hole.length < 3) errors.push(`building ${building.id} hole ${holeIndex} has fewer than three points`);
      if (!finiteRing(hole)) errors.push(`building ${building.id} hole ${holeIndex} has non-finite coordinates`);
    }
    if (!(building.height > 0)) errors.push(`building ${building.id} has non-positive height`);
    nameIndexBad(`building ${building.id}`, building.nameIndex);
  }

  for (const line of world.lines) {
    if (line.points.length < 2) errors.push(`line ${line.id} has fewer than two points`);
    if (!finiteRing(line.points)) errors.push(`line ${line.id} has non-finite coordinates`);
    if (!(line.width > 0)) errors.push(`line ${line.id} has non-positive width`);
    nameIndexBad(`line ${line.id}`, line.nameIndex);
  }

  for (const area of world.areas) {
    if (area.outline.length < 3) errors.push(`area ${area.id} has fewer than three outline points`);
    if (!finiteRing(area.outline)) errors.push(`area ${area.id} has non-finite coordinates`);
    if (area.outline.length >= 3 && Math.abs(signedRingArea(area.outline)) < 1) {
      errors.push(`area ${area.id} outline is degenerate (area < 1 m²)`);
    }
    for (const [holeIndex, hole] of (area.holes ?? []).entries()) {
      if (hole.length < 3) errors.push(`area ${area.id} hole ${holeIndex} has fewer than three points`);
    }
    nameIndexBad(`area ${area.id}`, area.nameIndex);
  }

  for (const point of world.points) {
    if (!Number.isFinite(point.position[0]) || !Number.isFinite(point.position[1])) {
      errors.push(`point ${point.id} has non-finite position`);
    }
    nameIndexBad(`point ${point.id}`, point.nameIndex);
  }

  for (const landmark of world.landmarks) {
    if (!landmark.id || !landmark.name) errors.push("landmark missing id or name");
    if (!(landmark.radius > 0)) errors.push(`landmark ${landmark.id} has non-positive radius`);
    if (!inBounds(landmark.position, world)) errors.push(`landmark ${landmark.id} outside world bounds`);
  }

  const landmarkIds = new Set(world.landmarks.map((landmark) => landmark.id));
  for (const required of options.requiredLandmarks ?? []) {
    if (!landmarkIds.has(required)) errors.push(`required landmark ${required} missing`);
  }
  const duplicateLandmarks = world.landmarks.length - landmarkIds.size;
  if (duplicateLandmarks > 0) errors.push(`${duplicateLandmarks} duplicate landmark ids`);

  for (const building of world.buildings) {
    if (building.landmarkId !== undefined && !landmarkIds.has(building.landmarkId)) {
      errors.push(`building ${building.id} references unknown landmarkId ${building.landmarkId}`);
    }
  }

  if (options.minBuildings !== undefined && world.buildings.length < options.minBuildings) {
    errors.push(`building count ${world.buildings.length} below expected minimum ${options.minBuildings}`);
  }
  if (options.minTrees !== undefined && world.stats.treeCount < options.minTrees) {
    errors.push(`tree count ${world.stats.treeCount} below expected minimum ${options.minTrees}`);
  }

  const { stats } = world;
  if (stats.buildingCount !== world.buildings.length) errors.push("building count mismatch");
  if (stats.lineCount !== world.lines.length) errors.push("line count mismatch");
  if (stats.areaCount !== world.areas.length) errors.push("area count mismatch");
  if (stats.pointCount !== world.points.length) errors.push("point count mismatch");
  const treeCount = world.points.filter((point) => point.kind === "tree").length;
  if (stats.treeCount !== treeCount) errors.push("tree count mismatch");
  return errors;
}

function inBounds(position: Vec2, world: WorldSnapshot): boolean {
  const [x, z] = position;
  return x >= world.bounds.minX && x <= world.bounds.maxX && z >= world.bounds.minZ && z <= world.bounds.maxZ;
}
