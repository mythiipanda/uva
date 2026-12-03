import * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  GLASS,
  ROOF_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { ensureCCW, polygonDistance, ringDistance, signedArea } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox, pushPrism } from "./classical";

type Sink = GeometrySink;

const LOWER_HEIGHT = 7.1;
const CORE_HEIGHT = 13.25;
const WING_HEIGHT = 10.15;
const CORE_RISE = 2.2;
const WING_RISE = 1.45;
const PORTLAND_STONE = 0xb7b0a4;
const STONE_SHADOW = 0x79736a;
const NEWCOMB_GLASS = 0x5f7f8f;
const NEWCOMB_GLASS_DARK = 0x314c5a;
const ROOF_MEMBRANE = 0x3c4148;
const INSCRIPTION = 0x6c665f;

interface PlanFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface PlanUv {
  x: number;
  z: number;
  u: number;
  v: number;
}

interface PlanModel {
  frame: PlanFrame;
  bounds: { minU: number; maxU: number; minV: number; maxV: number };
  entrance: PlanUv & { score: number };
}

interface FacadeFrame {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

interface FacadeStats {
  sashWindows: number;
  tallWindows: number;
  rearWindows: number;
  archedWindows: number;
  stringCourses: number;
}

function fallbackFootprint(cx: number, cz: number): Vec2[] {
  return [
    [cx - 44, cz - 20],
    [cx + 44, cz - 20],
    [cx + 44, cz + 20],
    [cx - 44, cz + 20],
  ];
}

function distancePointToSegment(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length2 = dx * dx + dz * dz;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / length2)) : 0;
  const x = a[0] + dx * t;
  const z = a[1] + dz * t;
  return Math.hypot(px - x, pz - z);
}

function entranceCirculationScore(world: WorldSnapshot, x: number, z: number): number {
  let pathScore = 0;
  for (const line of world.lines) {
    if (line.kind !== "path" && line.kind !== "road") continue;
    let nearest = Infinity;
    let length = 0;
    for (let i = 0; i + 1 < line.points.length; i += 1) {
      nearest = Math.min(nearest, distancePointToSegment(x, z, line.points[i]!, line.points[i + 1]!));
      length += Math.hypot(line.points[i + 1]![0] - line.points[i]![0], line.points[i + 1]![1] - line.points[i]![1]);
    }
    if (nearest < 10) pathScore += ((10 - nearest) * line.width * Math.min(length, 60)) / 10;
  }

  let plazaScore = 0;
  for (const area of world.areas) {
    if (area.kind !== "plaza") continue;
    const distance = polygonDistance(x, z, area.outline, area.holes ?? []);
    if (distance < 25) plazaScore += Math.abs(signedArea(area.outline)) / (1 + distance);
  }
  return pathScore + plazaScore;
}

