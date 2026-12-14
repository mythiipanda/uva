import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  WILSDORF_BUILDING_ID,
  WILSDORF_HIGH_CENTRAL_HEIGHT_METERS,
  WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS,
  WILSDORF_LOWER_TRANSITION_HEIGHT_METERS,
  WILSDORF_MASSING_EVIDENCE,
  WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS,
  WILSDORF_UPPER_MASSING_SHELLS,
  isWilsdorfMassingBuilding,
  wilsdorfShellLocalRing,
} from "../src/game/world/wilsdorf-massing";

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
const wilsdorfRecord = world.buildings.find((building) => building.id === WILSDORF_BUILDING_ID);
if (!wilsdorfRecord) throw new Error("Wilsdorf Hall w44528451 missing from world snapshot");
const wilsdorf = wilsdorfRecord;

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
      expect(pointInRing(point, wilsdorf.footprint) || distanceToRing(point, wilsdorf.footprint) < 0.002).toBe(true);
    }
  }
}

describe("Wilsdorf Hall measured massing evidence partition", () => {
  it("is scoped to exactly w44528451 and labels the evidence chain", () => {
    expect(isWilsdorfMassingBuilding(WILSDORF_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528749", "w44528589", "w44528621", "w44528552", "w396640941", "r330904", "w44528393", "w341688937"]) {
      expect(isWilsdorfMassingBuilding(negativeControl)).toBe(false);
    }
    expect(WILSDORF_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(WILSDORF_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(WILSDORF_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(WILSDORF_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(WILSDORF_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(WILSDORF_MASSING_EVIDENCE.residualPeaks.label).toBe("unknown");
    expect(WILSDORF_MASSING_EVIDENCE.ndsm.sampleCount).toBe(1488);
  });

  it("uses the derived terrain-corrected plane datums rather than a scalar hip retune", () => {
    expect(WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS).toBeCloseTo(12.875, 5);
    expect(WILSDORF_LOWER_TRANSITION_HEIGHT_METERS).toBeCloseTo(14.91, 5);
    expect(WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS).toBeCloseTo(16.775, 5);
    expect(WILSDORF_HIGH_CENTRAL_HEIGHT_METERS).toBeCloseTo(19.385, 5);
    expect(WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS).toBeLessThan(WILSDORF_LOWER_TRANSITION_HEIGHT_METERS);
    expect(WILSDORF_LOWER_TRANSITION_HEIGHT_METERS).toBeLessThan(WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS);
    expect(WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS).toBeLessThan(WILSDORF_HIGH_CENTRAL_HEIGHT_METERS);
    expect(WILSDORF_HIGH_CENTRAL_HEIGHT_METERS).toBeLessThan(20);
  });

  it("keeps every derived upper-shell boundary inside or boundary-coincident with the OSM footprint", () => {
    expect(WILSDORF_UPPER_MASSING_SHELLS).toHaveLength(3);
    const areas = WILSDORF_UPPER_MASSING_SHELLS.map((shell) => Math.abs(ringSignedArea(shell.ring as readonly (readonly [number, number])[])));
    expect(areas[0]!).toBeGreaterThan(1100);
    expect(areas[0]!).toBeLessThan(1180);
    expect(areas[1]!).toBeGreaterThan(930);
    expect(areas[1]!).toBeLessThan(1010);
    expect(areas[2]!).toBeGreaterThan(350);
    expect(areas[2]!).toBeLessThan(410);
    expect(areas[0]!).toBeGreaterThan(areas[1]!);
    expect(areas[1]!).toBeGreaterThan(areas[2]!);
    for (const shell of WILSDORF_UPPER_MASSING_SHELLS) expectRingInsideFootprint(shell.ring as readonly (readonly [number, number])[]);
  });

  it("converts serialized derived rings into finite counterclockwise local rings", () => {
    for (const shell of WILSDORF_UPPER_MASSING_SHELLS) {
      const ring = wilsdorfShellLocalRing(shell);
      expect(ring).toHaveLength(shell.ring.length);
      expect(ringSignedArea(ring as readonly (readonly [number, number])[])).toBeGreaterThan(0);
      for (const point of ring) {
        expect(Number.isFinite(point[0])).toBe(true);
        expect(Number.isFinite(point[1])).toBe(true);
      }
    }
  });
});

describe("Wilsdorf Hall emitted massing", () => {
  it("removes the continuous hip, emits nested flat planes, suppresses upper openings, and stays under the isolated cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, wilsdorf as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let originalWallCapVertices = 0;
    let originalHipMaxVertices = 0;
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
        if (Math.abs(y - 11.7) < 1e-4 && chunk.slot === "solid") originalWallCapVertices += 1;
        if (Math.abs(y - 15.865) < 0.01 && chunk.slot === "solid") originalHipMaxVertices += 1;
        if (Math.abs(y - WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") lowerCapVertices += 1;
        if ((Math.abs(y - WILSDORF_LOWER_TRANSITION_HEIGHT_METERS) < 1e-4
          || Math.abs(y - WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS) < 1e-4
          || Math.abs(y - WILSDORF_HIGH_CENTRAL_HEIGHT_METERS) < 1e-4) && chunk.slot === "solid") upperCapVertices += 1;
        if (chunk.slot === "solid" && y > WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS + 0.05 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS + 0.05) upperGlazingVertices += 1;
      }
    }

    expect(maxY).toBeCloseTo(WILSDORF_HIGH_CENTRAL_HEIGHT_METERS, 4);
    expect(originalWallCapVertices).toBe(0);
    expect(originalHipMaxVertices).toBe(0);
    expect(lowerCapVertices).toBeGreaterThan(0);
    expect(upperCapVertices).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVertices).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === WILSDORF_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const wilsdorfFragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(wilsdorfFragments.length).toBeGreaterThan(0);
    expect(wilsdorfFragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(500);
    expect([...wilsdorfFragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
