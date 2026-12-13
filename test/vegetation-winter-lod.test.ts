import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import {
  buildVegetation,
  buildWinterBranchSkeleton,
  buildWinterWoodGeometry,
  CANOPY_ARCHETYPES,
  planTreeRender,
  WINTER_LOD_HYSTERESIS_METERS,
  WINTER_LOD_MID_DISTANCE_METERS,
  WINTER_LOD_NEAR_DISTANCE_METERS,
} from "../src/game/world/vegetation";
import { hashString, mulberry32 } from "../src/game/world/geo";
import { treePlacement } from "../src/game/world/tree-evidence";
import { CANOPY_TRIANGLE_COUNTS } from "../src/game/world/vegetation-leaf-geometry";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function treeTestWorld(count = 1): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -260, minZ: -260, maxX: 260, maxZ: 260 };
  for (let i = 0; i < count; i += 1) {
    world.points.push({ id: `winter-lod-tree-${i}`, position: [10 + i * 5, 10], kind: "tree" });
  }
  return world;
}

function instancedMeshes(group: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name.startsWith(prefix)) meshes.push(object);
  });
  return meshes;
}

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function attributeBytes(geometry: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
  if (geometry.index) bytes += geometry.index.array.byteLength;
  return bytes;
}

function visibleTreeCost(group: THREE.Group): { visibleObjects: number; triangles: number; shadowCasters: number } {
  const cost = { visibleObjects: 0, triangles: 0, shadowCasters: 0 };
  group.traverse((object) => {
    if (!object.visible || !(object instanceof THREE.InstancedMesh) || !object.name.startsWith("tree-")) return;
    cost.visibleObjects += 1;
    cost.triangles += geometryTriangles(object.geometry) * Math.max(0, object.count);
    if (object.castShadow) cost.shadowCasters += 1;
  });
  return cost;
}

function matrixBytes(mesh: THREE.InstancedMesh): string {
  return createHash("sha256").update(Buffer.from(mesh.instanceMatrix.array.buffer)).digest("hex");
}

function order1OrientationMetrics(skeleton: ReturnType<typeof buildWinterBranchSkeleton>): { beyond40Percent: number; maxSpanLength: number } {
  let totalLength = 0;
  let beyond40Length = 0;
  let maxSpanLength = 0;
  for (const segment of skeleton.segments.filter((candidate) => candidate.order === 1)) {
    const dx = segment.end[0]! - segment.start[0]!;
    const dy = segment.end[1]! - segment.start[1]!;
    const dz = segment.end[2]! - segment.start[2]!;
    const length = Math.hypot(dx, dy, dz);
    const degreesFromVertical = (Math.acos(Math.min(1, Math.abs(dy) / length)) * 180) / Math.PI;
    totalLength += length;
    if (degreesFromVertical > 40) beyond40Length += length;
    maxSpanLength = Math.max(maxSpanLength, length);
  }
  return { beyond40Percent: (beyond40Length / totalLength) * 100, maxSpanLength };
}

type WinterTierName = "near" | "mid" | "far";

interface WinterOwnershipEntry {
  tier: WinterTierName;
  x: number;
  z: number;
}

const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const PRODUCTION_FIRSTSCREEN = { x: -61.56, z: 144.46, yaw: -0.35009, boomMeters: 5.4 } as const;
const PRODUCTION_FIRSTSCREEN_CAMERA = (() => {
  const forwardX = -Math.sin(PRODUCTION_FIRSTSCREEN.yaw);
  const forwardZ = -Math.cos(PRODUCTION_FIRSTSCREEN.yaw);
  return {
    x: PRODUCTION_FIRSTSCREEN.x - forwardX * PRODUCTION_FIRSTSCREEN.boomMeters,
    z: PRODUCTION_FIRSTSCREEN.z - forwardZ * PRODUCTION_FIRSTSCREEN.boomMeters,
    forwardX,
    forwardZ,
  };
})();

function activeMatrixBytes(mesh: THREE.InstancedMesh): string {
  return createHash("sha256")
    .update(Buffer.from(mesh.instanceMatrix.array.buffer, 0, mesh.count * 16 * Float32Array.BYTES_PER_ELEMENT))
    .digest("hex");
}

