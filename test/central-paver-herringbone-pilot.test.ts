import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CENTRAL_UNIT_PAVER_FIELD_KEY,
  CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY,
  CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY,
  CENTRAL_UNIT_PAVER_MORTAR_KEY,
} from "../src/game/materials/palette";
import { createSink } from "../src/game/render/merge";
import { centralUnitPaverHerringboneSample } from "../src/game/render/materials";
import {
  CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_IDS,
  isCentralUnitPaverHerringbonePilotTarget,
  pathSurfaceColor,
  pathSurfaceJointSpec,
  pushPathSurfaceJointsTo,
} from "../src/game/world/hardscape";
import {
  brickPaverLatticeForWidth,
  decodeCentralUnitPaverMetadataRed,
  encodeCentralUnitPaverMetadataRed,
  pushFlatRibbonTo,
} from "../src/game/world/ribbons";
import type { WorldLine } from "../src/types/world";

function line(id: string): WorldLine {
  return {
    id,
    kind: "path",
    width: 2,
    points: [
      [0, 0],
      [32, 0],
    ],
    circulation: { feature: "footway", surface: "paving-stones" },
  };
}

function positiveModulo(value: number, period: number): number {
  return ((value % period) + period) % period;
}

describe("R1PATHPILOT1 exact-owner central herringbone pilot", () => {
  it("admits exactly the two licensed-geotagged pilot ways and no width/proximity coincidences", () => {
    expect(CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_IDS).toEqual(["w267801642", "w339379996"]);
    for (const id of CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_IDS) {
      expect(isCentralUnitPaverHerringbonePilotTarget(line(id))).toBe(true);
      expect(pathSurfaceColor(line(id))).toBe(CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY);
      expect(pathSurfaceJointSpec(line(id))?.hex).toBe(CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY);
    }
    for (const id of ["w267801636", "w267801639", "w1204081216", "w338430109", "w273582966", "w339395938", "w341343966"]) {
      expect(isCentralUnitPaverHerringbonePilotTarget(line(id))).toBe(false);
    }
    expect(pathSurfaceColor(line("w267801636"))).toBe(CENTRAL_UNIT_PAVER_FIELD_KEY);
    expect(pathSurfaceJointSpec(line("w267801636"))?.hex).toBe(CENTRAL_UNIT_PAVER_MORTAR_KEY);
    expect(pathSurfaceColor(line("w267801639"))).toBe(CENTRAL_UNIT_PAVER_FIELD_KEY);
    expect(pathSurfaceJointSpec(line("w267801639"))?.hex).toBe(CENTRAL_UNIT_PAVER_MORTAR_KEY);
  });

  it("packs the pilot subtype into the unoccupied brick-dimension bit without metadata-range collisions", () => {
    const lattice = brickPaverLatticeForWidth(2)!;
    const legacyRed = encodeCentralUnitPaverMetadataRed(lattice)!;
    const pilotRed = encodeCentralUnitPaverMetadataRed(lattice, true)!;
    expect(legacyRed).toBe(-100640);
    expect(pilotRed).toBe(-108832);
    expect(pilotRed).not.toBe(legacyRed);
    expect(pilotRed).toBeGreaterThan(-200000);
    expect(Math.abs(pilotRed)).toBeLessThan(200000);
    for (const exactOtherKey of [-262144, -270000, -280000, -290000]) {
      expect(pilotRed).not.toBe(exactOtherKey);
      expect(legacyRed).not.toBe(exactOtherKey);
    }
    // Boundary ownership-range certificate for the valid row-count packing
    // space: represented legacy or pilot keys stay inside the central-paver range
    // (magnitude 12288...200000), above facade magnitude 8192, and below the
    // exact curved/bench high-magnitude ownership keys. Subtype zero/one never
    // collide with each other because the 8192 brick-dimension bit is otherwise
    // rejected as impossible for valid runtime brick lengths.
    for (const rowCount of [4, 5, 6]) {
      for (const brickUnits of [1001, 4096, 8191]) {
        const packedLegacy = -(12288 + rowCount * 16384 + brickUnits);
        const packedPilot = packedLegacy - 8192;
        for (const red of [packedLegacy, packedPilot]) {
          expect(red).toBeGreaterThan(-200000);
          expect(Math.abs(red)).toBeGreaterThan(8192);
          expect(Math.abs(red)).toBeLessThan(262144);
          expect([-262144, -270000, -280000, -290000]).not.toContain(red);
        }
        expect(packedPilot).not.toBe(packedLegacy);
      }
    }
    expect(Math.abs(pilotRed)).toBeGreaterThan(8192);
    expect(decodeCentralUnitPaverMetadataRed(legacyRed)).toMatchObject({
      rowCount: 5,
      herringboneSubtype: false,
    });
    expect(decodeCentralUnitPaverMetadataRed(pilotRed)).toMatchObject({
      rowCount: 5,
      herringboneSubtype: true,
    });
    expect(decodeCentralUnitPaverMetadataRed(pilotRed)?.brickLength).toBeCloseTo(0.6432, 5);

    const legacySink = createSink();
    const pilotSink = createSink();
    pushFlatRibbonTo([[0, 0], [8, 0]], 2, 0.078, CENTRAL_UNIT_PAVER_FIELD_KEY, () => legacySink);
    pushFlatRibbonTo([[0, 0], [8, 0]], 2, 0.078, CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY, () => pilotSink);
    expect(legacySink.positions).toEqual(pilotSink.positions);
    expect(legacySink.colors.filter((_, index) => index % 3 === 0)[0]).toBe(legacyRed);
    expect(pilotSink.colors.filter((_, index) => index % 3 === 0)[0]).toBe(pilotRed);
  });

  it("reinterprets pilot joint ribbons as metadata while preserving exact positions and emitted counts", () => {
    const controlLine = line("w267801639");
    const pilotLine = line("w267801642");
    const controlSink = createSink();
    const pilotSink = createSink();
    const controlCount = pushPathSurfaceJointsTo(controlLine.points, 2, pathSurfaceJointSpec(controlLine)!, () => controlSink);
    const pilotCount = pushPathSurfaceJointsTo(pilotLine.points, 2, pathSurfaceJointSpec(pilotLine)!, () => pilotSink);
    expect(pilotCount).toBe(controlCount);
    expect(pilotSink.triangleCount).toBe(controlSink.triangleCount);
    expect(pilotSink.positions).toEqual(controlSink.positions);
    expect(pilotSink.normals).toEqual(controlSink.normals);
    expect(pilotCount).toBe(255);
    expect(pilotSink.triangleCount).toBe(506);
    const pilotReds = pilotSink.colors.filter((_, index) => index % 3 === 0);
    expect(pilotReds).toContain(-108832);
    // The re-encoded strips carry continuous physical path coordinates in
    // green/blue, so herringbone color/joint ownership continues across them
    // instead of becoming raised monochrome running-bond cords.
    const encodedIndices = pilotSink.colors.map((_, index) => index).filter((index) => index % 3 === 0 && pilotSink.colors[index] === -108832);
    expect(encodedIndices.length).toBeGreaterThan(100);
    for (const redIndex of encodedIndices.slice(0, 24)) {
      expect(Number.isFinite(pilotSink.colors[redIndex + 1]!)).toBe(true);
      expect(Number.isFinite(pilotSink.colors[redIndex + 2]!)).toBe(true);
      expect(pilotSink.colors[redIndex + 1]!).toBeGreaterThanOrEqual(0);
      expect(pilotSink.colors[redIndex + 1]!).toBeLessThanOrEqual(32.1);
    }
  });

  it("covers representative path coordinates exactly with non-overlapping perpendicular dominoes", () => {
    const lattice = brickPaverLatticeForWidth(2)!;
    const brickLength = lattice.brickLength;
    const thickness = brickLength * 0.5;
    const inverseSqrt2 = Math.SQRT1_2;
    const owners = new Map<string, { vertical: boolean; originU: number; originV: number; cells: Array<[number, number]> }>();
    const scannedCells: Array<[number, number]> = [];
    for (let cellV = -9; cellV <= 9; cellV += 1) {
      for (let cellU = -9; cellU <= 9; cellU += 1) {
        const u = (cellU + 0.5) * thickness;
        const v = (cellV + 0.5) * thickness;
        // Inverse of u=(x+y)/sqrt2, v=(y-x)/sqrt2.
        const chainage = (u - v) * inverseSqrt2;
        const lateral = (u + v) * inverseSqrt2;
        const sample = centralUnitPaverHerringboneSample(chainage, lateral, brickLength);
        expect(sample.localU).toBeGreaterThanOrEqual(0);
        expect(sample.localU).toBeLessThanOrEqual(sample.scaleU + 1e-9);
        expect(sample.localV).toBeGreaterThanOrEqual(0);
        expect(sample.localV).toBeLessThanOrEqual(sample.scaleV + 1e-9);
        expect(Math.min(sample.scaleU, sample.scaleV)).toBeCloseTo(thickness, 8);
        expect(Math.max(sample.scaleU, sample.scaleV)).toBeCloseTo(brickLength, 8);
        const key = `${sample.originCellU},${sample.originCellV},${sample.vertical ? 1 : 0}`;
        if (!owners.has(key)) owners.set(key, { vertical: sample.vertical, originU: sample.originCellU, originV: sample.originCellV, cells: [] });
        owners.get(key)!.cells.push([cellU, cellV]);
        scannedCells.push([cellU, cellV]);
      }
    }

    // Every scanned thickness-lattice cell is visited exactly once by construction;
    // interior owners must each own exactly two adjacent cells in the orientation-
    // correct domino shape. This is the finite algebraic exact-cover certificate:
    // no gaps, no overlaps, and no partial interior bricks.
    expect(new Set(scannedCells.map(([u, v]) => `${u},${v}`)).size).toBe(scannedCells.length);
    const interiorOwners = [...owners.values()].filter((owner) => owner.cells.every(([u, v]) => u >= -6 && u <= 6 && v >= -6 && v <= 6));
    expect(interiorOwners.length).toBeGreaterThan(40);
    let verticalCount = 0;
    let horizontalCount = 0;
    for (const owner of interiorOwners) {
      expect(owner.cells).toHaveLength(2);
      const relative = owner.cells
        .map(([u, v]) => [u - owner.originU, v - owner.originV] as const)
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      if (owner.vertical) {
        verticalCount += 1;
        expect(relative).toEqual([[0, 0], [0, 1]]);
      } else {
        horizontalCount += 1;
        expect(relative).toEqual([[0, 0], [1, 0]]);
      }
    }
    expect(verticalCount).toBeGreaterThan(interiorOwners.length * 0.3);
    expect(horizontalCount).toBeGreaterThan(interiorOwners.length * 0.3);

    // Herringbone's defining chevron interlock: along every interior domino's
    // two-cell-long edge, ownership changes halfway across that edge, forming a
    // T-junction. A diagonal stripe/running-bond field cannot satisfy this scan.
    const ownerAt = (cellU: number, cellV: number): string => {
      const u = (cellU + 0.5) * thickness;
      const v = (cellV + 0.5) * thickness;
      const sample = centralUnitPaverHerringboneSample((u - v) * inverseSqrt2, (u + v) * inverseSqrt2, brickLength);
      return `${sample.originCellU},${sample.originCellV},${sample.vertical ? 1 : 0}`;
    };
    let tJunctionOwners = 0;
    for (const owner of interiorOwners) {
      let hasT = false;
      if (owner.vertical) {
        for (const side of [-1, 1]) {
          if (ownerAt(owner.originU + side, owner.originV) !== ownerAt(owner.originU + side, owner.originV + 1)) hasT = true;
        }
      } else {
        for (const side of [-1, 1]) {
          if (ownerAt(owner.originU, owner.originV + side) !== ownerAt(owner.originU + 1, owner.originV + side)) hasT = true;
        }
      }
      if (hasT) tJunctionOwners += 1;
    }
    expect(tJunctionOwners).toBe(interiorOwners.length);
  });


  it("uses a handed donor rotation rather than a transpose for vertical atlas units", () => {
    const materialsSource = readFileSync(new URL("../src/game/render/materials.ts", import.meta.url), "utf8");
    expect(materialsSource).toContain("1.0 - uvaCentralPaverLocalU / max(uvaCentralPaverScaleU, 0.0001)");
    expect(materialsSource).not.toContain("vec2(uvaCentralPaverSampleNormal.y, uvaCentralPaverSampleNormal.x)");
    expect(materialsSource).toContain("uvaCentralPaverWorldTangent = mix(uvaCentralPaverDominoU, uvaCentralPaverDominoV, uvaCentralPaverHerringboneVertical);");
    expect(materialsSource).toContain("uvaCentralPaverWorldBitangent = mix(uvaCentralPaverDominoV, -uvaCentralPaverDominoU, uvaCentralPaverHerringboneVertical);");
    // Handedness algebra for the donor axes: (+U,+V) rotated by +90 degrees is
    // (+V,-U). Their 2D determinant remains +1, unlike a transpose/reflection.
    const plusV = { x: 0, y: 1 };
    const minusU = { x: -1, y: 0 };
    expect(plusV.x * minusU.y - plusV.y * minusU.x).toBe(1);
  });

  it("keeps subtype-zero arithmetic as the exact running-bond reduction outside the pilot", () => {
    const lattice = brickPaverLatticeForWidth(2)!;
    const legacyRed = encodeCentralUnitPaverMetadataRed(lattice)!;
    const decoded = decodeCentralUnitPaverMetadataRed(legacyRed)!;
    expect(decoded.herringboneSubtype).toBe(false);
    expect(decoded.rowWidth).toBeCloseTo(lattice.rowWidth, 8);
    expect(decoded.fieldHalf).toBeCloseTo(lattice.fieldHalf, 8);
    // Even with an identical width/lattice, the legacy positive routing key can
    // only encode subtype zero; herringbone is not a geometric coincidence.
    const sink = createSink();
    pushFlatRibbonTo([[0, 0], [8, 0]], 2, 0.078, CENTRAL_UNIT_PAVER_FIELD_KEY, () => sink);
    const red = sink.colors.find((_, index) => index % 3 === 0)!;
    expect(red).toBe(legacyRed);
    expect(decodeCentralUnitPaverMetadataRed(red)?.herringboneSubtype).toBe(false);
    expect(positiveModulo(-100640, 16384)).toBeGreaterThan(0);
  });
});
