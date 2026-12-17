import * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, STONE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls } from "../extrude";
import { ensureCCW } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox } from "./classical";
import { createRiceTerminationProfile, pushRiceMeasuredRoofscape, pushRicePiecewiseOuterWall } from "../riceroof-massing";

const BODY_HEIGHT = 16.7;
const RICE_GLASS = 0x628795;
const RICE_GLASS_DARK = 0x314956;
const CHAMPAGNE = 0xc9bb9d;
const CHAMPAGNE_DARK = 0x897b65;
const SIGN_SILVER = 0xd8d5c9;
const ROOF_METAL = 0x565d62;
const ROOF_MEMBRANE = 0xbdb9ad;
const BASE_METAL = 0x34383d;

type Sink = GeometrySink;

interface FacadeFrame {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

function fallbackFootprint(cx: number, cz: number): Vec2[] {
  return [
    [cx - 20, cz - 22],
    [cx + 34, cz - 22],
    [cx + 34, cz + 18],
    [cx - 20, cz + 18],
  ];
}

function polylineLengths(points: readonly Vec2[]): { lengths: number[]; total: number } {
  const lengths = [0];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
    lengths.push(total);
  }
  return { lengths, total };
}

function samplePolyline(points: readonly Vec2[], distance: number): FacadeFrame {
  const { lengths, total } = polylineLengths(points);
  const d = Math.max(0, Math.min(total, distance));
  let index = 0;
  while (index + 1 < lengths.length && lengths[index + 1]! < d) index += 1;
  const a = points[Math.min(index, points.length - 1)]!;
  const b = points[Math.min(index + 1, points.length - 1)]!;
  const span = Math.max(0.0001, lengths[index + 1]! - lengths[index]!);
  const t = (d - lengths[index]!) / span;
  const ex = b[0] - a[0];
  const ez = b[1] - a[1];
  const length = Math.hypot(ex, ez) || 1;
  const tx = ex / length;
  const tz = ez / length;
  return {
    x: a[0] + ex * t,
    z: a[1] + ez * t,
    tx,
    tz,
    nx: tz,
    nz: -tx,
  };
}

function facadeSegment(points: readonly Vec2[], d0: number, d1: number): { a: FacadeFrame; b: FacadeFrame; mid: FacadeFrame; width: number } {
  const a = samplePolyline(points, d0);
  const b = samplePolyline(points, d1);
  const ex = b.x - a.x;
  const ez = b.z - a.z;
  const length = Math.hypot(ex, ez) || 1;
  const tx = ex / length;
  const tz = ez / length;
  return {
    a,
    b,
    width: length,
    mid: {
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      tx,
      tz,
      nx: tz,
      nz: -tx,
    },
  };
}

function facadePoint(frame: FacadeFrame, along: number, outward: number): [number, number] {
  return [frame.x + frame.tx * along + frame.nx * outward, frame.z + frame.tz * along + frame.nz * outward];
}

function pushVerticalPanel(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  y0: number,
  y1: number,
  width: number,
  outward: number,
  hex: number,
): void {
  const [cx, cz] = facadePoint(frame, along, outward);
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    cx - frame.tx * half, y0, cz - frame.tz * half,
    cx + frame.tx * half, y0, cz + frame.tz * half,
    cx + frame.tx * half, y1, cz + frame.tz * half,
    cx - frame.tx * half, y1, cz - frame.tz * half,
    frame.nx, 0, frame.nz,
    r, g, b,
  );
}

function pushFacadeBox(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
): void {
  const [cx, cz] = facadePoint(frame, along, outward + depth / 2);
  pushOrientedBox(sink, cx, cz, frame.tx, frame.tz, width, depth, y0, y1, hex);
}

function pushEllipticalFin(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
): void {
  const [cx, cz] = facadePoint(frame, along, outward);
  const sides = 8;
  const halfTangent = 0.16;
  const halfNormal = 0.34;
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p = (angle: number): [number, number] => {
      const tangent = Math.cos(angle) * halfTangent;
      const normal = Math.sin(angle) * halfNormal;
      return [
        cx + frame.tx * tangent + frame.nx * normal,
        cz + frame.tz * tangent + frame.nz * normal,
      ];
    };
    const [x0, z0] = p(a0);
    const [x1, z1] = p(a1);
    const mid = (a0 + a1) / 2;
    const nx = frame.tx * Math.cos(mid) * 0.45 + frame.nx * Math.sin(mid);
    const nz = frame.tz * Math.cos(mid) * 0.45 + frame.nz * Math.sin(mid);
    const nl = Math.hypot(nx, nz) || 1;
    pushQuad(sink, x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0, nx / nl, 0, nz / nl, r, g, b);
  }
}

