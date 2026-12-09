import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { buildLawnSection, colonnadeStripPositionAt } from "../src/game/world/lawn-section";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

describe("Lawn colonnade terrain subgrade ownership", () => {
  it("emits no upward grass-colored or mixed-grass terrain triangles inside either covered strip", () => {
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrainGroup = buildTerrain(world, chunks, materials, undefined, { hardscape: false, groundDetail: true });
    const sampler = createTerrainSampler(world.terrain);
    const section = buildLawnSection(world, sampler)!;
    const report = new Map<number, { upward: number; green: number; mixed: number }>([
      [-1, { upward: 0, green: 0, mixed: 0 }],
      [1, { upward: 0, green: 0, mixed: 0 }],
    ]);
    terrainGroup.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.includes("terrain")) return;
      const position = object.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
      const color = object.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
      const normal = object.geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
      const index = object.geometry.index;
      if (!position || !color || !index) return;
      for (let triangle = 0; triangle < index.count; triangle += 3) {
        const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)];
        let x = 0;
        let z = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        let ny = 0;
        for (const id of ids) {
          x += position.getX(id) / 3;
          z += position.getZ(id) / 3;
          r += color.getX(id) / 3;
          g += color.getY(id) / 3;
          b += color.getZ(id) / 3;
          ny += (normal?.getY(id) ?? 1) / 3;
        }
        if (ny < 0.45) continue;
        const strip = colonnadeStripPositionAt(section, x, z, 0);
        if (!strip) continue;
        const sideReport = report.get(strip.side)!;
        sideReport.upward += 1;
        const centroidGreen = g > r * 1.08 && g > b * 1.08;
        const anyVertexGreen = ids.some((id) => color.getY(id) > color.getX(id) * 1.08 && color.getY(id) > color.getZ(id) * 1.08);
        if (centroidGreen) sideReport.green += 1;
        if (!centroidGreen && anyVertexGreen) sideReport.mixed += 1;
      }
    });
    for (const side of [-1, 1] as const) {
      const sideReport = report.get(side)!;
      expect(sideReport.upward).toBeGreaterThan(100);
      expect(sideReport.green).toBe(0);
      expect(sideReport.mixed).toBe(0);
    }
    materials.dispose();
  });
});
