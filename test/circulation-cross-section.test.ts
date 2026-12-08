import { readFileSync } from "node:fs";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { compilePinnedCirculationV2 } from "../scripts/lib/circulation-construction";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB, createSink } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  circulationPointAtLateral,
  circulationSurfacePatches,
  clipPolylineOutsideChainage,
  collectCirculationCrossSections,
  sampleCirculationProfile,
  type CirculationSliceModel,
} from "../src/game/world/circulation-cross-section";
import { pushCirculationCrossSectionTo } from "../src/game/world/circulation-cross-section-render";
import { CONCRETE, PARKING, ROAD_EDGE } from "../src/game/materials/palette";
import { CROSSWALK_PAINT } from "../src/game/world/hardscape";
import { buildTerrain } from "../src/game/world/terrain";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const SOURCE_LINE_IDS = ["w19779492", "w932009535", "w932009532"] as const;

function sourceLines(): WorldLine[] {
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  return SOURCE_LINE_IDS.map((id) => {
    const line = world.lines.find((candidate) => candidate.id === id);
    if (!line) throw new Error(`production world is missing ${id}`);
    return JSON.parse(JSON.stringify(line)) as WorldLine;
  });
}

async function circulationFixtureWorld(): Promise<WorldSnapshot> {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -340, minZ: -210, maxX: -100, maxZ: -50 };
  world.lines.push(...sourceLines());
  world.circulation = await compilePinnedCirculationV2(process.cwd());
  world.stats.lineCount = world.lines.length;
  return world;
}

function onlySlice(world: WorldSnapshot): CirculationSliceModel {
  const slices = collectCirculationCrossSections(world);
  expect(slices).toHaveLength(1);
  return slices[0]!;
}

function colorPresent(colors: number[], hex: number, tolerance = 0.002): boolean {
  const [r, g, b] = colorRGB(hex);
  for (let index = 0; index < colors.length; index += 3) {
    if (Math.abs(colors[index]! - r) < tolerance && Math.abs(colors[index + 1]! - g) < tolerance && Math.abs(colors[index + 2]! - b) < tolerance) return true;
  }
  return false;
}

function positionsForColor(positions: number[], colors: number[], hex: number, tolerance = 0.002): number[][] {
  const [r, g, b] = colorRGB(hex);
  const vertices: number[][] = [];
  for (let index = 0; index < colors.length; index += 3) {
    if (Math.abs(colors[index]! - r) < tolerance && Math.abs(colors[index + 1]! - g) < tolerance && Math.abs(colors[index + 2]! - b) < tolerance) {
      vertices.push([positions[index]!, positions[index + 1]!, positions[index + 2]!]);
    }
  }
  return vertices;
}