const PIXEL_FONT: Record<string, readonly string[]> = {
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
};

function pushPixelText(
  sink: Sink,
  frame: FacadeFrame,
  text: string,
  centerAlong: number,
  bottomY: number,
  scale: number,
  outward: number,
  hex: number,
): void {
  let cells = 0;
  for (const char of text) cells += char === " " ? 3 : 6;
  cells = Math.max(0, cells - 1);
  let cursor = centerAlong - (cells * scale) / 2;
  for (const char of text) {
    if (char === " ") {
      cursor += 3 * scale;
      continue;
    }
    const glyph = PIXEL_FONT[char];
    if (!glyph) {
      cursor += 6 * scale;
      continue;
    }
    for (let row = 0; row < glyph.length; row += 1) {
      for (let col = 0; col < glyph[row]!.length; col += 1) {
        if (glyph[row]![col] !== "1") continue;
        pushVerticalPanel(
          sink,
          frame,
          cursor + (col + 0.5) * scale,
          bottomY + (glyph.length - row - 1) * scale,
          bottomY + (glyph.length - row) * scale,
          scale * 0.72,
          outward,
          hex,
        );
      }
    }
    cursor += 6 * scale;
  }
}

function addCurvedEntranceFacade(solid: Sink, glazing: Sink, chain: readonly Vec2[]): { bays: number; fins: number; levels: number } {
  const { total } = polylineLengths(chain);
  const bayCount = 16;
  const floorLines = [3.15, 6.35, 9.55, 12.75, 15.75];
  let finCount = 0;
  for (let i = 0; i < bayCount; i += 1) {
    const d0 = (i / bayCount) * total;
    const d1 = ((i + 1) / bayCount) * total;
    const segment = facadeSegment(chain, d0, d1);
    const brickEnd = i < 6;
    if (!brickEnd) {
      pushVerticalPanel(glazing, segment.mid, 0, 0.72, 15.95, segment.width + 0.08, 0.1, RICE_GLASS);
      for (const y of floorLines) {
        pushFacadeBox(solid, segment.mid, 0, segment.width + 0.16, 0.38, y - 0.055, y + 0.055, 0.08, CHAMPAGNE);
      }
      for (const side of [-1, 1]) {
        pushVerticalPanel(solid, segment.mid, side * (segment.width / 2 - 0.05), 0.72, 15.95, 0.09, 0.17, CHAMPAGNE_DARK);
      }
    } else {
      for (const y of [2.15, 5.35, 8.55, 11.75]) {
        pushVerticalPanel(solid, segment.mid, 0, y - 1.0, y + 1.0, 0.72, 0.06, CHAMPAGNE_DARK);
        pushVerticalPanel(glazing, segment.mid, 0, y - 0.88, y + 0.88, 0.46, 0.1, RICE_GLASS_DARK);
      }
    }
  }

  for (let i = 6; i <= bayCount; i += 1) {
    const d = (i / bayCount) * total;
    const frame = samplePolyline(chain, d);
    if (i === bayCount) continue;
    for (let level = 0; level < 5; level += 1) {
      const y0 = 0.76 + level * 3.18;
      pushEllipticalFin(solid, frame, 0, y0, y0 + 2.95, 0.48, CHAMPAGNE);
      finCount += 1;
    }
  }

  const entrance = samplePolyline(chain, total * 0.38);
  pushVerticalPanel(solid, entrance, 0, 0.38, 3.35, 4.1, 0.18, CHAMPAGNE_DARK);
  pushVerticalPanel(glazing, entrance, -0.82, 0.52, 3.05, 1.45, 0.24, RICE_GLASS_DARK);
  pushVerticalPanel(glazing, entrance, 0.82, 0.52, 3.05, 1.45, 0.24, RICE_GLASS_DARK);
  pushVerticalPanel(solid, entrance, 0, 0.48, 3.1, 0.09, 0.3, CHAMPAGNE);
  pushFacadeBox(solid, entrance, 0, 4.55, 1.45, 3.16, 3.34, 0.26, CHAMPAGNE);
  pushFacadeBox(solid, entrance, 0, 5.0, 2.1, 0.02, 0.18, 0.4, STONE);

  const sign = samplePolyline(chain, total * 0.1);
  pushPixelText(solid, sign, "RICE HALL", 0, 1.18, 0.12, 0.28, SIGN_SILVER);
  return { bays: bayCount - 6, fins: finCount, levels: floorLines.length };
}

