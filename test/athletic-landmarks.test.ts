import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { BRICK, BRICK_DARK, COLUMN_WHITE, CONCRETE, PLAZA, ROOF_DARK, TRIM_WHITE } from "../src/game/materials/palette";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { ATHLETIC_FRONTAGE_HINTS, JPJ_ARENA_FRAME, SCOTT_STADIUM_FRAME } from "../src/game/world/landmarks/athletic";
import { measureTerrainPad, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const scottLandmark = world.landmarks.find((candidate) => candidate.id === "scott-stadium")!;
const jpjLandmark = world.landmarks.find((candidate) => candidate.id === "john-paul-jones-arena")!;
const jpjBuilding = world.buildings.find((building) => building.landmarkId === "john-paul-jones-arena")!;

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

function localBounds(object: THREE.Object3D): THREE.Box3 {
  const bounds = new THREE.Box3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.computeBoundingBox();
    bounds.union(child.geometry.boundingBox!);
  });
  return bounds;
}

function materialAreas(object: THREE.Object3D, materials: WorldMaterials): { grass: number; brick: number; white: number; seat: number; dark: number; glass: number } {
  const areas = { grass: 0, brick: 0, white: 0, seat: 0, dark: 0, glass: 0 };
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
      const sum = r + g + bl;
      const spread = Math.max(r, g, bl) - Math.min(r, g, bl);
      if (child.material === materials.window) areas.glass += area;
      else if (g > r * 1.5 && g > bl * 1.8) areas.grass += area;
      else if (r > g * 2 && g > bl * 1.2) areas.brick += area;
      else if (Math.min(r, g, bl) > 0.56 && spread < 0.18) areas.white += area;
      else if (sum < 0.22) areas.dark += area;
      else if (spread < 0.12 && sum > 0.45 && sum < 1.5) areas.seat += area;
    }
  });
  return areas;
}

function coloredVertexCount(
  object: THREE.Object3D,
  hex: number,
  predicate: (x: number, y: number, z: number) => boolean,
): number {
  const color = new THREE.Color(hex);
  const target = [color.r, color.g, color.b];
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 1) {
      const close =
        Math.abs(colors.getX(i) - target[0]!) < 0.01 &&
        Math.abs(colors.getY(i) - target[1]!) < 0.01 &&
        Math.abs(colors.getZ(i) - target[2]!) < 0.01;
      if (close && predicate(positions.getX(i), positions.getY(i), positions.getZ(i))) count += 1;
    }
  });
  return count;
}

function coloredTriangleCount(
  object: THREE.Object3D,
  hex: number,
  predicate: (x: number, y: number, z: number) => boolean,
): number {
  const color = new THREE.Color(hex);
  const target = [color.r, color.g, color.b];
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 3) {
      const close =
        Math.abs(colors.getX(i) - target[0]!) < 0.01 &&
        Math.abs(colors.getY(i) - target[1]!) < 0.01 &&
        Math.abs(colors.getZ(i) - target[2]!) < 0.01;
      if (!close) continue;
      const x = (positions.getX(i) + positions.getX(i + 1) + positions.getX(i + 2)) / 3;
      const y = (positions.getY(i) + positions.getY(i + 1) + positions.getY(i + 2)) / 3;
      const z = (positions.getZ(i) + positions.getZ(i + 1) + positions.getZ(i + 2)) / 3;
      if (predicate(x, y, z)) count += 1;
    }
  });
  return count;
}

function coloredDiagonalTriangleCount(
  object: THREE.Object3D,
  hex: number,
  predicate: (x: number, y: number, z: number) => boolean,
): number {
  const color = new THREE.Color(hex);
  const target = [color.r, color.g, color.b];
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 3) {
      const close =
        Math.abs(colors.getX(i) - target[0]!) < 0.01 &&
        Math.abs(colors.getY(i) - target[1]!) < 0.01 &&
        Math.abs(colors.getZ(i) - target[2]!) < 0.01;
      if (!close) continue;
      const points = [0, 1, 2].map((offset) => ({
        x: positions.getX(i + offset),
        y: positions.getY(i + offset),
        z: positions.getZ(i + offset),
      }));
      const x = (points[0]!.x + points[1]!.x + points[2]!.x) / 3;
      const y = (points[0]!.y + points[1]!.y + points[2]!.y) / 3;
      const z = (points[0]!.z + points[1]!.z + points[2]!.z) / 3;
      if (!predicate(x, y, z)) continue;
      const us = points.map((point) => point.x * SCOTT_STADIUM_FRAME.ux + point.z * SCOTT_STADIUM_FRAME.uz);
      const ys = points.map((point) => point.y);
      const uRange = Math.max(...us) - Math.min(...us);
      const yRange = Math.max(...ys) - Math.min(...ys);
      if (uRange > 0.5 && yRange > 0.5) count += 1;
    }
  });
  return count;
}

