import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, GLASS, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import {
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushOrientedSteps,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";
import { pushBeamBetween, pushClassicalColumn } from "./classical";

const MADISON_BUILDING_ID = "w44528323";
const MADISON_BOWL_AREA_ID = "w240399780";
const BASEMENT_TOP = 1.28;
const LOWER_WALL_TOP = 5.18;
const CENTRAL_WALL_TOP = 7.24;
const WING_ROOF_PEAK = 6.46;
const REAR_ROOF_PEAK = 6.28;
const LIMESTONE = 0xc9c0ad;
const BASEMENT_STONE = 0x9c9484;
const BASEMENT_SHADOW = 0x6f6a60;
const DOOR_WHITE = 0xf0eee4;
const TURF_OPEN = 0x689347;
const TURF_RELEASE = 0x709a4b;

interface MadisonFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface UvExtents {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

function frameFromFootprint(ring: readonly Vec2[]): MadisonFrame {
  // Fit the orthogonal measured edge family with a length-weighted fourfold
  // circular mean, then choose the wider spread as the facade axis. This is
  // more faithful to Madison Hall's bent footprint than PCA, which is pulled
  // toward the diagonal rear projections. v is positive toward the public
  // forecourt side (positive simulator z) containing the measured entrance.
  let sin4 = 0;
  let cos4 = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 0.35) continue;
    const angle = Math.atan2(dz, dx);
    sin4 += length * Math.sin(4 * angle);
    cos4 += length * Math.cos(4 * angle);
  }
  const base = Math.atan2(sin4, cos4) / 4;
  const spread = (angle: number): number => {
    const px = Math.cos(angle);
    const pz = Math.sin(angle);
    let min = Infinity;
    let max = -Infinity;
    for (const [x, z] of ring) {
      const projected = x * px + z * pz;
      min = Math.min(min, projected);
      max = Math.max(max, projected);
    }
    return max - min;
  };
  const angle = spread(base) >= spread(base + Math.PI / 2) ? base : base + Math.PI / 2;
  let ux = Math.cos(angle);
  let uz = Math.sin(angle);
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  let vx = -uz;
  let vz = ux;
  if (vz < 0) {
    vx = -vx;
    vz = -vz;
  }
  return { ux, uz, vx, vz };
}

function xzOf(frame: MadisonFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvOf(frame: MadisonFrame, point: readonly number[]): [number, number] {
  return [point[0]! * frame.ux + point[1]! * frame.uz, point[0]! * frame.vx + point[1]! * frame.vz];
}

function uvExtents(frame: MadisonFrame, ring: readonly Vec2[]): UvExtents {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of ring) {
    const [u, v] = uvOf(frame, point);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

function uvRing(frame: MadisonFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function pushUvBox(
  sink: Sink,
  frame: MadisonFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  y0: number,
  y1: number,
  hex: number,
  capHex = hex,
  cap = true,
): void {
  const ring = uvRing(frame, u0, v0, u1, v1);
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1, capHex);
}

function facadeV(frame: MadisonFrame, u0: number, u1: number, v: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, (u0 + u1) / 2, v);
  return {
    index: 0,
    x,
    z,
    tx: frame.ux,
    tz: frame.uz,
    nx: frame.vx * outwardSign,
    nz: frame.vz * outwardSign,
    length: Math.abs(u1 - u0),
  };
}

function facadeU(frame: MadisonFrame, v0: number, v1: number, u: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, u, (v0 + v1) / 2);
  return {
    index: 0,
    x,
    z,
    tx: frame.vx,
    tz: frame.vz,
    nx: frame.ux * outwardSign,
    nz: frame.uz * outwardSign,
    length: Math.abs(v1 - v0),
  };
}

function facadePoint(frame: FacadeFrame, along: number, outward: number): Vec2 {
  return [frame.x + frame.tx * along + frame.nx * outward, frame.z + frame.tz * along + frame.nz * outward];
}

function pushTriFacing(
  sink: Sink,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  hex: number,
  tint = 1,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, b] = colorRGB(hex);
  if (flip) {
    pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, nx, ny, nz, r * tint, g * tint, b * tint);
  } else {
    pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, r * tint, g * tint, b * tint);
  }
}

type P3 = readonly [number, number, number];