function addStripWindows(
  solid: Sink,
  glazing: Sink,
  a: Vec2,
  b: Vec2,
  startFraction: number,
  endFraction: number,
  bayCount: number,
): void {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz) || 1;
  const frame: FacadeFrame = {
    x: (a[0] + b[0]) / 2,
    z: (a[1] + b[1]) / 2,
    tx: dx / length,
    tz: dz / length,
    nx: dz / length,
    nz: -dx / length,
  };
  const start = -length / 2 + length * startFraction;
  const end = -length / 2 + length * endFraction;
  const span = end - start;
  for (let i = 0; i < bayCount; i += 1) {
    const along = start + ((i + 0.5) / bayCount) * span;
    for (const centerY of [2.15, 5.4, 8.65, 11.9]) {
      pushVerticalPanel(solid, frame, along, centerY - 1.08, centerY + 1.08, 1.22, 0.045, CHAMPAGNE_DARK);
      pushVerticalPanel(glazing, frame, along, centerY - 0.94, centerY + 0.94, 0.82, 0.085, RICE_GLASS_DARK);
      pushVerticalPanel(solid, frame, along, centerY - 0.94, centerY + 0.94, 0.07, 0.11, CHAMPAGNE);
    }
    pushVerticalPanel(glazing, frame, along, 14.2, 15.75, Math.min(3.1, span / bayCount - 0.55), 0.08, RICE_GLASS);
  }
  for (const y of [3.35, 6.6, 9.85, 13.1]) {
    pushFacadeBox(solid, frame, start + span / 2, span, 0.2, y - 0.06, y + 0.06, 0.02, BRICK_DARK);
  }
}

function addStairTower(solid: Sink, glazing: Sink, corner: Vec2, longA: Vec2, longB: Vec2): void {
  const dx = longB[0] - longA[0];
  const dz = longB[1] - longA[1];
  const length = Math.hypot(dx, dz) || 1;
  const tx = dx / length;
  const tz = dz / length;
  const nx = tz;
  const nz = -tx;
  const cx = corner[0] + tx * 3.55 - nx * 2.75;
  const cz = corner[1] + tz * 3.55 - nz * 2.75;
  pushOrientedBox(glazing, cx, cz, tx, tz, 7.1, 5.8, 0.42, BODY_HEIGHT + 0.2, RICE_GLASS);
  pushOrientedBox(solid, cx, cz, tx, tz, 7.35, 6.05, BODY_HEIGHT + 0.2, BODY_HEIGHT + 0.55, CHAMPAGNE);
  for (const u of [-3.45, 3.45]) {
    for (const v of [-2.8, 2.8]) {
      const px = cx + tx * u - tz * v;
      const pz = cz + tz * u + tx * v;
      pushOrientedBox(solid, px, pz, tx, tz, 0.28, 0.28, 0.35, BODY_HEIGHT + 0.38, CHAMPAGNE);
    }
  }
  for (const y of [3.15, 6.35, 9.55, 12.75, 15.75]) {
    pushOrientedBox(solid, cx, cz, tx, tz, 7.28, 5.98, y - 0.06, y + 0.06, CHAMPAGNE_DARK);
  }
  const face: FacadeFrame = { x: cx + nx * 2.96, z: cz + nz * 2.96, tx, tz, nx, nz };
  for (const along of [-2.4, 0, 2.4]) {
    pushVerticalPanel(solid, face, along, 0.48, BODY_HEIGHT - 0.05, 0.12, 0.08, CHAMPAGNE);
  }
  const sideTx = -tz;
  const sideTz = tx;
  for (const sideSign of [-1, 1]) {
    const sideFace: FacadeFrame = {
      x: cx + tx * sideSign * 3.56,
      z: cz + tz * sideSign * 3.56,
      tx: sideTx,
      tz: sideTz,
      nx: tx * sideSign,
      nz: tz * sideSign,
    };
    for (const along of [-1.75, 0, 1.75]) {
      pushVerticalPanel(solid, sideFace, along, 0.48, BODY_HEIGHT - 0.05, 0.12, 0.08, CHAMPAGNE);
    }
  }
  for (let level = 0; level < 5; level += 1) {
    const y0 = 0.8 + level * 3.05;
    pushVerticalPanel(solid, face, 0, y0, y0 + 0.1, 5.8, 0.09, CHAMPAGNE_DARK);
  }
  pushFacadeBox(solid, face, 0, 6.4, 1.1, 0.05, 0.42, 0.04, BASE_METAL);
}