function derivePlan(localRing: readonly Vec2[], world: WorldSnapshot, cx: number, cz: number): PlanModel {
  let ux = 1;
  let uz = 0;
  let longest = -1;
  for (let i = 0; i < localRing.length; i += 1) {
    const a = localRing[i]!;
    const b = localRing[(i + 1) % localRing.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > longest) {
      longest = length;
      ux = dx / length;
      uz = dz / length;
    }
  }
  let vx = -uz;
  let vz = ux;
  const frame = () => ({ ux, uz, vx, vz });
  const project = (x: number, z: number): PlanUv => ({
    x,
    z,
    u: x * ux + z * uz,
    v: x * vx + z * vz,
  });
  const projectRing = () => localRing.map(([x, z]) => project(x, z));

  const entranceCandidates = world.points
    .filter((point) => point.kind === "entrance")
    .map((point) => {
      const x = point.position[0] - cx;
      const z = point.position[1] - cz;
      return { point, projected: project(x, z), boundaryDistance: ringDistance(x, z, localRing) };
    })
    .filter((candidate) => candidate.boundaryDistance < 1.35)
    .map((candidate) => ({
      ...candidate.projected,
      boundaryDistance: candidate.boundaryDistance,
      score: entranceCirculationScore(world, candidate.point.position[0], candidate.point.position[1]),
    }))
    .sort((a, b) => b.score - a.score);

  let best: (PlanUv & { score: number }) | undefined = entranceCandidates[0];
  if (best && best.v < 0) {
    vx = -vx;
    vz = -vz;
    const rebased = entranceCandidates.map((point) => ({ ...project(point.x, point.z), boundaryDistance: point.boundaryDistance, score: point.score }));
    best = rebased.sort((a, b) => b.score - a.score)[0];
  }

  let points = projectRing();
  let minV = Math.min(...points.map((point) => point.v));
  let maxV = Math.max(...points.map((point) => point.v));
  const vRange = Math.max(1, maxV - minV);
  const frontThreshold = maxV - Math.min(5, vRange * 0.12);
  const frontmost = points.filter((point) => point.v >= frontThreshold);
  const frontMeanU = frontmost.reduce((sum, point) => sum + point.u, 0) / Math.max(1, frontmost.length);
  if (frontMeanU < 0) {
    ux = -ux;
    uz = -uz;
    points = projectRing();
    if (best) best = { ...project(best.x, best.z), score: best.score };
  }

  points = projectRing();
  minV = Math.min(...points.map((point) => point.v));
  maxV = Math.max(...points.map((point) => point.v));
  const minU = Math.min(...points.map((point) => point.u));
  const maxU = Math.max(...points.map((point) => point.u));
  const fallbackU = (minU + maxU) / 2;
  const fallbackX = fallbackU * ux + maxV * vx;
  const fallbackZ = fallbackU * uz + maxV * vz;
  const fallback = project(fallbackX, fallbackZ);
  const entrance = best ?? { ...fallback, score: 0 };
  return { frame: frame(), bounds: { minU, maxU, minV, maxV }, entrance };
}

function uvToXz(frame: PlanFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function xzToUv(frame: PlanFrame, x: number, z: number): { u: number; v: number } {
  return { u: x * frame.ux + z * frame.uz, v: x * frame.vx + z * frame.vz };
}

function uvRect(frame: PlanFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return ensureCCW([
    uvToXz(frame, u0, v0),
    uvToXz(frame, u1, v0),
    uvToXz(frame, u1, v1),
    uvToXz(frame, u0, v1),
  ]);
}

function uvFacade(frame: PlanFrame, u: number, v: number, normalPositiveV: boolean): FacadeFrame {
  const [x, z] = uvToXz(frame, u, v);
  const sign = normalPositiveV ? 1 : -1;
  return { x, z, tx: frame.ux, tz: frame.uz, nx: frame.vx * sign, nz: frame.vz * sign };
}

function facadePoint(frame: FacadeFrame, along: number, outward: number): Vec2 {
  return [frame.x + frame.tx * along + frame.nx * outward, frame.z + frame.tz * along + frame.nz * outward];
}

function pushQuadFacing(
  sink: Sink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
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
    pushQuad(sink, ax, ay, az, dx, dy, dz, cx, cy, cz, bx, by, bz, nx, ny, nz, r * tint, g * tint, b * tint);
  } else {
    pushQuad(sink, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, r * tint, g * tint, b * tint);
  }
}

