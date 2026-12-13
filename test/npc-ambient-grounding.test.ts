import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createNpcObject, npcVisualLod, syncNpcObject } from "../src/game/npc/factories";
import { sampleNpcGround, sampleVehicleGround } from "../src/game/npc/grounding";
import {
  createNpcSystem,
  resolveLawnSeatedSocialVignettes,
  resolveStandingSocialVignette,
  STANDING_SOCIAL_VIGNETTES,
  validateStaticSocialVignette,
} from "../src/game/npc/system";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import type { GameplayWorld } from "../src/game/events/types";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { closestPointOnSegment } from "../src/game/world/geo";
import { axisCoords, lawnAxis } from "../src/game/world/lawn";
import { LAWN_TERRACE_EDGE_TS } from "../src/game/world/lawn-section";
import type { WorldArea, WorldLine, WorldSnapshot } from "../src/types/world";

function npcCtx(x: number, z: number, hour = 12.5): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season: "autumn" } };
}

function surfacedWorld(lines: WorldLine[] = [], areas: WorldArea[] = []): GameplayWorld {
  return {
    bounds: { minX: -200, minZ: -200, maxX: 200, maxZ: 200 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 45, category: "core", description: "" },
    ],
    points: [],
    areas,
    lines,
  };
}

function stepSystem(system: ReturnType<typeof createNpcSystem>, frames: number, dt: number, ctx: NpcContext): void {
  for (let i = 0; i < frames; i += 1) system.update(dt, ctx);
}

function headingErrorDeg(actual: number, expected: number): number {
  return Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) * 180 / Math.PI;
}

function signedAngleFrom(view: { x: number; z: number; yaw: number }, npc: { x: number; z: number }): number {
  const forwardX = -Math.sin(view.yaw);
  const forwardZ = -Math.cos(view.yaw);
  const dx = npc.x - view.x;
  const dz = npc.z - view.z;
  return Math.atan2(forwardX * dz - forwardZ * dx, forwardX * dx + forwardZ * dz) * 180 / Math.PI;
}

describe("NPC ground sampling", () => {
  const world = worldJson as unknown as WorldSnapshot;
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);

  it("keeps pedestrians on elevated terrain instead of snapping them to arena roofs", () => {
    const x = -288.65761059680995;
    const z = -1149.5985335451142;
    const terrainY = terrain.sampleHeight(x, z);

    expect(collision.raycastDown(x, z, 4)).toBeGreaterThan(terrainY + 10);
    expect(sampleNpcGround(collision, x, z)).toBeCloseTo(terrainY, 5);
  });

  it("keeps pedestrians off the Beta Bridge deck while allowing the shuttle-grade surface", () => {
    const x = 130.25548958498538;
    const z = -438.81230800010485;
    const terrainY = terrain.sampleHeight(x, z);

    expect(collision.raycastDown(x, z, 4)).toBeGreaterThan(terrainY + 6);
    expect(sampleNpcGround(collision, x, z)).toBeCloseTo(terrainY, 5);
    expect(sampleVehicleGround(collision, x, z)).toBeGreaterThan(terrainY + 6);
  });

  it("samples sloped and plaza terrain across the full elevation range", () => {
    const samples = [
      [-1539.9, -82.3],
      [-267.0, 24.0],
      [-279.051930844513, -1052.0704303312389],
    ] as const;

    for (const [x, z] of samples) {
      expect(sampleNpcGround(collision, x, z)).toBeCloseTo(terrain.sampleHeight(x, z), 5);
    }
  });
});

function expectClearOfAuthoredLawnCirculation(world: WorldSnapshot, x: number, z: number): void {
  const kinds = new Set(["path", "footway", "sidewalk", "steps", "crossing", "pedestrian", "road", "water", "wall", "retaining-wall", "rail", "barrier"]);
  for (const line of world.lines) {
    if (!kinds.has(line.kind) || line.points.length < 2) continue;
    const minX = Math.min(...line.points.map((point) => point[0]));
    const maxX = Math.max(...line.points.map((point) => point[0]));
    const minZ = Math.min(...line.points.map((point) => point[1]));
    const maxZ = Math.max(...line.points.map((point) => point[1]));
    if (maxX < -145 || minX > 15 || maxZ < 15 || minZ > 330) continue;
    const clearance = (line.width ?? (line.kind === "road" ? 5 : 2)) * 0.5 + 1.1;
    if (x < minX - clearance || x > maxX + clearance || z < minZ - clearance || z > maxZ + clearance) continue;
    for (let index = 0; index < line.points.length - 1; index += 1) {
      const a = line.points[index]!;
      const b = line.points[index + 1]!;
      const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
      expect(Math.sqrt(close.d2), `${line.id} ${line.kind}`).toBeGreaterThanOrEqual(clearance - 1e-6);
    }
  }
}

