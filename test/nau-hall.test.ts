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
const nauBuilding = world.buildings.find((building) => building.id === "w153041025")!;

function nauOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(nauBuilding));
  return snapshot;
}

function buildNau(materials: WorldMaterials, terrain = false): { object: THREE.Object3D; consumed: Set<string> } {
  const result = buildLandmarks(
    nauOnlyWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
  const object = result.group.getObjectByName("landmark-nau-hall");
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
      else if (ny > 0.25 && ny < 0.9995 && (a.y + b.y + c.y) / 3 > 13.2) slopedRoofArea += area;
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
  const [cx, cz] = polygonCentroid(nauBuilding.footprint);
  return nauBuilding.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]);
}

describe("Nau Hall landmark reconstruction", () => {
  it("replaces the generic South Lawn fabric building with a merged evidence-backed pavilion landmark at bounded cost", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildNau(materials);
    expect(consumed.has(nauBuilding.id)).toBe(true);
    expect(meshCount(object)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(700);
    expect(triangles).toBeLessThan(1800);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      osmWayId: "w153041025",
      southLawnProjectMassing: true,
      steppedTransversePavilionBays: 5,
      recessedCharcoalMetalConnectors: true,
      whiteConcreteEntablatureBand: true,
      semiDoricNorthEntranceScreen: true,
      perforatedPorticoEntablature: true,
      punchedSashRhythm: true,
      lowHippedMetalRoofscape: true,
      levelsDerivedHeightEvidence: true,
      measuredHeightEvidence: false,
    });
    expect(object.userData.evidenceSources.join("\n")).toContain("way/153041025");
    expect(object.userData.evidenceSources.join("\n")).toContain("moorerubleyudell.com/project/south-lawn");
    expect(object.userData.evidenceSources.join("\n")).toContain("SAH Archipedia");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("not present in the in-repo measured-height evidence");
  });

  it("has readable glazing rhythm and a real low hipped roofscape rather than a flat extrusion", () => {
    const materials = createWorldMaterials();
    const { object } = buildNau(materials);
    const { slopedRoofArea, glassArea } = triangleAreas(object, materials);
    expect(slopedRoofArea).toBeGreaterThan(450);
    expect(glassArea).toBeGreaterThan(120);
  });

  it("keeps massing on the measured OSM footprint with only portico, step, eave, and roof-edge exceptions", () => {
    const materials = createWorldMaterials();
    const { object } = buildNau(materials);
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

  it("preserves the levels-derived artifact height honestly and anchors the skirt into the sloping terrain pad", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const { object } = buildNau(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBeCloseTo(fit.padBase, 5);
    expect(fit.padMax - fit.padMin).toBeGreaterThan(1);
    expect(fit.artifactHeightMeters).toBeCloseTo(15.1, 5);
    expect(fit.wallTopY).toBeLessThan(fit.artifactHeightMeters);
    expect(fit.modeledRoofPeakY).toBeCloseTo(fit.artifactHeightMeters, 4);
    expect(fit.uvWidthMeters).toBeGreaterThan(50);
    expect(fit.uvDepthMeters).toBeGreaterThan(28);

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
    expect(maxY).toBeLessThan(15.3);
  });
});
