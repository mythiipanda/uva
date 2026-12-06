import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const kerchofBuilding = world.buildings.find((building) => building.id === "w44528119")!;

function kerchofOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(kerchofBuilding));
  return snapshot;
}

function buildKerchof(materials: WorldMaterials, terrain = false): { object: THREE.Object3D; consumed: Set<string> } {
  const result = buildLandmarks(
    kerchofOnlyWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
  const object = result.group.getObjectByName("landmark-kerchof-hall");
  expect(object).toBeTruthy();
  return { object: object!, consumed: result.consumedBuildingIds };
}

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

function triangleAreas(object: THREE.Object3D, materials: WorldMaterials): { slopedRoofArea: number; glassArea: number } {
  let slopedRoofArea = 0;
  let glassArea = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    for (let i = 0; i < positions.count; i += 3) {
      a.fromBufferAttribute(positions, i);
      b.fromBufferAttribute(positions, i + 1);
      c.fromBufferAttribute(positions, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const area = ab.cross(ac).length() / 2;
      const ny = (normals.getY(i) + normals.getY(i + 1) + normals.getY(i + 2)) / 3;
      if (child.material === materials.window) glassArea += area;
      else if (ny > 0.25 && ny < 0.985 && (a.y + b.y + c.y) / 3 > 12) slopedRoofArea += area;
    }
  });
  return { slopedRoofArea, glassArea };
}

function pointInPolygon(x: number, z: number, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i]!;
    const [xj, zj] = ring[j]!;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToRing(x: number, z: number, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const [ax, az] = ring[i]!;
    const [bx, bz] = ring[(i + 1) % ring.length]!;
    const dx = bx - ax;
    const dz = bz - az;
    const length2 = dx * dx + dz * dz;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

function localFootprint(): Vec2[] {
  let cx = 0;
  let cz = 0;
  for (const point of kerchofBuilding.footprint) {
    cx += point[0] / kerchofBuilding.footprint.length;
    cz += point[1] / kerchofBuilding.footprint.length;
  }
  return kerchofBuilding.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]);
}

describe("Kerchof Hall landmark reconstruction", () => {
  it("replaces the generic hipped fabric building with a merged Georgian/Federal evidence-backed landmark at bounded cost", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildKerchof(materials);
    expect(consumed.has(kerchofBuilding.id)).toBe(true);
    expect(meshCount(object)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(500);
    expect(triangles).toBeLessThan(1200);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      osmWayId: "w44528119",
      georgianFederalDormitoryMassing: true,
      centralPedimentedPavilion: true,
      pedimentOculus: true,
      tuscanInspiredNorthPortico: true,
      moldedBrickWaterTable: true,
      classicalEntablature: true,
      punchedWoodSashRhythm: true,
      crossGabledSlateRoof: true,
      lowHippedWingRoofs: true,
      pairedBrickChimneys: 2,
      measuredHeightEvidence: true,
    });
    expect(object.userData.evidenceSources.join("\n")).toContain("2025UVAHPFPBuildInvForms");
    expect(object.userData.evidenceSources.join("\n")).toContain("way/44528119");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("building:levels=2");
  });

  it("has readable glass rhythm and a real pitched slate roofscape rather than a flat extrusion", () => {
    const materials = createWorldMaterials();
    const { object } = buildKerchof(materials);
    const { slopedRoofArea, glassArea } = triangleAreas(object, materials);
    expect(slopedRoofArea).toBeGreaterThan(200);
    expect(glassArea).toBeGreaterThan(120);
  });

  it("keeps massing on the measured OSM footprint with only portico, step, cornice, and roof overhang exceptions", () => {
    const materials = createWorldMaterials();
    const { object } = buildKerchof(materials);
    const ring = localFootprint();
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const z = positions.getZ(i);
        const inside = pointInPolygon(x, z, ring);
        const distance = distanceToRing(x, z, ring);
        expect(inside || distance <= 2.6).toBe(true);
      }
    });
  });

  it("uses the measured wall-height evidence and anchors the skirt into the strongly sloping terrain pad", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const { object } = buildKerchof(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBeCloseTo(fit.padBase, 5);
    expect(fit.padMax - fit.padMin).toBeGreaterThan(4);
    expect(fit.measuredWallHeightMeters).toBeCloseTo(12.3, 5);
    expect(fit.wallTopY).toBeCloseTo(12.3, 5);
    expect(fit.modeledRoofPeakY).toBeGreaterThan(fit.wallTopY + 2.5);
    expect(fit.modeledRoofPeakY).toBeLessThan(15.6);

    let minY = Infinity;
    let maxY = -Infinity;
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        minY = Math.min(minY, positions.getY(i));
        maxY = Math.max(maxY, positions.getY(i));
      }
    });
    expect(minY).toBeLessThanOrEqual(-fit.skirtDepth + 0.01);
    expect(maxY).toBeLessThan(15.7);
  });
});
