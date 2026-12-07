import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { polygonCentroid } from "../src/game/world/geo";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const newcombBuilding = world.buildings.find((building) => building.landmarkId === "newcomb-hall")!;

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

function materialAreas(object: THREE.Object3D, materials: WorldMaterials): { brick: number; lightTrim: number; darkRoof: number; glass: number } {
  const areas = { brick: 0, lightTrim: 0, darkRoof: 0, glass: 0 };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 3) {
      a.fromBufferAttribute(positions, i);
      b.fromBufferAttribute(positions, i + 1);
      c.fromBufferAttribute(positions, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const area = ab.cross(ac).length() / 2;
      const r = (colors.getX(i) + colors.getX(i + 1) + colors.getX(i + 2)) / 3;
      const g = (colors.getY(i) + colors.getY(i + 1) + colors.getY(i + 2)) / 3;
      const bl = (colors.getZ(i) + colors.getZ(i + 1) + colors.getZ(i + 2)) / 3;
      if (child.material === materials.window) areas.glass += area;
      else if (r > g * 1.35 && g > bl * 1.02) areas.brick += area;
      else if (r + g + bl > 1.7) areas.lightTrim += area;
      else if (r + g + bl < 1.2) areas.darkRoof += area;
    }
  });
  return areas;
}

function newcombOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  const landmark = world.landmarks.find((candidate) => candidate.id === "newcomb-hall")!;
  snapshot.buildings.push(structuredClone(newcombBuilding));
  snapshot.landmarks.push(structuredClone(landmark));
  snapshot.lines.push(...structuredClone(world.lines));
  snapshot.areas.push(...structuredClone(world.areas));
  snapshot.points.push(...structuredClone(world.points));
  snapshot.names.push(...world.names);
  return snapshot;
}

function buildNewcomb(snapshot: WorldSnapshot = newcombOnlyWorld()): { object: THREE.Object3D; materials: WorldMaterials; result: ReturnType<typeof buildLandmarks> } {
  const materials = createWorldMaterials();
  const result = buildLandmarks(snapshot, materials);
  const object = result.group.getObjectByName("landmark-newcomb-hall");
  expect(object).toBeTruthy();
  return { object: object!, materials, result };
}

function heightEnvelope(object: THREE.Object3D): { front: number; leftWing: number; rightWing: number; core: number } {
  const frame = object.userData.evidenceFrame;
  const envelope = { front: 0, leftWing: 0, rightWing: 0, core: 0 };
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i += 1) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      const y = positions.getY(i);
      const u = x * frame.ux + z * frame.uz;
      const v = x * frame.vx + z * frame.vz;
      if (v > frame.entranceV + 5) envelope.front = Math.max(envelope.front, y);
      if (u > -51 && u < -28 && Math.abs(v + 5.9) < 0.25) envelope.leftWing = Math.max(envelope.leftWing, y);
      if (u > 16 && u < 44 && Math.abs(v + 5.9) < 0.25) envelope.rightWing = Math.max(envelope.rightWing, y);
      if (u > -20 && u < 10 && v > -20 && v < 8) envelope.core = Math.max(envelope.core, y);
    }
  });
  return envelope;
}

