import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createSink } from "../src/game/render/merge";
import {
  buildStraightSkeletonRoof,
  pushStraightSkeletonRoof,
  resolveStraightSkeletonRise,
  type StraightSkeletonRoofModel,
} from "../src/game/world/roof-skeleton";

const L_SHAPE: [number, number][] = [[0, 0], [12, 0], [12, 5], [5, 5], [5, 10], [0, 10]];

function requireModel(result: ReturnType<typeof buildStraightSkeletonRoof>): StraightSkeletonRoofModel {
  expect(result.model).not.toBeNull();
  return result.model!;
}

describe("straight-skeleton ordinary roofs", () => {
  it("decomposes an L-shaped footprint into multiple skeleton planes instead of one centroid fan", () => {
    const model = requireModel(buildStraightSkeletonRoof({
      buildingId: "roof-test-l-shape",
      outline: L_SHAPE,
      wallHeight: 8,
      overhang: 0.25,
    }));

    expect(model.quality).toBe("exact");
    expect(model.holeMode).toBe("none");
    expect(model.faces.length).toBeGreaterThanOrEqual(6);
    expect(model.pitch).toBeCloseTo(0.42, 5);
    expect(model.rise).toBeCloseTo(model.horizontalRun * 0.42, 5);

    const highPoints = new Set<string>();
    for (const face of model.faces) {
      for (const vertex of face.vertices) {
        if (vertex.distance > model.maxDistance * 0.65) highPoints.add(`${vertex.x.toFixed(4)},${vertex.z.toFixed(4)}`);
      }
    }
    expect(highPoints.size).toBeGreaterThanOrEqual(2);
  });

  it("is numerically stable when the same footprint is far from the local origin", () => {
    const shifted = L_SHAPE.map(([x, z]) => [x + 1000, z - 700] as [number, number]);
    const local = requireModel(buildStraightSkeletonRoof({
      buildingId: "roof-test-local",
      outline: L_SHAPE,
      wallHeight: 8,
      overhang: 0.25,
    }));
    const remote = requireModel(buildStraightSkeletonRoof({
      buildingId: "roof-test-remote",
      outline: shifted,
      wallHeight: 8,
      overhang: 0.25,
    }));

    expect(remote.faces).toHaveLength(local.faces.length);
    expect(remote.maxDistance).toBeCloseTo(local.maxDistance, 5);
    expect(remote.rise).toBeCloseTo(local.rise, 5);
    expect(remote.pitch).toBeCloseTo(local.pitch, 5);

    const localMinX = Math.min(...local.faces.flatMap((face) => face.vertices.map((vertex) => vertex.x)));
    const remoteMinX = Math.min(...remote.faces.flatMap((face) => face.vertices.map((vertex) => vertex.x)));
    expect(remoteMinX - localMinX).toBeCloseTo(1000, 4);
  });

  it("emits upward-facing roof triangles whose geometric and shading normals agree", () => {
    const model = requireModel(buildStraightSkeletonRoof({
      buildingId: "roof-test-normal-orientation",
      outline: L_SHAPE,
      wallHeight: 8,
      overhang: 0.25,
    }));
    const sink = createSink();
    const triangles = pushStraightSkeletonRoof(sink, model, 8, 0x555b63);

    expect(triangles).toBeGreaterThanOrEqual(model.faces.length);
    expect(sink.triangleCount).toBe(triangles);
    for (let i = 0; i < sink.positions.length; i += 9) {
      const ax = sink.positions[i]!;
      const ay = sink.positions[i + 1]!;
      const az = sink.positions[i + 2]!;
      const bx = sink.positions[i + 3]!;
      const by = sink.positions[i + 4]!;
      const bz = sink.positions[i + 5]!;
      const cx = sink.positions[i + 6]!;
      const cy = sink.positions[i + 7]!;
      const cz = sink.positions[i + 8]!;
      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      const geometricX = aby * acz - abz * acy;
      const geometricY = abz * acx - abx * acz;
      const geometricZ = abx * acy - aby * acx;
      const nx = sink.normals[i]!;
      const ny = sink.normals[i + 1]!;
      const nz = sink.normals[i + 2]!;
      expect(ny).toBeGreaterThan(0);
      expect(geometricX * nx + geometricY * ny + geometricZ * nz).toBeGreaterThan(0);
    }
  });

  it("preserves a courtyard hole as open roof geometry when the exact skeleton succeeds", () => {
    const model = requireModel(buildStraightSkeletonRoof({
      buildingId: "roof-test-courtyard",
      outline: [[0, 0], [20, 0], [20, 20], [0, 20]],
      holes: [[[8, 8], [8, 12], [12, 12], [12, 8]]],
      wallHeight: 8,
      overhang: 0.25,
    }));

    expect(model.quality).toBe("exact");
    expect(model.holeMode).toBe("preserved");
    expect(model.faces.length).toBeGreaterThanOrEqual(8);
    let overhangingEaveVertices = 0;
    for (const face of model.faces) {
      for (const vertex of face.vertices) {
        const insideHole = vertex.x > 8.001 && vertex.x < 11.999 && vertex.z > 8.001 && vertex.z < 11.999;
        if (!insideHole) continue;
        overhangingEaveVertices += 1;
        const depthIntoCourtyard = Math.min(vertex.x - 8, 12 - vertex.x, vertex.z - 8, 12 - vertex.z);
        expect(depthIntoCourtyard).toBeLessThanOrEqual(0.251);
      }
    }
    expect(overhangingEaveVertices).toBeGreaterThan(0);
    expect(model.pitch * model.overhang - model.eaveDrop).toBeLessThan(1e-6);
  });

  it("uses progressive coarsening to rescue a numerically degenerate real-world footprint", () => {
    const result = buildStraightSkeletonRoof({
      buildingId: "roof-test-degenerate-real-footprint",
      outline: [[-636, 1517.8], [-641, 1521.9], [-643, 1519.4], [-645.6, 1521.6], [-648.9, 1517.6], [-647.9, 1516.7], [-650.6, 1513.3], [-644.1, 1507.9], [-641.4, 1511.2], [-640.6, 1510.5], [-638.8, 1512.7], [-639.6, 1513.4]],
      wallHeight: 6.4,
      overhang: 0.2,
    });
    const model = requireModel(result);

    expect(result.attempts).toBeGreaterThan(1);
    expect(model.quality).toBe("coarse");
    expect(model.faces.length).toBeGreaterThanOrEqual(6);
    expect(Number.isFinite(model.maxDistance)).toBe(true);
  });

  it("uses measured peak evidence inside a pitch gate instead of forcing implausibly steep complex roofs", () => {
    expect(resolveStraightSkeletonRise("w44528119", 12.3, 20)).toBeCloseTo(17.76 - 12.3, 5);
    expect(resolveStraightSkeletonRise("w44528119", 12.3, 7.03)).toBeCloseTo(7.03 * 0.56, 5);
    expect(resolveStraightSkeletonRise("w341563351", 4, 2)).toBeCloseTo(5.74 - 4, 5);
    expect(resolveStraightSkeletonRise("unmeasured-roof-test", 10, 10)).toBeCloseTo(4.2, 5);
    expect(resolveStraightSkeletonRise("unmeasured-roof-test", 10, 20)).toBeCloseTo(4.5, 5);
  });

  it("keeps simple rectangular pitched roofs on the legacy hip and gable paths", () => {
    const input: WorldBuilding = {
      id: "roof-test-rectangular-control",
      footprint: [[0, 0], [16, 0], [16, 10], [0, 10]],
      height: 7,
      kind: "residential",
      roof: "gabled",
      material: "brick",
    };
    const outcomes: unknown[] = [];
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, input, undefined, undefined, (outcome) => outcomes.push(outcome));

    expect(outcomes).toHaveLength(0);
    expect(chunks.sinkFor(8, 5, "solid").triangleCount).toBeGreaterThan(0);
  });
});
