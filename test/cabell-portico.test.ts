import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import {
  buildCabellLandmark,
  CABELL_FACADE_DEPTH_CONSTRUCTION,
  CABELL_FRONT_ELEVATION_EVIDENCE,
  CABELL_OPENING_HIERARCHY,
  CABELL_TEMPLE_FRONT,
  CABELL_CURVED_APSE,
} from "../src/game/world/landmarks/cabell";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface CabellGeometryStats {
  triangles: number;
  meshCount: number;
  vertexColored: boolean;
  positions: Array<readonly [number, number, number]>;
}

function measureCabell(): CabellGeometryStats {
  const materials = createWorldMaterials();
  const group = new THREE.Group();
  buildCabellLandmark(group, [0, 0], world, materials);
  const cabell = group.getObjectByName("landmark-old-cabell-hall");
  expect(cabell).toBeTruthy();

  let triangles = 0;
  let meshCount = 0;
  let vertexColored = false;
  const positions: Array<readonly [number, number, number]> = [];
  cabell!.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshCount += 1;
    const position = child.geometry.getAttribute("position");
    vertexColored ||= child.geometry.hasAttribute("color");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
    for (let index = 0; index < position.count; index += 1) {
      positions.push([position.getX(index), position.getY(index), position.getZ(index)]);
    }
  });
  materials.dispose();
  return { triangles: Math.round(triangles), meshCount, vertexColored, positions };
}

function maxZInBand(positions: Array<readonly [number, number, number]>, y0: number, y1: number): number {
  return Math.max(...positions.filter(([, y]) => y >= y0 && y <= y1).map(([, , z]) => z));
}

function hasVertex(positions: Array<readonly [number, number, number]>, x: number, y: number, z: number): boolean {
  return positions.some(([px, py, pz]) => Math.abs(px - x) < 0.01 && Math.abs(py - y) < 0.01 && Math.abs(pz - z) < 0.01);
}

