import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  ROBERTSON_BUILDING_ID,
  ROBERTSON_LOWER_FLAT_DECK_METERS,
  ROBERTSON_MEASURED_EAVE_METERS,
  ROBERTSON_OPEN_COURT_UV_RING,
  ROBERTSON_ROOF_FRAME,
  ROBERTSON_ROOF_VOLUMES,
  isRobertsonMassingBuilding,
  robertsonOpenCourtLocalRing,
  robertsonUvToLocal,
  robertsonVolumeLocalRing,
} from "../src/game/world/robertson-massing";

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
const robertson = world.buildings.find((building) => building.id === ROBERTSON_BUILDING_ID);
if (!robertson) throw new Error("Robertson Hall w341343965 missing from world snapshot");

function localToUv([x, z]: Vec2): [number, number] {
  const dx = x - ROBERTSON_ROOF_FRAME.centerX;
  const dz = z - ROBERTSON_ROOF_FRAME.centerZ;
  return [
    dx * ROBERTSON_ROOF_FRAME.axisX + dz * ROBERTSON_ROOF_FRAME.axisZ,
    dx * -ROBERTSON_ROOF_FRAME.axisZ + dz * ROBERTSON_ROOF_FRAME.axisX,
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

describe("Robertson measured massing evidence partition", () => {
  it("is scoped to exactly w341343965 and uses at most four upper roof volumes", () => {
    expect(isRobertsonMassingBuilding(ROBERTSON_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528563", "w1290085119", "w1290085120", "w44528589", "w44528749", "w44528552"]) {
      expect(isRobertsonMassingBuilding(negativeControl)).toBe(false);
    }
    expect(ROBERTSON_ROOF_VOLUMES.length).toBeLessThanOrEqual(4);
    expect(new Set(ROBERTSON_ROOF_VOLUMES.map((volume) => volume.id)).size).toBe(ROBERTSON_ROOF_VOLUMES.length);
    for (const volume of ROBERTSON_ROOF_VOLUMES) {
      expect(volume.uvRing).toHaveLength(4);
      expect(volume.derivation.length).toBeGreaterThan(40);
      expect(volume.residualDisclosure.length).toBeGreaterThan(30);
    }
    expect(ROBERTSON_OPEN_COURT_UV_RING).toHaveLength(4);
  });

  it("keeps every sampled shell boundary and interior point inside the OSM outer footprint", () => {
    const footprintUv = robertson.footprint.map((point) => localToUv(point));
    expect(pointInRing([0, 0], footprintUv)).toBe(true);
    for (const volume of ROBERTSON_ROOF_VOLUMES) {
      const us = volume.uvRing.map((point) => point[0]);
      const vs = volume.uvRing.map((point) => point[1]);
      for (let u = Math.min(...us); u <= Math.max(...us) + 1e-9; u += 1) {
        for (let v = Math.min(...vs); v <= Math.max(...vs) + 1e-9; v += 1) {
          if (!pointInRing([u, v], volume.uvRing)) continue;
          expect(pointInRing([u, v], footprintUv) || distanceToRing([u, v], footprintUv) < 1e-7).toBe(true);
        }
      }
      let minimumBoundaryClearance = Infinity;
      for (let edge = 0; edge < volume.uvRing.length; edge += 1) {
        const a = volume.uvRing[edge]!;
        const b = volume.uvRing[(edge + 1) % volume.uvRing.length]!;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.ceil(length / 0.05));
        for (let step = 0; step <= steps; step += 1) {
          const t = step / steps;
          const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          expect(pointInRing(point, footprintUv) || distanceToRing(point, footprintUv) < 1e-7).toBe(true);
          minimumBoundaryClearance = Math.min(minimumBoundaryClearance, distanceToRing(point, footprintUv));
        }
      }
      // The contract permits boundary-coincident massing, but this Robertson
      // composition deliberately insets every replacement wall because the
      // preserved exterior Commerce/fallback wall already owns the boundary
      // plane through the same height range. This is a z-fighting guard, not
      // an evidence dimension.
      expect(minimumBoundaryClearance).toBeGreaterThan(0.05);
    }
  });

  it("keeps the open-court hole inside the footprint and inside the central low-deck region", () => {
    const footprintUv = robertson.footprint.map((point) => localToUv(point));
    for (const point of ROBERTSON_OPEN_COURT_UV_RING) {
      expect(pointInRing(point, footprintUv) || distanceToRing(point, footprintUv) < 1e-7).toBe(true);
    }
    for (const volume of ROBERTSON_ROOF_VOLUMES) {
      for (const point of ROBERTSON_OPEN_COURT_UV_RING) {
        expect(pointInRing(point, volume.uvRing)).toBe(false);
      }
    }
  });

  it("has measured mixed flat/pitched height ordering rather than a scalar uniform-hip retune", () => {
    const byId = new Map(ROBERTSON_ROOF_VOLUMES.map((volume) => [volume.id, volume]));
    expect(byId.get("southeast-southwest-flat-terrace")?.topHeightMeters).toBeCloseTo(15.1, 5);
    expect(byId.get("northwest-northeast-slate-hip")?.topHeightMeters).toBeCloseTo(14.8, 5);
    expect(byId.get("southeast-northeast-flat-terrace")?.topHeightMeters).toBeCloseTo(13.1, 5);
    expect(byId.get("northwest-southwest-slate-hip")?.topHeightMeters).toBeCloseTo(12.9, 5);
    expect(ROBERTSON_ROOF_VOLUMES.filter((volume) => volume.kind === "hip")).toHaveLength(2);
    expect(ROBERTSON_ROOF_VOLUMES.filter((volume) => volume.kind === "flat")).toHaveLength(2);
    for (const volume of ROBERTSON_ROOF_VOLUMES) {
      expect(volume.topHeightMeters).toBeGreaterThan(ROBERTSON_MEASURED_EAVE_METERS);
      expect(volume.topHeightMeters).toBeLessThanOrEqual(15.1);
    }
    expect(ROBERTSON_LOWER_FLAT_DECK_METERS).toBeLessThan(ROBERTSON_MEASURED_EAVE_METERS);
  });

  it("converts the u/v evidence partition into finite deterministic local rings", () => {
    for (const volume of ROBERTSON_ROOF_VOLUMES) {
      const ring = robertsonVolumeLocalRing(volume);
      expect(ring).toHaveLength(4);
      const expectedForward = volume.uvRing.map(([u, v]) => robertsonUvToLocal(u, v));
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
    expect(robertsonOpenCourtLocalRing()).toHaveLength(4);
  });
});

describe("Robertson emitted massing", () => {
  it("removes the continuous hip, emits the measured low deck/open court plus separate pitched and flat volumes, suppresses upper openings, and stays inside the cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, robertson as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let lowerDeckVertices = 0;
    let courtyardLowWallVertices = 0;
    let upperEncodedVertices = 0;
    let upperGlazingVerticesAboveEnvelope = 0;
    let upperSlopedTriangleCount = 0;
    let continuousHighSpanTriangleCount = 0;
    const ridgePeakCounts = new Map<number, number>();
    for (const chunk of chunks.snapshotSinks()) {
      if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
      if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
      const sink = chunk.sink;
      for (let vertex = 0; vertex < sink.positions.length / 3; vertex += 1) {
        const offset = vertex * 3;
        const y = sink.positions[offset + 1]!;
        maxY = Math.max(maxY, y);
        if (chunk.slot === "solid" && Math.abs(y - ROBERTSON_LOWER_FLAT_DECK_METERS) < 1e-5) lowerDeckVertices += 1;
        if (chunk.slot === "solid" && y > 0.1 && y < ROBERTSON_LOWER_FLAT_DECK_METERS - 0.01) courtyardLowWallVertices += 1;
        if (chunk.slot === "solid" && y > ROBERTSON_LOWER_FLAT_DECK_METERS + 0.05 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > 11.75) upperGlazingVerticesAboveEnvelope += 1;
        if (chunk.slot === "solid" && y > 12.75) {
          const key = Math.round(y * 10) / 10;
          ridgePeakCounts.set(key, (ridgePeakCounts.get(key) ?? 0) + 1);
        }
      }
      if (chunk.slot !== "solid") continue;
      for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
        const offset = triangle * 9;
        const ys = [sink.positions[offset + 1]!, sink.positions[offset + 4]!, sink.positions[offset + 7]!];
        const xs = [sink.positions[offset]!, sink.positions[offset + 3]!, sink.positions[offset + 6]!];
        const zs = [sink.positions[offset + 2]!, sink.positions[offset + 5]!, sink.positions[offset + 8]!];
        const ny = sink.normals[offset + 1]!;
        const horizontalSpan = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
        if (Math.max(...ys) > ROBERTSON_MEASURED_EAVE_METERS + 0.1 && Math.min(...ys) <= ROBERTSON_MEASURED_EAVE_METERS + 0.01 && ny > 0 && ny < 0.99) upperSlopedTriangleCount += 1;
        if (Math.min(...ys) >= 11.7 && horizontalSpan > 30 && ny > 0.2 && ny < 0.95) continuousHighSpanTriangleCount += 1;
      }
    }

    expect(maxY).toBeCloseTo(15.1, 4);
    expect(lowerDeckVertices).toBeGreaterThan(0);
    expect(courtyardLowWallVertices).toBeGreaterThan(0);
    expect(upperSlopedTriangleCount).toBeGreaterThanOrEqual(8);
    expect(continuousHighSpanTriangleCount).toBe(0);
    expect(ridgePeakCounts.get(14.8)).toBeGreaterThan(0);
    expect(ridgePeakCounts.get(12.9)).toBeGreaterThan(0);
    expect(ridgePeakCounts.get(15.1)).toBeGreaterThan(0);
    expect(ridgePeakCounts.get(13.1)).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVerticesAboveEnvelope).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(5500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === ROBERTSON_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const robertsonFragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(robertsonFragments.length).toBeGreaterThan(0);
    expect(robertsonFragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(5500);
    expect([...robertsonFragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
