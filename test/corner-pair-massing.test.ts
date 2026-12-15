import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import {
  CORNER_PAIR_MASSING_EVIDENCE,
  CORNER_PAIR_NORTH_BUILDING_ID,
  CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH,
  CORNER_PAIR_NORTH_MEASURED_RIDGE_MAX_METERS,
  CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS,
  CORNER_PAIR_SOUTH_BUILDING_ID,
  CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH,
  CORNER_PAIR_SOUTH_MEASURED_HALF_WIDTH_METERS,
  CORNER_PAIR_SOUTH_MEASURED_RIDGE_HEIGHT_METERS,
  CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS,
  cornerPairWallplateHeightMeters,
  isCornerPairMassingBuilding,
} from "../src/game/world/corner-pair-massing";

interface WorldJsonBuilding {
  id: string;
  footprint: [number, number][];
  height: number;
  kind: string;
  roof: string;
  material: string;
  architecture?: Record<string, unknown>;
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as { buildings: WorldJsonBuilding[]; terrain: Parameters<typeof createTerrainSampler>[0] };
const north = world.buildings.find((building) => building.id === CORNER_PAIR_NORTH_BUILDING_ID);
const south = world.buildings.find((building) => building.id === CORNER_PAIR_SOUTH_BUILDING_ID);
if (!north || !south) throw new Error("north Corner pair missing from world snapshot");

function emitIsolated(building: WorldJsonBuilding) {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, building as unknown as WorldBuilding, undefined, createTerrainSampler(world.terrain));
  let triangles = 0;
  let solidTriangles = 0;
  let glazingTriangles = 0;
  let maxLocalY = -Infinity;
  let minLocalY = Infinity;
  for (const chunk of chunks.snapshotSinks()) {
    triangles += chunk.sink.triangleCount;
    if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
    if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
    // This no-terrain census is only for exact local massing datums; terrain
    // translation is tested implicitly by the production-path cost census below.
    for (let offset = 1; offset < chunk.sink.positions.length; offset += 3) {
      maxLocalY = Math.max(maxLocalY, chunk.sink.positions[offset]!);
      minLocalY = Math.min(minLocalY, chunk.sink.positions[offset]!);
    }
  }
  return { chunks, triangles, solidTriangles, glazingTriangles, maxLocalY, minLocalY };
}

function emitLocal(building: WorldJsonBuilding) {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, building as unknown as WorldBuilding);
  let triangles = 0;
  let maxY = -Infinity;
  let flatCapVerticesAtWallplate = 0;
  let roofVerticesAboveWallplate = 0;
  for (const chunk of chunks.snapshotSinks()) {
    triangles += chunk.sink.triangleCount;
    const wallplate = cornerPairWallplateHeightMeters(building.id);
    for (let offset = 0; offset < chunk.sink.positions.length; offset += 3) {
      const y = chunk.sink.positions[offset + 1]!;
      maxY = Math.max(maxY, y);
      const normalY = chunk.sink.normals[offset + 1]!;
      if (Math.abs(y - wallplate) < 1e-4 && Math.abs(normalY - 1) < 1e-4) flatCapVerticesAtWallplate += 1;
      if (y > wallplate + 0.05) roofVerticesAboveWallplate += 1;
    }
  }
  return { chunks, triangles, maxY, flatCapVerticesAtWallplate, roofVerticesAboveWallplate };
}