function subtract3(a: P3, b: P3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: P3, b: P3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize3(v: P3): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function pushSmoothTri(
  sink: GeometrySink,
  a: P3,
  b: P3,
  c: P3,
  na: P3,
  nb: P3,
  nc: P3,
  hex: number,
): void {
  const [r, g, bl] = colorRGB(hex);
  sink.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  sink.normals.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
  sink.colors.push(r, g, bl, r, g, bl, r, g, bl);
  sink.triangleCount += 1;
}

function pushSashWindow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  pedimented = false,
  basement = false,
): void {
  pushPanel(solid, facade, along, centerY, width + 0.24, height + 0.24, 0.035, TRIM_WHITE, 0.98);
  pushPanel(glazing, facade, along, centerY, width, height, 0.066, GLASS, 0.94);
  pushPanel(solid, facade, along, centerY, 0.052, height, 0.09, TRIM_WHITE, 1);
  for (const fraction of basement ? [0] : [-0.22, 0.12]) {
    pushPanel(solid, facade, along, centerY + height * fraction, width, 0.052, 0.092, TRIM_WHITE, 1);
  }
  pushBoxFrame(solid, facade, along, 0.012, width + 0.34, 0.14, centerY - height / 2 - 0.15, centerY - height / 2 - 0.055, LIMESTONE);
  if (pedimented) {
    const y0 = centerY + height / 2 + 0.08;
    const y1 = y0 + 0.42;
    const [lx, lz] = facadePoint(facade, along - width / 2 - 0.22, 0.105);
    const [rx, rz] = facadePoint(facade, along + width / 2 + 0.22, 0.105);
    const [cx, cz] = facadePoint(facade, along, 0.105);
    pushTriFacing(solid, lx, y0, lz, rx, y0, rz, cx, y1, cz, facade.nx, 0, facade.nz, TRIM_WHITE, 0.98);
    const leftBase: [number, number, number] = [lx, y0 + 0.02, lz];
    const rightBase: [number, number, number] = [rx, y0 + 0.02, rz];
    const apex: [number, number, number] = [cx, y1, cz];
    pushBeamBetween(solid, leftBase, apex, 0.085, TRIM_WHITE);
    pushBeamBetween(solid, apex, rightBase, 0.085, TRIM_WHITE);
  }
}

function addWindowRow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  offsets: readonly number[],
  centerY: number,
  width: number,
  height: number,
  pedimented = false,
): void {
  for (const offset of offsets) pushSashWindow(solid, glazing, facade, offset, centerY, width, height, pedimented);
}

function addMadisonEntrance(
  solid: Sink,
  glazing: Sink,
  frame: MadisonFrame,
  frontV: number,
): void {
  const facade = facadeV(frame, -4.8, 4.8, frontV + 0.025, 1);
  // Full-width white classical frontispiece. The inset dark tympanum panel is
  // deliberately blank because readable signage/text is outside this lane.
  pushUvBox(solid, frame, -4.95, frontV - 0.04, 4.95, frontV + 0.26, 6.28, 7.24, COLUMN_WHITE, COLUMN_WHITE, true);
  pushUvBox(solid, frame, -5.18, frontV - 0.08, 5.18, frontV + 0.34, 7.08, 7.36, COLUMN_WHITE, COLUMN_WHITE, true);
  pushUvBox(solid, frame, -5.3, frontV - 0.1, 5.3, frontV + 0.42, 7.34, 7.53, TRIM_WHITE, TRIM_WHITE, true);
  for (const u of [-3.3, -1.1, 1.1, 3.3]) {
    const [x, z] = xzOf(frame, u, frontV + 0.82);
    pushClassicalColumn(solid, x, z, BASEMENT_TOP, 5.38, 0.31, COLUMN_WHITE, { sides: 14 });
  }
  // Portico floor and cheek blocks make the order read as a real construction
  // rather than cylinders intersecting the stair.
  pushUvBox(solid, frame, -4.35, frontV + 0.05, 4.35, frontV + 1.1, 0.88, BASEMENT_TOP, LIMESTONE, LIMESTONE, true);

  // Double door, dark glass lights, transom, and a blank cartouche/pediment
  // abstraction matching the visible classical center bay without lettering.
  pushPanel(solid, facade, 0, 2.82, 2.18, 2.95, 0.072, TRIM_WHITE, 1);
  pushPanel(glazing, facade, -0.46, 2.55, 0.72, 1.62, 0.102, GLASS, 0.82);
  pushPanel(glazing, facade, 0.46, 2.55, 0.72, 1.62, 0.102, GLASS, 0.82);
  pushPanel(solid, facade, 0, 2.55, 0.07, 1.72, 0.122, DOOR_WHITE, 1);
  pushPanel(glazing, facade, 0, 3.83, 1.62, 0.52, 0.104, GLASS, 0.9);
  pushPanel(solid, facade, 0, 4.45, 2.22, 0.22, 0.11, TRIM_WHITE, 1);
  const [llx, llz] = facadePoint(facade, -1.08, 0.12);
  const [rrx, rrz] = facadePoint(facade, 1.08, 0.12);
  const [ccx, ccz] = facadePoint(facade, 0, 0.12);
  pushTriFacing(solid, llx, 4.56, llz, rrx, 4.56, rrz, ccx, 4.94, ccz, facade.nx, 0, facade.nz, TRIM_WHITE, 0.98);
  pushPanel(solid, facade, 0, 5.55, 1.55, 0.68, 0.085, LIMESTONE, 0.96);

  const stairFacade = facadeV(frame, -4.7, 4.7, frontV + 0.2, 1);
  pushOrientedSteps(solid, stairFacade, 0, 8.7, 5.45, 8, BASEMENT_TOP, LIMESTONE);
  pushBoxFrame(solid, stairFacade, -4.62, 0.1, 0.48, 4.85, 0, 1.46, BASEMENT_STONE);
  pushBoxFrame(solid, stairFacade, 4.62, 0.1, 0.48, 4.85, 0, 1.46, BASEMENT_STONE);
}

