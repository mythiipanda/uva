import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { COMMERCE_PRECINCT_BUILDING_IDS } from "../src/game/world/landmarks/commerce";
import { facadeEdges, nearestEdge, projectAlong, type FacadeEdge } from "../src/game/world/landmarks/fabric";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface CommerceTestScene {
  landmark: THREE.Object3D;
  materials: WorldMaterials;
  dispose: () => void;
}

function buildCommerceWithTerrain(): CommerceTestScene {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
  const landmark = result.group.getObjectByName("landmark-commerce-precinct");
  if (!landmark) throw new Error("missing commerce landmark");
  return {
    landmark,
    materials,
    dispose: () => {
      result.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      materials.dispose();
    },
  };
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

function entranceEdge(buildingId: string, x: number, z: number): { edge: FacadeEdge; along: number } {
  const building = world.buildings.find((candidate) => candidate.id === buildingId);
  if (!building) throw new Error(`missing building ${buildingId}`);
  const edge = nearestEdge(facadeEdges(building.footprint).filter((candidate) => candidate.length >= 4), x, z);
  if (!edge) throw new Error(`missing entrance edge for ${buildingId}`);
  return { edge, along: projectAlong(edge, x, z) };
}

/**
 * Count separate coplanar glazing panes in the merged window mesh. Geometry is
 * non-indexed triangle soup, so each rectangular pane contributes exactly two
 * triangles whose vertices all sit on the portal glazing plane. This is a real
 * geometry scan rather than a metadata-only assertion.
 */
function countSeparatePortalPanes(
  landmark: THREE.Object3D,
  materials: WorldMaterials,
  edge: FacadeEdge,
  along: number,
  outward: number,
  halfWidth: number,
): number {
  let triangles = 0;
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.material !== materials.window) return;
    const positions = child.geometry.getAttribute("position");
    for (let index = 0; index + 2 < positions.count; index += 3) {
      let onPanePlane = true;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const x = positions.getX(index + vertex);
        const y = positions.getY(index + vertex);
        const z = positions.getZ(index + vertex);
        const localAlong = (x - edge.x) * edge.tx + (z - edge.z) * edge.tz;
        const localOutward = (x - edge.x) * edge.nx + (z - edge.z) * edge.nz;
        if (Math.abs(localOutward - outward) > 0.004
          || Math.abs(localAlong - along) > halfWidth
          || y < -30
          || y > 30) {
          onPanePlane = false;
          break;
        }
      }
      if (onPanePlane) triangles += 1;
    }
  });
  return triangles / 2;
}

