import { describe, expect, it } from "vitest";
import { createSink } from "../src/game/render/merge";
import {
  pushFacadeReliefBox,
  pushRecessedMasonryAperture,
  type FacadeFrame,
} from "../src/game/world/landmarks/central-academic";

const frame: FacadeFrame = {
  index: 0,
  x: 0,
  z: 0,
  tx: 1,
  tz: 0,
  nx: 0,
  nz: 1,
  length: 12,
};

describe("McIntire court recessed masonry aperture helper", () => {
  it("places glazing strictly behind a bounded masonry annulus with real returns", () => {
    const solid = createSink();
    const glazing = createSink();
    const planes = pushRecessedMasonryAperture(solid, glazing, frame, 0, 3, 1.2, 2.4, {
      trimHex: 0xffffff,
      revealHex: 0x999999,
      glassHex: 0x222222,
      sashPattern: "sash",
    });

    expect(planes.revealDepthMeters).toBeCloseTo(0.14, 5);
    expect(planes.revealDepthMeters).toBeGreaterThanOrEqual(0.1);
    expect(planes.revealDepthMeters).toBeLessThanOrEqual(0.18);
    expect(planes.outerMasonryOffsetMeters - planes.glassOffsetMeters).toBeCloseTo(0.14, 5);
    expect(planes.glassOffsetMeters).toBeLessThan(planes.outerMasonryOffsetMeters);
    expect(planes.sashFaceOffsetMeters).toBeGreaterThan(planes.glassOffsetMeters);
    expect(planes.sashFaceOffsetMeters).toBeLessThan(planes.outerMasonryOffsetMeters);

    // Four annulus strips, four reveal planes, and three sash bars are the
    // complete replacement construction; no flat backing plate is retained.
    expect(solid.triangleCount).toBe(22);
    expect(glazing.triangleCount).toBe(2);
  });

  it("uses cost-conservative beveled annulus returns without separating trim onto the glass plane", () => {
    const solid = createSink();
    const glazing = createSink();
    const planes = pushRecessedMasonryAperture(solid, glazing, frame, 0, 3, 2.4, 3.2, {
      trimHex: 0xffffff,
      revealHex: 0xdddddd,
      glassHex: 0x222222,
      beveledAnnulus: true,
      includeBottomReveal: false,
      sashPattern: "lattice",
    });

    expect(planes.outerMasonryOffsetMeters - planes.glassOffsetMeters).toBeCloseTo(0.14, 5);
    // Side and head bevels are three construction planes; the five lattice
    // bars remain in front of the recessed glazing rather than on it.
    expect(solid.triangleCount).toBe(16);
    expect(glazing.triangleCount).toBe(2);
  });

  it("omits only the embedded rear face of applied relief order", () => {
    const solid = createSink();
    pushFacadeReliefBox(solid, frame, 0, 0.04, 0.4, 0.3, 0, 4, 0xffffff);
    expect(solid.triangleCount).toBe(6);
  });
});
