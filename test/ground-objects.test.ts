import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { encodeWorldPack } from "../scripts/lib/world-pack";
import { compileGroundObject } from "../scripts/lib/ground-objects";
import { buildWorldSnapshot } from "../scripts/lib/world-build";
import { emptyWorldSnapshot, ROTUNDA_LAT, ROTUNDA_LON, validateWorldSnapshot } from "../scripts/lib/world-schema";
import type { OsmElement } from "../scripts/lib/osm";
import { decodeWorldPack } from "../src/game/world/pack";
import { createCollisionSystem } from "../src/game/world/collision";
import { benchVariant, buildGroundObjects } from "../src/game/world/ground-objects";
import { bicycleRackHoopCount, GROUND_OBJECT_TAG_KEYS } from "../src/game/world/ground-object-layout";
import type { WorldLine, WorldPoint } from "../src/types/world";

const PATH: WorldLine = { id: "path-a", points: [[-10, 5], [10, 5]], kind: "path", width: 3 };

function objectTags(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    [GROUND_OBJECT_TAG_KEYS.positionEvidence]: "measured",
    [GROUND_OBJECT_TAG_KEYS.orientationEvidence]: "derived",
    [GROUND_OBJECT_TAG_KEYS.dimensionEvidence]: "derived",
    [GROUND_OBJECT_TAG_KEYS.appearanceEvidence]: "authored",
    [GROUND_OBJECT_TAG_KEYS.orientationYaw]: "0.000",
    ...overrides,
  };
}

describe("central ground-object compiler", () => {
  it("preserves OSM identity and measured node positions without jitter", () => {
    const elements: OsmElement[] = [{
      type: "node",
      id: 3455073552,
      lat: ROTUNDA_LAT,
      lon: ROTUNDA_LON,
      tags: { amenity: "bicycle_parking", bicycle_parking: "stands", capacity: "14", covered: "no" },
    }];
    const { world } = buildWorldSnapshot(elements);
    const rack = world.points.find((point) => point.id === "n3455073552");
    expect(rack).toBeTruthy();
    expect(rack!.kind).toBe("bicycle-rack");
    expect(rack!.position).toEqual([0, 0]);
    expect(rack!.tags).toMatchObject({
      amenity: "bicycle_parking",
      bicycle_parking: "stands",
      capacity: "14",
      covered: "no",
      [GROUND_OBJECT_TAG_KEYS.positionEvidence]: "measured",
      [GROUND_OBJECT_TAG_KEYS.appearanceEvidence]: "authored",
    });
  });

  it("compiles measured way extent into derived rack orientation metadata", () => {
    const compiled = compileGroundObject({
      kind: "bicycle-rack",
      elementType: "way",
      position: [5, 1],
      wayPoints: [[0, 0], [10, 0], [10, 2], [0, 2], [0, 0]],
      tags: { amenity: "bicycle_parking", covered: "no" },
      lines: [PATH],
    });
    expect(compiled).toBeTruthy();
    expect(compiled!.tags[GROUND_OBJECT_TAG_KEYS.positionEvidence]).toBe("derived");
    expect(compiled!.tags[GROUND_OBJECT_TAG_KEYS.measuredLength]).toBe("10.0");
    expect(Number(compiled!.tags[GROUND_OBJECT_TAG_KEYS.orientationYaw])).toBeCloseTo(0, 3);
  });

  it("derives hoop count from capacity first and measured way length second", () => {
    expect(bicycleRackHoopCount({ tags: { capacity: "14" } })).toBe(7);
    expect(bicycleRackHoopCount({ tags: { [GROUND_OBJECT_TAG_KEYS.measuredLength]: "9.5" } })).toBe(12);
    expect(bicycleRackHoopCount({ tags: {} })).toBe(3);
  });

  it("does not admit object classes outside the bounded central slice", () => {
    const compiled = compileGroundObject({
      kind: "bollard",
      elementType: "node",
      position: [128, -437],
      tags: { barrier: "bollard" },
      lines: [PATH],
    });
    expect(compiled).toBeNull();
  });
});

