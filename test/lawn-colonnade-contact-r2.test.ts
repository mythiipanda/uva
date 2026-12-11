import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  buildColonnadeContactTableData,
  colonnadeContactLatticeIndex,
  colonnadeContactLatticeT,
  colonnadeContactOcclusion,
  createColonnadeContactTexture,
  exactContactColumns,
  LAWN_COLONNADE_CONTACT_MODEL,
  nearestExactContactColumn,
} from "../src/game/world/landmarks/lawn-colonnade-contact";
import { buildLawnSection, colonnadeColumnPositions, colonnadeStripEdgesAt } from "../src/game/world/lawn-section";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const section = buildLawnSection(world)!;

function tablePresence(data: Float32Array, side: -1 | 1, latticeIndex: number): number {
  const row = side === -1 ? 0 : 1;
  return data[(row * LAWN_COLONNADE_CONTACT_MODEL.tableWidth + latticeIndex) * 4]!;
}

describe("R2 Lawn colonnade exact contact ownership", () => {
  it("uses the existing generated column counts and interruption-filtered lattice as its only column source", () => {
    expect(colonnadeColumnPositions(section, -1)).toHaveLength(56);
    expect(colonnadeColumnPositions(section, 1)).toHaveLength(59);
    expect(section.colonnadePavilionInterruptions.length).toBeGreaterThan(0);

    const data = buildColonnadeContactTableData(section);
    for (const side of [-1, 1] as const) {
      let interruptionSlots = 0;
      for (const interruption of section.colonnadePavilionInterruptions.filter((entry) => entry.side === side)) {
        const first = Math.ceil((interruption.minT - LAWN_COLONNADE_CONTACT_MODEL.latticeStartT) / LAWN_COLONNADE_CONTACT_MODEL.spacingMeters);
        const last = Math.floor((interruption.maxT - LAWN_COLONNADE_CONTACT_MODEL.latticeStartT) / LAWN_COLONNADE_CONTACT_MODEL.spacingMeters);
        for (let index = first; index <= last; index += 1) {
          interruptionSlots += 1;
          expect(tablePresence(data, side, index), `${side} lattice ${index} in ${interruption.pavilionId}`).toBe(0);
        }
      }
      expect(interruptionSlots).toBeGreaterThan(0);
    }
  });

  it("packs exact floor-local centers into one nearest-filtered 4 KiB ownership table", () => {
    const texture = createColonnadeContactTexture(section);
    expect(texture).toBeInstanceOf(THREE.DataTexture);
    expect(texture.image.width).toBe(128);
    expect(texture.image.height).toBe(2);
    expect((texture.image.data as Float32Array).byteLength).toBe(4096);
    expect((texture.image.data as Float32Array).byteLength).toBeLessThanOrEqual(16 * 1024);
    expect(texture.minFilter).toBe(THREE.NearestFilter);
    expect(texture.magFilter).toBe(THREE.NearestFilter);
    expect(texture.generateMipmaps).toBe(false);

    const data = texture.image.data as Float32Array;
    for (const side of [-1, 1] as const) {
      const strip = section.colonnadeStrips[side]!;
      const columns = exactContactColumns(section, side);
      expect(columns.length).toBeGreaterThan(40);
      const sample = columns.find((column) => column.t > Math.max(40, strip.minT) && column.t < Math.min(170, strip.maxT))!;
      const index = colonnadeContactLatticeIndex(sample.t);
      const row = side === -1 ? 0 : 1;
      const offset = (row * LAWN_COLONNADE_CONTACT_MODEL.tableWidth + index) * 4;
      expect(data[offset]).toBe(1);
      expect(data[offset + 1]).toBeCloseTo(sample.lateralMeters, 6);
      expect(data[offset + 2]).toBeCloseTo(colonnadeContactLatticeT(index), 5);
    }
  });

  it("produces peak column-foot occlusion only at exact present columns and zero in pavilion gaps", () => {
    for (const side of [-1, 1] as const) {
      const columns = exactContactColumns(section, side);
      const column = columns.find((entry) => entry.t > 60 && entry.t < 85)!;
      const strip = section.colonnadeStrips[side]!;
      const edges = colonnadeStripEdgesAt(strip, column.t)!;
      const width = Math.abs(edges.rearL - edges.frontL);
      const nearest = nearestExactContactColumn(columns, column.t);
      const peak = colonnadeContactOcclusion(column.lateralMeters, column.t, width, nearest);
      expect(peak.columnFoot).toBeCloseTo(LAWN_COLONNADE_CONTACT_MODEL.columnFootCap, 5);
      const away = colonnadeContactOcclusion(column.lateralMeters + LAWN_COLONNADE_CONTACT_MODEL.columnOuterMeters + 0.08, column.t, width, nearest);
      expect(away.columnFoot).toBe(0);

      const interruption = section.colonnadePavilionInterruptions.find((entry) => entry.side === side)!;
      const gapT = (interruption.minT + interruption.maxT) / 2;
      const gapIndex = colonnadeContactLatticeIndex(gapT);
      const data = buildColonnadeContactTableData(section);
      // If the exact center falls between lattice samples, scan the interruption;
      // every lattice slot inside it must remain absent rather than reconstructed.
      for (let index = Math.ceil((interruption.minT - LAWN_COLONNADE_CONTACT_MODEL.latticeStartT) / LAWN_COLONNADE_CONTACT_MODEL.spacingMeters); index <= Math.floor((interruption.maxT - LAWN_COLONNADE_CONTACT_MODEL.latticeStartT) / LAWN_COLONNADE_CONTACT_MODEL.spacingMeters); index += 1) {
        expect(tablePresence(data, side, index)).toBe(0);
      }
      expect(Number.isFinite(gapIndex)).toBe(true);
    }
  });

  it("keeps rear-wall contact narrow, symmetric, continuous, capped, and absent at the open edge", () => {
    const width = 2.72;
    expect(colonnadeContactOcclusion(0, 80, width, null).combined).toBe(0);
    expect(colonnadeContactOcclusion(width - 0.71, 80, width, null).rearWall).toBe(0);
    expect(colonnadeContactOcclusion(width - 0.12, 80, width, null).rearWall).toBeGreaterThan(0.15);
    expect(colonnadeContactOcclusion(width - 0.24, 80, width, null).rearWall).toBeCloseTo(LAWN_COLONNADE_CONTACT_MODEL.rearWallCap, 5);
    expect(colonnadeContactOcclusion(width - 0.35, 80, width, null).rearWall).toBeCloseTo(LAWN_COLONNADE_CONTACT_MODEL.rearWallCap, 5);
    expect(colonnadeContactOcclusion(width, 80, width, null).rearWall).toBe(0);

    const column = { t: 75.36, lateralMeters: 0.5 };
    const plus = colonnadeContactOcclusion(column.lateralMeters + 0.2, column.t + 0.2, width, column).combined;
    const minus = colonnadeContactOcclusion(column.lateralMeters - 0.2, column.t - 0.2, width, column).combined;
    expect(plus).toBeCloseTo(minus, 6);
    const eps = 1e-5;
    const a = colonnadeContactOcclusion(column.lateralMeters + 0.3, column.t, width, column).combined;
    const b = colonnadeContactOcclusion(column.lateralMeters + 0.3 + eps, column.t, width, column).combined;
    expect(Math.abs(a - b)).toBeLessThan(0.001);

    const deepColumn = { t: 80, lateralMeters: width };
    expect(colonnadeContactOcclusion(width, 80, width, deepColumn).combined).toBeLessThanOrEqual(LAWN_COLONNADE_CONTACT_MODEL.combinedCap);
  });

  it("remains local to the single dedicated paving mesh/material without geometry or material proliferation", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const mesh = result.group.getObjectByName("lawn-colonnade-herringbone-floors") as THREE.Mesh;
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    expect(Array.isArray(mesh.material)).toBe(false);
    const material = mesh.material as THREE.MeshStandardMaterial;
    expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(material.name).toBe("lawn-colonnade-herringbone-material");
    expect(material.userData.uvaPaverContactTable).toBeInstanceOf(THREE.DataTexture);
    expect(material.userData.uvaPaverContactProof).toMatchObject({ tableWidth: 128, tableRows: 2, gpuBytes: 4096, rearWallCap: 0.22, columnFootCap: 0.18, combinedCap: 0.3 });
    expect(material.userData.uvaColonnadePaverScale).toBe("physical-meters-photographic-atlas-v1");
    expect(mesh.geometry.getAttribute("position").count).toBe(mesh.geometry.getAttribute("paverData").count);
    materials.dispose();
  });
});
