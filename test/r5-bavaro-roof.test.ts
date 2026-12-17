import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { ChunkBuilder } from "../src/game/world/chunks";
import {
  MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS,
  pushBuilding,
} from "../src/game/world/buildings";
import { resolveBuildingHeight } from "../src/game/world/massing";
import {
  MEASURED_BUILDING_HEIGHT_BY_ID,
  type MeasuredBuildingHeightEvidence,
} from "../src/game/world/measured-building-evidence";
import {
  R5_BAVARO_EXACT_IMPLEMENTATION_ROWS,
  R5_BAVARO_MEASURED_HEIGHT_BUILDING_IDS,
  selectMeasuredBuildingEvidence,
} from "../scripts/lib/measured-building-evidence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { ensureCCW, simplifyRing } from "../src/game/world/geo";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { BRICK, ROOF_SLATE } from "../src/game/materials/palette";
import { colorRGB } from "../src/game/render/merge";
import type { BuildingRoofOutcome } from "../src/game/world/roof-skeleton";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";

const TARGET_ID = "w240441117";
const ADJACENT_NEGATIVE_CONTROL_ID = "w341556544";
const CLAUDE_MOORE_NURSING_NEGATIVE_CONTROL_ID = "w240403215";
// Validation-only datum constant from the packed production terrain probe. The
// implementation itself stores only local height above the live recomputed pad.
const PRODUCTION_OUTER_ORIGIN_ELEVATION_NAVD88 = 174.90011596679688;

const CONTRACT_ROW: MeasuredBuildingHeightEvidence = {
  buildingId: TARGET_ID,
  heightMeters: 17.2,
  target: "peak",
  confidence: 100,
  measuredRoofMeters: 21.73,
  measuredPeakMeters: 22.72,
  proceduralRiseMeters: 5.5,
  compactnessMeters: 4.5,
};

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

interface ColoredTriangle {
  positions: readonly [number, number, number][];
}

function exactColorTriangles(chunks: ChunkBuilder, hex: number): ColoredTriangle[] {
  const expected = colorRGB(hex);
  const triangles: ColoredTriangle[] = [];
  for (const snapshot of chunks.snapshotSinks()) {
    if (snapshot.slot !== "solid") continue;
    for (let triangle = 0; triangle < snapshot.sink.triangleCount; triangle += 1) {
      const positions: [number, number, number][] = [];
      let exact = true;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const offset = triangle * 9 + vertex * 3;
        for (let channel = 0; channel < 3; channel += 1) {
          if (Math.abs((snapshot.sink.colors[offset + channel] ?? 0) - expected[channel]!) > 1e-6) exact = false;
        }
        positions.push([
          snapshot.sink.positions[offset]!,
          snapshot.sink.positions[offset + 1]!,
          snapshot.sink.positions[offset + 2]!,
        ]);
      }
      if (exact) triangles.push({ positions });
    }
  }
  return triangles;
}