describe("Old Cabell temple-front fidelity", () => {
  it("uses the archival front-elevation proportions for a narrow high classical portico", () => {
    const temple = CABELL_TEMPLE_FRONT;
    const porticoRatio = temple.porticoWidth / temple.centralBlockWidth;
    const pedimentRise = temple.pedimentApexY - temple.entablatureTopY;
    const entablatureHeight = temple.entablatureTopY - temple.entablatureBaseY;

    expect(CABELL_FRONT_ELEVATION_EVIDENCE.porticoToCentralBlockWidthRatio).toBeCloseTo(0.43, 3);
    expect(porticoRatio).toBeGreaterThan(0.41);
    expect(porticoRatio).toBeLessThan(0.45);
    expect(pedimentRise / temple.pedimentWidth).toBeCloseTo(CABELL_FRONT_ELEVATION_EVIDENCE.pedimentRiseToSpanRatio, 2);
    expect(entablatureHeight / temple.columnHeight).toBeGreaterThan(0.24);
    expect(entablatureHeight / temple.columnHeight).toBeLessThan(CABELL_FRONT_ELEVATION_EVIDENCE.highEntablatureRatioToColumnHeight + 0.03);
    expect(temple.columnSpacing * 5).toBeCloseTo(15.25, 5);
    expect((temple.porticoWidth - temple.columnSpacing * 5) / 2).toBeGreaterThan(1.4);
  });

  it("steps the entablature forward and recesses the sculptured tympanum behind its frame", () => {
    const stats = measureCabell();
    const architraveZ = maxZInBand(stats.positions, 9.2, 9.5);
    const friezeZ = maxZInBand(stats.positions, 9.8, 10.1);
    const dentilZ = maxZInBand(stats.positions, 10.35, 10.6);
    const corniceZ = maxZInBand(stats.positions, 10.9, 11.25);

    expect(friezeZ).toBeGreaterThan(architraveZ);
    expect(dentilZ).toBeGreaterThan(friezeZ);
    expect(corniceZ - architraveZ).toBeGreaterThan(0.65);
    expect(hasVertex(stats.positions, 0, CABELL_TEMPLE_FRONT.pedimentApexY, 13.355)).toBe(true);
    expect(hasVertex(stats.positions, 0, CABELL_TEMPLE_FRONT.pedimentApexY - CABELL_TEMPLE_FRONT.tympanumReveal * 1.18, 13.055)).toBe(true);
  });

  it("constructs walking-scale portal and sash depth with true reveal planes", () => {
    const depth = CABELL_FACADE_DEPTH_CONSTRUCTION;
    const stats = measureCabell();

    expect(depth.evidenceClassification).toBe("derived-walking-scale-construction-depth-not-surveyed");
    expect(depth.windowOuterRevealPlaneMeters - depth.windowGlassPlaneMeters).toBeCloseTo(depth.windowRevealDepthMeters, 5);
    expect(depth.windowRevealDepthMeters).toBeGreaterThan(0.15);
    expect(depth.portalOuterRevealPlaneMeters - depth.portalDoorPlaneMeters).toBeGreaterThan(0.14);

    // Lower center-left sash: side reveal corners connect the glass plane at
    // z=9.038 to the outer brick-mold plane at z=9.22 in the local facade.
    expect(hasVertex(stats.positions, -6.61, 2.06, 9.038)).toBe(true);
    expect(hasVertex(stats.positions, -6.61, 2.06, 9.22)).toBe(true);
    expect(hasVertex(stats.positions, -6.61, 4.78, 9.22)).toBe(true);
    // Center portal jambs use the same construction logic at the deeper
    // entrance trim plane, while the stair threshold remains outside them.
    expect(hasVertex(stats.positions, -0.77, 1.2, 9.075)).toBe(true);
    expect(hasVertex(stats.positions, -0.77, 1.2, 9.24)).toBe(true);
    expect(hasVertex(stats.positions, -0.77, 4.36, 9.24)).toBe(true);
    // Wing sash planes are anchored to the actual lower wing front at z=6.2,
    // not floated forward onto the central block facade plane.
    expect(hasVertex(stats.positions, -30.005, 2.69, 6.238)).toBe(true);
  });

  it("coordinates pedimented portals, bay-aligned windows, the plinth, and the stair threshold", () => {
    const openings = CABELL_OPENING_HIERARCHY;
    const stats = measureCabell();

    expect(openings.portalFloorY).toBeCloseTo(CABELL_TEMPLE_FRONT.columnBaseY, 5);
    expect(openings.stairWidth).toBeGreaterThan(CABELL_TEMPLE_FRONT.porticoWidth);
    expect(openings.sidePortalX).toBeGreaterThan(CABELL_TEMPLE_FRONT.porticoWidth / 2);
    expect(openings.lowerWindowBayCenters).toEqual([-6.1, -3.05, 3.05, 6.1]);
    expect(openings.porticoBayCenters).toEqual([-6.1, -3.05, 0, 3.05, 6.1]);
    for (const x of [...openings.lowerWindowBayCenters, ...openings.porticoBayCenters]) {
      expect(Math.abs(x) % CABELL_TEMPLE_FRONT.columnSpacing).toBeLessThan(0.01);
    }

    expect(hasVertex(stats.positions, 0, 5.12, 9.37)).toBe(true);
    expect(hasVertex(stats.positions, -openings.sidePortalX, 5.08, 9.37)).toBe(true);
    expect(hasVertex(stats.positions, openings.sidePortalX, 5.08, 9.37)).toBe(true);
  });

  it("replaces the rectangular rear auditorium box with the measured curved stone drum", () => {
    const materials = createWorldMaterials();
    const group = new THREE.Group();
    buildCabellLandmark(group, [0, 0], world, materials);
    const cabell = group.getObjectByName("landmark-old-cabell-hall")!;
    const stats = measureCabell();
    const spec = CABELL_CURVED_APSE;
    const curvedWallRadii = stats.positions
      .filter(([, y, z]) => z < -9 && y >= spec.stoneBaseY - 0.01 && y <= spec.drumTopY + 0.01)
      .map(([x, , z]) => Math.hypot(x, z - spec.centerZ));

    expect(cabell.userData.features).toMatchObject({
      curvedRearAuditoriumApse: true,
      curvedApseRadiusMeters: 18,
      curvedApseStoneTiles: 2606,
      curvedApseWindowOpenings: 5,
      curvedApseDrumSegments: 48,
      rectangularRearAuditoriumBox: false,
    });
    const diagnostics = cabell.userData.features.curvedApseStoneUnitDiagnostics;
    // The declared width band describes ordinary uncut ashlar units. Clipped
    // course-end pieces can be narrower, so the machine contract checks the
    // mean/maximum width and the full course-height distribution rather than
    // pretending every boundary offcut is a full masonry unit.
    expect(diagnostics.widthMeanMeters).toBeGreaterThan(spec.stoneUnitWidthRangeMeters[0]);
    expect(diagnostics.widthMeanMeters).toBeLessThan(spec.stoneUnitWidthRangeMeters[1]);
    expect(diagnostics.widthMaxMeters).toBeLessThanOrEqual(spec.stoneUnitWidthRangeMeters[1] + 0.001);
    expect(diagnostics.heightMinMeters).toBeGreaterThanOrEqual(spec.stoneCourseHeightRangeMeters[0] - 0.001);
    expect(diagnostics.heightMaxMeters).toBeLessThanOrEqual(spec.stoneCourseHeightRangeMeters[1] + 0.001);
    expect(cabell.userData.features.curvedApseMortarJointWidthMeters).toBeCloseTo(0.014, 5);
    expect(curvedWallRadii.length).toBeGreaterThan(2500);
    expect(Math.min(...curvedWallRadii)).toBeGreaterThan(17.9);
    expect(Math.max(...curvedWallRadii)).toBeLessThan(18.2);
    expect(Math.min(...stats.positions.map(([, , z]) => z))).toBeGreaterThan(-22.2);
    expect(Math.min(...stats.positions.map(([, , z]) => z))).toBeLessThan(-21.9);
    expect(hasVertex(stats.positions, 0, spec.stoneBaseY, spec.centerZ - (spec.radiusMeters - 0.035))).toBe(true);
    expect(hasVertex(stats.positions, -(spec.radiusMeters - 0.035), spec.stoneBaseY, spec.centerZ)).toBe(true);
    expect(hasVertex(stats.positions, spec.radiusMeters - 0.035, spec.stoneBaseY, spec.centerZ)).toBe(true);
    expect(stats.positions.some(([, , z]) => z < -23)).toBe(false);
    materials.dispose();
  });

  it("annotates aperture construction and bronze response without invented ornament", () => {
    const materials = createWorldMaterials();
    const group = new THREE.Group();
    buildCabellLandmark(group, [0, 0], world, materials);
    const cabell = group.getObjectByName("landmark-old-cabell-hall")!;

    expect(cabell.userData.features).toMatchObject({
      recessedWindowApertures: true,
      recessedPortalLeaves: true,
      windowRevealDepthMeters: CABELL_FACADE_DEPTH_CONSTRUCTION.windowRevealDepthMeters,
      bronzeDoorMaterial: "existing-dark-bronze-palette",
    });
    expect(cabell.userData.provenance.openingConstruction.jambDepth).toContain("100-200 mm");
    expect(cabell.userData.provenance.openingConstruction.ornament).toContain("no invented");
    materials.dispose();
  });

  it("keeps the narrowed temple front merged, vertex-colored, and exactly budgeted", () => {
    const stats = measureCabell();
    const forwardPorticoXs = stats.positions
      .filter(([, y, z]) => y > CABELL_TEMPLE_FRONT.entablatureBaseY && y < CABELL_TEMPLE_FRONT.pedimentApexY && z > 10)
      .map(([x]) => Math.abs(x));

    expect(Math.max(...forwardPorticoXs)).toBeLessThan(9.5);
    expect(stats.meshCount).toBe(1);
    expect(stats.vertexColored).toBe(true);
    // The redesigned 2,606-unit curved rough-coursed ashlar drum deliberately
    // adds exactly 2,228 triangles over post-PR121 main (7,149) so the stones
    // read as hand-set walking-scale ashlar rather than oversized blocks. That
    // remains inside this lane's explicit +2,500 cap while preserving one
    // merged vertex-colored mesh.
    expect(stats.triangles).toBe(9377);
    expect(stats.triangles).toBeLessThanOrEqual(7149 + 2500);
  });
});
