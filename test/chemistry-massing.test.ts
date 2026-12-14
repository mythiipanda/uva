import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  CHEMISTRY_BUILDING_ID,
  CHEMISTRY_PCA_FRAME,
  CHEMISTRY_UPPER_MASSING_SHELLS,
  chemistryShellLocalRing,
  chemistryUvToLocal,
  isChemistryMassingBuilding,
} from "../src/game/world/chemistry-massing";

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
const chemistry = world.buildings.find((building) => building.id === CHEMISTRY_BUILDING_ID);
if (!chemistry) throw new Error("Chemistry Building w44528749 missing from world snapshot");

function localToUv([x, z]: Vec2): [number, number] {
  const dx = x - CHEMISTRY_PCA_FRAME.centerX;
  const dz = z - CHEMISTRY_PCA_FRAME.centerZ;
  return [
    dx * CHEMISTRY_PCA_FRAME.axisX + dz * CHEMISTRY_PCA_FRAME.axisZ,
    dx * -CHEMISTRY_PCA_FRAME.axisZ + dz * CHEMISTRY_PCA_FRAME.axisX,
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

describe("Chemistry measured massing evidence partition", () => {
  it("is scoped to exactly w44528749 and uses no more than four building-scale shells", () => {
    expect(isChemistryMassingBuilding(CHEMISTRY_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528589", "w44528552", "w44528325", "w44528327", "w341343965"]) {
      expect(isChemistryMassingBuilding(negativeControl)).toBe(false);
    }
    expect(CHEMISTRY_UPPER_MASSING_SHELLS.length).toBeLessThanOrEqual(4);
    expect(new Set(CHEMISTRY_UPPER_MASSING_SHELLS.map((shell) => shell.id)).size).toBe(CHEMISTRY_UPPER_MASSING_SHELLS.length);
    for (const shell of CHEMISTRY_UPPER_MASSING_SHELLS) {
      expect(shell.uvRing.length).toBeGreaterThanOrEqual(4);
      expect(shell.derivation.length).toBeGreaterThan(40);
      expect(shell.residualDisclosure.length).toBeGreaterThan(30);
    }
  });

  it("keeps every sampled shell boundary and interior point inside the OSM outer footprint", () => {
    const footprintUv = chemistry.footprint.map((point) => localToUv(point));
    expect(pointInRing([0, 0], footprintUv)).toBe(true);
    for (const shell of CHEMISTRY_UPPER_MASSING_SHELLS) {
      const us = shell.uvRing.map((point) => point[0]);
      const vs = shell.uvRing.map((point) => point[1]);
      for (let u = Math.min(...us); u <= Math.max(...us) + 1e-9; u += 1) {
        for (let v = Math.min(...vs); v <= Math.max(...vs) + 1e-9; v += 1) {
          if (!pointInRing([u, v], shell.uvRing)) continue;
          expect(pointInRing([u, v], footprintUv) || distanceToRing([u, v], footprintUv) < 1e-8).toBe(true);
        }
      }
      for (let edge = 0; edge < shell.uvRing.length; edge += 1) {
        const a = shell.uvRing[edge]!;
        const b = shell.uvRing[(edge + 1) % shell.uvRing.length]!;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.ceil(length / 0.25));
        for (let step = 0; step <= steps; step += 1) {
          const t = step / steps;
          const point: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          expect(pointInRing(point, footprintUv) || distanceToRing(point, footprintUv) < 1e-8).toBe(true);
        }
      }
    }
  });

  it("has measured terraced height ordering rather than a scalar hip retune", () => {
    const byId = new Map(CHEMISTRY_UPPER_MASSING_SHELLS.map((shell) => [shell.id, shell]));
    expect(byId.get("north-central-lower-terrace")?.topHeightMeters).toBeCloseTo(20.3, 5);
    expect(byId.get("central-upper-terrace")?.topHeightMeters).toBeCloseTo(24.2, 5);
    expect(byId.get("central-high-penthouse-volume")?.topHeightMeters).toBeCloseTo(28.3, 5);
    expect(byId.get("southern-wing-terrace")?.topHeightMeters).toBeCloseTo(19.9, 5);
    expect(byId.get("central-upper-terrace")!.topHeightMeters).toBeGreaterThan(byId.get("north-central-lower-terrace")!.topHeightMeters);
    expect(byId.get("central-high-penthouse-volume")!.topHeightMeters).toBeGreaterThan(byId.get("central-upper-terrace")!.topHeightMeters);
    expect(byId.get("southern-wing-terrace")!.topHeightMeters).toBeLessThan(byId.get("central-upper-terrace")!.topHeightMeters);
    for (const shell of CHEMISTRY_UPPER_MASSING_SHELLS) {
      expect(shell.topHeightMeters).toBeLessThanOrEqual(29.655);
      expect(shell.topHeightMeters).toBeGreaterThan(11.7);
    }
  });

  it("converts the u/v evidence partition into finite deterministic local rings", () => {
    for (const shell of CHEMISTRY_UPPER_MASSING_SHELLS) {
      const ring = chemistryShellLocalRing(shell);
      expect(ring).toHaveLength(shell.uvRing.length);
      const expectedForward = shell.uvRing.map(([u, v]) => chemistryUvToLocal(u, v));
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

describe("Chemistry emitted massing", () => {
  it("removes the continuous sloped hip, emits measured flat terraces, suppresses upper openings, and stays inside the cost ceiling", () => {
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, chemistry as unknown as WorldBuilding);
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let upperSlopedLargeTriangleCount = 0;
    let upperEncodedVertices = 0;
    let upperGlazingVerticesAboveEnvelope = 0;
    for (const chunk of chunks.snapshotSinks()) {
      if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
      if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
      const sink = chunk.sink;
      for (let vertex = 0; vertex < sink.positions.length / 3; vertex += 1) {
        const offset = vertex * 3;
        const y = sink.positions[offset + 1]!;
        maxY = Math.max(maxY, y);
        if (chunk.slot === "solid" && y > 11.75 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > 11.75) upperGlazingVerticesAboveEnvelope += 1;
      }
      if (chunk.slot !== "solid") continue;
      for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
        const offset = triangle * 9;
        const ys = [sink.positions[offset + 1]!, sink.positions[offset + 4]!, sink.positions[offset + 7]!];
        const xs = [sink.positions[offset]!, sink.positions[offset + 3]!, sink.positions[offset + 6]!];
        const zs = [sink.positions[offset + 2]!, sink.positions[offset + 5]!, sink.positions[offset + 8]!];
        const ny = sink.normals[offset + 1]!;
        const horizontalSpan = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
        if (Math.min(...ys) >= 11.7 && horizontalSpan > 5 && ny > 0.2 && ny < 0.95) upperSlopedLargeTriangleCount += 1;
      }
    }

    expect(maxY).toBeCloseTo(28.3, 4);
    expect(upperSlopedLargeTriangleCount).toBe(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVerticesAboveEnvelope).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(4500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === CHEMISTRY_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const chemistryFragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(chemistryFragments.length).toBeGreaterThan(0);
    expect(chemistryFragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(4500);
    expect([...chemistryFragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
