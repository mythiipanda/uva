import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createCollisionSystem } from "../src/game/world/collision";
import { createWorldRenderer, LANDMARK_OVERRIDE_IDS } from "../src/game/world";
import { simplifyPolyline, simplifyRing } from "../src/game/world/geo";
import { createBlobShadows } from "../src/game/render/blobShadow";
import { ATMOSPHERE_UNIFORMS, hasStylizedLighting } from "../src/game/render/materials";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function testWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -400, minZ: -400, maxX: 400, maxZ: 400 };
  world.buildings.push(
    {
      id: "rotunda",
      footprint: [[-12, 40], [12, 40], [12, 64], [-12, 64]],
      height: 20,
      kind: "landmark",
      roof: "dome",
      material: "brick",
      nameIndex: 0,
      landmarkId: "rotunda",
    },
    {
      id: "blocky-hall",
      footprint: [[60, -80], [90, -80], [90, -50], [60, -50]],
      height: 10,
      kind: "academic",
      roof: "hipped",
      material: "brick",
    },
  );
  world.lines.push({
    id: "garden-wall",
    points: [[-60, 0], [-60, 40]],
    kind: "wall",
    width: 0.6,
  });
  world.areas.push({
    id: "quad",
    outline: [[-20, -20], [20, -20], [20, 20], [-20, 20]],
    kind: "grass",
  });
  world.points.push(
    { id: "tree-a", position: [100, 100], kind: "tree" },
    { id: "lamp-a", position: [30, 30], kind: "lamp" },
    { id: "bench-a", position: [10, 10], kind: "bench" },
  );
  world.landmarks.push(
    { id: "rotunda", name: "Rotunda", position: [0, 52], radius: 34, category: "core", description: "test" },
    { id: "the-lawn", name: "The Lawn", position: [0, -95], radius: 110, category: "core", description: "test" },
    { id: "beta-bridge", name: "Beta Bridge", position: [200, 200], radius: 30, category: "student-life", description: "test" },
  );
  world.stats = {
    buildingCount: world.buildings.length,
    lineCount: world.lines.length,
    areaCount: world.areas.length,
    pointCount: world.points.length,
    treeCount: 1,
  };
  return world;
}

function findSun(group: THREE.Object3D): THREE.DirectionalLight | null {
  let sun: THREE.DirectionalLight | null = null;
  group.traverse((object) => {
    if (object instanceof THREE.DirectionalLight && object.shadow.camera.far === 900) sun = object;
  });
  return sun;
}

