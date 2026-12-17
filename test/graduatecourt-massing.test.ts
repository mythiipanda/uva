import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  GRADUATE_COURT_MEASURED_ROOF_POLYGONS,
  GRADUATE_COURT_WALL_CLOSURE_STRIPS,
  GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88,
} from "../src/game/world/graduatecourt-roof-data";
import {
  GRADUATE_COURT_BUILDING_ID,
  GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88,
  GRADUATE_COURT_UNRESOLVED_WEST_PLANE_IDS,
  graduateCourtMeasuredPlaneAbsoluteZ,
  graduateCourtWallplateLocalY,
  isGraduateCourtMassingBuilding,
  pushGraduateCourtMeasuredMassing,
} from "../src/game/world/graduatecourt-massing";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const frontage = createFrontageIndex(world);

function building(id: string): WorldBuilding {
  const result = world.buildings.find((candidate) => candidate.id === id);
  if (!result) throw new Error(`missing ${id}`);
  return result;
}

function emittedBuilding(id: string) {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, building(id), frontage, terrain);
  const snapshots = chunks.snapshotSinks();
  const solid = snapshots.find((snapshot) => snapshot.slot === "solid")?.sink;
  const windowSink = snapshots.find((snapshot) => snapshot.slot === "window")?.sink;
  if (!solid) throw new Error(`${id} emitted no solid sink`);
  let minimumY = Infinity;
  let maximumY = -Infinity;
  let upwardSlopedTriangles = 0;
  for (let triangle = 0; triangle < solid.triangleCount; triangle += 1) {
    if (solid.normals[triangle * 9 + 1]! > 0.1) upwardSlopedTriangles += 1;
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const y = solid.positions[triangle * 9 + vertex * 3 + 1]!;
      minimumY = Math.min(minimumY, y);
      maximumY = Math.max(maximumY, y);
    }
  }
  return {
    solid,
    windowTriangleCount: windowSink?.triangleCount ?? 0,
    solidTriangleCount: solid.triangleCount,
    totalTriangleCount: solid.triangleCount + (windowSink?.triangleCount ?? 0),
    minimumY,
    maximumY,
    upwardSlopedTriangles,
  };
}

function ringArea(ring: readonly (readonly number[])[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    sum += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return sum / 2;
}

function polygonArea(polygon: { readonly shell: readonly (readonly number[])[]; readonly holes?: readonly (readonly (readonly number[])[])[] }): number {
  return Math.abs(ringArea(polygon.shell)) - (polygon.holes ?? []).reduce((sum, hole) => sum + Math.abs(ringArea(hole)), 0);
}

describe("Graduate Court partial measured roof evidence scope", () => {
  it("is scoped to exactly relation r5956383 and excludes the occlusion-blocked western plane family", () => {
    expect(GRADUATE_COURT_BUILDING_ID).toBe("r5956383");
    expect(isGraduateCourtMassingBuilding("r5956383")).toBe(true);
    for (const negativeControl of ["w44528552", "w342870532", "w44528451", "w264230381", "w339366929", "w341343965", "r330904"]) {
      expect(isGraduateCourtMassingBuilding(negativeControl), negativeControl).toBe(false);
    }
    const emittedPlaneIds = GRADUATE_COURT_MEASURED_ROOF_POLYGONS.map((group) => group.planeId).sort((a, b) => a - b);
    expect(emittedPlaneIds).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 10]);
    expect(GRADUATE_COURT_UNRESOLVED_WEST_PLANE_IDS).toEqual([7, 11, 12, 13, 14]);
    for (const unresolved of GRADUATE_COURT_UNRESOLVED_WEST_PLANE_IDS) expect(emittedPlaneIds).not.toContain(unresolved);
  });

  it("keeps production ownership at the derived measured coverage rather than the full shell", () => {
    const measuredArea = GRADUATE_COURT_MEASURED_ROOF_POLYGONS.reduce(
      (sum, group) => sum + group.polygons.reduce((planeSum, polygon) => planeSum + polygonArea(polygon), 0),
      0,
    );
    expect(measuredArea).toBeCloseTo(1164.348927, 3);
    expect(measuredArea / 1592.21).toBeCloseTo(0.731278, 5);
    expect(measuredArea).toBeLessThan(1592.21);
    expect(GRADUATE_COURT_MEASURED_ROOF_POLYGONS.reduce((sum, group) => sum + group.polygons.length, 0)).toBe(18);
  });

  it("uses the q10 measured shell-contact wallplate contour and exact LAZ vertical registration", () => {
    expect(GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88).toBeCloseTo(152.477056434001, 9);
    expect(GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88).toBeCloseTo(174.90011596679688, 8);
    expect(graduateCourtWallplateLocalY(0)).toBeCloseTo(GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88 - GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88, 10);
    expect(graduateCourtWallplateLocalY(-30.273)).toBeCloseTo(7.849940467204139, 8);
    let minimumMeasuredZ = Infinity;
    let maximumMeasuredZ = -Infinity;
    for (const group of GRADUATE_COURT_MEASURED_ROOF_POLYGONS) {
      for (const polygon of group.polygons) {
        for (const ring of [polygon.shell, ...(polygon.holes ?? [])]) {
          for (const point of ring) {
            const z = graduateCourtMeasuredPlaneAbsoluteZ(group.planeId, point[0]!, point[1]!);
            minimumMeasuredZ = Math.min(minimumMeasuredZ, z);
            maximumMeasuredZ = Math.max(maximumMeasuredZ, z);
          }
        }
      }
    }
    expect(minimumMeasuredZ, "measured planes do not extrapolate materially below the wall-to-roof contour").toBeGreaterThanOrEqual(GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88 - 0.05);
    expect(maximumMeasuredZ).toBeCloseTo(156.06012626054496, 6);
  });
});

