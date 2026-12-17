import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { ChunkBuilder } from "../src/game/world/chunks";
import { MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS, pushBuilding } from "../src/game/world/buildings";
import {
  MEASURED_FLAT_ROOF_OUTER_ORIGIN_ELEVATION_NAVD88,
  MEASURED_FLAT_ROOF_PLANE_BUILDING_IDS,
  measuredFlatRoofPlaneAbsoluteZNavd88,
  measuredFlatRoofPlaneFor,
} from "../src/game/world/measured-flat-roof-planes";
import type { BuildingRoofOutcome } from "../src/game/world/roof-skeleton";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

function building(id: string): WorldBuilding {
  const value = world.buildings.find((candidate) => candidate.id === id);
  if (!value) throw new Error(`missing ${id}`);
  return value;
}

function pushOne(id: string) {
  const chunks = new ChunkBuilder();
  const outcomes: BuildingRoofOutcome[] = [];
  pushBuilding(chunks, building(id), undefined, terrain, (outcome) => outcomes.push(outcome));
  return { chunks, outcomes };
}

function rendererPlaneY(id: string, x: number, z: number): number {
  return measuredFlatRoofPlaneAbsoluteZNavd88(id, x, z) - MEASURED_FLAT_ROOF_OUTER_ORIGIN_ELEVATION_NAVD88;
}

function solidRows(chunks: ChunkBuilder) {
  const rows: { x: number; y: number; z: number; normalY: number }[] = [];
  let triangleCount = 0;
  for (const snapshot of chunks.snapshotSinks()) {
    if (snapshot.slot !== "solid") continue;
    triangleCount += snapshot.sink.triangleCount;
    for (let vertex = 0; vertex < snapshot.sink.positions.length; vertex += 3) {
      rows.push({
        x: snapshot.sink.positions[vertex]!,
        y: snapshot.sink.positions[vertex + 1]!,
        z: snapshot.sink.positions[vertex + 2]!,
        normalY: snapshot.sink.normals[vertex + 1]!,
      });
    }
  }
  return { rows, triangleCount };
}

describe("R5FLATPAIR1 measured simple flat-roof pair", () => {
  it("binds exactly the two contracted building ids and measured plane rows", () => {
    expect(MEASURED_FLAT_ROOF_PLANE_BUILDING_IDS).toEqual(["w344842944", "w1290085121"]);
    expect(measuredFlatRoofPlaneFor("w344842944")).toMatchObject({
      contractId: "r5claudelibraryroof1",
      centroidEasting: 719309.4554,
      centroidNorthing: 4212327.35819,
      z0AtMeasuredCentroidNavd88: 156.407123,
      dzPerUtmEasting: 0.00029325,
      dzPerUtmNorthing: 0.0000009,
      tiltDegrees: 0.0168,
      rmseMeters: 0.06733,
      interiorCoverageWithin05m: 0.9969,
    });
    expect(measuredFlatRoofPlaneFor("w1290085121")).toMatchObject({
      contractId: "r5w1290085121roof1",
      centroidEasting: 718579.46287,
      centroidNorthing: 4212019.67673,
      z0AtMeasuredCentroidNavd88: 173.618089,
      dzPerUtmEasting: -0.00090965,
      dzPerUtmNorthing: -0.00126393,
      tiltDegrees: 0.0892,
      rmseMeters: 0.04919,
      interiorCoverageWithin05m: 0.9832,
    });
  });

  it("reproduces representative contracted absolute edge heights through the production coordinate chain", () => {
    const claude = building("w344842944").footprint;
    expect(measuredFlatRoofPlaneAbsoluteZNavd88("w344842944", claude[0]![0]!, claude[0]![1]!)).toBeCloseTo(156.412, 3);
    expect(measuredFlatRoofPlaneAbsoluteZNavd88("w344842944", claude[1]![0]!, claude[1]![1]!)).toBeCloseTo(156.4133, 3);
    expect(measuredFlatRoofPlaneAbsoluteZNavd88("w344842944", claude[24]![0]!, claude[24]![1]!)).toBeCloseTo(156.4031, 3);

    const unnamed = building("w1290085121").footprint;
    expect(measuredFlatRoofPlaneAbsoluteZNavd88("w1290085121", unnamed[0]![0]!, unnamed[0]![1]!)).toBeCloseTo(173.6036, 3);
    expect(measuredFlatRoofPlaneAbsoluteZNavd88("w1290085121", unnamed[5]![0]!, unnamed[5]![1]!)).toBeCloseTo(173.5933, 3);
    expect(measuredFlatRoofPlaneAbsoluteZNavd88("w1290085121", unnamed[18]![0]!, unnamed[18]![1]!)).toBeCloseTo(173.6297, 3);
  });

  it.each([
    { id: "w344842944", vertexCount: 34, capVertices: 96 },
    { id: "w1290085121", vertexCount: 19, capVertices: 51 },
  ])("emits a sloped measured cap and exact walltop for $id without pitched solver ownership", ({ id, vertexCount, capVertices }) => {
    const target = building(id);
    expect(target.footprint).toHaveLength(vertexCount);
    const { chunks, outcomes } = pushOne(id);
    expect(outcomes, `${id} must not enter straight-skeleton or legacy pitched emission`).toEqual([]);
    const { rows } = solidRows(chunks);

    const capRows = rows.filter((row) => row.normalY > 0.95 && Math.abs(row.y - rendererPlaneY(id, row.x, row.z)) < 1e-5);
    expect(capRows).toHaveLength(capVertices);
    const capKeys = new Set(capRows.map((row) => `${row.x.toFixed(4)},${row.z.toFixed(4)}`));
    for (const point of target.footprint) {
      expect(capKeys.has(`${point[0]!.toFixed(4)},${point[1]!.toFixed(4)}`), `cap preserves shell vertex ${point}`).toBe(true);
    }

    const horizontalWallRowsAtPlane = rows.filter((row) => Math.abs(row.normalY) < 0.1 && Math.abs(row.y - rendererPlaneY(id, row.x, row.z)) < 1e-5);
    expect(horizontalWallRowsAtPlane.length).toBeGreaterThanOrEqual(vertexCount * 3);
    const maximumAbovePlane = Math.max(...rows.map((row) => row.y - rendererPlaneY(id, row.x, row.z)));
    expect(maximumAbovePlane, "no walltop, coping, parapet, vent, equipment, or pitched remnant may rise above the measured plane").toBeLessThanOrEqual(1e-5);
  });

  it("keeps the scalar flat override pair and packed negative controls outside this regeometry lane", () => {
    expect(MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).toEqual(["w44528308", "w44528604"]);
    expect(measuredFlatRoofPlaneFor("w44528308")).toBeUndefined();
    expect(measuredFlatRoofPlaneFor("w44528604")).toBeUndefined();
    expect(measuredFlatRoofPlaneFor("w44528331")).toBeUndefined();
    expect(measuredFlatRoofPlaneFor("w44528219")).toBeUndefined();

    for (const id of ["w44528331", "w44528219"]) {
      const { chunks } = pushOne(id);
      const { rows } = solidRows(chunks);
      expect(rows.some((row) => row.normalY > 0.05 && row.normalY < 0.95), `${id} keeps pitched negative-control geometry`).toBe(true);
    }
  });
});
