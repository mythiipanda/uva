import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import {
  buildRotundaLandmark,
  ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE,
  ROTUNDA_MEASURED_HEIGHT_EVIDENCE,
  ROTUNDA_VERTICAL_PROPORTIONS,
} from "../src/game/world/landmarks/rotunda";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface RotundaGeometryStats {
  triangles: number;
  meshCount: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  frontMaxY: number;
  northPorticoMaxY: number;
  rearWingMaxY: number;
  vertexColored: boolean;
}

function measureRotunda(): RotundaGeometryStats {
  const materials = createWorldMaterials();
  const group = new THREE.Group();
  buildRotundaLandmark(group, [0, 0], world, materials);
  const rotunda = group.getObjectByName("landmark-rotunda");
  expect(rotunda).toBeTruthy();

  let triangles = 0;
  let meshCount = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let frontMaxY = 0;
  let northPorticoMaxY = 0;
  let rearWingMaxY = 0;
  let vertexColored = false;

  rotunda!.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshCount += 1;
    const position = child.geometry.getAttribute("position");
    vertexColored ||= child.geometry.hasAttribute("color");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      if (z > 9) frontMaxY = Math.max(frontMaxY, y);
      if (z < -12.5 && Math.abs(x) < 8) northPorticoMaxY = Math.max(northPorticoMaxY, y);
      if (z < -12.5 && Math.abs(x) >= 9) rearWingMaxY = Math.max(rearWingMaxY, y);
    }
  });

  materials.dispose();
  return {
    triangles: Math.round(triangles),
    meshCount,
    minY,
    maxY,
    minZ,
    maxZ,
    frontMaxY,
    northPorticoMaxY,
    rearWingMaxY,
    vertexColored,
  };
}

