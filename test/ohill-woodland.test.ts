import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  generateOHillWoodland,
  ohillWoodlandCorridorMetrics,
  OHILL_WOODLAND_AVOIDANCE,
  OHILL_WOODLAND_CELL_KEY,
  OHILL_WOODLAND_DETAILED_TARGET,
  OHILL_WOODLAND_GENERATION_SEED,
  OHILL_WOODLAND_INTERIOR_TARGET,
  OHILL_WOODLAND_MAX_GENERATED,
} from "../src/game/world/districts/ohill-woodland";
import {
  OHILL_WOODLAND_DESIGN_INTENT,
  OHILL_WOODLAND_FACTS,
  OHILL_WOODLAND_POLYGON_ID,
  OHILL_WOODLAND_PROCEDURAL_PLACEMENT,
  OHILL_WOODLAND_PROOF_DESTINATION,
  OHILL_WOODLAND_SIGHT_CORRIDOR,
} from "../src/game/world/districts/ohill-woodland-evidence";
import { closestPointOnSegment, pointInPolygon, polygonDistance, ringDistance } from "../src/game/world/geo";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { buildVegetation } from "../src/game/world/vegetation";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const woodlandArea = world.areas.find((area) => area.id === OHILL_WOODLAND_POLYGON_ID);
const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");

if (!woodlandArea) throw new Error("test requires wood polygon w339423118");
if (!rotunda) throw new Error("test requires the rotunda landmark");
const rotundaPosition = rotunda.position;

function polylineDistance(x: number, z: number, points: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    best = Math.min(best, closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]).d2);
  }
  return Math.sqrt(best);
}

