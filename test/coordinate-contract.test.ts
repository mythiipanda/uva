import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { projectPoint, unprojectPoint, METERS_PER_DEGREE_LAT } from "../scripts/lib/geo";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { worldWishDirection } from "../src/game/player/movement";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTeleportPlanner } from "../src/game/world/teleport";
import { getWorldMapModel } from "../src/ui/mapGeometry";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const origin = { lat: 38.03564, lon: -78.50339 };

describe("canonical world coordinate contract", () => {
  it("projects x east, z south, and round-trips geospatial coordinates", () => {
    const north = projectPoint(origin.lat + 0.001, origin.lon, origin);
    const south = projectPoint(origin.lat - 0.001, origin.lon, origin);
    const east = projectPoint(origin.lat, origin.lon + 0.001, origin);

    expect(north[1]).toBeCloseTo(-METERS_PER_DEGREE_LAT / 1000, 3);
    expect(south[1]).toBeCloseTo(METERS_PER_DEGREE_LAT / 1000, 3);
    expect(east[0]).toBeGreaterThan(80);
    expect(east[1]).toBeCloseTo(0, 6);

    const roundTrip = unprojectPoint(east[0], east[1], origin);
    expect(roundTrip.lat).toBeCloseTo(origin.lat, 10);
    expect(roundTrip.lon).toBeCloseTo(origin.lon + 0.001, 10);
  });

  it("makes yaw-zero forward north and yaw-zero right east", () => {
    const forward = { x: 0, z: 0 };
    worldWishDirection(0, 0, 1, forward);
    expect(forward.x).toBeCloseTo(0, 8);
    expect(forward.z).toBeCloseTo(-1, 8);

    const right = { x: 0, z: 0 };
    worldWishDirection(0, 1, 0, right);
    expect(right.x).toBeCloseTo(1, 8);
    expect(right.z).toBeCloseTo(0, 8);
  });

  it("puts east on screen-left for a south-facing camera", () => {
    const southYaw = Math.PI;
    const forward = { x: 0, z: 0 };
    worldWishDirection(southYaw, 0, 1, forward);
    expect(forward.z).toBeCloseTo(1, 8);

    const cameraRight = { x: Math.cos(southYaw), z: -Math.sin(southYaw) };
    const east = { x: 1, z: 0 };
    expect(east.x * cameraRight.x + east.z * cameraRight.z).toBeLessThan(0);
  });

  it("keeps real regenerated world geography north/south/east coherent", () => {
    const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");
    const cabell = world.landmarks.find((landmark) => landmark.id === "old-cabell-hall");
    const shannon = world.landmarks.find((landmark) => landmark.id === "shannon-library");
    expect(rotunda).toBeDefined();
    expect(cabell).toBeDefined();
    expect(shannon).toBeDefined();
    if (!rotunda || !cabell || !shannon) return;

    expect(cabell.position[1] - rotunda.position[1]).toBeGreaterThan(250);
    expect(shannon.position[1] - rotunda.position[1]).toBeLessThan(-50);
    expect(rotunda.position[0]).toBeLessThan(0);
  });

  it("keeps Rice Hall east of Engineer's Way at Rice's latitude", () => {
    const rice = world.landmarks.find((landmark) => landmark.id === "rice-hall");
    const engineerNameIndex = world.names.findIndex((name) => /Engineer.s Way/i.test(name));
    const engineersWay = world.lines.filter((line) => line.nameIndex === engineerNameIndex);
    expect(rice).toBeDefined();
    expect(engineersWay.length).toBeGreaterThan(0);
    if (!rice || engineersWay.length === 0) return;

    let nearestX = Infinity;
    let nearestDistance = Infinity;
    for (const line of engineersWay) {
      for (const point of line.points) {
        const distance = Math.hypot(point[0] - rice.position[0], point[1] - rice.position[1]);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestX = point[0];
        }
      }
    }
    expect(nearestDistance).toBeLessThan(30);
    expect(rice.position[0]).toBeGreaterThan(nearestX + 10);
  });

  it("uses direct z as north-up map y, so north decreases screen y", () => {
    const fixture = emptyWorldSnapshot();
    fixture.bounds = { minX: -20, minZ: -20, maxX: 20, maxZ: 20 };
    fixture.landmarks = [
      { id: "north", name: "North", position: [0, -10], radius: 1, category: "core", description: "north fixture" },
      { id: "south", name: "South", position: [0, 10], radius: 1, category: "core", description: "south fixture" },
    ];
    const model = getWorldMapModel(fixture);
    const north = model.landmarks.find((landmark) => landmark.id === "north");
    const south = model.landmarks.find((landmark) => landmark.id === "south");
    expect(north?.y).toBe(-10);
    expect(south?.y).toBe(10);
    expect(north!.y).toBeLessThan(south!.y);
    expect(model.bounds.minY).toBe(fixture.bounds.minZ);
    expect(model.bounds.maxY).toBe(fixture.bounds.maxZ);
  });

  it("aims teleport yaw along the arrival-to-target view direction", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    for (const id of ["rotunda", "old-cabell-hall", "shannon-library", "pavilion-i", "rice-hall"]) {
      const landmark = world.landmarks.find((item) => item.id === id);
      const destination = planner.destinationFor(id, 0);
      expect(destination, id).not.toBeNull();
      if (!landmark || !destination) continue;
      const toTargetX = landmark.position[0] - destination.x;
      const toTargetZ = landmark.position[1] - destination.z;
      const length = Math.hypot(toTargetX, toTargetZ);
      expect(length, id).toBeGreaterThan(2);
      const forwardX = -Math.sin(destination.yaw);
      const forwardZ = -Math.cos(destination.yaw);
      const alignment = (forwardX * toTargetX + forwardZ * toTargetZ) / length;
      expect(alignment, id).toBeGreaterThan(0.65);
    }
    collision.dispose();
  });

  it("stores terrain rows west-to-east and north-to-south", () => {
    const terrain = world.terrain;
    expect(terrain).toBeDefined();
    if (!terrain) return;
    expect(terrain.originZ).toBeLessThan(0);
    expect(terrain.originZ + (terrain.rows - 1) * terrain.cellSize).toBeGreaterThan(0);
    expect(terrain.originX).toBeLessThan(0);
    expect(terrain.originX + (terrain.cols - 1) * terrain.cellSize).toBeGreaterThan(0);
    expect(terrain.heights.length).toBe(terrain.cols * terrain.rows);
  });
});
