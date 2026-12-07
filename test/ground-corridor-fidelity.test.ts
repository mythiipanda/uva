import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { GRASS } from "../src/game/materials/palette";
import { createSink } from "../src/game/render/merge";
import { buildGroundCover } from "../src/game/world/groundCover";
import { createGroundDetailLookup } from "../src/game/world/ground-detail";
import { pushFlatRibbonTo } from "../src/game/world/ribbons";
import type { TerrainSampler } from "../src/game/world/terrain-sampler";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function turfWorld() {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -60, minZ: -60, maxX: 60, maxZ: 60 };
  world.areas.push({
    id: "test-lawn",
    kind: "grass",
    outline: [[-50, -50], [50, -50], [50, 50], [-50, 50]],
  });
  return world;
}

describe("ground corridor fidelity redesign", () => {
  it("keeps near turf carriers tangent-planar on nonlinear terrain instead of folding along triangulation diagonals", () => {
    const world = turfWorld();
    const terrain: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: (x, z) => 0.012 * x * x + 0.018 * z,
      cellSizeAt: () => 2,
    };
    const cover = buildGroundCover(world, terrain, { groundDetail: createGroundDetailLookup(world.areas, world.lines, world.points) });
    cover.updateView(21, 21);
    const near = cover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const cornerHeights = near.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute;
    expect(near.count).toBeGreaterThan(100);
    const matrix = new THREE.Matrix4();
    near.getMatrixAt(0, matrix);
    const centerX = matrix.elements[12]!;
    const centerZ = matrix.elements[14]!;
    const width = matrix.elements[0]!;
    const half = width / 2;
    const span = 2;
    const dhdx = (terrain.sampleHeight(centerX + span, centerZ) - terrain.sampleHeight(centerX - span, centerZ)) / (span * 2);
    const dhdz = (terrain.sampleHeight(centerX, centerZ + span) - terrain.sampleHeight(centerX, centerZ - span)) / (span * 2);
    expect(cornerHeights.getX(0)).toBeCloseTo(dhdx * -half + dhdz * -half, 6);
    expect(cornerHeights.getZ(0)).toBeCloseTo(dhdx * half + dhdz * half, 6);
    expect(cornerHeights.getX(0)).not.toBeCloseTo(terrain.sampleHeight(centerX - half, centerZ - half) - terrain.sampleHeight(centerX, centerZ), 4);
    cover.dispose();
  });

  it("uses the design-contract living Lawn green rather than the prior yellow-olive flat field color", () => {
    expect(GRASS).toBe(0x6f9a4a);
  });

  it("bounds ribbon vertex tint so hardscape grain is continuous shader detail rather than faceted quilting", () => {
    const sink = createSink();
    pushFlatRibbonTo([[0, 0], [80, 0]], 2.4, 0.08, 0x835147, () => sink, 37, 1);
    const base = new THREE.Color(0x835147);
    let maxDeviation = 0;
    for (let i = 0; i < sink.colors.length; i += 3) {
      const deviation = Math.max(
        Math.abs(sink.colors[i]! / base.r - 1),
        Math.abs(sink.colors[i + 1]! / base.g - 1),
        Math.abs(sink.colors[i + 2]! / base.b - 1),
      );
      maxDeviation = Math.max(maxDeviation, deviation);
    }
    expect(sink.triangleCount).toBeGreaterThan(0);
    expect(maxDeviation).toBeGreaterThan(0.0005);
    expect(maxDeviation).toBeLessThan(0.035);
  });
});
