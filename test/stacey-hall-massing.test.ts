import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import {
  STACEY_HALL_ABSOLUTE_ROOF_PLANE_METERS,
  STACEY_HALL_BUILDING_ID,
  STACEY_HALL_MASSING_EVIDENCE,
  STACEY_HALL_PERIMETER_GROUND_MEDIAN_METERS,
  STACEY_HALL_WALLPLATE_HEIGHT_METERS,
  isStaceyHallMassingBuilding,
} from "../src/game/world/stacey-hall-massing";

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
const stacey = world.buildings.find((building) => building.id === STACEY_HALL_BUILDING_ID);
if (!stacey) throw new Error("Stacey Hall w44528288 missing from world snapshot");

describe("Stacey Hall measured massing evidence partition", () => {
  it("is scoped to exactly w44528288 and labels the evidence chain", () => {
    expect(isStaceyHallMassingBuilding(STACEY_HALL_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w575374619", "w254297278", "w344842960", "w676185250", "w676185270", "w44528749", "w396640941", "w264230381"]) {
      expect(isStaceyHallMassingBuilding(negativeControl)).toBe(false);
    }
    expect(STACEY_HALL_MASSING_EVIDENCE.footprint.label).toBe("measured");
    expect(STACEY_HALL_MASSING_EVIDENCE.naip.label).toBe("measured");
    expect(STACEY_HALL_MASSING_EVIDENCE.ndsm.label).toBe("measured");
    expect(STACEY_HALL_MASSING_EVIDENCE.derivation.label).toBe("derived");
    expect(STACEY_HALL_MASSING_EVIDENCE.simplification.label).toBe("inferred");
    expect(STACEY_HALL_MASSING_EVIDENCE.serviceVolume.label).toBe("unknown");
    expect(STACEY_HALL_MASSING_EVIDENCE.laz.label).toBe("unknown");
  });

  it("derives the wallplate from the measured absolute roof plane minus the perimeter bare-earth median, not raw nDSM", () => {
    expect(STACEY_HALL_ABSOLUTE_ROOF_PLANE_METERS).toBeCloseTo(157.97, 5);
    expect(STACEY_HALL_PERIMETER_GROUND_MEDIAN_METERS).toBeCloseTo(151.777, 3);
    expect(STACEY_HALL_WALLPLATE_HEIGHT_METERS).toBeCloseTo(
      STACEY_HALL_ABSOLUTE_ROOF_PLANE_METERS - STACEY_HALL_PERIMETER_GROUND_MEDIAN_METERS,
      5,
    );
    // Audit inference: low-single-digit to about 9 m, far below the packed
    // 15.8 m wallplate, and deliberately below the terrain-slope-dependent
    // raw nDSM q80 of 8.222 m.
    expect(STACEY_HALL_WALLPLATE_HEIGHT_METERS).toBeGreaterThan(2);
    expect(STACEY_HALL_WALLPLATE_HEIGHT_METERS).toBeLessThan(9);
    expect(STACEY_HALL_WALLPLATE_HEIGHT_METERS).toBeLessThan(8.222);
    expect(STACEY_HALL_WALLPLATE_HEIGHT_METERS).toBeLessThan(15.8 - 5);
  });
});

describe("Stacey Hall emitted massing", () => {
  it("suppresses the hipped skeleton roof completely, emits one horizontal flat deck at the derived wallplate, and stays under the isolated cost ceiling", () => {
    const chunks = new ChunkBuilder();
    let outcome: { roof: string; method: string; rise: number; triangles: number } | undefined;
    pushBuilding(chunks, stacey as unknown as WorldBuilding, undefined, undefined, (o) => {
      outcome = o;
    });
    let solidTriangles = 0;
    let glazingTriangles = 0;
    let maxY = -Infinity;
    let oldWallplateVertices = 0;
    let capPlaneVertices = 0;
    let aboveWallplateVertices = 0;
    let glazingAboveWallplate = 0;
    for (const chunk of chunks.snapshotSinks()) {
      if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
      if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
      const sink = chunk.sink;
      for (let vertex = 0; vertex < sink.positions.length / 3; vertex += 1) {
        const offset = vertex * 3;
        const y = sink.positions[offset + 1]!;
        maxY = Math.max(maxY, y);
        if (Math.abs(y - 15.8) < 1e-4) oldWallplateVertices += 1;
        if (Math.abs(y - STACEY_HALL_WALLPLATE_HEIGHT_METERS) < 1e-4 && chunk.slot === "solid") capPlaneVertices += 1;
        if (y > STACEY_HALL_WALLPLATE_HEIGHT_METERS + 0.02 && chunk.slot === "solid") aboveWallplateVertices += 1;
        if (chunk.slot === "window" && y > STACEY_HALL_WALLPLATE_HEIGHT_METERS + 0.02) glazingAboveWallplate += 1;
      }
    }

    // No pitched roof outcome at all: the hipped straight-skeleton family is
    // fully suppressed rather than pitch-reduced.
    expect(outcome).toBeUndefined();
    // The maximum emitted datum is exactly the measured horizontal flat deck;
    // nothing (hip ridge, chimney, vent, coping) rises above it.
    expect(maxY).toBeCloseTo(STACEY_HALL_WALLPLATE_HEIGHT_METERS, 4);
    expect(oldWallplateVertices).toBe(0);
    expect(capPlaneVertices).toBeGreaterThan(0);
    expect(aboveWallplateVertices).toBe(0);
    expect(glazingAboveWallplate).toBe(0);
    expect(solidTriangles + glazingTriangles).toBeLessThanOrEqual(300);
    // Subtractive versus the exact-parent 262-triangle isolated emission.
    expect(solidTriangles + glazingTriangles).toBeLessThan(262);
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((building) => building.id === STACEY_HALL_BUILDING_ID);
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const fragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(300);
    expect([...fragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
