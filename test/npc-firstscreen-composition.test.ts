import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createNpcObject, npcVisualAssetStats, syncNpcObject } from "../src/game/npc/factories";
import { sampleNpcGround } from "../src/game/npc/grounding";
import { createNpcSystem, resolveLawnSeatedSocialVignettes } from "../src/game/npc/system";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcActivity, NpcKind, NpcState } from "../src/game/npc/types";
import { createCollisionSystem } from "../src/game/world/collision";
import { closestPointOnSegment } from "../src/game/world/geo";
import { axisCoords, lawnAxis } from "../src/game/world/lawn";
import { LAWN_TERRACE_EDGE_TS } from "../src/game/world/lawn-section";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const axis = lawnAxis(world)!;
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const seatedVignettes = resolveLawnSeatedSocialVignettes(axis);
const north = seatedVignettes.find((vignette) => vignette.id === "lawn-north-seated-conversation")!;
const DEFAULT_SPAWN = { x: -61.56, z: 144.46, yaw: -0.35009 };
const WINTER_SUNSET_HOUR = 16.161204178537155;
const CANONICAL_VIEW = { x: -70, z: 130, yaw: 2.93 };

function signedAngleFrom(view: { x: number; z: number; yaw: number }, point: { x: number; z: number }): number {
  const forwardX = -Math.sin(view.yaw);
  const forwardZ = -Math.cos(view.yaw);
  const dx = point.x - view.x;
  const dz = point.z - view.z;
  return Math.atan2(forwardX * dz - forwardZ * dx, forwardX * dx + forwardZ * dz) * 180 / Math.PI;
}

function expectClearOfAuthoredLawnCirculation(x: number, z: number): void {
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

function productionWinterSystem() {
  const system = createNpcSystem(world, { rng: createSeededRng(1819) });
  const ctx = {
    playerX: DEFAULT_SPAWN.x,
    playerZ: DEFAULT_SPAWN.z,
    clock: { hourOfDay: WINTER_SUNSET_HOUR, season: "winter" as const },
  };
  system.update(0, ctx);
  return { system, ctx };
}

function sittingDetailForwardBoundM(): number {
  const npc: NpcState = {
    id: "sitting-forward-bound-proof",
    kind: "sitter",
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    activity: "sitting",
    phase: 0,
  };
  const object = createNpcObject(npc);
  syncNpcObject(object, npc, 0, 0, 20);
  let forwardBound = -Infinity;
  object.getObjectByName("npc-detail")?.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.computeBoundingBox();
    forwardBound = Math.max(forwardBound, node.geometry.boundingBox?.max.z ?? -Infinity);
  });
  return forwardBound;
}