function winterOwnership(group: THREE.Group): {
  entries: WinterOwnershipEntry[];
  counts: Record<WinterTierName, number>;
  activeMatrixHashes: Record<WinterTierName, string[]>;
} {
  const entries: WinterOwnershipEntry[] = [];
  const activeMatrixHashes: Record<WinterTierName, string[]> = { near: [], mid: [], far: [] };
  group.traverse((object) => {
    if (!(object instanceof THREE.InstancedMesh)) return;
    const tier: WinterTierName | null = object.name.startsWith("tree-winter-near-structural-scaffolds-")
      ? "near"
      : object.name.startsWith("tree-winter-mid-structural-scaffolds-")
        ? "mid"
        : object.name.startsWith("tree-branch-scaffolds-")
          ? "far"
          : null;
    if (tier === null) return;
    activeMatrixHashes[tier].push(activeMatrixBytes(object));
    for (let index = 0; index < object.count; index += 1) {
      const offset = index * 16;
      entries.push({
        tier,
        x: object.instanceMatrix.array[offset + 12]!,
        z: object.instanceMatrix.array[offset + 14]!,
      });
    }
  });
  entries.sort((a, b) => a.x - b.x || a.z - b.z || a.tier.localeCompare(b.tier));
  for (const hashes of Object.values(activeMatrixHashes)) hashes.sort();
  return {
    entries,
    counts: {
      near: entries.filter((entry) => entry.tier === "near").length,
      mid: entries.filter((entry) => entry.tier === "mid").length,
      far: entries.filter((entry) => entry.tier === "far").length,
    },
    activeMatrixHashes,
  };
}

function productionFirstscreenConeCensus(entries: readonly WinterOwnershipEntry[]): Record<WinterTierName, number> {
  const census: Record<WinterTierName, number> = { near: 0, mid: 0, far: 0 };
  for (const entry of entries) {
    const dx = entry.x - PRODUCTION_FIRSTSCREEN_CAMERA.x;
    const dz = entry.z - PRODUCTION_FIRSTSCREEN_CAMERA.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 220 || distance === 0) continue;
    const dot = (dx / distance) * PRODUCTION_FIRSTSCREEN_CAMERA.forwardX + (dz / distance) * PRODUCTION_FIRSTSCREEN_CAMERA.forwardZ;
    const cross = (dx / distance) * PRODUCTION_FIRSTSCREEN_CAMERA.forwardZ - (dz / distance) * PRODUCTION_FIRSTSCREEN_CAMERA.forwardX;
    if (Math.abs((Math.atan2(cross, dot) * 180) / Math.PI) <= 40) census[entry.tier] += 1;
  }
  return census;
}

function winterOwnerAt(entries: readonly WinterOwnershipEntry[], x: number, z: number): WinterTierName | null {
  return entries.find((entry) => Math.hypot(entry.x - x, entry.z - z) < 0.001)?.tier ?? null;
}

type WinterChain = ReturnType<typeof buildWinterBranchSkeleton>["chains"][number];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function chainSample(chain: WinterChain, t: number): { point: [number, number, number]; radius: number } {
  const spanCount = chain.points.length - 1;
  const scaled = clamp(t, 0, 1) * spanCount;
  const spanIndex = Math.min(spanCount - 1, Math.floor(scaled));
  const spanT = t >= 1 ? 1 : scaled - spanIndex;
  const a = chain.points[spanIndex]!;
  const b = chain.points[spanIndex + 1]!;
  return {
    point: [
      a[0] + (b[0] - a[0]) * spanT,
      a[1] + (b[1] - a[1]) * spanT,
      a[2] + (b[2] - a[2]) * spanT,
    ],
    radius: chain.radii[spanIndex]! + (chain.radii[spanIndex + 1]! - chain.radii[spanIndex]!) * spanT,
  };
}

function distance3(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
}

function jointAnglesDegrees(chain: WinterChain): number[] {
  const angles: number[] = [];
  for (let index = 1; index < chain.points.length - 1; index += 1) {
    const previous = chain.points[index - 1]!;
    const current = chain.points[index]!;
    const next = chain.points[index + 1]!;
    const incoming = new THREE.Vector3(
      current[0] - previous[0],
      current[1] - previous[1],
      current[2] - previous[2],
    );
    const outgoing = new THREE.Vector3(
      next[0] - current[0],
      next[1] - current[1],
      next[2] - current[2],
    );
    angles.push((incoming.angleTo(outgoing) * 180) / Math.PI);
  }
  return angles;
}

