import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  ALDERMAN_LIBRARY_BUILDING_ID,
  ALDERMAN_LIBRARY_MODEL_HEIGHT_BANDS,
  ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE,
  aldermanLibraryProofViews,
} from "../src/game/world/landmarks/alderman-library";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const aldermanBuilding = world.buildings.find((building) => building.id === ALDERMAN_LIBRARY_BUILDING_ID)!;
const aldermanLandmark = world.landmarks.find((landmark) => landmark.id === "shannon-library")!;

function aldermanOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(aldermanBuilding));
  snapshot.landmarks.push(structuredClone(aldermanLandmark));
  return snapshot;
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

function buildAlderman() {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(aldermanOnlyWorld(), materials, terrain);
  const landmark = result.group.getObjectByName("landmark-shannon-library");
  expect(landmark).toBeTruthy();
  return { materials, result, landmark: landmark! };
}

describe("Alderman Library measured landmark integration", () => {
  it("consumes the measured OSM relation footprint exactly once and creates no duplicate ordinary extrusion", () => {
    expect(world.buildings.filter((building) => building.id === ALDERMAN_LIBRARY_BUILDING_ID)).toHaveLength(1);
    expect(aldermanBuilding.landmarkId).toBe("shannon-library");
    expect(aldermanBuilding.footprint.length).toBe(35);
    expect(aldermanBuilding.holes).toHaveLength(2);

    const { materials, result, landmark } = buildAlderman();
    expect(result.consumedBuildingIds.has(ALDERMAN_LIBRARY_BUILDING_ID)).toBe(true);
    expect([...result.consumedBuildingIds].filter((id) => id === ALDERMAN_LIBRARY_BUILDING_ID)).toHaveLength(1);
    expect(result.group.getObjectsByProperty("name", "landmark-shannon-library")).toHaveLength(1);
    expect(landmark.userData.aldermanLibrary.measuredFootprintBuildingId).toBe(ALDERMAN_LIBRARY_BUILDING_ID);
    expect(landmark.userData.aldermanLibrary.consumptionContract).toContain("exactly once");
    materials.dispose();
  });

  it("separates measured OSM/nDSM height evidence from derived massing bands and bounded inference", () => {
    const { materials, landmark } = buildAlderman();
    const separation = landmark.userData.aldermanLibrary.evidenceSeparation;
    const measured = separation.measured;
    const derived = separation.derived;
    const inferred = separation.inferred;

    expect(measured.osmFootprint).toMatchObject({
      buildingId: ALDERMAN_LIBRARY_BUILDING_ID,
      relationId: 4866579,
      vertexCount: 35,
      holeCount: 2,
      ordinaryExtrusionReplaced: true,
    });
    expect(Math.abs(measured.osmFootprint.areaM2 - ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.footprintAreaM2) / ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.footprintAreaM2).toBeLessThan(0.002);
    expect(measured.osmPackedHeight.heightMeters).toBeCloseTo(13.6, 5);
    expect(measured.ndsmRoofForm).toMatchObject({
      sourceRegistryId: "UVA_ROOF_FORM_EVIDENCE_V1",
      status: "measured",
      confidence: 91,
    });
    expect(measured.ndsmRoofForm.heightsMetersAboveGroundReference).toMatchObject({
      q50: 17.563,
      q80: 19.905,
      q98: 22.98,
    });
    expect(measured.ndsmRoofForm.limitation).toContain("not a semantic roof classification");
    expect(measured.terrainPad.skirtDepth).toBeGreaterThan(7.5);

    expect(derived.massingBands).toMatchObject(ALDERMAN_LIBRARY_MODEL_HEIGHT_BANDS);
    expect(derived.massingBands.basis).toContain("bounded derivation");
    expect(derived.massingBands.basis).toContain("prevents direct one-to-one facade-datum copying");
    expect(inferred.note).toContain("restrained bounded inference");
    expect(inferred.note).toContain("no invented ornament");
    materials.dispose();
  });

  it("keeps the detailed measured assembly merged and tightly bounded", () => {
    const { materials, landmark } = buildAlderman();
    let meshes = 0;
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh) meshes += 1;
    });
    expect(meshes).toBeLessThanOrEqual(2);
    expect(triangleCount(landmark)).toBeGreaterThan(8800);
    expect(triangleCount(landmark)).toBeLessThan(9300);
    expect(landmark.userData.features).toMatchObject({
      courtyardHoles: 2,
      northArchedBays: 5,
      northEngagedPilasters: 6,
      roofMonitor: true,
      dome: false,
      pediment: false,
    });
    materials.dispose();
  });

  it("defines four outdoor collision-free terrain-stable walking proof compositions", () => {
    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const views = aldermanLibraryProofViews(aldermanBuilding);
    expect(views.map((view) => view.id)).toEqual([
      "lawn-side-approach",
      "mccormick-road-approach",
      "clemons-central-academic-context",
      "north-entry-walking-scale",
    ]);

    const positions = new Set<string>();
    for (const view of views) {
      expect(Number.isFinite(view.x)).toBe(true);
      expect(Number.isFinite(view.z)).toBe(true);
      positions.add(`${view.x.toFixed(2)},${view.z.toFixed(2)}`);
      const groundY = terrain.sampleHeight(view.x, view.z);
      expect(collision.resolveCircle(view.x, view.z, 0.62, groundY)).toHaveLength(0);
      expect(collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95)).toHaveLength(0);
      const neighborHeights = ([[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]] as const)
        .map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
      const span = Math.max(groundY, ...neighborHeights) - Math.min(groundY, ...neighborHeights);
      expect(span).toBeLessThan(0.35);
      expect(Math.hypot(view.targetX - view.x, view.targetZ - view.z)).toBeGreaterThan(12);
    }
    expect(positions.size).toBe(views.length);
  });

  it("locks browser proofing, requires a prior production build, uses strict preview ownership, and records exact cost deltas", () => {
    const proofSource = readFileSync("scripts/proof-alderman-library.mjs", "utf8");
    expect(proofSource).toContain('LOCK_DIR = "/tmp/uva-browser-proof.lock"');
    expect(proofSource).toContain('"--use-angle=vulkan"');
    expect(proofSource).toContain('"--enable-features=Vulkan"');
    expect(proofSource).toContain('"--port", String(PORT), "--strictPort"');
    expect(proofSource).toContain("run npm run build before browser proof");
    expect(proofSource).toContain("rendererCallsIsolated: after.rendererCallsIsolated - before.rendererCallsIsolated");
    expect(proofSource).toContain("collisionViolation");
    expect(proofSource).toContain("terrainStable");
  });
});