describe("Newcomb Hall landmark reconstruction", () => {
  it("uses brick-dominant stepped massing, slate roofscape, glazing, and a bounded merged triangle cost", () => {
    const { object, materials, result } = buildNewcomb();
    expect(result.consumedBuildingIds.has(newcombBuilding.id)).toBe(true);
    expect(meshCount(object)).toBe(2);

    const triangles = triangleCount(object);
    expect(triangles).toBe(3758);

    const areas = materialAreas(object, materials);
    expect(areas.brick).toBeGreaterThan(areas.lightTrim);
    expect(areas.brick).toBeGreaterThan(areas.glass * 10);
    expect(areas.lightTrim).toBeGreaterThan(600);
    expect(areas.darkRoof).toBeGreaterThan(1500);
    expect(areas.glass).toBeGreaterThan(180);

    expect(object.userData.features).toMatchObject({
      circulationWeightedMainEntrance: true,
      stoneEntrancePortal: true,
      entranceColumns: 2,
      newcombHallInscription: true,
      lowerSashWindows: 38,
      tallDiningWindows: 9,
      rearSashWindows: 34,
      upperArchedWindows: 3,
      frontGabledPavilion: true,
      roofTerraceRailRuns: expect.any(Number),
      steppedCoreAndWings: true,
      slatePitchedRoof: true,
      chimneys: 2,
      forecourtStonePavers: 108,
      forecourtMortarBeds: 20,
      entranceStairTreads: 9,
      entranceStairRailElements: 12,
      accessibleRampLength: 24,
      accessibleRampRailElements: 8,
      terrainContactPaverLift: 0.105,
      portico: true,
      cupola: false,
      awnings: false,
      balconies: false,
    });
    materials.dispose();
  });

  it("derives the bookstore/plaza frontage from circulation evidence and preserves the low projecting front wing", () => {
    const { object, materials } = buildNewcomb();
    const frame = object.userData.evidenceFrame;
    expect(object.userData.features.mainEntranceScore).toBeGreaterThan(1500);
    expect(frame.entranceU).toBeCloseTo(-30.7558, 3);
    expect(frame.entranceV).toBeCloseTo(16.6255, 3);
    expect(frame.entranceX).toBeCloseTo(-27.3727, 3);
    expect(frame.entranceZ).toBeCloseTo(21.75, 3);

    const envelope = heightEnvelope(object);
    expect(envelope.front).toBeLessThan(7.4);
    expect(envelope.leftWing).toBeGreaterThan(11.4);
    expect(envelope.leftWing).toBeLessThan(11.8);
    expect(envelope.rightWing).toBeGreaterThan(11.4);
    expect(envelope.rightWing).toBeLessThan(11.8);
    expect(envelope.core).toBeGreaterThan(15.4);
    materials.dispose();
  });


  it("builds the entrance terrain work as bounded physical stone, rails, ramp, and individual pavers", () => {
    const { object, materials } = buildNewcomb();
    expect(object.userData.features).toMatchObject({
      forecourtStonePavers: 108,
      forecourtMortarBeds: 20,
      entranceStairTreads: 9,
      entranceStairRailElements: 12,
      accessibleRampLength: 24,
      accessibleRampDrop: expect.any(Number),
      accessibleRampRailElements: 8,
      terrainContactPaverLift: 0.105,
      portico: true,
    });
    expect(object.userData.features.accessibleRampDrop).toBeGreaterThan(0.45);
    expect(object.userData.features.accessibleRampDrop).toBeLessThan(2.05);
    expect(object.userData.features.entranceStairTreads).toBeLessThanOrEqual(9);
    materials.dispose();
  });



  it("terrain-conforms individual forecourt pavers and mortar beds at their authored corners", () => {
    const sampler = createTerrainSampler(world.terrain);
    const materials = createWorldMaterials();
    const result = buildLandmarks(newcombOnlyWorld(), materials, sampler);
    const object = result.group.getObjectByName("landmark-newcomb-hall")!;
    const frame = object.userData.evidenceFrame;
    const deltas: number[] = [];
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || child.material !== materials.solid) return;
      const positions = child.geometry.getAttribute("position");
      const normals = child.geometry.getAttribute("normal");
      const colors = child.geometry.getAttribute("color");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const z = positions.getZ(i);
        const u = x * frame.ux + z * frame.uz;
        const v = x * frame.vx + z * frame.vz;
        if (u < frame.entranceU - 12.8 || u > frame.entranceU + 12.8) continue;
        if (v < frame.entranceV + 5.8 || v > frame.entranceV + 16.7) continue;
        if (normals.getY(i) < 0.985) continue;
        const brightness = colors.getX(i) + colors.getY(i) + colors.getZ(i);
        if (brightness < 0.2 || brightness > 2.0) continue;
        const worldX = object.position.x + x;
        const worldZ = object.position.z + z;
        deltas.push(object.position.y + positions.getY(i) - sampler.sampleHeight(worldX, worldZ));
      }
    });
    const mortarOrPaver = deltas.filter((delta) => Math.abs(delta - 0.105) < 0.004 || Math.abs(delta - 0.086) < 0.004);
    expect(deltas.length).toBeGreaterThan(300);
    expect(mortarOrPaver.length / deltas.length).toBeGreaterThan(0.9);
    materials.dispose();
  });

  it("uses production terrain to bound the side ramp drop and preserve honest evidence classification", () => {
    const sampler = createTerrainSampler(world.terrain);
    const materials = createWorldMaterials();
    const result = buildLandmarks(newcombOnlyWorld(), materials, sampler);
    const object = result.group.getObjectByName("landmark-newcomb-hall")!;
    expect(triangleCount(object)).toBe(3950);
    expect(object.userData.features.forecourtMeasuredStairRailRuns).toBe(2);
    expect(object.userData.features.forecourtMeasuredStairRailElements).toBe(16);
    expect(object.userData.features.forecourtMeasuredStairRailLineIds).toEqual(["w338430115", "w1204007341"]);
    expect(object.userData.features.accessibleRampLength).toBe(24);
    expect(object.userData.features.accessibleRampDrop).toBeCloseTo(1.973, 3);
    expect(object.userData.features.accessibleRampDrop / object.userData.features.accessibleRampLength).toBeLessThan(0.083);
    expect(object.userData.features.entranceTerrainWorkEvidence).toContain("measured:");
    expect(object.userData.features.entranceTerrainWorkEvidence).toContain("inferred:");
    materials.dispose();
  });

  it("ignores high-circulation entrance evidence beyond the footprint boundary", () => {
    const baseline = buildNewcomb();
    const snapshot = newcombOnlyWorld();
    const [cx, cz] = polygonCentroid(newcombBuilding.footprint);
    const x = cx + 600;
    const z = cz + 600;
    snapshot.points.push({ id: "synthetic-distant-entrance", position: [x, z], kind: "entrance" });
    snapshot.areas.push({
      id: "synthetic-distant-plaza",
      kind: "plaza",
      outline: [
        [x - 50, z - 50],
        [x + 50, z - 50],
        [x + 50, z + 50],
        [x - 50, z + 50],
      ],
    });

    const perturbed = buildNewcomb(snapshot);
    expect(perturbed.object.userData.evidenceFrame).toEqual(baseline.object.userData.evidenceFrame);
    expect(perturbed.object.userData.features).toEqual(baseline.object.userData.features);
    expect(triangleCount(perturbed.object)).toBe(triangleCount(baseline.object));
    expect(meshCount(perturbed.object)).toBe(meshCount(baseline.object));
    baseline.materials.dispose();
    perturbed.materials.dispose();
  });

  it("sits on the measured terrain pad with a foundation skirt and nondegenerate walking-scale bounds", () => {
    const sampler: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: () => 7,
      cellSizeAt: () => 2,
    };
    const materials = createWorldMaterials();
    const result = buildLandmarks(newcombOnlyWorld(), materials, sampler);
    const newcomb = result.group.getObjectByName("landmark-newcomb-hall")!;
    expect(newcomb.position.y).toBeCloseTo(7, 5);

    const bounds = new THREE.Box3();
    newcomb.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.computeBoundingBox();
      bounds.union(child.geometry.boundingBox!);
    });
    expect(bounds.min.y).toBeLessThanOrEqual(-1.75);
    expect(bounds.max.y).toBeGreaterThan(16.5);
    expect(bounds.max.x - bounds.min.x).toBeGreaterThan(65);
    expect(bounds.max.z - bounds.min.z).toBeGreaterThan(85);
    materials.dispose();
  });
});
