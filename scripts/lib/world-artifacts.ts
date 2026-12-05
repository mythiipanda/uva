import type { WorldInnerTerrain, WorldSnapshot, WorldTerrain } from "../../src/types/world";
import { FACADE_PROFILES } from "../../src/game/world/architecture/profiles";
import { createTerrainHeightReader } from "../../src/game/world/terrain-height-storage";

function roundDecimeter(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function quantizedPoint([x, z]: readonly [number, number]): [number, number] {
  return [roundDecimeter(x), roundDecimeter(z)];
}

function materializeArchitecture(architecture: NonNullable<WorldSnapshot["buildings"][number]["architecture"]>): NonNullable<WorldSnapshot["buildings"][number]["architecture"]> {
  const profile = FACADE_PROFILES[architecture.typology];
  return {
    ...architecture,
    opening: architecture.opening ?? profile.opening,
    groundFloor: architecture.groundFloor ?? profile.groundFloor,
    trim: architecture.trim ?? profile.trim,
    roofline: architecture.roofline ?? profile.roofline,
    entrance: architecture.entrance ?? profile.entrance,
    floorPitch: roundDecimeter(architecture.floorPitch ?? profile.floorPitch),
    bayPitch: roundDecimeter(architecture.bayPitch ?? profile.bayPitch),
    windowWidth: roundDecimeter(architecture.windowWidth ?? profile.windowWidth),
    windowHeight: roundDecimeter(architecture.windowHeight ?? profile.windowHeight),
  };
}

function roundToUnits(value: number, unitsPerMeter: number): number {
  const rounded = Math.round(value * unitsPerMeter) / unitsPerMeter;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function materializeTerrain<T extends WorldTerrain | WorldInnerTerrain>(terrain: T, unitsPerMeter: 10 | 100): T {
  const readHeight = createTerrainHeightReader(terrain.heights);
  return {
    ...terrain,
    cellSize: roundDecimeter(terrain.cellSize),
    originX: roundDecimeter(terrain.originX),
    originZ: roundDecimeter(terrain.originZ),
    heights: Array.from({ length: terrain.heights.length }, (_, index) => {
      const height = readHeight(index);
      return height === undefined ? Number.NaN : roundToUnits(height, unitsPerMeter);
    }),
    ...("blendMeters" in terrain ? { blendMeters: roundDecimeter(terrain.blendMeters) } : {}),
  };
}

export function materializeWorldSnapshot(world: WorldSnapshot): WorldSnapshot {
  return {
    schemaVersion: world.schemaVersion,
    generatedAt: world.generatedAt,
    source: world.source,
    attribution: world.attribution,
    origin: { ...world.origin },
    bounds: { minX: roundDecimeter(world.bounds.minX), minZ: roundDecimeter(world.bounds.minZ), maxX: roundDecimeter(world.bounds.maxX), maxZ: roundDecimeter(world.bounds.maxZ) },
    names: [...world.names],
    buildings: world.buildings.map((building) => ({
      id: building.id,
      footprint: building.footprint.map(quantizedPoint),
      ...(building.holes ? { holes: building.holes.map((hole) => hole.map(quantizedPoint)) } : {}),
      height: roundDecimeter(building.height),
      kind: building.kind,
      roof: building.roof,
      material: building.material,
      ...(building.levels !== undefined ? { levels: building.levels } : {}),
      ...(building.nameIndex !== undefined ? { nameIndex: building.nameIndex } : {}),
      ...(building.landmarkId !== undefined ? { landmarkId: building.landmarkId } : {}),
      ...(building.architecture !== undefined ? { architecture: materializeArchitecture(building.architecture) } : {}),
    })),
    lines: world.lines.map((line) => ({
      id: line.id,
      kind: line.kind,
      points: line.points.map(quantizedPoint),
      width: roundDecimeter(line.width),
      ...(line.nameIndex !== undefined ? { nameIndex: line.nameIndex } : {}),
      ...(line.circulation !== undefined ? { circulation: line.circulation } : {}),
    })),
    areas: world.areas.map((area) => ({
      id: area.id,
      kind: area.kind,
      outline: area.outline.map(quantizedPoint),
      ...(area.holes ? { holes: area.holes.map((hole) => hole.map(quantizedPoint)) } : {}),
      ...(area.nameIndex !== undefined ? { nameIndex: area.nameIndex } : {}),
    })),
    points: world.points.map((point) => ({
      ...point,
      position: quantizedPoint(point.position),
    })),
    landmarks: world.landmarks.map((landmark) => ({
      ...landmark,
      position: [landmark.position[0], landmark.position[1]],
    })),
    ...(world.terrain
      ? {
          terrain: {
            ...materializeTerrain(world.terrain, 10),
            ...(world.terrain.inner ? { inner: materializeTerrain(world.terrain.inner, 100) } : {}),
          },
        }
      : {}),
    ...(world.circulation !== undefined ? { circulation: world.circulation } : {}),
    stats: { ...world.stats },
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "number") return Object.is(value, -0) ? 0 : value;
  if (typeof value !== "object" || value === null) return value;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const child = (value as Record<string, unknown>)[key];
    if (child !== undefined) result[key] = canonicalize(child);
  }
  return result;
}

export function canonicalWorldJson(world: WorldSnapshot): string {
  return JSON.stringify(canonicalize(materializeWorldSnapshot(world)));
}

function canonicalEntries(value: Record<string, unknown>): [string, unknown][] {
  return Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
    .map((key) => [key, value[key]]);
}

function findCanonicalDifference(left: unknown, right: unknown, path: string): string | undefined {
  if (typeof left === "number" && typeof right === "number") {
    const normalizedLeft = Object.is(left, -0) ? 0 : left;
    const normalizedRight = Object.is(right, -0) ? 0 : right;
    return normalizedLeft === normalizedRight ? undefined : `${path}: ${String(left)} !== ${String(right)}`;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return `${path}: array shape mismatch`;
    if (left.length !== right.length) return `${path}: array length ${left.length} !== ${right.length}`;
    for (let index = 0; index < left.length; index += 1) {
      const difference = findCanonicalDifference(left[index], right[index], `${path}[${index}]`);
      if (difference) return difference;
    }
    return undefined;
  }
  if (typeof left === "object" && left !== null && typeof right === "object" && right !== null) {
    const leftEntries = canonicalEntries(left as Record<string, unknown>);
    const rightEntries = canonicalEntries(right as Record<string, unknown>);
    if (leftEntries.length !== rightEntries.length) return `${path}: object key count ${leftEntries.length} !== ${rightEntries.length}`;
    for (let index = 0; index < leftEntries.length; index += 1) {
      const [leftKey, leftValue] = leftEntries[index]!;
      const [rightKey, rightValue] = rightEntries[index]!;
      if (leftKey !== rightKey) return `${path}: object key ${leftKey} !== ${rightKey}`;
      const difference = findCanonicalDifference(leftValue, rightValue, path ? `${path}.${leftKey}` : leftKey);
      if (difference) return difference;
    }
    return undefined;
  }
  return left === right ? undefined : `${path}: ${String(left)} !== ${String(right)}`;
}

export function validateWorldArtifactConsistency(diagnosticWorld: unknown, runtimeWorld: WorldSnapshot): string[] {
  if (typeof diagnosticWorld !== "object" || diagnosticWorld === null || Array.isArray(diagnosticWorld)) {
    return ["world diagnostic artifact is not an object"];
  }
  let diagnostic: WorldSnapshot;
  try {
    diagnostic = materializeWorldSnapshot(diagnosticWorld as WorldSnapshot);
  } catch {
    return ["world diagnostic artifact cannot be materialized as a schema-v2 world snapshot"];
  }
  const runtime = materializeWorldSnapshot(runtimeWorld);
  const difference = findCanonicalDifference(diagnostic, runtime, "");
  if (!difference) return [];
  return [`world.bin runtime payload is not semantically identical to the world.json diagnostic artifact (${difference})`];
}