describe("circulation cross-section model", () => {
  let world: WorldSnapshot;

  beforeAll(async () => {
    world = await circulationFixtureWorld();
  });

  it("uses measured sidewalks only where supported and omits unsupported left evidence honestly", () => {
    const slice = onlySlice(world);
    const profile = sampleCirculationProfile(slice, 60);

    expect(profile.detailFactor).toBe(1);
    expect(profile.leftEdgeOffset + profile.rightEdgeOffset).toBeCloseTo(6.66, 2);
    expect(profile.rightSidewalkWidth).toBeGreaterThan(1.2);
    expect(profile.rightSidewalkWidth).toBeLessThan(1.6);
    expect(profile.outerLeftOffset - profile.leftEdgeOffset).toBeCloseTo(profile.curbTopWidth, 5);
    expect(profile.outerRightOffset).toBeCloseTo(profile.rightEdgeOffset + profile.curbTopWidth + profile.rightSidewalkWidth, 5);

    const geometricLeftStations = slice.assembly.stations.filter((station) => station.sides.left?.sidewalk?.widthMeters?.use === "geometry");
    expect(geometricLeftStations.map((station) => station.chainageMeters)).toEqual([190, 195]);
    for (const station of slice.assembly.stations.filter((station) => station.chainageMeters < 190)) {
      expect(station.sides.left?.sidewalk?.regularization).toBe("omitted-insufficient-evidence");
      expect(station.sides.left?.sidewalk?.widthMeters?.use).not.toBe("geometry");
    }
    for (const station of geometricLeftStations) {
      expect(station.sides.left?.sidewalk?.regularization).toBe("curb-aligned-solver-constraint");
      expect(station.sides.left?.sidewalk?.widthMeters?.valueMeters).toBeCloseTo(2.07, 2);
    }
  });

  it("blends construction detail in over the authored three-meter legacy transition", () => {
    const slice = onlySlice(world);
    const start = sampleCirculationProfile(slice, slice.startChainage);
    const blended = sampleCirculationProfile(slice, slice.startChainage + slice.template.legacyBlendLengthMeters);
    const end = sampleCirculationProfile(slice, slice.endChainage);

    expect(start.detailFactor).toBe(0);
    expect(start.leftEdgeOffset).toBeCloseTo(slice.line.width / 2, 5);
    expect(start.rightEdgeOffset).toBeCloseTo(slice.line.width / 2, 5);
    expect(start.gutterWidth).toBe(0);
    expect(start.curbReveal).toBe(0);
    expect(start.rightSidewalkWidth).toBe(0);
    expect(blended.detailFactor).toBe(1);
    expect(end.detailFactor).toBe(0);
  });

  it("clips only the active measured replacement chainage out of the legacy road ribbon", () => {
    const slice = onlySlice(world);
    const runs = clipPolylineOutsideChainage(slice.line.points, slice.startChainage, slice.endChainage);
    const lengthOf = (points: readonly (readonly [number, number])[]): number => {
      let length = 0;
      for (let index = 0; index < points.length - 1; index += 1) {
        length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
      }
      return length;
    };

    expect(runs).toHaveLength(2);
    expect(lengthOf(runs[0]!)).toBeCloseTo(45, 5);
    expect(lengthOf(runs[1]!)).toBeCloseTo(27.711, 2);
  });

  it("keeps crossing widths diagnostic-or-styling-only and preserves mismatch diagnostics", () => {
    const slice = onlySlice(world);
    expect(slice.assembly.crossings.map((crossing) => crossing.visualWidthMeters.use)).toEqual(["styling", "styling"]);
    expect(slice.assembly.crossings.map((crossing) => crossing.visualWidthMeters.valueMeters)).toEqual([2, 2]);
    expect(slice.assembly.diagnostics.crossingWidthChecks).toEqual([
      {
        crossingLineId: "w932009535",
        roadChainageMeters: 54.656,
        polygonWidthMeters: 6.814,
        observedSpanMeters: 6.622,
        signedErrorMeters: -0.192,
      },
      {
        crossingLineId: "w932009532",
        roadChainageMeters: 109.254,
        polygonWidthMeters: 7.155,
        observedSpanMeters: 7.731,
        signedErrorMeters: 0.576,
      },
    ]);
    expect(slice.assembly.diagnostics.sidewalkOverlapOrGapDiagnostics.join(" ")).toContain("not positionally validated");
    expect(circulationSurfacePatches(slice).every((patch) => !patch.id.includes("w932009"))).toBe(true);
  });
});

describe("circulation cross-section rendering", () => {
  let world: WorldSnapshot;

  beforeAll(async () => {
    world = await circulationFixtureWorld();
  });

  it("emits bounded deterministic curb, gutter, sidewalk, and crossing geometry", () => {
    const slice = onlySlice(world);
    const first = createSink();
    const second = createSink();
    const firstCost = pushCirculationCrossSectionTo(slice, () => first);
    const secondCost = pushCirculationCrossSectionTo(slice, () => second);

    expect(firstCost).toEqual(secondCost);
    expect(first).toEqual(second);
    expect(firstCost.triangles).toBeGreaterThan(1200);
    expect(firstCost.triangles).toBeLessThan(2600);
    expect(firstCost.drawCalls).toBe(0);
    expect(first.positions.every(Number.isFinite)).toBe(true);
    expect(colorPresent(first.colors, ROAD_EDGE)).toBe(true);
    expect(colorPresent(first.colors, CONCRETE)).toBe(true);
    expect(colorPresent(first.colors, 0x716e66)).toBe(true);
    expect(colorPresent(first.colors, CROSSWALK_PAINT)).toBe(true);

    const ys = first.positions.filter((_, index) => index % 3 === 1);
    expect(Math.min(...ys)).toBeLessThan(0.07);
    expect(Math.max(...ys)).toBeGreaterThan(0.23);
    expect(ys.some((y) => Math.abs(y - 0.118) < 0.0001)).toBe(true);
  });

  it("conforms crossing plates and paint to the measured gutter instead of floating a horizontal overlay", () => {
    const slice = onlySlice(world);
    const sink = createSink();
    pushCirculationCrossSectionTo(slice, () => sink);
    const plateVertices = positionsForColor(sink.positions, sink.colors, PARKING, 0.0005);
    expect(plateVertices.length).toBeGreaterThan(8);
    const plateYs = plateVertices.map((vertex) => vertex[1]!);
    expect(Math.max(...plateYs) - Math.min(...plateYs)).toBeGreaterThan(0.012);

    const paintVertices = positionsForColor(sink.positions, sink.colors, CROSSWALK_PAINT, 0.0005);
    expect(paintVertices.length).toBeGreaterThan(12);
    const ys = paintVertices.map((vertex) => vertex[1]!);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.012);
    expect(Math.min(...ys)).toBeLessThan(0.105);
    expect(ys.every((y) => Math.abs(y - 0.116) > 1e-7)).toBe(true);
  });

  it("exposes evidence diagnostics and bounded cost on the terrain build artifact", async () => {
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(1024);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const diagnostics = terrain.group.userData.circulationCrossSections as Array<Record<string, unknown>>;

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.id).toBe("circ/w19779492/000045-000195");
    expect(diagnostics[0]?.crossingWidthChecks).toEqual(world.circulation?.assemblies[0]?.diagnostics.crossingWidthChecks);
    expect(diagnostics[0]?.sidewalkOverlapOrGapDiagnostics).toEqual(world.circulation?.assemblies[0]?.diagnostics.sidewalkOverlapOrGapDiagnostics);
    expect(diagnostics[0]?.insufficientReasons).toEqual(expect.arrayContaining(["vertical-profile-unmeasured", "sidewalk-position-unvalidated"]));
    expect(diagnostics[0]?.triangles).toBeGreaterThan(250);
    expect(diagnostics[0]?.drawCalls).toBe(0);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });
});

