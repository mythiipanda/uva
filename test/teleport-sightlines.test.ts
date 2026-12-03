import { describe, expect, it } from "vitest";
import { createViewOccluderIndex, MATERIAL_CENTRAL_VIEW_SEVERITY } from "../src/game/world/teleport-sightlines";
import { treeTrunkWidthScale } from "../src/game/world/tree-evidence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

describe("teleport sightline occluders", () => {
  it("detects a near tree trunk centered in the arrival view", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "centered-tree", position: [5, 0.1], kind: "tree" });
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 20, 0);

    expect(assessment.maxSeverity).toBeGreaterThanOrEqual(MATERIAL_CENTRAL_VIEW_SEVERITY);
    expect(assessment.occluders[0]?.id).toBe("centered-tree");
    expect(assessment.occluders[0]?.angularWidthDegrees).toBeGreaterThan(8);
  });

  it("uses the same full-height measured trunk width as the vegetation renderer", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "n3465800273", position: [5, 0], kind: "tree" });
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 20, 0);
    const widthScale = treeTrunkWidthScale(6.43, 30.24);
    const radius = 0.32 * widthScale + 0.08;
    const expectedWidthDegrees = 2 * Math.atan(radius / 5) * 180 / Math.PI;

    expect(assessment.occluders[0]?.id).toBe("n3465800273");
    expect(assessment.occluders[0]?.angularWidthDegrees).toBeCloseTo(expectedWidthDegrees, 5);
    const clippedWidthScale = treeTrunkWidthScale(6.43, 24);
    const clippedWidthDegrees = 2 * Math.atan((0.32 * clippedWidthScale + 0.08) / 5) * 180 / Math.PI;
    expect(assessment.occluders[0]?.angularWidthDegrees).toBeGreaterThan(clippedWidthDegrees);
  });

  it("treats an immediately ahead trunk as occluding instead of ignoring it as too close", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "immediate-tree", position: [0.6, 0], kind: "tree" });
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 20, 0);

    expect(assessment.maxSeverity).toBeGreaterThanOrEqual(MATERIAL_CENTRAL_VIEW_SEVERITY);
  });

  it("detects a close lamp pole without treating distant thin poles as major occluders", () => {
    const closeWorld = emptyWorldSnapshot();
    closeWorld.points.push({ id: "close-lamp", position: [1.5, 0], kind: "lamp" });
    const closeAssessment = createViewOccluderIndex(closeWorld).assessSightline(0, 0, 20, 0);
    expect(closeAssessment.maxSeverity).toBeGreaterThanOrEqual(MATERIAL_CENTRAL_VIEW_SEVERITY);

    const distantWorld = emptyWorldSnapshot();
    distantWorld.points.push({ id: "distant-lamp", position: [18, 0], kind: "lamp" });
    const distantAssessment = createViewOccluderIndex(distantWorld).assessSightline(0, 0, 30, 0);
    expect(distantAssessment.maxSeverity).toBeLessThan(MATERIAL_CENTRAL_VIEW_SEVERITY);
  });

  it("detects a large near trunk intruding from outside the central view cone", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "edge-tree", position: [5, 1.6], kind: "tree" });
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 20, 0);

    expect(assessment.maxSeverity).toBeGreaterThanOrEqual(MATERIAL_CENTRAL_VIEW_SEVERITY);
    expect(assessment.occluders[0]?.angularOffsetDegrees).toBeGreaterThan(7);
    expect(assessment.occluders[0]?.angularWidthDegrees).toBeGreaterThan(10);
    expect(assessment.occluders[0]?.visualWidthDegrees).toBeGreaterThan(4);
  });

  it("uses proximity-driven apparent width instead of treating every edge tree as dominant", () => {
    const nearWorld = emptyWorldSnapshot();
    nearWorld.points.push({ id: "near-edge-tree", position: [5, 1.6], kind: "tree" });
    const nearAssessment = createViewOccluderIndex(nearWorld).assessSightline(0, 0, 20, 0);

    const distantWorld = emptyWorldSnapshot();
    distantWorld.points.push({ id: "distant-edge-tree", position: [12, 3.84], kind: "tree" });
    const distantAssessment = createViewOccluderIndex(distantWorld).assessSightline(0, 0, 20, 0);

    expect(nearAssessment.maxSeverity).toBeGreaterThanOrEqual(MATERIAL_CENTRAL_VIEW_SEVERITY);
    expect(distantAssessment.occluders).toEqual([]);
  });

  it("detects a very close off-center lamp as a narrower edge intrusion", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "edge-lamp", position: [1.8, 0.58], kind: "lamp" });
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 20, 0);

    expect(assessment.occluders[0]?.id).toBe("edge-lamp");
    expect(assessment.occluders[0]?.angularOffsetDegrees).toBeGreaterThan(7);
    expect(assessment.maxSeverity).toBeGreaterThan(0.4);
    expect(assessment.maxSeverity).toBeLessThan(MATERIAL_CENTRAL_VIEW_SEVERITY);
  });

  it("ignores narrow edge trees and trees outside the forward composition", () => {
    const narrowWorld = emptyWorldSnapshot();
    narrowWorld.points.push({ id: "narrow-edge-tree", position: [8, 3], kind: "tree" });
    const narrowAssessment = createViewOccluderIndex(narrowWorld).assessSightline(0, 0, 20, 0);
    expect(narrowAssessment.occluders).toEqual([]);

    const outsideWorld = emptyWorldSnapshot();
    outsideWorld.points.push({ id: "outside-tree", position: [4, 3], kind: "tree" });
    const outsideAssessment = createViewOccluderIndex(outsideWorld).assessSightline(0, 0, 20, 0);
    expect(outsideAssessment.occluders).toEqual([]);
    expect(outsideAssessment.maxSeverity).toBe(0);
  });

  it("measures canopy foreground width separately from narrow trunk occlusion", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "edge-canopy", position: [8, 3], kind: "tree" });
    const index = createViewOccluderIndex(world);
    const trunkAssessment = index.assessSightline(0, 0, 20, 0);
    const canopyAssessment = index.assessCanopyComposition(0, 0, 20, 0);

    expect(trunkAssessment.occluders).toEqual([]);
    expect(canopyAssessment.maxSeverity).toBeGreaterThan(0.8);
    expect(canopyAssessment.occluders[0]?.visualWidthDegrees).toBeGreaterThan(10);

    const distantWorld = emptyWorldSnapshot();
    distantWorld.points.push({ id: "distant-canopy", position: [30, 11.25], kind: "tree" });
    const distantAssessment = createViewOccluderIndex(distantWorld).assessCanopyComposition(0, 0, 40, 0);
    expect(distantAssessment.maxSeverity).toBeLessThan(0.2);
  });

  it("ignores trees behind the viewer and beyond the near field", () => {
    const world = emptyWorldSnapshot();
    world.points.push(
      { id: "behind-tree", position: [-2, 0], kind: "tree" },
      { id: "far-tree", position: [45, 0], kind: "tree" },
    );
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 60, 0);

    expect(assessment.occluders).toEqual([]);
  });
});