describe("pedestrian surface constraints", () => {
  it("keeps walkers on authored path corridors while they move", () => {
    const world = surfacedWorld([
      { id: "east-west-path", points: [[-50, 0], [50, 0]], kind: "path", width: 3 },
    ]);
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0));
    const walkers = npcs.npcs.filter((npc) => npc.kind === "walker");
    expect(walkers.length).toBeGreaterThan(0);

    stepSystem(npcs, 180, 1 / 30, npcCtx(0, 0));
    for (const walker of npcs.npcs.filter((npc) => npc.kind === "walker")) {
      expect(Math.abs(walker.z)).toBeLessThanOrEqual(1.51);
      expect(walker.x).toBeGreaterThanOrEqual(-50.01);
      expect(walker.x).toBeLessThanOrEqual(50.01);
    }
  });

  it("keeps plaza walkers inside the plaza polygon", () => {
    const world = surfacedWorld([], [
      {
        id: "test-plaza",
        outline: [[-30, -30], [30, -30], [30, 30], [-30, 30]],
        kind: "plaza",
      },
    ]);
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0));
    stepSystem(npcs, 180, 1 / 30, npcCtx(0, 0));

    const walkers = npcs.npcs.filter((npc) => npc.kind === "walker");
    expect(walkers.length).toBeGreaterThan(0);
    for (const walker of walkers) {
      expect(Math.abs(walker.x)).toBeLessThanOrEqual(30.01);
      expect(Math.abs(walker.z)).toBeLessThanOrEqual(30.01);
    }
  });

  it("withholds ambient walkers outside the pedestrian core when authored circulation exists", () => {
    const world = surfacedWorld([
      { id: "east-west-path", points: [[-50, 0], [50, 0]], kind: "path", width: 3 },
    ]);
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(1000, 1000));

    expect(npcs.npcs.some((npc) => npc.kind === "walker")).toBe(false);
  });

  it("preserves legacy schedule density in sparse test worlds without authored circulation", () => {
    const npcs = createNpcSystem(surfacedWorld(), { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0));

    expect(npcs.npcs.filter((npc) => npc.kind === "walker")).toHaveLength(30);
  });

  it("keeps Lawn sitters and frisbee players inside clear grass panels rather than footways or terrace hazard bands", () => {
    const world = worldJson as unknown as WorldSnapshot;
    const axis = lawnAxis(world)!;
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, { playerX: -66, playerZ: 156, clock: { hourOfDay: 12, season: "spring" } });

    const sitters = npcs.npcs.filter((npc) => npc.kind === "sitter");
    const frisbee = npcs.npcs.filter((npc) => npc.kind === "frisbee");
    expect(sitters).toHaveLength(6);
    expect(frisbee).toHaveLength(2);

    for (const npc of [...sitters, ...frisbee]) {
      const coords = axisCoords(axis, npc.x, npc.z);
      expect(coords.t).toBeGreaterThan(33);
      expect(coords.t).toBeLessThan(306);
      expect(Math.abs(coords.l)).toBeLessThan(28);
      for (const terraceT of LAWN_TERRACE_EDGE_TS) {
        expect(Math.abs(coords.t - terraceT)).toBeGreaterThan(2.8);
      }
      expectClearOfAuthoredLawnCirculation(world, npc.x, npc.z);
    }

    const thrower = frisbee[0]!;
    const catcher = frisbee[1]!;
    const dx = catcher.x - thrower.x;
    const dz = catcher.z - thrower.z;
    expect(dx * axis.dx + dz * axis.dz).toBeCloseTo(18, 5);
    expect(Math.abs(dx * axis.dz - dz * axis.dx)).toBeLessThan(0.0001);

    const meanFrisbeeT = (axisCoords(axis, thrower.x, thrower.z).t + axisCoords(axis, catcher.x, catcher.z).t) / 2;
    const meanFrisbeeL = (axisCoords(axis, thrower.x, thrower.z).l + axisCoords(axis, catcher.x, catcher.z).l) / 2;
    expect(meanFrisbeeT).toBeCloseTo(134, 5);
    expect(meanFrisbeeL).toBeCloseTo(0, 5);
  });

  it("owns Lawn sitting as validated static-social vignettes instead of independent slots or respawn churn", () => {
    const world = worldJson as unknown as WorldSnapshot;
    const axis = lawnAxis(world)!;
    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const npcs = createNpcSystem(world, { rng: createSeededRng(1819) });
    const ctx = { playerX: -70, playerZ: 130, clock: { hourOfDay: 12, season: "autumn" as const } };
    npcs.update(0, ctx);
    const sitters = npcs.npcs.filter((npc) => npc.kind === "sitter");
    const vignettes = resolveLawnSeatedSocialVignettes(axis);
    expect(vignettes).toHaveLength(3);
    for (const vignette of vignettes) expect(validateStaticSocialVignette(vignette)).toEqual([]);
    expect(sitters).toHaveLength(6);

    const expectedMembers = vignettes.flatMap((vignette) => vignette.members.map((member) => ({ vignette, member })));
    for (const [index, npc] of sitters.entries()) {
      const expected = expectedMembers[index]!;
      expect(npc.x, `${expected.vignette.id}/${expected.member.role} x`).toBeCloseTo(expected.member.x, 6);
      expect(npc.z, `${expected.vignette.id}/${expected.member.role} z`).toBeCloseTo(expected.member.z, 6);
      expect(npc.heading, `${expected.vignette.id}/${expected.member.role} heading`).toBeCloseTo(expected.member.heading, 6);

      const groundY = sampleNpcGround(collision, npc.x, npc.z);
      expect(groundY).toBeCloseTo(terrain.sampleHeight(npc.x, npc.z), 5);
      expect(collision.resolveCapsule(npc.x, npc.z, 0.62, groundY + 0.03, groundY + 1.95), `${expected.vignette.id}/${expected.member.role}`).toHaveLength(0);
      const object = createNpcObject(npc);
      syncNpcObject(object, npc, 0, groundY, 20);
      expect(object.position.y - groundY).toBeGreaterThanOrEqual(-0.025);
      expect(object.position.y - groundY).toBeLessThanOrEqual(0.07);

      const expectedHeading = Math.atan2(expected.vignette.center[0] - npc.x, expected.vignette.center[1] - npc.z);
      expect(headingErrorDeg(npc.heading, expectedHeading), `${expected.vignette.id}/${expected.member.role} facing`).toBeLessThanOrEqual(25);
    }

    for (const [vignetteIndex, vignette] of vignettes.entries()) {
      const pair = sitters.slice(vignetteIndex * 2, vignetteIndex * 2 + 2);
      const separation = Math.hypot(pair[0]!.x - pair[1]!.x, pair[0]!.z - pair[1]!.z);
      expect(separation, `${vignette.id} exact interpersonal spacing`).toBeCloseTo(2.4, 8);
      expect(separation, `${vignette.id} interpersonal spacing`).toBeGreaterThanOrEqual(1.4);
      expect(separation, `${vignette.id} interpersonal spacing`).toBeLessThanOrEqual(2.4 + 1e-9);
      expect(separation, `${vignette.id} capsule overlap`).toBeGreaterThan(1.24);
    }

    const canonicalView = { x: -70, z: 130, yaw: 2.93 };
    const nearestSeatedDistance = Math.min(...sitters.map((npc) => Math.hypot(npc.x - canonicalView.x, npc.z - canonicalView.z)));
    expect(nearestSeatedDistance).toBeGreaterThanOrEqual(5);
    const northPair = sitters.slice(0, 2);
    expect(Math.abs(signedAngleFrom(canonicalView, northPair[0]!) - signedAngleFrom(canonicalView, northPair[1]!))).toBeGreaterThanOrEqual(4);

    const beforeIds = npcs.npcs.filter((npc) => npc.kind === "sitter" || npc.kind === "frisbee").map((npc) => npc.id);
    stepSystem(npcs, 350, 1, ctx);
    const afterIds = npcs.npcs.filter((npc) => npc.kind === "sitter" || npc.kind === "frisbee").map((npc) => npc.id);
    expect(afterIds).toEqual(beforeIds);
  });

  it("places standing social members from validated vignette-level ownership", () => {
    const world = worldJson as unknown as WorldSnapshot;
    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const rotundaDefinition = STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "rotunda-colonnade-edge")!;
    const commerceDefinition = STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "commerce-green-edge")!;
    const rotundaVignette = resolveStandingSocialVignette(rotundaDefinition);
    const commerceVignette = resolveStandingSocialVignette(commerceDefinition);
    expect(validateStaticSocialVignette(rotundaVignette)).toEqual([]);
    expect(validateStaticSocialVignette(commerceVignette)).toEqual([]);

    const rotundaNpcs = createNpcSystem(world, { rng: createSeededRng(1819) });
    rotundaNpcs.update(0, npcCtx(-17.121, 64.196));
    const rotundaCluster = rotundaNpcs.npcs.filter((npc) => npc.kind === "singer");
    expect(rotundaCluster).toHaveLength(3);
    for (const [index, npc] of rotundaCluster.entries()) {
      const expected = rotundaVignette.members[index]!;
      expect(npc.x, `rotunda ${expected.role} x`).toBeCloseTo(expected.x, 6);
      expect(npc.z, `rotunda ${expected.role} z`).toBeCloseTo(expected.z, 6);
      expect(npc.heading, `rotunda ${expected.role} heading`).toBeCloseTo(expected.heading, 6);
      const groundY = terrain.sampleHeight(npc.x, npc.z);
      expect(collision.resolveCapsule(npc.x, npc.z, 0.62, groundY + 0.03, groundY + 1.95), `rotunda cluster ${npc.id}`).toHaveLength(0);
      const centerHeading = Math.atan2(rotundaVignette.center[0] - npc.x, rotundaVignette.center[1] - npc.z);
      expect(headingErrorDeg(npc.heading, centerHeading), `rotunda ${expected.role} facing`).toBeLessThanOrEqual(25);
    }
    for (let index = 0; index < rotundaCluster.length; index += 1) {
      for (const other of rotundaCluster.slice(index + 1)) {
        const separation = Math.hypot(rotundaCluster[index]!.x - other.x, rotundaCluster[index]!.z - other.z);
        expect(separation).toBeGreaterThanOrEqual(1.4);
        expect(separation).toBeLessThanOrEqual(2.8);
        expect(separation).toBeGreaterThan(1.24);
      }
    }

    const commerceNpcs = createNpcSystem(world, { rng: createSeededRng(1819) });
    commerceNpcs.update(0, npcCtx(25, 317));
    const commerceCluster = commerceNpcs.npcs.filter((npc) => npc.kind === "singer");
    expect(commerceCluster).toHaveLength(2);
    for (const [index, npc] of commerceCluster.entries()) {
      const expected = commerceVignette.members[index]!;
      expect(npc.x, `commerce ${expected.role} x`).toBeCloseTo(expected.x, 6);
      expect(npc.z, `commerce ${expected.role} z`).toBeCloseTo(expected.z, 6);
      expect(npc.heading, `commerce ${expected.role} heading`).toBeCloseTo(expected.heading, 6);
      const groundY = terrain.sampleHeight(npc.x, npc.z);
      expect(collision.resolveCapsule(npc.x, npc.z, 0.62, groundY + 0.03, groundY + 1.95), `commerce cluster ${npc.id}`).toHaveLength(0);
      const centerHeading = Math.atan2(commerceVignette.center[0] - npc.x, commerceVignette.center[1] - npc.z);
      expect(headingErrorDeg(npc.heading, centerHeading), `commerce ${expected.role} facing`).toBeLessThanOrEqual(25);
    }
    const commerceSeparation = Math.hypot(commerceCluster[0]!.x - commerceCluster[1]!.x, commerceCluster[0]!.z - commerceCluster[1]!.z);
    expect(commerceSeparation).toBeGreaterThanOrEqual(1.4);
    expect(commerceSeparation).toBeLessThanOrEqual(2.8);
    expect(commerceSeparation).toBeGreaterThan(1.24);

    const rotundaView = { x: -17.121, z: 64.196, yaw: -1.308997 };
    for (let index = 0; index < rotundaCluster.length; index += 1) {
      for (const other of rotundaCluster.slice(index + 1)) {
        expect(Math.abs(signedAngleFrom(rotundaView, rotundaCluster[index]!) - signedAngleFrom(rotundaView, other))).toBeGreaterThan(2);
      }
    }
    const commerceView = { x: 25, z: 317, yaw: -1.123479 };
    expect(Math.abs(signedAngleFrom(commerceView, commerceCluster[0]!) - signedAngleFrom(commerceView, commerceCluster[1]!))).toBeGreaterThan(4);
  });
});

