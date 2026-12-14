import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  GRADUATE_HOTEL_BUILDING_ID,
  GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS,
  GRADUATE_HOTEL_MASSING_EVIDENCE,
  GRADUATE_HOTEL_TOWER_RING,
  GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS,
  graduateHotelTowerLocalRing,
  isGraduateHotelMassingBuilding,
} from "../src/game/world/graduate-hotel-massing";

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
const graduate = world.buildings.find((building) => building.id === GRADUATE_HOTEL_BUILDING_ID);
if (!graduate) throw new Error("Graduate Hotel w396640941 missing from world snapshot");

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

describe("Graduate Hotel measured massing evidence partition", () => {
  it("is scoped to exactly w396640941 and labels the evidence chain", () => {
    expect(isGraduateHotelMassingBuilding(GRADUATE_HOTEL_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w254297280", "r5956384", "r5135387", "w44528552", "w341343965", "w44528451"]) {
      expect(isGraduateHotelMassingBuilding(negativeControl)).toBe(false);
    }
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.residualPeaks.label).toBe("unknown");
    expect(GRADUATE_HOTEL_MASSING_EVIDENCE.ndsm.emptyBand15to20Count).toBe(0);
  });

  it("uses one low podium datum and one tower datum in the measured binary height populations", () => {
    expect(GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS).toBeCloseTo(8.47, 5);
    expect(GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS).toBeCloseTo(29.28, 5);
    expect(GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS / GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS).toBeLessThan(0.31);
    expect(GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS).toBeLessThan(30.4);
    expect(GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS).toBeGreaterThan(20);
    expect(GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS).toBeLessThan(15);
  });

  it("keeps every sampled derived tower-ring boundary point inside or boundary-coincident with the OSM footprint", () => {
    const footprint = graduate.footprint;
    const tower = GRADUATE_HOTEL_TOWER_RING;
    expect(tower.length).toBe(10);
    expect(Math.abs(ringSignedArea(tower))).toBeGreaterThan(1000);
    expect(Math.abs(ringSignedArea(tower))).toBeLessThan(1120);
    for (let edge = 0; edge < tower.length; edge += 1) {
      const a = tower[edge]!;
      const b = tower[(edge + 1) % tower.length]!;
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
    const ring = graduateHotelTowerLocalRing();
    expect(ring).toHaveLength(GRADUATE_HOTEL_TOWER_RING.length);
    expect(ringSignedArea(ring as readonly (readonly [number, number])[])).toBeGreaterThan(0);
    for (const point of ring) {
      expect(Number.isFinite(point[0])).toBe(true);
      expect(Number.isFinite(point[1])).toBe(true);
    }
  });
});

describe("Graduate Hotel emitted massing", () => {
  it("removes the uniform 27.9m cap, emits one low plane plus one tower, suppresses tower openings, and stays under the isolated cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, graduate as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let originalUniformCapVertices = 0;
    let lowerCapVertices = 0;
    let towerCapVertices = 0;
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
        if (Math.abs(y - 27.9) < 1e-4) originalUniformCapVertices += 1;
        if (Math.abs(y - GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") lowerCapVertices += 1;
        if (Math.abs(y - GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") towerCapVertices += 1;
        if (chunk.slot === "solid" && y > GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS + 0.05 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS + 0.05) upperGlazingVertices += 1;
      }
    }

    expect(maxY).toBeCloseTo(GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS, 4);
    expect(originalUniformCapVertices).toBe(0);
    expect(lowerCapVertices).toBeGreaterThan(0);
    expect(towerCapVertices).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVertices).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === GRADUATE_HOTEL_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const graduateFragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(graduateFragments.length).toBeGreaterThan(0);
    expect(graduateFragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(500);
    expect([...graduateFragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
