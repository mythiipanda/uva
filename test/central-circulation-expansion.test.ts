import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compilePinnedCirculationV2 } from "../scripts/lib/circulation-construction";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createCollisionSystem } from "../src/game/world/collision";
import { colorRGB, createSink } from "../src/game/render/merge";
import { pushCirculationCrossSectionTo } from "../src/game/world/circulation-cross-section-render";
import { CROSSWALK_PAINT } from "../src/game/world/hardscape";
import {
  chainagePointAt,
  circulationPointAtLateral,
  clipPolylineOutsideChainage,
  collectCirculationCrossSections,
  projectToCirculationSlice,
  sampleCirculationProfile,
  sampleCirculationSurface,
  type CirculationSliceModel,
} from "../src/game/world/circulation-cross-section";
import { CIRCULATION_RUNTIME_ACTIVATIONS } from "../src/game/world/circulation-runtime-activation";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const TARGET_LINE_IDS = ["w19779352", "w19780202"] as const;

async function centralFixture(): Promise<WorldSnapshot> {
  const production = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  const world = emptyWorldSnapshot();
  world.schemaVersion = 3;
  world.bounds = production.bounds;
  world.lines.push(...TARGET_LINE_IDS.map((id) => {
    const line = production.lines.find((candidate) => candidate.id === id);
    if (!line) throw new Error(`production world is missing ${id}`);
    return JSON.parse(JSON.stringify(line)) as WorldLine;
  }));
  world.circulation = await compilePinnedCirculationV2(process.cwd());
  return world;
}

function slice(world: WorldSnapshot, lineId: string): CirculationSliceModel {
  const result = collectCirculationCrossSections(world).find((candidate) => candidate.line.id === lineId);
  expect(result, `missing active slice ${lineId}`).toBeDefined();
  return result!;
}

function pointAt(model: CirculationSliceModel, chainage: number, lateral: number): readonly [number, number] {
  return circulationPointAtLateral(sampleCirculationProfile(model, chainage), lateral);
}

function lineLength(points: readonly (readonly [number, number])[]): number {
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
  }
  return length;
}

