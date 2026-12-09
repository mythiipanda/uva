import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import { bondPortalPoint, measureBondPortalModel, type BondPortalModel } from "../src/game/world/landmarks/brandon-residential";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const building = world.buildings.find((candidate) => candidate.id === "w856078339")!;
const model = measureBondPortalModel(building.footprint)!;

function portalCoordinates(x: number, z: number): { depth: number; lateral: number } {
  const dx = x - model.originX;
  const dz = z - model.originZ;
  return {
    depth: dx * model.dirX + dz * model.dirZ,
    lateral: dx * model.widthDirX + dz * model.widthDirZ,
  };
}

function centerlinePointAtZ(z: number, lateral = 0): [number, number] {
  const depth = (z - model.originZ) / model.dirZ;
  const point = bondPortalPoint(model, depth, lateral);
  return [point[0]!, point[1]!];
}

interface PortalTriangleSample {
  cx: number;
  cy: number;
  cz: number;
  nx: number;
  ny: number;
  nz: number;
  glazing: boolean;
}

function portalTriangleSamples(object: THREE.Object3D, glazingMaterial: THREE.Material): PortalTriangleSample[] {
  const samples: PortalTriangleSample[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    for (let index = 0; index < positions.count; index += 3) {
      const cx = (positions.getX(index) + positions.getX(index + 1) + positions.getX(index + 2)) / 3;
      const cy = (positions.getY(index) + positions.getY(index + 1) + positions.getY(index + 2)) / 3;
      const cz = (positions.getZ(index) + positions.getZ(index + 1) + positions.getZ(index + 2)) / 3;
      const portal = portalCoordinates(cx, cz);
      if (Math.abs(portal.lateral) > model.clearWidth / 2 + 0.9 || portal.depth < -0.9 || portal.depth > model.depth + 0.9) continue;
      samples.push({
        cx,
        cy,
        cz,
        nx: (normals.getX(index) + normals.getX(index + 1) + normals.getX(index + 2)) / 3,
        ny: (normals.getY(index) + normals.getY(index + 1) + normals.getY(index + 2)) / 3,
        nz: (normals.getZ(index) + normals.getZ(index + 1) + normals.getZ(index + 2)) / 3,
        glazing: child.material === glazingMaterial,
      });
    }
  });
  return samples;
}