function athleticWorld(id: "scott-stadium" | "john-paul-jones-arena"): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.landmarks.push(structuredClone(id === "scott-stadium" ? scottLandmark : jpjLandmark));
  if (id === "john-paul-jones-arena") snapshot.buildings.push(structuredClone(jpjBuilding));
  return snapshot;
}

function sampler(sampleHeight: (x: number, z: number) => number): TerrainSampler {
  return { terrain: undefined, hasTerrain: true, sampleHeight, cellSizeAt: () => 10 };
}

function scottFrameUv(x: number, z: number): { u: number; v: number } {
  return {
    u: x * SCOTT_STADIUM_FRAME.ux + z * SCOTT_STADIUM_FRAME.uz,
    v: x * SCOTT_STADIUM_FRAME.vx + z * SCOTT_STADIUM_FRAME.vz,
  };
}

function scottBowlVertexCounts(object: THREE.Object3D): { northOpen: number; southClosed: number } {
  const counts = { northOpen: 0, southClosed: 0 };
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i += 1) {
      const { u, v } = scottFrameUv(positions.getX(i), positions.getZ(i));
      const y = positions.getY(i);
      if (Math.abs(u) >= 38 || y <= 7 || y >= 16) continue;
      if (v > 38 && v < 82) counts.northOpen += 1;
      if (v < -38 && v > -82) counts.southClosed += 1;
    }
  });
  return counts;
}

function scottFieldLevelMean(object: THREE.Object3D): number {
  let sum = 0;
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i += 1) {
      const { u, v } = scottFrameUv(positions.getX(i), positions.getZ(i));
      const y = positions.getY(i);
      if (Math.abs(u) < 24 && Math.abs(v + 8) < 48 && y < 1) {
        sum += y;
        count += 1;
      }
    }
  });
  return count === 0 ? Infinity : sum / count;
}

function jpjEntranceVertexCounts(object: THREE.Object3D): { west: number; east: number } {
  const counts = { west: 0, east: 0 };
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 1) {
      const r = colors.getX(i);
      const g = colors.getY(i);
      const b = colors.getZ(i);
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      const y = positions.getY(i);
      if (Math.min(r, g, b) <= 0.56 || spread >= 0.18 || y <= 4 || y >= 13) continue;
      if (positions.getX(i) < -50) counts.west += 1;
      if (positions.getX(i) > 50) counts.east += 1;
    }
  });
  return counts;
}

