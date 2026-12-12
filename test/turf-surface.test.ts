import * as THREE from "three";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildGroundCover,
  generateNearTurfEntries,
  NEAR_TURF_QUALITY_CONFIG,
} from "../src/game/world/groundCover";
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

function lawnOptions(world: WorldSnapshot, centerX = 21, centerZ = 21) {
  const axis = { ox: 0, oz: -70, dx: 0, dz: 1, length: 140 };
  return {
    centerX,
    centerZ,
    quality: "high" as const,
    detail: detailFor(world),
    lawnAreaId: "test-lawn",
    axis,
    lawnLayout: { axis, areaId: "test-lawn", breaks: [], minT: 0, maxT: 140, minL: -60, maxL: 60 },
  };
}

describe("walking-scale turf surface finish", () => {
  it("keeps pristine near-field coverage continuous beyond the inner carpet instead of culling outer-ring holes", () => {
    const world = turfWorld();
    const entries = generateNearTurfEntries(lawnOptions(world));
    const config = NEAR_TURF_QUALITY_CONFIG.high;
    const occupied = new Set(entries.map((entry) => `${Math.round(entry.x / config.spacing - 0.5)},${Math.round(entry.z / config.spacing - 0.5)}`));
    const radius = config.radius * 0.9;
    let expected = 0;
    let missing = 0;
    for (let ix = Math.floor((21 - radius) / config.spacing); ix <= Math.ceil((21 + radius) / config.spacing); ix += 1) {
      for (let iz = Math.floor((21 - radius) / config.spacing); iz <= Math.ceil((21 + radius) / config.spacing); iz += 1) {
        const x = (ix + 0.5) * config.spacing;
        const z = (iz + 0.5) * config.spacing;
        if (Math.hypot(x - 21, z - 21) > radius) continue;
        expected += 1;
        if (!occupied.has(`${ix},${iz}`)) missing += 1;
      }
    }
    expect(expected).toBeGreaterThan(900);
    expect(missing).toBe(0);
  });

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
    const near = cover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const cornerHeights = near.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute;
    const cornerNormalX = near.geometry.getAttribute("uvaTurfCornerNormalX") as THREE.InstancedBufferAttribute;
    const cornerNormalY = near.geometry.getAttribute("uvaTurfCornerNormalY") as THREE.InstancedBufferAttribute;
    const cornerNormalZ = near.geometry.getAttribute("uvaTurfCornerNormalZ") as THREE.InstancedBufferAttribute;
    expect(near.count).toBeGreaterThan(0);

    const matrix = new THREE.Matrix4();
    near.getMatrixAt(0, matrix);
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

  it("keeps autumn residential green carriers perceptually green rather than dry khaki", () => {
    const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const productionDetail = createGroundDetailLookup(productionWorld.areas, productionWorld.lines, productionWorld.points);
    const cover = buildGroundCover(productionWorld, undefined, { groundDetail: productionDetail });
    cover.updateView(-78, 570);
    cover.setSeason("autumn");
    const near = cover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const colors = near.instanceColor;
    expect(colors).not.toBeNull();
    expect(near.count).toBeGreaterThan(1000);
    let red = 0;
    let green = 0;
    let blue = 0;
    for (let i = 0; i < near.count; i += 1) {
      red += colors!.getX(i);
      green += colors!.getY(i);
      blue += colors!.getZ(i);
    }
    red /= near.count;
    green /= near.count;
    blue /= near.count;
    expect(green / red).toBeGreaterThan(1.25);
    expect(green / blue).toBeGreaterThan(2.0);
    cover.dispose();
  });

  it("keeps canonical near-carrier instance albedo narrow because continuous shader noise owns patch tone", () => {
    const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const productionDetail = createGroundDetailLookup(productionWorld.areas, productionWorld.lines, productionWorld.points);
    const cover = buildGroundCover(productionWorld, undefined, { groundDetail: productionDetail });
    cover.updateView(-96, 28);
    cover.setSeason("autumn");
    const near = cover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const colors = near.instanceColor;
    expect(colors).not.toBeNull();
    expect(near.count).toBeGreaterThan(1000);
    let minLuminance = Infinity;
    let maxLuminance = 0;
    for (let i = 0; i < near.count; i += 1) {
      const luminance = colors!.getX(i) * 0.2126 + colors!.getY(i) * 0.7152 + colors!.getZ(i) * 0.0722;
      minLuminance = Math.min(minLuminance, luminance);
      maxLuminance = Math.max(maxLuminance, luminance);
    }
    // The remaining spread is only the wide semantic mowing-pass response.
    // Redundant maintenance-noise, wear, and edge albedo must stay out of
    // instance color because one constant color per axis-aligned carrier is
    // exactly the rectangular quantization ownership proved by TURFPROBE1.
    expect(maxLuminance - minLuminance).toBeLessThan(0.02);
    cover.dispose();
  });

  it("serializes browser proof ownership inside the proof command path", () => {
    const proof = readFileSync("scripts/proof-turf-surface.mjs", "utf8");
    expect(proof).toContain('PROOF_LOCK_OWNER = "groundcover-realism-v1"');
    expect(proof.indexOf("acquireBrowserProofLock();")).toBeGreaterThanOrEqual(0);
    expect(proof.indexOf("acquireBrowserProofLock();")).toBeLessThan(proof.indexOf("chromium.launch"));
    expect(proof).toContain('writeFileSync(path.join(PROOF_LOCK_DIR, "owner"), PROOF_LOCK_OWNER)');
    for (const viewId of ["central-lawn-eye-level", "close-turf-glancing", "colonnade-edge-context", "new-cabell-slope-control", "ordinary-grass-control"]) {
      expect(proof).toContain(viewId);
    }
    expect(proof).toContain("lowerHalfHighFrequencyResidualMean");
    expect(proof).toContain("totalTurfTriangles");
    expect(proof).toContain("meanWebglRenderMsDelta");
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
    const terrainMaterial = readFileSync("src/game/render/materials.ts", "utf8");
    expect(terrainMaterial).toContain("uvaTurfCellJitter");
    expect(terrainMaterial).toContain("uvaTurfScreenDerivativeX");
    expect(terrainMaterial).not.toContain("uvaTurfFiberPhaseA");
  });
});
