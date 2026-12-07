import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { createCollisionSystem } from "../src/game/world/collision";
import { ChunkBuilder } from "../src/game/world/chunks";
import {
  applyOHillObservatoryMassingOverride,
  pushOHillObservatory,
  shouldUseAuthoredOHillObservatory,
  worldContainsOHillObservatorySite,
} from "../src/game/world/districts/ohill-observatory";
import {
  MCCORMICK_OBSERVATORY_EVIDENCE,
  MCCORMICK_OBSERVATORY_OSM_FOOTPRINT,
  MCCORMICK_OBSERVATORY_OSM_WAY_ID,
  OHILL_FALSE_OBSERVATORY_CANDIDATE_ID,
} from "../src/game/world/districts/ohill-observatory-evidence";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { decodeWorldPack } from "../src/game/world/pack";
import type { WorldSnapshot } from "../src/types/world";

function loadWorld(): WorldSnapshot {
  return JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
}

function buildObservatoryOnly() {
  const world = loadWorld();
  const terrain = createTerrainSampler(world.terrain);
  const chunks = new ChunkBuilder(128);
  const summary = pushOHillObservatory(chunks, terrain);
  const materials = {
    solid: new THREE.MeshStandardMaterial(),
    water: new THREE.MeshStandardMaterial(),
    window: new THREE.MeshStandardMaterial(),
  };
  const built = chunks.build(materials);
  return { summary, built, materials };
}

describe("McCormick Observatory evidence audit", () => {
  it("explicitly rejects the production snapshot's false observatory candidate", () => {
    const audit = MCCORMICK_OBSERVATORY_EVIDENCE.find((item) => item.id === "false-candidate-is-omerf");
    expect(audit).toBeDefined();
    expect(audit?.classification).toBe("derived");
    expect(audit?.statement).toContain("Observatory Mountain Engineering Research Facility");
    expect(audit?.source.objectId).toBe(OHILL_FALSE_OBSERVATORY_CANDIDATE_ID);
  });

  it("keeps measured, derived, inferred, and authored-design claims distinguishable", () => {
    const classes = new Set(MCCORMICK_OBSERVATORY_EVIDENCE.map((item) => item.classification));
    expect(classes.has("measured")).toBe(true);
    expect(classes.has("derived")).toBe(true);
    expect(classes.has("inferred")).toBe(true);
    expect(classes.has("authored-design")).toBe(true);

    const dome = MCCORMICK_OBSERVATORY_EVIDENCE.find((item) => item.id === "dome-diameter-and-apertures");
    expect(dome?.classification).toBe("measured");
    expect(dome?.statement).toContain("45 feet");
    expect(dome?.statement).toContain("three six-foot apertures");

    const proportions = MCCORMICK_OBSERVATORY_EVIDENCE.find((item) => item.id === "vertical-proportions");
    expect(proportions?.classification).toBe("inferred");
    expect(proportions?.statement).toContain("not represented as surveyed elevations");

    for (const item of MCCORMICK_OBSERVATORY_EVIDENCE) {
      expect(item.limitations.length, item.id).toBeGreaterThan(0);
    }
  });

  it("uses the compact true observatory footprint rather than the false 60 m research-factory outline", () => {
    const xs = MCCORMICK_OBSERVATORY_OSM_FOOTPRINT.map(([x]) => x);
    const zs = MCCORMICK_OBSERVATORY_OSM_FOOTPRINT.map(([, z]) => z);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(30);
    expect(Math.max(...zs) - Math.min(...zs)).toBeLessThan(32);
    expect(Math.min(...xs)).toBeLessThan(-1675);
    expect(Math.max(...zs)).toBeGreaterThan(318);
  });
});

describe("McCormick Observatory massing override", () => {
  it("compiles the false candidate as OMERF service massing without observatory identity", () => {
    const world = loadWorld();
    const source = world.buildings.find((building) => building.id === OHILL_FALSE_OBSERVATORY_CANDIDATE_ID);
    expect(source).toBeDefined();
    expect(source?.landmarkId).toBeUndefined();
    expect(source?.kind).toBe("service");
    expect(source?.height).toBeLessThan(6);
    expect(source?.material).toBe("concrete");
    expect(source?.roof).toBe("flat");
    expect(source?.nameIndex).toBeDefined();
    expect(world.names[source!.nameIndex!]).toBe("Observatory Mountain Engineering Research Facility");

    expect(applyOHillObservatoryMassingOverride(source!)).toBe(source);

    const staleLinked = {
      ...source!,
      kind: "landmark" as const,
      height: 12,
      material: "unknown" as const,
      landmarkId: "observatory-hill",
    };
    const corrected = applyOHillObservatoryMassingOverride(staleLinked);
    expect(corrected).not.toBe(staleLinked);
    expect(corrected.landmarkId).toBeUndefined();
    expect(corrected.kind).toBe("service");
    expect(corrected.height).toBeLessThan(6);
    expect(corrected.material).toBe("concrete");
    expect(corrected.footprint).toEqual(source?.footprint);
  });

  it("compiles the pinned McCormick Observatory way as a colliding, unlinked named building", () => {
    const world = loadWorld();
    const source = world.buildings.find((building) => building.id === MCCORMICK_OBSERVATORY_OSM_WAY_ID);
    expect(source).toBeDefined();
    expect(source?.landmarkId).toBeUndefined();
    expect(source?.kind).toBe("academic");
    expect(source?.roof).toBe("dome");
    expect(source?.material).toBe("brick");
    expect(source?.levels).toBe(2);
    expect(source?.height).toBeGreaterThan(7);
    expect(source?.height).toBeLessThan(10);
    expect(world.names[source!.nameIndex!]).toBe("Leander McCormick Observatory");
    expect(world.landmarks.find((landmark) => landmark.id === "observatory-hill")?.position).toEqual([
      expect.closeTo(-1662.65, 2),
      expect.closeTo(314.05, 2),
    ]);

    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const terrainY = terrain.sampleHeight(-1662.65, 314.05);
    expect(collision.raycastDown(-1662.65, 314.05, terrainY + 80)).toBeGreaterThan(terrainY + 6);
    collision.dispose();
  });

  it("does not touch unrelated buildings", () => {
    const world = loadWorld();
    const dining = world.buildings.find((building) => building.id === "w44528179")!;
    expect(applyOHillObservatoryMassingOverride(dining)).toBe(dining);
  });

  it("preserves lazily decoded packed footprints through the false-candidate override", () => {
    const packed = decodeWorldPack(readFileSync("public/data/world.bin"));
    const source = packed.buildings.find((building) => building.id === OHILL_FALSE_OBSERVATORY_CANDIDATE_ID)!;
    const corrected = applyOHillObservatoryMassingOverride(source);
    expect(corrected.footprint).toEqual(source.footprint);
    expect(corrected.footprint.length).toBeGreaterThanOrEqual(3);
  });
});