describe("north Corner pair measured massing evidence partition", () => {
  it("is scoped to exactly w676185250/w676185270 and labels the evidence chain", () => {
    expect(isCornerPairMassingBuilding(CORNER_PAIR_NORTH_BUILDING_ID)).toBe(true);
    expect(isCornerPairMassingBuilding(CORNER_PAIR_SOUTH_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528288", "w575374619", "w254297278", "w396640941", "w264230381", "w341563346", "w344842960"]) {
      expect(isCornerPairMassingBuilding(negativeControl)).toBe(false);
    }
    expect(CORNER_PAIR_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(CORNER_PAIR_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(CORNER_PAIR_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(CORNER_PAIR_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(CORNER_PAIR_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(CORNER_PAIR_MASSING_EVIDENCE.residualDetail.label).toBe("unknown");
    expect(CORNER_PAIR_MASSING_EVIDENCE.laz.label).toBe("unknown");
  });

  it("uses terrain-corrected roof datums rather than the raw terrain-sloped nDSM q80 values", () => {
    expect(cornerPairWallplateHeightMeters(CORNER_PAIR_NORTH_BUILDING_ID)).toBe(CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS);
    expect(cornerPairWallplateHeightMeters(CORNER_PAIR_SOUTH_BUILDING_ID)).toBe(CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS);
    // The raw audit q80 values were 16.404/16.085 m. The wallplates are eave
    // datums derived from absolute surface minus perimeter bare-earth medians;
    // they are deliberately lower than those roof-surface q80 values while far
    // above the false packed 10/11 m flat slabs.
    expect(CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS).toBeLessThan(16.404);
    expect(CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS).toBeLessThan(16.085);
    expect(CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS).toBeGreaterThan(10 + 3);
    expect(CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS).toBeGreaterThan(11 + 1.5);
    expect(CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH).toBeGreaterThan(0.35);
    expect(CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH).toBeLessThan(0.42);
    expect(CORNER_PAIR_SOUTH_MEASURED_HALF_WIDTH_METERS).toBeGreaterThan(7.9);
    expect(CORNER_PAIR_SOUTH_MEASURED_HALF_WIDTH_METERS).toBeLessThan(8.2);
    expect(CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH).toBeGreaterThan(0.3);
    expect(CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH).toBeLessThan(0.41);
    expect(CORNER_PAIR_NORTH_MEASURED_RIDGE_MAX_METERS).toBeGreaterThan(CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS);
  });
});

describe("north Corner pair emitted massing", () => {
  it("w676185250 replaces the flat cap with one measured straight-skeleton pitched roof and remains under the isolated cost ceiling", () => {
    const local = emitLocal(north);
    const wallplate = CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS;
    expect(local.roofVerticesAboveWallplate).toBeGreaterThan(0);
    expect(local.flatCapVerticesAtWallplate).toBe(0);
    expect(local.maxY).toBeGreaterThan(17.8);
    expect(local.maxY).toBeLessThan(CORNER_PAIR_NORTH_MEASURED_RIDGE_MAX_METERS + 0.9);
    const production = emitIsolated(north);
    expect(production.triangles).toBeLessThanOrEqual(400);
    expect(production.triangles).toBeLessThanOrEqual(162 + 30);
  });

  it("w676185270 replaces the flat cap with one measured straight-skeleton hip roof at the derived eave/pitch datums", () => {
    const local = emitLocal(south);
    const wallplate = CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS;
    expect(local.roofVerticesAboveWallplate).toBeGreaterThan(0);
    expect(local.flatCapVerticesAtWallplate).toBe(0);
    expect(local.maxY).toBeGreaterThan(CORNER_PAIR_SOUTH_MEASURED_RIDGE_HEIGHT_METERS);
    expect(local.maxY).toBeLessThan(CORNER_PAIR_SOUTH_MEASURED_RIDGE_HEIGHT_METERS + 0.2);
    const production = emitIsolated(south);
    expect(production.triangles).toBeLessThanOrEqual(400);
    expect(production.triangles).toBeLessThanOrEqual(114 + 20);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    for (const [id, ceiling] of [[CORNER_PAIR_NORTH_BUILDING_ID, 400], [CORNER_PAIR_SOUTH_BUILDING_ID, 400]] as const) {
      const index = packedWorld.buildings.findIndex((building) => building.id === id);
      expect(index).toBeGreaterThanOrEqual(0);
      const chunks = new OrderedChunkBuilder(128, 1, 0);
      chunks.setInputOrder(index);
      pushBuilding(chunks, packedWorld.buildings[index]!);
      const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
      const fragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
      expect(fragments.length).toBeGreaterThan(0);
      expect(fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(ceiling);
      expect([...fragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
    }
  });
});