describe("circulation cross-section collision", () => {
  let world: WorldSnapshot;

  beforeAll(async () => {
    world = await circulationFixtureWorld();
  });

  function pointAt(slice: CirculationSliceModel, chainage: number, lateral: number): readonly [number, number] {
    return circulationPointAtLateral(sampleCirculationProfile(slice, chainage), lateral);
  }

  it("makes the measured road, gutter, curb top, and right sidewalk walkable at their constructed heights", () => {
    const slice = onlySlice(world);
    const collision = createCollisionSystem(world);
    const profile = sampleCirculationProfile(slice, 60);
    const probe = (lateral: number): number => {
      const [x, z] = pointAt(slice, 60, lateral);
      return collision.raycastDown(x, z, 3) ?? -Infinity;
    };

    expect(probe(0)).toBeCloseTo(0.093, 3);
    expect(probe(-profile.rightEdgeOffset + 0.2)).toBeCloseTo(0.093 - 0.03 * (1 - 0.2 / 0.45), 3);
    expect(probe(-profile.rightEdgeOffset - profile.curbTopWidth / 2)).toBeCloseTo(0.243, 3);
    expect(probe(-profile.rightEdgeOffset - profile.curbTopWidth - 0.45)).toBeCloseTo(0.243, 3);
    expect(probe(profile.leftEdgeOffset + profile.curbTopWidth / 2)).toBeCloseTo(0.243, 3);
    expect(probe(profile.leftEdgeOffset + profile.curbTopWidth + 0.35)).toBe(0);
    collision.dispose();
  });

  it("opens curb collision only at the evidence-supported lowered ramp endpoint", () => {
    const slice = onlySlice(world);
    const collision = createCollisionSystem(world);
    const profileAt = (chainage: number) => sampleCirculationProfile(slice, chainage);
    const hitsAt = (chainage: number, side: "left" | "right"): string[] => {
      const profile = profileAt(chainage);
      const lateral = side === "left" ? profile.leftEdgeOffset : -profile.rightEdgeOffset;
      const [x, z] = pointAt(slice, chainage, lateral);
      return collision.resolveCircle(x, z, 0.11, 0.093).map((hit) => hit.id);
    };

    expect(hitsAt(100, "right").some((id) => id.includes("right-curb"))).toBe(true);
    expect(hitsAt(54.656, "right").some((id) => id.includes("right-curb"))).toBe(true);
    expect(hitsAt(109.254, "right").some((id) => id.includes("right-curb"))).toBe(false);
    expect(hitsAt(109.254, "left").some((id) => id.includes("left-curb"))).toBe(true);
    collision.dispose();
  });

  it("lowers the supported right ramp surface without inventing a ramp at the raised left endpoint", () => {
    const slice = onlySlice(world);
    const collision = createCollisionSystem(world);
    const profile = sampleCirculationProfile(slice, 109.254);
    const heightAtLateral = (lateral: number): number => {
      const [x, z] = pointAt(slice, 109.254, lateral);
      return collision.raycastDown(x, z, 3) ?? -Infinity;
    };

    const rightRampCurb = heightAtLateral(-profile.rightEdgeOffset - profile.curbTopWidth / 2);
    const leftRaisedCurb = heightAtLateral(profile.leftEdgeOffset + profile.curbTopWidth / 2);
    expect(rightRampCurb).toBeLessThan(0.12);
    expect(rightRampCurb).toBeGreaterThan(0.06);
    expect(leftRaisedCurb).toBeCloseTo(0.243, 3);
    collision.dispose();
  });
});
