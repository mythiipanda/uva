import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { GLASS } from "../src/game/materials/palette";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { buildLandmarks } from "../src/game/world/landmarks";
import { LAWN_COLONNADE_OPENING_MODEL, LAWN_COLONNADE_RHYTHM_MODEL, scanLawnColonnadeOpeningRhythm } from "../src/game/world/landmarks/lawn";
import { PAVILION_CLOSE_RANGE_DETAIL_MODEL, PAVILION_FRONT_CONFIGS } from "../src/game/world/landmarks/pavilion";
import { ROTUNDA_CLOSE_RANGE_DETAIL_MODEL, ROTUNDA_SOUTH_PORTICO_MODEL } from "../src/game/world/landmarks/rotunda";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      const position = child.geometry.getAttribute("position");
      triangles += position ? (child.geometry.index ? child.geometry.index.count : position.count) / 3 : 0;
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

function coloredTriangleCount(
  object: THREE.Object3D,
  hex: number,
  accept: (vertices: Array<[number, number, number]>) => boolean,
): number {
  const [red, green, blue] = colorRGB(hex);
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    if (!positions || !colors) return;
    const triangleCornerCount = child.geometry.index?.count ?? positions.count;
    const targetSum = red + green + blue;
    for (let corner = 0; corner + 2 < triangleCornerCount; corner += 3) {
      const vertices: Array<[number, number, number]> = [];
      let colored = true;
      for (let offset = 0; offset < 3; offset += 1) {
        const vertexIndex = child.geometry.index ? child.geometry.index.getX(corner + offset) : corner + offset;
        vertices.push([positions.getX(vertexIndex), positions.getY(vertexIndex), positions.getZ(vertexIndex)]);
        const actualRed = colors.getX(vertexIndex);
        const actualGreen = colors.getY(vertexIndex);
        const actualBlue = colors.getZ(vertexIndex);
        const actualSum = actualRed + actualGreen + actualBlue;
        // Aperture glazing and shadowed construction use restrained tint
        // multipliers. Compare chromatic direction rather than absolute albedo
        // so physical shading does not erase the material-role evidence probe.
        if (
          actualSum < 1e-5
          || Math.abs(actualRed / actualSum - red / targetSum) > 0.0001
          || Math.abs(actualGreen / actualSum - green / targetSum) > 0.0001
          || Math.abs(actualBlue / actualSum - blue / targetSum) > 0.0001
        ) colored = false;
      }
      if (colored && accept(vertices)) count += 1;
    }
  });
  return count;
}

