import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  applyOHillMassingOverride,
  GOOCH_DILLARD_IDS,
  HEREFORD_HOUSE_IDS,
  OHILL_RETAINING_WALL_HEIGHT,
  pushOHillDistrictDetail,
} from "../src/game/world/districts/ohill";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { decodeWorldPack } from "../src/game/world/pack";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { buildWorldSnapshot } from "../scripts/lib/world-build";
import type { OsmElement } from "../scripts/lib/osm";
import type { WorldSnapshot } from "../src/types/world";

function loadWorld(): WorldSnapshot {
  return JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
}

function forEachGeometryCorner(geometry: THREE.BufferGeometry, callback: (vertexIndex: number) => void): void {
  if (geometry.index) {
    for (let corner = 0; corner < geometry.index.count; corner += 1) callback(geometry.index.array[corner]!);
    return;
  }
  const positions = geometry.getAttribute("position");
  for (let vertexIndex = 0; vertexIndex < positions.count; vertexIndex += 1) callback(vertexIndex);
}

describe("O'Hill district massing overrides", () => {
  it("flattens the documented brick dining and residential masses without touching the corrected OMERF service building", () => {
    const world = loadWorld();
    const dining = applyOHillMassingOverride(world.buildings.find((building) => building.id === "w44528179")!);
    expect(dining.roof).toBe("flat");
    expect(dining.material).toBe("brick");
    expect(dining.architecture?.confidence).toBe("manual");
    expect(dining.architecture?.opening).toBe("blank");

    for (const id of [...GOOCH_DILLARD_IDS, ...HEREFORD_HOUSE_IDS]) {
      const source = world.buildings.find((building) => building.id === id);
      expect(source, id).toBeDefined();
      const overridden = applyOHillMassingOverride(source!);
      expect(overridden.roof, id).toBe("flat");
      expect(overridden.material, id).toBe("brick");
      expect(overridden.architecture?.typology, id).toBe("residential-college");
    }

    const omerf = world.buildings.find((building) => building.id === "w44528715")!;
    expect(applyOHillMassingOverride(omerf)).toBe(omerf);
  });

  it("preserves lazily decoded packed footprints and holes through massing overrides", () => {
    const packed = decodeWorldPack(readFileSync("public/data/world.bin"));
    const source = packed.buildings.find((building) => building.id === "w44528179")!;
    const overridden = applyOHillMassingOverride(source);
    expect(overridden.footprint).toEqual(source.footprint);
    expect(overridden.holes).toEqual(source.holes);
    expect(overridden.footprint.length).toBeGreaterThanOrEqual(3);
  });

  it("preserves the same narrow overrides when world data is regenerated", () => {
    const element: OsmElement = {
      type: "way",
      id: 44528276,
      geometry: [
        { lat: 38.029, lon: -78.517 },
        { lat: 38.029, lon: -78.5168 },
        { lat: 38.0292, lon: -78.5168 },
        { lat: 38.0292, lon: -78.517 },
        { lat: 38.029, lon: -78.517 },
      ],
      tags: { building: "dormitory", "building:levels": "4", name: "Gooch Houses" },
    };
    const { world } = buildWorldSnapshot([element]);
    const gooch = world.buildings.find((building) => building.id === "w44528276");
    expect(gooch?.roof).toBe("flat");
    expect(gooch?.height).toBeCloseTo(13.5, 1);
    expect(gooch?.material).toBe("brick");
    expect(gooch?.architecture?.typology).toBe("residential-college");
    expect(gooch?.architecture?.confidence).toBe("manual");
  });
});

describe("O'Hill district detail geometry", () => {
  it("emits evidence-backed facade, terrain-contact, retaining, stair, and Runk curtain features within a bounded cost", () => {
    const world = loadWorld();
    const terrain = createTerrainSampler(world.terrain);
    const chunks = new ChunkBuilder(128);
    const summary = pushOHillDistrictDetail(chunks, world, terrain);

    expect(summary.diningWindowBays).toBe(10);
    expect(summary.roofMonitor).toBe(true);
    expect(summary.runkCurtainPanels).toBe(6);
    expect(summary.balconyCount).toBeGreaterThan(8);
    expect(summary.terrainContactEdges).toBeGreaterThan(7);
    expect(summary.retainingWallSegments).toBeGreaterThan(5);
    expect(summary.stairTreads).toBe(0);
    expect(summary.grandStairSegments).toBe(4);
    expect(summary.entranceEmphases).toBe(5);
    expect(summary.triangles).toBeGreaterThan(500);
    expect(summary.triangles).toBeLessThan(4_000);

    const materials = {
      solid: new THREE.MeshStandardMaterial(),
      water: new THREE.MeshStandardMaterial(),
      window: new THREE.MeshStandardMaterial(),
    };
    const built = chunks.build(materials);
    expect(built.triangles).toBe(summary.triangles);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let diningGeometry = false;
    let housingGeometry = false;
    let runkGeometry = false;
    let diningSouthFacingNormals = 0;
    let diningNorthFacingNormals = 0;
    let runkNorthFacingNormals = 0;
    let runkSouthFacingNormals = 0;
    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const positions = object.geometry.getAttribute("position");
      const normals = object.geometry.getAttribute("normal");
      const isWindow = object.name.endsWith("-window");
      forEachGeometryCorner(object.geometry, (i) => {
        const x = positions.getX(i);
        const z = positions.getZ(i);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
        diningGeometry ||= x > -1080 && x < -975 && z > 60 && z < 130;
        housingGeometry ||= x > -1460 && x < -1120 && z > 560 && z < 790;
        runkGeometry ||= x > -1405 && x < -1310 && z > 715 && z < 780;
        if (isWindow && x > -1070 && x < -985 && z > 85 && z < 125) {
          if (normals.getZ(i) > 0) diningSouthFacingNormals += 1;
          else diningNorthFacingNormals += 1;
        }
        if (isWindow && x > -1370 && x < -1325 && z > 720 && z < 738) {
          if (normals.getZ(i) < 0) runkNorthFacingNormals += 1;
          else runkSouthFacingNormals += 1;
        }
      });
    });
    expect(minX).toBeGreaterThan(-1510);
    expect(maxX).toBeLessThan(-920);
    expect(minZ).toBeGreaterThan(0);
    expect(maxZ).toBeLessThan(830);
    expect(diningGeometry).toBe(true);
    expect(housingGeometry).toBe(true);
    expect(runkGeometry).toBe(true);
    expect(diningSouthFacingNormals).toBeGreaterThan(50);
    expect(diningNorthFacingNormals).toBe(0);
    expect(runkNorthFacingNormals).toBeGreaterThan(20);
    expect(runkSouthFacingNormals).toBe(0);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    materials.solid.dispose();
    materials.water.dispose();
    materials.window.dispose();
  });

  it("keeps the full renderer below the existing triangle budget after adding the district slice", () => {
    const world = loadWorld();
    const renderer = createWorldRenderer(world);
    expect(renderer.stats.triangles).toBeLessThan(1_250_000);
    renderer.dispose();
  }, 30_000);
});

describe("O'Hill terrain-contact collision", () => {
  it("raises collision for documented district retaining fragments to the rendered cap height", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -20, minZ: -20, maxX: 20, maxZ: 20 };
    world.lines.push({ id: "w765540080", points: [[0, -10], [0, 10]], kind: "wall", width: 0.4 });
    const collision = createCollisionSystem(world);
    expect(collision.raycastDown(0, 0, 5)).toBe(OHILL_RETAINING_WALL_HEIGHT);
    collision.dispose();
  });
});
