import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS,
  MEMORIAL_ENSLAVED_LABORERS_EVIDENCE,
  memorialWallHeightAt,
} from "../src/game/world/landmarks/memorial-enslaved-laborers";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

function memorialWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  const memorial = world.landmarks.find((landmark) => landmark.id === "memorial-to-enslaved-laborers");
  if (memorial) snapshot.landmarks.push(structuredClone(memorial));
  return snapshot;
}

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

function angularDistance(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

function buildMemorial(withTerrain = false) {
  const materials = createWorldMaterials();
  const terrain = withTerrain ? createTerrainSampler(world.terrain) : undefined;
  const result = buildLandmarks(memorialWorld(), materials, terrain);
  const memorial = result.group.getObjectByName("landmark-memorial-to-enslaved-laborers");
  expect(memorial).toBeTruthy();
  return { materials, memorial: memorial! };
}

describe("Memorial to Enslaved Laborers reconstruction", () => {
  it("builds a bounded broken circular stone enclosure rather than the smooth cylinder/torus placeholder", () => {
    const { materials, memorial } = buildMemorial();
    expect(meshCount(memorial)).toBe(1);
    const triangles = triangleCount(memorial);
    expect(triangles).toBe(memorial.userData.triangleBudget.total);
    expect(triangles).toBeGreaterThan(3000);
    expect(triangles).toBeLessThan(4700);

    expect(memorial.userData.features).toMatchObject({
      brokenCircularStoneEnclosure: true,
      measuredRingDiameterMeters: 24.384,
      virginiaMistGranite: true,
      texturedConvexOuterWall: true,
      concaveMemoryWall: true,
      abstractMemoryMarksNoReadableNames: true,
      circularGatheringGround: true,
      waterTimelineTableAbstracted: true,
      southThresholdOpening: true,
      isabellaGibbonsPortraitAbstractedNotReproduced: true,
      measuredFacade: false,
    });
    materials.dispose();
  });

  it("keeps a walkable southern break while preserving wall thickness and a tapered sweeping height", () => {
    const { materials, memorial } = buildMemorial();
    const positions: [number, number, number][] = [];
    memorial.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const position = child.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) positions.push([position.getX(i), position.getY(i), position.getZ(i)]);
    });

    const openingHalf = ((MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.openingAngleDegrees / 2) * Math.PI) / 180;
    const highOpeningVertices = positions.filter(([x, y, z]) => {
      const radius = Math.hypot(x, z);
      if (y < 1.2 || radius < 9.5 || radius > 12.3) return false;
      return angularDistance(Math.atan2(z, x), MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.openingCenterRadians) < openingHalf;
    });
    expect(highOpeningVertices).toHaveLength(0);

    const oppositeOpening = MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.openingCenterRadians + Math.PI;
    const structuralWallRadii = positions
      .filter(([x, y, z]) => {
        const radius = Math.hypot(x, z);
        return y > -0.05 && radius > 9.5 && radius < 12.3
          && angularDistance(Math.atan2(z, x), oppositeOpening) < (20 * Math.PI) / 180;
      })
      .map(([x, , z]) => Math.hypot(x, z));
    expect(structuralWallRadii.length).toBeGreaterThan(80);
    expect(Math.max(...structuralWallRadii) - Math.min(...structuralWallRadii)).toBeGreaterThan(1.9);

    const heights = positions
      .filter(([x, y, z]) => Math.hypot(x, z) > 9.5 && Math.hypot(x, z) < 12.3 && y > 0.35)
      .map(([, y]) => y);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1.8);
    expect(memorialWallHeightAt(MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.openingCenterRadians)).toBeCloseTo(
      MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.minimumWallHeightMeters,
      5,
    );
    expect(memorialWallHeightAt(MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.openingCenterRadians + Math.PI)).toBeCloseTo(
      MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS.maximumWallHeightMeters,
      5,
    );
    materials.dispose();
  });

  it("contains visible abstract memory-mark and stone-groove color rhythm without text geometry or invented names", () => {
    const { materials, memorial } = buildMemorial();
    let darkDetailVertices = 0;
    memorial.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      expect(child.geometry.type).not.toBe("TextGeometry");
      const color = child.geometry.getAttribute("color");
      expect(color).toBeTruthy();
      for (let i = 0; i < color.count; i += 1) {
        if (color.getX(i) < 0.04 && color.getY(i) < 0.05 && color.getZ(i) < 0.055) darkDetailVertices += 1;
      }
    });
    expect(darkDetailVertices).toBeGreaterThan(900);
    expect(JSON.stringify(memorial.userData)).not.toMatch(/Jerry|Agnes|Billy|Isabella\s+Gibbons\s+quote/i);
    materials.dispose();
  });

  it("records measured, derived, and inferred evidence honestly", () => {
    const { materials, memorial } = buildMemorial(true);
    expect(memorial.userData.evidenceQuality).toContain("measured-ring");
    expect(memorial.userData.evidenceSources).toEqual(expect.arrayContaining([...MEMORIAL_ENSLAVED_LABORERS_EVIDENCE.sources]));
    expect(memorial.userData.evidenceSources.join(" ")).toContain("howeleryoon.com/work/36/memorial-to-enslaved-laborers-at-uva");
    expect(memorial.userData.evidenceNotes.measured.join(" ")).toContain("80 ft");
    expect(memorial.userData.evidenceNotes.measured.join(" ")).toContain("Virginia Mist granite");
    expect(memorial.userData.evidenceNotes.derived.join(" ")).toContain("derived from published architect photographs");
    expect(memorial.userData.evidenceNotes.inferred.join(" ")).toContain("without inventing names");
    expect(memorial.userData.features.terrainConformingContact).toBe(true);
    materials.dispose();
  });
});