describe("McCormick Observatory geometry", () => {
  it("scopes the fixed reconstruction to snapshots that contain its measured site", () => {
    const world = loadWorld();
    const observatory = world.buildings.find((building) => building.id === MCCORMICK_OBSERVATORY_OSM_WAY_ID)!;
    expect(worldContainsOHillObservatorySite(world.bounds)).toBe(true);
    expect(worldContainsOHillObservatorySite({ minX: -600, minZ: -600, maxX: 600, maxZ: 600 })).toBe(false);
    expect(shouldUseAuthoredOHillObservatory(observatory, world.bounds)).toBe(true);
    expect(shouldUseAuthoredOHillObservatory(observatory, { minX: -600, minZ: -600, maxX: 600, maxZ: 600 })).toBe(false);
  });

  it("emits evidence-classified dome, drum, slits, buttresses, arched windows, entrance, and restrained additions", () => {
    const { summary, built, materials } = buildObservatoryOnly();
    expect(summary.triangles).toBeGreaterThan(1_000);
    expect(summary.triangles).toBeLessThanOrEqual(1_900);
    expect(summary.drumSegments).toBe(24);
    expect(summary.domeTriangles).toBeGreaterThan(450);
    expect(summary.domeSlits).toBe(3);
    expect(summary.buttresses).toBe(16);
    expect(summary.drumWindows).toBe(8);
    expect(summary.blindArches).toBe(8);
    expect(summary.wingMasses).toBe(3);
    expect(summary.wingWindows).toBe(4);
    expect(summary.entranceArch).toBe(true);
    expect(summary.chimney).toBe(true);
    expect(summary.footprintVertices).toBe(MCCORMICK_OBSERVATORY_OSM_FOOTPRINT.length);
    expect(built.triangles).toBe(summary.triangles);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    materials.solid.dispose();
    materials.water.dispose();
    materials.window.dispose();
  });

  it("places a circular metal dome and masonry drum at the true Observatory Hill site", () => {
    const { summary, built, materials } = buildObservatoryOnly();
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let maxY = -Infinity;
    let drumVertices = 0;
    let falseCandidateVertices = 0;
    let upFacingDomeVertices = 0;

    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const positions = object.geometry.getAttribute("position");
      const normals = object.geometry.getAttribute("normal");
      const count = object.geometry.index?.count ?? positions.count;
      for (let corner = 0; corner < count; corner += 1) {
        const i = object.geometry.index ? object.geometry.index.array[corner]! : corner;
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
        maxY = Math.max(maxY, y);
        if (Math.hypot(x + 1662.65, z - 314.05) < 7.4 && y > 90) drumVertices += 1;
        if (x > -1585 && x < -1515 && z > -10 && z < 42) falseCandidateVertices += 1;
        if (Math.hypot(x + 1662.65, z - 314.05) < 7.2 && normals.getY(i) > 0.4) upFacingDomeVertices += 1;
      }
    });

    expect(minX).toBeGreaterThan(-1685);
    expect(maxX).toBeLessThan(-1650);
    expect(minZ).toBeGreaterThan(289);
    expect(maxZ).toBeLessThan(322);
    expect(maxY).toBeGreaterThan(98.5);
    expect(drumVertices).toBeGreaterThan(30);
    expect(upFacingDomeVertices).toBeGreaterThan(40);
    expect(falseCandidateVertices).toBe(0);
    expect(summary.triangles).toBeLessThanOrEqual(1_900);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    materials.solid.dispose();
    materials.water.dispose();
    materials.window.dispose();
  });

  it("keeps the full renderer within budget without a duplicate generic observatory extrusion", () => {
    const world = loadWorld();
    const renderer = createWorldRenderer(world);
    const withoutImportedWay = createWorldRenderer({
      ...world,
      buildings: world.buildings.filter((building) => building.id !== MCCORMICK_OBSERVATORY_OSM_WAY_ID),
    });
    expect(renderer.stats.triangles).toBeLessThan(1_250_000);
    expect(renderer.stats.triangles).toBe(withoutImportedWay.stats.triangles);
    renderer.dispose();
    withoutImportedWay.dispose();
  }, 60_000);
});