describe("Rotunda measured vertical proportions", () => {
  it("meets the measured peak plausibility band without treating the packed OSM height as authoritative", () => {
    const stats = measureRotunda();
    const [lowerBand, upperBand] = ROTUNDA_MEASURED_HEIGHT_EVIDENCE.plausibilityBandMeters;

    expect(ROTUNDA_MEASURED_HEIGHT_EVIDENCE.packedHeightMeters).toBeCloseTo(15.1, 2);
    expect(stats.maxY).toBeGreaterThanOrEqual(lowerBand);
    expect(stats.maxY).toBeLessThanOrEqual(upperBand);
    expect(stats.maxY).toBeCloseTo(ROTUNDA_MEASURED_HEIGHT_EVIDENCE.peakMeters, 1);
  });

  it("keeps podium, portico, drum, dome, cap, and rear massing in historically composed proportion", () => {
    const proportions = ROTUNDA_VERTICAL_PROPORTIONS;
    const entablatureHeight = proportions.portico.entablatureTopY - proportions.portico.entablatureBaseY;
    const pedimentRise = proportions.portico.pedimentApexY - proportions.portico.entablatureTopY;
    const roofMassingFraction =
      (ROTUNDA_MEASURED_HEIGHT_EVIDENCE.roofMassingMeters - proportions.dome.springingY) /
      (proportions.dome.crownY - proportions.dome.springingY);

    expect(proportions.podium.terraceY).toBeGreaterThanOrEqual(1.9);
    expect(proportions.podium.terraceY).toBeLessThanOrEqual(2.3);
    expect(proportions.portico.columnHeight).toBeGreaterThanOrEqual(8.5);
    expect(proportions.portico.columnHeight).toBeLessThanOrEqual(8.9);
    expect(proportions.portico.columnHeight).toBeGreaterThan(ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.porticoColumnShaftMeters);
    expect(proportions.portico.columnHeight - ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.porticoColumnShaftMeters).toBeLessThan(1.8);
    expect(proportions.portico.entablatureBaseY).toBeCloseTo(proportions.podium.terraceY + proportions.portico.columnHeight, 5);
    // HABS sheet 1 prints a 5'-4" portico entablature; retain the exact
    // measured conversion rather than the former oversized generic classical mass.
    expect(entablatureHeight).toBeCloseTo((5 + 4 / 12) * 0.3048, 5);
    expect(pedimentRise).toBeGreaterThan(3.4);
    expect(pedimentRise).toBeLessThan(4.2);
    expect(proportions.drum.orderTopY).toBeCloseTo(proportions.portico.entablatureTopY, 5);
    expect(proportions.portico.pedimentApexY).toBeLessThan(proportions.dome.springingY);
    expect(proportions.dome.springingY - proportions.portico.pedimentApexY).toBeGreaterThan(1.4);
    expect(proportions.dome.springingY - proportions.portico.pedimentApexY).toBeLessThan(1.8);
    expect(proportions.dome.springingY).toBeCloseTo(ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.wallBeforeDomeMeters, 5);
    expect(proportions.dome.crownY - proportions.dome.springingY).toBeCloseTo(ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.domeRiseMeters, 5);
    expect(roofMassingFraction).toBeGreaterThan(0.32);
    expect(roofMassingFraction).toBeLessThan(0.48);
    expect(proportions.cap.peakY - proportions.dome.crownY).toBeGreaterThan(0.45);
    expect(proportions.cap.peakY - proportions.dome.crownY).toBeLessThan(1.1);
    expect(proportions.rearMassing.roofY).toBeLessThan(proportions.dome.springingY * 0.45);
    expect(proportions.portico.southDepth / proportions.portico.northDepth).toBeGreaterThan(1.7);
    expect(proportions.portico.southDepth / proportions.portico.northDepth).toBeLessThan(2.2);
  });

  it("pairs the deep Lawn portico with a shallower north portico and low rear wings", () => {
    const stats = measureRotunda();

    expect(stats.maxZ).toBeGreaterThan(20);
    expect(stats.minZ).toBeLessThan(-18);
    expect(ROTUNDA_VERTICAL_PROPORTIONS.portico.southDepth).toBeGreaterThan(ROTUNDA_VERTICAL_PROPORTIONS.portico.northDepth);
    expect(stats.frontMaxY).toBeGreaterThan(16.1);
    expect(stats.northPorticoMaxY).toBeGreaterThan(16.1);
    expect(stats.rearWingMaxY).toBeGreaterThan(5.5);
    expect(stats.rearWingMaxY).toBeLessThan(8);
  });

  it("winds the shallow spherical-cap dome outward without degenerate shell triangles", () => {
    const materials = createWorldMaterials();
    const group = new THREE.Group();
    buildRotundaLandmark(group, [0, 0], world, materials);
    const mesh = group.getObjectByName("landmark-rotunda-body") as THREE.Mesh;
    const position = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.index;
    expect(index).toBeTruthy();

    const springingY = ROTUNDA_VERTICAL_PROPORTIONS.dome.springingY;
    const crownY = ROTUNDA_VERTICAL_PROPORTIONS.dome.crownY;
    const radius = ROTUNDA_VERTICAL_PROPORTIONS.dome.radius;
    let shellTriangles = 0;
    let degenerateTriangles = 0;
    let inwardTriangles = 0;
    for (let triangle = 0; triangle < index!.count; triangle += 3) {
      const points = [0, 1, 2].map((offset) => {
        const vertex = index!.getX(triangle + offset);
        return new THREE.Vector3(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
      });
      const ys = points.map((point) => point.y);
      const radii = points.map((point) => Math.hypot(point.x, point.z));
      if (Math.min(...ys) < springingY - 0.01 || Math.max(...ys) > crownY + 0.01) continue;
      if (Math.max(...radii) > radius + 0.05 || Math.max(...radii) < 1) continue;
      shellTriangles += 1;
      const [pa, pb, pc] = points as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const normal = pb.clone().sub(pa).cross(pc.clone().sub(pa));
      if (normal.lengthSq() < 1e-10) {
        degenerateTriangles += 1;
        continue;
      }
      normal.normalize();
      const midpoint = pa.clone().add(pb).add(pc).divideScalar(3);
      const radialLength = Math.hypot(midpoint.x, midpoint.z);
      const radialDot = radialLength > 0.001
        ? (normal.x * midpoint.x + normal.z * midpoint.z) / radialLength
        : 0;
      if (normal.y <= 0 || radialDot < -0.05) inwardTriangles += 1;
    }
    materials.dispose();

    expect(shellTriangles).toBe(840);
    expect(degenerateTriangles).toBe(0);
    expect(inwardTriangles).toBe(0);
  });

  it("stays merged, vertex-colored, and inside the exact bounded Rotunda triangle budget", () => {
    const stats = measureRotunda();

    expect(stats.meshCount).toBe(1);
    expect(stats.vertexColored).toBe(true);
    // +139 triangles over the pre-R3ROTUNDA1 baseline (9,930) add the measured
    // south-elevation sash/pedimented-head/passage/dentil-shadow construction
    // after the simpler evidence-backed crown cap offsets part of that cost.
    // The single merged mesh and 10,250 Rotunda cap remain unchanged.
    expect(stats.triangles).toBe(10069);
    expect(stats.triangles).toBeLessThanOrEqual(10250);
  });

  it("annotates opening construction as derived rather than surveyed ornament", () => {
    const materials = createWorldMaterials();
    const group = new THREE.Group();
    buildRotundaLandmark(group, [0, 0], world, materials);
    const rotunda = group.getObjectByName("landmark-rotunda")!;

    expect(rotunda.userData.features).toMatchObject({
      recessedDrumWindowApertures: true,
      recessedLowerArchedOpenings: true,
      recessedPorticoDoorLeaves: true,
      drumWindowRevealMeters: 0.16,
    });
    expect(rotunda.userData.provenance.openingConstruction.classification).toContain("derived");
    expect(rotunda.userData.provenance.openingConstruction.annotation).toContain("No voussoir");
    materials.dispose();
  });
});