function pilotMatrices() {
  const pilot = { id: "n3465746670", position: [-66.71, 116.93] as [number, number], kind: "tree" as const };
  const plan = planTreeRender(pilot, 0, treePlacement(pilot));
  const yawRng = mulberry32(hashString(`${pilot.id}:yaw`));
  const yaw = yawRng() * Math.PI * 2;
  const trunkEuler = new THREE.Euler((yawRng() - 0.5) * 0.07, yaw, (yawRng() - 0.5) * 0.07);
  const trunkMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(),
    new THREE.Quaternion().setFromEuler(trunkEuler),
    new THREE.Vector3(plan.trunkWidthScale, plan.trunkHeightScale, plan.trunkWidthScale),
  );
  const crownRng = mulberry32(hashString(`${pilot.id}:crown-pose`));
  const euler = new THREE.Euler((crownRng() - 0.5) * 0.025 + plan.canopyLeanX, yaw + plan.canopyYawOffset, (crownRng() - 0.5) * 0.025 + plan.canopyLeanZ);
  const spec = CANOPY_ARCHETYPES[plan.archetype];
  const crownScaleBase = plan.targetCrownRadiusMeters / spec.referenceCrownRadiusMeters;
  const scale = new THREE.Vector3(
    (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyXScale / crownScaleBase),
    plan.targetHeightMeters / 5.6,
    (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyZScale / crownScaleBase),
  );
  const winterMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(),
    new THREE.Quaternion().setFromEuler(euler),
    scale,
  );
  if ((hashString(`${pilot.id}:winter-mirror`) & 1) !== 0) {
    const elements = winterMatrix.elements;
    elements[0] *= -1;
    elements[1] *= -1;
    elements[2] *= -1;
  }
  return { pilot, plan, scale, trunkMatrix, winterMatrix };
}

function embeddedInSharedTrunk(point: readonly number[], winterMatrix: THREE.Matrix4, inverseTrunkMatrix: THREE.Matrix4): boolean {
  const local = new THREE.Vector3(point[0]!, point[1]!, point[2]!).applyMatrix4(winterMatrix).applyMatrix4(inverseTrunkMatrix);
  if (local.y < -0.02 || local.y > 2.32) return false;
  const t = clamp(local.y / 2.3, 0, 1);
  const centerX = 0.065 * t;
  const centerZ = -0.038 * t;
  const meanRadius = 0.345 + (0.14 - 0.345) * t;
  return Math.hypot(local.x - centerX, local.z - centerZ) <= meanRadius * 1.085 + 0.012;
}