function addFacadeRhythm(
  solid: Sink,
  glazing: Sink,
  frame: MadisonFrame,
  frontV: number,
): { frontSashCount: number; basementWindowCount: number } {
  let count = 0;
  let basementCount = 0;
  const central = facadeV(frame, -11.0, 11.0, frontV + 0.025, 1);
  const lowerCentral = [-9.1, -6.8, 6.8, 9.1] as const;
  for (const u of lowerCentral) {
    pushSashWindow(solid, glazing, central, u, 3.08, 1.28, 2.35, true);
    count += 1;
  }
  for (const u of [-9.0, -5.6, 5.6, 9.0]) {
    pushSashWindow(solid, glazing, central, u, 5.92, 1.04, 1.34);
    count += 1;
  }
  for (const u of [-9.0, -5.5, 5.5, 9.0]) {
    pushSashWindow(solid, glazing, central, u, 0.62, 0.72, 0.56, false, true);
    basementCount += 1;
  }

  for (const side of [-1, 1] as const) {
    const wingU0 = side < 0 ? -22.1 : 11.0;
    const wingU1 = side < 0 ? -11.0 : 22.4;
    const wing = facadeV(frame, wingU0, wingU1, frontV + 0.02, 1);
    const center = (wingU0 + wingU1) / 2;
    const offsets = side < 0 ? [center - 3.25, center, center + 3.25] : [center - 3.25, center, center + 3.25];
    addWindowRow(solid, glazing, wing, offsets.map((u) => u - center), 2.9, 1.18, 2.18);
    count += 3;
    addWindowRow(solid, glazing, wing, offsets.map((u) => u - center), 0.58, 0.68, 0.5);
    basementCount += 3;
    pushPanel(solid, wing, 0, 4.82, wing.length - 0.35, 0.36, 0.036, TRIM_WHITE, 0.97);
    pushBoxFrame(solid, wing, 0, 0.018, wing.length + 0.08, 0.18, 0.98, 1.16, LIMESTONE);
  }

  const rear = facadeV(frame, -10.5, 10.9, -18.42, -1);
  for (const along of [-7.4, -3.7, 0, 3.7, 7.4]) {
    pushSashWindow(solid, glazing, rear, along, 2.75, 1.02, 1.82);
    pushSashWindow(solid, glazing, rear, along, 4.65, 0.92, 1.18);
    count += 2;
  }
  for (const side of [-1, 1] as const) {
    const end = side < 0
      ? facadeU(frame, -0.3, frontV, -22.28, -1)
      : facadeU(frame, 0, frontV, 22.55, 1);
    for (const along of [-3.2, 0, 3.2]) {
      pushSashWindow(solid, glazing, end, along, 2.85, 1.02, 1.92);
      pushSashWindow(solid, glazing, end, along, 4.65, 0.9, 1.14);
      count += 2;
    }
  }
  return { frontSashCount: count, basementWindowCount: basementCount };
}

