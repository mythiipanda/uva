import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { decodeWorldPack } from "../src/game/world/pack";
import { encodeWorldPack } from "../scripts/lib/world-pack";

const ORDINARY_BUILDING_TRIANGLE_BUDGET = 1_250_000;
const WORLD_PACK_TOTAL_BYTE_BUDGET = 1_750_000 + 32 * 1024;
const FACADE_DEPTH_BASELINE_MESH_OBJECTS = 2_147;
const ALL_GROUNDS_COHORT_MESH_ALLOWANCE = 24;
const CUSTOM_LANDMARK_MESH_ALLOWANCE = 22;
// MC1 adds exactly three measured academic-court buildings. Each remains a separate evidence-carrying landmark group and uses the minimum two material meshes (masonry body + glazing). Fixed-view renderer proof shows triangles fall by 2,422 while visible draw calls rise only four per view, so these six objects are explicit evidence-backed cost rather than uncontrolled batching regression. GD adds two minimum-material Gooch/Dillard meshes while replacing measured ordinary extrusions; net non-ground object growth is one.
// R1WINTERLOD1 adds exactly three shared winter LOD instanced meshes per thirty production tree cells (90 total) even though only the active seasonal tier renders; object-count budget counts nodes, while renderer draw calls remain proved view-specific.
const TREE_SCAFFOLD_MESH_ALLOWANCE = 120;
// C1 replaces coplanar colonnade joint geometry with one bounded herringbone
// floor mesh; total Lawn triangles remain unchanged, but renderer object count
// increases by exactly one.
const CIRCULATION_REPLACEMENT_SURFACE_MESH_ALLOWANCE = 1;

describe("ordinary building architecture budgets", () => {
  it("keeps packed architecture metadata compact within the measured-terrain artifact", () => {
    const bytes = statSync("public/data/world.bin").size;
    const world = decodeWorldPack(readFileSync("public/data/world.bin"));
    const plainWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as ReturnType<typeof decodeWorldPack>;
    const withoutArchitecture = {
      ...plainWorld,
      buildings: plainWorld.buildings.map((building) => {
        const copy = { ...building };
        delete copy.architecture;
        return copy;
      }),
    };
    const architectureBytes = encodeWorldPack(plainWorld).byteLength - encodeWorldPack(withoutArchitecture).byteLength;

    expect(bytes).toBeLessThanOrEqual(WORLD_PACK_TOTAL_BYTE_BUDGET);
    expect(architectureBytes).toBeLessThanOrEqual(26_000);
    expect(world.buildings).toHaveLength(5_003);
    expect(world.buildings.every((building) => building.architecture !== undefined)).toBe(true);
  });

  it("keeps merged ordinary building geometry within the measured fidelity budget", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as ReturnType<typeof decodeWorldPack>;
    const withoutArchitecture = {
      ...world,
      buildings: world.buildings.map((building) => {
        const copy = { ...building };
        delete copy.architecture;
        return copy;
      }),
    };
    const renderer = createWorldRenderer(world);
    const triangles = renderer.stats.triangles;
    const materialCount = renderer.materials.all.length;
    const groundObjectObjects = new Set<object>();
    renderer.group.getObjectByName("ground-objects")?.traverse((object) => groundObjectObjects.add(object));
    let meshObjects = 0;
    renderer.group.traverse((object) => {
      if ((object as { isMesh?: boolean }).isMesh && !groundObjectObjects.has(object)) meshObjects += 1;
    });
    const groundObjectStats = renderer.stats.groundObjects;
    renderer.dispose();

    const fallbackRenderer = createWorldRenderer(withoutArchitecture);
    const fallbackTriangles = fallbackRenderer.stats.triangles;
    fallbackRenderer.dispose();

    expect(triangles).toBeLessThanOrEqual(ORDINARY_BUILDING_TRIANGLE_BUDGET);
    expect(triangles).toBeLessThan(fallbackTriangles);
    expect(meshObjects).toBeLessThanOrEqual(FACADE_DEPTH_BASELINE_MESH_OBJECTS + ALL_GROUNDS_COHORT_MESH_ALLOWANCE + CUSTOM_LANDMARK_MESH_ALLOWANCE + TREE_SCAFFOLD_MESH_ALLOWANCE + CIRCULATION_REPLACEMENT_SURFACE_MESH_ALLOWANCE);
    expect(groundObjectStats.drawCalls).toBeLessThanOrEqual(5);
    expect(groundObjectStats.triangles).toBeLessThanOrEqual(20_000);
    // NCGLAZE1 deliberately adds one dedicated opt-in transparent curtain-glass
    // material for the evidence-backed New Cabell enclosure, and NCMESH2 adds
    // exactly one dedicated opt-in matte mesh-fill material. Neither changes
    // ordinary-building mesh submission; renderer draw-call cost occurs only in
    // views where those single landmark meshes are frustum-visible.
    expect(materialCount).toBe(7);
  }, 90_000);
});