describe("createWorldRenderer", () => {
  it("builds a populated group and reports stats", () => {
    const renderer = createWorldRenderer(testWorld());
    expect(renderer.group.name).toBe("world");
    expect(renderer.group.children.length).toBeGreaterThan(3);
    expect(renderer.stats.chunks).toBeGreaterThan(0);
    expect(renderer.stats.triangles).toBeGreaterThan(0);
    renderer.dispose();
  });

  it("covers world Lambert materials with stylized lighting and wires static shadow participants", () => {
    const renderer = createWorldRenderer(testWorld(), { timeOfDay: 13 });
    let lambertCount = 0;
    let stylizedCount = 0;
    renderer.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.InstancedMesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshLambertMaterial)) continue;
        lambertCount += 1;
        if (hasStylizedLighting(material)) stylizedCount += 1;
      }
    });
    expect(lambertCount).toBeGreaterThan(0);
    expect(stylizedCount).toBe(lambertCount);

    const ground = renderer.group.getObjectByName("ground-base") as THREE.Mesh;
    expect(ground.receiveShadow).toBe(true);
    let solidChunk: THREE.Mesh | undefined;
    let trunk: THREE.InstancedMesh | undefined;
    let canopy: THREE.InstancedMesh | undefined;
    renderer.group.traverse((object) => {
      if (!solidChunk && object instanceof THREE.Mesh && object.name.endsWith("-solid")) solidChunk = object;
      if (!trunk && object instanceof THREE.InstancedMesh && object.name.startsWith("tree-trunks")) trunk = object;
      if (!canopy && object instanceof THREE.InstancedMesh && object.name.startsWith("tree-canopies")) canopy = object;
    });
    for (const mesh of [solidChunk, trunk, canopy]) {
      expect(mesh).toBeTruthy();
      expect(mesh!.castShadow).toBe(true);
      expect(mesh!.receiveShadow).toBe(true);
    }
    const lamps = renderer.group.getObjectByName("lamp-poles") as THREE.InstancedMesh;
    const benches = renderer.group.getObjectByName("benches") as THREE.InstancedMesh;
    expect(lamps.castShadow).toBe(true);
    expect(lamps.receiveShadow).toBe(true);
    expect(benches.castShadow).toBe(true);
    expect(benches.receiveShadow).toBe(true);
    const ridge = renderer.group.getObjectByName("blue-ridge-edge") as THREE.Mesh;
    expect(ridge.castShadow).toBe(false);
    expect(ridge.receiveShadow).toBe(false);
    renderer.dispose();
  });

  it("creates landmark overrides once and skips generic extrusion for them", () => {
    const renderer = createWorldRenderer(testWorld());
    const found: THREE.Object3D[] = [];
    renderer.group.traverse((object) => {
      if (object.name === "landmark-rotunda") found.push(object);
    });
    expect(found.length).toBe(1);
    expect(found[0]!.children.length).toBeGreaterThanOrEqual(1);
    expect(renderer.group.getObjectByName("landmark-the-lawn")).toBeTruthy();
    expect(renderer.group.getObjectByName("landmark-beta-bridge")).toBeTruthy();
    renderer.dispose();
  });

  it("exposes every required override id", () => {
    for (const id of [
      "rotunda",
      "the-lawn",
      "beta-bridge",
      "memorial-to-enslaved-laborers",
      "scott-stadium",
      "john-paul-jones-arena",
    ]) {
      expect(LANDMARK_OVERRIDE_IDS).toContain(id);
    }
  });

  it("bakes the sun shadow map on demand instead of every frame", () => {
    const renderer = createWorldRenderer(testWorld(), { timeOfDay: 13 });
    const sun = findSun(renderer.group);
    expect(sun).toBeTruthy();
    expect(sun!.shadow.autoUpdate).toBe(false);
    expect(sun!.shadow.needsUpdate).toBe(true);
    expect(renderer.consumeShadowRefresh()).toBe(true);
    expect(renderer.consumeShadowRefresh()).toBe(false);
    sun!.shadow.needsUpdate = false;
    renderer.setTimeOfDay(13);
    expect(sun!.shadow.needsUpdate).toBe(false);
    expect(renderer.consumeShadowRefresh()).toBe(false);
    renderer.setTimeOfDay(9);
    expect(sun!.shadow.needsUpdate).toBe(true);
    expect(renderer.consumeShadowRefresh()).toBe(true);
    renderer.dispose();
  });

  it("gates player-follow shadow rebakes in the world update path", () => {
    const renderer = createWorldRenderer(emptyWorldSnapshot(), { timeOfDay: 13 });
    const sun = findSun(renderer.group);
    renderer.update(0, "high", "summer", { cameraX: 0, cameraZ: 0 });
    renderer.consumeShadowRefresh();
    sun!.shadow.needsUpdate = false;

    renderer.update(1, "high", "summer", { cameraX: 0.08, cameraZ: 0 });
    expect(renderer.consumeShadowRefresh()).toBe(false);
    expect(sun!.shadow.needsUpdate).toBe(false);

    renderer.update(2, "high", "summer", { cameraX: 20, cameraZ: 0 });
    expect(renderer.consumeShadowRefresh()).toBe(true);
    expect(sun!.shadow.needsUpdate).toBe(true);
    renderer.dispose();
  });

  it("skips the sun shadow pass when the sun contributes nothing at night", () => {
    const renderer = createWorldRenderer(testWorld(), { timeOfDay: 13 });
    const sun = findSun(renderer.group);
    expect(sun!.castShadow).toBe(true);
    renderer.setTimeOfDay(1);
    expect(sun!.castShadow).toBe(false);
    expect(sun!.visible).toBe(false);
    renderer.setTimeOfDay(13);
    expect(sun!.castShadow).toBe(true);
    renderer.dispose();
  });

  it("scales the baked shadow map with quality and rebakes on season change", () => {
    const renderer = createWorldRenderer(testWorld(), { timeOfDay: 13 });
    const sun = findSun(renderer.group);
    expect(sun!.shadow.mapSize.x).toBe(2048);
    sun!.shadow.needsUpdate = false;
    renderer.update(1, "medium", "summer");
    expect(sun!.shadow.mapSize.x).toBe(1024);
    expect(sun!.shadow.needsUpdate).toBe(true);
    sun!.shadow.needsUpdate = false;
    renderer.update(2, "medium", "winter");
    expect(sun!.shadow.needsUpdate).toBe(true);
    renderer.update(3, "low", "winter");
    expect(sun!.castShadow).toBe(false);
    expect(sun!.shadow.needsUpdate).toBe(false);
    expect(sun!.shadow.mapSize.x).toBe(512);
    expect(sun!.shadow.camera.right).toBe(150);
    expect(ATMOSPHERE_UNIFORMS.surfaceDetail.value).toBe(0);
    renderer.update(4, "high", "winter");
    expect(ATMOSPHERE_UNIFORMS.surfaceDetail.value).toBe(1);
    renderer.dispose();
  });

  it("supports day-night lighting through setTimeOfDay", () => {
    const renderer = createWorldRenderer(testWorld());
    renderer.setTimeOfDay(12);
    renderer.update(1, "high", "summer");
    renderer.setTimeOfDay(1);
    renderer.update(2, "high", "summer");
    renderer.setSeason("winter");
    renderer.update(3, "low", "winter");
    renderer.dispose();
  });

  it("disposes without errors and clears the group", () => {
    const renderer = createWorldRenderer(testWorld());
    renderer.dispose();
    expect(renderer.group.children.length).toBe(0);
    renderer.update(0, "high", "summer");
  });
});