describe("NPC visual distance treatment", () => {
  it("uses detail nearby, one contiguous silhouette in the middle distance, and hides distant pedestrians", () => {
    expect(npcVisualLod("walker", 20)).toBe("detail");
    expect(npcVisualLod("walker", 60)).toBe("silhouette");
    expect(npcVisualLod("walker", 150)).toBe("hidden");

    const npc: NpcState = {
      id: "npc-visual-test",
      kind: "walker",
      x: 0,
      z: 0,
      heading: 0,
      speed: 1.5,
      activity: "walking",
      phase: 0,
    };
    const object = createNpcObject(npc);
    const detail = object.getObjectByName("npc-detail");
    const silhouette = object.getObjectByName("npc-silhouette");
    expect(detail).toBeDefined();
    expect(silhouette).toBeDefined();

    syncNpcObject(object, npc, 0, 0, 20);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);

    syncNpcObject(object, npc, 0, 0, 60);
    expect(detail?.visible).toBe(false);
    expect(silhouette?.visible).toBe(true);

    syncNpcObject(object, npc, 0, 0, 150);
    expect(object.visible).toBe(false);
  });

  it("holds the current pedestrian LOD through a narrow hysteresis band instead of flickering", () => {
    const npc: NpcState = {
      id: "npc-lod-hysteresis-test",
      kind: "walker",
      x: 0,
      z: 0,
      heading: 0,
      speed: 1.5,
      activity: "walking",
      phase: 0,
    };
    const object = createNpcObject(npc);
    const detail = object.getObjectByName("npc-detail");
    const silhouette = object.getObjectByName("npc-silhouette");

    syncNpcObject(object, npc, 0, 0, 44);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);

    syncNpcObject(object, npc, 1 / 60, 0, 46);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);

    syncNpcObject(object, npc, 2 / 60, 0, 47);
    expect(detail?.visible).toBe(false);
    expect(silhouette?.visible).toBe(true);

    syncNpcObject(object, npc, 3 / 60, 0, 43);
    expect(detail?.visible).toBe(false);
    expect(silhouette?.visible).toBe(true);

    syncNpcObject(object, npc, 4 / 60, 0, 42);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);
  });

  it("builds nearby pedestrians as color-blocked humanoid assemblies inside the triangle budget", () => {
    const npc: NpcState = {
      id: "npc-humanoid-test",
      kind: "walker",
      x: 0,
      z: 0,
      heading: 0,
      speed: 1.5,
      activity: "walking",
      phase: 0,
    };
    const object = createNpcObject(npc);
    const detail = object.getObjectByName("npc-detail");
    const silhouette = object.getObjectByName("npc-silhouette");
    const detailMeshes = detail?.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh) ?? [];
    expect(detailMeshes).toHaveLength(1);
    expect(silhouette).toBeInstanceOf(THREE.Mesh);

    const detailGeometry = detailMeshes[0]!.geometry;
    const silhouetteGeometry = (silhouette as THREE.Mesh).geometry;
    expect(detailGeometry.getAttribute("color")).toBeDefined();
    expect(silhouetteGeometry.getAttribute("color")).toBeDefined();
    const colors = detailGeometry.getAttribute("color");
    const distinctColors = new Set<string>();
    for (let i = 0; i < colors.count; i += 1) {
      distinctColors.add(`${colors.getX(i).toFixed(3)},${colors.getY(i).toFixed(3)},${colors.getZ(i).toFixed(3)}`);
    }
    expect(distinctColors.size).toBeGreaterThanOrEqual(5);
    expect(detailGeometry.index ? detailGeometry.index.count / 3 : detailGeometry.getAttribute("position").count / 3).toBeLessThanOrEqual(260);
    expect(
      silhouetteGeometry.index ? silhouetteGeometry.index.count / 3 : silhouetteGeometry.getAttribute("position").count / 3,
    ).toBeLessThanOrEqual(120);

    const bounds = new THREE.Box3().setFromObject(detailMeshes[0]!);
    expect(bounds.min.y).toBeGreaterThanOrEqual(-0.001);
    expect(bounds.min.y).toBeLessThan(0.02);
    expect(bounds.max.y).toBeGreaterThan(1.8);
    // Adult shoulder/elbow breadth should read human rather than either a
    // stick figure or the former rectangularly inflated Minecraft torso.
    expect(bounds.max.x).toBeGreaterThan(0.29);
    expect(bounds.max.x).toBeLessThan(0.36);
    expect(bounds.max.z).toBeGreaterThan(0.15);
  });
});
