import { describe, expect, it } from "vitest";
import { encodeWorldPack } from "../scripts/lib/world-pack";
import { emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";
import { decodeWorldPack } from "../src/game/world/pack";

function fixtureWorld() {
  const world = emptyWorldSnapshot();
  world.source = "openstreetmap";
  world.generatedAt = "2026-01-02T03:04:05.000Z";
  world.bounds = { minX: -20, minZ: -20, maxX: 30, maxZ: 40 };
  world.names.push("Test Hall", "Test Path");
  world.buildings.push({
    id: "w1560597527",
    footprint: [
      [0, 0],
      [10.5, 0],
      [10.5, 8.4],
      [0, 8.4],
    ],
    holes: [
      [
        [2.1, 2.1],
        [4.2, 2.1],
        [4.2, 4.2],
      ],
    ],
    height: 12.3,
    levels: 3,
    kind: "academic",
    roof: "hipped",
    material: "brick",
    nameIndex: 0,
    landmarkId: "rotunda",
  });
  world.buildings.push({
    id: "r4811100:1",
    footprint: [
      [20.1, 20.2],
      [25.6, 20.2],
      [25.6, 25.7],
    ],
    height: 7,
    kind: "other",
    roof: "flat",
    material: "unknown",
  });
  world.lines.push({
    id: "w19754730",
    points: [
      [-5.5, -4.4],
      [0, 0],
      [8.8, 9.9],
    ],
    kind: "road",
    width: 4.5,
    nameIndex: 1,
  });
  world.areas.push({
    id: "r4785298:1",
    outline: [
      [-10, -10],
      [-5, -10],
      [-5, -5],
    ],
    kind: "grass",
  });
  world.points.push({
    id: "n14430630951",
    position: [3.3, -4.4],
    kind: "tree",
    tags: { species: "oak" },
  });
  world.landmarks.push({
    id: "rotunda",
    name: "Rotunda",
    position: [-8.725284064095623, 0.244373904077122],
    radius: 45,
    category: "core",
    description: "Test landmark",
    hidden: true,
  });
  world.stats = {
    buildingCount: world.buildings.length,
    lineCount: world.lines.length,
    areaCount: world.areas.length,
    pointCount: world.points.length,
    treeCount: 1,
  };
  return world;
}

describe("world binary pack", () => {
  it("round-trips a typed world snapshot losslessly at decimeter precision", () => {
    const source = fixtureWorld();
    const encoded = encodeWorldPack(source);
    const decoded = decodeWorldPack(encoded);

    expect(encoded.byteLength).toBeLessThan(JSON.stringify(source).length);
    expect(decoded.schemaVersion).toBe(1);
    expect(decoded.source).toBe("openstreetmap");
    expect(decoded.generatedAt).toBe(source.generatedAt);
    expect(decoded.attribution).toBe(source.attribution);
    expect(decoded.origin).toEqual(source.origin);
    expect(decoded.bounds).toEqual(source.bounds);
    expect(decoded.names).toEqual(source.names);
    expect(decoded.stats).toEqual(source.stats);

    expect(decoded.buildings).toHaveLength(2);
    expect(decoded.buildings[0]?.id).toBe("w1560597527");
    expect(decoded.buildings[0]?.footprint).toEqual(source.buildings[0]?.footprint);
    expect(decoded.buildings[0]?.holes).toEqual(source.buildings[0]?.holes);
    expect(decoded.buildings[0]?.levels).toBe(3);
    expect(decoded.buildings[0]?.nameIndex).toBe(0);
    expect(decoded.buildings[0]?.landmarkId).toBe("rotunda");
    expect(decoded.buildings[1]?.id).toBe("r4811100:1");
    expect(decoded.buildings[1]?.holes).toBeUndefined();

    expect(decoded.lines[0]?.points).toEqual(source.lines[0]?.points);
    expect(decoded.lines[0]?.width).toBeCloseTo(4.5);
    expect(decoded.areas[0]?.outline).toEqual(source.areas[0]?.outline);
    expect(decoded.points[0]?.id).toBe("n14430630951");
    expect(decoded.points[0]?.position).toEqual([3.3, -4.4]);
    expect(decoded.points[0]?.tags).toEqual({ species: "oak" });
    expect(decoded.landmarks[0]?.position).toEqual(source.landmarks[0]?.position);
    expect(decoded.landmarks[0]?.hidden).toBe(true);
    expect(validateWorldSnapshot(decoded)).toEqual([]);
  });

  it("keeps a decoded ring identity while a consumer retains it", () => {
    const decoded = decodeWorldPack(encodeWorldPack(fixtureWorld()));
    const footprint = decoded.buildings[0]?.footprint;
    expect(footprint).toBeDefined();
    expect(decoded.buildings[0]?.footprint).toBe(footprint);
  });

  it("rejects truncated or foreign payloads", () => {
    const encoded = encodeWorldPack(fixtureWorld());
    expect(() => decodeWorldPack(encoded.subarray(0, encoded.byteLength - 1))).toThrow();
    expect(() => decodeWorldPack(new Uint8Array([1, 2, 3, 4]))).toThrow(/magic|end/);
  });
});