describe("Bond House open-air passage portal", () => {
  it("keeps the measured centerline collision-free with valid terrain support while both jamb edges still collide", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    expect(model.depth).toBeGreaterThan(12);
    expect(model.clearWidth).toBeGreaterThan(8.8);

    for (const z of [687, 683, 678, 674]) {
      const [x, probeZ] = centerlinePointAtZ(z);
      const groundY = terrain.sampleHeight(x, probeZ);
      expect(collision.resolveCircle(x, probeZ, 0.62, groundY).filter((hit) => hit.id.startsWith("w856078339"))).toEqual([]);
      expect(collision.resolveCapsule(x, probeZ, 0.62, groundY + 0.03, groundY + 1.95).filter((hit) => hit.id.startsWith("w856078339"))).toEqual([]);
      const supportY = collision.raycastDown(x, probeZ, groundY + 1.2);
      expect(supportY).not.toBeNull();
      expect(Math.abs(supportY! - groundY)).toBeLessThan(0.08);
    }

    for (const z of [683, 678]) {
      for (const side of [-1, 1]) {
        const [x, probeZ] = centerlinePointAtZ(z, side * (model.clearWidth / 2 + 0.05));
        const groundY = terrain.sampleHeight(x, probeZ);
        const hits = collision.resolveCapsule(x, probeZ, 0.62, groundY + 0.03, groundY + 1.95);
        expect(hits.some((hit) => hit.id.includes("portal-jamb"))).toBe(true);
      }
    }

    const visualClearWidth = model.clearWidth;
    const collisionClearWidths = [683, 678].map((z) => {
      let maxFreeLateral = 0;
      for (let lateral = 0; lateral <= model.clearWidth / 2 + 0.8; lateral += 0.02) {
        const blocked = [-1, 1].some((side) => {
          const [x, probeZ] = centerlinePointAtZ(z, side * lateral);
          const groundY = terrain.sampleHeight(x, probeZ);
          return collision.resolveCapsule(x, probeZ, 0.02, groundY + 0.03, groundY + 1.95)
            .some((hit) => hit.id.startsWith("w856078339"));
        });
        if (blocked) break;
        maxFreeLateral = lateral;
      }
      return maxFreeLateral * 2;
    });
    const collisionClearWidth = Math.min(...collisionClearWidths);
    expect(Math.abs(visualClearWidth - collisionClearWidth)).toBeLessThanOrEqual(0.4);
    collision.dispose();
  });

  it("leaves the occupied passage vertically open below the soffit and recesses only the upper glazing", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const result = buildLandmarks(world, materials, terrain);
    const landmark = result.group.getObjectByName("landmark-brandon-residential")!;
    const samples = portalTriangleSamples(landmark, materials.window);
    const exteriorX = model.originX - model.dirX * 0.72;
    const exteriorZ = model.originZ - model.dirZ * 0.72;
    const baseY = terrain.sampleHeight(exteriorX, exteriorZ) + 0.08;
    const soffitY = baseY + model.passageClearHeight;
    const portalHeadY = baseY + model.portalHeadHeight;

    const centralVerticalFiller = samples.filter((sample) => {
      const portal = portalCoordinates(sample.cx, sample.cz);
      const groundY = terrain.sampleHeight(sample.cx, sample.cz);
      return Math.abs(portal.lateral) < model.clearWidth / 2 - 0.7
        && portal.depth > 0.2
        && portal.depth < model.depth - 0.2
        && Math.abs(sample.ny) < 0.5
        && sample.cy > groundY + 0.25
        && sample.cy < soffitY - 0.12;
    });
    expect(centralVerticalFiller).toEqual([]);

    const cheekWallTriangles = samples.filter((sample) => {
      const portal = portalCoordinates(sample.cx, sample.cz);
      return Math.abs(Math.abs(portal.lateral) - model.clearWidth / 2) < 0.18
        && portal.depth > 0
        && portal.depth < model.depth
        && Math.abs(sample.ny) < 0.5
        && sample.cy < soffitY;
    });
    expect(cheekWallTriangles.length).toBeGreaterThanOrEqual(8);

    const upperGlazing = samples.filter((sample) => {
      const portal = portalCoordinates(sample.cx, sample.cz);
      return sample.glazing
        && Math.abs(portal.lateral) < model.clearWidth / 2
        && portal.depth > 0.3
        && sample.cy > soffitY + 0.1
        && sample.cy < portalHeadY;
    });
    expect(upperGlazing.length).toBeGreaterThanOrEqual(2);
    for (const sample of upperGlazing) {
      expect(portalCoordinates(sample.cx, sample.cz).depth).toBeGreaterThanOrEqual(0.45);
    }

    const lowCentralGlazing = samples.filter((sample) => {
      const portal = portalCoordinates(sample.cx, sample.cz);
      const groundY = terrain.sampleHeight(sample.cx, sample.cz);
      return sample.glazing
        && Math.abs(portal.lateral) < model.clearWidth / 2 - 0.7
        && portal.depth > 0.2
        && portal.depth < model.depth - 0.2
        && sample.cy > groundY + 0.25
        && sample.cy < soffitY - 0.12;
    });
    expect(lowCentralGlazing).toEqual([]);

    expect(landmark.userData.features).toMatchObject({
      bondPortalOpenAirGroundPassage: true,
      bondPortalRecessedUpperGlazing: true,
    });
    expect(landmark.userData.features.bondPortalUpperGlazingRecessMeters).toBeGreaterThanOrEqual(0.45);
    expect(Math.abs(
      landmark.userData.features.bondPortalClearWidthMeters - landmark.userData.features.bondPortalCollisionClearWidthMeters,
    )).toBeLessThanOrEqual(0.4);
    materials.dispose();
  });
});