describe("geometry simplification", () => {
  it("drops collinear ring vertices but keeps corners", () => {
    const ring: [number, number][] = [
      [0, 0], [5, 0], [10, 0], [10, 10], [0, 10],
    ];
    const simplified = simplifyRing(ring, 0.4);
    expect(simplified.length).toBeLessThan(ring.length);
    expect(simplified).toContainEqual([10, 0]);
    expect(simplified.length).toBeGreaterThanOrEqual(3);
  });

  it("never degenerates below three vertices", () => {
    const triangle: [number, number][] = [[0, 0], [10, 0], [5, 8]];
    expect(simplifyRing(triangle, 5)).toHaveLength(3);
  });

  it("preserves polyline endpoints while decimating the middle", () => {
    const line: [number, number][] = [[0, 0], [1, 0.05], [2, -0.05], [3, 0], [10, 0]];
    const simplified = simplifyPolyline(line, 0.3);
    expect(simplified[0]).toEqual([0, 0]);
    expect(simplified[simplified.length - 1]).toEqual([10, 0]);
    expect(simplified.length).toBeLessThan(line.length);
  });
});

describe("createCollisionSystem", () => {
  it("pushes a circle out of a building footprint", () => {
    const collision = createCollisionSystem(testWorld());
    const hits = collision.resolveCircle(0, 52, 0.6);
    const rotunda = hits.find((h) => h.id === "rotunda");
    expect(rotunda).toBeTruthy();
    expect(rotunda!.depth).toBeGreaterThan(0.6);
    const dir = Math.hypot(rotunda!.normalX, rotunda!.normalZ);
    expect(dir).toBeCloseTo(1, 5);
  });

  it("resolves grazing contact with a wall line", () => {
    const collision = createCollisionSystem(testWorld());
    const hits = collision.resolveCircle(-59.5, 20, 0.5);
    const wall = hits.find((h) => h.id.startsWith("garden-wall"));
    expect(wall).toBeTruthy();
    expect(wall!.normalX).toBeGreaterThan(0.5);
  });

  it("returns no hits in open space", () => {
    const collision = createCollisionSystem(testWorld());
    expect(collision.resolveCircle(150, 150, 0.5)).toEqual([]);
  });

  it("raycasts down onto roofs and ground", () => {
    const collision = createCollisionSystem(testWorld());
    expect(collision.raycastDown(0, 52, 30)).toBe(20);
    expect(collision.raycastDown(150, 150, 30)).toBe(0);
    expect(collision.raycastDown(75, -65, 30)).toBe(10);
  });

  it("disposes", () => {
    const collision = createCollisionSystem(testWorld());
    collision.dispose();
    expect(collision.resolveCircle(0, 52, 0.6)).toEqual([]);
  });
});

describe("createBlobShadows", () => {
  it("packs mover shadows into one instanced draw and clamps at capacity", () => {
    const blobs = createBlobShadows(2);
    blobs.begin();
    blobs.add(1, 2, 0.6);
    blobs.add(-3, 8, 1.2);
    blobs.add(50, 50, 1);
    blobs.commit();
    expect(blobs.object.count).toBe(2);
    const m0 = new THREE.Matrix4();
    const m1 = new THREE.Matrix4();
    blobs.object.getMatrixAt(0, m0);
    blobs.object.getMatrixAt(1, m1);
    const position = new THREE.Vector3();
    position.setFromMatrixPosition(m0);
    expect(position.x).toBeCloseTo(1);
    expect(position.z).toBeCloseTo(2);
    position.setFromMatrixPosition(m1);
    expect(position.x).toBeCloseTo(-3);
    expect(position.z).toBeCloseTo(8);
    blobs.begin();
    blobs.commit();
    expect(blobs.object.count).toBe(0);
    blobs.dispose();
  });
});