function addRoofscapeAndMassing(
  solid: Sink,
  frame: MadisonFrame,
  localOuter: readonly Vec2[],
  skirtDepth: number,
  frontV: number,
): void {
  // Measured OSM outline retained as the raised stone basement/plinth. This is
  // the only use of the irregular polygon as a whole; the upper masses are
  // rectangular construction bays inferred from the two frontal photographs.
  pushExtrudedWalls(solid, localOuter, -skirtDepth, BASEMENT_TOP, BASEMENT_STONE, -0.018);
  pushExtrudedWalls(solid, localOuter, -skirtDepth, 0.32, BASEMENT_SHADOW, -0.045);
  pushPolygonCap(solid, localOuter, undefined, BASEMENT_TOP + 0.015, LIMESTONE);

  pushUvBox(solid, frame, -11.0, -1.8, 11.0, frontV, 0, CENTRAL_WALL_TOP, BRICK, BRICK_DARK, true);
  pushUvBox(solid, frame, -22.25, -0.25, -11.0, frontV - 0.06, 0, LOWER_WALL_TOP, BRICK, BRICK_DARK, true);
  pushUvBox(solid, frame, 11.0, -0.05, 22.55, frontV, 0, LOWER_WALL_TOP, BRICK, BRICK_DARK, true);
  pushUvBox(solid, frame, -10.5, -18.4, 10.9, -0.05, 0, LOWER_WALL_TOP, BRICK, BRICK_DARK, true);
  pushUvBox(solid, frame, -10.4, -18.4, -7.2, -2.0, 0, LOWER_WALL_TOP - 0.35, BRICK, BRICK_DARK, true);
  pushUvBox(solid, frame, 7.2, -21.1, 11.0, -0.2, 0, LOWER_WALL_TOP - 0.18, BRICK, BRICK_DARK, true);

  // White corner pilasters/quoins on the principal central block.
  const front = facadeV(frame, -11.0, 11.0, frontV + 0.02, 1);
  for (const along of [-10.45, -5.0, 5.0, 10.45]) {
    pushBoxFrame(solid, front, along, 0.015, 0.54, 0.16, BASEMENT_TOP, 6.62, COLUMN_WHITE);
  }
  pushPanel(solid, front, 0, 6.72, 21.6, 0.62, 0.045, TRIM_WHITE, 0.98);

  // Hipped slate roofs: the central peak is fixed by the committed measured
  // height record (10.0 m, target=peak), while lower wing peaks remain subordinate.
  pushHipRoof(solid, uvRing(frame, -11.35, -2.15, 11.35, frontV + 0.32), CENTRAL_WALL_TOP, 10.0 - CENTRAL_WALL_TOP, ROOF_SLATE);
  pushHipRoof(solid, uvRing(frame, -22.55, -0.55, -10.72, frontV + 0.18), LOWER_WALL_TOP, WING_ROOF_PEAK - LOWER_WALL_TOP, ROOF_SLATE);
  pushHipRoof(solid, uvRing(frame, 10.72, -0.35, 22.85, frontV + 0.18), LOWER_WALL_TOP, WING_ROOF_PEAK - LOWER_WALL_TOP, ROOF_SLATE);
  pushHipRoof(solid, uvRing(frame, -10.85, -18.72, 11.18, 0.18), LOWER_WALL_TOP, REAR_ROOF_PEAK - LOWER_WALL_TOP, ROOF_SLATE);

  for (const [u, v] of [[-7.8, -4.8], [8.2, -4.8]] as const) {
    pushUvBox(solid, frame, u - 0.45, v - 0.35, u + 0.45, v + 0.35, 6.2, 8.05, BRICK_DARK, BRICK_DARK, true);
    pushUvBox(solid, frame, u - 0.56, v - 0.44, u + 0.56, v + 0.44, 8.02, 8.22, BRICK_DARK, BRICK_DARK, true);
  }
}

