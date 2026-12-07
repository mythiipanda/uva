import * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  GLASS,
  ROOF_DARK,
  ROOF_SLATE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { entranceCirculationScore } from "../entrance-evidence";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { ensureCCW, ringDistance } from "../geo";
import { measureStairLine, type MeasuredStairRun } from "../steps";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushBeamBetween, pushOrientedBox, pushPrism } from "./classical";

type Sink = GeometrySink;

const LOWER_HEIGHT = 7.1;
const CORE_HEIGHT = 13.25;
const WING_HEIGHT = 10.15;
const CORE_RISE = 2.2;
const WING_RISE = 1.45;
const PORTLAND_STONE = 0xb7b0a4;
const NEWCOMB_GLASS = 0x5f7f8f;
const NEWCOMB_GLASS_DARK = 0x314c5a;
const ROOF_MEMBRANE = 0x3c4148;
const INSCRIPTION = 0x6c665f;
const STEP_STONE = 0xbab4a8;
const STEP_STONE_DARK = 0x77736b;
const RAIL_METAL = 0x30363a;
const PLAZA_STONE = 0x9d978b;
const PLAZA_STONE_WARM = 0xa8a094;
const PLAZA_STONE_COOL = 0x918f88;
const PLAZA_MORTAR = 0x818079;
const PORTICO_SHADOW = 0x2e3438;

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


/** Visible faces of a shallow stone band projecting from a vertical facade.
 * This deliberately omits hidden/back faces; unlike a full box it keeps repeated
 * window lintels and sills affordable while preserving underside/top shadow. */
