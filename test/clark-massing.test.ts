import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  CLARK_BUILDING_ID,
  CLARK_HIP_ROOF_VOLUMES,
  CLARK_LOWER_ROOF_DATUM_METERS,
  CLARK_ROOF_FRAME,
  clarkUvToLocal,
  clarkVolumeLocalRing,
  isClarkMassingBuilding,
} from "../src/game/world/clark-massing";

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
const clark = world.buildings.find((building) => building.id === CLARK_BUILDING_ID);
if (!clark) throw new Error("Clark Hall w44528589 missing from world snapshot");

function localToUv([x, z]: Vec2): [number, number] {
  const dx = x - CLARK_ROOF_FRAME.centerX;
  const dz = z - CLARK_ROOF_FRAME.centerZ;
  return [
    dx * CLARK_ROOF_FRAME.axisX + dz * CLARK_ROOF_FRAME.axisZ,
    dx * -CLARK_ROOF_FRAME.axisZ + dz * CLARK_ROOF_FRAME.axisX,
  ];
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

describe("Clark measured massing evidence partition", () => {
  it("is scoped to exactly w44528589 and uses at most four hipped upper roof volumes", () => {
    expect(isClarkMassingBuilding(CLARK_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528749", "w44528552", "w44528325", "w44528327", "w341343965", "w44528482", "w44528119"]) {
      expect(isClarkMassingBuilding(negativeControl)).toBe(false);
    }
    expect(CLARK_HIP_ROOF_VOLUMES.length).toBeLessThanOrEqual(4);
    expect(new Set(CLARK_HIP_ROOF_VOLUMES.map((volume) => volume.id)).size).toBe(CLARK_HIP_ROOF_VOLUMES.length);
    for (const volume of CLARK_HIP_ROOF_VOLUMES) {
      expect(volume.uvRing).toHaveLength(4);
      expect(volume.derivation.length).toBeGreaterThan(40);
      expect(volume.residualDisclosure.length).toBeGreaterThan(30);
    }
  });

  it("keeps every sampled shell boundary and interior point inside the OSM outer footprint", () => {
    const footprintUv = clark.footprint.map((point) => localToUv(point));
    expect(pointInRing([0, 0], footprintUv)).toBe(true);
    for (const volume of CLARK_HIP_ROOF_VOLUMES) {
      const us = volume.uvRing.map((point) => point[0]);
      const vs = volume.uvRing.map((point) => point[1]);
      for (let u = Math.min(...us); u <= Math.max(...us) + 1e-9; u += 1) {
        for (let v = Math.min(...vs); v <= Math.max(...vs) + 1e-9; v += 1) {
          if (!pointInRing([u, v], volume.uvRing)) continue;
          expect(pointInRing([u, v], footprintUv) || distanceToRing([u, v], footprintUv) < 1e-7).toBe(true);
        }
      }
      for (let edge = 0; edge < volume.uvRing.length; edge += 1) {
        const a = volume.uvRing[edge]!;
        const b = volume.uvRing[(edge + 1) % volume.uvRing.length]!;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.ceil(length / 0.25));
        for (let step = 0; step <= steps; step += 1) {
          const t = step / steps;
          const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          expect(pointInRing(point, footprintUv) || distanceToRing(point, footprintUv) < 1e-7).toBe(true);
        }
      }
    }
  });

  it("has measured multi-pavilion height ordering rather than a scalar uniform-hip retune", () => {
    const byId = new Map(CLARK_HIP_ROOF_VOLUMES.map((volume) => [volume.id, volume]));
    expect(byId.get("south-transverse-hip")?.peakHeightMeters).toBeCloseTo(21.1, 5);
    expect(byId.get("central-transverse-hip")?.peakHeightMeters).toBeCloseTo(20.2, 5);
    expect(byId.get("north-crosswing-hip")?.peakHeightMeters).toBeCloseTo(19.8, 5);
    expect(byId.get("central-lower-connector-hip")?.peakHeightMeters).toBeCloseTo(16.9, 5);
    expect(byId.get("south-transverse-hip")!.peakHeightMeters).toBeGreaterThan(byId.get("central-transverse-hip")!.peakHeightMeters);
    expect(byId.get("central-transverse-hip")!.peakHeightMeters).toBeGreaterThan(byId.get("north-crosswing-hip")!.peakHeightMeters);
    expect(byId.get("north-crosswing-hip")!.peakHeightMeters).toBeGreaterThan(byId.get("central-lower-connector-hip")!.peakHeightMeters);
    for (const volume of CLARK_HIP_ROOF_VOLUMES) {
      expect(volume.peakHeightMeters).toBeGreaterThan(CLARK_LOWER_ROOF_DATUM_METERS);
      expect(volume.peakHeightMeters).toBeLessThanOrEqual(21.1);
    }
  });

  it("converts the u/v evidence partition into finite deterministic local rings", () => {
    for (const volume of CLARK_HIP_ROOF_VOLUMES) {
      const ring = clarkVolumeLocalRing(volume);
      expect(ring).toHaveLength(4);
      const expectedForward = volume.uvRing.map(([u, v]) => clarkUvToLocal(u, v));
      const expectedReverse = [...expectedForward].reverse();
      const distanceToExpectedOrder = (expected: readonly Vec2[]) => ring.reduce((sum, point, index) => (
        sum + Math.hypot(point[0] - expected[index]![0], point[1] - expected[index]![1])
      ), 0);
      for (const point of ring) {
        expect(Number.isFinite(point[0])).toBe(true);
        expect(Number.isFinite(point[1])).toBe(true);
      }
      expect(Math.min(distanceToExpectedOrder(expectedForward), distanceToExpectedOrder(expectedReverse))).toBeLessThan(1e-8);
    }
  });
});

describe("Clark emitted massing", () => {
  it("removes the continuous hip, emits a measured eave datum plus separate hip volumes, suppresses upper openings, and stays inside the cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, clark as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let lowerDatumVertices = 0;
    let upperEncodedVertices = 0;
    let upperGlazingVerticesAboveEnvelope = 0;
    let upperSlopedTriangleCount = 0;
    const ridgePeakCounts = new Map<number, number>();
    for (const chunk of chunks.snapshotSinks()) {
      if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
      if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
      const sink = chunk.sink;
      for (let vertex = 0; vertex < sink.positions.length / 3; vertex += 1) {
        const offset = vertex * 3;
        const y = sink.positions[offset + 1]!;
        maxY = Math.max(maxY, y);
        if (chunk.slot === "solid" && Math.abs(y - CLARK_LOWER_ROOF_DATUM_METERS) < 1e-5) lowerDatumVertices += 1;
        if (chunk.slot === "solid" && y > 8.35 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > 8.35) upperGlazingVerticesAboveEnvelope += 1;
        if (chunk.slot === "solid" && y > 16.8) {
          const key = Math.round(y * 10) / 10;
          ridgePeakCounts.set(key, (ridgePeakCounts.get(key) ?? 0) + 1);
        }
      }
      if (chunk.slot !== "solid") continue;
      for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
        const offset = triangle * 9;
        const ys = [sink.positions[offset + 1]!, sink.positions[offset + 4]!, sink.positions[offset + 7]!];
        const ny = sink.normals[offset + 1]!;
        if (Math.max(...ys) > CLARK_LOWER_ROOF_DATUM_METERS + 0.1 && Math.min(...ys) <= CLARK_LOWER_ROOF_DATUM_METERS + 0.01 && ny > 0 && ny < 0.99) upperSlopedTriangleCount += 1;
      }
    }

    expect(maxY).toBeCloseTo(21.1, 4);
    expect(lowerDatumVertices).toBeGreaterThan(0);
    expect(upperSlopedTriangleCount).toBeGreaterThanOrEqual(20);
    expect(ridgePeakCounts.get(21.1)).toBeGreaterThan(0);
    expect(ridgePeakCounts.get(20.2)).toBeGreaterThan(0);
    expect(ridgePeakCounts.get(19.8)).toBeGreaterThan(0);
    expect(ridgePeakCounts.get(16.9)).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVerticesAboveEnvelope).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(5000);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === CLARK_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const clarkFragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(clarkFragments.length).toBeGreaterThan(0);
    expect(clarkFragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(5000);
    expect([...clarkFragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
