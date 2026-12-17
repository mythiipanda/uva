import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  NEWCABELL_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS,
  NEWCABELL_ROOF_FACE_COUNT,
  NEWCABELL_ROOF_FACES,
  NEWCABELL_ROOF_PLANES,
  NEWCABELL_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y,
  NEWCABELL_WALLTOP_KNOT_COUNT,
  NEWCABELL_WALLTOP_TERMINATION_KNOTS,
  createNewCabellTerminationProfile,
  newCabellOuterOriginElevationMeters,
} from "../src/game/world/newcabell-measured-roof";
import { polygonCentroid } from "../src/game/world/geo";
import { localRing } from "../src/game/world/landmarks/central-academic";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

function building(id: string): WorldBuilding {
  const result = world.buildings.find((candidate) => candidate.id === id);
  if (!result) throw new Error(`missing ${id}`);
  return result;
}

function pointInRing(point: Vec2, ring: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]!;
    const b = ring[previous]!;
    if ((a[1]! > point[1]) !== (b[1]! > point[1]) && point[0] < ((b[0]! - a[0]!) * (point[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!) inside = !inside;
  }
  return inside;
}

function ringArea(ring: readonly (readonly number[])[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    sum += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return Math.abs(sum / 2);
}

function faceContains(point: Vec2, face: (typeof NEWCABELL_ROOF_FACES)[number]): boolean {
  return pointInRing(point, face.shell) && face.holes.every((hole) => !pointInRing(point, hole));
}

function faceArea(face: (typeof NEWCABELL_ROOF_FACES)[number]): number {
  return ringArea(face.shell) - face.holes.reduce((sum, hole) => sum + ringArea(hole), 0);
}

const PRIMARY_SEAMS = [
  { seamId: 0, pair: [0, 1], a: [-190.7329, 327.1577], b: [-115.5827, 359.1803], lengthM: 81.75846344116144 },
  { seamId: 1, pair: [0, 1], a: [-115.0344, 359.4139], b: [-103.636, 364.2711], lengthM: 12.400838488829322 },
  { seamId: 2, pair: [2, 4], a: [-108.3362, 360.3814], b: [-95.0983, 329.0519], lengthM: 33.941104631870985 },
  { seamId: 3, pair: [3, 5], a: [-170.7381, 296.8859], b: [-183.8952, 328.0509], lengthM: 33.75841224100441 },
] as const;

describe("New Cabell measured roof evidence", () => {
  it("preserves all seven measured LAZ plane equations without vertical retuning", () => {
    expect(NEWCABELL_ROOF_PLANES.map((plane) => plane.planeId)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(NEWCABELL_ROOF_PLANES.map((plane) => plane.pointCount)).toEqual([7264, 6613, 2497, 2218, 2065, 1921, 393]);
    for (const [planeId, slope] of [[0, 23.728], [1, 23.705], [2, 22.75], [3, 22.627], [4, 23.06], [5, 22.872], [6, 0.212]] as const) {
      expect(NEWCABELL_ROOF_PLANES[planeId]!.slopeDeg).toBeCloseTo(slope, 3);
    }
    expect(NEWCABELL_ROOF_PLANES[0]!.a).toBeCloseTo(0.1720400596, 10);
    expect(NEWCABELL_ROOF_PLANES[0]!.b).toBeCloseTo(-0.4034909445, 10);
    expect(NEWCABELL_ROOF_PLANES[0]!.c).toBeCloseTo(345.7055223844, 9);
    expect(NEWCABELL_ROOF_PLANES[6]!.c).toBeCloseTo(173.8083824059, 9);
  });

  it("uses the deterministic nine-face mutually exclusive arrangement and covers the unchanged shell", () => {
    const shell = building("w339366929").footprint;
    expect(NEWCABELL_ROOF_FACE_COUNT).toBe(9);
    expect(NEWCABELL_ROOF_FACES).toHaveLength(9);
    expect([...new Set(NEWCABELL_ROOF_FACES.map((face) => face.planeId))].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(NEWCABELL_ROOF_FACES.reduce((sum, face) => sum + face.shell.length + face.holes.reduce((holeSum, hole) => holeSum + hole.length, 0), 0)).toBe(121);

    const xs = shell.map((point) => point[0]!);
    const zs = shell.map((point) => point[1]!);
    const step = 0.5;
    let shellSamples = 0;
    let coveredSamples = 0;
    let overlappedSamples = 0;
    for (let x = Math.floor(Math.min(...xs) / step) * step + step / 2; x < Math.max(...xs); x += step) {
      for (let z = Math.floor(Math.min(...zs) / step) * step + step / 2; z < Math.max(...zs); z += step) {
        const point: Vec2 = [x, z];
        if (!pointInRing(point, shell)) continue;
        shellSamples += 1;
        const hits = NEWCABELL_ROOF_FACES.filter((face) => faceContains(point, face)).length;
        if (hits > 0) coveredSamples += 1;
        if (hits > 1) overlappedSamples += 1;
      }
    }
    expect(coveredSamples / shellSamples).toBeGreaterThanOrEqual(0.95);
    expect(overlappedSamples * step * step).toBeLessThanOrEqual(0.05);
    expect(NEWCABELL_ROOF_FACES.reduce((sum, face) => sum + faceArea(face), 0)).toBeCloseTo(2293.4253729000047, 9);
  });

  it("reproduces the four primary measured ridge seam lines within position and orientation gates", () => {
    for (const seam of PRIMARY_SEAMS) {
      const dx = seam.b[0] - seam.a[0];
      const dz = seam.b[1] - seam.a[1];
      const localVectorLength = Math.hypot(dx, dz);
      const ux = dx / localVectorLength;
      const uz = dz / localVectorLength;
      const seen = new Set<string>();
      let reproducedLength = 0;
      let longestPiece = 0;
      for (const face of NEWCABELL_ROOF_FACES) {
        if (!(seam.pair as readonly number[]).includes(face.planeId)) continue;
        for (const ring of [face.shell, ...face.holes]) {
          for (let index = 0; index < ring.length; index += 1) {
            const a = ring[index]!;
            const b = ring[(index + 1) % ring.length]!;
            const ex = b[0] - a[0];
            const ez = b[1] - a[1];
            const edgeLength = Math.hypot(ex, ez);
            if (edgeLength < 0.25) continue;
            const mx = (a[0] + b[0]) / 2;
            const mz = (a[1] + b[1]) / 2;
            const perpendicular = Math.abs((mx - seam.a[0]) * uz - (mz - seam.a[1]) * ux);
            const angleDegrees = (Math.acos(Math.min(1, Math.abs((ex * ux + ez * uz) / edgeLength))) * 180) / Math.PI;
            const along = (mx - seam.a[0]) * ux + (mz - seam.a[1]) * uz;
            if (perpendicular <= 0.5 && angleDegrees <= 2 && along >= -15 && along <= seam.lengthM + 15) {
              const key = [a, b].map((point) => point.map((value) => value.toFixed(3)).join(",")).sort().join("|");
              if (seen.has(key)) continue;
              seen.add(key);
              reproducedLength += edgeLength;
              longestPiece = Math.max(longestPiece, edgeLength);
            }
          }
        }
      }
      expect(reproducedLength, `seam ${seam.seamId} reproduced length`).toBeGreaterThanOrEqual(seam.lengthM * 0.5);
      expect(longestPiece, `seam ${seam.seamId} continuous piece`).toBeGreaterThanOrEqual(seam.lengthM * 0.6);
    }
  });

  it("recomputes live terrain/provenance registration to the walltop contract datum", () => {
    const shell = building("w339366929");
    const pad = measureTerrainPad(terrain, shell.footprint);
    const outerOrigin = newCabellOuterOriginElevationMeters(terrain);
    expect(outerOrigin).toBeCloseTo(NEWCABELL_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS, 12);
    expect(pad.min).toBeCloseTo(-18.755, 3);
    expect(pad.max).toBeCloseTo(-4.3636666666666395, 6);
    expect(outerOrigin + pad.base).toBeCloseTo(NEWCABELL_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y, 9);
  });

  it("reproduces the measured piecewise walltop termination deterministically without flattening gables", () => {
    expect(NEWCABELL_WALLTOP_KNOT_COUNT).toBe(148);
    expect(NEWCABELL_WALLTOP_TERMINATION_KNOTS).toHaveLength(148);
    expect(NEWCABELL_WALLTOP_TERMINATION_KNOTS.filter((knot) => knot.classification === "measured-gable-rake-profile").length).toBeGreaterThan(10);
    expect(NEWCABELL_WALLTOP_TERMINATION_KNOTS.filter((knot) => knot.classification.startsWith("conservative-interpolated-weak-coverage")).map((knot) => knot.runIndex)).toEqual([23, 23, 25, 25, 27, 27]);

    const shell = building("w339366929");
    const [cx, cz] = polygonCentroid(shell.footprint);
    const ring = localRing(shell, cx, cz, 88, 62, 0.5);
    const first = createNewCabellTerminationProfile(ring, cx, cz);
    const second = createNewCabellTerminationProfile(ring, cx, cz);
    expect(first.measuredKnotCount).toBe(148);
    expect(first.maximumProjectionErrorMeters).toBeLessThanOrEqual(0.1);
    expect(first.minimumY).toBeCloseTo(15.2013, 4);
    expect(first.maximumY).toBeCloseTo(21.7453, 4);
    for (const [edgeIndex, t] of [[0, 0.5], [3, 0.5], [7, 0.25], [17, 0.5], [39, 0.5], [46, 0.75]] as const) {
      expect(second.heightAtEdge(edgeIndex, t)).toBe(first.heightAtEdge(edgeIndex, t));
      expect(second.breakpointsForEdge(edgeIndex)).toEqual(first.breakpointsForEdge(edgeIndex));
    }
    const gableKnots = NEWCABELL_WALLTOP_TERMINATION_KNOTS.filter((knot) => knot.runIndex === 3);
    expect(Math.max(...gableKnots.map((knot) => knot.y)) - Math.min(...gableKnots.map((knot) => knot.y))).toBeGreaterThan(1.0);

    // Reproduce the actually emitted piecewise-linear wall top, not only the
    // full-resolution sampler. Interior samples avoid ownership-neutral exact
    // corner coincidences; perpendicular run ownership and the bounded 0.35m
    // render simplification must still keep every sampled measured run inside
    // the contract's ±0.5m termination gate.
    const emittedHeightAtLocalPoint = (x: number, z: number): number => {
      const projected = first.projectPoint([x, z]);
      const stops = [0, ...first.breakpointsForEdge(projected.edgeIndex), 1];
      for (let index = 0; index + 1 < stops.length; index += 1) {
        if (projected.edgeT < stops[index]! - 1e-8 || projected.edgeT > stops[index + 1]! + 1e-8) continue;
        const y0 = first.heightAtEdge(projected.edgeIndex, stops[index]!);
        const y1 = first.heightAtEdge(projected.edgeIndex, stops[index + 1]!);
        return y0 + (y1 - y0) * ((projected.edgeT - stops[index]!) / Math.max(1e-9, stops[index + 1]! - stops[index]!));
      }
      return first.heightAtEdge(projected.edgeIndex, projected.edgeT);
    };
    let reproductionSamples = 0;
    let greatestReproductionError = 0;
    for (let index = 0; index + 1 < NEWCABELL_WALLTOP_TERMINATION_KNOTS.length; index += 1) {
      const a = NEWCABELL_WALLTOP_TERMINATION_KNOTS[index]!;
      const b = NEWCABELL_WALLTOP_TERMINATION_KNOTS[index + 1]!;
      if (a.runIndex !== b.runIndex || a.pieceIndex !== b.pieceIndex) continue;
      for (const fraction of [0.1, 0.5, 0.9] as const) {
        const x = a.x + (b.x - a.x) * fraction - cx;
        const z = a.z + (b.z - a.z) * fraction - cz;
        const measuredY = a.y + (b.y - a.y) * fraction;
        greatestReproductionError = Math.max(greatestReproductionError, Math.abs(emittedHeightAtLocalPoint(x, z) - measuredY));
        reproductionSamples += 1;
      }
    }
    expect(reproductionSamples).toBeGreaterThan(300);
    expect(greatestReproductionError).toBeLessThanOrEqual(0.5);
  });

  it("keeps the measured roof ownership off exact negative-control neighbor shells", () => {
    for (const controlId of ["w339366928", "w339366927", "w44528563", "w339366931"]) {
      const control = building(controlId);
      const controlCenter = control.footprint.reduce<Vec2>((sum, point) => [sum[0] + point[0]! / control.footprint.length, sum[1] + point[1]! / control.footprint.length], [0, 0]);
      expect(NEWCABELL_ROOF_FACES.some((face) => faceContains(controlCenter, face)), controlId).toBe(false);
    }
    expect(building("w339366928").footprint).not.toEqual(building("w339366929").footprint);
  });
});
