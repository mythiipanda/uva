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
    expect(entablatureHeight).toBeGreaterThan(2.0);
    expect(entablatureHeight).toBeLessThan(2.5);
    expect(pedimentRise).toBeGreaterThan(3.4);
    expect(pedimentRise).toBeLessThan(4.2);
    expect(proportions.drum.orderTopY).toBeCloseTo(proportions.portico.entablatureTopY, 5);
    expect(proportions.portico.pedimentApexY).toBeLessThan(proportions.dome.springingY);
    expect(proportions.dome.springingY - proportions.portico.pedimentApexY).toBeGreaterThan(0.6);
    expect(proportions.dome.springingY - proportions.portico.pedimentApexY).toBeLessThan(1.25);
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
    expect(stats.frontMaxY).toBeGreaterThan(16.4);
    expect(stats.northPorticoMaxY).toBeGreaterThan(16.4);
    expect(stats.rearWingMaxY).toBeGreaterThan(5.5);
    expect(stats.rearWingMaxY).toBeLessThan(8);
  });

  it("stays merged, vertex-colored, and inside the exact bounded Rotunda triangle budget", () => {
    const stats = measureRotunda();

    expect(stats.meshCount).toBe(1);
    expect(stats.vertexColored).toBe(true);
    expect(stats.triangles).toBe(8164);
    expect(stats.triangles).toBeLessThanOrEqual(8200);
  });
});
