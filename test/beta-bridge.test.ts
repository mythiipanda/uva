import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterAll, describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { BETA_BRIDGE_PAINTS } from "../src/game/quests/catalog";
import { BETA_BRIDGE_INTERACTION, defaultInteractionDefs } from "../src/game/quests/interactions";
import type { QuestStateView } from "../src/game/quests/types";
import { createCollisionSystem, type WorldCollisionSystem } from "../src/game/world/collision";
import { createBetaBridgeLayout, betaBridgeLocalToWorld, betaBridgeWorldToLocal, createBetaBridgeCollisionVolumes, BETA_BRIDGE_OSM_POLYGON, BETA_BRIDGE_PARAPET_THICKNESS } from "../src/game/world/landmarks/beta-bridge-layout";
import { buildBetaBridgeLandmark } from "../src/game/world/landmarks/beta-bridge";
import { createWorldMaterials } from "../src/game/render/materials";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";

const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

function colorPresent(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, hex: number): boolean {
  const expected = new THREE.Color(hex);
  for (let index = 0; index < attribute.count; index += 1) {
    if (
      Math.abs(attribute.getX(index) - expected.r) < 0.002 &&
      Math.abs(attribute.getY(index) - expected.g) < 0.002 &&
      Math.abs(attribute.getZ(index) - expected.b) < 0.002
    ) {
      return true;
    }
  }
  return false;
}

function colorVertexCount(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, hex: number): number {
  const expected = new THREE.Color(hex);
  let count = 0;
  for (let index = 0; index < attribute.count; index += 1) {
    if (
      Math.abs(attribute.getX(index) - expected.r) < 0.002 &&
      Math.abs(attribute.getY(index) - expected.g) < 0.002 &&
      Math.abs(attribute.getZ(index) - expected.b) < 0.002
    ) {
      count += 1;
    }
  }
  return count;
}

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
  it("builds one oriented bounded group with layered detail and explicit repaint roles", () => {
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
    const paintMaterials = new Map<string, THREE.MeshLambertMaterial>();
    bridge!.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      meshCount += 1;
      const material = object.material;
      if (Array.isArray(material)) material.forEach((entry) => materialSet.add(entry));
      else materialSet.add(material);
      const position = object.geometry.getAttribute("position");
      triangles += (object.geometry.index ? object.geometry.index.count : position.count) / 3;
      if (typeof object.userData.betaBridgePaintRole === "string") {
        roles.push(object.userData.betaBridgePaintRole);
        if (object.material instanceof THREE.MeshLambertMaterial) paintMaterials.set(object.userData.betaBridgePaintRole, object.material);
      }
    });
    expect(meshCount).toBe(3);
    expect(roles.sort()).toEqual(["accent", "base"]);
    expect(materialSet.size).toBeLessThanOrEqual(3);
    expect(triangles).toBeGreaterThan(430);
    expect(triangles).toBeLessThanOrEqual(680);
    expect(bridge!.userData.triangleCount).toBe(triangles);

    const initialPaint = BETA_BRIDGE_PAINTS[0]!;
    expect(paintMaterials.get("base")?.color.getHex()).toBe(new THREE.Color(initialPaint.baseColor).getHex());
    expect(paintMaterials.get("accent")?.color.getHex()).toBe(new THREE.Color(initialPaint.accentColor).getHex());

    const basePaint = bridge!.getObjectByName("landmark-beta-bridge-paint-base") as THREE.Mesh;
    const basePositions = basePaint.geometry.getAttribute("position");
    const baseNormals = basePaint.geometry.getAttribute("normal");
    const innerFace = layout.halfWidth - BETA_BRIDGE_PARAPET_THICKNESS - 0.014;
    const outerFace = layout.halfWidth + 0.014;
    let hasInnerPaint = false;
    let hasOuterPaint = false;
    let correctlyOrientedBaseVertices = 0;
    for (let index = 0; index < basePositions.count; index += 1) {
      const z = basePositions.getZ(index);
      const absZ = Math.abs(z);
      const normalZ = baseNormals.getZ(index);
      const isInner = Math.abs(absZ - innerFace) < 0.001;
      const isOuter = Math.abs(absZ - outerFace) < 0.001;
      if (isInner) hasInnerPaint = true;
      if (isOuter) hasOuterPaint = true;
      if ((isInner && Math.sign(normalZ) === -Math.sign(z)) || (isOuter && Math.sign(normalZ) === Math.sign(z))) {
        correctlyOrientedBaseVertices += 1;
      }
    }
    expect(hasInnerPaint).toBe(true);
    expect(hasOuterPaint).toBe(true);
    expect(correctlyOrientedBaseVertices).toBe(basePositions.count);

    const accentPaint = bridge!.getObjectByName("landmark-beta-bridge-paint-accent") as THREE.Mesh;
    const accentNormals = accentPaint.geometry.getAttribute("normal");
    let endFacingAccentVertices = 0;
    for (let index = 0; index < accentNormals.count; index += 1) {
      if (Math.abs(accentNormals.getX(index)) > 0.99) endFacingAccentVertices += 1;
    }
    expect(endFacingAccentVertices).toBeGreaterThan(0);

    expect(bridge!.userData.longitudinalBeamCount).toBe(5);
    expect(bridge!.userData.bearingPadCount).toBe(10);
    expect(String(bridge!.userData.structureEvidence)).toContain("design inference");

    const structure = bridge!.getObjectByName("landmark-beta-bridge-structure");
    expect(structure).toBeTruthy();
    expect(structure).toBeInstanceOf(THREE.Mesh);
    const structureMesh = structure as THREE.Mesh;
    structureMesh.geometry.computeBoundingBox();
    expect(structureMesh.geometry.boundingBox!.max.y).toBeGreaterThan(layout.deckTopY + 1.6);
    const colors = structureMesh.geometry.getAttribute("color");
    expect(colorPresent(colors, 0xaaa99f)).toBe(true);
    expect(colorPresent(colors, 0x989a91)).toBe(true);
    expect(colorPresent(colors, 0xa29e92)).toBe(true);
    expect(colorPresent(colors, 0x4a4d4b)).toBe(true);
    expect(colorPresent(colors, 0x92958d)).toBe(true);
    expect(colorVertexCount(colors, 0x323a42)).toBeLessThan(60);

    const positions = structureMesh.geometry.getAttribute("position");
    const normals = structureMesh.geometry.getAttribute("normal");
    const slabBottomY = layout.deckTopY - 0.42;
    let downwardSoffitVertices = 0;
    let beamBottomVertices = 0;
    let bearingPadVertices = 0;
    for (let index = 0; index < positions.count; index += 1) {
      const y = positions.getY(index);
      if (Math.abs(y - slabBottomY) < 0.002 && normals.getY(index) < -0.9) downwardSoffitVertices += 1;
      if (Math.abs(y - layout.deckUndersideY) < 0.002) beamBottomVertices += 1;
      if (y < layout.deckUndersideY - 0.1 && y > layout.deckUndersideY - 0.3) bearingPadVertices += 1;
    }
    expect(downwardSoffitVertices).toBeGreaterThan(0);
    expect(beamBottomVertices).toBeGreaterThan(12);
    expect(bearingPadVertices).toBeGreaterThan(12);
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