function pushTriFacing(
  sink: Sink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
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

function pushPanel(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const [lx, lz] = facadePoint(frame, along - width / 2, outward);
  const [rx, rz] = facadePoint(frame, along + width / 2, outward);
  pushQuadFacing(sink, lx, y0, lz, rx, y0, rz, rx, y1, rz, lx, y1, lz, frame.nx, 0, frame.nz, hex, tint);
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

function pushRectWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  tall = false,
): void {
  pushPanel(solid, frame, along, centerY, width + 0.3, height + 0.3, 0.035, TRIM_WHITE, 0.97);
  pushPanel(glazing, frame, along, centerY, width, height, 0.078, tall ? NEWCOMB_GLASS : NEWCOMB_GLASS_DARK, 0.96);
  const verticalMuntins = tall ? Math.max(3, Math.round(width / 0.82)) : 2;
  const horizontalMuntins = tall ? Math.max(4, Math.round(height / 0.86)) : 3;
  for (let i = 1; i <= verticalMuntins; i += 1) {
    const offset = -width / 2 + (i / (verticalMuntins + 1)) * width;
    pushPanel(solid, frame, along + offset, centerY, 0.062, height, 0.105, TRIM_WHITE, 1.02);
  }
  for (let i = 1; i <= horizontalMuntins; i += 1) {
    const y = centerY - height / 2 + (i / (horizontalMuntins + 1)) * height;
    pushPanel(solid, frame, along, y, width, 0.058, 0.108, TRIM_WHITE, 1.0);
  }
  pushFacadeBox(solid, frame, along, width + 0.44, 0.16, centerY - height / 2 - 0.18, centerY - height / 2 - 0.07, 0.025, PORTLAND_STONE);
}

function pushArchShape(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  baseY: number,
  springY: number,
  radius: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const segments = 10;
  const shape: Array<[number, number]> = [[-radius, baseY], [radius, baseY], [radius, springY]];
  for (let i = 1; i <= segments; i += 1) {
    const angle = (i / segments) * Math.PI;
    shape.push([Math.cos(angle) * radius, springY + Math.sin(angle) * radius]);
  }
  const [x0, z0] = facadePoint(frame, along + shape[0]![0], outward);
  for (let i = 1; i + 1 < shape.length; i += 1) {
    const [x1, z1] = facadePoint(frame, along + shape[i]![0], outward);
    const [x2, z2] = facadePoint(frame, along + shape[i + 1]![0], outward);
    pushTriFacing(sink, x0, shape[0]![1], z0, x1, shape[i]![1], z1, x2, shape[i + 1]![1], z2, frame.nx, 0, frame.nz, hex, tint);
  }
}

function pushArchedWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  baseY: number,
  width: number,
  height: number,
): void {
  const radius = width / 2;
  const springY = baseY + height - radius;
  pushArchShape(solid, frame, along, baseY - 0.12, springY + 0.12, radius + 0.22, 0.04, TRIM_WHITE, 0.98);
  pushArchShape(glazing, frame, along, baseY, springY, radius, 0.09, GLASS, 0.92);
  pushPanel(solid, frame, along, baseY + (springY - baseY) / 2, 0.085, springY - baseY, 0.125, TRIM_WHITE);
  pushPanel(solid, frame, along, springY - 0.05, width * 0.92, 0.085, 0.13, TRIM_WHITE);
  for (const side of [-0.55, 0.55]) {
    pushPanel(solid, frame, along + side * radius, baseY + (springY - baseY) / 2, 0.065, springY - baseY, 0.122, TRIM_WHITE);
  }
  pushFacadeBox(solid, frame, along, width + 0.5, 0.2, baseY - 0.34, baseY - 0.16, 0.025, PORTLAND_STONE);
}

const PIXEL_FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
};

function pushPixelText(sink: Sink, frame: FacadeFrame, text: string, centerAlong: number, bottomY: number, outward: number, scale: number, hex: number): void {
  const charWidth = 5;
  const gap = 1;
  const widthUnits = text.split("").reduce((sum, char) => sum + (char === " " ? 3 : charWidth) + gap, -gap);
  let cursor = centerAlong - (widthUnits * scale) / 2;
  for (const char of text) {
    if (char === " ") {
      cursor += 4 * scale;
      continue;
    }
    const glyph = PIXEL_FONT[char];
    if (!glyph) continue;
    for (let row = 0; row < glyph.length; row += 1) {
      for (let col = 0; col < glyph[row]!.length; col += 1) {
        if (glyph[row]![col] !== "1") continue;
        pushPanel(sink, frame, cursor + (col + 0.5) * scale, bottomY + (6 - row + 0.5) * scale, scale * 0.78, scale * 0.78, outward, hex, 1);
      }
    }
    cursor += (charWidth + gap) * scale;
  }
}

