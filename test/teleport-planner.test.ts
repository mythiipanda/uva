import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTeleportPlanner } from "../src/game/world/teleport";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

describe("teleport planner", () => {
  it("finds a collision-free arrival for every landmark", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    for (const landmark of world.landmarks) {
      const destination = planner.destinationFor(landmark.id, 0);
      expect(destination, landmark.id).not.toBeNull();
      if (!destination) continue;
      const feetY = createTerrainSampler(world.terrain).sampleHeight(destination.x, destination.z);
      expect(collision.resolveCircle(destination.x, destination.z, 0.55, feetY), landmark.id).toEqual([]);
    }
  });

  it("moves building-centered landmarks outside their collision footprints", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    for (const id of ["rotunda", "pavilion-i", "pavilion-ii", "shannon-library", "john-paul-jones-arena"]) {
      const landmark = world.landmarks.find((item) => item.id === id);
      const destination = planner.destinationFor(id, 0);
      expect(landmark).toBeDefined();
      expect(destination).not.toBeNull();
      if (!landmark || !destination) continue;
      const feetY = createTerrainSampler(world.terrain).sampleHeight(landmark.position[0], landmark.position[1]);
      expect(collision.resolveCircle(landmark.position[0], landmark.position[1], 0.55, feetY).length).toBeGreaterThan(0);
      expect(destination.arrivalOffset).toBeGreaterThan(2);
      expect(destination.arrivalOffset).toBeLessThan(70);
    }
  });

  it("faces the arrival back toward the destination", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("rotunda", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    const dx = destination.targetX - destination.x;
    const dz = destination.targetZ - destination.z;
    const expected = Math.atan2(-dx, -dz);
    expect(destination.yaw).toBeCloseTo(expected, 6);
  });

  it("keeps already safe outdoor landmarks at their exact positions", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    for (const id of ["the-lawn", "the-corner", "madison-bowl", "beta-bridge"]) {
      const landmark = world.landmarks.find((item) => item.id === id);
      const destination = planner.destinationFor(id, 0);
      expect(landmark).toBeDefined();
      expect(destination).not.toBeNull();
      if (!landmark || !destination) continue;
      expect(destination.x).toBeCloseTo(landmark.position[0], 5);
      expect(destination.z).toBeCloseTo(landmark.position[1], 5);
    }
  });
});