describe("central Hospital Drive and University Avenue circulation expansion", () => {
  it("admits exactly the pinned measured midblock intervals with honest sidewalk evidence and residual rejections", async () => {
    const circulation = await compilePinnedCirculationV2(process.cwd());
    expect(Buffer.byteLength(JSON.stringify(circulation), "utf8")).toBeLessThanOrEqual(256 * 1024);
    expect(circulation.assemblies.map((assembly) => [assembly.roadLineId, assembly.chainageStartMeters, assembly.chainageEndMeters])).toEqual([
      ["w19779492", 45, 195],
      ["w19779352", 0, 115],
      ["w19780202", 35, 175],
      ["w135994164", 45, 165],
      ["w259324940", 35, 75],
      ["w341713427", 35, 105],
    ]);

    const hospital = circulation.assemblies.find((assembly) => assembly.roadLineId === "w19779352")!;
    expect(hospital.admission?.sampleKeys).toEqual(Array.from({ length: 12 }, (_, index) => `w19779352/c${String(index * 10000).padStart(8, "0")}`));
    expect(hospital.crossings.map((crossing) => crossing.lineId)).toEqual(["w339395931"]);
    expect(hospital.crossings[0]?.endpoints.map((endpoint) => [endpoint.curbRampObservation, endpoint.treatment])).toEqual([
      ["supported", "geometric-lowered-or-flush-ramp"],
      ["supported", "geometric-lowered-or-flush-ramp"],
    ]);
    for (const station of hospital.stations.filter((candidate) => candidate.stationKind === "evidence")) {
      expect(station.carriageway.intersectionContext).toBe(false);
      expect(station.carriageway.widthStatus).toBe("authoritative-polygon");
      expect(station.sides.right?.sidewalk?.widthMeters?.use).toBe("geometry");
      const rightProvenance = hospital.provenance[station.sides.right!.sidewalk!.widthMeters!.provenanceRef!];
      expect([rightProvenance?.confidence, rightProvenance?.level]).toEqual(["measured", "high"]);
      if (station.chainageMeters >= 20) {
        expect(station.sides.left?.sidewalk?.regularization).toBe("omitted-insufficient-evidence");
        expect(station.sides.left?.sidewalk?.widthMeters?.use).not.toBe("geometry");
      }
    }
    expect(circulation.rejectedCorridors.filter((corridor) => corridor.roadLineId === "w19779352").map((corridor) => [
      corridor.id,
      corridor.chainageStartMeters,
      corridor.chainageEndMeters,
      corridor.reasons,
    ])).toEqual([["reject/w19779352/000115-000142.055", 115, 142.055, ["intersection-context"]]]);

    const university = circulation.assemblies.find((assembly) => assembly.roadLineId === "w19780202")!;
    expect(university.admission?.sampleKeys).toEqual(Array.from({ length: 14 }, (_, index) => `w19780202/c${String((index + 4) * 10000).padStart(8, "0")}`));
    expect(university.crossings).toEqual([]);
    for (const station of university.stations.filter((candidate) => candidate.stationKind === "evidence")) {
      expect(station.carriageway.intersectionContext).toBe(false);
      for (const side of ["left", "right"] as const) {
        const width = station.sides[side]?.sidewalk?.widthMeters;
        expect(width?.use).toBe("geometry");
        const provenance = university.provenance[width!.provenanceRef!];
        expect([provenance?.confidence, provenance?.level]).toEqual(["measured", "high"]);
      }
    }
    expect(circulation.rejectedCorridors.filter((corridor) => corridor.roadLineId === "w19780202").map((corridor) => [
      corridor.id,
      corridor.chainageStartMeters,
      corridor.chainageEndMeters,
      corridor.reasons,
    ])).toEqual([
      ["reject/w19780202/000000-000035", 0, 35, ["intersection-context"]],
      ["reject/w19780202/000175-000206.922", 175, 206.922, ["intersection-context"]],
    ]);

    expect(circulation.assemblies.some((assembly) => assembly.roadLineId.startsWith("w142531625") || assembly.roadLineId.startsWith("w199523324"))).toBe(false);
    for (const assembly of circulation.assemblies) {
      expect(assembly.insufficientReasons).toEqual(expect.arrayContaining(["vertical-profile-unmeasured", "curb-checkpoint-fail"]));
    }
  });

  it("activates 565 measured meters while keeping w341713427 compiled-only and inactive", async () => {
    const world = await centralFixture();
    const slices = collectCirculationCrossSections(world);
    expect(slices.map((candidate) => [candidate.line.id, candidate.startChainage, candidate.endChainage])).toEqual([
      ["w19779352", 0, 115],
      ["w19780202", 35, 175],
    ]);
    expect(CIRCULATION_RUNTIME_ACTIVATIONS.some((activation) => activation.roadLineId === "w341713427")).toBe(false);
    expect(world.circulation!.assemblies.some((assembly) => assembly.roadLineId === "w341713427")).toBe(true);
    const activeChainage = CIRCULATION_RUNTIME_ACTIVATIONS.reduce((sum, activation) => sum + activation.chainageEndMeters - activation.chainageStartMeters, 0);
    expect(activeChainage).toBe(565);
  });

  it("constructs Hospital carriageway, depressed gutters, curb faces/tops, measured right sidewalk, and omits unsupported left sidewalk", async () => {
    const world = await centralFixture();
    const hospital = slice(world, "w19779352");
    const profile = sampleCirculationProfile(hospital, 60);
    expect(profile.detailFactor).toBe(1);
    expect(profile.leftEdgeOffset + profile.rightEdgeOffset).toBeCloseTo(9.81, 2);
    expect(profile.leftSidewalkWidth).toBe(0);
    expect(profile.rightSidewalkWidth).toBeCloseTo(2.69, 2);

    expect(sampleCirculationSurface(hospital, 60, 0)?.surfaceKind).toBe("carriageway");
    expect(sampleCirculationSurface(hospital, 60, -profile.rightEdgeOffset + profile.gutterWidth * 0.5)?.surfaceKind).toBe("gutter");
    expect(sampleCirculationSurface(hospital, 60, profile.leftEdgeOffset - profile.gutterWidth * 0.5)?.surfaceKind).toBe("gutter");
    expect(sampleCirculationSurface(hospital, 60, -profile.rightEdgeOffset + profile.gutterWidth * 0.5)!.heightOffset).toBeLessThan(0.093);
    for (const side of ["left", "right"] as const) {
      const sign = side === "left" ? 1 : -1;
      const face = side === "left" ? profile.leftEdgeOffset : -profile.rightEdgeOffset;
      const curb = sampleCirculationSurface(hospital, 60, face + sign * profile.curbTopWidth * 0.5)!;
      expect(curb.surfaceKind).toBe("curb-top");
      expect(curb.heightOffset).toBeCloseTo(0.243, 5);
    }
    const rightSidewalk = sampleCirculationSurface(hospital, 60, -profile.rightEdgeOffset - profile.curbTopWidth - 0.55)!;
    expect(rightSidewalk.surfaceKind).toBe("sidewalk");
    expect(rightSidewalk.collisionClass).toBe("walkable-sidewalk");
    expect(sampleCirculationSurface(hospital, 60, profile.leftEdgeOffset + profile.curbTopWidth + 0.55)).toBeNull();

    expect(hospital.ramps.filter((ramp) => ramp.crossingLineId === "w339395931").map((ramp) => ramp.side).sort()).toEqual(["left", "right"]);
    const rampProfile = sampleCirculationProfile(hospital, 8.971);
    expect(sampleCirculationSurface(hospital, 8.971, rampProfile.leftEdgeOffset + rampProfile.curbTopWidth * 0.5)!.heightOffset).toBeLessThan(0.19);
    expect(sampleCirculationSurface(hospital, 8.971, -rampProfile.rightEdgeOffset - rampProfile.curbTopWidth * 0.5)!.heightOffset).toBeLessThan(0.19);
    expect(sampleCirculationSurface(hospital, 30, -sampleCirculationProfile(hospital, 30).rightEdgeOffset - sampleCirculationProfile(hospital, 30).curbTopWidth * 0.5)!.heightOffset).toBeCloseTo(0.243, 5);
  });

  it("constructs continuous measured sidewalks on the University central midblock and hard-blends both evidence boundaries", async () => {
    const world = await centralFixture();
    const university = slice(world, "w19780202");
    expect(university.crossings).toEqual([]);
    expect(university.ramps).toEqual([]);
    const profile = sampleCirculationProfile(university, 105);
    expect(profile.detailFactor).toBe(1);
    expect(profile.leftEdgeOffset + profile.rightEdgeOffset).toBeCloseTo(12.135, 2);
    expect(profile.leftSidewalkWidth).toBeCloseTo(1.54, 2);
    expect(profile.rightSidewalkWidth).toBeCloseTo(1.895, 2);
    expect(sampleCirculationSurface(university, 105, profile.leftEdgeOffset + profile.curbTopWidth + 0.45)?.surfaceKind).toBe("sidewalk");
    expect(sampleCirculationSurface(university, 105, -profile.rightEdgeOffset - profile.curbTopWidth - 0.45)?.surfaceKind).toBe("sidewalk");

    for (const model of [university, slice(world, "w19779352")]) {
      expect(sampleCirculationProfile(model, model.startChainage).detailFactor).toBe(0);
      expect(sampleCirculationProfile(model, model.endChainage).detailFactor).toBe(0);
      const before = chainagePointAt(model.centerline, Math.max(0, model.startChainage - 0.6)).center;
      const after = chainagePointAt(model.centerline, Math.min(model.centerline.length, model.endChainage + 0.6)).center;
      if (model.startChainage > 0.6) expect(projectToCirculationSlice(model, before[0], before[1])).toBeNull();
      if (model.endChainage + 0.6 < model.centerline.length) expect(projectToCirculationSlice(model, after[0], after[1])).toBeNull();
    }
  });

  it("keeps detailed/legacy replacement intervals non-overlapping and surface classification mutually exclusive", async () => {
    const world = await centralFixture();
    const slices = collectCirculationCrossSections(world);
    const byLine = new Map<string, CirculationSliceModel[]>();
    for (const model of slices) byLine.set(model.line.id, [...(byLine.get(model.line.id) ?? []), model]);
    for (const models of byLine.values()) {
      models.sort((a, b) => a.startChainage - b.startChainage);
      for (let index = 1; index < models.length; index += 1) {
        expect(models[index]!.startChainage).toBeGreaterThanOrEqual(models[index - 1]!.endChainage);
      }
    }

    for (const model of slices) {
      const runs = clipPolylineOutsideChainage(model.line.points, model.startChainage, model.endChainage);
      const legacyLength = runs.reduce((sum, points) => sum + lineLength(points), 0);
      expect(legacyLength).toBeCloseTo(model.centerline.length - (model.endChainage - model.startChainage), 3);
      const chainage = model.startChainage + Math.min(30, (model.endChainage - model.startChainage) / 2);
      const profile = sampleCirculationProfile(model, chainage);
      const samples = [
        sampleCirculationSurface(model, chainage, 0)?.surfaceKind,
        sampleCirculationSurface(model, chainage, -profile.rightEdgeOffset + Math.min(0.2, profile.gutterWidth * 0.5))?.surfaceKind,
        sampleCirculationSurface(model, chainage, -profile.rightEdgeOffset - profile.curbTopWidth * 0.5)?.surfaceKind,
      ];
      expect(samples).toEqual(["carriageway", "gutter", "curb-top"]);
      expect(new Set(samples).size).toBe(samples.length);
    }
  });

  it("tessellates the supported Hospital crossing and keeps its paint rasterization-separated from the carriageway solver", async () => {
    const world = await centralFixture();
    const hospital = slice(world, "w19779352");
    const sink = createSink();
    pushCirculationCrossSectionTo(hospital, () => sink);
    const [paintR, paintG, paintB] = colorRGB(CROSSWALK_PAINT);
    const paintVertices: number[] = [];
    for (let index = 0; index < sink.positions.length; index += 3) {
      if (
        Math.abs(sink.colors[index]! - paintR) < 0.002 &&
        Math.abs(sink.colors[index + 1]! - paintG) < 0.002 &&
        Math.abs(sink.colors[index + 2]! - paintB) < 0.002
      ) paintVertices.push(index);
    }
    // Coarse endpoint-only crossing ribbons would have only a few dozen paint
    // vertices. The production tessellation must be fine enough to follow the
    // narrow depressed-gutter bands rather than bridge/intersect them.
    expect(paintVertices.length).toBeGreaterThan(120);

    let solverCompared = 0;
    for (const index of paintVertices) {
      const x = sink.positions[index]!;
      const y = sink.positions[index + 1]!;
      const z = sink.positions[index + 2]!;
      const projected = projectToCirculationSlice(hospital, x, z);
      if (!projected) continue;
      const surface = sampleCirculationSurface(hospital, projected.chainage, projected.lateral);
      if (!surface || (surface.surfaceKind !== "carriageway" && surface.surfaceKind !== "gutter")) continue;
      expect(Math.abs((y - surface.heightOffset) - 0.025)).toBeLessThanOrEqual(0.004);
      solverCompared += 1;
    }
    expect(solverCompared).toBeGreaterThan(80);
  });

  it("provides collision-free measured carriageway and supported sidewalk route probes", async () => {
    const world = await centralFixture();
    const collision = createCollisionSystem(world);
    try {
      for (const [lineId, chainages] of [["w19779352", [30, 70, 110]], ["w19780202", [40, 105, 170]]] as const) {
        const model = slice(world, lineId);
        for (const chainage of chainages) {
          const profile = sampleCirculationProfile(model, chainage);
          const [cx, cz] = pointAt(model, chainage, 0);
          expect(collision.raycastDown(cx, cz, 3), `${lineId} carriageway ${chainage}`).toBeCloseTo(0.093, 3);
          expect(collision.resolveCircle(cx, cz, 0.28, 0.093), `${lineId} carriageway collision ${chainage}`).toEqual([]);

          const lateral = -profile.rightEdgeOffset - profile.curbTopWidth - Math.min(0.55, profile.rightSidewalkWidth * 0.5);
          const [sx, sz] = pointAt(model, chainage, lateral);
          expect(collision.raycastDown(sx, sz, 3), `${lineId} right sidewalk ${chainage}`).toBeCloseTo(0.243, 3);
          expect(collision.resolveCircle(sx, sz, 0.24, 0.243), `${lineId} right sidewalk collision ${chainage}`).toEqual([]);
        }
      }
    } finally {
      collision.dispose();
    }
  });
});