describe("winter distance-tiered volumetric bare-branch architecture", () => {
  it("keeps the growing-season scaffold byte hash and exact 18-triangle topology unchanged", () => {
    const vegetation = buildVegetation(treeTestWorld());
    const scaffold = instancedMeshes(vegetation.group, "tree-branch-scaffolds-")[0]!;
    expect(geometryTriangles(scaffold.geometry)).toBe(18);
    const hash = createHash("sha256");
    for (const name of ["position", "normal", "color"]) {
      const attribute = scaffold.geometry.getAttribute(name) as THREE.BufferAttribute;
      hash.update(Buffer.from(attribute.array.buffer));
    }
    expect(hash.digest("hex")).toBe("577edcfea260ba4fda2033d962fb61b20b940a940270eac6449af53f9d688578");
    vegetation.dispose();
  });

  it("builds three shared winter mesh families at the exact reallocated triangle and byte ceilings", () => {
    const nearStructural = buildWinterWoodGeometry("near", "structural");
    const nearTwig = buildWinterWoodGeometry("near", "twig");
    const midStructural = buildWinterWoodGeometry("mid", "structural");
    expect(geometryTriangles(nearStructural)).toBe(860);
    expect(geometryTriangles(nearTwig)).toBe(492);
    expect(geometryTriangles(midStructural)).toBe(288);
    expect(geometryTriangles(nearStructural) - 620).toBeGreaterThanOrEqual(120);
    expect(732 - geometryTriangles(nearTwig)).toBeGreaterThanOrEqual(120);
    expect(geometryTriangles(nearStructural) + geometryTriangles(nearTwig)).toBeLessThanOrEqual(1352);
    expect(attributeBytes(nearStructural) + attributeBytes(nearTwig) + attributeBytes(midStructural)).toBe(68880);
    expect(attributeBytes(nearStructural) + attributeBytes(nearTwig) + attributeBytes(midStructural)).toBeLessThanOrEqual(68880);
    expect(nearStructural.userData.winterLod.primaryCount).toBe(7);
    expect(nearStructural.userData.winterLod.maximumAzimuthGapDegrees).toBeLessThanOrEqual(75);
    expect(nearStructural.userData.winterLod.branchingOrders).toBe(3);
    expect(nearStructural.userData.winterLod.terminalTipCount).toBe(87);
    expect(midStructural.userData.winterLod.terminalTipCount).toBe(23);
    expect(nearStructural.index).not.toBeNull();
    expect(nearTwig.index).not.toBeNull();
    nearStructural.dispose();
    nearTwig.dispose();
    midStructural.dispose();
  });

  it("uses asymmetric connected curved topology with parent-derived radii and no order-four hairlines", () => {
    const skeleton = buildWinterBranchSkeleton("near");
    expect(skeleton.primaryAzimuthsDegrees).toHaveLength(7);
    expect(skeleton.dominantPrimaryCount).toBe(5);
    expect(skeleton.subordinateLeaderCount).toBe(2);
    expect(skeleton.maximumAzimuthGapDegrees).toBeLessThanOrEqual(75);
    expect(skeleton.terminalTips).toHaveLength(87);
    expect(new Set(skeleton.terminalTips.map((tip) => tip.map((value) => value.toFixed(5)).join(","))).size).toBe(skeleton.terminalTips.length);

    const roleCounts = new Map<string, number>();
    for (const chain of skeleton.chains) roleCounts.set(chain.role, (roleCounts.get(chain.role) ?? 0) + 1);
    expect(roleCounts.get("transition")).toBe(1);
    expect(roleCounts.get("scaffold")).toBe(7);
    expect(roleCounts.get("secondary")).toBe(22);
    expect(roleCounts.get("interior")).toBe(17);
    expect(roleCounts.get("twig")).toBe(41);
    expect(roleCounts.get("twigTip") ?? 0).toBe(0);

    const orderCounts = new Map<number, number>();
    for (const segment of skeleton.segments) orderCounts.set(segment.order, (orderCounts.get(segment.order) ?? 0) + 1);
    expect(orderCounts.get(1)).toBe(37);
    expect(orderCounts.get(2)).toBe(92);
    expect(orderCounts.get(3)).toBe(90);
    expect(orderCounts.get(4) ?? 0).toBe(0);

    const chainsById = new Map(skeleton.chains.map((chain) => [chain.id, chain]));
    const order2Plus = skeleton.chains.filter((chain) => chain.order >= 2);
    expect(order2Plus.length).toBeGreaterThan(0);
    for (const chain of order2Plus) {
      expect(chain.parentId).not.toBeNull();
      expect(chain.parentT).not.toBeNull();
      expect(chain.parentRadiusAtAttachment).not.toBeNull();
      const parent = chainsById.get(chain.parentId!)!;
      const attachment = chainSample(parent, chain.parentT!);
      expect(distance3(chain.points[0]!, attachment.point)).toBeLessThanOrEqual(1e-6);
      expect(chain.parentRadiusAtAttachment!).toBeCloseTo(attachment.radius, 10);
      const ratio = chain.radii[0]! / attachment.radius;
      expect(ratio).toBeGreaterThanOrEqual(0.3);
      expect(ratio).toBeLessThanOrEqual(0.750000001);
    }
    for (const chain of skeleton.chains) {
      for (let index = 1; index < chain.radii.length; index += 1) {
        expect(chain.radii[index]!).toBeLessThanOrEqual(chain.radii[index - 1]! + 1e-9);
      }
    }

    for (const chain of skeleton.chains.filter((candidate) => candidate.role === "scaffold" && candidate.dominant)) {
      const angles = jointAnglesDegrees(chain);
      expect(angles.length).toBeGreaterThanOrEqual(3);
      expect(Math.min(...angles)).toBeGreaterThan(1.0);
      expect(angles.reduce((sum, angle) => sum + angle, 0)).toBeGreaterThan(20);
    }
    for (const chain of skeleton.chains.filter((candidate) => candidate.order === 2)) {
      const angles = jointAnglesDegrees(chain);
      expect(Math.min(...angles)).toBeGreaterThan(0.5);
      expect(Math.max(...angles)).toBeLessThan(50);
    }

    const terminalRadii = skeleton.terminalTips.map((tip) => Math.hypot(tip[0], tip[2])).sort((a, b) => a - b);
    const terminalHeights = skeleton.terminalTips.map((tip) => tip[1]).sort((a, b) => a - b);
    const nearestRank = (values: number[], q: number) => values[Math.floor((values.length - 1) * q)]!;
    expect(nearestRank(terminalRadii, 0.9) / 1.9).toBeGreaterThanOrEqual(0.75);
    expect(Math.max(...terminalRadii) / 1.9).toBeGreaterThanOrEqual(0.85);
    expect(Math.max(...terminalRadii) / 1.9).toBeLessThanOrEqual(1.03);
    expect(nearestRank(terminalHeights, 0.9) / 5.6).toBeGreaterThanOrEqual(0.78);
    expect(Math.max(...terminalHeights) / 5.6).toBeGreaterThanOrEqual(0.88);
    expect(Math.max(...terminalHeights) / 5.6).toBeLessThanOrEqual(1.02);
    expect(skeleton.terminalTips.filter((tip) => tip[1] < 0.7 * 5.6).length).toBeGreaterThanOrEqual(40);
    expect(skeleton.terminalTips.filter((tip) => Math.abs(Math.hypot(tip[0], tip[2]) - 1.86) < 0.00000001)).toHaveLength(0);
    expect(skeleton.terminalTips.filter((tip) => Math.abs(tip[1] - 5.48) < 0.00000001)).toHaveLength(0);
    const terminalAzimuths = skeleton.terminalTips
      .map((tip) => ((Math.atan2(tip[2], tip[0]) * 180) / Math.PI + 360) % 360)
      .sort((a, b) => a - b);
    const azimuthGaps = terminalAzimuths.map((azimuth, index) => ((terminalAzimuths[(index + 1) % terminalAzimuths.length]! - azimuth + 360) % 360));
    expect(Math.max(...azimuthGaps)).toBeLessThanOrEqual(45);
    expect(new Set(azimuthGaps.map((gap) => gap.toFixed(3))).size).toBeGreaterThan(20);

    const structural = buildWinterWoodGeometry("near", "structural");
    const positions = structural.getAttribute("position") as THREE.BufferAttribute;
    const normals = structural.getAttribute("normal") as THREE.BufferAttribute;
    const firstFacetNormals = new Set<string>();
    for (let vertex = 0; vertex < 16; vertex += 4) {
      firstFacetNormals.add(`${normals.getX(vertex)},${normals.getY(vertex)},${normals.getZ(vertex)}`);
    }
    expect(firstFacetNormals.size).toBe(4);
    for (let index = 0; index < structural.index!.count; index += 3) {
      const ia = structural.index!.getX(index);
      const ib = structural.index!.getX(index + 1);
      const ic = structural.index!.getX(index + 2);
      const a = new THREE.Vector3(positions.getX(ia), positions.getY(ia), positions.getZ(ia));
      const b = new THREE.Vector3(positions.getX(ib), positions.getY(ib), positions.getZ(ib));
      const c = new THREE.Vector3(positions.getX(ic), positions.getY(ic), positions.getZ(ic));
      expect(b.clone().sub(a).cross(c.clone().sub(a)).length()).toBeGreaterThan(0.0000001);
    }
    structural.dispose();
  });

  it("carries at least fifteen percent of order-one wood beyond forty degrees from vertical in both winter tiers", () => {
    for (const tier of ["near", "mid"] as const) {
      const metrics = order1OrientationMetrics(buildWinterBranchSkeleton(tier));
      expect(metrics.beyond40Percent).toBeGreaterThanOrEqual(15);
      expect(metrics.maxSpanLength).toBeLessThanOrEqual(1.6);
    }
  });

  it("keeps the mid tier on the same curved scaffold architecture inside exactly 48 structural spans", () => {
    const skeleton = buildWinterBranchSkeleton("mid");
    expect(skeleton.segments).toHaveLength(48);
    expect(skeleton.chains).toHaveLength(24);
    expect(skeleton.terminalTips).toHaveLength(23);
    expect(skeleton.segments.filter((segment) => segment.order === 1)).toHaveLength(16);
    expect(skeleton.segments.filter((segment) => segment.order === 2)).toHaveLength(16);
    expect(skeleton.segments.filter((segment) => segment.order === 3)).toHaveLength(16);
    expect(skeleton.segments.filter((segment) => segment.order === 4)).toHaveLength(0);
    expect(skeleton.segments.every((segment) => segment.component === "structural")).toBe(true);
    expect(skeleton.chains.filter((chain) => chain.role === "transition")).toHaveLength(1);
    expect(skeleton.chains.filter((chain) => chain.role === "scaffold")).toHaveLength(7);
    expect(skeleton.chains.filter((chain) => chain.role === "secondary")).toHaveLength(8);
    expect(skeleton.chains.filter((chain) => chain.role === "interior")).toHaveLength(8);
    expect(skeleton.chains.filter((chain) => chain.order === 2 && chain.parentId?.startsWith("scaffold-"))).toHaveLength(8);
    expect(skeleton.chains.filter((chain) => chain.order === 3 && chain.parentId?.startsWith("carrier-"))).toHaveLength(8);
    expect(skeleton.chains.filter((chain) => chain.order >= 2 && chain.points.length === 3)).toHaveLength(16);

    const chainsById = new Map(skeleton.chains.map((chain) => [chain.id, chain]));
    for (const chain of skeleton.chains.filter((candidate) => candidate.order >= 2)) {
      const parent = chainsById.get(chain.parentId!)!;
      const attachment = chainSample(parent, chain.parentT!);
      expect(distance3(chain.points[0]!, attachment.point)).toBeLessThanOrEqual(1e-6);
      expect(chain.parentRadiusAtAttachment!).toBeCloseTo(attachment.radius, 10);
      const ratio = chain.radii[0]! / attachment.radius;
      expect(ratio).toBeGreaterThanOrEqual(0.3);
      expect(ratio).toBeLessThanOrEqual(0.750000001);
    }
    for (const chain of skeleton.chains) {
      for (let index = 1; index < chain.radii.length; index += 1) {
        expect(chain.radii[index]!).toBeLessThanOrEqual(chain.radii[index - 1]! + 1e-9);
      }
    }
    const carriers = skeleton.chains.filter((chain) => chain.order === 2);
    const forks = skeleton.chains.filter((chain) => chain.order === 3);
    for (const carrier of carriers) {
      const ownedForks = forks.filter((chain) => chain.parentId === carrier.id);
      expect(ownedForks).toHaveLength(1);
      expect(ownedForks[0]!.parentT!).toBeGreaterThanOrEqual(0.58);
      expect(ownedForks[0]!.parentT!).toBeLessThanOrEqual(0.82);
    }
    expect(new Set(forks.map((chain) => chain.parentT!.toFixed(6))).size).toBe(8);
    expect(skeleton.chains.some((chain) => chain.order === 3 && skeleton.chains.some((child) => child.parentId === chain.id))).toBe(false);

    for (const chain of skeleton.chains.filter((candidate) => candidate.role === "scaffold" && candidate.dominant)) {
      const angles = jointAnglesDegrees(chain);
      expect(angles.length).toBeGreaterThanOrEqual(1);
      expect(angles.length).toBeLessThanOrEqual(3);
      // The mid budget is deliberately unevenly allocated: the tall central
      // limb receives the most sampled joints, the next-longest low limb gets
      // an intermediate allocation, and shorter dominants retain one strong
      // distal-flattening bend rather than a root-only kink.
      expect(Math.min(...angles)).toBeGreaterThan(2);
      expect(Math.max(...angles)).toBeLessThan(40);
    }

    const geometry = buildWinterWoodGeometry("mid", "structural");
    expect(geometryTriangles(geometry)).toBe(288);
    expect(geometry.userData.winterLod.terminalOwnership).toBe("coarse structural terminal prisms");
    geometry.dispose();
  });

  it("proves pilot post-instance diameter continuity and shared-bole embedding in physical meters", () => {
    const { plan, scale, trunkMatrix, winterMatrix } = pilotMatrices();
    expect(scale.x).toBeCloseTo(4.403885835640917, 6);
    expect(scale.z).toBeCloseTo(3.5645352169906626, 6);
    expect(plan.targetHeightMeters).toBeCloseTo(20.35, 5);

    const skeleton = buildWinterBranchSkeleton("near");
    const transition = skeleton.chains.find((chain) => chain.role === "transition")!;
    const transitionStartMinor = transition.radii[0]! * 2 * Math.min(scale.x, scale.z);
    const transitionStartMajor = transition.radii[0]! * 2 * Math.max(scale.x, scale.z);
    const transitionEndMinor = transition.radii[transition.radii.length - 1]! * 2 * Math.min(scale.x, scale.z);
    const transitionEndMajor = transition.radii[transition.radii.length - 1]! * 2 * Math.max(scale.x, scale.z);
    expect(transitionStartMinor).toBeCloseTo(0.47765, 5);
    expect(transitionStartMajor).toBeCloseTo(0.59012, 5);
    expect(transitionEndMinor).toBeCloseTo(0.29229, 5);
    expect(transitionEndMajor).toBeCloseTo(0.36112, 5);

    const inverseTrunk = trunkMatrix.clone().invert();
    let embeddedSamples = 0;
    for (let sample = 0; sample <= 40; sample += 1) {
      const at = chainSample(transition, sample / 40);
      if (embeddedInSharedTrunk(at.point, winterMatrix, inverseTrunk)) embeddedSamples += 1;
    }
    expect(embeddedSamples).toBeGreaterThanOrEqual(30);

    const scaffolds = skeleton.chains.filter((chain) => chain.role === "scaffold");
    const embeddedScaffoldRoots = scaffolds.filter((chain) => embeddedInSharedTrunk(chain.points[0]!, winterMatrix, inverseTrunk));
    expect(embeddedScaffoldRoots).toHaveLength(5);
    const minorDiameters = scaffolds.map((chain) => chain.radii[0]! * 2 * Math.min(scale.x, scale.z));
    const majorDiameters = scaffolds.map((chain) => chain.radii[0]! * 2 * Math.max(scale.x, scale.z));
    expect(Math.min(...minorDiameters)).toBeCloseTo(0.13445426838488778, 8);
    expect(Math.max(...minorDiameters)).toBeCloseTo(0.23211112681773757, 8);
    expect(Math.min(...majorDiameters)).toBeCloseTo(0.16611457372037539, 8);
    expect(Math.max(...majorDiameters)).toBeCloseTo(0.2867669531822625, 8);
    for (const chain of scaffolds) {
      const parentRadius = chain.parentRadiusAtAttachment!;
      const ratio = chain.radii[0]! / parentRadius;
      expect(ratio).toBeGreaterThanOrEqual(0.42);
      expect(ratio).toBeLessThanOrEqual(0.62);
      expect(chain.radii[0]!).toBeLessThan(parentRadius);
    }
  });

  it("makes cold-boot winter activation census identical to view-before-activation at the production default camera", () => {
    const activationFirst = buildVegetation(productionWorld);
    activationFirst.setSeason("winter");
    activationFirst.updateView(PRODUCTION_FIRSTSCREEN_CAMERA.x, PRODUCTION_FIRSTSCREEN_CAMERA.z);
    const activationFirstOwnership = winterOwnership(activationFirst.group);

    const viewFirst = buildVegetation(productionWorld);
    viewFirst.updateView(PRODUCTION_FIRSTSCREEN_CAMERA.x, PRODUCTION_FIRSTSCREEN_CAMERA.z);
    viewFirst.setSeason("winter");
    const viewFirstOwnership = winterOwnership(viewFirst.group);

    expect(activationFirstOwnership.entries).toEqual(viewFirstOwnership.entries);
    expect(activationFirstOwnership.counts).toEqual(viewFirstOwnership.counts);
    expect(activationFirstOwnership.activeMatrixHashes).toEqual(viewFirstOwnership.activeMatrixHashes);
    expect(productionFirstscreenConeCensus(activationFirstOwnership.entries)).toEqual({ near: 5, mid: 19, far: 19 });
    expect(productionFirstscreenConeCensus(viewFirstOwnership.entries)).toEqual({ near: 5, mid: 19, far: 19 });

    for (const treeId of ["n3465746670", "n3465656984"]) {
      const tree = productionWorld.points.find((point) => point.id === treeId)!;
      const placement = treePlacement(tree);
      expect(Math.hypot(placement.x - PRODUCTION_FIRSTSCREEN_CAMERA.x, placement.z - PRODUCTION_FIRSTSCREEN_CAMERA.z)).toBeLessThan(WINTER_LOD_NEAR_DISTANCE_METERS);
      expect(winterOwnerAt(activationFirstOwnership.entries, placement.x, placement.z)).toBe("near");
      expect(winterOwnerAt(viewFirstOwnership.entries, placement.x, placement.z)).toBe("near");
    }

    activationFirst.dispose();
    viewFirst.dispose();
  });

  it("applies hysteresis only after a legitimate cold-boot camera evaluation", () => {
    const vegetation = buildVegetation(treeTestWorld());
    const nearStructural = instancedMeshes(vegetation.group, "tree-winter-near-structural-scaffolds-")[0]!;
    const nearTwig = instancedMeshes(vegetation.group, "tree-winter-near-twig-scaffolds-")[0]!;
    const midStructural = instancedMeshes(vegetation.group, "tree-winter-mid-structural-scaffolds-")[0]!;
    const scaffold = instancedMeshes(vegetation.group, "tree-branch-scaffolds-")[0]!;

    vegetation.setSeason("winter");
    vegetation.updateView(0, 0);
    expect(nearStructural.count).toBe(1);
    expect(nearTwig.count).toBe(1);
    expect(midStructural.count).toBe(0);

    vegetation.updateView(60, 10);
    expect(nearStructural.count).toBe(1);
    expect(midStructural.count).toBe(0);
    vegetation.updateView(80, 10);
    expect(nearStructural.count).toBe(0);
    expect(midStructural.count).toBe(1);
    vegetation.updateView(45, 10);
    expect(nearStructural.count).toBe(0);
    expect(midStructural.count).toBe(1);
    vegetation.updateView(20, 10);
    expect(nearStructural.count).toBe(1);
    expect(midStructural.count).toBe(0);
    vegetation.updateView(220, 10);
    expect(nearStructural.count).toBe(0);
    expect(midStructural.count).toBe(0);
    expect(scaffold.count).toBe(1);
    vegetation.dispose();
  });

  it("swaps winter tiers atomically with hysteresis and restores the exact nonwinter instance census", () => {
    const vegetation = buildVegetation(treeTestWorld());
    const scaffold = instancedMeshes(vegetation.group, "tree-branch-scaffolds-")[0]!;
    const nearStructural = instancedMeshes(vegetation.group, "tree-winter-near-structural-scaffolds-")[0]!;
    const nearTwig = instancedMeshes(vegetation.group, "tree-winter-near-twig-scaffolds-")[0]!;
    const midStructural = instancedMeshes(vegetation.group, "tree-winter-mid-structural-scaffolds-")[0]!;
    const detailedCanopies = instancedMeshes(vegetation.group, "tree-canopies-");

    vegetation.setSeason("summer");
    vegetation.updateView(0, 0);
    const summerCost = visibleTreeCost(vegetation.group);
    const summerMatrixHash = matrixBytes(scaffold);
    expect(scaffold.visible).toBe(true);
    expect(nearStructural.visible).toBe(false);
    expect(nearTwig.visible).toBe(false);
    expect(midStructural.visible).toBe(false);
    expect(detailedCanopies.some((mesh) => mesh.visible)).toBe(true);
    expect(summerCost.triangles).toBe(16 + 18 + CANOPY_TRIANGLE_COUNTS.high);

    vegetation.setSeason("winter");
    vegetation.updateView(0, 0);
    expect(nearStructural.visible).toBe(true);
    expect(nearTwig.visible).toBe(true);
    expect(nearStructural.count).toBe(1);
    expect(nearTwig.count).toBe(1);
    expect(midStructural.count).toBe(0);
    expect(scaffold.count).toBe(0);
    expect(scaffold.visible).toBe(false);
    expect(detailedCanopies.every((mesh) => !mesh.visible)).toBe(true);

    vegetation.updateView(60, 10);
    expect(nearStructural.count).toBe(1);
    expect(midStructural.count).toBe(0);
    vegetation.updateView(80, 10);
    expect(nearStructural.count).toBe(0);
    expect(nearTwig.count).toBe(0);
    expect(midStructural.count).toBe(1);
    expect(midStructural.visible).toBe(true);
    vegetation.updateView(220, 10);
    expect(midStructural.count).toBe(0);
    expect(scaffold.count).toBe(1);
    expect(scaffold.visible).toBe(true);
    expect(WINTER_LOD_NEAR_DISTANCE_METERS).toBe(42);
    expect(WINTER_LOD_MID_DISTANCE_METERS).toBe(150);
    expect(WINTER_LOD_HYSTERESIS_METERS).toBe(12);

    vegetation.setSeason("autumn");
    const autumnCost = visibleTreeCost(vegetation.group);
    expect(autumnCost).toEqual(summerCost);
    expect(matrixBytes(scaffold)).toBe(summerMatrixHash);
    vegetation.dispose();
  });
});