function addForecourtWalls(
  solid: Sink,
  frame: MadisonFrame,
  frontV: number,
): { wallRuns: number; copingStones: number } {
  let copingStones = 0;
  const wallRuns = [
    [-20.4, -7.4],
    [7.4, 20.4],
  ] as const;
  for (const [u0, u1] of wallRuns) {
    pushUvBox(solid, frame, u0, frontV + 6.1, u1, frontV + 6.62, -0.06, 0.58, BRICK, BRICK_DARK, true);
    pushUvBox(solid, frame, u0 - 0.1, frontV + 5.98, u1 + 0.1, frontV + 6.74, 0.56, 0.72, LIMESTONE, LIMESTONE, true);
    copingStones += Math.max(1, Math.floor((u1 - u0) / 2.2));
    for (const u of [u0, u1]) {
      pushUvBox(solid, frame, u - 0.34, frontV + 5.86, u + 0.34, frontV + 6.86, -0.08, 0.95, BRICK_DARK, LIMESTONE, true);
    }
  }
  return { wallRuns: wallRuns.length, copingStones };
}

interface BowlPatchResult {
  triangles: number;
  minRelief: number;
  maxRelief: number;
  openLawnPanels: number;
}

function addMeasuredOpenLawn(
  solid: GeometrySink,
  bowlOutline: readonly Vec2[] | undefined,
  cx: number,
  cz: number,
  baseY: number,
  terrain?: TerrainSampler,
): BowlPatchResult {
  if (!bowlOutline || bowlOutline.length !== 4) return { triangles: 0, minRelief: 0, maxRelief: 0, openLawnPanels: 0 };
  // OSM order is south, west, north, east. Inset the walking-scale turf skin so
  // it does not cover the already-authored circulation lines at the rim. It is
  // a terrain-conforming landcover surface only: no striping, bleachers, posts,
  // or grading operation.
  const corners = bowlOutline.map(([x, z]): Vec2 => [x - cx, z - cz]);
  const [a, b, c, d] = corners as [Vec2, Vec2, Vec2, Vec2];
  const point = (s: number, t: number): Vec2 => {
    const ab: Vec2 = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
    const dc: Vec2 = [d[0] + (c[0] - d[0]) * s, d[1] + (c[1] - d[1]) * s];
    return [ab[0] + (dc[0] - ab[0]) * t, ab[1] + (dc[1] - ab[1]) * t];
  };
  const inset = 0.12;
  const su = 10;
  const sv = 12;
  const grid: Array<Array<[number, number, number]>> = [];
  let minRelief = Infinity;
  let maxRelief = -Infinity;
  for (let j = 0; j <= sv; j += 1) {
    const row: Array<[number, number, number]> = [];
    const t = inset + (1 - inset * 2) * (j / sv);
    for (let i = 0; i <= su; i += 1) {
      const s = inset + (1 - inset * 2) * (i / su);
      const [x, z] = point(s, t);
      const worldX = cx + x;
      const worldZ = cz + z;
      const ground = terrain ? terrain.sampleHeight(worldX, worldZ) : baseY;
      const relief = ground - baseY + 0.035;
      minRelief = Math.min(minRelief, relief);
      maxRelief = Math.max(maxRelief, relief);
      row.push([x, relief, z]);
    }
    grid.push(row);
  }
  const normals = grid.map((row, j) => row.map((p, i) => {
    const west = grid[j]![Math.max(0, i - 1)]!;
    const east = grid[j]![Math.min(su, i + 1)]!;
    const north = grid[Math.max(0, j - 1)]![i]!;
    const south = grid[Math.min(sv, j + 1)]![i]!;
    const tangentU = subtract3(east, west);
    const tangentV = subtract3(south, north);
    const normal = normalize3(cross3(tangentV, tangentU));
    return normal[1] < 0 ? ([-normal[0], -normal[1], -normal[2]] as [number, number, number]) : normal;
  }));
  let triangles = 0;
  for (let j = 0; j < sv; j += 1) {
    for (let i = 0; i < su; i += 1) {
      const p00 = grid[j]![i]!;
      const p01 = grid[j]![i + 1]!;
      const p10 = grid[j + 1]![i]!;
      const p11 = grid[j + 1]![i + 1]!;
      const n00 = normals[j]![i]!;
      const n01 = normals[j]![i + 1]!;
      const n10 = normals[j + 1]![i]!;
      const n11 = normals[j + 1]![i + 1]!;
      const release = j >= sv - 3;
      pushSmoothTri(solid, p00, p01, p11, n00, n01, n11, release ? TURF_RELEASE : TURF_OPEN);
      pushSmoothTri(solid, p00, p11, p10, n00, n11, n10, release ? TURF_RELEASE : TURF_OPEN);
      triangles += 2;
    }
  }
  return {
    triangles,
    minRelief: Number(minRelief.toFixed(3)),
    maxRelief: Number(maxRelief.toFixed(3)),
    openLawnPanels: su * sv,
  };
}

