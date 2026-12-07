import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const campbellBuilding = world.buildings.find((building) => building.id === "w44528176")!;

function campbellOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(campbellBuilding));
  return snapshot;
}

function buildCampbell(materials: WorldMaterials, terrain = false): { object: THREE.Object3D; consumed: Set<string> } {
  const result = buildLandmarks(
    campbellOnlyWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
  const object = result.group.getObjectByName("landmark-campbell-hall");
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

interface TriangleInfo {
  y: number;
  ny: number;
  area: number;
  glass: boolean;
}

function triangleInfos(object: THREE.Object3D, materials: WorldMaterials): TriangleInfo[] {
  const infos: TriangleInfo[] = [];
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
      const cross = ab.cross(ac);
      infos.push({
        y: (a.y + b.y + c.y) / 3,
        ny: (normals.getY(i) + normals.getY(i + 1) + normals.getY(i + 2)) / 3,
        area: cross.length() / 2,
        glass: child.material === materials.window,
      });
    }
  });
  return infos;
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

describe("Campbell Hall landmark reconstruction", () => {
  it("replaces the generic hipped academic building with a merged evidence-backed modern landmark and bounded cost", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildCampbell(materials);
    expect(consumed.has(campbellBuilding.id)).toBe(true);
    expect(meshCount(object)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(250);
    expect(triangles).toBeLessThan(1200);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      irregularUFootprintPreserved: true,
      modernistFlatRoofs: true,
      hippedRoof: false,
      primaryNortheastFacade: true,
      projectingMultiStoryGlassBays: 5,
      concreteFloorRibbons: 3,
      cantileveredConcreteCornice: true,
      groundFloorPilotis: true,
      fiskeKimballLibraryWing: true,
      documentedLibraryBridge: true,
      eastAddition2008: true,
      southAddition2008: true,
      southGlassLouvers: true,
      measuredHeightEvidence: false,
    });
    expect(object.userData.evidenceSources.join("\n")).toContain("2025_NRHP_Nomination");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("no Campbell-specific lidar");
  });

  it("has multiple flat modern roof planes rather than large hipped-roof triangles", () => {
    const materials = createWorldMaterials();
    const { object } = buildCampbell(materials);
    const infos = triangleInfos(object, materials);

    const horizontalAreas = new Map<number, number>();
    for (const info of infos) {
      if (info.ny < 0.92 || info.area < 4) continue;
      const key = Math.round(info.y * 4) / 4;
      horizontalAreas.set(key, (horizontalAreas.get(key) ?? 0) + info.area);
    }
    const majorLevels = [...horizontalAreas.values()].filter((area) => area > 60);
    expect(majorLevels.length).toBeGreaterThanOrEqual(4);

    const largeSlopedTriangles = infos.filter((info) => info.ny > 0.25 && info.ny < 0.85 && info.area > 2);
    expect(largeSlopedTriangles).toHaveLength(0);

    const glassArea = infos.filter((info) => info.glass).reduce((sum, info) => sum + info.area, 0);
    expect(glassArea).toBeGreaterThan(130);
  });

  it("keeps ground-floor massing inside the measured footprint, with only documented slight overhangs and the elevated library bridge outside", () => {
    const materials = createWorldMaterials();
    const { object } = buildCampbell(materials);
    let cx = 0;
    let cz = 0;
    for (const point of campbellBuilding.footprint) {
      cx += point[0] / campbellBuilding.footprint.length;
      cz += point[1] / campbellBuilding.footprint.length;
    }
    const localRing = campbellBuilding.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]);
    const entryCourt = object.userData.provenance.northEntryCourt as {
      uRange: [number, number];
      vRange: [number, number];
      frame: { ux: number; uz: number; vx: number; vz: number };
      evidenceClassification: string;
    };
    expect(entryCourt.evidenceClassification).toContain("documented brick north entry terrace court");
    let entryCourtVertices = 0;
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        const u = x * entryCourt.frame.ux + z * entryCourt.frame.uz;
        const v = x * entryCourt.frame.vx + z * entryCourt.frame.vz;
        const lowEntryCourt = y < 2.5
          && u >= entryCourt.uRange[0] - 0.08
          && u <= entryCourt.uRange[1] + 0.08
          && v >= entryCourt.vRange[0] - 0.08
          && v <= entryCourt.vRange[1] + 0.08;
        if (lowEntryCourt) {
          /* The documented court is open site surface/retaining construction in
             the courtyard void, not enclosed building massing inside the OSM
             building footprint. Keep the massing footprint contract scoped to
             actual building volume while separately requiring this exemption to
             be exercised by real court geometry below. */
          entryCourtVertices += 1;
          continue;
        }
        const inside = pointInPolygon(x, z, localRing);
        const distance = distanceToRing(x, z, localRing);
        expect(inside || distance <= 0.72).toBe(true);
        if (y < 2.5) expect(inside || distance <= 0.32).toBe(true);
      }
    });
    expect(entryCourtVertices).toBeGreaterThan(100);
  });

  it("anchors the low northeast terrace to measured sloping terrain and keeps the roof below the coarse OSM height bound", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const { object } = buildCampbell(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBeCloseTo(fit.padBase, 5);
    expect(fit.padMax - fit.padMin).toBeGreaterThan(10);
    expect(fit.northeastTerraceLocalY).toBeCloseTo(-0.18, 5);
    expect(fit.mainRoofY).toBeCloseTo(12.42, 5);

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
    expect(maxY).toBeLessThan(14.7);
  });
});
