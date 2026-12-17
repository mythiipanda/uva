import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { polygonCentroid } from "../src/game/world/geo";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const gilmerBuilding = world.buildings.find((building) => building.id === "w44528558")!;

function gilmerOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(gilmerBuilding));
  return snapshot;
}

function buildGilmer(materials: WorldMaterials, terrain = false): { object: THREE.Object3D; consumed: Set<string> } {
  const result = buildLandmarks(
    gilmerOnlyWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
  const object = result.group.getObjectByName("landmark-gilmer-hall");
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

function triangleAreas(object: THREE.Object3D, materials: WorldMaterials): { verticalGlassArea: number; highRoofArea: number } {
  let verticalGlassArea = 0;
  let highRoofArea = 0;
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
      const y = (a.y + b.y + c.y) / 3;
      if (child.material === materials.window && Math.abs(ny) < 0.5) verticalGlassArea += area;
      if (child.material !== materials.window && ny > 0.95 && y > 7.2) highRoofArea += area;
    }
  });
  return { verticalGlassArea, highRoofArea };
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
  const [cx, cz] = polygonCentroid(gilmerBuilding.footprint);
  return gilmerBuilding.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]);
}

describe("Gilmer Hall landmark reconstruction", () => {
  it("replaces the generic science-precinct fabric building with a merged evidence-backed landmark at bounded cost", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildGilmer(materials);
    expect(consumed.has(gilmerBuilding.id)).toBe(true);
    expect(meshCount(object)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(1100);
    expect(triangles).toBeLessThan(2700);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      osmWayId: "w44528558",
      renovatedCurtainWallNorth: true,
      aluminumSolarShadingFins: true,
      southPromenadeCommonsGlazing: true,
      westEntry: true,
      westEntryPilotis: true,
      curvedPostmodernAdditionMass: true,
      palladianAdditionWindowCue: true,
      flatLaboratoryRoofscape: true,
      measuredLazRoofscape: true,
      piecewiseMeasuredWalltopTermination: true,
      levelsDerivedHeightEvidence: true,
      measuredHeightEvidence: true,
    });
    const evidence = object.userData.evidenceSources.join("\n");
    expect(evidence).toContain("way/44528558");
    expect(evidence).toContain("Historic Preservation Framework Plan");
    expect(evidence).toContain("SAH Archipedia");
    expect(evidence).toContain("perkinswill.com/project/university-of-virginia-gilmer-hall-renovation");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("conservative lower treatment");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("220,000 sq ft");
  });

  it("has a readable renovated glazing system and a bounded flat laboratory roofscape", () => {
    const materials = createWorldMaterials();
    const { object } = buildGilmer(materials);
    const { verticalGlassArea, highRoofArea } = triangleAreas(object, materials);
    expect(verticalGlassArea).toBeGreaterThan(650);
    expect(highRoofArea).toBeGreaterThan(5200);
  });

  it("keeps massing and entrance projections on the measured OSM footprint within a narrow tolerance", () => {
    const materials = createWorldMaterials();
    const { object } = buildGilmer(materials);
    const ring = localFootprint();
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const z = positions.getZ(i);
        const inside = pointInPolygon(x, z, ring);
        const distance = distanceToRing(x, z, ring);
        expect(inside || distance <= 2.4).toBe(true);
      }
    });
  });

  it("replaces the falsified uniform levels-derived height with measured termination and anchors a deep skirt into the sloping terrain pad", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const { object } = buildGilmer(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBeCloseTo(fit.padBase, 5);
    expect(fit.padMax - fit.padMin).toBeGreaterThan(6);
    expect(fit.artifactHeightMeters).toBeCloseTo(8.3, 5);
    expect(fit.wallTopY).toBeGreaterThan(fit.artifactHeightMeters);
    expect(fit.modeledRoofPeakY).toBeCloseTo(fit.wallTopY, 5);
    expect(fit.uvWidthMeters).toBeGreaterThan(160);
    expect(fit.uvDepthMeters).toBeGreaterThan(50);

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
    expect(maxY).toBeGreaterThan(14.7);
    expect(maxY).toBeLessThanOrEqual(14.76);
  });
});
