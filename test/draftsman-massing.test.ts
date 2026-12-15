import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  DRAFTSMAN_BUILDING_ID,
  DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS,
  DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS,
  DRAFTSMAN_MASSING_EVIDENCE,
  DRAFTSMAN_MID_ROOF_HEIGHT_METERS,
  DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS,
  DRAFTSMAN_UPPER_MASSING_SHELLS,
  DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS,
  draftsmanShellLocalRing,
  isDraftsmanMassingBuilding,
} from "../src/game/world/draftsman-massing";

interface WorldJsonBuilding {
  id: string;
  footprint: [number, number][];
  height: number;
  kind: string;
  roof: string;
  material: string;
  levels?: number;
  architecture?: Record<string, unknown>;
  nameIndex?: number;
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as { buildings: WorldJsonBuilding[] };
const draftsmanRecord = world.buildings.find((building) => building.id === DRAFTSMAN_BUILDING_ID);
if (!draftsmanRecord) throw new Error("Draftsman Hotel w575374619 missing from world snapshot");
const draftsman = draftsmanRecord;

function ringSignedArea(ring: readonly (readonly [number, number])[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += (a[0] * b[1] - b[0] * a[1]) / 2;
  }
  return area;
}

function pointInRing(point: readonly [number, number], ring: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(point: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dz));
}

function distanceToRing(point: readonly [number, number], ring: readonly (readonly [number, number])[]): number {
  let distance = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    distance = Math.min(distance, distanceToSegment(point, ring[i]!, ring[(i + 1) % ring.length]!));
  }
  return distance;
}

function expectRingInsideFootprint(ring: readonly (readonly [number, number])[]): void {
  for (let edge = 0; edge < ring.length; edge += 1) {
    const a = ring[edge]!;
    const b = ring[(edge + 1) % ring.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(length / 0.2));
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      expect(pointInRing(point, draftsman.footprint) || distanceToRing(point, draftsman.footprint) < 0.002).toBe(true);
    }
  }
}

describe("Draftsman Hotel measured massing evidence partition", () => {
  it("is scoped to exactly w575374619 and labels the evidence chain", () => {
    expect(isDraftsmanMassingBuilding(DRAFTSMAN_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528288", "w254297278", "w344842960", "w396640941", "r5956384", "w676185250", "w676185270", "w44528451"]) {
      expect(isDraftsmanMassingBuilding(negativeControl)).toBe(false);
    }
    expect(DRAFTSMAN_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(DRAFTSMAN_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(DRAFTSMAN_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(DRAFTSMAN_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(DRAFTSMAN_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(DRAFTSMAN_MASSING_EVIDENCE.residualPeaks.label).toBe("unknown");
    expect(DRAFTSMAN_MASSING_EVIDENCE.ndsm.sampleCount).toBe(1251);
    expect(DRAFTSMAN_MASSING_EVIDENCE.ndsm.highCellsAtLeast20Meters).toBe(982);
  });

  it("uses five terrain-corrected massing datums rather than a scalar slab retune", () => {
    expect(DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS).toBeCloseTo(6.875, 5);
    expect(DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS).toBeCloseTo(9.29, 5);
    expect(DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS).toBeCloseTo(13.14, 5);
    expect(DRAFTSMAN_MID_ROOF_HEIGHT_METERS).toBeCloseTo(30.78, 5);
    expect(DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS).toBeCloseTo(35.49, 5);
    expect(DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS).toBeLessThan(DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS);
    expect(DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS).toBeLessThan(DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS);
    expect(DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS).toBeLessThan(DRAFTSMAN_MID_ROOF_HEIGHT_METERS);
    expect(DRAFTSMAN_MID_ROOF_HEIGHT_METERS).toBeLessThan(DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS);
    expect(DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS).toBeLessThan(37.327);
  });

  it("keeps every derived shell boundary inside or boundary-coincident with the OSM footprint", () => {
    expect(DRAFTSMAN_UPPER_MASSING_SHELLS).toHaveLength(4);
    expect(DRAFTSMAN_UPPER_MASSING_SHELLS.map((shell) => shell.ring.length)).toEqual([9, 4, 12, 21]);
    const areas = DRAFTSMAN_UPPER_MASSING_SHELLS.map((shell) => Math.abs(ringSignedArea(shell.ring as readonly (readonly [number, number])[])));
    expect(areas[0]!).toBeGreaterThan(95);
    expect(areas[0]!).toBeLessThan(116);
    expect(areas[1]!).toBeGreaterThan(62);
    expect(areas[1]!).toBeLessThan(84);
    expect(areas[2]!).toBeGreaterThan(900);
    expect(areas[2]!).toBeLessThan(955);
    expect(areas[3]!).toBeGreaterThan(340);
    expect(areas[3]!).toBeLessThan(390);
    for (const shell of DRAFTSMAN_UPPER_MASSING_SHELLS) expectRingInsideFootprint(shell.ring as readonly (readonly [number, number])[]);
  });

  it("converts serialized derived rings into finite counterclockwise local rings", () => {
    for (const shell of DRAFTSMAN_UPPER_MASSING_SHELLS) {
      const ring = draftsmanShellLocalRing(shell);
      expect(ring).toHaveLength(shell.ring.length);
      expect(ringSignedArea(ring as readonly (readonly [number, number])[])).toBeGreaterThan(0);
      for (const point of ring) {
        expect(Number.isFinite(point[0])).toBe(true);
        expect(Number.isFinite(point[1])).toBe(true);
      }
    }
  });
});

describe("Draftsman Hotel emitted massing", () => {
  it("removes the uniform 10.3m slab, emits base plus four bounded flat masses, suppresses upper openings, and stays under the isolated cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, draftsman as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let originalUniformCapVertices = 0;
    let lowerCapVertices = 0;
    let upperCapVertices = 0;
    let upperEncodedVertices = 0;
    let upperGlazingVertices = 0;
    for (const chunk of chunks.snapshotSinks()) {
      if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
      if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
      const sink = chunk.sink;
      for (let vertex = 0; vertex < sink.positions.length / 3; vertex += 1) {
        const offset = vertex * 3;
        const y = sink.positions[offset + 1]!;
        maxY = Math.max(maxY, y);
        if (Math.abs(y - 10.3) < 1e-4 && chunk.slot === "solid") originalUniformCapVertices += 1;
        if (Math.abs(y - DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") lowerCapVertices += 1;
        if ((Math.abs(y - DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS) < 1e-4
          || Math.abs(y - DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS) < 1e-4
          || Math.abs(y - DRAFTSMAN_MID_ROOF_HEIGHT_METERS) < 1e-4
          || Math.abs(y - DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS) < 1e-4) && chunk.slot === "solid") upperCapVertices += 1;
        if (chunk.slot === "solid" && y > DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS + 0.05 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS + 0.05) upperGlazingVertices += 1;
      }
    }

    expect(maxY).toBeCloseTo(DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS, 4);
    expect(originalUniformCapVertices).toBe(0);
    expect(lowerCapVertices).toBeGreaterThan(0);
    expect(upperCapVertices).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVertices).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === DRAFTSMAN_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const draftsmanFragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(draftsmanFragments.length).toBeGreaterThan(0);
    expect(draftsmanFragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(500);
    expect([...draftsmanFragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