describe("athletic landmark reconstruction", () => {
  it("uses the canonical east/south coordinate contract in athletic frames and frontage metadata", () => {
    expect(SCOTT_STADIUM_FRAME.ux).toBeGreaterThan(0);
    expect(SCOTT_STADIUM_FRAME.uz).toBeLessThan(0);
    expect(SCOTT_STADIUM_FRAME.vz).toBeLessThan(0);
    expect(Math.hypot(SCOTT_STADIUM_FRAME.ux, SCOTT_STADIUM_FRAME.uz)).toBeCloseTo(1, 4);
    expect(Math.hypot(SCOTT_STADIUM_FRAME.vx, SCOTT_STADIUM_FRAME.vz)).toBeCloseTo(1, 4);
    expect(
      SCOTT_STADIUM_FRAME.ux * SCOTT_STADIUM_FRAME.vx + SCOTT_STADIUM_FRAME.uz * SCOTT_STADIUM_FRAME.vz,
    ).toBeCloseTo(0, 4);
    expect(JPJ_ARENA_FRAME).toMatchObject({ ux: 1, uz: 0, vx: 0, vz: 1 });

    const scottHints = ATHLETIC_FRONTAGE_HINTS["scott-stadium"];
    expect(scottHints.find((hint) => hint.id === "north-brickyard-pergola")?.direction[1]).toBeLessThan(0);
    expect(scottHints.find((hint) => hint.id === "south-bryant-concourse")?.direction[1]).toBeGreaterThan(0);
    expect(scottHints.find((hint) => hint.id === "east-side-gates")?.direction[0]).toBeGreaterThan(0);
    expect(scottHints.find((hint) => hint.id === "west-side-gates")?.direction[0]).toBeLessThan(0);

    const jpjHints = ATHLETIC_FRONTAGE_HINTS["john-paul-jones-arena"];
    expect(jpjHints.find((hint) => hint.id === "north-concourse-apron")?.direction).toEqual([0, -1]);
    expect(jpjHints.find((hint) => hint.id === "south-service-dock")?.direction).toEqual([0, 1]);
  });

  it("builds Scott Stadium as an open asymmetric horseshoe with bounded merged geometry and separated materials", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium");
    expect(stadium).toBeTruthy();
    expect(meshCount(stadium!)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(stadium!);
    expect(triangles).toBeGreaterThan(8000);
    expect(triangles).toBeLessThanOrEqual(22_000);
    expect(stadium!.userData.triangleBudget.total).toBe(triangles);
    expect(stadium!.userData.features).toMatchObject({
      horseshoeBowl: true,
      openNorthEnd: true,
      seatRows: 32,
      lightTowers: 4,
      pergolaColumns: 72,
      perimeterGates: 9,
      vomitories: 8,
      videoBoardWidthMeters: 38.1,
      naturalGrassField: true,
      runningTrack: false,
      closedCylinder: false,
    });

    const areas = materialAreas(stadium!, materials);
    expect(areas.grass).toBeGreaterThan(6000);
    expect(areas.seat).toBeGreaterThan(areas.grass);
    expect(areas.brick).toBeGreaterThan(7000);
    expect(areas.white).toBeGreaterThan(2500);
    expect(areas.glass).toBeGreaterThan(1200);
    expect(areas.dark).toBeGreaterThan(700);

    const bounds = localBounds(stadium!);
    expect(bounds.max.x - bounds.min.x).toBeGreaterThan(170);
    expect(bounds.max.z - bounds.min.z).toBeGreaterThan(220);
    expect(bounds.max.y).toBeGreaterThan(38);
    materials.dispose();
  });

  it("keeps Scott Stadium open at the north end and anchors the playing field at the center terrain datum", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium")!;
    const counts = scottBowlVertexCounts(stadium);
    expect(counts.southClosed).toBeGreaterThan(100);
    expect(counts.northOpen).toBeLessThan(counts.southClosed * 0.35);
    materials.dispose();

    const [cx, cz] = scottLandmark.position;
    const slope = sampler((_x, z) => (z - cz) * 0.08);
    const slopeMaterials = createWorldMaterials();
    const slopeResult = buildLandmarks(athleticWorld("scott-stadium"), slopeMaterials, slope);
    const fitted = slopeResult.group.getObjectByName("landmark-scott-stadium")!;
    expect(fitted.position.y).toBeCloseTo(slope.sampleHeight(cx, cz), 5);
    expect(fitted.userData.terrainFit.alignmentY).toBeCloseTo(0, 5);
    expect(fitted.userData.terrainFit.padRelief).toBeGreaterThan(1);
    expect(scottFieldLevelMean(fitted)).toBeGreaterThan(-0.2);
    expect(scottFieldLevelMean(fitted)).toBeLessThan(0.5);
    slopeMaterials.dispose();
  });

  it("articulates Scott Stadium's north brickyard frontage with five access points and factual video-board structure", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium")!;

    expect(stadium.userData.features).toMatchObject({
      northHillAccessEntrances: 5,
      brickyardPaverGrid: true,
      palePergolaColumns: true,
      brickVideoBoardPylons: 2,
      centralBrickUndercroft: true,
      openVideoBoardRoofTruss: true,
      rearVideoBoardDiagonalBraces: 6,
      rearVideoBoardCladdingPanels: 24,
      rearVideoBoardReliefRibs: 10,
      northVideoBoardUndercroftRailBays: 2,
      recessedVideoBoardThreshold: true,
      brickLinedVideoBoardUndercroft: true,
      separatedBowlConcretePanels: false,
      videoBoardWidthMeters: 38.1,
      videoBoardHeightMeters: 16.5,
    });

    const palePergolaTriangles = coloredTriangleCount(stadium, COLUMN_WHITE, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return v > 108 && y > 6.2 && y < 11.6;
    });
    const brickPergolaTriangles = coloredTriangleCount(stadium, BRICK, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return v > 108 && y > 6.2 && y < 11.6;
    });
    expect(palePergolaTriangles).toBeGreaterThan(500);
    expect(palePergolaTriangles).toBeGreaterThan(brickPergolaTriangles * 4);

    const railTriangles = coloredTriangleCount(stadium, TRIM_WHITE, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return v > 95.7 && v < 98.4 && y > 6.15 && y < 7.8;
    });
    const pierTriangles = coloredTriangleCount(stadium, BRICK, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return v > 95.7 && v < 98.4 && y > 6.1 && y < 7.8;
    });
    expect(railTriangles).toBeGreaterThan(50);
    expect(pierTriangles).toBeGreaterThan(20);
    const gateOpeningTriangles = coloredTriangleCount(stadium, TRIM_WHITE, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) < 1.0 && v > 96.3 && v < 97.4 && y > 6.5 && y < 7.35;
    });
    // The continuous low wall segments span several meters, so triangle
    // centroids spread wider than the old thin rail posts; the intent is
    // unchanged: closed wall/cap present at u=7, open gate at u=0.
    const closedRailTriangles = coloredTriangleCount(stadium, TRIM_WHITE, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u - 7) < 3.4 && v > 96.3 && v < 97.4 && y > 6.5 && y < 7.35;
    });
    expect(gateOpeningTriangles).toBe(0);
    expect(closedRailTriangles).toBeGreaterThan(0);

    const supportTriangles = coloredTriangleCount(stadium, BRICK, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 99.5 && v < 107.3 && Math.abs(u) > 10 && Math.abs(u) < 23 && y > 6.1 && y < 18.4;
    });
    const undercroftBrickTriangles = coloredTriangleCount(stadium, BRICK, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 99.5 && v < 106.5 && Math.abs(u) < 8 && y > 6.1 && y < 9.9;
    });
    const undercroftOpeningTriangles = coloredTriangleCount(stadium, 0x101720, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 99.5 && v < 103.5 && Math.abs(u) < 3 && y > 6.3 && y < 9.3;
    });
    const northRevealTriangles = coloredTriangleCount(stadium, CONCRETE, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 105.35 && v < 106.2 && Math.abs(u) < 4.4 && y > 6.0 && y < 9.0;
    });
    // Two brick pylons: each cuboid contributes 8 vertical-face triangles in the y-band.
    expect(supportTriangles).toBeGreaterThan(10);
    expect(undercroftBrickTriangles).toBeGreaterThan(20);
    expect(undercroftOpeningTriangles).toBeGreaterThan(5);
    expect(northRevealTriangles).toBeGreaterThanOrEqual(8);

    const rearBlackPanelTriangles = coloredTriangleCount(stadium, 0x101720, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 103.7 && Math.abs(u) < 20.5 && y > 9.8;
    });
    const rearGraphiteTriangles = coloredTriangleCount(stadium, ROOF_DARK, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 103.7 && Math.abs(u) < 20.5 && y > 9.8;
    });
    const rearFrameTriangles = coloredTriangleCount(stadium, 0x9eabb5, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 103.7 && v < 106.8 && Math.abs(u) < 20.5 && y > 9.8 && y < 27.2;
    });
    const rearBraceTriangles = coloredDiagonalTriangleCount(stadium, 0x9eabb5, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 103.7 && v < 106.8 && Math.abs(u) < 20.5 && y > 9.8 && y < 27.2;
    });
    expect(rearBlackPanelTriangles).toBe(0);
    expect(rearGraphiteTriangles).toBeGreaterThan(0);
    expect(rearFrameTriangles).toBeGreaterThan(150);
    expect(rearBraceTriangles).toBeGreaterThan(20);

    const rearCladdingPanelTriangles = [0xd0d6d9, 0xc3cbd0].reduce(
      (sum, hex) => sum + coloredTriangleCount(stadium, hex, (x, y, z) => {
        const { u, v } = scottFrameUv(x, z);
        return v > 103.7 && v < 104.4 && Math.abs(u) < 19.2 && y > 9.8 && y < 26.8;
      }),
      0,
    );
    const deepRearRibVertices = coloredVertexCount(stadium, 0x9eabb5, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return v > 104.8 && y > 9.8 && y < 27.0;
    });
    expect(rearCladdingPanelTriangles).toBe(240);
    expect(deepRearRibVertices).toBeGreaterThan(30);

    const undercroftRailTriangles = coloredTriangleCount(stadium, 0x646b73, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return v > 105.1 && v < 106.1 && Math.abs(u) > 4.5 && Math.abs(u) < 17 && y > 6.6 && y < 9.1;
    });
    const thresholdConcreteTriangles = coloredTriangleCount(stadium, CONCRETE, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) < 3.4 && v > 105.2 && v < 106.9 && y > 5.9 && y < 9.4;
    });
    expect(undercroftRailTriangles).toBeGreaterThan(100);
    expect(thresholdConcreteTriangles).toBeGreaterThan(20);

    // Mechanism redesign: the monolithic continuous shell is replaced by a
    // discrete ring of structural upper-bowl rakers. The exact count is part
    // of the authored evidence metadata; sparse concrete geometry must exist
    // in the rear bowl volume without recreating the prior solid shell.
    expect(stadium.userData.features.discreteUpperBowlRakers).toBe(13);
    expect(stadium.userData.features.slopedExteriorSeatingShell).toBe(false);
    const rakerConcreteTriangles = coloredTriangleCount(stadium, 0xd4d0c4, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return y > 5 && y < 24 && v > -125 && v < 45;
    });
    expect(rakerConcreteTriangles).toBeGreaterThan(40);
    materials.dispose();
  });

  it("articulates Scott Stadium's exterior concourse with brick arcades, gates, and readable material bands", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium")!;

    expect(stadium.userData.features).toMatchObject({
      exteriorStructuralBays: 27,
      exteriorPortalBays: 9,
      exteriorServiceOpenings: 5,
      planedExteriorWallSegments: true,
      terrainFollowingRetainingPlinths: true,
      exposedExteriorPilasterRhythm: true,
      exteriorConcourseSlabBands: 2,
      southArrivalRetainingWallSegments: 8,
      southArrivalRetainingPiers: 43,
      southArrivalServiceRecesses: 7,
      measuredSouthArrivalRetainingCenterlines: 2,
      rearVideoBoardOrangeTrim: true,
      widenedGatePortals: true,
    });
    expect(stadium.userData.heightEvidenceNote).toContain("Open-bowl stadium");
    expect(stadium.userData.heightEvidenceNote).toContain("without a continuous roof plane");
    expect(stadium.userData.materialEvidenceNote).toContain("1974 new aluminum seating");
    expect(stadium.userData.materialEvidenceNote).toContain("1980 upper decks");
    expect(stadium.userData.materialEvidenceNote).toContain("inferred low-poly simplifications");

    const archShadowTriangles = coloredTriangleCount(stadium, 0x17242e, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return y > 0.7 && y < 7.5 && v > -125 && v < 48;
    });
    expect(archShadowTriangles).toBeGreaterThan(16);

    const lowerBrickTriangles = [0xa8523c, 0x844134].reduce(
      (sum, hex) => sum + coloredTriangleCount(stadium, hex, (x, y, z) => {
        const { v } = scottFrameUv(x, z);
        return y > -3 && y < 4.3 && v > -125 && v < 48;
      }),
      0,
    );
    const upperConcreteTriangles = [0xcac5b8, 0xbbb5a7].reduce(
      (sum, hex) => sum + coloredTriangleCount(stadium, hex, (x, y, z) => {
        const { v } = scottFrameUv(x, z);
        return y > 4.3 && y < 18 && v > -125 && v < 48;
      }),
      0,
    );
    expect(lowerBrickTriangles).toBeGreaterThan(100);
    expect(upperConcreteTriangles).toBeGreaterThan(60);

    const concourseBandTriangles = coloredTriangleCount(stadium, TRIM_WHITE, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return y > 4.1 && y < 4.9 && v > -125 && v < 48 && Math.abs(u) > 30;
    });
    expect(concourseBandTriangles).toBeGreaterThan(60);

    // Measured south approach retaining centerlines are clothed by full-height
    // structural construction rather than the terrain renderer's blank scarp:
    // pier concrete/brick, dark service recess depth, and pale coping all occupy
    // the same south walking-approach volume outside the bowl shell.
    const retainingZone = (x: number, y: number, z: number) => {
      const { u, v } = scottFrameUv(x, z);
      return u > -84 && u < 4 && v > -181 && v < -140 && y > -1 && y < 2.2;
    };
    expect(coloredTriangleCount(stadium, BRICK_DARK, retainingZone)).toBeGreaterThan(20);
    expect(coloredTriangleCount(stadium, 0x17242e, retainingZone)).toBeGreaterThan(4);
    expect(coloredTriangleCount(stadium, 0xcac5b8, retainingZone)).toBeGreaterThan(12);

    const rearOrangeTrimTriangles = coloredTriangleCount(stadium, 0xe57200, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return v > 104.8 && y > 9.8;
    });
    expect(rearOrangeTrimTriangles).toBeGreaterThan(10);
    materials.dispose();
  });

  it("keeps Scott Stadium seating coherent as aluminum horizontal rows rather than dark radial fins", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium")!;

    expect(stadium.userData.features).toMatchObject({
      seatRows: 32,
      aluminumSeatRows: true,
      upperDeckConcourseBreak: true,
      subduedRadialAisles: true,
      steppedTreadRiserRows: true,
      taperedOpenEndRim: true,
      slopedExteriorSeatingShell: false,
      discreteUpperBowlRakers: 13,
      shallowExteriorPilasters: true,
      paleUpperBowlFascia: true,
    });

    const inBowl = (x: number, y: number, z: number) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) < 90 && v > -120 && v < 48 && y > 0.8 && y < 24;
    };
    const lightRowTriangles = [0xb4bac0, 0xacb2b9, 0xaeb5bb, 0xa2aab1].reduce(
      (sum, hex) => sum + coloredTriangleCount(stadium, hex, inBowl),
      0,
    );
    const riserTriangles = coloredTriangleCount(stadium, 0x757e87, inBowl);
    const obsoleteSectorAisleTriangles = coloredTriangleCount(stadium, 0x424e67, inBowl);
    expect(lightRowTriangles).toBeGreaterThan(1000);
    expect(riserTriangles).toBeLessThanOrEqual(80);
    expect(obsoleteSectorAisleTriangles).toBe(0);
    expect(coloredTriangleCount(stadium, 0x929aa0, inBowl)).toBeGreaterThan(100);

    const concourseTriangles = coloredTriangleCount(stadium, TRIM_WHITE, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) < 82 && v > -112 && v < 40 && y > 6.5 && y < 18.5;
    });
    expect(concourseTriangles).toBeGreaterThan(80);
    materials.dispose();
  });

  it("renders Scott Stadium press massing as brick-dominant punched bays and keeps the exterior shell below the seating surface", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium")!;

    expect(stadium.userData.features).toMatchObject({
      brickPressMassing: true,
      punchedPressWindowBays: true,
      southArrivalGatePortals: 5,
      shellBelowSeatingSurface: true,
      lightTowerVAccents: 4,
      fieldOrientedLampBanks: true,
    });
    expect(stadium.userData.materialEvidenceNote).toContain("V's built in");
    expect(stadium.userData.materialEvidenceNote).toContain("2000 Carl Smith Center expansion");

    // The west/east press masses are brick with brick piers; the former
    // continuous concrete slab read is gone from the upper mass zone.
    const pressZone = (x: number, y: number, z: number) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) > 78 && v > -55 && v < 30 && y > 22.3 && y < 25.9;
    };
    const pressBrickTriangles = coloredTriangleCount(stadium, BRICK, pressZone);
    const pressConcreteTriangles = coloredTriangleCount(stadium, CONCRETE, pressZone);
    expect(pressBrickTriangles).toBeGreaterThan(30);
    expect(pressConcreteTriangles).toBe(0);

    // South arrival mechanism: five dark recessed ground-level portals and
    // projecting brick piers break up the former blank full-height brick wall.
    const southPortalTriangles = coloredTriangleCount(stadium, 0x17232d, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) < 43 && v < -128.8 && v > -131.2 && y > 0 && y < 4.3;
    });
    const southPierTriangles = coloredTriangleCount(stadium, 0x6a3c34, (x, y, z) => {
      const { u, v } = scottFrameUv(x, z);
      return Math.abs(u) < 48 && v < -128.8 && v > -131.0 && y > 5.0 && y < 15.6;
    });
    expect(southPortalTriangles).toBeGreaterThanOrEqual(20);
    expect(southPierTriangles).toBeGreaterThan(12);

    // Documented "V's built in" light-tower accents: pale diagonal beams cross
    // each headframe face, so trim-white diagonal geometry exists in the
    // headframe band near each tower.
    const vAccentTriangles = coloredDiagonalTriangleCount(stadium, TRIM_WHITE, (x, y, z) => {
      const { v } = scottFrameUv(x, z);
      return y > 39.4 && y < 42.3 && v > -90 && v < 70;
    });
    expect(vAccentTriangles).toBeGreaterThan(8);

    // Shell-below-seating contract: the alternating shell tones never rise
    // within half a meter of the rim line, so the aluminum upper rows remain
    // visible from the field instead of hidden behind concrete panels.
    const shellHighTriangles = [0xd4d0c4, 0xbbb5a7].reduce(
      (sum, hex) => sum + coloredTriangleCount(stadium, hex, (x, y, z) => {
        const { u, v } = scottFrameUv(x, z);
        return Math.abs(u) < 92 && v > -120 && v < 40 && y > 21.05;
      }),
      0,
    );
    expect(shellHighTriangles).toBe(0);
    materials.dispose();
  });

  it("builds John Paul Jones Arena as a brick and glass rounded arena with bounded merged geometry", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const arena = result.group.getObjectByName("landmark-john-paul-jones-arena");
    expect(arena).toBeTruthy();
    expect(result.consumedBuildingIds.has(jpjBuilding.id)).toBe(true);
    expect(meshCount(arena!)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(arena!);
    expect(triangles).toBeGreaterThan(3500);
    expect(triangles).toBeLessThanOrEqual(10_000);
    expect(triangles).toBeLessThan(22_000 * 0.6);
    expect(arena!.userData.triangleBudget.total).toBe(triangles);
    expect(arena!.userData.features).toMatchObject({
      brickDrum: true,
      shallowDarkRoof: true,
      paleRoofRim: true,
      continuousClerestory: true,
      westPergolaColumns: 16,
      eastTerraceColumns: 8,
      flattenedEastEnd: true,
      practiceServiceWing: true,
      northAuxiliaryEntry: true,
      southServiceDock: true,
      genericCylinder: false,
      whiteDrum: false,
    });

    const areas = materialAreas(arena!, materials);
    expect(areas.brick).toBeGreaterThan(areas.dark * 0.75);
    expect(areas.dark).toBeGreaterThan(6000);
    expect(areas.white).toBeGreaterThan(2000);
    expect(areas.glass).toBeGreaterThan(1800);

    const bounds = localBounds(arena!);
    expect(bounds.max.x - bounds.min.x).toBeGreaterThan(150);
    expect(bounds.max.z - bounds.min.z).toBeGreaterThan(115);
    expect(bounds.max.y).toBeGreaterThan(22);
    materials.dispose();
  });

  it("gives John Paul Jones Arena a stronger west entrance and a continuous clerestory below a dark roof", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const arena = result.group.getObjectByName("landmark-john-paul-jones-arena")!;
    const entrances = jpjEntranceVertexCounts(arena);
    expect(entrances.west).toBeGreaterThan(entrances.east * 2);

    let roofDarkVertices = 0;
    let clerestoryVertices = 0;
    arena.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      const colors = child.geometry.getAttribute("color");
      for (let i = 0; i < positions.count; i += 1) {
        const y = positions.getY(i);
        if (y > 15 && colors.getX(i) + colors.getY(i) + colors.getZ(i) < 0.2) roofDarkVertices += 1;
        if (child.material === materials.window && y > 12 && y < 16) clerestoryVertices += 1;
      }
    });
    expect(roofDarkVertices).toBeGreaterThan(1500);
    expect(clerestoryVertices).toBeGreaterThan(250);

    const northApron = coloredVertexCount(arena, PLAZA, (_x, y, z) => z < -45 && y < 1);
    const southApron = coloredVertexCount(arena, PLAZA, (_x, y, z) => z > 45 && y < 1);
    expect(northApron).toBeGreaterThan(20);
    expect(northApron).toBeGreaterThan(southApron);
    const southService = coloredVertexCount(arena, 0x777c7f, (_x, y, z) => z > 45 && y < 2);
    const northService = coloredVertexCount(arena, 0x777c7f, (_x, y, z) => z < -45 && y < 2);
    expect(southService).toBeGreaterThan(0);
    expect(northService).toBe(0);
    materials.dispose();
  });

  it("layers John Paul Jones Arena's west entrance curtainwall with recessed glass, mullions, and transoms", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const arena = result.group.getObjectByName("landmark-john-paul-jones-arena")!;

    expect(arena.userData.features).toMatchObject({
      westCurtainwallSegments: 32,
      westCurtainwallPrimaryMullions: 15,
      westCurtainwallSecondaryMullions: 15,
      westCurtainwallTertiaryMullions: 32,
      westCurtainwallTransoms: 8,
      westPortalDoorLeaves: 2,
      recessedWestCurtainwall: true,
    });
    expect(triangleCount(arena)).toBeLessThan(6000);

    const lowerGlassNorth = coloredTriangleCount(arena, 0x263949, (x, y, z) => x < -45 && z > 8 && y > 0.5 && y < 5.7);
    const lowerGlassSouth = coloredTriangleCount(arena, 0x263949, (x, y, z) => x < -45 && z < -8 && y > 0.5 && y < 5.7);
    const upperGlass = coloredTriangleCount(arena, 0x263949, (x, y) => x < -45 && y > 6.8 && y < 9.1);
    const doorway = coloredTriangleCount(arena, 0x142733, (x, y, z) => x < -45 && Math.abs(z - 1.4) < 4 && y > 0.3 && y < 3.0);
    expect(lowerGlassNorth).toBeGreaterThan(10);
    expect(lowerGlassSouth).toBeGreaterThan(10);
    expect(upperGlass).toBeGreaterThan(20);
    expect(doorway).toBeGreaterThan(5);

    const recessTriangles = coloredTriangleCount(arena, 0x17242e, (x, y) => x < -45 && y > 0.2 && y < 9.3);
    const northTransoms = coloredTriangleCount(arena, 0x39464c, (x, y, z) => x < -45 && z > 5 && y > 0.5 && y < 9.4);
    const southTransoms = coloredTriangleCount(arena, 0x39464c, (x, y, z) => x < -45 && z < -5 && y > 0.5 && y < 9.4);
    expect(recessTriangles).toBeGreaterThan(40);
    expect(northTransoms).toBeGreaterThan(20);
    expect(southTransoms).toBeGreaterThan(20);
    materials.dispose();
  });

  it("articulates John Paul Jones Arena's drum with a projecting plinth, panel joints, and a layered roof edge", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const arena = result.group.getObjectByName("landmark-john-paul-jones-arena")!;

    expect(arena.userData.features).toMatchObject({
      drumPilasters: 14,
      drumExpansionJoints: 16,
      drumPanelToneVariation: true,
      drumBeltCourses: 1,
      projectingBrickPlinth: true,
      roofEdgeLayers: 3,
      deepRoofFascia: true,
      overhangingRoofEdge: true,
    });
    expect(arena.userData.triangleBudget.total).toBeLessThan(6000);

    const jointTriangles = coloredTriangleCount(arena, 0x783429, (_x, y) => y > 1.2 && y < 12.8);
    const plinthTriangles = coloredTriangleCount(arena, 0x73372b, (_x, y) => y > 0.6 && y < 1.0);
    const beltTriangles = coloredTriangleCount(arena, 0x73372b, (_x, y) => y > 11.5 && y < 11.95);
    const shadowRevealTriangles = coloredTriangleCount(arena, 0x1d252c, (_x, y) => y > 15.3 && y < 15.7);
    const fasciaTriangles = coloredTriangleCount(arena, 0x20272e, (_x, y) => y > 15.8 && y < 16.3);
    expect(jointTriangles).toBe(64);
    expect(plinthTriangles).toBe(128);
    expect(beltTriangles).toBe(128);
    expect(shadowRevealTriangles).toBe(128);
    expect(fasciaTriangles).toBe(128);

    const paleCorniceTriangles = coloredTriangleCount(arena, TRIM_WHITE, (_x, y) => y > 15.45 && y < 16.0);
    const warmPanelTriangles = coloredTriangleCount(arena, 0xa04e38, (_x, y) => y > 0.8 && y < 13.1);
    expect(paleCorniceTriangles).toBeGreaterThanOrEqual(128);
    expect(warmPanelTriangles).toBe(32);

    const overhangingRoofVertices = [0x252a30, 0x2b3037].reduce(
      (sum, hex) => sum + coloredVertexCount(arena, hex, (x, y, z) => {
        const u = (x + 5.3) / 62;
        const v = (z - 1.4) / 59;
        return y > 15.7 && y < 16.4 && u * u + v * v > 1.0;
      }),
      0,
    );
    expect(overhangingRoofVertices).toBeGreaterThan(40);
    materials.dispose();
  });

  it("fits the John Paul Jones Arena plinth to the measured building pad without a second vertical offset", () => {
    const slope = sampler((x, z) => x * 0.055 + z * 0.018);
    const pad = measureTerrainPad(slope, jpjBuilding.footprint);
    const materials = createWorldMaterials();
    const result = buildLandmarks(athleticWorld("john-paul-jones-arena"), materials, slope);
    const arena = result.group.getObjectByName("landmark-john-paul-jones-arena")!;

    expect(arena.position.y).toBeCloseTo(pad.base, 5);
    expect(arena.userData.terrainFit.padBase).toBeCloseTo(pad.base, 5);
    expect(arena.userData.terrainFit.alignmentY).toBeCloseTo(0, 5);
    expect(arena.userData.terrainFit.padRelief).toBeCloseTo(pad.max - pad.min, 5);
    expect(arena.userData.terrainFit.skirtDepth).toBeGreaterThanOrEqual(pad.skirtDepth);

    const bounds = localBounds(arena);
    expect(bounds.min.y).toBeLessThanOrEqual(-arena.userData.terrainFit.skirtDepth + 0.2);
    materials.dispose();
  });
});
