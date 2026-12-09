import { describe, expect, it } from "vitest";
import { createSink } from "../src/game/render/merge";
import {
  OPENING_RECESS_EVIDENCE,
  pushArchedApertureRelief,
  pushRectangularApertureRelief,
} from "../src/game/world/opening-relief";

const frame = { cx: 10, cz: 20, ux: 1, uz: 0, nx: 0, nz: 1 } as const;

function zValues(values: readonly number[]): number[] {
  const zs: number[] = [];
  for (let index = 2; index < values.length; index += 3) zs.push(values[index]!);
  return zs;
}

function uniqueSorted(values: readonly number[], epsilon = 0.0005): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const unique: number[] = [];
  for (const value of sorted) {
    if (!unique.length || Math.abs(value - unique[unique.length - 1]!) > epsilon) unique.push(value);
  }
  return unique;
}

describe("physical academic opening relief", () => {
  it("sets rectangular sash strictly behind the exterior masonry annulus within evidence-bounded depth", () => {
    const solid = createSink();
    const glazing = createSink();
    const planes = pushRectangularApertureRelief(solid, glazing, frame, 3, 1.0, 2.0, {
      masonryHex: 0xffffff,
      revealHex: 0xdddddd,
      trimHex: 0xeeeeee,
      glassHex: 0x334455,
    });

    expect(planes.revealDepthMeters).toBeCloseTo(OPENING_RECESS_EVIDENCE.revealDepthMeters, 5);
    expect(planes.revealDepthMeters).toBeGreaterThanOrEqual(OPENING_RECESS_EVIDENCE.minimumEvidenceBoundedRevealMeters);
    expect(planes.revealDepthMeters).toBeLessThanOrEqual(OPENING_RECESS_EVIDENCE.maximumEvidenceBoundedRevealMeters);
    expect(planes.outerMasonryOffsetMeters - planes.glassOffsetMeters).toBeCloseTo(planes.revealDepthMeters, 5);
    expect(planes.glassOffsetMeters).toBeLessThan(planes.outerMasonryOffsetMeters);
    expect(planes.sashFaceOffsetMeters).toBeLessThan(planes.outerMasonryOffsetMeters);
    expect(planes.sashFaceOffsetMeters - planes.glassOffsetMeters).toBeCloseTo(OPENING_RECESS_EVIDENCE.sashSetbackEpsilonMeters, 5);

    expect(zValues(glazing.positions).every((z) => Math.abs(z - (frame.cz + planes.glassOffsetMeters)) < 0.0001)).toBe(true);
    expect(zValues(solid.positions)).toContain(frame.cz + planes.outerMasonryOffsetMeters);
    expect(zValues(solid.positions)).toContain(frame.cz + planes.glassOffsetMeters);

    const uniqueZ = uniqueSorted(zValues(solid.positions).concat(zValues(glazing.positions)));
    for (let index = 1; index < uniqueZ.length; index += 1) {
      expect(uniqueZ[index]! - uniqueZ[index - 1]!).toBeGreaterThan(0.007);
    }

    // The meeting rail is split around the vertical sash bar, so even though
    // both are in the same sash plane their rectangular areas cannot overlap
    // or z-fight at the cross intersection.
    const sashZ = frame.cz + planes.sashFaceOffsetMeters;
    const sashVertices: Array<[number, number]> = [];
    for (let index = 0; index < solid.positions.length; index += 3) {
      if (Math.abs(solid.positions[index + 2]! - sashZ) < 0.0001) {
        sashVertices.push([solid.positions[index]!, solid.positions[index + 1]!]);
      }
    }
    const verticalBarHalfWidth = Math.min(0.055, 1.0 * 0.055) / 2;
    const railGap = verticalBarHalfWidth + 0.004;
    const intersectingRailVertices = sashVertices.filter(([x, y]) => (
      Math.abs(y - 3) < 0.03 && Math.abs(x - frame.cx) < railGap - 0.0001
    ));
    expect(intersectingRailVertices).toEqual([]);
  });

  it("connects arched glazing to the arch ring with real curved reveal depth rather than coplanar fills", () => {
    const solid = createSink();
    const glazing = createSink();
    const planes = pushArchedApertureRelief(solid, glazing, frame, 1, 1.2, 1.4, {
      masonryHex: 0xffffff,
      revealHex: 0xdddddd,
      trimHex: 0xeeeeee,
      glassHex: 0x334455,
      archSegments: 6,
    });

    const solidPositions = solid.positions;
    let connectedArchRevealVertices = 0;
    for (let index = 0; index < solidPositions.length; index += 3) {
      const x = solidPositions[index]!;
      const y = solidPositions[index + 1]!;
      const z = solidPositions[index + 2]!;
      if (Math.abs(z - (frame.cz + planes.glassOffsetMeters)) > 0.0001) continue;
      const hasOuterMate = zValues(solidPositions).some((mateZ, mateIndex) => {
        const positionIndex = mateIndex * 3 + 2;
        return Math.abs(mateZ - (frame.cz + planes.outerMasonryOffsetMeters)) < 0.0001
          && Math.abs(solidPositions[positionIndex - 2]! - x) < 0.0001
          && Math.abs(solidPositions[positionIndex - 1]! - y) < 0.0001;
      });
      if (hasOuterMate && y > 2.4) connectedArchRevealVertices += 1;
    }

    expect(connectedArchRevealVertices).toBeGreaterThanOrEqual(6);
    expect(zValues(glazing.positions).every((z) => Math.abs(z - (frame.cz + planes.glassOffsetMeters)) < 0.0001)).toBe(true);
    expect(planes.outerMasonryOffsetMeters - planes.glassOffsetMeters).toBeCloseTo(planes.revealDepthMeters, 5);
    expect(solid.triangleCount).toBeGreaterThan(glazing.triangleCount);
  });
});
