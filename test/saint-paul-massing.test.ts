import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  SAINT_PAUL_BUILDING_ID,
  SAINT_PAUL_MASSING_EVIDENCE,
  SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS,
  SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS,
  SAINT_PAUL_SPIRE_APEX_LOCAL,
  SAINT_PAUL_TOWER_RING,
  SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS,
  SAINT_PAUL_WALLPLATE_HEIGHT_METERS,
  isSaintPaulMassingBuilding,
  saintPaulTowerLocalRing,
} from "../src/game/world/saint-paul-massing";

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
const saintPaul = world.buildings.find((building) => building.id === SAINT_PAUL_BUILDING_ID);
if (!saintPaul) throw new Error("Saint Paul Memorial Episcopal Church w264230381 missing from world snapshot");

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

describe("Saint Paul measured massing evidence partition", () => {
  it("is scoped to exactly w264230381 and labels the evidence chain", () => {
    expect(isSaintPaulMassingBuilding(SAINT_PAUL_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528451", "w396640941", "w44528552", "w44528589", "w264230383", "r330904"]) {
      expect(isSaintPaulMassingBuilding(negativeControl)).toBe(false);
    }
    expect(SAINT_PAUL_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(SAINT_PAUL_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(SAINT_PAUL_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(SAINT_PAUL_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(SAINT_PAUL_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(SAINT_PAUL_MASSING_EVIDENCE.residualDetail.label).toBe("unknown");
  });

  it("derives the wallplate so the preserved gable ridge exactly matches the measured terrain-corrected peak", () => {
    expect(SAINT_PAUL_WALLPLATE_HEIGHT_METERS).toBeCloseTo(8.978, 5);
    expect(SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS).toBeCloseTo(13.018, 5);
    // The runtime inferred straight-skeleton rise in this regime is wallHeight*0.45.
    expect(SAINT_PAUL_WALLPLATE_HEIGHT_METERS * 1.45).toBeCloseTo(SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS, 2);
    expect(SAINT_PAUL_WALLPLATE_HEIGHT_METERS).toBeLessThan(13.3);
  });

  it("orders the tower datums and keeps the spire compact", () => {
    expect(SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS).toBeCloseTo(16.32, 5);
    expect(SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS).toBeCloseTo(26.548, 5);
    expect(SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS).toBeGreaterThan(SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS);
    expect(SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS).toBeGreaterThan(SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS + 0.05);
    expect(SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS).toBeLessThanOrEqual(27.781);
  });

  it("keeps every sampled derived tower-ring boundary point inside or boundary-coincident with the OSM footprint", () => {
    const footprint = saintPaul.footprint;
    const tower = SAINT_PAUL_TOWER_RING;
    expect(tower.length).toBe(4);
    expect(Math.abs(ringSignedArea(tower))).toBeGreaterThan(30);
    expect(Math.abs(ringSignedArea(tower))).toBeLessThan(60);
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
    // The measured apex must also sit inside the tower mass plan.
    expect(pointInRing(SAINT_PAUL_SPIRE_APEX_LOCAL as readonly [number, number], tower) || distanceToRing(SAINT_PAUL_SPIRE_APEX_LOCAL as readonly [number, number], tower) < 0.75).toBe(true);
  });

  it("converts the serialized derived ring into a finite counterclockwise local ring", () => {
    const ring = saintPaulTowerLocalRing();
    expect(ring).toHaveLength(SAINT_PAUL_TOWER_RING.length);
    expect(ringSignedArea(ring as readonly (readonly [number, number])[])).toBeGreaterThan(0);
    for (const point of ring) {
      expect(Number.isFinite(point[0])).toBe(true);
      expect(Number.isFinite(point[1])).toBe(true);
    }
  });
});

describe("Saint Paul emitted massing", () => {
  it("lowers the body to the measured ridge, keeps the cross-gable skeleton family, emits exactly one tower mass, and stays under the isolated cost ceiling", () => {
    const chunks = new ChunkBuilder();
    let outcome: { roof: string; method: string; rise: number; triangles: number } | undefined;
    pushBuilding(chunks, saintPaul as unknown as WorldBuilding, undefined, undefined, (o) => {
      outcome = o;
    });
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let oldUniformWallplateVertices = 0;
    let springingVertices = 0;
    let apexVertices = 0;
    let upperEncodedVertices = 0;
    let upperGlazingVertices = 0;
    let ridgeVertices = 0;
    for (const chunk of chunks.snapshotSinks()) {
      if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
      if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
      const sink = chunk.sink;
      for (let vertex = 0; vertex < sink.positions.length / 3; vertex += 1) {
        const offset = vertex * 3;
        const y = sink.positions[offset + 1]!;
        maxY = Math.max(maxY, y);
        if (Math.abs(y - 13.3) < 1e-4) oldUniformWallplateVertices += 1;
        if (Math.abs(y - SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") springingVertices += 1;
        if (Math.abs(y - SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") apexVertices += 1;
        if (Math.abs(y - SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS) < 0.02 && chunk.slot === "solid") ridgeVertices += 1;
        if (chunk.slot === "solid" && y > SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS + 0.05 && y <= SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS + 1e-4 && sink.colors[offset]! < -0.5) upperEncodedVertices += 1;
        if (chunk.slot === "window" && y > SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS + 0.05) upperGlazingVertices += 1;
      }
    }

    expect(outcome?.roof).toBe("gabled");
    expect(outcome?.method).toContain("straight-skeleton");
    expect(outcome?.rise).toBeCloseTo(SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS - SAINT_PAUL_WALLPLATE_HEIGHT_METERS, 3);
    expect(maxY).toBeCloseTo(SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS, 4);
    expect(oldUniformWallplateVertices).toBe(0);
    expect(ridgeVertices).toBeGreaterThan(0);
    expect(springingVertices).toBeGreaterThan(0);
    expect(apexVertices).toBeGreaterThan(0);
    expect(upperEncodedVertices).toBeGreaterThan(0);
    expect(upperGlazingVertices).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(500);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === SAINT_PAUL_BUILDING_ID);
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