describe("firstscreen seated-composition correction", () => {
  it("keeps all three centers unchanged, all six member radii exactly 1.20m, and the corrected north positions", () => {
    const expectedCenters = new Map([
      ["lawn-north-seated-conversation", { t: 138, l: -5, x: -58.68498, z: 125.46334 }],
      ["lawn-crossing-seated-conversation", { t: 188, l: 15, x: -59.86430, z: 179.30207 }],
      ["lawn-south-seated-conversation", { t: 265, l: -14, x: -116.70369, z: 238.79396 }],
    ]);
    expect(seatedVignettes.map((vignette) => vignette.id)).toEqual([...expectedCenters.keys()]);
    for (const vignette of seatedVignettes) {
      const expected = expectedCenters.get(vignette.id)!;
      const center = axisCoords(axis, vignette.center[0], vignette.center[1]);
      expect(center.t, `${vignette.id} center t`).toBeCloseTo(expected.t, 8);
      expect(center.l, `${vignette.id} center l`).toBeCloseTo(expected.l, 8);
      expect(vignette.center[0], `${vignette.id} center x`).toBeCloseTo(expected.x, 4);
      expect(vignette.center[1], `${vignette.id} center z`).toBeCloseTo(expected.z, 4);
      expect(vignette.members).toHaveLength(2);
      for (const member of vignette.members) expect(member.offsetRadiusM, `${vignette.id}/${member.role} radius`).toBe(1.2);
    }
    expect(north.members.map((member) => [member.x, member.z])).toEqual([
      [expect.closeTo(-57.58083, 4), expect.closeTo(125.93330, 4)],
      [expect.closeTo(-59.78912, 4), expect.closeTo(124.99338, 4)],
    ]);
  });

  it("keeps all six members collision-free, terrain-grounded, outside terrace hazard bands, and clear of circulation", () => {
    for (const vignette of seatedVignettes) {
      for (const member of vignette.members) {
        const label = `${vignette.id}/${member.role}`;
        const coords = axisCoords(axis, member.x, member.z);
        for (const terraceT of LAWN_TERRACE_EDGE_TS) {
          expect(Math.abs(coords.t - terraceT), `${label} terrace t${terraceT}`).toBeGreaterThan(2.8);
        }
        const groundY = sampleNpcGround(collision, member.x, member.z);
        expect(groundY, `${label} ground`).toBeCloseTo(terrain.sampleHeight(member.x, member.z), 5);
        expect(collision.resolveCapsule(member.x, member.z, 0.62, groundY + 0.03, groundY + 1.95), label).toHaveLength(0);
        expectClearOfAuthoredLawnCirculation(member.x, member.z);
      }
    }
  });

  it("sets member-center spacing exactly 2.40m inside the existing envelope with deterministic toe-tip clearance", () => {
    const sittingForwardBound = sittingDetailForwardBoundM();
    expect(sittingForwardBound).toBeCloseTo(0.898743, 5);
    for (const vignette of seatedVignettes) {
      const separation = Math.hypot(vignette.members[0]!.x - vignette.members[1]!.x, vignette.members[0]!.z - vignette.members[1]!.z);
      expect(separation, `${vignette.id} exact spacing`).toBeCloseTo(2.4, 8);
      expect(separation, `${vignette.id} spacing envelope lower`).toBeGreaterThanOrEqual(1.4);
      expect(separation, `${vignette.id} spacing envelope upper`).toBeLessThanOrEqual(2.4 + 1e-9);
      expect(separation, `${vignette.id} capsule overlap`).toBeGreaterThan(1.24);
      expect(separation - 2 * sittingForwardBound, `${vignette.id} opposite toe-tip clearance`).toBeCloseTo(0.602513, 5);
      for (const member of vignette.members) {
        const expectedHeading = Math.atan2(vignette.center[0] - member.x, vignette.center[1] - member.z);
        expect(member.heading, `${vignette.id}/${member.role} faces center`).toBeCloseTo(expectedHeading, 8);
      }
    }
  });

  it("puts both north members in the exact default winter firstscreen walking-scale forward cone", () => {
    for (const member of north.members) {
      const distance = Math.hypot(member.x - DEFAULT_SPAWN.x, member.z - DEFAULT_SPAWN.z);
      const angle = signedAngleFrom(DEFAULT_SPAWN, member);
      expect(distance, `${member.role} distance`).toBeGreaterThanOrEqual(8);
      expect(distance, `${member.role} distance`).toBeLessThanOrEqual(45);
      expect(Math.abs(angle), `${member.role} bearing`).toBeLessThanOrEqual(35);
      expect(angle, `${member.role} remains left of the avatar centerline`).toBeLessThan(0);
    }
  });

  it("keeps the exact production-world initial winter class-rush census unchanged", () => {
    const { system } = productionWinterSystem();
    const counts = new Map<NpcKind, number>();
    for (const npc of system.npcs) counts.set(npc.kind, (counts.get(npc.kind) ?? 0) + 1);
    expect(counts.get("walker") ?? 0).toBe(50);
    expect(counts.get("sitter") ?? 0).toBe(6);
    expect(counts.get("singer") ?? 0).toBe(3);
    expect(counts.get("shuttle") ?? 0).toBe(1);
    expect(counts.get("frisbee") ?? 0).toBe(0);
    expect(counts.get("jogger") ?? 0).toBe(0);
    expect(system.npcs).toHaveLength(60);
    expect(system.npcs.map((npc) => npc.id)).toEqual(Array.from({ length: 60 }, (_, index) => `npc-${index}`));
  });

  it("preserves canonical Lawn foreground setback and north-pair angular separation", () => {
    const { system } = productionWinterSystem();
    const sitters = system.npcs.filter((npc) => npc.kind === "sitter");
    const nearest = Math.min(...sitters.map((npc) => Math.hypot(npc.x - CANONICAL_VIEW.x, npc.z - CANONICAL_VIEW.z)));
    expect(nearest).toBeGreaterThanOrEqual(5);
    const northPair = north.members.map((member) => ({ x: member.x, z: member.z }));
    expect(Math.abs(signedAngleFrom(CANONICAL_VIEW, northPair[0]!) - signedAngleFrom(CANONICAL_VIEW, northPair[1]!))).toBeGreaterThanOrEqual(4);
  });

  it("keeps static identities stable through the 350s no-churn simulation", () => {
    const { system, ctx } = productionWinterSystem();
    const before = system.npcs.filter((npc) => npc.kind === "sitter" || npc.kind === "singer").map((npc) => npc.id);
    for (let frame = 0; frame < 350; frame += 1) system.update(1, ctx);
    const after = system.npcs.filter((npc) => npc.kind === "sitter" || npc.kind === "singer").map((npc) => npc.id);
    expect(after).toEqual(before);
  });
});

