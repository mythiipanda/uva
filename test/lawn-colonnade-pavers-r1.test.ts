import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

describe("R1 Lawn colonnade photographic paver material", () => {
  it("keeps one dedicated paving mesh and migrates it to a bounded Standard-material photographic atlas path", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const mesh = result.group.getObjectByName("lawn-colonnade-herringbone-floors");
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    const paving = mesh as THREE.Mesh;
    expect(paving.geometry.getAttribute("position")?.count).toBeGreaterThan(8);
    expect(paving.geometry.getAttribute("uv")).toBeDefined();
    expect(paving.geometry.getAttribute("paverData")).toBeDefined();
    expect(Array.isArray(paving.material)).toBe(false);
    const material = paving.material as THREE.MeshStandardMaterial;
    expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(material.metalness).toBe(0);
    expect(material.name).toBe("lawn-colonnade-herringbone-material");
    expect(material.userData.uvaColonnadePaverScale).toBe("physical-meters-photographic-atlas-v1");
    expect(material.userData.uvaPaverPackedAtlas).toBeDefined();
    expect(material.userData.uvaPaverPackedAtlas.name).toContain("packed-atlas");
    expect(material.customProgramCacheKey()).toContain("r1brick1-standard-photographic-paver");
    materials.dispose();
  });
});