function perimeterFrames(ring: readonly Vec2[]): Array<FacadeFrame & { length: number }> {
  const frames: Array<FacadeFrame & { length: number }> = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 2) continue;
    const tx = dx / length;
    const tz = dz / length;
    frames.push({
      x: (a[0] + b[0]) / 2,
      z: (a[1] + b[1]) / 2,
      tx,
      tz,
      nx: tz,
      nz: -tx,
      length,
    });
  }
  return frames;
}

function addPerimeterWindows(solid: Sink, glazing: Sink, localRing: readonly Vec2[], plan: PlanModel): FacadeStats {
  const stats: FacadeStats = { sashWindows: 0, tallWindows: 0, rearWindows: 0, archedWindows: 0, stringCourses: 0 };
  for (const edge of perimeterFrames(localRing)) {
    if (edge.length < 5) continue;
    const mid = xzToUv(plan.frame, edge.x, edge.z);
    const frontness = edge.nx * plan.frame.vx + edge.nz * plan.frame.vz;
    const endness = edge.nx * plan.frame.ux + edge.nz * plan.frame.uz;
    const margin = Math.min(1.9, edge.length * 0.15);
    const usable = edge.length - margin * 2;
    if (usable < 2.8) continue;

    const placeRow = (spacing: number, width: number, height: number, centerY: number, tall: boolean, countAs: "sash" | "tall" | "rear") => {
      const count = Math.max(1, Math.floor(usable / spacing));
      for (let i = 0; i < count; i += 1) {
        const along = -usable / 2 + ((i + 0.5) / count) * usable;
        const [x, z] = facadePoint(edge, along, 0);
        const uv = xzToUv(plan.frame, x, z);
        if (Math.abs(uv.u - plan.entrance.u) < 5.8 && Math.abs(uv.v - plan.entrance.v) < 3.4 && centerY < 6.4) continue;
        pushRectWindow(solid, glazing, edge, along, centerY, width, height, tall);
        if (countAs === "sash") stats.sashWindows += 1;
        else if (countAs === "tall") stats.tallWindows += 1;
        else stats.rearWindows += 1;
      }
    };

    if (frontness > 0.72) {
      const projectingDiningEdge = mid.v > plan.entrance.v + 3.2;
      if (projectingDiningEdge) {
        placeRow(5.05, 3.65, 4.35, 3.35, true, "tall");
        pushFacadeBox(solid, edge, 0, edge.length - 0.35, 0.2, 6.78, 7.04, 0.02, TRIM_WHITE);
        pushFacadeBox(solid, edge, 0, edge.length - 0.55, 0.16, 0.58, 0.78, 0.018, PORTLAND_STONE);
        for (const side of [-1, 1]) {
          pushFacadeBox(solid, edge, side * (edge.length / 2 - 0.42), 0.54, 0.2, 0.72, 6.78, 0.025, TRIM_WHITE);
        }
        stats.stringCourses += 2;
      } else {
        placeRow(4.15, 1.42, 2.08, 2.15, false, "sash");
        placeRow(4.15, 1.42, 1.98, 5.28, false, "sash");
        pushFacadeBox(solid, edge, 0, edge.length - 0.55, 0.16, 3.55, 3.68, 0.018, PORTLAND_STONE);
        pushFacadeBox(solid, edge, 0, edge.length - 0.45, 0.18, 6.82, 7.02, 0.02, TRIM_WHITE);
        stats.stringCourses += 2;
      }
    } else if (frontness < -0.72 && edge.length > 8) {
      placeRow(4.15, 1.22, 1.88, 2.1, false, "rear");
      placeRow(4.15, 1.22, 1.82, 5.18, false, "rear");
      if (edge.length > 18) placeRow(5.0, 1.08, 1.58, 8.85, false, "rear");
    } else if (Math.abs(endness) > 0.78 && edge.length > 9.5) {
      placeRow(4.6, 1.2, 1.82, 2.1, false, "sash");
      placeRow(4.6, 1.2, 1.76, 5.18, false, "sash");
    }
  }
  return stats;
}