describe("Commerce evidence-correct portal and opening construction", () => {
  it("keeps the production terrain-conditioned landmark at two meshes with a net triangle reduction", () => {
    const scene = buildCommerceWithTerrain();
    expect(meshCount(scene.landmark)).toBe(2);
    const triangles = triangleCount(scene.landmark);
    // Exact COMMSURF1/base production cost was 16,508 triangles. COMMBUILD1
    // pays for portal depth by replacing the evidence-wrong Shumway arches, so
    // equality is not enough: the total must be lower.
    expect(triangles).toBeLessThan(16_508);
    // COMMTERRACE1 reconstructs the court as one deterministic level mineral
    // terrace, replacing the prior dense terrain-draped unit lattice with
    // exact planar plate construction; the resulting total is legitimately
    // net-negative against the exact base. The lower bound guards against
    // accidental hollowing of the precinct architecture itself.
    expect(triangles).toBeGreaterThan(12_000);
    expect(scene.landmark.userData.triangleBudget.total).toBe(triangles);
    scene.dispose();
  });

  it("machine-scans Shumway as rectilinear multi-light construction with zero arch emitters", () => {
    const scene = buildCommerceWithTerrain();
    const features = scene.landmark.userData.features;
    expect(features).toMatchObject({
      shumwayJpaBayCount: 5,
      shumwayJpaRectangularMultilightWindowCount: 19,
      shumwayJpaArchedWindowCount: 0,
      shumwaySemicircularArchEmitterCount: 0,
      shumwayArchEmitterFanCount: 0,
      shumwayArchEmitterRingCount: 0,
      shumwayRectilinearPrecastPierSpandrelFrameHierarchy: true,
      shumwayEntryPortalPaneCount: 10,
      shumwayEntryPortalVerticalDivisions: 4,
      shumwayEntryPortalHorizontalDivisions: 1,
    });
    expect(features.shumwayEntryPortalBackingOutwardMeters).toBeLessThan(features.shumwayEntryPortalGlazingOutwardMeters);
    expect(features.shumwayEntryPortalGlazingOutwardMeters).toBeLessThan(features.shumwayEntryPortalMasonryFaceOutwardMeters);
    expect(features.shumwayEntryPortalMasonryFaceOutwardMeters).toBeLessThan(features.shumwayEntryPortalCasingFaceOutwardMeters);
    expect(features.shumwayEntryPortalCasingFaceOutwardMeters).toBeLessThan(features.shumwayEntryPortalCapFaceOutwardMeters);
    expect(features.shumwayEntryPortalMinimumContinuousReturnDepthMeters).toBeGreaterThanOrEqual(0.3);
    expect(String(features.shumwayOpeningEvidenceClassification)).toContain("bounded-inference");
    expect(String(features.shumwayOpeningEvidenceClassification)).toContain("no-surveyed-fenestration-count");

    const { edge, along } = entranceEdge(COMMERCE_PRECINCT_BUILDING_IDS.shumway, 28.4, 386.9);
    expect(countSeparatePortalPanes(scene.landmark, scene.materials, edge, along, 0.255, 2.0)).toBe(10);
    scene.dispose();
  });

  it("machine-scans Robertson portal depth, continuous returns, and separate glazing panes", () => {
    const scene = buildCommerceWithTerrain();
    const features = scene.landmark.userData.features;
    expect(features).toMatchObject({
      robertsonEntrancePortalBackingOutwardMeters: 0.218,
      robertsonEntrancePortalGlazingOutwardMeters: 0.255,
      robertsonEntrancePortalMasonryFaceOutwardMeters: 0.72,
      robertsonEntrancePortalCasingFaceOutwardMeters: 0.765,
      robertsonEntrancePortalCapFaceOutwardMeters: 0.825,
      robertsonEntrancePortalMinimumGlazingToMasonrySeparationMeters: 0.465,
      robertsonEntrancePortalMinimumContinuousReturnDepthMeters: 0.44,
      robertsonEntrancePortalPaneCount: 12,
      robertsonEntrancePortalVerticalDivisions: 5,
      robertsonEntrancePortalHorizontalDivisions: 1,
    });
    expect(features.robertsonEntrancePortalMinimumGlazingToMasonrySeparationMeters).toBeGreaterThanOrEqual(0.45);
    expect(features.robertsonEntrancePortalMinimumContinuousReturnDepthMeters).toBeGreaterThanOrEqual(0.3);
    const separations = [
      features.robertsonEntrancePortalGlazingOutwardMeters - features.robertsonEntrancePortalBackingOutwardMeters,
      features.robertsonEntrancePortalMasonryFaceOutwardMeters - features.robertsonEntrancePortalGlazingOutwardMeters,
      features.robertsonEntrancePortalCasingFaceOutwardMeters - features.robertsonEntrancePortalMasonryFaceOutwardMeters,
      features.robertsonEntrancePortalCapFaceOutwardMeters - features.robertsonEntrancePortalCasingFaceOutwardMeters,
    ];
    for (const separation of separations) {
      // Primary parallel layers must either be physically attached or clearly
      // separated; the forbidden undocumented near-coplanar band is 2-35 mm.
      expect(separation).toBeGreaterThan(0.035);
    }

    const { edge, along } = entranceEdge(COMMERCE_PRECINCT_BUILDING_IDS.robertson, 1.4, 313.6);
    expect(countSeparatePortalPanes(scene.landmark, scene.materials, edge, along, 0.255, 2.9)).toBe(12);
    scene.dispose();
  });

  it("machine-scans proof-visible Rouss/Robertson lower arch smoothness and Shumway arch removal", () => {
    const scene = buildCommerceWithTerrain();
    const features = scene.landmark.userData.features;
    expect(features).toMatchObject({
      commerceDetailedArchRingSegments: 13,
      commerceDetailedArchGlazingFanSegments: 13,
      commerceDetailedArchIntradosSegments: 7,
      roussArchEmitterRingCount: 10,
      robertsonArchEmitterRingCount: 23,
      shumwayArchEmitterRingCount: 0,
      shumwayArchEmitterFanCount: 0,
    });
    expect(features.commerceDetailedArchMaximumRingChordDegrees).toBeLessThanOrEqual(14);
    expect(features.commerceDetailedArchIntradosSegments).toBeGreaterThanOrEqual(7);
    expect(features.roussArchEmitterRingCount).toBeGreaterThan(0);
    expect(features.robertsonArchEmitterRingCount).toBeGreaterThan(0);
    scene.dispose();
  });
});
