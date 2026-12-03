import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterAll, describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { BETA_BRIDGE_INTERACTION, defaultInteractionDefs } from "../src/game/quests/interactions";
import type { QuestStateView } from "../src/game/quests/types";
import { createCollisionSystem, type WorldCollisionSystem } from "../src/game/world/collision";
import { createBetaBridgeLayout, betaBridgeLocalToWorld, betaBridgeWorldToLocal, createBetaBridgeCollisionVolumes, BETA_BRIDGE_OSM_POLYGON } from "../src/game/world/landmarks/beta-bridge-layout";
import { buildBetaBridgeLandmark } from "../src/game/world/landmarks/beta-bridge";
import { createWorldMaterials } from "../src/game/render/materials";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";

const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

function edgeAngle(a: readonly [number, number], b: readonly [number, number]): number {
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}

describe("Beta Bridge OSM layout", () => {
  it("derives center, dimensions, and orientation from the OSM bridge ring", () => {
    const layout = createBetaBridgeLayout();
    expect(layout.center[0]).toBeCloseTo(137.75, 2);
    expect(layout.center[1]).toBeCloseTo(-437.4, 2);
    expect(layout.length).toBeCloseTo(20.23, 1);
    expect(layout.width).toBeCloseTo(15.91, 1);
    expect(edgeAngle(BETA_BRIDGE_OSM_POLYGON[0]!, BETA_BRIDGE_OSM_POLYGON[1]!)).toBeCloseTo(25.44, 1);
    expect(edgeAngle(BETA_BRIDGE_OSM_POLYGON[1]!, BETA_BRIDGE_OSM_POLYGON[2]!)).toBeCloseTo(115.29, 1);
    expect(Math.hypot(layout.ux, layout.uz)).toBeCloseTo(1, 8);
    expect(Math.hypot(layout.vx, layout.vz)).toBeCloseTo(1, 8);
    expect(layout.ux * layout.vx + layout.uz * layout.vz).toBeCloseTo(0, 8);
    expect(layout.ux).toBeGreaterThan(0);
    expect(layout.uz).toBeLessThan(0);
    expect(layout.yaw).toBeCloseTo(1.133, 2);
  });

  it("moves the visual center away from the stale landmark point", () => {
    const layout = createBetaBridgeLayout();
    const landmark = world.landmarks.find((entry) => entry.id === "beta-bridge");
    expect(landmark).toBeTruthy();
    const distance = Math.hypot(layout.center[0] - landmark!.position[0], layout.center[1] - landmark!.position[1]);
    expect(distance).toBeGreaterThan(7);
    expect(distance).toBeLessThan(9);
  });

  it("round-trips OSM corners into a bounded rotated bridge frame", () => {
    const layout = createBetaBridgeLayout();
    for (const [x, z] of layout.footprint) {
      const [u, v] = betaBridgeWorldToLocal(layout, x, z);
      expect(Math.abs(Math.abs(u) - layout.halfLength)).toBeLessThan(0.12);
      expect(Math.abs(Math.abs(v) - layout.halfWidth)).toBeLessThan(0.12);
    }
    const northRoad = betaBridgeWorldToLocal(layout, 142.6, -445);
    const southRoad = betaBridgeWorldToLocal(layout, 135.3, -428.7);
    expect(northRoad[0]).toBeGreaterThan(8);
    expect(southRoad[0]).toBeLessThan(-8);
    expect(Math.abs(northRoad[1] + 1.25)).toBeLessThan(0.35);
    expect(Math.abs(southRoad[1] + 1.25)).toBeLessThan(0.35);
  });

  it("anchors the deck above the rail cut and produces oriented collision volumes", () => {
    const layout = createBetaBridgeLayout(terrain);
    const centerTerrain = terrain.sampleHeight(layout.center[0], layout.center[1]);
    expect(layout.deckUndersideY - centerTerrain).toBeGreaterThan(6);
    expect(layout.deckTopY).toBeGreaterThan(-5.8);
    expect(layout.deckTopY).toBeLessThan(-5.3);
    const volumes = createBetaBridgeCollisionVolumes(layout);
    expect(volumes).toHaveLength(5);
    expect(volumes.find((volume) => volume.id === "beta-bridge-deck")?.passUnder).toBe(true);
    expect(volumes.filter((volume) => volume.id.includes("parapet"))).toHaveLength(2);
    for (const volume of volumes.filter((entry) => entry.id.includes("abutment"))) {
      expect(volume.passUnder).toBe(false);
      expect(volume.bottomY).toBeLessThan(layout.deckUndersideY);
      expect(volume.topY).toBeCloseTo(layout.deckUndersideY + 0.04, 6);
    }
  });
});