describe("unchanged deterministic NPC asset census", () => {
  const activities: Record<NpcKind, NpcActivity> = {
    walker: "walking",
    sitter: "sitting",
    frisbee: "playing",
    singer: "singing",
    shuttle: "driving",
    jogger: "jogging",
  };

  function sample(kind: NpcKind, serial: number): NpcState {
    return {
      id: `npc-${serial}`,
      kind,
      x: 0,
      z: 0,
      heading: 0,
      speed: kind === "jogger" ? 3.1 : kind === "shuttle" ? 7.5 : 1.5,
      activity: activities[kind],
      phase: 0,
    };
  }

  function triangleCount(object: THREE.Object3D, visibleOnly: boolean): number {
    let triangles = 0;
    const visit = (node: THREE.Object3D, parentVisible: boolean) => {
      const visible = parentVisible && node.visible;
      if (!visibleOnly || visible) {
        if (node instanceof THREE.Mesh) {
          const position = node.geometry.getAttribute("position");
          triangles += node.geometry.index ? node.geometry.index.count / 3 : position.count / 3;
        }
      }
      for (const child of node.children) visit(child, visible);
    };
    visit(object, true);
    return triangles;
  }

  it("locks exact per-kind geometry triangles, zero textures, and shared-cache census", () => {
    let serial = 0;
    const perKind: Partial<Record<NpcKind, { allocated: number; detail: number; silhouette: number }>> = {};
    for (const kind of ["walker", "sitter", "frisbee", "singer", "jogger", "shuttle"] as const) {
      const npc = sample(kind, 0);
      const object = createNpcObject(npc);
      syncNpcObject(object, npc, 0, 0, 20);
      const detail = triangleCount(object, true);
      const allocated = triangleCount(object, false);
      syncNpcObject(object, npc, 0, 0, 60);
      const silhouette = triangleCount(object, true);
      perKind[kind] = { allocated, detail, silhouette };
    }
    expect(perKind).toEqual({
      walker: { allocated: 337, detail: 249, silhouette: 88 },
      sitter: { allocated: 361, detail: 249, silhouette: 112 },
      frisbee: { allocated: 337, detail: 249, silhouette: 88 },
      singer: { allocated: 337, detail: 249, silhouette: 88 },
      jogger: { allocated: 337, detail: 249, silhouette: 88 },
      shuttle: { allocated: 24, detail: 24, silhouette: 24 },
    });

    // Warm the same bounded shared-cache census measured by the production cost
    // script: twenty walkers, six sitters, two frisbee players, five standing
    // members, four joggers, and one shuttle. No texture is used by any NPC.
    const counts: Partial<Record<NpcKind, number>> = { walker: 20, sitter: 6, frisbee: 2, singer: 5, jogger: 4, shuttle: 1 };
    serial = 0;
    for (const [kind, count] of Object.entries(counts) as [NpcKind, number][]) {
      for (let index = 0; index < count; index += 1) {
        const npc = sample(kind, serial++);
        const object = createNpcObject(npc);
        if (kind === "walker" || kind === "jogger") {
          for (let phase = 0; phase <= 12; phase += 0.19) {
            npc.phase = phase;
            syncNpcObject(object, npc, phase / 60, 0, 20);
          }
        }
        syncNpcObject(object, npc, 0, 0, 20);
        let textures = 0;
        object.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            textures += Object.values(material).filter((value) => value instanceof THREE.Texture).length;
          }
        });
        expect(textures).toBe(0);
      }
    }
    expect(npcVisualAssetStats()).toEqual({
      detailGeometries: 76,
      silhouetteGeometries: 21,
      strideFrames: 4,
      estimatedAttributeBytes: 2276424,
      dressMetadataBytes: 28510,
    });
  });
});
