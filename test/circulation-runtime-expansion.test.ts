import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compilePinnedCirculation, compilePinnedCirculationV2 } from "../scripts/lib/circulation-construction";
import { colorRGB, createSink } from "../src/game/render/merge";
import {
  chainagePointAt,
  circulationCurbCollisionRuns,
  circulationPointAtLateral,
  circulationSurfacePatches,
  collectCirculationCrossSections,
  projectToCirculationSlice,
  sampleCirculationProfile,
  sampleCirculationSurface,
} from "../src/game/world/circulation-cross-section";
import { pushCirculationCrossSectionTo } from "../src/game/world/circulation-cross-section-render";
import type { WorldSnapshot } from "../src/types/world";

async function v2ProductionFixture(): Promise<WorldSnapshot> {
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  world.circulation = await compilePinnedCirculationV2(process.cwd());
  return world;
}

function mccormick(world: WorldSnapshot) {
  const slice = collectCirculationCrossSections(world).find((candidate) => candidate.line.id === "w135994164");
  expect(slice).toBeDefined();
  return slice!;
}

function newcomb(world: WorldSnapshot) {
  const slice = collectCirculationCrossSections(world).find((candidate) => candidate.line.id === "w19779492");
  expect(slice).toBeDefined();
  return slice!;
}

function university(world: WorldSnapshot) {
  const slice = collectCirculationCrossSections(world).find((candidate) => candidate.line.id === "w259324940");
  expect(slice).toBeDefined();
  return slice!;
}

function hospital(world: WorldSnapshot) {
  const slice = collectCirculationCrossSections(world).find((candidate) => candidate.line.id === "w19779352");
  expect(slice).toBeDefined();
  return slice!;
}

function universityCentral(world: WorldSnapshot) {
  const slice = collectCirculationCrossSections(world).find((candidate) => candidate.line.id === "w19780202");
  expect(slice).toBeDefined();
  return slice!;
}

