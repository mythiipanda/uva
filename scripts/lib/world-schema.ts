import type { Vec2, WorldSnapshot } from "../../src/types/world";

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

export function validateWorldSnapshot(world: WorldSnapshot): string[] {
  const errors: string[] = [];
  if (world.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!world.attribution.includes("OpenStreetMap")) errors.push("missing OpenStreetMap attribution");
  if (world.bounds.minX >= world.bounds.maxX || world.bounds.minZ >= world.bounds.maxZ) {
    errors.push("invalid bounds");
  }
  for (const [index, building] of world.buildings.entries()) {
    if (building.footprint.length < 3) errors.push(`building ${index} has fewer than three footprint points`);
    if (!(building.height > 0)) errors.push(`building ${building.id} has non-positive height`);
  }
  for (const landmark of world.landmarks) {
    if (!landmark.id || !landmark.name) errors.push("landmark missing id or name");
    if (!inBounds(landmark.position, world)) errors.push(`landmark ${landmark.id} outside world bounds`);
  }
  if (world.stats.buildingCount !== world.buildings.length) errors.push("building count mismatch");
  return errors;
}

function inBounds(position: Vec2, world: WorldSnapshot): boolean {
  const [x, z] = position;
  return x >= world.bounds.minX && x <= world.bounds.maxX && z >= world.bounds.minZ && z <= world.bounds.maxZ;
}