export function buildRiceLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const sourceRing = building?.footprint && building.footprint.length >= 3 ? building.footprint : fallbackFootprint(cx, cz);
  const outerWorld = ensureCCW(sourceRing);
  const localOuter = outerWorld.map(([x, z]): Vec2 => [x - cx, z - cz]);
  const pad = terrain && building ? measureTerrainPad(terrain, outerWorld) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const skirtDepth = Math.max(1.6, pad.skirtDepth);

  const solid = createSink();
  const glazing = createSink();
  const terminationProfile = createRiceTerminationProfile(localOuter, cx, cz, pad.base, terrain, BODY_HEIGHT);
  pushRicePiecewiseOuterWall(solid, localOuter, -skirtDepth, terminationProfile, BRICK);
  pushExtrudedWalls(solid, localOuter, -skirtDepth, 0.58, BRICK_DARK, -0.045);

  const hasOsmShape = localOuter.length >= 12;
  const chain = hasOsmShape ? localOuter.slice(6, 16) : [localOuter[0]!, localOuter[localOuter.length - 1]!];
  const longA = hasOsmShape ? localOuter[5]! : localOuter[0]!;
  const longB = hasOsmShape ? localOuter[6]! : localOuter[1]!;
  const facadeStats = addCurvedEntranceFacade(solid, glazing, chain);
  addStripWindows(solid, glazing, longA, longB, 0.18, 0.96, 8);
  if (hasOsmShape) {
    addStripWindows(solid, glazing, localOuter[3]!, localOuter[5]!, 0.12, 0.9, 6);
    addStripWindows(solid, glazing, localOuter[0]!, localOuter[2]!, 0.08, 0.92, 5);
  }
  addStairTower(solid, glazing, longA, longA, longB);
  const measuredRoof = pushRiceMeasuredRoofscape(
    solid,
    cx,
    cz,
    pad.base,
    terrain,
    ROOF_MEMBRANE,
    ROOF_METAL,
    ROOF_MEMBRANE,
    BASE_METAL,
    BRICK,
  );

  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = "landmark-rice-hall-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
  glass.name = "landmark-rice-hall-glass";
  glass.castShadow = false;
  glass.receiveShadow = true;

  const rice = new THREE.Group();
  rice.name = "landmark-rice-hall";
  rice.userData.features = {
    curvedGlassFacadeBays: facadeStats.bays,
    ellipticalFins: facadeStats.fins,
    briseSoleilLevels: facadeStats.levels,
    entranceOnEngineersWay: true,
    glassStairTower: true,
    sweptRoofCanopy: false,
    mechanicalPenthouse: false,
    measuredTiltedPanelCanopy: true,
    measuredLowerFlatRoof: true,
    measuredUpperDeckAndCaps: true,
    northeastOpenCourtUnroofed: true,
    measuredRoofTriangles: measuredRoof.triangles,
    measuredRoofSurfaceTriangles: measuredRoof.surfaceTriangles,
    measuredRoofTransitionWallTriangles: measuredRoof.transitionWallTriangles,
    riceHallSign: true,
    dome: false,
    pediment: false,
    classicalColumns: 0,
  };
  rice.add(body, glass);
  rice.position.set(cx, 0, cz);
  group.add(rice);
}
