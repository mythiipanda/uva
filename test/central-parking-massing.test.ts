import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  CENTRAL_PARKING_BUILDING_ID,
  CENTRAL_PARKING_CANOPY_RING,
  CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS,
  CENTRAL_PARKING_MASSING_EVIDENCE,
  centralParkingCanopyLocalRing,
  isCentralParkingMassingBuilding,
} from "../src/game/world/central-parking-massing";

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
const centralParking = world.buildings.find((building) => building.id === CENTRAL_PARKING_BUILDING_ID);
if (!centralParking) throw new Error("Central Grounds Parking w342870532 missing from world snapshot");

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

describe("Central Grounds Parking measured massing evidence partition", () => {
  it("is scoped to exactly w342870532 and labels the evidence chain", () => {
    expect(isCentralParkingMassingBuilding(CENTRAL_PARKING_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528552", "w44528749", "w44528451", "r5956384", "w396640941", "w264230381"]) {
      expect(isCentralParkingMassingBuilding(negativeControl)).toBe(false);
    }
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.residualDetail.label).toBe("unknown");
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.ndsm.sampleCount).toBe(1482);
    expect(CENTRAL_PARKING_MASSING_EVIDENCE.ndsm.terrainCorrectedQuantilesMeters.q50).toBeCloseTo(13.942139, 5);
  });

  it("uses the terrain-corrected dominant high-component median rather than raw sloped-ground nDSM prose", () => {
    expect(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS).toBeCloseTo(13.942139, 5);
    expect(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS).toBeGreaterThan(13.8);
    expect(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS).toBeLessThan(14.1);
    expect(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS / centralParking.height).toBeGreaterThan(2.1);
    expect(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS).toBeLessThan(15);
  });

  it("keeps every sampled derived canopy-ring boundary point inside or boundary-coincident with the OSM footprint", () => {
    const footprint = centralParking.footprint;
    const canopy = CENTRAL_PARKING_CANOPY_RING;
    expect(canopy.length).toBe(4);
    expect(Math.abs(ringSignedArea(canopy))).toBeGreaterThan(1370);
    expect(Math.abs(ringSignedArea(canopy))).toBeLessThan(1390);
    for (let edge = 0; edge < canopy.length; edge += 1) {
      const a = canopy[edge]!;
      const b = canopy[(edge + 1) % canopy.length]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(length / 0.2));
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        expect(pointInRing(point, footprint) || distanceToRing(point, footprint) < 0.002).toBe(true);
      }
    }
  });

  it("converts the serialized derived ring into a finite counterclockwise local ring", () => {
    const ring = centralParkingCanopyLocalRing();
    expect(ring).toHaveLength(CENTRAL_PARKING_CANOPY_RING.length);
    expect(ringSignedArea(ring as readonly (readonly [number, number])[])).toBeGreaterThan(0);
    for (const point of ring) {
      expect(Number.isFinite(point[0])).toBe(true);
      expect(Number.isFinite(point[1])).toBe(true);
    }
  });
});

describe("Central Grounds Parking emitted massing", () => {
  it("preserves the measured two-level lower shell, emits exactly one bounded upper canopy/deck envelope, suppresses its openings, and stays under the isolated cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, centralParking as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let lowerCapVertices = 0;
    let canopyCapVertices = 0;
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
        if (Math.abs(y - centralParking.height) < 1e-4 && chunk.slot === "solid") lowerCapVertices += 1;
        if (Math.abs(y - CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") canopyCapVertices += 1;
        if (chunk.slot === "solid" && y > centralParking.height + 0.05 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > centralParking.height + 0.05) upperGlazingVertices += 1;
      }
    }

    expect(maxY).toBeCloseTo(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS, 4);
    expect(lowerCapVertices).toBeGreaterThan(0);
    expect(canopyCapVertices).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVertices).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === CENTRAL_PARKING_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const fragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(500);
    expect([...fragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