describe("Beta Bridge rendering", () => {
  it("builds one oriented bounded group with explicit repaint roles", () => {
    const materials = createWorldMaterials();
    const root = new THREE.Group();
    buildBetaBridgeLandmark(root, materials, terrain);
    const bridge = root.getObjectByName("landmark-beta-bridge");
    expect(bridge).toBeTruthy();
    const layout = createBetaBridgeLayout(terrain);
    expect(bridge!.position.x).toBeCloseTo(layout.center[0], 5);
    expect(bridge!.position.z).toBeCloseTo(layout.center[1], 5);
    expect(bridge!.rotation.y).toBeCloseTo(layout.yaw, 8);
    expect(bridge!.children).toHaveLength(3);

    const materialSet = new Set<THREE.Material>();
    let meshCount = 0;
    let triangles = 0;
    const roles: string[] = [];
    bridge!.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      meshCount += 1;
      const material = object.material;
      if (Array.isArray(material)) material.forEach((entry) => materialSet.add(entry));
      else materialSet.add(material);
      const position = object.geometry.getAttribute("position");
      triangles += (object.geometry.index ? object.geometry.index.count : position.count) / 3;
      if (typeof object.userData.betaBridgePaintRole === "string") roles.push(object.userData.betaBridgePaintRole);
    });
    expect(meshCount).toBe(3);
    expect(roles.sort()).toEqual(["accent", "base"]);
    expect(materialSet.size).toBeLessThanOrEqual(3);
    expect(triangles).toBeLessThan(180);
    materials.dispose();
  });
});

describe("Beta Bridge collision semantics", () => {
  let collision: WorldCollisionSystem | null = null;
  const getCollision = () => {
    collision ??= createCollisionSystem(world);
    return collision;
  };

  afterAll(() => {
    collision?.dispose();
    collision = null;
  });

  it("makes the deck walkable at the real OSM center instead of the cut bottom", () => {
    const layout = createBetaBridgeLayout(terrain);
    const [x, z] = layout.center;
    const system = getCollision();
    expect(system.raycastDown(x, z, 0)).toBeCloseTo(layout.deckTopY, 5);
    const terrainY = terrain.sampleHeight(x, z);
    expect(system.raycastDown(x, z, terrainY + 0.55)).toBeCloseTo(terrainY, 5);
    expect(layout.deckTopY - terrainY).toBeGreaterThan(7);
  });

  it("lets a standing capsule use the underpass beneath the deck", () => {
    const layout = createBetaBridgeLayout(terrain);
    const [x, z] = layout.center;
    const ground = terrain.sampleHeight(x, z);
    const system = getCollision();
    expect(system.resolveCircle(x, z, 0.36, ground)).toEqual([]);
    expect(system.resolveCapsule(x, z, 0.36, ground, ground + 1.68)).toEqual([]);
  });

  it("blocks both side parapets for a mover on the deck", () => {
    const layout = createBetaBridgeLayout(terrain);
    const system = getCollision();
    for (const side of [-1, 1] as const) {
      const [x, z] = betaBridgeLocalToWorld(layout, 0, side * (layout.halfWidth - 0.25));
      const hits = system.resolveCircle(x, z, 0.36, layout.deckTopY);
      expect(hits.some((hit) => hit.id.includes("beta-bridge-parapet"))).toBe(true);
    }
  });

  it("keeps the repaint interaction available in the gameplay registry", () => {
    const interaction = defaultInteractionDefs(world, []).find((entry) => entry.id === BETA_BRIDGE_INTERACTION);
    expect(interaction).toBeTruthy();
    expect(interaction!.label).toBe("Repaint Beta Bridge");
    expect(interaction!.radius).toBe(12);
    const layout = createBetaBridgeLayout();
    expect(interaction!.position[0]).toBeCloseTo(layout.center[0], 5);
    expect(interaction!.position[1]).toBeCloseTo(layout.center[1], 5);
    const view = { paintPhase: "set" } as QuestStateView;
    expect(interaction!.available(view, { hourOfDay: 12, season: "summer" })).toBe(true);
  });
});