describe("R5BAVAROROOF1 measured Bavaro scalar/gable correction", () => {
  it("contains the binding direct-LAZ evidence row verbatim and regenerates it as an exact implementation row", () => {
    expect(R5_BAVARO_MEASURED_HEIGHT_BUILDING_IDS).toEqual([TARGET_ID]);
    expect(R5_BAVARO_EXACT_IMPLEMENTATION_ROWS[TARGET_ID]).toEqual(CONTRACT_ROW);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get(TARGET_ID)).toEqual(CONTRACT_ROW);
    expect(resolveBuildingHeight(building(TARGET_ID))).toBeCloseTo(17.2, 6);

    const artifactWorld = emptyWorldSnapshot();
    artifactWorld.buildings.push(building(TARGET_ID));
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [{
        id: TARGET_ID,
        kind: "academic",
        roof: "hipped",
        packedHeightMeters: 15.1,
        status: "measured",
        sampleCount: 300,
        validFraction: 1,
        negativeFraction: 0,
        // The two-tile scalar pipeline row is allowed to be degraded/inflated;
        // the direct-LAZ contract row is the exact binding implementation row.
        confidence: 97,
        quantiles: { q10: 17, q50: 20, q98: 21.5 },
        estimatedHeights: { roofMeters: 20.5, peakMeters: 23 },
        recommendation: { kind: "use-measured" },
      }],
    }, artifactWorld);
    expect(selection.entries).toEqual([CONTRACT_ROW]);
  });

  it("keeps worldpack input and exact negative controls outside the targeted emission override", () => {
    expect(MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).toEqual([TARGET_ID]);
    expect(building(TARGET_ID).roof).toBe("hipped");
    expect(building(TARGET_ID).height).toBeCloseTo(15.1, 6);
    for (const id of [ADJACENT_NEGATIVE_CONTROL_ID, CLAUDE_MOORE_NURSING_NEGATIVE_CONTROL_ID]) {
      expect(MEASURED_BUILDING_HEIGHT_BY_ID.has(id), id).toBe(false);
      expect((MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS as readonly string[]).includes(id), id).toBe(false);
    }
    expect(building(ADJACENT_NEGATIVE_CONTROL_ID).roof).toBe("flat");
    expect(building(CLAUDE_MOORE_NURSING_NEGATIVE_CONTROL_ID).roof).toBe("hipped");
  });

  it("uses the contracted four-edge shell and reports measured gabled simple emission rather than a hip skeleton fallback", () => {
    const ring = ensureCCW(building(TARGET_ID).footprint);
    expect(simplifyRing(ring, 0.5)).toHaveLength(4);
    const { outcomes } = pushOne(TARGET_ID);
    expect(outcomes).toEqual([{
      roof: "gabled",
      method: "legacy-simple",
      holeCount: 0,
      holesPreserved: false,
      skeletonAttempts: 0,
      triangles: 12,
      pitch: 0,
      rise: 5.5,
      maxDistance: 0,
      measuredEvidence: true,
    }]);
  });

  it("places the representative ridge 22.7m above the live recomputed production pad", () => {
    const ring = ensureCCW(building(TARGET_ID).footprint);
    const pad = measureTerrainPad(terrain, ring);
    expect(pad.base).toBeCloseTo(-11.967, 6);
    const representativeRidgeY = pad.base + CONTRACT_ROW.heightMeters + CONTRACT_ROW.proceduralRiseMeters;
    expect(CONTRACT_ROW.heightMeters + CONTRACT_ROW.proceduralRiseMeters).toBeCloseTo(22.7, 6);
    expect(representativeRidgeY).toBeCloseTo(10.733, 5);
    const ridgeNavd88 = PRODUCTION_OUTER_ORIGIN_ELEVATION_NAVD88 + representativeRidgeY;
    expect(ridgeNavd88).toBeCloseTo(185.6331159667969, 6);
    expect(Math.abs(ridgeNavd88 - 185.65)).toBeLessThanOrEqual(0.025);

    const { chunks } = pushOne(TARGET_ID);
    let ridgeVertices = 0;
    for (const snapshot of chunks.snapshotSinks()) {
      if (snapshot.slot !== "solid") continue;
      for (let vertex = 0; vertex < snapshot.sink.positions.length; vertex += 3) {
        if (Math.abs(snapshot.sink.positions[vertex + 1]! - representativeRidgeY) < 1e-4) ridgeVertices += 1;
      }
    }
    expect(ridgeVertices).toBeGreaterThanOrEqual(4);
  });

  it("emits two brick end-gable triangles and four slate roof-plane triangles, not six hip planes", () => {
    const ring = ensureCCW(building(TARGET_ID).footprint);
    const pad = measureTerrainPad(terrain, ring);
    const ridgeY = pad.base + 22.7;
    const { chunks } = pushOne(TARGET_ID);
    const slateTriangles = exactColorTriangles(chunks, ROOF_SLATE);
    const brickTriangles = exactColorTriangles(chunks, BRICK);

    expect(slateTriangles).toHaveLength(4);
    for (const triangle of slateTriangles) {
      expect(triangle.positions.some(([, y]) => Math.abs(y - ridgeY) < 1e-4)).toBe(true);
    }

    expect(brickTriangles).toHaveLength(2);
    const shellCentroid = ring.reduce((acc, point) => ({ x: acc.x + point[0] / ring.length, z: acc.z + point[1] / ring.length }), { x: 0, z: 0 });
    for (const triangle of brickTriangles) {
      const ridgeVertices = triangle.positions.filter(([, y]) => Math.abs(y - ridgeY) < 1e-4);
      expect(ridgeVertices).toHaveLength(1);
      const baseYs = triangle.positions.filter(([, y]) => Math.abs(y - ridgeY) >= 1e-4).map(([, y]) => y);
      expect(baseYs).toHaveLength(2);
      expect(Math.abs(baseYs[0]! - baseYs[1]!)).toBeLessThan(1e-6);

      // The visual contract requires the end-gable surfaces themselves to be
      // visible from outside. The ordinary legacy gable winding faces inward;
      // this targeted override reverses only these two triangles, so their
      // horizontal winding normals must point away from the shell centroid.
      const [a, b, c] = triangle.positions;
      if (!a || !b || !c) throw new Error("expected exactly three end-gable vertices");
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const uz = b[2] - a[2];
      const vx = c[0] - a[0];
      const vy = c[1] - a[1];
      const vz = c[2] - a[2];
      const normalX = uy * vz - uz * vy;
      const normalZ = ux * vy - uy * vx;
      const centroidX = (a[0] + b[0] + c[0]) / 3;
      const centroidZ = (a[2] + b[2] + c[2]) / 3;
      expect(normalX * (centroidX - shellCentroid.x) + normalZ * (centroidZ - shellCentroid.z)).toBeGreaterThan(0);
    }
  });
});
