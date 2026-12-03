import { describe, expect, it } from "vitest";
import { createViewOccluderIndex, MATERIAL_CENTRAL_VIEW_SEVERITY } from "../src/game/world/teleport-sightlines";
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

  it("ignores trees outside the central view cone", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "side-tree", position: [5, 2], kind: "tree" });
    const assessment = createViewOccluderIndex(world).assessSightline(0, 0, 20, 0);

    expect(assessment.occluders).toEqual([]);
    expect(assessment.maxSeverity).toBe(0);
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
