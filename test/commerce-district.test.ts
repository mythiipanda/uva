import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { COMMERCE_PRECINCT_BUILDING_IDS } from "../src/game/world/landmarks/commerce";
import { facadeEdges, nearestEdge, projectAlong } from "../src/game/world/landmarks/fabric";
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
    // Exact b41403b no-terrain baseline re-measured in this lane: 15,550
    // triangles. Physical-residual correction is replacement-first and must
    // stay within the required +500 net triangle target.
    expect(triangles).toBeLessThanOrEqual(16_050);
    // COMMRAIL1 exact lane baseline: 14,179 triangles. The measured-stair
    // black metal rail family is an explicitly bounded +1,196-triangle planar
    // addition, leaving the final cost below the independent 16,050 cap.
    expect(triangles).toBeLessThanOrEqual(15_375);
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
      shumwayJpaRectangularMultilightWindowCount: 19,
      shumwayJpaArchedWindowCount: 0,
      shumwaySemicircularArchEmitterCount: 0,
      shumwayRectilinearPrecastPierSpandrelFrameHierarchy: true,
      shumwayCrescentAtriumGlassSegments: 7,
      shumwayCrescentAtriumGlassRows: 2,
      shumwayCrescentAtriumMaximumGlassHeightMeters: 8.2,
      shumwayMeasuredWallHeightMeters: 17.6,
      commerceSparseInferredCourtyardPergolaCue: false,
      consumesBuildingFootprint: false,
    });
    // Regression guards for the corrected Shumway evidence: the facade must
    // use rectilinear multi-light construction rather than the evidence-wrong
    // semicircular arcade, and Commerce-local shell masking must remain present.
    expect(landmark.userData.features.shumwayJpaRectangularMultilightWindowCount).toBe(19);
    expect(landmark.userData.features.shumwayJpaArchedWindowCount).toBe(0);
    expect(landmark.userData.features.shumwaySemicircularArchEmitterCount).toBe(0);
    expect(landmark.userData.features.shumwayGrandClassroomCentralArch).toBeUndefined();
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

  it("records deterministic mineral stair tread, riser, cheek, landing, and cost metadata", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const landmark = result.group.getObjectByName("landmark-commerce-precinct")!;

    expect(landmark.userData.features).toMatchObject({
      commerceEntranceStairFlights: 4,
      commerceEntranceStairTreads: 16,
      commerceEntranceStairRisers: 16,
      commerceEntranceStairSideCheekPlanes: 40,
      commerceEntranceStairBottomLandings: 4,
      commerceEntranceStairIntermediateLandings: 0,
      commerceEntranceStairConstruction: "separate-mineral-tread-planes-full-height-risers-stepped-side-cheeks-bottom-landing-plinths-and-terrain-contact",
    });
    expect(landmark.userData.features.commerceEntranceStairMaximumRiserMeters).toBeGreaterThan(0.1);
    expect(landmark.userData.features.commerceEntranceStairMaximumRiserMeters).toBeLessThanOrEqual(0.18);
    expect(landmark.userData.features.commerceEntranceStairMinimumTreadDepthMeters).toBeCloseTo(0.385, 3);
    expect(String(landmark.userData.features.commerceEntranceStairEvidence)).toContain("evidence-bounded-inference");
    materials.dispose();
  });

  it("constructs the Robertson portal in ordered non-coplanar depth layers", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const landmark = result.group.getObjectByName("landmark-commerce-precinct")!;
    expect(landmark.userData.features).toMatchObject({
      robertsonEntrancePortalBackingOutwardMeters: 0.218,
      robertsonEntrancePortalGlazingOutwardMeters: 0.255,
      robertsonEntrancePortalMasonryFaceOutwardMeters: 0.72,
      robertsonEntrancePortalCasingFaceOutwardMeters: 0.765,
      robertsonEntrancePortalCapFaceOutwardMeters: 0.825,
      robertsonEntrancePortalMinimumGlazingToMasonrySeparationMeters: 0.465,
      robertsonEntrancePortalNoCoplanarStickerEpsilonMeters: 0.045,
      robertsonEntrancePortalMinimumContinuousReturnDepthMeters: 0.44,
      robertsonEntrancePortalPaneCount: 12,
      robertsonEntrancePortalVerticalDivisions: 5,
      robertsonEntrancePortalHorizontalDivisions: 1,
    });

    const robertson = world.buildings.find((building) => building.id === COMMERCE_PRECINCT_BUILDING_IDS.robertson)!;
    const entrance = nearestEdge(facadeEdges(robertson.footprint).filter((edge) => edge.length >= 4), 1.4, 313.6)!;
    const along = projectAlong(entrance, 1.4, 313.6);
    const outwardSamples: number[] = [];
    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let index = 0; index < positions.count; index += 1) {
        const x = positions.getX(index);
        const y = positions.getY(index);
        const z = positions.getZ(index);
        const localAlong = (x - entrance.x) * entrance.tx + (z - entrance.z) * entrance.tz;
        const outward = (x - entrance.x) * entrance.nx + (z - entrance.z) * entrance.nz;
        if (Math.abs(localAlong - along) < 3.0 && y > -0.2 && y < 3.8 && outward >= 0 && outward <= 0.9) {
          outwardSamples.push(outward);
        }
      }
    });
    const hasPlane = (expected: number, epsilon = 0.004) => outwardSamples.some((value) => Math.abs(value - expected) <= epsilon);
    expect(hasPlane(0.218)).toBe(true);
    expect(hasPlane(0.255)).toBe(true);
    expect(hasPlane(0.72)).toBe(true);
    expect(hasPlane(0.765)).toBe(true);
    expect(hasPlane(0.825)).toBe(true);
    // The pale casing is a physically proud layer, not a second coplanar
    // sticker: preserve a measurable 45 mm separation from the masonry face.
    expect(0.765 - 0.72).toBeCloseTo(0.045, 6);
    expect(0.72 - 0.255).toBeCloseTo(0.465, 6);
    materials.dispose();
  });

  it("records refined arch segmentation without breaking continuous court-order metadata", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const landmark = result.group.getObjectByName("landmark-commerce-precinct")!;

    expect(landmark.userData.features).toMatchObject({
      commerceDetailedArchBackingFanSegments: 0,
      commerceDetailedArchGlazingFanSegments: 13,
      commerceDetailedArchRingSegments: 13,
      commerceDetailedArchIntradosSegments: 7,
      commerceDetailedArchMaximumRingChordDegrees: 13.85,
      roussContinuousCourtOrderFragments: 3,
      roussCourtArchedOpenings: 10,
      robertsonContinuousCourtOrderChains: 2,
      robertsonContinuousCourtOrderFragments: 8,
      robertsonArchedOpenings: 23,
    });
    expect(String(landmark.userData.features.commerceDetailedArchContinuityConstruction)).toContain("continuous-bay-order");
    materials.dispose();
  });


});
