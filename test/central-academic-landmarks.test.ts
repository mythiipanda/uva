import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const targetLandmarks = ["new-cabell-hall", "fralin-museum", "memorial-gymnasium", "mcintire-amphitheatre"] as const;

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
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

function targetWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => targetLandmarks.includes(building.landmarkId as never))));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => targetLandmarks.includes(landmark.id as never))));
  snapshot.lines.push(...structuredClone(world.lines));
  snapshot.areas.push(...structuredClone(world.areas));
  snapshot.points.push(...structuredClone(world.points));
  snapshot.names.push(...world.names);
  return snapshot;
}

describe("Central Grounds academic landmark reconstruction", () => {
  it("consumes and reconstructs all four high-value Central Grounds landmark gaps", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(targetWorld(), materials);
    expect(result.consumedBuildingIds.has("w339366929")).toBe(true);
    expect(result.consumedBuildingIds.has("w44528133")).toBe(true);
    expect(result.consumedBuildingIds.has("w44528512")).toBe(true);
    expect(result.consumedBuildingIds.has("w44528583")).toBe(true);

    const newCabell = result.group.getObjectByName("landmark-new-cabell-hall")!;
    const fralin = result.group.getObjectByName("landmark-fralin-museum")!;
    const memorialGym = result.group.getObjectByName("landmark-memorial-gymnasium")!;
    const mcintire = result.group.getObjectByName("landmark-mcintire-amphitheatre")!;
    expect(newCabell).toBeTruthy();
    expect(fralin).toBeTruthy();
    expect(memorialGym).toBeTruthy();
    expect(mcintire).toBeTruthy();
    // NCGLAZE1 deliberately uses one additional merged mesh for continuous
    // transparent curtain glass; all other landmark mesh counts are unchanged.
    expect(meshCount(newCabell)).toBe(3);
    expect(meshCount(fralin)).toBe(2);
    expect(meshCount(memorialGym)).toBe(2);
    expect(meshCount(mcintire)).toBe(1);
    expect(triangleCount(newCabell)).toBeGreaterThan(1200);
    // Cross-lane budget reconciliation: heterogeneous volumetric courtyard
    // planting deliberately adds 1,100 triangles for 56 compound shrub mounds
    // inside the measured bed envelopes, and NCWINDOW1 adds 480 triangles for
    // the evidence-bounded recessed sash/blind construction. In this simplified
    // target-world assembly the New Cabell total is exactly 4,851 triangles;
    // retain both the exact cost contract and a small regression ceiling rather
    // than reviving the stale pre-detail cap. NCGLAZE1 adds exactly 40 net
    // triangles (80 replacement curtain/interior triangles plus six shell-split
    // triangles, replacing the former 46-triangle opaque sticker), so the
    // pre-end-wall simplified target-world assembly was exactly 4,891
    // triangles. NCENDWALL1 adds exactly 200 triangles for pale-cased punched
    // grids on the two primary bar end walls (39 windows, walking-scale depth
    // only at ground level, one narrow east door, and four conservative
    // east-only attic slit panels), bringing this assembly to exactly 5,091
    // triangles at the lane's +200 hard cap. R5NEWCABELLROOF1 then replaces
    // the inferred hip/penthouse approximation with the measured seven-plane
    // roofscape and piecewise walltop closure for a deliberate +117 simplified
    // assembly delta, while simplifying redundant vertical emission breakpoints
    // to remain inside the narrower measured-roof view budget.
    expect(triangleCount(newCabell)).toBe(5208);
    expect(triangleCount(newCabell)).toBeLessThanOrEqual(5208);
    expect(triangleCount(fralin)).toBeGreaterThan(500);
    expect(triangleCount(fralin)).toBeLessThan(1200);

    const fralinMeshes: THREE.Mesh[] = [];
    fralin.traverse((child) => {
      if (child instanceof THREE.Mesh) fralinMeshes.push(child);
    });
    const fralinSolid = fralinMeshes.find((mesh) => mesh.material === materials.solid);
    const fralinGlazing = fralinMeshes.find((mesh) => mesh.material === materials.window);
    expect(fralinSolid).toBeTruthy();
    expect(fralinGlazing).toBeTruthy();
    const position = fralinSolid!.geometry.getAttribute("position");
    const color = fralinSolid!.geometry.getAttribute("color");
    let darkPortalVertices = 0;
    let palePortalVertices = 0;
    for (let i = 0; i < position.count; i += 1) {
      const inPortalZone = position.getX(i) > -0.2 && position.getX(i) < 2.1
        && position.getZ(i) > 11.4 && position.getZ(i) < 15.1
        && position.getY(i) > 0.6 && position.getY(i) < 5.1;
      if (!inPortalZone) continue;
      if (color.getX(i) < 0.08 && color.getY(i) < 0.08) darkPortalVertices += 1;
      if (color.getX(i) > 0.65 && color.getY(i) > 0.55) palePortalVertices += 1;
    }
    expect(darkPortalVertices).toBeGreaterThan(4);
    expect(palePortalVertices).toBeGreaterThan(20);
    expect(fralinGlazing!.geometry.getAttribute("color")).toBeTruthy();

    expect(triangleCount(memorialGym)).toBeGreaterThan(700);
    expect(triangleCount(memorialGym)).toBeLessThan(1500);
    expect(triangleCount(mcintire)).toBeGreaterThan(180);
    expect(triangleCount(mcintire)).toBeLessThanOrEqual(900);
    materials.dispose();
  });

  it("records evidence-aware feature semantics and refuses measured-fidelity claims", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(targetWorld(), materials);
    const newCabell = result.group.getObjectByName("landmark-new-cabell-hall")!;
    const fralin = result.group.getObjectByName("landmark-fralin-museum")!;
    const memorialGym = result.group.getObjectByName("landmark-memorial-gymnasium")!;
    const mcintire = result.group.getObjectByName("landmark-mcintire-amphitheatre")!;

    expect(newCabell.userData.features).toMatchObject({
      sixStoryBrickClassroomMass: true,
      northGlassCentralStair: true,
      southEntryPorch: true,
      southMonumentalStairWidthMeters: 10.8,
      southCenterPedimentedBay: true,
      continuousFloorBands: 5,
      punchedWindowShadowLiners: true,
      southTopFloorTerraces: 2,
      westCourtyardExteriorStair: true,
      measuredFacade: false,
      measuredMassing: true,
      measuredLowerWallEaveBand: true,
      uniformUpperWallPlate: false,
      lidarEaveMeters: 18.52,
      measuredLazRoofPlanes: 7,
      measuredLazRoofFaces: 9,
      measuredWalltopTerminationKnots: 148,
      localizedStairPenthousePeakMass: false,
      inferredFenestrationRegularized: true,
    });
    expect(fralin.userData.features).toMatchObject({
      neoclassicalEastFront: true,
      hippedSlateRoof: true,
      pedimentedEntranceBay: true,
      archedEntranceSurround: true,
      circularWindows: 4,
      entrancePilasters: 2,
      facadeCornerPilasters: 2,
      flankingCircularWindows: 2,
      eastWingTallSashWindows: 2,
      entranceStairRails: 2,
      continuousBeltCourse: true,
      continuousEntablature: true,
      projectedCircularWindows: 2,
      measuredFacade: false,
    });
    expect(fralin.userData.features.portalRecessDepthMeters).toBeGreaterThan(0.7);
    expect(fralin.userData.features.portalRecessDepthMeters).toBeLessThan(0.9);
    expect(memorialGym.userData.features).toMatchObject({
      eastNamelessFieldFacade: true,
      giantEngagedColumnBays: 5,
      archedWindows: 5,
      pedimentedBays: 5,
      archedWindowLowerMasonryPanels: 5,
      archedWindowImpostLines: 5,
      wingSashWindows: 18,
      subdividedLowerGymSashBays: 4,
      centralArchedEntrance: true,
      slateRoofscape: true,
      measuredFacade: false,
    });
    expect(mcintire.userData.features).toMatchObject({
      classicalSkeneWall: true,
      steppedSkeneEndPavilions: 2,
      stageFacingRecessedPanels: 8,
      blankOpenAirStageStructure: true,
      inventedFenestration: false,
      measuredFacade: false,
    });
    expect(newCabell.userData.evidenceQuality).toBe("lidar-measured-massing-curated-public-evidence-inferred-details");
    for (const object of [fralin, memorialGym, mcintire]) {
      expect(object.userData.evidenceQuality).toBe("curated-public-evidence-inferred-dimensions");
    }
    for (const object of [newCabell, fralin, memorialGym, mcintire]) {
      expect(object.userData.evidenceSources.length).toBeGreaterThan(0);
    }
    materials.dispose();
  });

  it("bakes curated target metadata and keeps McIntire blank rather than ribbon-modern", () => {
    const byId = new Map(world.buildings.map((building) => [building.id, building]));
    expect(byId.get("w339366929")?.architecture).toMatchObject({ typology: "classical-academic", confidence: "manual", opening: "punched" });
    expect(byId.get("w44528133")?.architecture).toMatchObject({ typology: "classical-academic", confidence: "manual", entrance: "portico" });
    expect(byId.get("w44528512")?.architecture).toMatchObject({ typology: "classical-academic", confidence: "manual", opening: "punched-large" });
    expect(byId.get("w44528583")?.architecture).toMatchObject({ typology: "classical-academic", confidence: "manual", opening: "blank", entrance: "none" });
    for (const id of ["w44528211", "w44528561", "w44528636", "w44528358", "w44528089", "w44528648"]) {
      expect(byId.get(id)?.architecture).toMatchObject({ typology: "terrace-range", confidence: "manual" });
    }
  });
});