function pushUvBox(sink: Sink, frame: PlanFrame, u: number, v: number, width: number, depth: number, y0: number, y1: number, hex: number): void {
  const [x, z] = uvToXz(frame, u, v);
  pushOrientedBox(sink, x, z, frame.ux, frame.uz, width, depth, y0, y1, hex);
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function roofSlopeNormal(frame: PlanFrame, frontSide: boolean, depth: number, rise: number): [number, number, number] {
  const inward = frontSide ? -1 : 1;
  const sx = frame.vx * inward * depth * 0.5;
  const sz = frame.vz * inward * depth * 0.5;
  let nx = -frame.uz * rise;
  let ny = frame.uz * sx - frame.ux * sz;
  let nz = frame.ux * rise;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return normalize3(nx, ny, nz);
}

function pushUvGableRoof(sink: Sink, frame: PlanFrame, u0: number, v0: number, u1: number, v1: number, baseY: number, rise: number): void {
  const a = uvToXz(frame, u0, v0);
  const b = uvToXz(frame, u1, v0);
  const c = uvToXz(frame, u1, v1);
  const d = uvToXz(frame, u0, v1);
  const vm = (v0 + v1) / 2;
  const r0 = uvToXz(frame, u0, vm);
  const r1 = uvToXz(frame, u1, vm);
  const peakY = baseY + rise;
  const depth = v1 - v0;
  const rearNormal = roofSlopeNormal(frame, false, depth, rise);
  const frontNormal = roofSlopeNormal(frame, true, depth, rise);
  pushQuadFacing(sink, a[0], baseY, a[1], b[0], baseY, b[1], r1[0], peakY, r1[1], r0[0], peakY, r0[1], rearNormal[0], rearNormal[1], rearNormal[2], ROOF_SLATE);
  pushQuadFacing(sink, d[0], baseY, d[1], c[0], baseY, c[1], r1[0], peakY, r1[1], r0[0], peakY, r0[1], frontNormal[0], frontNormal[1], frontNormal[2], ROOF_SLATE);
  pushTriFacing(sink, a[0], baseY, a[1], d[0], baseY, d[1], r0[0], peakY, r0[1], -frame.ux, 0, -frame.uz, BRICK);
  pushTriFacing(sink, b[0], baseY, b[1], c[0], baseY, c[1], r1[0], peakY, r1[1], frame.ux, 0, frame.uz, BRICK);
  pushUvBox(sink, frame, (u0 + u1) / 2, vm, u1 - u0 + 0.24, 0.32, peakY - 0.03, peakY + 0.15, ROOF_DARK);
}

function pushUvCrossGableRoof(sink: Sink, frame: PlanFrame, u0: number, v0: number, u1: number, v1: number, baseY: number, rise: number): void {
  const a = uvToXz(frame, u0, v0);
  const b = uvToXz(frame, u1, v0);
  const c = uvToXz(frame, u1, v1);
  const d = uvToXz(frame, u0, v1);
  const um = (u0 + u1) / 2;
  const r0 = uvToXz(frame, um, v0);
  const r1 = uvToXz(frame, um, v1);
  const peakY = baseY + rise;
  pushQuadFacing(sink, a[0], baseY, a[1], d[0], baseY, d[1], r1[0], peakY, r1[1], r0[0], peakY, r0[1], 0, 1, 0, ROOF_SLATE);
  pushQuadFacing(sink, b[0], baseY, b[1], c[0], baseY, c[1], r1[0], peakY, r1[1], r0[0], peakY, r0[1], 0, 1, 0, ROOF_SLATE);
  pushTriFacing(sink, a[0], baseY, a[1], b[0], baseY, b[1], r0[0], peakY, r0[1], -frame.vx, 0, -frame.vz, BRICK);
  pushTriFacing(sink, d[0], baseY, d[1], c[0], baseY, c[1], r1[0], peakY, r1[1], frame.vx, 0, frame.vz, BRICK);
  pushUvBox(sink, frame, um, (v0 + v1) / 2, 0.32, v1 - v0 + 0.24, peakY - 0.03, peakY + 0.15, ROOF_DARK);
}

function addSteppedMassing(solid: Sink, plan: PlanModel): { coreU0: number; coreU1: number; coreV0: number; coreV1: number; crossCenterU: number; crossV1: number } {
  const { minU, maxU, minV } = plan.bounds;
  const spanU = maxU - minU;
  const coreU0 = minU + spanU * 0.22;
  const coreU1 = minU + spanU * 0.72;
  const coreV0 = minV + 0.12;
  const coreV1 = plan.entrance.v - 7.25;
  const coreCenterU = (coreU0 + coreU1) / 2;
  const coreCenterV = (coreV0 + coreV1) / 2;
  const coreWidth = coreU1 - coreU0;
  const coreDepth = coreV1 - coreV0;
  const coreRing = uvRect(plan.frame, coreU0, coreV0, coreU1, coreV1);
  pushExtrudedWalls(solid, coreRing, LOWER_HEIGHT - 0.05, CORE_HEIGHT, BRICK);
  pushUvBox(solid, plan.frame, coreCenterU, coreCenterV, coreWidth + 0.34, coreDepth + 0.34, CORE_HEIGHT - 0.26, CORE_HEIGHT, TRIM_WHITE);
  pushUvGableRoof(solid, plan.frame, coreU0, coreV0, coreU1, coreV1, CORE_HEIGHT, CORE_RISE);

  const endMasses: Array<[number, number]> = [
    [minU + 0.55, coreU0 + 0.35],
    [coreU1 - 0.35, maxU - 0.55],
  ];
  for (const [u0, u1] of endMasses) {
    if (u1 - u0 < 8) continue;
    const v1 = coreV1 + 0.7;
    const ring = uvRect(plan.frame, u0, coreV0 + 0.55, u1, v1);
    pushExtrudedWalls(solid, ring, LOWER_HEIGHT - 0.04, WING_HEIGHT, BRICK);
    pushUvBox(solid, plan.frame, (u0 + u1) / 2, (coreV0 + 0.55 + v1) / 2, u1 - u0 + 0.28, v1 - coreV0 - 0.55 + 0.28, WING_HEIGHT - 0.22, WING_HEIGHT, TRIM_WHITE);
    pushUvGableRoof(solid, plan.frame, u0, coreV0 + 0.55, u1, v1, WING_HEIGHT, WING_RISE);
  }

  const crossCenterU = plan.entrance.u - 8.4;
  const crossWidth = 15.8;
  const crossU0 = crossCenterU - crossWidth / 2;
  const crossU1 = crossCenterU + crossWidth / 2;
  const crossV0 = coreV0 + 2.1;
  const crossV1 = coreV1 + 0.38;
  const crossHeight = CORE_HEIGHT - 0.45;
  const crossRing = uvRect(plan.frame, crossU0, crossV0, crossU1, crossV1);
  pushExtrudedWalls(solid, crossRing, LOWER_HEIGHT - 0.03, crossHeight, BRICK);
  pushUvBox(solid, plan.frame, crossCenterU, (crossV0 + crossV1) / 2, crossWidth + 0.3, crossV1 - crossV0 + 0.3, crossHeight - 0.24, crossHeight, TRIM_WHITE);
  pushUvCrossGableRoof(solid, plan.frame, crossU0, crossV0, crossU1, crossV1, crossHeight, 2.05);

  const chimneyUs = [crossCenterU + 0.8, coreU1 - coreWidth * 0.16];
  for (const chimneyU of chimneyUs) {
    const chimneyV = coreV0 + coreDepth * 0.34;
    pushUvBox(solid, plan.frame, chimneyU, chimneyV, 1.55, 1.05, CORE_HEIGHT + 0.3, CORE_HEIGHT + CORE_RISE + 1.35, BRICK_DARK);
    pushUvBox(solid, plan.frame, chimneyU, chimneyV, 1.82, 1.28, CORE_HEIGHT + CORE_RISE + 1.32, CORE_HEIGHT + CORE_RISE + 1.55, PORTLAND_STONE);
  }
  return { coreU0, coreU1, coreV0, coreV1, crossCenterU, crossV1 };
}

function addRoofTerraceRails(solid: Sink, localRing: readonly Vec2[], plan: PlanModel): number {
  let runs = 0;
  for (const edge of perimeterFrames(localRing)) {
    if (edge.length < 8) continue;
    const mid = xzToUv(plan.frame, edge.x, edge.z);
    const frontness = edge.nx * plan.frame.vx + edge.nz * plan.frame.vz;
    if (frontness < 0.72 || mid.v > plan.entrance.v + 3.2) continue;
    const width = edge.length - 0.8;
    pushFacadeBox(solid, edge, 0, width, 0.075, LOWER_HEIGHT + 0.62, LOWER_HEIGHT + 0.72, -0.34, ROOF_DARK);
    pushFacadeBox(solid, edge, 0, width, 0.07, LOWER_HEIGHT + 0.98, LOWER_HEIGHT + 1.08, -0.34, ROOF_DARK);
    const posts = Math.max(2, Math.floor(width / 2.35));
    for (let i = 0; i <= posts; i += 1) {
      const along = -width / 2 + (i / posts) * width;
      pushFacadeBox(solid, edge, along, 0.085, 0.085, LOWER_HEIGHT + 0.04, LOWER_HEIGHT + 1.08, -0.34, ROOF_DARK);
    }
    runs += 1;
  }
  return runs;
}

function addEntrancePortal(solid: Sink, glazing: Sink, plan: PlanModel): void {
  const frame = uvFacade(plan.frame, plan.entrance.u, plan.entrance.v + 0.06, true);
  pushFacadeBox(solid, frame, 0, 11.2, 1.72, -0.08, 0.22, 0.02, PORTLAND_STONE);
  pushPanel(solid, frame, 0, 3.0, 6.5, 5.45, 0.025, BRICK_DARK, 0.82);
  pushPanel(solid, frame, 0, 4.92, 6.05, 0.72, 0.09, NEWCOMB_GLASS_DARK, 0.94);
  for (const side of [-0.86, 0.86]) {
    pushPanel(solid, frame, side, 2.24, 1.58, 3.92, 0.11, TRIM_WHITE);
    pushPanel(glazing, frame, side, 2.92, 1.08, 1.72, 0.15, NEWCOMB_GLASS_DARK);
    for (const vertical of [-0.27, 0.27]) pushPanel(solid, frame, side + vertical, 2.92, 0.055, 1.72, 0.19, TRIM_WHITE);
    for (const y of [2.48, 3.02, 3.56]) pushPanel(solid, frame, side, y, 1.08, 0.055, 0.19, TRIM_WHITE);
    pushPanel(solid, frame, side, 1.22, 1.05, 1.06, 0.16, PORTLAND_STONE, 0.96);
  }
  pushPanel(solid, frame, 0, 2.28, 0.12, 3.92, 0.2, TRIM_WHITE);
  for (const side of [-4.65, 4.65]) {
    pushFacadeBox(solid, frame, side, 0.68, 0.78, 0.18, 6.08, 0.02, PORTLAND_STONE);
  }
  for (const side of [-3.25, 3.25]) {
    const [x, z] = facadePoint(frame, side, 0.86);
    pushPrism(solid, x, z, 0.46, 0.4, 0.28, 5.85, 12, PORTLAND_STONE, true, true);
    pushOrientedBox(solid, x, z, frame.tx, frame.tz, 1.08, 1.08, 5.82, 6.08, PORTLAND_STONE);
    pushOrientedBox(solid, x, z, frame.tx, frame.tz, 1.02, 1.02, 0.22, 0.48, PORTLAND_STONE);
  }
  pushFacadeBox(solid, frame, 0, 10.55, 1.38, 6.02, 7.22, 0.03, PORTLAND_STONE);
  pushFacadeBox(solid, frame, 0, 10.9, 1.52, 7.18, 7.38, 0.0, TRIM_WHITE);
  pushPixelText(solid, frame, "NEWCOMB HALL", 0, 6.34, 0.79, 0.122, INSCRIPTION);
}

function addUpperArchedWindows(solid: Sink, glazing: Sink, plan: PlanModel, core: { coreU0: number; coreU1: number; coreV0: number; crossCenterU: number; crossV1: number }, stats: FacadeStats): void {
  const front = uvFacade(plan.frame, core.crossCenterU, core.crossV1 + 0.02, true);
  pushArchedWindow(solid, glazing, front, 0, 8.02, 3.55, 4.55);
  stats.archedWindows += 1;

  const centerU = (core.coreU0 + core.coreU1) / 2;
  const rear = uvFacade(plan.frame, centerU, core.coreV0 - 0.02, false);
  for (const along of [-11.8, 11.8]) {
    pushArchedWindow(solid, glazing, rear, along, 8.02, 3.35, 4.55);
    stats.archedWindows += 1;
  }
}

export function buildNewcombLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const sourceRing = building?.footprint && building.footprint.length >= 3 ? building.footprint : fallbackFootprint(cx, cz);
  const outerWorld = ensureCCW(sourceRing);
  const localOuter = outerWorld.map(([x, z]): Vec2 => [x - cx, z - cz]);
  const ccwLocal = ensureCCW(localOuter);
  const plan = derivePlan(ccwLocal, world, cx, cz);
  const pad = terrain && building ? measureTerrainPad(terrain, outerWorld) : { base: 0, min: 0, max: 0, skirtDepth: 1.8 };
  const skirtDepth = Math.max(1.8, pad.skirtDepth);

  const solid = createSink();
  const glazing = createSink();
  pushExtrudedWalls(solid, ccwLocal, -skirtDepth, LOWER_HEIGHT, BRICK);
  pushExtrudedWalls(solid, ccwLocal, -skirtDepth, 0.62, BRICK_DARK, -0.045);
  pushPolygonCap(solid, ccwLocal, undefined, LOWER_HEIGHT + 0.015, ROOF_MEMBRANE);

  const core = addSteppedMassing(solid, plan);
  const facadeStats = addPerimeterWindows(solid, glazing, ccwLocal, plan);
  const terraceRailRuns = addRoofTerraceRails(solid, ccwLocal, plan);
  addEntrancePortal(solid, glazing, plan);
  addUpperArchedWindows(solid, glazing, plan, core, facadeStats);

  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = "landmark-newcomb-hall-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
  glass.name = "landmark-newcomb-hall-glass";
  glass.castShadow = false;
  glass.receiveShadow = true;

  const newcomb = new THREE.Group();
  newcomb.name = "landmark-newcomb-hall";
  newcomb.userData.features = {
    circulationWeightedMainEntrance: true,
    mainEntranceScore: Math.round(plan.entrance.score),
    stoneEntrancePortal: true,
    entranceColumns: 2,
    newcombHallInscription: true,
    lowerSashWindows: facadeStats.sashWindows,
    tallDiningWindows: facadeStats.tallWindows,
    rearSashWindows: facadeStats.rearWindows,
    upperArchedWindows: facadeStats.archedWindows,
    frontArchedWindows: 1,
    rearArchedWindows: 2,
    steppedCoreAndWings: true,
    frontGabledPavilion: true,
    roofTerraceRailRuns: terraceRailRuns,
    slatePitchedRoof: true,
    chimneys: 2,
    portico: false,
    cupola: false,
    awnings: false,
    balconies: false,
  };
  newcomb.userData.evidenceFrame = {
    ux: plan.frame.ux,
    uz: plan.frame.uz,
    vx: plan.frame.vx,
    vz: plan.frame.vz,
    entranceU: plan.entrance.u,
    entranceV: plan.entrance.v,
    entranceX: plan.entrance.x,
    entranceZ: plan.entrance.z,
    boundsU: [plan.bounds.minU, plan.bounds.maxU],
    boundsV: [plan.bounds.minV, plan.bounds.maxV],
  };
  newcomb.add(body, glass);
  newcomb.position.set(cx, 0, cz);
  group.add(newcomb);
}
