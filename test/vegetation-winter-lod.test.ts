import { createHash } from "node:crypto";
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

  it("builds three shared volumetric winter geometries within the 64KiB canonical memory ceiling", () => {
    const nearStructural = buildWinterWoodGeometry("near", "structural");
    const nearTwig = buildWinterWoodGeometry("near", "twig");
    const midStructural = buildWinterWoodGeometry("mid", "structural");
    expect(geometryTriangles(nearStructural)).toBe(620);
    expect(geometryTriangles(nearTwig)).toBe(732);
    expect(geometryTriangles(midStructural)).toBe(192);
    expect(attributeBytes(nearStructural) + attributeBytes(nearTwig) + attributeBytes(midStructural)).toBe(64848);
    expect(attributeBytes(nearStructural) + attributeBytes(nearTwig) + attributeBytes(midStructural)).toBeLessThanOrEqual(64 * 1024);
    expect(nearStructural.userData.winterLod.primaryCount).toBe(8);
    expect(nearStructural.userData.winterLod.maximumAzimuthGapDegrees).toBeLessThanOrEqual(75);
    expect(nearTwig.userData.winterLod.terminalTipCount).toBe(98);
    expect(midStructural.userData.winterLod.terminalTipCount).toBe(16);
    expect(nearStructural.index).not.toBeNull();
    expect(nearTwig.index).not.toBeNull();
    nearStructural.dispose();
    nearTwig.dispose();
    midStructural.dispose();
  });

  it("uses connected curved four-order topology and faceted non-planar prism cross sections", () => {
    const skeleton = buildWinterBranchSkeleton("near");
    expect(skeleton.primaryAzimuthsDegrees).toHaveLength(8);
    expect(skeleton.maximumAzimuthGapDegrees).toBeLessThanOrEqual(75);
    expect(skeleton.terminalTips).toHaveLength(98);
    expect(new Set(skeleton.terminalTips.map((tip) => tip.map((value) => value.toFixed(5)).join(","))).size).toBe(skeleton.terminalTips.length);

    const primaryChains = skeleton.segments.filter((segment) => segment.order === 1);
    expect(primaryChains).toHaveLength(24);
    for (let primary = 0; primary < 8; primary += 1) {
      const chain = primaryChains.filter((segment) => segment.primaryIndex === primary);
      expect(chain).toHaveLength(3);
      for (let index = 0; index < 2; index += 1) {
        const a = chain[index]!;
        const b = chain[index + 1]!;
        expect(Math.hypot(a.end[0] - b.start[0], a.end[1] - b.start[1], a.end[2] - b.start[2])).toBeLessThan(0.00001);
        const incoming = new THREE.Vector3(a.end[0] - a.start[0], a.end[1] - a.start[1], a.end[2] - a.start[2]);
        const outgoing = new THREE.Vector3(b.end[0] - b.start[0], b.end[1] - b.start[1], b.end[2] - b.start[2]);
        const kinkDegrees = (incoming.angleTo(outgoing) * 180) / Math.PI;
        expect(kinkDegrees).toBeGreaterThan(3);
        expect(kinkDegrees).toBeLessThan(55);
      }
    }



    const orderCounts = new Map<number, number>();
    for (const segment of skeleton.segments) orderCounts.set(segment.order, (orderCounts.get(segment.order) ?? 0) + 1);
    expect(orderCounts.get(1)).toBe(24);
    expect(orderCounts.get(2)).toBe(74);
    expect(orderCounts.get(3)).toBe(74);
    expect(orderCounts.get(4)).toBe(48);
    for (let primary = 0; primary < 8; primary += 1) {
      expect(skeleton.segments.filter((segment) => segment.order === 4 && segment.primaryIndex === primary)).toHaveLength(6);
    }
    const orderFourStarts = skeleton.segments.filter((segment) => segment.order === 4).map((segment) => segment.start[1]);
    expect(Math.min(...orderFourStarts)).toBeLessThan(3.1);
    expect(Math.max(...orderFourStarts)).toBeGreaterThan(5.0);

    const terminalRadii = skeleton.terminalTips.map((tip) => Math.hypot(tip[0], tip[2])).sort((a, b) => a - b);
    const terminalHeights = skeleton.terminalTips.map((tip) => tip[1]).sort((a, b) => a - b);
    const nearestRank = (values: number[], q: number) => values[Math.floor((values.length - 1) * q)]!;
    expect(nearestRank(terminalRadii, 0.9) / 1.9).toBeGreaterThanOrEqual(0.85);
    expect(nearestRank(terminalRadii, 0.9) / 1.9).toBeLessThanOrEqual(1.0);
    expect(Math.max(...terminalRadii) / 1.9).toBeLessThanOrEqual(1.03);
    expect(nearestRank(terminalHeights, 0.9) / 5.6).toBeGreaterThanOrEqual(0.88);
    expect(nearestRank(terminalHeights, 0.9) / 5.6).toBeLessThanOrEqual(1.0);
    expect(Math.max(...terminalHeights) / 5.6).toBeLessThanOrEqual(1.02);
    expect(skeleton.terminalTips.filter((tip) => tip[1] < 0.7 * 5.6)).toHaveLength(24);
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
    // The first lower-primary member is four-sided: sixteen duplicated rim
    // vertices produce crisp facets. Its normals must span at least four
    // directions, so the member cannot read as one ribbon/cardboard face.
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


  it("keeps mid-tier distal structure inside one exact 32-segment structural mesh", () => {
    const skeleton = buildWinterBranchSkeleton("mid");
    expect(skeleton.segments).toHaveLength(32);
    expect(skeleton.terminalTips).toHaveLength(16);
    expect(skeleton.segments.filter((segment) => segment.order === 1)).toHaveLength(16);
    expect(skeleton.segments.filter((segment) => segment.order === 2)).toHaveLength(8);
    expect(skeleton.segments.filter((segment) => segment.order === 3 && segment.component === "structural")).toHaveLength(8);
    expect(skeleton.segments.every((segment) => segment.component === "structural")).toBe(true);
    for (let primary = 0; primary < 8; primary += 1) {
      const chain = skeleton.segments.filter((segment) => segment.order === 1 && segment.primaryIndex === primary);
      expect(chain).toHaveLength(2);
      expect(Math.hypot(chain[0]!.end[0] - chain[1]!.start[0], chain[0]!.end[1] - chain[1]!.start[1], chain[0]!.end[2] - chain[1]!.start[2])).toBeLessThan(0.00001);
      expect(skeleton.segments.some((segment) => segment.order === 3 && segment.primaryIndex === primary)).toBe(true);
    }
    const geometry = buildWinterWoodGeometry("mid", "structural");
    expect(geometryTriangles(geometry)).toBe(192);
    expect(geometry.userData.winterLod.terminalOwnership).toBe("coarse structural terminal prisms");
    geometry.dispose();
  });

  it("proves exact pilot post-instance physical diameter units for roots, distal wood, and twig tips", () => {
    const pilot = { id: "n3465746670", position: [-66.71, 116.93] as [number, number], kind: "tree" as const };
    const plan = planTreeRender(pilot, 0, treePlacement(pilot));
    const spec = CANOPY_ARCHETYPES[plan.archetype];
    const crownScaleBase = plan.targetCrownRadiusMeters / spec.referenceCrownRadiusMeters;
    const scaleX = (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyXScale / crownScaleBase);
    const scaleZ = (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyZScale / crownScaleBase);
    expect(scaleX).toBeCloseTo(4.403885835640917, 6);
    expect(scaleZ).toBeCloseTo(3.5645352169906626, 6);
    const diameterMinor = (radius: number) => radius * 2 * Math.min(scaleX, scaleZ);
    const diameterMajor = (radius: number) => radius * 2 * Math.max(scaleX, scaleZ);
    const segments = buildWinterBranchSkeleton("near").segments;
    const lowerRoots = segments.filter((segment) => segment.order === 1 && segment.radialSides === 4);
    const primaryTips = segments.filter((segment) => segment.order === 1 && segment.radialSides === 3);
    const secondaries = segments.filter((segment) => segment.order === 2);
    const twigs = segments.filter((segment) => segment.order === 3);

    const lowerRootDiameters = [...new Set(lowerRoots.map((segment) => segment.primaryIndex))].map((primary) => {
      const chain = lowerRoots.filter((segment) => segment.primaryIndex === primary);
      return Math.max(...chain.map((segment) => segment.radiusStart));
    });
    const minor = (radii: number[]) => radii.map(diameterMinor);
    const major = (radii: number[]) => radii.map(diameterMajor);
    const lowerRootMinor = minor(lowerRootDiameters);
    const lowerRootMajor = major(lowerRootDiameters);
    const primaryTipRadii = primaryTips.map((segment) => segment.radiusEnd);
    const primaryTipMinor = minor(primaryTipRadii);
    const primaryTipMajor = major(primaryTipRadii);
    const secondaryRadii = secondaries.flatMap((segment) => [segment.radiusStart, segment.radiusEnd]);
    const secondaryMinor = minor(secondaryRadii);
    const secondaryMajor = major(secondaryRadii);
    const twigRootRadii = twigs.map((segment) => segment.radiusStart);
    const twigTipRadii = twigs.map((segment) => segment.radiusEnd);
    const twigRootMinor = minor(twigRootRadii);
    const twigRootMajor = major(twigRootRadii);
    const twigTipMinor = minor(twigTipRadii);
    const twigTipMajor = major(twigTipRadii);

    // Structural radii include the deliberate 1.18 mature-crown calibration;
    // fine order-3/4 twig radii are intentionally unchanged. Elliptical
    // instance scaling means every cross-section has a minor and
    // major horizontal diameter. These are exact post-instance measurements,
    // not normalized skeleton radii or legacy planar ribbon half-widths.
    expect(Math.min(...lowerRootMinor)).toBeCloseTo(0.1453645977770528, 8);
    expect(Math.max(...lowerRootMinor)).toBeCloseTo(0.16959203073989493, 8);
    expect(Math.min(...lowerRootMajor)).toBeCloseTo(0.1795939874861051, 8);
    expect(Math.max(...lowerRootMajor)).toBeCloseTo(0.2095263187337893, 8);
    expect(Math.min(...primaryTipMinor)).toBeCloseTo(0.04651667128865689, 8);
    expect(Math.max(...primaryTipMinor)).toBeCloseTo(0.05426944983676638, 8);
    expect(Math.min(...primaryTipMajor)).toBeCloseTo(0.057470075995553635, 8);
    expect(Math.max(...primaryTipMajor)).toBeCloseTo(0.06704842199481258, 8);
    expect(Math.max(...secondaryMajor)).toBeCloseTo(0.07123894836948837, 8);
    expect(Math.min(...secondaryMinor)).toBeCloseTo(0.013344470075933451, 8);
    expect(Math.max(...twigRootMinor)).toBeCloseTo(0.01639686199815705, 8);
    expect(Math.max(...twigRootMajor)).toBeCloseTo(0.02025787484394822, 8);
    expect(Math.max(...twigTipMinor)).toBeCloseTo(0.005346802825485994, 8);
    expect(Math.max(...twigTipMajor)).toBeCloseTo(0.006605828753461376, 8);
    expect(Math.max(...twigRootMajor)).toBeLessThan(0.025);
    expect(Math.max(...twigTipMajor)).toBeLessThan(0.01);
    const fourthOrder = segments.filter((segment) => segment.order === 4);
    expect(fourthOrder).toHaveLength(48);
    expect(Math.max(...fourthOrder.map((segment) => diameterMajor(segment.radiusStart)))).toBeLessThan(0.007);
    expect(Math.max(...fourthOrder.map((segment) => diameterMajor(segment.radiusEnd)))).toBeLessThan(0.0035);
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
    // The nonwinter restore census tracks the deliberately upgraded 120-triangle
    // shell-edge canopy exactly; winter ownership remains the separate volumetric
    // wood tiers below and does not pay this leaf cost.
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

    // At 50m the tree remains near because of the 12m hysteresis band; at 70m
    // the whole 32m LOD cell crosses atomically to mid in one update.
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
