import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compilePinnedCirculationV2 } from "../scripts/lib/circulation-construction";
import { createSink } from "../src/game/render/merge";
import {
  circulationCurbCollisionRuns,
  circulationPointAtLateral,
  circulationSurfacePatches,
  collectCirculationCrossSections,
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

describe("circulation runtime expansion activation", () => {
  it("activates only Newcomb 45-115 as the regression control plus McCormick 45-165", async () => {
    const world = await v2ProductionFixture();
    const slices = collectCirculationCrossSections(world);
    expect(slices.map((slice) => [slice.activationId, slice.assembly.id, slice.startChainage, slice.endChainage])).toEqual([
      ["circ/w19779492/000045-000115", "circ/w19779492/000045-000195", 45, 115],
      ["circ/w135994164/000045-000165", "circ/w135994164/000045-000165", 45, 165],
    ]);
    expect(slices.some((slice) => slice.line.id === "w259324940")).toBe(false);
    const newcomb = slices.find((slice) => slice.line.id === "w19779492")!;
    expect(newcomb.stations.every((station) => station.chainageMeters <= 115)).toBe(true);
    expect(newcomb.stations.some((station) => station.chainageMeters > 115)).toBe(false);
    expect(mccormick(world).crossings.map((crossing) => crossing.lineId)).toEqual(["w609634824"]);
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
    expect(slices).toHaveLength(2);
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

  it("stays inside first-activation geometry and collision cost budgets", async () => {
    const slice = mccormick(await v2ProductionFixture());
    const sink = createSink();
    const renderCost = pushCirculationCrossSectionTo(slice, () => sink);
    const patchCount = circulationSurfacePatches(slice).length;
    const curbSegments = circulationCurbCollisionRuns(slice).reduce((sum, run) => sum + Math.max(0, run.points.length - 1), 0);
    expect(renderCost.triangles).toBeGreaterThan(300);
    expect(renderCost.triangles).toBeLessThanOrEqual(3000);
    expect(renderCost.drawCalls).toBe(0);
    expect(patchCount).toBeLessThanOrEqual(180);
    expect(curbSegments).toBeLessThanOrEqual(260);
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