describe("Academical Village close-range fidelity model", () => {
  it("documents measured, derived, and inferred rhythm/depth constraints without claiming carved reconstruction", () => {
    expect(LAWN_COLONNADE_RHYTHM_MODEL.structuralColumnSpacingMeters).toBeCloseTo(1.92, 5);
    expect(LAWN_COLONNADE_RHYTHM_MODEL.source).toContain("HABS VA,2-CHAR,1B");
    expect(LAWN_COLONNADE_RHYTHM_MODEL.inference).toContain("not a claim");

    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.drumWindowRevealMeters).toBeGreaterThan(0.1);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.drumWindowRevealMeters).toBeLessThanOrEqual(0.2);
    expect(ROTUNDA_SOUTH_PORTICO_MODEL.columnXs).toHaveLength(6);
    expect(Math.abs(ROTUNDA_SOUTH_PORTICO_MODEL.columnXs[1]! - ROTUNDA_SOUTH_PORTICO_MODEL.columnXs[0]!)).toBeCloseTo(2.62, 5);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.inference).toContain("not claimed");
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.domeSphericalCapRadiusMeters).toBeGreaterThan(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.habsDomeRadiusMeters);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.domeSphericalCapRadiusMeters).toBeCloseTo(14.7848, 3);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.habsDomeRadiusMeters).toBeCloseTo(38.5 * 0.3048, 4);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.stairRiserShadowHex).toBe(0x8f887d);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerFanlightArchSegments).toBe(5);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerFanlightMuntinCount).toBe(3);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.stairHandrailPostCountPerSide).toBe(6);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.porticoCapitalOrder).toBe("Corinthian");
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.capitalLeafCueCount).toBe(5);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.capitalLeafTierCount).toBe(2);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.porticoSoffitRecessMeters).toBeGreaterThanOrEqual(0.1);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.tympanumRecessDepthMeters).toBeGreaterThanOrEqual(0.2);

    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.modillionProjectionMeters).toBeGreaterThanOrEqual(0.2);
    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.corniceLayering).toBe("architrave-frieze-projecting-cornice");
    expect(PAVILION_FRONT_CONFIGS["pavilion-v"]!.evidence.documented.join(" ")).toContain("modillions");
    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.shutterWidthMeters).toBeGreaterThanOrEqual(0.25);
    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.sashBarWidthMeters).toBeLessThanOrEqual(0.045);
    expect(LAWN_COLONNADE_RHYTHM_MODEL.openingRevealDepthMeters).toBeGreaterThanOrEqual(0.09);
    expect(LAWN_COLONNADE_RHYTHM_MODEL.openingRevealDepthMeters).toBeLessThanOrEqual(0.14);
    expect(LAWN_COLONNADE_RHYTHM_MODEL.columnBaseHeightMeters).toBeGreaterThanOrEqual(0.22);
    expect(LAWN_COLONNADE_OPENING_MODEL.evidence).toContain("one full-height six-panel door per student room");
    expect(LAWN_COLONNADE_OPENING_MODEL.inference).toContain("inference");
    expect(LAWN_COLONNADE_OPENING_MODEL.transomAssemblyCount).toBe(0);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorWidthMeters).toBeGreaterThanOrEqual(0.92);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorWidthMeters).toBeLessThanOrEqual(0.96);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorSillYMeters).toBeGreaterThanOrEqual(0.04);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorSillYMeters).toBeLessThanOrEqual(0.08);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorHeadYMeters).toBeGreaterThanOrEqual(2.18);
    expect(LAWN_COLONNADE_OPENING_MODEL.doorHeadYMeters).toBeLessThanOrEqual(2.28);
    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.doorRevealDepthMeters).toBeGreaterThanOrEqual(0.075);
    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.porticoSoffitRecessMeters).toBeGreaterThanOrEqual(0.1);

    // Pavilion VI is the negative control against spreading a colossal portico
    // across every pavilion: its evidenced porch is one-story and its
    // composition must remain outside the temple/hexastyle colossal builders.
    expect(PAVILION_FRONT_CONFIGS["pavilion-vi"]!.composition).toBe("porch-pediment");
    expect(PAVILION_FRONT_CONFIGS["pavilion-vi"]!.porticoDepth).toBeLessThan(2.6);
  });

  it("keeps the reworked landmarks merged inside exact documented triangle budgets", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, terrain);
    const rotunda = result.group.getObjectByName("landmark-rotunda")!;
    const lawn = result.group.getObjectByName("landmark-the-lawn")!;
    const pavilions = result.group.getObjectByName("landmark-pavilions")!;
    const herringbone = result.group.getObjectByName("lawn-colonnade-herringbone-floors")!;

    expect(meshCount(rotunda)).toBe(1);
    expect(meshCount(lawn)).toBe(1);
    expect(meshCount(pavilions)).toBe(1);
    // R3PORTICOSHELL1 keeps the measured portico cadence while replacing
    // hidden continuous backing with disjoint exposed-gap plates funded by the
    // bounded dome-segment redistribution.
    expect(triangleCount(rotunda)).toBe(10061);
    // R3OPENINGS1 deletes the unsupported continuous paired door+window
    // lattice and replaces it with 52 evidence-census door-only assemblies.
    // R3COLONNADEJOIST1 then replaces 460 zero-thickness tie triangles with
    // 2,544 bounded solid-joist triangles plus 156 clipped column-line beam
    // triangles, a net +2,240 visible-construction increase over the PR146
    // census. R3COLONNADEORDER1 then removes each hidden square abacus and
    // reinvests those triangles plus a bounded +8/column in visible capital
    // casings, a further exact +920-triangle increase. R3DOORCRAFT1 then
    // replaces continuous graphic door strips with discrete six-panel painted
    // joinery at the audited exact +832-triangle lane allowance.
    // R3COLONNADETERMINATION1 then subtracts generic ceiling/fascia/roof/
    // lattice/rear-wall ribbons only inside measured pavilion-front
    // interruptions, with minimal end closures, for an exact -1,330 triangles.
    expect(triangleCount(lawn)).toBe(22242);
    expect(triangleCount(herringbone)).toBe(1375);
    expect(triangleCount(lawn) + triangleCount(herringbone)).toBe(23617);
    expect(triangleCount(lawn) + triangleCount(herringbone)).toBeLessThanOrEqual(24115);
    expect(triangleCount(pavilions)).toBe(13268);

    const openingScan = scanLawnColonnadeOpeningRhythm(world, terrain);
    expect(openingScan).toMatchObject({
      bayCount: 52,
      doorCount: 52,
      shutteredWindowCount: 0,
      pairedCount: 0,
      columnCount: 115,
      unsupportedTransomCount: 0,
      roomMassPunctureCount: 0,
      coplanarDuplicateTrimCount: 0,
      correctedTargetDoorTriangles: 1560,
      legacyOutsideTargetCount: 0,
    });
    expect(openingScan.perSide["1"]).toMatchObject({ bays: 26, doors: 26, shutteredWindows: 0, columns: 59 });
    expect(openingScan.perSide["-1"]).toMatchObject({ bays: 26, doors: 26, shutteredWindows: 0, columns: 56 });
    expect(openingScan.minDoorWindowGapMeters).toBe(0);
    expect(openingScan.minAssemblyGapMeters).toBeCloseTo(1.95, 5);
    expect(openingScan.doorPanelScan).toEqual({
      centerVerticalStileCueCountPerDoor: 1,
      horizontalRailCueCountPerDoor: 2,
      rowCount: 3,
      columnCount: 2,
      panelCount: 6,
    });
    expect(openingScan.revealDepthScan).toMatchObject({
      trimProudPlaneOffsetMeters: 0.125,
      revealBackingPlaneOffsetMeters: 0.034,
      doorLeafPlaneOffsetMeters: 0.058,
    });
    expect(openingScan.revealDepthScan.doorLeafToTrimPhysicalSeparationMeters).toBeGreaterThanOrEqual(0.06);
    materials.dispose();
  });

  it("emits recessed glazing, portico soffit shadow, and increased colonnade bay rhythm as geometry", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const rotunda = result.group.getObjectByName("landmark-rotunda")!;
    const lawn = result.group.getObjectByName("landmark-the-lawn")!;
    const pavilions = result.group.getObjectByName("landmark-pavilions")!;

    const recessedRotundaGlass = coloredTriangleCount(rotunda, GLASS, (vertices) => vertices.every(([x, y, z]) => {
      const radius = Math.hypot(x, z);
      return radius > 10.7 && radius < 11.0 && y > 3.0 && y < 11.0;
    }));
    const soffitShadow = coloredTriangleCount(rotunda, ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.soffitShadowHex, (vertices) => vertices.every(([, y, z]) => (
      y > 10.55 && y < 10.75 && z > 9 && z < 16
    )));
    const colonnadeGlazing = coloredTriangleCount(lawn, GLASS, (vertices) => vertices.every(([, y]) => y > 0.8 && y < 2.7));
    const rotundaStairRisers = coloredTriangleCount(rotunda, ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.stairRiserShadowHex, (vertices) => vertices.every(([, y, z]) => (
      y > 0.02 && y < 2.15 && z > 15.5 && z < 24.2
    )));
    const rotundaLowerFanlightGlass = coloredTriangleCount(rotunda, GLASS, (vertices) => vertices.every(([x, y, z]) => {
      const radius = Math.hypot(x, z);
      return radius > 12.65 && radius < 13.35 && y > 0.72 && y < 2.15;
    }));
    const lawnShutters = coloredTriangleCount(lawn, 0x26362f, (vertices) => vertices.every(([, y]) => y > 0.75 && y < 2.55));
    const lawnDoors = coloredTriangleCount(lawn, LAWN_COLONNADE_OPENING_MODEL.doorHex, (vertices) => vertices.every(([, y]) => y >= 0.0 && y < 2.3));
    const pavilionShutters = coloredTriangleCount(pavilions, PAVILION_CLOSE_RANGE_DETAIL_MODEL.shutterHex, (vertices) => vertices.every(([, y]) => y > 0.7 && y < 7.2));
    const pavilionPorticoSoffits = coloredTriangleCount(pavilions, PAVILION_CLOSE_RANGE_DETAIL_MODEL.porticoSoffitShadowHex, () => true);

    // At least twenty-four rectangular glazing planes (two triangles each)
    // remain independently identifiable behind the masonry annuli; arch-head
    // fan glazing is asserted separately below.
    expect(recessedRotundaGlass).toBeGreaterThanOrEqual(48);
    expect(soffitShadow).toBeGreaterThanOrEqual(2);
    // The HABS-corrected connector census emits no repetitive walk-facing
    // glazing or shutter pair. Exact zero counts are the negative control
    // against resurrecting the unsupported continuous paired lattice.
    expect(colonnadeGlazing).toBe(0);
    // Fifteen collision-aligned risers contribute two single-sided triangles
    // each; the lowest riser touches y=0 and is intentionally outside this
    // positive-height color probe.
    expect(rotundaStairRisers).toBeGreaterThanOrEqual(28);
    expect(rotundaLowerFanlightGlass).toBeGreaterThanOrEqual(40);
    expect(lawnShutters).toBe(0);
    expect(lawnDoors).toBe(104);
    expect(pavilionShutters).toBeGreaterThanOrEqual(32);
    expect(pavilionPorticoSoffits).toBe(72);
    materials.dispose();
  });
});