describe("central ground-object schema, collision, and rendering", () => {
  it("requires explicit evidence classes and deterministic orientation metadata", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "rack-a", position: [0, 0], kind: "bicycle-rack" });
    const errors = validateWorldSnapshot(world);
    expect(errors.some((error) => error.includes("rack-a") && error.includes("evidence:position"))).toBe(true);
    expect(errors.some((error) => error.includes("rack-a") && error.includes("orientation yaw"))).toBe(true);

    world.points[0]!.tags = objectTags({ amenity: "bicycle_parking", capacity: "14", covered: "no" });
    expect(validateWorldSnapshot(world).filter((error) => error.includes("rack-a"))).toEqual([]);
  });

  it("round-trips first-class object kinds and evidence tags through the binary pack", () => {
    const world = emptyWorldSnapshot();
    world.points.push({
      id: "n1",
      position: [1.2, -3.4],
      kind: "drinking-water",
      tags: objectTags({ amenity: "drinking_water", fountain: "bubbler" }),
    });
    world.stats.pointCount = 1;
    const decoded = decodeWorldPack(encodeWorldPack(world));
    expect(decoded.points[0]).toEqual(world.points[0]);
    expect(validateWorldSnapshot(decoded).filter((error) => error.includes("n1"))).toEqual([]);
  });

  it("collides individual rack hoops without filling the open spacing between them", () => {
    const world = emptyWorldSnapshot();
    const rack: WorldPoint = {
      id: "rack-a",
      position: [0, 0],
      kind: "bicycle-rack",
      tags: objectTags({ capacity: "4" }),
    };
    world.points.push(rack, {
      id: "bollard-a",
      position: [3, 0],
      kind: "bollard",
      tags: objectTags(),
    });
    const collision = createCollisionSystem(world);
    expect(collision.resolveCircle(0.381, 0, 0.1, 0).some((hit) => hit.id.includes("rack-a:hoop"))).toBe(true);
    expect(collision.resolveCircle(0, 0, 0.1, 0).some((hit) => hit.id.includes("rack-a"))).toBe(false);
    expect(collision.resolveCircle(3, 0, 0.1, 0).some((hit) => hit.id === "ground-object:bollard-a")).toBe(true);
    collision.dispose();
  });

  it("uses one instanced draw per object family with bounded triangle cost", () => {
    const world = emptyWorldSnapshot();
    world.points.push(
      { id: "bench-a", position: [0, 0], kind: "bench", tags: objectTags() },
      { id: "rack-a", position: [3, 0], kind: "bicycle-rack", tags: objectTags({ capacity: "4" }) },
      { id: "bollard-a", position: [6, 0], kind: "bollard", tags: objectTags() },
      { id: "waste-a", position: [9, 0], kind: "waste-bin", tags: objectTags() },
      { id: "water-a", position: [12, 0], kind: "drinking-water", tags: objectTags() },
    );
    const objects = buildGroundObjects(world);
    expect(objects.group.getObjectByName("benches")).toBeTruthy();
    expect(objects.group.getObjectByName("bicycle-rack-hoops")).toBeTruthy();
    expect(objects.stats.instances).toBe(1 + 2 + 1 + 1 + 1);
    expect(objects.stats.drawCalls).toBeLessThanOrEqual(5);
    expect(objects.stats.triangles).toBeLessThan(10000);
    objects.dispose();
  });

  it("routes evidence-tagged benches into backrest, backless, and concrete forms", () => {
    expect(benchVariant({ tags: {} })).toBe("wood-backrest");
    expect(benchVariant({ tags: { backrest: "no" } })).toBe("wood-backless");
    expect(benchVariant({ tags: { material: "concrete", backrest: "no" } })).toBe("concrete-backless");

    const world = emptyWorldSnapshot();
    world.points.push(
      { id: "bench-backed", position: [0, 0], kind: "bench", tags: objectTags({ backrest: "yes" }) },
      { id: "bench-backless", position: [3, 0], kind: "bench", tags: objectTags({ backrest: "no" }) },
      { id: "bench-concrete", position: [6, 0], kind: "bench", tags: objectTags({ material: "concrete", backrest: "no" }) },
    );
    const objects = buildGroundObjects(world);
    const benches = objects.group.getObjectByName("benches") as THREE.Mesh;
    expect(benches.userData.variantCounts).toEqual({
      "wood-backrest": 1,
      "wood-backless": 1,
      "concrete-backless": 1,
    });
    expect(benches.geometry.getAttribute("color")).toBeTruthy();
    expect((benches.material as THREE.MeshLambertMaterial).vertexColors).toBe(true);
    const positions = benches.geometry.getAttribute("position") as THREE.BufferAttribute;
    const seatTopZs = new Set<string>();
    const maxYNear = (xCenter: number): number => {
      let maxY = 0;
      for (let vertex = 0; vertex < positions.count; vertex += 1) {
        if (Math.abs(positions.getX(vertex) - xCenter) < 1.01) maxY = Math.max(maxY, positions.getY(vertex));
      }
      return maxY;
    };
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      if (Math.abs(positions.getX(vertex)) < 1.01 && Math.abs(positions.getY(vertex) - 0.465) < 1e-5) {
        seatTopZs.add(positions.getZ(vertex).toFixed(3));
      }
    }
    expect(seatTopZs.size).toBeGreaterThanOrEqual(8);
    const colors = benches.geometry.getAttribute("color") as THREE.BufferAttribute;
    const colorKeys = new Set<string>();
    for (let vertex = 0; vertex < colors.count; vertex += 1) {
      colorKeys.add(`${colors.getX(vertex).toFixed(3)},${colors.getY(vertex).toFixed(3)},${colors.getZ(vertex).toFixed(3)}`);
    }
    expect(colorKeys.size).toBeGreaterThanOrEqual(3);
    expect(maxYNear(0)).toBeGreaterThan(0.9);
    expect(maxYNear(3)).toBeLessThan(0.5);
    expect(maxYNear(6)).toBeLessThan(0.55);
    expect(positions.count / 3).toBe(178);
    expect(objects.stats.instances).toBe(3);
    expect(objects.stats.drawCalls).toBe(1);
    objects.dispose();
  });
});
