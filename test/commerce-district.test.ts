import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { COMMERCE_PRECINCT_BUILDING_IDS } from "../src/game/world/landmarks/commerce";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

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

function localBounds(object: THREE.Object3D): THREE.Box3 {
  const bounds = new THREE.Box3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.computeBoundingBox();
    bounds.union(child.geometry.boundingBox!);
  });
  return bounds;
}

describe("Commerce precinct landmark overlay", () => {
  it("registers one merged two-material precinct landmark without consuming fallback building massing", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const landmark = result.group.getObjectByName("landmark-commerce-precinct");

    expect(landmark).toBeTruthy();
    expect(meshCount(landmark!)).toBeLessThanOrEqual(2);
    const triangles = triangleCount(landmark!);
    expect(triangles).toBeGreaterThanOrEqual(3000);
    // Independent parent-reviewed cap. Commerce architectural corrections are
    // replacement-first: finer sash/arched construction and courtyard detail
    // must fit the existing two-mesh solid/glazing draw-call shape.
    expect(triangles).toBeLessThanOrEqual(18_500);
    // Exact dd33cfd no-terrain baseline re-measured in this lane: 15,442
    // triangles. The court-order correction is replacement-first and must stay
    // within the required +500 net triangle target.
    expect(triangles).toBeLessThanOrEqual(15_942);
    expect(landmark!.userData.triangleBudget.total).toBe(triangles);
    for (const id of Object.values(COMMERCE_PRECINCT_BUILDING_IDS)) {
      expect(result.consumedBuildingIds.has(id), `${id} should remain collision-safe ordinary massing`).toBe(false);
    }
    materials.dispose();
  });

  it("records measured massing, restrained architectural systems, and public provenance", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const landmark = result.group.getObjectByName("landmark-commerce-precinct")!;

    expect(landmark.userData.features).toMatchObject({
      roussTempleFrontPortico: true,
      roussTetrastylePorticoColumnCount: 4,
      commerceDarkRecessedWindowConstruction: true,
      commerceFineSashGridHierarchy: true,
      roussMeasuredWallHeightMeters: 9.7,
      roussContinuousCourtOrderFragments: 3,
      roussContinuousCourtOrderSpanMeters: 55.62,
      roussCourtArchedOpenings: 10,
      roussUpperOrderPilasters: 14,
      roussContinuousUpperWindowCount: 22,
      robertsonArcadedLoggiaEdges: 8,
      robertsonArchedLoggiaDepthConstruction: "dark-recessed-backing-semicircular-arch-ring-jamb-returns-and-curved-intrados-depth",
      robertsonArcadeRevealDepthMeters: 0.45,
      robertsonContinuousCourtOrderChains: 2,
      robertsonContinuousCourtOrderFragments: 8,
      robertsonLongestContinuousCourtOrderSpanMeters: 58.61,
      robertsonUpperOrderPilasters: 25,
      robertsonContinuousBayPitchMeters: 3.35,
      commerceCourtOrderFacadeTreatment: "continuous-collinear-chain-grid-full-measured-fragment-spans-no-12-meter-truncation",
      robertsonSingleScalarMeasuredHeightExempt: true,
      cobbPreservedHospitalDriveBar: true,
      cobbSolariumLaylight: false,
      cobbMeasuredWallHeightMeters: 12.1,
      cobbCourtyardBayPitchDerived: true,
      shumwayJpaBayCount: 5,
      shumwayJpaArchedWindowCount: 19,
      shumwayGrandClassroomCentralArch: true,
      shumwayLargeArchedWindowHierarchy: true,
      shumwayCrescentAtriumGlassSegments: 7,
      shumwayCrescentAtriumGlassRows: 2,
      shumwayCrescentAtriumMaximumGlassHeightMeters: 8.2,
      shumwayMeasuredWallHeightMeters: 17.6,
      commerceSparseInferredCourtyardPergolaCue: false,
      consumesBuildingFootprint: false,
    });
    // Regression guards for the strongest Shumway evidence: the facade must
    // not collapse back to the prior rectangular sticker-grid reading, and the
    // Commerce-local ordinary-shell conflict masking must remain present.
    expect(landmark.userData.features.shumwayRectangularJpaBays).toBeUndefined();
    expect(landmark.userData.features.shumwayJpaArchedWindowCount).toBe(19);
    expect(landmark.userData.features.shumwayGrandClassroomCentralArch).toBe(true);
    expect(landmark.userData.features.commerceOrdinaryShellConflictMasks).toBe(75);
    expect(landmark.userData.features.robertsonArchedOpenings).toBe(23);
    expect(landmark.userData.features.robertsonArcadeRevealDepthMeters).toBeGreaterThanOrEqual(0.25);
    expect(landmark.userData.features.robertsonArcadeRevealDepthMeters).toBeLessThanOrEqual(0.45);
    expect(landmark.userData.features.cobbCourtyardBayCount).toBeGreaterThanOrEqual(10);
    expect(landmark.userData.features.cobbCourtyardBayCount).toBeLessThanOrEqual(12);
    expect(landmark.userData.features.shumwayCrescentAtriumMaximumGlassHeightMeters).toBeLessThanOrEqual(8.3);
    expect(landmark.userData.features.accessibleGradeTerraceEdges).toBeGreaterThanOrEqual(3);
    expect(landmark.userData.features.commerceSparseGroundedInferredShrubCount).toBe(0);
    expect(landmark.userData.evidenceQuality).toBe("curated-public-evidence-inferred-dimensions");
    const sources = landmark.userData.evidenceSources as string[];
    expect(sources.some((url) => url.includes("ramsa.com"))).toBe(true);
    expect(sources.some((url) => url.includes("glaveandholmes.com"))).toBe(true);
    expect(sources.some((url) => url.includes("hartmancox.com"))).toBe(true);
    expect(sources.some((url) => url.includes("news.virginia.edu"))).toBe(true);
    materials.dispose();
  });

  it("spans all four buildings with legible vertical extent and real glazing", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const landmark = result.group.getObjectByName("landmark-commerce-precinct")!;
    const bounds = localBounds(landmark);

    expect(bounds.min.x).toBeLessThan(-78);
    expect(bounds.max.x).toBeGreaterThan(62);
    expect(bounds.min.z).toBeLessThan(260);
    expect(bounds.max.z).toBeGreaterThan(385);
    expect(bounds.max.y).toBeGreaterThan(17);
    let glazingTriangles = 0;
    let maximumGlazingVertexChannel = 0;
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material === materials.window) {
        glazingTriangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
        const colors = child.geometry.getAttribute("color");
        for (let index = 0; index < colors.count; index += 1) {
          maximumGlazingVertexChannel = Math.max(maximumGlazingVertexChannel, colors.getX(index), colors.getY(index), colors.getZ(index));
        }
      }
    });
    expect(Math.round(glazingTriangles)).toBeGreaterThan(150);
    // Vertex colors must keep the shared reflective window material visually
    // recessed/dark rather than reviving the prior cyan-sticker reading.
    expect(maximumGlazingVertexChannel).toBeLessThan(0.08);
    materials.dispose();
  });
});