describe("circulation runtime expansion activation", () => {
  it("activates the three controls plus Hospital and University central midblocks while w341713427 stays inactive", async () => {
    const world = await v2ProductionFixture();
    const slices = collectCirculationCrossSections(world);
    expect(slices.map((slice) => [slice.activationId, slice.assembly.id, slice.startChainage, slice.endChainage])).toEqual([
      ["circ/w19779492/000045-000195", "circ/w19779492/000045-000195", 45, 195],
      ["circ/w19779352/000000-000115", "circ/w19779352/000000-000115", 0, 115],
      ["circ/w19780202/000035-000175", "circ/w19780202/000035-000175", 35, 175],
      ["circ/w135994164/000045-000165", "circ/w135994164/000045-000165", 45, 165],
      ["circ/w259324940/000035-000075", "circ/w259324940/000035-000075", 35, 75],
    ]);
    expect(slices.some((slice) => slice.line.id === "w341713427")).toBe(false);
    const newcomb = slices.find((slice) => slice.line.id === "w19779492")!;
    expect(newcomb.stations.some((station) => station.chainageMeters > 115)).toBe(true);
    expect(newcomb.stations.at(-1)?.chainageMeters).toBe(195);
    expect(mccormick(world).crossings.map((crossing) => crossing.lineId)).toEqual(["w609634824"]);
  });

  it("preserves legacy v1 Newcomb evidence-station semantics inside the 45-115 m control", async () => {
    const world = await v2ProductionFixture();
    const slice = newcomb(world);
    const legacy = await compilePinnedCirculation(process.cwd());
    const legacyAssembly = legacy.assemblies[0]!;
    for (const legacyStation of legacyAssembly.stations.filter((station) => station.stationKind === "evidence")) {
      const profile = sampleCirculationProfile(slice, legacyStation.chainageMeters);
      expect(profile.leftEdgeOffset, `left edge at ${legacyStation.chainageMeters}`).toBeCloseTo(legacyStation.carriageway.leftEdgeOffsetMeters.valueMeters, 5);
      expect(profile.rightEdgeOffset, `right edge at ${legacyStation.chainageMeters}`).toBeCloseTo(legacyStation.carriageway.rightEdgeOffsetMeters.valueMeters, 5);
      expect(Math.abs(profile.leftEdgeOffset + profile.rightEdgeOffset - legacyStation.carriageway.widthMeters.valueMeters)).toBeLessThanOrEqual(0.011);
      expect(profile.rightSidewalkWidth).toBeCloseTo(legacyStation.sides.right?.sidewalk?.widthMeters?.valueMeters ?? 0, 5);
      expect(profile.detailFactor).toBe(1);
    }
    expect(slice.crossings.map((crossing) => [crossing.lineId, crossing.roadChainageMeters])).toEqual(
      legacyAssembly.crossings.map((crossing) => [crossing.lineId, crossing.roadChainageMeters]),
    );
  });

  it("keeps Newcomb crossing curb openings evidence-asymmetric", async () => {
    const slice = newcomb(await v2ProductionFixture());
    expect(slice.ramps.filter((ramp) => ramp.crossingLineId === "w932009535")).toEqual([]);
    expect(slice.ramps.filter((ramp) => ramp.crossingLineId === "w932009532").map((ramp) => ramp.side)).toEqual(["right"]);

    const rampProfile = sampleCirculationProfile(slice, 109.254);
    const rightRamp = sampleCirculationSurface(slice, 109.254, -rampProfile.rightEdgeOffset - rampProfile.curbTopWidth * 0.5)!;
    const leftRaised = sampleCirculationSurface(slice, 109.254, rampProfile.leftEdgeOffset + rampProfile.curbTopWidth * 0.5)!;
    expect(rightRamp.heightOffset).toBeLessThan(0.19);
    expect(leftRaised.heightOffset).toBeCloseTo(0.243, 5);

    const paintProfile = sampleCirculationProfile(slice, 54.656);
    for (const lateral of [
      -paintProfile.rightEdgeOffset - paintProfile.curbTopWidth * 0.5,
      paintProfile.leftEdgeOffset + paintProfile.curbTopWidth * 0.5,
    ]) {
      expect(sampleCirculationSurface(slice, 54.656, lateral)?.heightOffset).toBeCloseTo(0.243, 5);
    }
  });

  it("covers the wide 115-195 m section and stops measured construction at chainage 195", async () => {
    const slice = newcomb(await v2ProductionFixture());
    const wide = sampleCirculationProfile(slice, 150);
    expect(wide.chainage).toBe(150);
    expect(wide.detailFactor).toBe(1);
    expect(wide.leftEdgeOffset + wide.rightEdgeOffset).toBeGreaterThan(12);
    const center = sampleCirculationSurface(slice, 150, 0)!;
    expect(center.surfaceKind).toBe("carriageway");
    expect(center.heightOffset).toBeCloseTo(0.093, 5);

    const end = sampleCirculationProfile(slice, 195);
    expect(end.detailFactor).toBe(0);
    const beyond = chainagePointAt(slice.centerline, 196.6).center;
    expect(projectToCirculationSlice(slice, beyond[0], beyond[1])).toBeNull();
  });

  it("activates University only inside the admitted 35-75 m midblock without crossings or invented continuation", async () => {
    const slice = university(await v2ProductionFixture());
    expect(slice.crossings).toEqual([]);
    expect(slice.ramps).toEqual([]);
    expect(slice.startChainage).toBe(35);
    expect(slice.endChainage).toBe(75);

    const mid = sampleCirculationProfile(slice, 55);
    expect(mid.detailFactor).toBe(1);
    expect(mid.leftEdgeOffset + mid.rightEdgeOffset).toBeGreaterThan(11.5);
    expect(mid.leftSidewalkWidth).toBeGreaterThan(1.5);
    expect(mid.rightSidewalkWidth).toBeGreaterThan(1.5);
    const center = sampleCirculationSurface(slice, 55, 0)!;
    expect(center.surfaceKind).toBe("carriageway");
    expect(center.heightOffset).toBeCloseTo(0.093, 5);
    expect(center.provenance.verticalStatus).toBe("vertical-profile-unmeasured");

    for (const chainage of [35, 75]) expect(sampleCirculationProfile(slice, chainage).detailFactor).toBe(0);
    const beforeStart = chainagePointAt(slice.centerline, 34.4).center;
    const afterEnd = chainagePointAt(slice.centerline, 75.6).center;
    expect(projectToCirculationSlice(slice, beforeStart[0], beforeStart[1])).toBeNull();
    expect(projectToCirculationSlice(slice, afterEnd[0], afterEnd[1])).toBeNull();
  });

  it("uses independent measured left/right widths and one typed surface sampler", async () => {
    const slice = mccormick(await v2ProductionFixture());
    const profile = sampleCirculationProfile(slice, 105);
    expect(profile.leftSidewalkWidth).toBeGreaterThan(1.4);
    expect(profile.rightSidewalkWidth).toBeGreaterThan(1.4);
    expect(profile.outerLeftOffset).toBeCloseTo(profile.leftEdgeOffset + profile.curbTopWidth + profile.leftSidewalkWidth, 5);
    expect(profile.outerRightOffset).toBeCloseTo(profile.rightEdgeOffset + profile.curbTopWidth + profile.rightSidewalkWidth, 5);

    const center = sampleCirculationSurface(slice, 105, 0)!;
    expect(center.surfaceKind).toBe("carriageway");
    expect(center.collisionClass).toBe("walkable-carriageway");
    expect(center.heightOffset).toBeCloseTo(0.093, 5);

    const rightFace = -profile.rightEdgeOffset;
    const leftFace = profile.leftEdgeOffset;
    const rightGutter = sampleCirculationSurface(slice, 105, rightFace + Math.min(0.3, profile.gutterWidth * 0.5))!;
    const leftGutter = sampleCirculationSurface(slice, 105, leftFace - Math.min(0.3, profile.gutterWidth * 0.5))!;
    expect(rightGutter.surfaceKind).toBe("gutter");
    expect(leftGutter.surfaceKind).toBe("gutter");
    expect(rightGutter.heightOffset).toBeLessThan(0.093);
    expect(leftGutter.heightOffset).toBeLessThan(0.093);

    const profile100 = sampleCirculationProfile(slice, 100);
    for (const side of ["left", "right"] as const) {
      const sign = side === "left" ? 1 : -1;
      const face = side === "left" ? profile100.leftEdgeOffset : -profile100.rightEdgeOffset;
      const curbWidth = profile100.curbTopWidth;
      const curb = sampleCirculationSurface(slice, 100, face + sign * (curbWidth * 0.5))!;
      const sidewalk = sampleCirculationSurface(slice, 100, face + sign * (curbWidth + 0.55))!;
      expect(curb.surfaceKind).toBe("curb-top");
      expect(curb.collisionClass).toBe("walkable-curb-top");
      expect(curb.heightOffset).toBeCloseTo(0.243, 5);
      expect(sidewalk.surfaceKind).toBe("sidewalk");
      expect(sidewalk.collisionClass).toBe("walkable-sidewalk");
      expect(sidewalk.provenance.positionStatus).toBe("sidewalk-position-unvalidated");
      expect(sidewalk.provenance.verticalStatus).toBe("vertical-profile-unmeasured");
    }
    expect(sampleCirculationSurface(slice, 105, profile.outerLeftOffset + 0.1)).toBeNull();
    expect(sampleCirculationSurface(slice, 105, -profile.outerRightOffset - 0.1)).toBeNull();
  });

  it("keeps compiled rejection intervals and low-confidence fallback out of runtime geometry", async () => {
    const world = await v2ProductionFixture();
    const slices = collectCirculationCrossSections(world);
    expect(slices).toHaveLength(5);
    expect(world.circulation!.rejectedCorridors.length).toBeGreaterThanOrEqual(13);
    for (const assembly of world.circulation!.assemblies) {
      for (const station of assembly.stations) {
        for (const side of ["left", "right"] as const) {
          const width = station.sides[side]?.sidewalk?.widthMeters;
          if (!width || width.use !== "geometry") continue;
          expect(width.provenanceRef === undefined ? undefined : assembly.provenance[width.provenanceRef]?.level).not.toBe("low");
        }
      }
    }
  });


  it("adds only restrained gutter-flowline and supported ramp-edge articulation", async () => {
    const world = await v2ProductionFixture();
    const colorCount = (slice: ReturnType<typeof newcomb>, hex: number): number => {
      const sink = createSink();
      pushCirculationCrossSectionTo(slice, () => sink);
      const [r, g, b] = colorRGB(hex);
      let count = 0;
      for (let index = 0; index < sink.colors.length; index += 3) {
        if (
          Math.abs(sink.colors[index]! - r) < 0.002 &&
          Math.abs(sink.colors[index + 1]! - g) < 0.002 &&
          Math.abs(sink.colors[index + 2]! - b) < 0.002
        ) count += 1;
      }
      return count;
    };

    // Flowlines are continuous but narrow seams inside the already measured
    // gutter pan; they are not drain grates or added street furniture.
    expect(colorCount(newcomb(world), 0x30353a)).toBeGreaterThan(80);
    expect(colorCount(university(world), 0x30353a)).toBeGreaterThan(20);

    // Newcomb has one supported lowered-kerb side, so exactly two ramp-edge
    // strips are emitted. McCormick has support on both sides, so four strips.
    // Unsupported endpoints contribute no painted/geometric accent.
    expect(colorCount(newcomb(world), 0x686b64)).toBe(12);
    expect(colorCount(mccormick(world), 0x686b64)).toBe(24);
    expect(colorCount(university(world), 0x686b64)).toBe(0);
  });

  it("stays inside activation geometry and collision cost budgets", async () => {
    const world = await v2ProductionFixture();
    const measured = [newcomb(world), hospital(world), universityCentral(world), mccormick(world), university(world)].map((slice) => {
      const sink = createSink();
      const renderCost = pushCirculationCrossSectionTo(slice, () => sink);
      return {
        slice,
        triangles: renderCost.triangles,
        drawCalls: renderCost.drawCalls,
        patches: circulationSurfacePatches(slice).length,
        curbSegments: circulationCurbCollisionRuns(slice).reduce((sum, run) => sum + Math.max(0, run.points.length - 1), 0),
      };
    });
    const mccormickCost = measured.find((cost) => cost.slice.line.id === "w135994164")!;
    expect(mccormickCost.triangles).toBeGreaterThan(300);
    expect(mccormickCost.triangles).toBeLessThanOrEqual(3000);
    expect(mccormickCost.patches).toBeLessThanOrEqual(180);
    expect(mccormickCost.curbSegments).toBeLessThanOrEqual(260);

    const newcombCost = measured.find((cost) => cost.slice.line.id === "w19779492")!;
    expect(newcombCost.triangles).toBeGreaterThan(800);
    const universityCost = measured.find((cost) => cost.slice.line.id === "w259324940")!;
    expect(universityCost.triangles).toBeGreaterThan(250);
    expect(universityCost.triangles).toBeLessThanOrEqual(1600);
    expect(universityCost.patches).toBeLessThanOrEqual(100);
    expect(universityCost.curbSegments).toBeLessThanOrEqual(140);
    for (const cost of measured) expect(cost.drawCalls).toBe(0);
    expect(measured.reduce((sum, cost) => sum + cost.triangles, 0)).toBeLessThanOrEqual(10500);
    expect(measured.reduce((sum, cost) => sum + cost.patches, 0)).toBeLessThanOrEqual(430);
    expect(measured.reduce((sum, cost) => sum + cost.curbSegments, 0)).toBeLessThanOrEqual(1400);
  });

  it("opens both sides at the supported crossing while raised curbs remain away from it", async () => {
    const slice = mccormick(await v2ProductionFixture());
    expect(slice.ramps.filter((ramp) => ramp.crossingLineId === "w609634824").map((ramp) => ramp.side).sort()).toEqual(["left", "right"]);
    for (const side of ["left", "right"] as const) {
      const lateralAt = (chainage: number): number => {
        const profile = sampleCirculationProfile(slice, chainage);
        return side === "left"
          ? profile.leftEdgeOffset + profile.curbTopWidth + 0.35
          : -profile.rightEdgeOffset - profile.curbTopWidth - 0.35;
      };
      const rampSample = sampleCirculationSurface(slice, 109.312, lateralAt(109.312))!;
      const awaySample = sampleCirculationSurface(slice, 100, lateralAt(100))!;
      expect(rampSample.heightOffset).toBeLessThan(0.19);
      expect(awaySample.heightOffset).toBeCloseTo(0.243, 5);
    }
    const runs = circulationCurbCollisionRuns(slice);
    expect(runs.some((run) => run.side === "left")).toBe(true);
    expect(runs.some((run) => run.side === "right")).toBe(true);
    expect(runs.length).toBeGreaterThan(2);
  });
});
