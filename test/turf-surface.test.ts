import * as THREE from "three";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGroundCover } from "../src/game/world/groundCover";
import { createGroundDetailLookup } from "../src/game/world/ground-detail";
import type { TerrainSampler } from "../src/game/world/terrain-sampler";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

function turfWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -80, minZ: -80, maxX: 110, maxZ: 80 };
  world.areas.push({
    id: "test-lawn",
    kind: "grass",
    outline: [[-60, -60], [60, -60], [60, 60], [-60, 60]],
  });
  return world;
}

function detailFor(world: WorldSnapshot) {
  return createGroundDetailLookup(world.areas, world.lines, world.points);
}

describe("walking-scale turf surface finish", () => {
  it("uses exact shared terrain corner heights with smooth inverse-transpose corner normals on nonlinear terrain", () => {
    const world = turfWorld();
    const heightAt = (x: number, z: number) => x * 0.11 + z * z * 0.018 + Math.sin(x * 0.2) * 0.03;
    const terrain: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: heightAt,
      cellSizeAt: () => 2,
    };
    const cover = buildGroundCover(world, terrain, { groundDetail: detailFor(world) });
    cover.updateView(21, 21);
    const grass = cover.group.getObjectByName("grass-tufts") as THREE.InstancedMesh;
    const cornerHeights = grass.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute;
    const cornerNormalX = grass.geometry.getAttribute("uvaTurfCornerNormalX") as THREE.InstancedBufferAttribute;
    const cornerNormalY = grass.geometry.getAttribute("uvaTurfCornerNormalY") as THREE.InstancedBufferAttribute;
    const cornerNormalZ = grass.geometry.getAttribute("uvaTurfCornerNormalZ") as THREE.InstancedBufferAttribute;
    expect(grass.count).toBeGreaterThan(0);

    const matrix = new THREE.Matrix4();
    grass.getMatrixAt(0, matrix);
    const e = matrix.elements;
    const centerX = e[12]!;
    const centerZ = e[14]!;
    const width = e[0]!;
    const halfWidth = width / 2;
    const centerGround = heightAt(centerX, centerZ);
    const cornerX = [-1, 1, 1, -1];
    const cornerZ = [-1, -1, 1, 1];
    const worldNormalZ: number[] = [];
    for (let corner = 0; corner < 4; corner += 1) {
      const x = centerX + cornerX[corner]! * halfWidth;
      const z = centerZ + cornerZ[corner]! * halfWidth;
      expect(cornerHeights.getComponent(0, corner)).toBeCloseTo(heightAt(x, z) - centerGround, 6);
      const span = 1;
      const dhdx = (heightAt(x + span, z) - heightAt(x - span, z)) / (span * 2);
      const dhdz = (heightAt(x, z + span) - heightAt(x, z - span)) / (span * 2);
      const invLength = 1 / Math.hypot(dhdx, 1, dhdz);
      expect(cornerNormalX.getComponent(0, corner) / width).toBeCloseTo(-dhdx * invLength, 5);
      expect(cornerNormalY.getComponent(0, corner)).toBeCloseTo(invLength, 5);
      expect(cornerNormalZ.getComponent(0, corner) / width).toBeCloseTo(-dhdz * invLength, 5);
      worldNormalZ.push(-dhdz * invLength);
    }
    expect(Math.max(...worldNormalZ) - Math.min(...worldNormalZ)).toBeGreaterThan(0.00001);
    cover.dispose();
  });

  it("serializes browser proof ownership inside the proof command path", () => {
    const proof = readFileSync("scripts/proof-turf-surface.mjs", "utf8");
    expect(proof).toContain('PROOF_LOCK_OWNER = "r1turfsub1-near-removal"');
    expect(proof.indexOf("await acquireBrowserProofLock()")).toBeGreaterThanOrEqual(0);
    expect(proof.indexOf("await acquireBrowserProofLock()")).toBeLessThan(proof.indexOf("chromium.launch"));
    for (const viewId of ["firstscreen-controlled", "close-turf-glancing", "central-lawn-eye-level", "ordinary-grass-control", "hardscape-paver-control"]) {
      expect(proof).toContain(viewId);
    }
    expect(proof).toContain("lowerHalfHighFrequencyResidualMean");
    expect(proof).toContain("totalTurfTriangles");
    expect(proof).toContain("meanWebglRenderMsDelta");
    expect(proof).toContain("negativeMaskFile");
    expect(proof).toContain("near-turf-clumps");
  });

  it("uses finite jittered rotated blade cells rather than noise-warped contour, lattice, or corduroy grain", () => {
    const source = readFileSync("src/game/world/groundCover.ts", "utf8");
    expect(source).toContain("uvaTurfFiberCell = floor");
    expect(source).toContain("uvaTurfCellJitter");
    expect(source).toContain("uvaTurfLayer < 3");
    expect(source).toContain("48.0 - float(uvaTurfLayer) * 10.5");
    expect(source).toContain("uvaTurfSunward");
    expect(source).toContain("uvaTurfBladeTaper");
    expect(source).toContain("smoothstep(0.004 * uvaTurfLayerScale, 0.018 * uvaTurfLayerScale, uvaTurfLayerPitch)");
    expect(source).toContain("smoothstep(5.0, 18.0, uvaTurfDistance)");
    expect(source).toContain("uvaTurfDensityNoise");
    expect(source).toContain("uvaTurfDryBroad");
    expect(source).toContain("turf-distance-fade-v24-turfgrade1-macrostructure1");
    expect(source).toContain("uvaValueNoise(uvaTurfP * 1.45 + vec2(2.8, 7.4))");
    expect(source).toContain("0.72 + smoothstep(0.18, 0.86, uvaTurfDensityNoise) * 0.28");
    expect(source).toContain("uvaValueNoise(uvaTurfFillUv * 180.0 + vec2(31.7, 9.2))");
    expect(source).toContain("uvaTurfFillTips * 0.62 - uvaTurfFillGaps * 0.82 + 0.045");
    expect(source).toContain("uvaTurfFillCentered * 0.42");
    expect(source).toContain("uvaTurfFillCentered * (1.0 - uvaTurfWearAmount * 0.35) * 0.08");
    expect(source).toContain("uvaTurfMowingCentered");
    expect(source).toContain("vUvaTurfMowingParams");
    expect(source).toContain("vUvaTurfWear");
    expect(source).not.toContain("uvaTurfFiberPhaseA");
    expect(source).not.toContain("uvaTurfFiberNoise = uvaValueNoise");
    expect(source).not.toContain("generateNearTurfEntries");
    expect(source).not.toContain("NEAR_TURF_QUALITY_CONFIG");
    expect(source).not.toContain("near-turf-clumps");
    const terrainMaterial = readFileSync("src/game/render/materials.ts", "utf8");
    expect(terrainMaterial).toContain("uvaTurfCellJitter");
    expect(terrainMaterial).toContain("uvaTurfScreenDerivativeX");
    expect(terrainMaterial).not.toContain("uvaTurfFiberPhaseA");
  });
});