function measuredBowlRelief(bowlOutline: readonly Vec2[] | undefined, terrain?: TerrainSampler): { centerToWestRim: number; centerToEastRim: number; centerToHallRim: number; southReleaseDrop: number } {
  if (!bowlOutline || bowlOutline.length !== 4 || !terrain) return { centerToWestRim: 0, centerToEastRim: 0, centerToHallRim: 0, southReleaseDrop: 0 };
  const centerX = bowlOutline.reduce((sum, p) => sum + p[0], 0) / bowlOutline.length;
  const centerZ = bowlOutline.reduce((sum, p) => sum + p[1], 0) / bowlOutline.length;
  const center = terrain.sampleHeight(centerX, centerZ);
  // These rim/release stations are the lane's fixed proof/context stations.
  // Their coordinates are derived composition anchors; the elevation deltas are
  // measured terrain samples rather than a regrading specification.
  const westRim: Vec2 = [40, -218];
  const eastRim: Vec2 = [160, -200];
  const hallRim: Vec2 = [75, -170];
  const southRelease: Vec2 = [102, -285];
  return {
    centerToWestRim: Number((terrain.sampleHeight(westRim[0], westRim[1]) - center).toFixed(2)),
    centerToEastRim: Number((terrain.sampleHeight(eastRim[0], eastRim[1]) - center).toFixed(2)),
    centerToHallRim: Number((terrain.sampleHeight(hallRim[0], hallRim[1]) - center).toFixed(2)),
    southReleaseDrop: Number((center - terrain.sampleHeight(southRelease[0], southRelease[1])).toFixed(2)),
  };
}

export function buildMadisonBowlDistrictLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = localRing(building, cx, cz, 45, 32, 0.025);
  const frame = frameFromFootprint(localOuter);
  const extents = uvExtents(frame, localOuter);
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 2.0 };
  const skirtDepth = Math.max(2.0, pad.skirtDepth);
  const measured = MEASURED_BUILDING_HEIGHT_BY_ID.get(building?.id ?? MADISON_BUILDING_ID);
  const measuredHeight = measured?.heightMeters ?? 10;
  const frontV = extents.maxV - 0.12;
  const bowlArea = world.areas.find((area) => area.id === MADISON_BOWL_AREA_ID);

  const solid = createSink();
  const glazing = createSink();

  addRoofscapeAndMassing(solid, frame, localOuter, skirtDepth, frontV);
  const rhythm = addFacadeRhythm(solid, glazing, frame, frontV);
  addMadisonEntrance(solid, glazing, frame, frontV);
  const forecourt = addForecourtWalls(solid, frame, frontV);
  const lawn = addMeasuredOpenLawn(solid, bowlArea?.outline, cx, cz, pad.base, terrain);
  const bowlRelief = measuredBowlRelief(bowlArea?.outline, terrain);

  finishLandmark(
    group,
    "landmark-madison-bowl-district",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      osmBuildingWayId: MADISON_BUILDING_ID,
      osmBowlWayId: MADISON_BOWL_AREA_ID,
      measuredHeightMeters: measuredHeight,
      measuredHeightTarget: measured?.target ?? "peak",
      measuredPeakRoofscapeMeters: 10.0,
      redBrickClassicalMass: true,
      raisedStoneBasement: true,
      broadEntranceStairTreads: 8,
      whiteColossalEntranceOrderColumns: 4,
      continuousEntablatureNoPediment: true,
      sashHierarchy: true,
      frontAndWingSashWindows: rhythm.frontSashCount,
      raisedBasementWindows: rhythm.basementWindowCount,
      flankingLowerWings: 2,
      rearMeasuredFootprintWing: true,
      hippedSlateRoofscape: true,
      brickChimneys: 2,
      forecourtBrickWallRuns: forecourt.wallRuns,
      forecourtCopingStoneCount: forecourt.copingStones,
      measuredOpenLawnSurfacePanels: lawn.openLawnPanels,
      preservedMeasuredBowlDepression: terrain !== undefined,
      rimReleaseOpenAndUnobstructed: true,
      bowlReliefCenterToWestRimMeters: bowlRelief.centerToWestRim,
      bowlReliefCenterToEastRimMeters: bowlRelief.centerToEastRim,
      bowlReliefCenterToHallRimMeters: bowlRelief.centerToHallRim,
      bowlSouthReleaseDropMeters: bowlRelief.southReleaseDrop,
      noInventedStripingBleachersOrLightPositions: true,
      goalpostsOmittedPendingSecondCurrentSource: true,
      signageTextOmitted: true,
      consumesBuildingFootprint: true,
    },
    [
      "OpenStreetMap way/44528323 — measured Madison Hall footprint, brick/hipped source classification, and measured entrance node n8171630239 at the front facade",
      "OpenStreetMap way/240399780 — measured Madison Bowl sports-area outline; existing terrain heights supply the bowl depression and open southward release",
      "https://commons.wikimedia.org/wiki/File:Madison_Hall,_University_of_Virginia.jpg — frontal evidence for red-brick classical mass, raised stone basement, broad stair, four-column colossal white entrance order, entablature, sash hierarchy, and lower wing relationship",
      "https://commons.wikimedia.org/wiki/File:Madison_Hall,_University_of_Virginia_(wide).jpg — wider frontal evidence for flanking lower wings, forecourt brick walls/coping, basement windows, and entrance-walk composition",
      "https://commons.wikimedia.org/wiki/File:UVA_Mad_Bowl.jpg — bowl evidence for the broad open sunken lawn, grass rim, tree/building skyline, and one set of tall goalposts (not reconstructed because the lane lacks a second current corroborating source)",
      "in-repo measured building height evidence w44528323 — confidence-100 measured peak value 10.0 m, measuredRoofMeters 12.81 and measuredPeakMeters 14.45 retained as artifact diagnostics rather than substituted for the committed integration value",
    ],
    {
      evidenceQuality: "measured-osm-footprint-height-bowl-and-commons-photo-evidence; detail-proportions-derived-or-inferred",
      provenance: {
        measured: "OSM building footprint, entrance node, Madison Bowl sports-area outline, terrain samples, and committed confidence-100 measured height value 10.0 m",
        publishedVisual: "three named Commons photographs establish the classical frontal composition, lower wings, forecourt walls, open sunken lawn, grass rim, and skyline context",
        derived: "front facade frame from the measured footprint orthogonal edge family, wing/rear mass subdivision, stair count proportions, bowl-rim relief statistics, and terrain-conforming inset open-lawn surface",
        inferred: "exact roof pitch distribution, rear wing articulation, muntin counts, basement opening rhythm, chimney placement, forecourt wall plan, and simplified blank cartouche/pediment construction",
        excluded: "readable signs/text, interior program, striping, bleachers, lighting positions, sledding or pickup-game mechanics, vegetation-system edits, and goalposts pending a second current source",
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          wallTopY: CENTRAL_WALL_TOP,
          measuredHeightMeters: measuredHeight,
          modeledRoofPeakY: 10.0,
          uvExtents: extents,
          bowlPatchRelief: [lawn.minRelief, lawn.maxRelief],
        },
      },
      includeTriangleBudget: true,
    },
  );

  const landmark = group.children[group.children.length - 1];
  if (!landmark) return;
  landmark.userData.evidenceNotes = {
    measured: [
      "w44528323 measured footprint and n8171630239 entrance position",
      "w240399780 measured Madison Bowl outline and existing terrain depression/release",
      "committed measured building-height row w44528323 heightMeters=10.0 target=peak confidence=100",
    ],
    published: [
      "Madison_Hall,_University_of_Virginia.jpg",
      "Madison_Hall,_University_of_Virginia_(wide).jpg",
      "UVA_Mad_Bowl.jpg",
    ],
    derived: [
      "orthogonal-edge facade frame, entrance center, massing extents, bowl-rim relief statistics, and terrain-conforming inset open-lawn surface",
    ],
    inferred: [
      "exact sash/muntin rhythm, roof pitch allocation below the 10.0 m peak, rear mass articulation, forecourt wall plan, blank ornament, and chimney positions",
    ],
    excludedInference: [
      "goalposts visible in one Commons photograph are omitted pending second/current corroboration",
      "no striping, bleachers, lighting positions, signage text, interiors, or game mechanics are invented",
    ],
  };
}