function pushProjectingBand(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  width: number,
  projection: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  horizontal: "top" | "underside",
): void {
  const inner = outward;
  const outer = outward + projection;
  const [ilx, ilz] = facadePoint(frame, along - width / 2, inner);
  const [irx, irz] = facadePoint(frame, along + width / 2, inner);
  const [olx, olz] = facadePoint(frame, along - width / 2, outer);
  const [orx, orz] = facadePoint(frame, along + width / 2, outer);
  pushQuadFacing(sink, olx, y0, olz, orx, y0, orz, orx, y1, orz, olx, y1, olz, frame.nx, 0, frame.nz, hex, 0.92);
  if (horizontal === "top") {
    pushQuadFacing(sink, ilx, y1, ilz, irx, y1, irz, orx, y1, orz, olx, y1, olz, 0, 1, 0, hex, 1.02);
  } else {
    pushQuadFacing(sink, ilx, y0, ilz, irx, y0, irz, orx, y0, orz, olx, y0, olz, 0, -1, 0, hex, 0.72);
  }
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
  detailed = true,
): void {
  // Measured evidence fixes the punched-opening rhythm; the exact masonry
  // return depth is bounded construction inference. A dark shadow backer,
  // projecting stone head/sill, and side beads keep the sash readable as a
  // wall opening instead of a flat applied stripe.
  pushPanel(solid, frame, along, centerY, width + 0.48, height + 0.42, 0.018, BRICK_DARK, 0.72);
  pushPanel(solid, frame, along, centerY, width + 0.3, height + 0.3, 0.04, TRIM_WHITE, 0.97);
  pushPanel(glazing, frame, along, centerY, width, height, 0.082, tall ? NEWCOMB_GLASS : NEWCOMB_GLASS_DARK, 0.96);
  const verticalMuntins = tall ? Math.max(3, Math.round(width / 0.82)) : 1;
  const horizontalMuntins = tall ? Math.max(4, Math.round(height / 0.86)) : 2;
  for (let i = 1; i <= verticalMuntins; i += 1) {
    const offset = -width / 2 + (i / (verticalMuntins + 1)) * width;
    pushPanel(solid, frame, along + offset, centerY, 0.062, height, 0.105, TRIM_WHITE, 1.02);
  }
  for (let i = 1; i <= horizontalMuntins; i += 1) {
    const y = centerY - height / 2 + (i / (horizontalMuntins + 1)) * height;
    pushPanel(solid, frame, along, y, width, 0.058, 0.108, TRIM_WHITE, 1.0);
  }
  pushProjectingBand(solid, frame, along, width + 0.48, 0.2, centerY - height / 2 - 0.2, centerY - height / 2 - 0.055, 0.018, PORTLAND_STONE, "top");
  if (detailed) {
    pushProjectingBand(solid, frame, along, width + 0.42, 0.15, centerY + height / 2 + 0.04, centerY + height / 2 + 0.16, 0.012, PORTLAND_STONE, "underside");
    for (const side of [-1, 1]) {
      pushPanel(solid, frame, along + side * (width / 2 + 0.18), centerY, 0.11, height, 0.128, PORTLAND_STONE, 0.95);
    }
  }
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
      // Merge contiguous horizontal pixels into one incised stroke segment.
      // This preserves the letter silhouette at walking scale while avoiding
      // dozens of redundant coplanar micro-quads in the inscription.
      for (let col = 0; col < glyph[row]!.length; col += 1) {
        if (glyph[row]![col] !== "1") continue;
        let end = col;
        while (end + 1 < glyph[row]!.length && glyph[row]![end + 1] === "1") end += 1;
        const runLength = end - col + 1;
        pushPanel(
          sink,
          frame,
          cursor + (col + runLength / 2) * scale,
          bottomY + (6 - row + 0.5) * scale,
          (runLength - 0.22) * scale,
          scale * 0.78,
          outward,
          hex,
          1,
        );
        col = end;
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
        pushRectWindow(solid, glazing, edge, along, centerY, width, height, tall, countAs !== "rear");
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
  pushUvBox(solid, plan.frame, coreCenterU, coreCenterV, coreWidth + 0.42, coreDepth + 0.42, CORE_HEIGHT - 0.31, CORE_HEIGHT - 0.13, PORTLAND_STONE);
  pushUvBox(solid, plan.frame, coreCenterU, coreCenterV, coreWidth + 0.52, coreDepth + 0.52, CORE_HEIGHT - 0.14, CORE_HEIGHT, TRIM_WHITE);
  pushUvBox(solid, plan.frame, coreCenterU, coreCenterV, coreWidth + 0.56, coreDepth + 0.56, CORE_HEIGHT - 0.035, CORE_HEIGHT + 0.025, ROOF_DARK);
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
    pushUvBox(solid, plan.frame, (u0 + u1) / 2, (coreV0 + 0.55 + v1) / 2, u1 - u0 + 0.34, v1 - coreV0 - 0.55 + 0.34, WING_HEIGHT - 0.27, WING_HEIGHT - 0.11, PORTLAND_STONE);
    pushUvBox(solid, plan.frame, (u0 + u1) / 2, (coreV0 + 0.55 + v1) / 2, u1 - u0 + 0.43, v1 - coreV0 - 0.55 + 0.43, WING_HEIGHT - 0.12, WING_HEIGHT, TRIM_WHITE);
    pushUvBox(solid, plan.frame, (u0 + u1) / 2, (coreV0 + 0.55 + v1) / 2, u1 - u0 + 0.47, v1 - coreV0 - 0.55 + 0.47, WING_HEIGHT - 0.03, WING_HEIGHT + 0.025, ROOF_DARK);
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
  pushUvBox(solid, plan.frame, crossCenterU, (crossV0 + crossV1) / 2, crossWidth + 0.36, crossV1 - crossV0 + 0.36, crossHeight - 0.29, crossHeight - 0.12, PORTLAND_STONE);
  pushUvBox(solid, plan.frame, crossCenterU, (crossV0 + crossV1) / 2, crossWidth + 0.45, crossV1 - crossV0 + 0.45, crossHeight - 0.13, crossHeight, TRIM_WHITE);
  pushUvBox(solid, plan.frame, crossCenterU, (crossV0 + crossV1) / 2, crossWidth + 0.49, crossV1 - crossV0 + 0.49, crossHeight - 0.032, crossHeight + 0.025, ROOF_DARK);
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

  // The measured circulation evidence fixes the entrance center and OSM wall
  // line. Within that constraint this is a bounded revival-portico assembly:
  // a stone threshold, shadowed recess, paired door leaves, sidelights,
  // slender columns with bases/capitals, and a layered entablature. The exact
  // column diameter and fascia subdivision are construction inference rather
  // than surveyed dimensions.
  pushFacadeBox(solid, frame, 0, 7.2, 0.68, 0.02, 0.2, 0.04, PORTLAND_STONE);
  pushPanel(solid, frame, 0, 3.0, 6.9, 5.68, 0.018, BRICK_DARK, 0.74);
  pushPanel(solid, frame, 0, 3.0, 6.35, 5.35, 0.045, PORTICO_SHADOW, 0.82);

  for (const side of [-3.58, 3.58]) {
    pushFacadeBox(solid, frame, side, 0.54, 0.46, 0.12, 5.82, 0.025, PORTLAND_STONE);
    pushProjectingBand(solid, frame, side, 0.72, 0.22, 5.56, 5.86, 0.03, TRIM_WHITE, "underside");
  }

  pushPanel(solid, frame, 0, 4.74, 5.85, 0.7, 0.1, NEWCOMB_GLASS_DARK, 0.94);
  pushPanel(solid, frame, 0, 4.74, 5.98, 0.88, 0.07, TRIM_WHITE, 0.98);
  for (const x of [-1.78, 0, 1.78]) {
    pushPanel(solid, frame, x, 4.74, 0.07, 0.7, 0.14, TRIM_WHITE);
  }
  for (const side of [-0.86, 0.86]) {
    pushPanel(solid, frame, side, 2.24, 1.58, 4.12, 0.11, TRIM_WHITE);
    pushPanel(glazing, frame, side, 2.92, 1.08, 1.72, 0.15, NEWCOMB_GLASS_DARK);
    for (const vertical of [-0.27, 0.27]) pushPanel(solid, frame, side + vertical, 2.92, 0.055, 1.72, 0.19, TRIM_WHITE);
    for (const y of [2.48, 3.02, 3.56]) pushPanel(solid, frame, side, y, 1.08, 0.055, 0.19, TRIM_WHITE);
    pushPanel(solid, frame, side, 1.22, 1.05, 1.06, 0.16, PORTLAND_STONE, 0.96);
  }
  pushPanel(solid, frame, 0, 2.28, 0.12, 4.12, 0.2, TRIM_WHITE);

  // Column shafts sit clear of the doorway and carry a visible porch ceiling;
  // faceted cylinders keep their cost bounded while reading round at walking scale.
  for (const side of [-3.08, 3.08]) {
    const [x, z] = facadePoint(frame, side, 1.02);
    pushOrientedBox(solid, x, z, frame.tx, frame.tz, 0.92, 0.92, 0.18, 0.5, PORTLAND_STONE);
    pushPrism(solid, x, z, 0.34, 0.29, 0.5, 5.62, 8, PORTLAND_STONE, true, true);
    pushOrientedBox(solid, x, z, frame.tx, frame.tz, 0.86, 0.86, 5.58, 5.88, PORTLAND_STONE);
  }

  // Porch ceiling and stepped fascia give the portico thickness instead of a
  // single grey graphic slab. The dark underside is the shaded soffit plane.
  pushFacadeBox(solid, frame, 0, 9.75, 1.34, 5.82, 5.96, 0.02, PORTICO_SHADOW);
  pushFacadeBox(solid, frame, 0, 10.15, 1.38, 5.94, 6.48, 0.02, PORTLAND_STONE);
  pushFacadeBox(solid, frame, 0, 10.55, 1.5, 6.46, 6.72, 0.0, TRIM_WHITE);
  pushFacadeBox(solid, frame, 0, 10.72, 1.58, 6.7, 6.86, -0.01, ROOF_DARK);
  pushPixelText(solid, frame, "NEWCOMB HALL", 0, 6.08, 1.6, 0.104, INSCRIPTION);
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


interface TerrainContact {
  cx: number;
  cz: number;
  base: number;
  sampler: TerrainSampler | undefined;
}

interface EntranceTerrainWorkStats {
  paverCount: number;
  mortarBeds: number;
  edgeSegments: number;
  stairTreads: number;
  stairRails: number;
  rampRails: number;
  rampLength: number;
  rampDrop: number;
  contactLift: number;
}

function contactGradeY(contact: TerrainContact, x: number, z: number): number {
  if (!contact.sampler) return -0.5;
  return contact.sampler.sampleHeight(contact.cx + x, contact.cz + z) - contact.base;
}

function pushContactQuad(
  sink: Sink,
  contact: TerrainContact,
  ring: readonly Vec2[],
  lift: number,
  hex: number,
  tint = 1,
): void {
  if (ring.length !== 4) return;
  const points = ring.map(([x, z]) => ({ x, z, y: contactGradeY(contact, x, z) + lift }));
  pushQuadFacing(
    sink,
    points[0]!.x, points[0]!.y, points[0]!.z,
    points[1]!.x, points[1]!.y, points[1]!.z,
    points[2]!.x, points[2]!.y, points[2]!.z,
    points[3]!.x, points[3]!.y, points[3]!.z,
    0, 1, 0,
    hex,
    tint,
  );
}

function pushOutwardRampAssembly(
  sink: Sink,
  frame: FacadeFrame,
  centerAlong: number,
  width: number,
  outward0: number,
  outward1: number,
  y0: number,
  y1: number,
): void {
  const left0 = facadePoint(frame, centerAlong - width / 2, outward0);
  const right0 = facadePoint(frame, centerAlong + width / 2, outward0);
  const left1 = facadePoint(frame, centerAlong - width / 2, outward1);
  const right1 = facadePoint(frame, centerAlong + width / 2, outward1);
  const thickness = 0.16;
  pushQuadFacing(sink, left0[0], y0, left0[1], right0[0], y0, right0[1], right1[0], y1, right1[1], left1[0], y1, left1[1], 0, 1, 0, STEP_STONE, 0.98);
  // Stone side cheeks continue well below the slab so the ramp reads as a
  // retained built route across the falling plaza grade rather than a floating strip.
  for (const side of [-1, 1]) {
    const a = facadePoint(frame, centerAlong + side * width / 2, outward0);
    const b = facadePoint(frame, centerAlong + side * width / 2, outward1);
    const normalSign = side;
    pushQuadFacing(
      sink,
      a[0], y0 - 1.6, a[1],
      b[0], y1 - 1.6, b[1],
      b[0], y1, b[1],
      a[0], y0, a[1],
      frame.tx * normalSign, 0, frame.tz * normalSign,
      BRICK_DARK,
      0.94,
    );
  }
  pushQuadFacing(sink, left1[0], y1 - thickness, left1[1], right1[0], y1 - thickness, right1[1], right1[0], y1, right1[1], left1[0], y1, left1[1], frame.nx, 0, frame.nz, STEP_STONE_DARK, 0.86);
  pushQuadFacing(sink, right0[0], y0 - thickness, right0[1], left0[0], y0 - thickness, left0[1], left0[0], y0, left0[1], right0[0], y0, right0[1], -frame.nx, 0, -frame.nz, STEP_STONE_DARK, 0.86);
}

function addEntranceTerrainWork(solid: Sink, plan: PlanModel, contact: TerrainContact): EntranceTerrainWorkStats {
  const frame = uvFacade(plan.frame, plan.entrance.u, plan.entrance.v + 0.06, true);
  const topY = 0.18;
  const paverLift = 0.105;
  const stairWidth = 10.4;
  const stairStart = 1.42;
  const treadDepth = 0.51;
  const treadCount = 9;
  const stairEnd = stairStart + treadDepth * treadCount;
  const [stairEndX, stairEndZ] = facadePoint(frame, 0, stairEnd + 0.28);
  const bottomY = Math.min(-0.58, Math.max(-1.38, contactGradeY(contact, stairEndX, stairEndZ) + paverLift));
  const rise = (topY - bottomY) / treadCount;

  // Broad stone landing, then nine measured-bounded treads. Their count is
  // fixed while their total drop is clamped to the production terrain range,
  // so the construction remains physical in both terrain and no-terrain tests.
  pushFacadeBox(solid, frame, 0, stairWidth + 0.72, 1.55, -0.04, topY, 0.03, STEP_STONE);
  for (let i = 0; i < treadCount; i += 1) {
    const innerOutward = stairStart + i * treadDepth - 0.018;
    const treadTop = topY - rise * (i + 1);
    pushFacadeBox(solid, frame, 0, stairWidth, treadDepth + 0.035, treadTop - 0.17, treadTop, innerOutward, STEP_STONE);
  }

  // Slender continuous metal handrails: outside pair plus a center rail for
  // the wide public stair. Posts are sparse, round-trip beams, not paint strips.
  let railElements = 0;
  for (const railAlong of [-stairWidth / 2 + 0.34, 0, stairWidth / 2 - 0.34]) {
    const p0 = facadePoint(frame, railAlong, stairStart + 0.08);
    const p1 = facadePoint(frame, railAlong, stairEnd - 0.08);
    pushBeamBetween(solid, [p0[0], topY + 0.76, p0[1]], [p1[0], bottomY + 0.72, p1[1]], 0.047, RAIL_METAL);
    railElements += 1;
    for (const fraction of [0.12, 0.52, 0.92]) {
      const outward = stairStart + (stairEnd - stairStart) * fraction;
      const surfaceY = topY + (bottomY - topY) * fraction;
      const post = facadePoint(frame, railAlong, outward);
      pushBeamBetween(solid, [post[0], surfaceY + 0.02, post[1]], [post[0], surfaceY + 0.72, post[1]], 0.043, RAIL_METAL);
      railElements += 1;
    }
  }

  // Accessible side ramp on the downhill/outward side of the entrance stair.
  // Unlike a lateral run, this alignment stays outside the measured irregular
  // footprint and follows the measured footway fall. The 24 m run is bounded
  // by the plaza slope at a 1:12 bounded incline and crosses the measured
  // east-west footway at the lower forecourt edge before reaching its final
  // lower landing. Exact placement beside the stair remains access-construction
  // inference because OSM records the footway but not a separate ramp way.
  const rampWidth = 1.42;
  const rampCenterAlong = -stairWidth / 2 - 1.02;
  const rampStart = stairStart + 0.08;
  const rampLength = 24.0;
  const rampEnd = rampStart + rampLength;
  const rampEndPoint = facadePoint(frame, rampCenterAlong, rampEnd - 0.2);
  const rampEndY = Math.min(-1.55, Math.max(-1.92, contactGradeY(contact, rampEndPoint[0], rampEndPoint[1]) + paverLift));
  const rampStartY = topY - 0.015;
  pushOutwardRampAssembly(solid, frame, rampCenterAlong, rampWidth, rampStart, rampEnd, rampStartY, rampEndY);

  const railAlong = rampCenterAlong - rampWidth / 2 + 0.07;
  const rail0 = facadePoint(frame, railAlong, rampStart + 0.16);
  const rail1 = facadePoint(frame, railAlong, rampEnd - 0.16);
  pushBeamBetween(solid, [rail0[0], rampStartY + 0.08, rail0[1]], [rail1[0], rampEndY + 0.08, rail1[1]], 0.1, PORTLAND_STONE);
  pushBeamBetween(solid, [rail0[0], rampStartY + 0.78, rail0[1]], [rail1[0], rampEndY + 0.76, rail1[1]], 0.044, RAIL_METAL);
  let rampRails = 2;
  for (const fraction of [0.06, 0.24, 0.42, 0.6, 0.78, 0.94]) {
    const outward = rampStart + (rampEnd - rampStart) * fraction;
    const surfaceY = rampStartY + (rampEndY - rampStartY) * fraction;
    const post = facadePoint(frame, railAlong, outward);
    pushBeamBetween(solid, [post[0], surfaceY + 0.03, post[1]], [post[0], surfaceY + 0.73, post[1]], 0.04, RAIL_METAL);
    rampRails += 1;
  }

  // Replace the close-range reading of the forecourt with individual large
  // stone slabs over a recessed mortar bed. Slab size, bond offset, tonal
  // variation and lift are authored construction inference bounded to the
  // measured plaza/entrance geometry; each plate follows the terrain at its
  // corners, avoiding both the sandy polygonal base read and graphic joint stripes.
  const mortarLift = 0.086;
  const fieldU0 = plan.entrance.u - 13.2;
  const fieldU1 = plan.entrance.u + 13.2;
  const fieldV0 = plan.entrance.v + stairEnd + 0.22;
  const fieldV1 = fieldV0 + 11.2;
  let mortarBeds = 0;
  for (let v = fieldV0; v < fieldV1 - 0.1; v += 2.8) {
    for (let u = fieldU0; u < fieldU1 - 0.1; u += 4.4) {
      const u1 = Math.min(u + 4.4, fieldU1);
      const v1 = Math.min(v + 2.8, fieldV1);
      const rampCenterU = plan.entrance.u + rampCenterAlong;
      const bedOutward0 = v - plan.entrance.v - 0.06;
      const bedOutward1 = v1 - plan.entrance.v - 0.06;
      const inRampClearance = bedOutward1 > rampStart - 0.08 && bedOutward0 < rampEnd + 0.12 && u1 > rampCenterU - rampWidth / 2 - 0.1 && u < rampCenterU + rampWidth / 2 + 0.1;
      if (inRampClearance) continue;
      pushContactQuad(solid, contact, uvRect(plan.frame, u, v, u1, v1), mortarLift, PLAZA_MORTAR, 0.9);
      mortarBeds += 1;
    }
  }

  const paverU = 1.86;
  const paverV = 1.12;
  const gapU = 0.03;
  const gapV = 0.03;
  let paverCount = 0;
  let row = 0;
  for (let v = fieldV0 + 0.08; v + paverV < fieldV1 - 0.04; v += paverV + gapV) {
    const stagger = row % 2 === 0 ? 0 : (paverU + gapU) * 0.5;
    let col = 0;
    for (let u = fieldU0 + 0.08 - stagger; u + paverU < fieldU1 + paverU * 0.45; u += paverU + gapU) {
      const u0 = Math.max(u, fieldU0 + 0.055);
      const u1 = Math.min(u + paverU, fieldU1 - 0.055);
      if (u1 - u0 < 0.55) {
        col += 1;
        continue;
      }
      const rampCenterU = plan.entrance.u + rampCenterAlong;
      const slabV1 = Math.min(v + paverV, fieldV1 - 0.055);
      const slabOutward0 = v - plan.entrance.v - 0.06;
      const slabOutward1 = slabV1 - plan.entrance.v - 0.06;
      if (slabOutward1 > rampStart - 0.08 && slabOutward0 < rampEnd + 0.12 && u1 > rampCenterU - rampWidth / 2 - 0.1 && u0 < rampCenterU + rampWidth / 2 + 0.1) {
        col += 1;
        continue;
      }
      const selector = (row * 17 + col * 11) % 12;
      const hex = selector < 4 ? PLAZA_STONE_COOL : selector < 8 ? PLAZA_STONE : PLAZA_STONE_WARM;
      const tint = 0.94 + ((row * 5 + col * 3) % 7) * 0.014;
      pushContactQuad(solid, contact, uvRect(plan.frame, u0, v, u1, Math.min(v + paverV, fieldV1 - 0.055)), paverLift, hex, tint);
      paverCount += 1;
      col += 1;
    }
    row += 1;
  }

  // Physical exposed edges keep the raised stone field from reading as a
  // paper-thin floating overlay where it meets the lower measured stair edge.
  // Segments follow terrain; the upper edge is intentionally omitted because
  // it is mechanically continuous with the entrance stair/landing assembly.
  let edgeSegments = 0;
  const rampEdgeCenterU = plan.entrance.u + rampCenterAlong;
  const rampGapU0 = rampEdgeCenterU - rampWidth / 2 - 0.16;
  const rampGapU1 = rampEdgeCenterU + rampWidth / 2 + 0.16;
  if (rampGapU0 > fieldU0) {
    edgeSegments += pushUvContactSkirt(solid, contact, plan.frame, fieldU0, fieldV1, Math.min(rampGapU0, fieldU1), fieldV1, [plan.frame.vx, 0, plan.frame.vz], paverLift, 0.012, STEP_STONE_DARK);
  }
  if (rampGapU1 < fieldU1) {
    edgeSegments += pushUvContactSkirt(solid, contact, plan.frame, Math.max(rampGapU1, fieldU0), fieldV1, fieldU1, fieldV1, [plan.frame.vx, 0, plan.frame.vz], paverLift, 0.012, STEP_STONE_DARK);
  }
  edgeSegments += pushUvContactSkirt(solid, contact, plan.frame, fieldU0, fieldV0, fieldU0, fieldV1, [-plan.frame.ux, 0, -plan.frame.uz], paverLift, 0.012, STEP_STONE_DARK);
  edgeSegments += pushUvContactSkirt(solid, contact, plan.frame, fieldU1, fieldV0, fieldU1, fieldV1, [plan.frame.ux, 0, plan.frame.uz], paverLift, 0.012, STEP_STONE_DARK);

  return {
    paverCount,
    mortarBeds,
    edgeSegments,
    stairTreads: treadCount,
    stairRails: railElements,
    rampRails,
    rampLength,
    rampDrop: Number((rampStartY - rampEndY).toFixed(3)),
    contactLift: paverLift,
  };
}

function pushUvContactSkirt(
  sink: Sink,
  contact: TerrainContact,
  frame: PlanFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  normal: readonly [number, number, number],
  topLift: number,
  bottomLift: number,
  hex: number,
): number {
  const length = Math.hypot(u1 - u0, v1 - v0);
  const segments = Math.max(1, Math.ceil(length / 3.8));
  let pushed = 0;
  for (let index = 0; index < segments; index += 1) {
    const t0 = index / segments;
    const t1 = (index + 1) / segments;
    const auv = [u0 + (u1 - u0) * t0, v0 + (v1 - v0) * t0];
    const buv = [u0 + (u1 - u0) * t1, v0 + (v1 - v0) * t1];
    const a = uvToXz(frame, auv[0]!, auv[1]!);
    const b = uvToXz(frame, buv[0]!, buv[1]!);
    const ab = contactGradeY(contact, a[0], a[1]);
    const bb = contactGradeY(contact, b[0], b[1]);
    pushQuadFacing(
      sink,
      a[0], ab + bottomLift, a[1],
      b[0], bb + bottomLift, b[1],
      b[0], bb + topLift, b[1],
      a[0], ab + topLift, a[1],
      normal[0], normal[1], normal[2],
      hex,
      0.86,
    );
    pushed += 1;
  }
  return pushed;
}

interface CenterlineSample {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

function sampleMeasuredCenterline(points: readonly Vec2[], station: number): CenterlineSample | undefined {
  if (points.length < 2) return undefined;
  const lengths: number[] = [];
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const length = Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
    lengths.push(length);
    total += length;
  }
  if (total < 1e-7) return undefined;
  let remaining = Math.max(0, Math.min(total, station));
  for (let index = 0; index < lengths.length; index += 1) {
    const length = Math.max(1e-7, lengths[index]!);
    if (remaining > length && index < lengths.length - 1) {
      remaining -= length;
      continue;
    }
    const a = points[index]!;
    const b = points[index + 1]!;
    const t = Math.max(0, Math.min(1, remaining / length));
    const dx = (b[0] - a[0]) / length;
    const dz = (b[1] - a[1]) / length;
    return {
      x: a[0] + (b[0] - a[0]) * t,
      z: a[1] + (b[1] - a[1]) * t,
      nx: dz,
      nz: -dx,
    };
  }
  const last = points[points.length - 1]!;
  return { x: last[0], z: last[1], nx: 0, nz: 1 };
}

function measuredTreadTopAt(run: MeasuredStairRun, station: number): number {
  const tread = run.treads.find((candidate) => station >= candidate.stationStart - 1e-6 && station <= candidate.stationEnd + 1e-6);
  return tread?.topY ?? run.startY + run.signedRise * (station / Math.max(1e-7, run.length));
}

/** Adds handrails only to the short measured stair runs embedded in the
 * Newcomb forecourt edge. OSM explicitly encodes handrail=true on these ways;
 * both-side placement and the slim metal profile are bounded construction
 * inference. Tread surfaces themselves remain owned by the shared measured
 * stair renderer; this lane adds only the missing physical rail evidence. */
function addMeasuredForecourtStairRails(
  solid: Sink,
  plan: PlanModel,
  world: WorldSnapshot,
  cx: number,
  cz: number,
  padBase: number,
  terrain: TerrainSampler | undefined,
): { runs: number; elements: number; lineIds: string[] } {
  if (!terrain) return { runs: 0, elements: 0, lineIds: [] };
  const entranceWorldX = cx + plan.entrance.x;
  const entranceWorldZ = cz + plan.entrance.z;
  let runs = 0;
  let elements = 0;
  const lineIds: string[] = [];
  for (const line of world.lines) {
    if (line.circulation?.feature !== "steps" || line.circulation.stairs?.handrail !== true) continue;
    const nearestEntranceDistance = Math.min(...line.points.map(([x, z]) => Math.hypot(x - entranceWorldX, z - entranceWorldZ)));
    if (nearestEntranceDistance > 30) continue;
    const measured = measureStairLine(line, terrain);
    if (!measured || "reason" in measured || measured.length > 12) continue;
    const railOffset = measured.width / 2 - 0.13;
    for (const side of [-1, 1]) {
      const railPoint = (station: number, heightFn: (station: number) => number): [number, number, number] | undefined => {
        const sample = sampleMeasuredCenterline(measured.centerline, station);
        if (!sample) return undefined;
        return [
          sample.x + sample.nx * railOffset * side - cx,
          heightFn(station) - padBase,
          sample.z + sample.nz * railOffset * side - cz,
        ];
      };
      const chordY = (station: number) => measured.startY + measured.signedRise * (station / Math.max(1e-7, measured.length)) + 0.78;
      const start = railPoint(measured.length * 0.045, chordY);
      const end = railPoint(measured.length * 0.955, chordY);
      if (!start || !end) continue;
      pushBeamBetween(solid, start, end, 0.044, RAIL_METAL);
      elements += 1;
      for (const fraction of [0.08, 0.5, 0.92]) {
        const station = measured.length * fraction;
        const bottom = railPoint(station, (at) => measuredTreadTopAt(measured, at) + 0.025);
        const top = railPoint(station, chordY);
        if (!bottom || !top) continue;
        pushBeamBetween(solid, bottom, top, 0.04, RAIL_METAL);
        elements += 1;
      }
    }
    runs += 1;
    lineIds.push(line.id);
  }
  return { runs, elements, lineIds };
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
  const terrainWork = addEntranceTerrainWork(solid, plan, { cx, cz, base: pad.base, sampler: terrain });
  const measuredForecourtRails = addMeasuredForecourtStairRails(solid, plan, world, cx, cz, pad.base, terrain);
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
    forecourtStonePavers: terrainWork.paverCount,
    forecourtMortarBeds: terrainWork.mortarBeds,
    forecourtEdgeSegments: terrainWork.edgeSegments,
    entranceStairTreads: terrainWork.stairTreads,
    entranceStairRailElements: terrainWork.stairRails,
    accessibleRampLength: terrainWork.rampLength,
    accessibleRampDrop: terrainWork.rampDrop,
    accessibleRampRailElements: terrainWork.rampRails,
    terrainContactPaverLift: terrainWork.contactLift,
    forecourtMeasuredStairRailRuns: measuredForecourtRails.runs,
    forecourtMeasuredStairRailElements: measuredForecourtRails.elements,
    forecourtMeasuredStairRailLineIds: measuredForecourtRails.lineIds,
    entranceTerrainWorkEvidence: "measured: OSM footprint/entrance circulation/paving-stone footway, handrail=true step ways, and terrain heights; derived: terrain-contact elevations; inferred: exact paver bond, stair tread dimensions, side-ramp placement, rail side placement/profiles, and wear tinting",
    portico: true,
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
