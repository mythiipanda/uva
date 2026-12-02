import type { Vec2, WorldSnapshot } from "../../src/types/world";
import { sampleTerrainHeight } from "./elevation";
import { signedRingArea } from "./geo";

export const ROTUNDA_LAT = 38.03564;
export const ROTUNDA_LON = -78.50339;
export const ATTRIBUTION = "© OpenStreetMap contributors, available under the Open Database License";

export function emptyWorldSnapshot(): WorldSnapshot {
  return {
    schemaVersion: 2,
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
  /** Production artifacts must carry the measured nested core; synthetic test worlds may omit it. */
  requireMeasuredInnerTerrain?: boolean;
}

function finiteRing(ring: readonly Vec2[]): boolean {
  return ring.every(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
}

function validateTerrain(world: WorldSnapshot, errors: string[], options: ValidateOptions): void {
  const terrain = world.terrain;
  if (!terrain) {
    if (options.requireMeasuredInnerTerrain) errors.push("production world is missing measured terrain");
    return;
  }
  if (options.requireMeasuredInnerTerrain && (!terrain.inner || !terrain.provenance?.inner)) {
    errors.push("production world is missing the measured inner terrain core and its provenance");
  }

  if (!world.attribution.includes("USGS") || !world.attribution.includes("3DEP")) {
    errors.push("terrain present without USGS National Geospatial Program / 3DEP attribution");
  }
  if (!Number.isFinite(terrain.cellSize) || terrain.cellSize <= 0) errors.push("terrain cell size must be positive and finite");
  if (!Number.isInteger(terrain.cols) || terrain.cols <= 0) errors.push("terrain column count must be a positive integer");
  if (!Number.isInteger(terrain.rows) || terrain.rows <= 0) errors.push("terrain row count must be a positive integer");
  if (!Number.isFinite(terrain.originX) || !Number.isFinite(terrain.originZ)) errors.push("terrain origin must be finite");
  if (
    Number.isInteger(terrain.cols) &&
    Number.isInteger(terrain.rows) &&
    terrain.cols > 0 &&
    terrain.rows > 0 &&
    terrain.cols > Math.floor(Number.MAX_SAFE_INTEGER / terrain.rows)
  ) {
    errors.push("terrain dimensions exceed the safe integer range");
  }
  if (
    !Number.isInteger(terrain.cols) ||
    !Number.isInteger(terrain.rows) ||
    terrain.cols <= 0 ||
    terrain.rows <= 0 ||
    terrain.heights.length !== terrain.cols * terrain.rows
  ) {
    errors.push(`terrain height count ${terrain.heights.length} does not match ${terrain.cols} × ${terrain.rows} nodes`);
    return;
  }

  let nonFiniteCount = 0;
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (const height of terrain.heights) {
    if (!Number.isFinite(height)) {
      nonFiniteCount += 1;
      continue;
    }
    minHeight = Math.min(minHeight, height);
    maxHeight = Math.max(maxHeight, height);
  }
  if (nonFiniteCount > 0) errors.push(`terrain has ${nonFiniteCount} non-finite height(s)`);
  if (nonFiniteCount === 0) {
    if (minHeight < -100 || maxHeight > 100) {
      errors.push(`terrain elevation range ${minHeight.toFixed(1)}..${maxHeight.toFixed(1)}m is outside the expected ±100m origin-relative range`);
    }
    for (const [index, height] of terrain.heights.entries()) {
      if (Math.abs(height * 10 - Math.round(height * 10)) > 1e-5) {
        errors.push(`terrain height at index ${index} is not quantized to decimeters`);
        break;
      }
    }
  }

  if (terrain.cellSize > 0) {
    const eastX = terrain.originX + (terrain.cols - 1) * terrain.cellSize;
    const northZ = terrain.originZ + (terrain.rows - 1) * terrain.cellSize;
    if (terrain.originX > world.bounds.minX || eastX < world.bounds.maxX || terrain.originZ > world.bounds.minZ || northZ < world.bounds.maxZ) {
      errors.push(
        `terrain coverage ${terrain.originX}..${eastX} x ${terrain.originZ}..${northZ} does not cover world bounds ` +
          `${world.bounds.minX}..${world.bounds.maxX} x ${world.bounds.minZ}..${world.bounds.maxZ}`,
      );
    }
    if (terrain.originX > 0 || eastX < 0 || terrain.originZ > 0 || northZ < 0) {
      errors.push("terrain coverage does not contain the Rotunda local origin");
    } else if (nonFiniteCount === 0) {
      const originHeight = sampleTerrainHeight(terrain, 0, 0);
      if (!Number.isFinite(originHeight) || Math.abs(originHeight) > 0.2) {
        errors.push(`terrain height at the Rotunda local origin must be approximately zero (got ${originHeight.toFixed(2)}m)`);
      }
    }

    if (nonFiniteCount === 0) {
      const reliefChecks = [
        { id: "old-cabell-hall", min: -13, max: -5 },
        { id: "scott-stadium", min: -21, max: -13 },
      ];
      for (const check of reliefChecks) {
        const landmark = world.landmarks.find((candidate) => candidate.id === check.id);
        if (!landmark) continue;
        const [x, z] = landmark.position;
        if (x < terrain.originX || x > eastX || z < terrain.originZ || z > northZ) continue;
        const height = sampleTerrainHeight(terrain, x, z);
        if (!Number.isFinite(height) || height < check.min || height > check.max) {
          errors.push(`terrain relief spot check ${check.id} expected ${check.min}..${check.max}m relative to Rotunda, got ${height.toFixed(1)}m`);
        }
      }
    }
  }

  const inner = terrain.inner;
  if (inner) {
    if (!Number.isFinite(inner.cellSize) || inner.cellSize <= 0) errors.push("inner terrain cell size must be positive and finite");
    if (!Number.isInteger(inner.cols) || inner.cols <= 0 || !Number.isInteger(inner.rows) || inner.rows <= 0) {
      errors.push("inner terrain dimensions must be positive integers");
    } else if (inner.heights.length !== inner.cols * inner.rows) {
      errors.push(`inner terrain height count ${inner.heights.length} does not match ${inner.cols} × ${inner.rows} nodes`);
    } else {
      let badHeights = 0;
      let minHeight = Infinity;
      let maxHeight = -Infinity;
      for (const height of inner.heights) {
        if (!Number.isFinite(height)) badHeights += 1;
        else {
          minHeight = Math.min(minHeight, height);
          maxHeight = Math.max(maxHeight, height);
        }
      }
      if (badHeights > 0) errors.push(`inner terrain has ${badHeights} non-finite height(s)`);
      if (minHeight < -100 || maxHeight > 100) errors.push("inner terrain elevation range is outside the expected ±100m origin-relative range");
      for (const [index, height] of inner.heights.entries()) {
        if (Number.isFinite(height) && Math.abs(height * 100 - Math.round(height * 100)) > 1e-4) {
          errors.push(`inner terrain height at index ${index} is not quantized to centimeters`);
          break;
        }
      }
    }

    const ratio = terrain.cellSize / inner.cellSize;
    if (!Number.isInteger(ratio) || ratio < 1) errors.push("inner terrain cell size must exactly divide the outer terrain cell size");
    const aligned = (value: number, origin: number, cell: number): boolean => Math.abs((value - origin) / cell - Math.round((value - origin) / cell)) < 1e-7;
    const innerEastX = inner.originX + (inner.cols - 1) * inner.cellSize;
    const innerNorthZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
    if (!aligned(inner.originX, terrain.originX, terrain.cellSize) || !aligned(inner.originZ, terrain.originZ, terrain.cellSize)) {
      errors.push("inner terrain origin is not aligned to the outer terrain lattice");
    }
    if (!aligned(innerEastX, terrain.originX, terrain.cellSize) || !aligned(innerNorthZ, terrain.originZ, terrain.cellSize)) {
      errors.push("inner terrain extent is not aligned to the outer terrain lattice");
    }
    if (!Number.isFinite(inner.blendMeters) || inner.blendMeters <= 0 || inner.blendMeters > 100) {
      errors.push("inner terrain blend width must be positive and no more than 100m");
    }
    if (inner.blendMeters * 2 >= Math.min(innerEastX - inner.originX, innerNorthZ - inner.originZ)) {
      errors.push("inner terrain blend width consumes the entire inner extent");
    }
    const outerEastX = terrain.originX + (terrain.cols - 1) * terrain.cellSize;
    const outerNorthZ = terrain.originZ + (terrain.rows - 1) * terrain.cellSize;
    if (inner.originX < terrain.originX || innerEastX > outerEastX || inner.originZ < terrain.originZ || innerNorthZ > outerNorthZ) {
      errors.push("inner terrain extent is not covered by the outer terrain grid");
    }

    const provenance = terrain.provenance;
    if (!provenance?.inner) {
      errors.push("inner terrain present without inner source provenance");
    } else {
      if (provenance.inner.sourceId !== "USGS_VA_Central_D24_OPR_DEM") errors.push("inner terrain provenance has an unexpected sourceId");
      if (provenance.inner.dataset !== "VA_Central_1_D24") errors.push("inner terrain provenance has an unexpected dataset");
      if (provenance.inner.horizontalCrs !== "EPSG:6346") errors.push("inner terrain provenance horizontal CRS must be EPSG:6346");
      if (provenance.inner.verticalCrs !== "EPSG:5703") errors.push("inner terrain provenance vertical CRS must be EPSG:5703");
      if (!provenance.inner.license.toLowerCase().includes("public domain")) errors.push("inner terrain provenance must record the public-domain license");
      if (!provenance.inner.tiles.some((tile) => tile.tile === "USGS_OPR_VA_Central_D24_17SQC190120.tif")) {
        errors.push("inner terrain provenance does not include the Rotunda-containing D24 tile");
      }
      if (!provenance.inner.acquisitionStart || !provenance.inner.acquisitionEnd || !provenance.inner.publicationDate) {
        errors.push("inner terrain provenance is missing acquisition or publication dates");
      }
    }
    if (!provenance?.verticalAlignment || !provenance.innerGrid) errors.push("inner terrain present without alignment and grid provenance");
  }
}

export function validateWorldSnapshot(world: WorldSnapshot, options: ValidateOptions = {}): string[] {
  const errors: string[] = [];
  if (world.schemaVersion !== 2) errors.push("schemaVersion must be 2");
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

  validateTerrain(world, errors, options);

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