describe("Graduate Court emitted partial measured roof", () => {
  it("emits deterministic measured ownership plus only disclosed wallplate closure geometry", () => {
    const sink = createSink();
    const result = pushGraduateCourtMeasuredMassing(sink, 0);
    expect(result.measuredTriangles).toBe(246);
    expect(result.derivedClosureTriangles).toBe(82);
    expect(result.unresolvedWallplateCapTriangles).toBe(64);
    expect(result.measuredPlaneIds).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 10]);
    expect(sink.triangleCount).toBe(392);
    expect(GRADUATE_COURT_WALL_CLOSURE_STRIPS.length).toBe(41);
    expect(sink.positions.every(Number.isFinite)).toBe(true);
  });

  it("replaces the false tall scalar roof with lower measured planes while preserving facade glazing", () => {
    const graduate = building(GRADUATE_COURT_BUILDING_ID);
    const pad = measureTerrainPad(terrain, graduate.footprint);
    const emitted = emittedBuilding(GRADUATE_COURT_BUILDING_ID);
    const wallplateRendererY = pad.base + graduateCourtWallplateLocalY(pad.base);
    expect(pad.base).toBeCloseTo(-30.273, 5);
    expect(wallplateRendererY).toBeCloseTo(GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88 - GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88, 8);
    expect(emitted.solidTriangleCount).toBe(816);
    expect(emitted.windowTriangleCount).toBe(24);
    expect(emitted.totalTriangleCount).toBe(840);
    expect(emitted.totalTriangleCount - 712, "net deterministic cost versus the pre-lane false scalar roof").toBe(128);
    expect(emitted.upwardSlopedTriangles).toBe(316);
    expect(emitted.maximumY, "measured ridge remains far below the falsified stock roof apex").toBeCloseTo(-18.839989706251913, 8);
    expect(emitted.maximumY).toBeLessThan(wallplateRendererY + 3.59);
  });

  it("leaves neighboring negative-control buildings unchanged", () => {
    for (const [controlId, expectedTriangles] of [
      // Immediate Graduate Court neighbor shells first: these bracket the east,
      // north, west, and south approaches and must be bit-for-bit unaffected.
      ["w253736698", 252],
      ["w253736699", 310],
      ["w396640981", 282],
      ["w396641006", 278],
      // Broader non-neighbor controls guard against accidental global emission.
      ["w44528552", 248],
      ["w342870532", 282],
      ["w44528451", 560],
      ["w264230381", 280],
      ["w339366929", 1295],
      ["w341343965", 1274],
    ] as const) {
      expect(emittedBuilding(controlId).totalTriangleCount, controlId).toBe(expectedTriangles);
    }
  });

  it("preserves lazy packed-world emission without introducing separate draw-call ownership", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((candidate) => candidate.id === GRADUATE_COURT_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const fragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(850);
    expect([...fragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