function pointBounds(points: readonly Vec2[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

const woodlandBounds = pointBounds(woodlandArea.outline);

function nearWoodland(points: readonly Vec2[], pad = 30): boolean {
  const bounds = pointBounds(points);
  return bounds.maxX >= woodlandBounds.minX - pad
    && bounds.minX <= woodlandBounds.maxX + pad
    && bounds.maxZ >= woodlandBounds.minZ - pad
    && bounds.minZ <= woodlandBounds.maxZ + pad;
}

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function collectVegetationCost(group: THREE.Object3D): { objects: number; triangles: number; woodlandObjects: number; woodlandTriangles: number } {
  const cost = { objects: 0, triangles: 0, woodlandObjects: 0, woodlandTriangles: 0 };
  function visit(object: THREE.Object3D, ancestorsVisible: boolean): void {
    const visible = ancestorsVisible && object.visible;
    if (visible && object instanceof THREE.Mesh) {
      const instances = object instanceof THREE.InstancedMesh ? Math.max(0, object.count) : 1;
      const triangles = geometryTriangles(object.geometry) * instances;
      cost.objects += 1;
      cost.triangles += triangles;
      if (object.name.includes("ohill-woodland")) {
        cost.woodlandObjects += 1;
        cost.woodlandTriangles += triangles;
      }
    }
    for (const child of object.children) visit(child, visible);
  }
  visit(group, true);
  return cost;
}

function vegetationCostAtProof(snapshot: WorldSnapshot) {
  const terrain = createTerrainSampler(snapshot.terrain);
  const vegetation = buildVegetation(snapshot, terrain);
  vegetation.updateView(OHILL_WOODLAND_PROOF_DESTINATION.x, OHILL_WOODLAND_PROOF_DESTINATION.z);
  const cost = collectVegetationCost(vegetation.group);
  vegetation.dispose();
  return cost;
}

function proofFrustum(): THREE.Frustum {
  const camera = new THREE.PerspectiveCamera(55, 1.6, 0.1, 900);
  const yaw = Math.atan2(
    -(rotundaPosition[0] - OHILL_WOODLAND_PROOF_DESTINATION.x),
    -(rotundaPosition[1] - OHILL_WOODLAND_PROOF_DESTINATION.z),
  );
  camera.rotation.order = "YXZ";
  camera.position.set(
    OHILL_WOODLAND_PROOF_DESTINATION.x,
    OHILL_WOODLAND_PROOF_DESTINATION.groundY + 1.55,
    OHILL_WOODLAND_PROOF_DESTINATION.z,
  );
  camera.rotation.set(0, yaw, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
}

function countProofFrustumCanopies(group: THREE.Object3D): number {
  const frustum = proofFrustum();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  let count = 0;
  group.traverse((object) => {
    if (!(object instanceof THREE.InstancedMesh)) return;
    if (!object.visible) return;
    if (!object.name.startsWith(`tree-canopies-${OHILL_WOODLAND_CELL_KEY}`) && !object.name.startsWith("ohill-woodland-interior-canopies-")) return;
    for (let i = 0; i < object.count; i += 1) {
      object.getMatrixAt(i, matrix);
      position.setFromMatrixPosition(matrix);
      if (frustum.containsPoint(position)) count += 1;
    }
  });
  return count;
}

function hashArray(values: ArrayLike<number>): string {
  let hash = 2166136261;
  for (let i = 0; i < values.length; i += 1) {
    hash ^= Math.round(values[i]! * 1_000_000);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function legacyTreeMeshFingerprints(group: THREE.Object3D): string[] {
  const rows: string[] = [];
  group.traverse((object) => {
    if (!(object instanceof THREE.InstancedMesh)) return;
    if (!object.name.startsWith("tree-") || object.name.includes("ohill-woodland")) return;
    rows.push([
      object.name,
      object.count,
      object.instanceMatrix.count,
      hashArray(object.instanceMatrix.array),
      object.instanceColor ? hashArray(object.instanceColor.array) : "no-color",
    ].join(":"));
  });
  return rows.sort();
}

describe("O'Hill woodland generation", () => {
  it("is deterministic, bounded, and targeted at the immediate vista polygon", () => {
    const first = generateOHillWoodland(world);
    const second = generateOHillWoodland(world);
    expect(second).toEqual(first);
    expect(first.seed).toBe(OHILL_WOODLAND_GENERATION_SEED);
    expect(first.summary.polygonId).toBe(OHILL_WOODLAND_POLYGON_ID);
    expect(first.summary.detailedCount).toBe(OHILL_WOODLAND_DETAILED_TARGET);
    expect(first.summary.detailedCount).toBe(64);
    expect(first.summary.interiorCount).toBe(301);
    expect(first.summary.interiorCount).toBeLessThanOrEqual(OHILL_WOODLAND_INTERIOR_TARGET);
    expect(first.summary.totalCount).toBe(365);
    expect(first.summary.totalCount).toBeLessThanOrEqual(OHILL_WOODLAND_MAX_GENERATED);
    expect(first.summary.edgeToleranceMeters).toBe(0);
    expect(new Set(first.detailedTrees.map((tree) => tree.id)).size).toBe(first.detailedTrees.length);
    expect(new Set(first.interiorCanopies.map((canopy) => canopy.id)).size).toBe(first.interiorCanopies.length);
    expect(first.detailedTrees.length).toBeGreaterThanOrEqual(45);
    expect(first.detailedTrees.length).toBeLessThanOrEqual(80);
    expect(first.interiorCanopies.length).toBeGreaterThanOrEqual(220);
    expect(first.interiorCanopies.length).toBeLessThanOrEqual(380);
  });

  it("keeps every generated position inside w339423118 with documented dimensions", () => {
    const plan = generateOHillWoodland(world);
    for (const tree of plan.detailedTrees) {
      const [x, z] = tree.position;
      expect(pointInPolygon(x, z, woodlandArea.outline)).toBe(true);
      expect(tree.edgeDistanceMeters).toBeGreaterThanOrEqual(2);
      expect(tree.edgeDistanceMeters).toBeLessThanOrEqual(28);
      expect(tree.edgeDistanceMeters).toBeCloseTo(ringDistance(x, z, woodlandArea.outline), 6);
    }
    for (const canopy of plan.interiorCanopies) {
      const [x, z] = canopy.position;
      expect(pointInPolygon(x, z, woodlandArea.outline)).toBe(true);
      expect(ringDistance(x, z, woodlandArea.outline)).toBeGreaterThanOrEqual(OHILL_WOODLAND_AVOIDANCE.interiorMinimumEdgeMeters - 1e-6);
      expect(canopy.crownRadiusMeters).toBeGreaterThan(5.5);
      expect(canopy.crownRadiusMeters).toBeLessThan(12.5);
      expect(canopy.crownBaseHeightMeters).toBeGreaterThan(3.5);
      expect(canopy.crownTopHeightMeters).toBeGreaterThan(canopy.crownBaseHeightMeters + 5);
    }
  });

  it("preserves an open framed Rotunda corridor", () => {
    const plan = generateOHillWoodland(world);
    const corridor = OHILL_WOODLAND_SIGHT_CORRIDOR;
    for (const tree of plan.detailedTrees) {
      const metrics = ohillWoodlandCorridorMetrics(tree.position[0], tree.position[1], rotundaPosition);
      if (metrics.alongMeters >= 0 && metrics.alongMeters <= corridor.firstMeters) {
        expect(Math.abs(metrics.lateralMeters)).toBeGreaterThanOrEqual(corridor.trunkExclusionHalfWidthMeters);
      }
    }
    let negativeFrames = 0;
    let positiveFrames = 0;
    for (const canopy of plan.interiorCanopies) {
      const metrics = ohillWoodlandCorridorMetrics(canopy.position[0], canopy.position[1], rotundaPosition);
      if (metrics.alongMeters >= 0 && metrics.alongMeters <= corridor.firstMeters) {
        expect(Math.abs(metrics.lateralMeters)).toBeGreaterThanOrEqual(corridor.canopyCenterExclusionHalfWidthMeters);
        expect(Math.abs(metrics.lateralMeters) - canopy.crownRadiusMeters).toBeGreaterThanOrEqual(corridor.framingCentralClearanceMeters - 1e-6);
        if (Math.abs(metrics.lateralMeters) <= 45 && metrics.alongMeters >= 12) {
          if (metrics.lateralMeters < 0) negativeFrames += 1;
          else positiveFrames += 1;
        }
      }
    }
    expect(negativeFrames).toBeGreaterThanOrEqual(4);
    expect(positiveFrames).toBeGreaterThanOrEqual(4);
    expect(plan.summary.corridorNegativeSideCount).toBeGreaterThan(0);
    expect(plan.summary.corridorPositiveSideCount).toBeGreaterThan(0);
    expect(plan.summary.corridorFrameCount).toBeGreaterThanOrEqual(8);
  });

  it("avoids circulation, buildings, constrained landuse, and the proof capsule", () => {
    const plan = generateOHillWoodland(world);
    const positions = [
      ...plan.detailedTrees.map((tree) => ({ position: tree.position, tier: "detailed" as const })),
      ...plan.interiorCanopies.map((canopy) => ({ position: canopy.position, tier: "interior" as const })),
    ];
    const constraintLines = world.lines.filter((line) =>
      (line.kind === "road" || line.kind === "path" || line.kind === "water") && nearWoodland(line.points),
    );
    const constraintBuildings = world.buildings.filter((building) => nearWoodland(building.footprint));
    const constraintAreas = world.areas.filter((area) =>
      area.id !== OHILL_WOODLAND_POLYGON_ID
      && ["plaza", "water", "parking", "sports", "construction"].includes(area.kind)
      && nearWoodland(area.outline),
    );
    for (const item of positions) {
      const [x, z] = item.position;
      const circulationMargin = item.tier === "detailed"
        ? OHILL_WOODLAND_AVOIDANCE.detailedCirculationMarginMeters
        : OHILL_WOODLAND_AVOIDANCE.interiorCirculationMarginMeters;
      const buildingMargin = item.tier === "detailed"
        ? OHILL_WOODLAND_AVOIDANCE.detailedBuildingMarginMeters
        : OHILL_WOODLAND_AVOIDANCE.interiorBuildingMarginMeters;
      const landuseMargin = item.tier === "detailed"
        ? OHILL_WOODLAND_AVOIDANCE.detailedLanduseMarginMeters
        : OHILL_WOODLAND_AVOIDANCE.interiorLanduseMarginMeters;
      for (const line of constraintLines) {
        expect(polylineDistance(x, z, line.points)).toBeGreaterThanOrEqual(line.width / 2 + circulationMargin - 1e-6);
      }
      for (const building of constraintBuildings) {
        expect(polygonDistance(x, z, building.footprint, building.holes ?? [])).toBeGreaterThanOrEqual(buildingMargin - 1e-6);
      }
      for (const area of constraintAreas) {
        expect(polygonDistance(x, z, area.outline, area.holes ?? [])).toBeGreaterThanOrEqual(landuseMargin - 1e-6);
      }
      const proofDistance = Math.hypot(x - OHILL_WOODLAND_PROOF_DESTINATION.x, z - OHILL_WOODLAND_PROOF_DESTINATION.z);
      const proofMargin = item.tier === "detailed"
        ? OHILL_WOODLAND_AVOIDANCE.detailedProofCapsuleClearanceMeters
        : OHILL_WOODLAND_AVOIDANCE.interiorProofCapsuleClearanceMeters;
      expect(proofDistance).toBeGreaterThanOrEqual(proofMargin - 1e-6);
    }
  });

  it("separates sourced facts, design intent, and non-measurement placement claims", () => {
    expect(OHILL_WOODLAND_FACTS.length).toBeGreaterThanOrEqual(5);
    expect(OHILL_WOODLAND_FACTS.some((fact) => fact.kind === "sourced-osm" && fact.source.objectId === OHILL_WOODLAND_POLYGON_ID)).toBe(true);
    expect(OHILL_WOODLAND_FACTS.every((fact) => fact.statement.length > 20 && fact.limitations.length > 0)).toBe(true);
    expect(OHILL_WOODLAND_DESIGN_INTENT.length).toBeGreaterThanOrEqual(4);
    expect(OHILL_WOODLAND_PROCEDURAL_PLACEMENT.length).toBeGreaterThanOrEqual(4);
    expect(OHILL_WOODLAND_PROCEDURAL_PLACEMENT.every((claim) => claim.deterministic && !claim.measurementClaim)).toBe(true);
  });
});

describe("O'Hill woodland vegetation integration", () => {
  it("adds detailed woodland trees to one dedicated cell without mutating legacy tree instances", () => {
    const baselineWorld: WorldSnapshot = {
      ...world,
      areas: world.areas.filter((area) => area.id !== OHILL_WOODLAND_POLYGON_ID),
    };
    const baselineTerrain = createTerrainSampler(baselineWorld.terrain);
    const baselineVegetation = buildVegetation(baselineWorld, baselineTerrain);
    const terrain = createTerrainSampler(world.terrain);
    const vegetation = buildVegetation(world, terrain);
    expect(legacyTreeMeshFingerprints(vegetation.group)).toEqual(legacyTreeMeshFingerprints(baselineVegetation.group));

    const woodlandNames: string[] = [];
    vegetation.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name.includes("ohill-woodland")) woodlandNames.push(object.name);
    });
    expect(woodlandNames).toContain(`tree-trunks-${OHILL_WOODLAND_CELL_KEY}`);
    expect(woodlandNames).toContain(`tree-far-canopies-${OHILL_WOODLAND_CELL_KEY}`);
    expect(woodlandNames).toContain("ohill-woodland-interior-canopies-spreading");
    expect(woodlandNames).toContain("ohill-woodland-interior-canopies-rounded");
    expect(woodlandNames).toContain("ohill-woodland-interior-canopies-upright");
    expect(woodlandNames.filter((name) => name.startsWith(`tree-canopies-${OHILL_WOODLAND_CELL_KEY}`)).length).toBe(3);
    baselineVegetation.dispose();
    vegetation.dispose();
  });

  it("conforms detailed generated trunks to the runtime terrain surface", () => {
    const plan = generateOHillWoodland(world);
    const terrain = createTerrainSampler(world.terrain);
    const vegetation = buildVegetation(world, terrain);
    let trunks: THREE.InstancedMesh | null = null;
    vegetation.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name === `tree-trunks-${OHILL_WOODLAND_CELL_KEY}`) trunks = object;
    });
    expect(trunks).not.toBeNull();
    const positions: Array<[number, number, number]> = [];
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < trunks!.count; i += 1) {
      trunks!.getMatrixAt(i, matrix);
      positions.push([matrix.elements[12]!, matrix.elements[13]!, matrix.elements[14]!]);
    }
    expect(positions.length).toBe(plan.detailedTrees.length);
    for (const tree of plan.detailedTrees) {
      const match = positions.find(([x, , z]) => Math.hypot(x - tree.position[0], z - tree.position[1]) < 1e-4);
      expect(match).toBeDefined();
      expect(match![1]).toBeCloseTo(terrain.sampleHeight(tree.position[0], tree.position[1]), 5);
    }
    vegetation.dispose();
  });

  it("keeps at least 45 generated canopy instances in the production proof frustum", () => {
    const terrain = createTerrainSampler(world.terrain);
    const vegetation = buildVegetation(world, terrain);
    vegetation.updateView(OHILL_WOODLAND_PROOF_DESTINATION.x, OHILL_WOODLAND_PROOF_DESTINATION.z);
    expect(countProofFrustumCanopies(vegetation.group)).toBeGreaterThanOrEqual(45);
    vegetation.dispose();
  });

  it("updates interior canopy color seasonally and preserves winter mass", () => {
    const terrain = createTerrainSampler(world.terrain);
    const vegetation = buildVegetation(world, terrain);
    let interior: THREE.InstancedMesh | null = null;
    vegetation.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name === "ohill-woodland-interior-canopies-spreading") interior = object;
    });
    expect(interior).not.toBeNull();
    const summerColors = Array.from(interior!.instanceColor!.array.slice(0, 12));
    vegetation.setSeason("autumn");
    const autumnColors = Array.from(interior!.instanceColor!.array.slice(0, 12));
    expect(autumnColors).not.toEqual(summerColors);
    vegetation.setSeason("winter");
    expect(interior!.visible).toBe(true);
    expect(interior!.count).toBeGreaterThan(0);
    vegetation.dispose();
  });

  it("keeps the proof-view woodland cost delta inside the lane budget", () => {
    const baselineWorld: WorldSnapshot = {
      ...world,
      areas: world.areas.filter((area) => area.id !== OHILL_WOODLAND_POLYGON_ID),
    };
    const baseline = vegetationCostAtProof(baselineWorld);
    const full = vegetationCostAtProof(world);
    const objectDelta = full.objects - baseline.objects;
    const triangleDelta = full.triangles - baseline.triangles;
    console.info(`ohill-woodland-proof-cost ${JSON.stringify({ baseline, full, objectDelta, triangleDelta })}`);
    expect(full.woodlandObjects).toBeLessThanOrEqual(20);
    expect(objectDelta).toBeLessThanOrEqual(20);
    expect(triangleDelta).toBeLessThanOrEqual(30_000);
    expect(full.woodlandTriangles).toBeLessThanOrEqual(30_000);
  });

  it("keeps generated instance and interior geometry bytes far below the lane memory budget", () => {
    const terrain = createTerrainSampler(world.terrain);
    const vegetation = buildVegetation(world, terrain);
    let instanceBytes = 0;
    let interiorGeometryBytes = 0;
    vegetation.group.traverse((object) => {
      if (!(object instanceof THREE.InstancedMesh) || !object.name.includes("ohill-woodland")) return;
      instanceBytes += object.instanceMatrix.array.byteLength;
      if (object.instanceColor) instanceBytes += object.instanceColor.array.byteLength;
      if (!object.name.startsWith("ohill-woodland-interior-canopies-")) return;
      if (object.geometry.index) interiorGeometryBytes += object.geometry.index.array.byteLength;
      for (const attribute of Object.values(object.geometry.attributes)) {
        interiorGeometryBytes += (attribute as THREE.BufferAttribute).array.byteLength;
      }
    });
    const totalBytes = instanceBytes + interiorGeometryBytes;
    console.info(`ohill-woodland-memory ${JSON.stringify({ instanceBytes, interiorGeometryBytes, totalBytes })}`);
    expect(instanceBytes).toBeGreaterThan(30_000);
    // Indexed canopy geometry intentionally reduces byte count while keeping
    // the same triangle complexity; complexity is bounded by the cost test
    // above, so this memory test is an upper-bound budget rather than a proxy
    // that penalizes vertex sharing.
    expect(interiorGeometryBytes).toBeGreaterThan(10_000);
    expect(totalBytes).toBeLessThanOrEqual(1_500_000);
    vegetation.dispose();
  });

  it("leaves collision results empty at the proof destination and sampled generated positions", () => {
    const plan = generateOHillWoodland(world);
    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const destination = OHILL_WOODLAND_PROOF_DESTINATION;
    expect(collision.resolveCircle(destination.x, destination.z, 0.34, destination.groundY + 0.05)).toHaveLength(0);
    expect(collision.resolveCapsule(destination.x, destination.z, 0.34, destination.groundY, destination.groundY + 1.7)).toHaveLength(0);
    expect(collision.raycastDown(destination.x, destination.z, destination.groundY + 2)).toBeCloseTo(destination.groundY, 5);
    const generated = [...plan.detailedTrees, ...plan.interiorCanopies];
    const samples = generated.filter((_, index) => index % 17 === 0);
    expect(samples.length).toBeGreaterThanOrEqual(20);
    for (const item of samples) {
      const [x, z] = item.position;
      const groundY = terrain.sampleHeight(x, z);
      expect(collision.resolveCircle(x, z, 0.34, groundY + 0.05)).toHaveLength(0);
      expect(collision.resolveCapsule(x, z, 0.34, groundY, groundY + 1.7)).toHaveLength(0);
    }
    expect(world.points.some((point) => point.id.startsWith("ohill-woodland-"))).toBe(false);
  });
});
