import * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { ARCHITECTURE_SOURCE_CONTEXT, ARCHITECTURE_SOURCE_MANUAL, ARCHITECTURE_SOURCE_TYPOLOGY } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  GLASS,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { ensureCCW, simplifyRing } from "../geo";
import { pushBeamBetween } from "./classical";

export type Sink = GeometrySink;

export interface FacadeFrame {
  index: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  length: number;
}

export const ROOF_MEMBRANE = 0x3c4148;
export const WINDOW_DARK = 0x1f292e;
export const MEMGYM_GLASS = 0x354f5d;
export const MCINTIRE_STUCCO = 0xc4b9a5;
export const MCINTIRE_STUCCO_DARK = 0x8b8171;
export const STAGE_RECESS = 0x252928;
const CURATED_SOURCE_FLAGS = ARCHITECTURE_SOURCE_MANUAL | ARCHITECTURE_SOURCE_TYPOLOGY | ARCHITECTURE_SOURCE_CONTEXT;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function collectFacadeEdges(ring: readonly Vec2[]): FacadeFrame[] {
  const edges: FacadeFrame[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;
    const tx = dx / length;
    const tz = dz / length;
    edges.push({
      index: i,
      x: (a[0] + b[0]) / 2,
      z: (a[1] + b[1]) / 2,
      tx,
      tz,
      nx: tz,
      nz: -tx,
      length,
    });
  }
  return edges;
}

export function directionalEdge(edges: readonly FacadeFrame[], nx: number, nz: number): FacadeFrame | undefined {
  return [...edges]
    .filter((edge) => edge.length > 3 && edge.nx * nx + edge.nz * nz > 0.55)
    .sort((a, b) => (b.length * (b.nx * nx + b.nz * nz)) - (a.length * (a.nx * nx + a.nz * nz)))[0];
}

export function northernmostEdge(edges: readonly FacadeFrame[]): FacadeFrame | undefined {
  return [...edges].filter((edge) => edge.length > 3).sort((a, b) => a.z - b.z)[0];
}

export function facadePoint(frame: FacadeFrame, along: number, outward: number): Vec2 {
  return [frame.x + frame.tx * along + frame.nx * outward, frame.z + frame.tz * along + frame.nz * outward];
}

export function facadePoint3(frame: FacadeFrame, along: number, outward: number, y: number): [number, number, number] {
  const [x, z] = facadePoint(frame, along, outward);
  return [x, y, z];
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

export function pushPanel(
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

function pushFramePanel(
  sink: Sink,
  frame: FacadeFrame,
  h0: number,
  h1: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const a = facadePoint3(frame, h0, outward, y0);
  const b = facadePoint3(frame, h1, outward, y0);
  const c = facadePoint3(frame, h1, outward, y1);
  const d = facadePoint3(frame, h0, outward, y1);
  pushQuadFacing(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], frame.nx, 0, frame.nz, hex, tint);
}

/**
 * Opt-in walking-scale aperture construction for court facades. Unlike the
 * legacy sticker windows above, this creates a non-overlapping exterior
 * annulus, real side/head/sill returns, and puts glazing behind the masonry
 * face. Right-angle returns are the default; an opt-in beveled mode fuses
 * annulus and return where long repetitive frames require replacement-first
 * triangle neutrality. The bottom and head returns double as restrained
 * precast sill/header construction; no carved joinery or surveyed muntin
 * profile is implied.
 */
export interface RecessedMasonryApertureOptions {
  trimHex: number;
  revealHex: number;
  glassHex: number;
  trimWidth?: number;
  outerMasonryOffset?: number;
  revealDepth?: number;
  glassTint?: number;
  includeAnnulus?: boolean;
  annulusMode?: "full" | "head" | "none";
  beveledAnnulus?: boolean;
  includeBottomReveal?: boolean;
  sashPattern?: "none" | "cross" | "sash" | "lattice";
}

export interface RecessedMasonryAperturePlanes {
  outerMasonryOffsetMeters: number;
  glassOffsetMeters: number;
  revealDepthMeters: number;
  sashFaceOffsetMeters: number;
}

export function pushRecessedMasonryAperture(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  options: RecessedMasonryApertureOptions,
): RecessedMasonryAperturePlanes {
  const outer = options.outerMasonryOffset ?? 0.17;
  const revealDepth = options.revealDepth ?? 0.14;
  const inner = outer - revealDepth;
  const sashFace = inner + 0.012;
  const trim = options.trimWidth ?? 0.13;
  const half = width / 2;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const point = (h: number, y: number, outward: number): [number, number, number] => {
    const local = facadePoint(frame, along + h, outward);
    return [local[0], y, local[1]];
  };
  const normal3 = (x: number, y: number, z: number): [number, number, number] => {
    const length = Math.hypot(x, y, z) || 1;
    return [x / length, y / length, z / length];
  };

  const annulusMode = options.annulusMode ?? (options.includeAnnulus === false ? "none" : "full");
  if (options.beveledAnnulus === true) {
    // Cost-conservative precast construction for the long Bryan frame: each
    // visible annulus side is also the reveal return, sheared from the proud
    // exterior edge back to the glazing plane. This preserves a continuous
    // exterior frame without paying for separate coplanar frontal trim cards.
    // It is a restrained construction simplification, not surveyed joinery.
    const sideTrim = annulusMode === "full" ? trim : 0;
    const headTrim = annulusMode === "none" ? 0 : trim;
    const bottomTrim = annulusMode === "full" && options.includeBottomReveal !== false ? trim : 0;
    for (const side of [-1, 1]) {
      const innerH = side * half;
      const outerH = side * (half + sideTrim);
      const outerY0 = y0 - bottomTrim;
      const outerY1 = y1 + headTrim;
      const p00 = point(innerH, y0, inner);
      const p01 = point(outerH, outerY0, outer);
      const p11 = point(outerH, outerY1, outer);
      const p10 = point(innerH, y1, inner);
      pushQuadFacing(
        solid,
        p00[0], p00[1], p00[2],
        p01[0], p01[1], p01[2],
        p11[0], p11[1], p11[2],
        p10[0], p10[1], p10[2],
        ...normal3(
          -frame.tx * side * revealDepth + frame.nx * sideTrim,
          0,
          -frame.tz * side * revealDepth + frame.nz * sideTrim,
        ),
        options.revealHex,
        0.88,
      );
    }

    const headHalfOuter = half + sideTrim;
    const head00 = point(-half, y1, inner);
    const head10 = point(half, y1, inner);
    const head11 = point(headHalfOuter, y1 + headTrim, outer);
    const head01 = point(-headHalfOuter, y1 + headTrim, outer);
    pushQuadFacing(
      solid,
      head00[0], head00[1], head00[2],
      head10[0], head10[1], head10[2],
      head11[0], head11[1], head11[2],
      head01[0], head01[1], head01[2],
      ...normal3(frame.nx * headTrim, -revealDepth, frame.nz * headTrim),
      options.revealHex,
      0.78,
    );

    if (options.includeBottomReveal !== false) {
      const sill00 = point(-half, y0, inner);
      const sill10 = point(half, y0, inner);
      const sill11 = point(headHalfOuter, y0 - bottomTrim, outer);
      const sill01 = point(-headHalfOuter, y0 - bottomTrim, outer);
      pushQuadFacing(
        solid,
        sill00[0], sill00[1], sill00[2],
        sill10[0], sill10[1], sill10[2],
        sill11[0], sill11[1], sill11[2],
        sill01[0], sill01[1], sill01[2],
        ...normal3(frame.nx * bottomTrim, revealDepth, frame.nz * bottomTrim),
        options.revealHex,
        0.9,
      );
    }
  } else {
    if (annulusMode !== "none") {
      // Non-overlapping frontal strips. The horizontal strips carry across the
      // full trim width, so the ring meets at construction lines rather than
      // stacking coplanar corner cards. `head` is the opt-in structural-frame
      // mode used where aligned piers and a plinth/fascia already form the
      // remaining annulus sides.
      if (annulusMode === "full") {
        pushFramePanel(solid, frame, along - half - trim, along - half, y0, y1, outer, options.trimHex, 0.97);
        pushFramePanel(solid, frame, along + half, along + half + trim, y0, y1, outer, options.trimHex, 0.97);
        pushFramePanel(solid, frame, along - half - trim, along + half + trim, y0 - trim, y0, outer, options.trimHex, 0.93);
      }
      pushFramePanel(solid, frame, along - half - trim, along + half + trim, y1, y1 + trim, outer, options.trimHex, 0.99);
    }

    // Reveal returns are perpendicular construction planes connecting the proud
    // exterior aperture edge to the recessed sash/glazing plane.
    for (const side of [-1, 1]) {
      const h = side * half;
      const p00 = point(h, y0, inner);
      const p01 = point(h, y0, outer);
      const p11 = point(h, y1, outer);
      const p10 = point(h, y1, inner);
      pushQuadFacing(
        solid,
        p00[0], p00[1], p00[2],
        p01[0], p01[1], p01[2],
        p11[0], p11[1], p11[2],
        p10[0], p10[1], p10[2],
        -frame.tx * side, 0, -frame.tz * side,
        options.revealHex,
        0.66,
      );
    }
    const head00 = point(-half, y1, inner);
    const head10 = point(half, y1, inner);
    const head11 = point(half, y1, outer);
    const head01 = point(-half, y1, outer);
    pushQuadFacing(
      solid,
      head00[0], head00[1], head00[2],
      head10[0], head10[1], head10[2],
      head11[0], head11[1], head11[2],
      head01[0], head01[1], head01[2],
      0, -1, 0,
      options.revealHex,
      0.58,
    );
    if (options.includeBottomReveal !== false) {
      const sill00 = point(-half, y0, inner);
      const sill10 = point(half, y0, inner);
      const sill11 = point(half, y0, outer);
      const sill01 = point(-half, y0, outer);
      pushQuadFacing(
        solid,
        sill00[0], sill00[1], sill00[2],
        sill10[0], sill10[1], sill10[2],
        sill11[0], sill11[1], sill11[2],
        sill01[0], sill01[1], sill01[2],
        0, 1, 0,
        options.revealHex,
        0.74,
      );
    }
  }

  pushFramePanel(glazing, frame, along - half, along + half, y0, y1, inner, options.glassHex, options.glassTint ?? 0.93);

  const pattern = options.sashPattern ?? "sash";
  if (pattern === "sash") {
    pushFramePanel(solid, frame, along - 0.026, along + 0.026, y0 + 0.025, y1 - 0.025, sashFace, options.trimHex, 1.0);
    for (const fraction of [-0.18, 0.18]) {
      const railY = centerY + height * fraction;
      pushFramePanel(solid, frame, along - half + 0.025, along + half - 0.025, railY - 0.024, railY + 0.024, sashFace, options.trimHex, 1.0);
    }
  } else if (pattern === "cross") {
    pushFramePanel(solid, frame, along - 0.03, along + 0.03, y0 + 0.025, y1 - 0.025, sashFace, options.trimHex, 1.0);
    pushFramePanel(solid, frame, along - half + 0.025, along + half - 0.025, centerY - 0.03, centerY + 0.03, sashFace, options.trimHex, 1.0);
  } else if (pattern === "lattice") {
    for (const fraction of [-0.28, 0, 0.28]) {
      const railY = centerY + height * fraction;
      pushFramePanel(solid, frame, along - half + 0.025, along + half - 0.025, railY - 0.026, railY + 0.026, sashFace, options.trimHex, 0.99);
    }
    for (const fraction of [-0.24, 0.24]) {
      const h = along + width * fraction;
      pushFramePanel(solid, frame, h - 0.027, h + 0.027, y0 + 0.025, y1 - 0.025, sashFace, options.trimHex, 0.99);
    }
  }

  return {
    outerMasonryOffsetMeters: outer,
    glassOffsetMeters: inner,
    revealDepthMeters: revealDepth,
    sashFaceOffsetMeters: sashFace,
  };
}

/** Front and side depth faces of a shallow applied pilaster/band. The rear
 * plane is intentionally omitted because it is embedded in the masonry wall;
 * this preserves the same relief silhouette without paying for hidden area. */
export function pushFacadeReliefBox(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  outward: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const front = outward + depth;
  const h0 = along - width / 2;
  const h1 = along + width / 2;
  pushFramePanel(sink, frame, h0, h1, y0, y1, front, hex, 0.98);
  for (const side of [-1, 1]) {
    const h = side < 0 ? h0 : h1;
    const p00 = facadePoint3(frame, h, outward, y0);
    const p01 = facadePoint3(frame, h, front, y0);
    const p11 = facadePoint3(frame, h, front, y1);
    const p10 = facadePoint3(frame, h, outward, y1);
    pushQuadFacing(
      sink,
      p00[0], p00[1], p00[2],
      p01[0], p01[1], p01[2],
      p11[0], p11[1], p11[2],
      p10[0], p10[1], p10[2],
      frame.tx * side, 0, frame.tz * side,
      hex,
      0.86,
    );
  }
}

export function pushBoxFrame(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  outward: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  cap = true,
): void {
  const [cx, cz] = facadePoint(frame, along, outward + depth / 2);
  const hw = width / 2;
  const hd = depth / 2;
  const ring: Vec2[] = [
    [cx - frame.tx * hw - frame.nx * hd, cz - frame.tz * hw - frame.nz * hd],
    [cx + frame.tx * hw - frame.nx * hd, cz + frame.tz * hw - frame.nz * hd],
    [cx + frame.tx * hw + frame.nx * hd, cz + frame.tz * hw + frame.nz * hd],
    [cx - frame.tx * hw + frame.nx * hd, cz - frame.tz * hw + frame.nz * hd],
  ];
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1, hex);
}

export function pushOrientedSteps(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  width: number,
  depth: number,
  stepCount: number,
  topY: number,
  hex: number,
): void {
  const stepDepth = depth / stepCount;
  const drop = topY / stepCount;
  for (let step = 0; step < stepCount; step += 1) {
    const outward = stepDepth * (step + 0.5);
    const y1 = Math.max(0.07, topY - step * drop);
    pushBoxFrame(sink, frame, along, outward - stepDepth / 2, width + step * 0.16, stepDepth + 0.035, 0, y1, hex);
  }
}

export function pushSashWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  pushPanel(solid, frame, along, centerY, width + 0.28, height + 0.28, 0.045, TRIM_WHITE, 0.96);
  pushPanel(glazing, frame, along, centerY, width, height, 0.072, MEMGYM_GLASS, 0.96);
  pushPanel(solid, frame, along, centerY, 0.052, height, 0.094, TRIM_WHITE, 1.0);
  for (const fraction of [-0.18, 0.18]) {
    pushPanel(solid, frame, along, centerY + height * fraction, width, 0.048, 0.096, TRIM_WHITE, 1.0);
  }
  pushBoxFrame(solid, frame, along, 0.02, width + 0.38, 0.14, centerY - height / 2 - 0.17, centerY - height / 2 - 0.06, STONE);
}

export function pushArchedWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
): void {
  const radius = width / 2;
  const springY = baseY + rectangularHeight;
  pushPanel(solid, frame, along, baseY + rectangularHeight / 2, width + 0.32, rectangularHeight + 0.16, 0.04, TRIM_WHITE, 0.94);
  pushPanel(glazing, frame, along, baseY + rectangularHeight / 2, width, rectangularHeight, 0.075, MEMGYM_GLASS, 0.94);

  const segments = 8;
  for (const [radiusScale, sink, hex, outward] of [
    [1.08, solid, TRIM_WHITE, 0.048],
    [1, glazing, MEMGYM_GLASS, 0.082],
  ] as const) {
    const center = facadePoint3(frame, along, outward, springY);
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI;
      const a1 = ((segment + 1) / segments) * Math.PI;
      const p0 = facadePoint3(frame, along + Math.cos(a0) * radius * radiusScale, outward, springY + Math.sin(a0) * radius * radiusScale);
      const p1 = facadePoint3(frame, along + Math.cos(a1) * radius * radiusScale, outward, springY + Math.sin(a1) * radius * radiusScale);
      pushTriFacing(sink, center[0], center[1], center[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], frame.nx, 0, frame.nz, hex, 0.95);
    }
  }

  for (const fraction of [-0.25, 0, 0.25]) {
    pushPanel(solid, frame, along + width * fraction, baseY + rectangularHeight / 2, 0.055, rectangularHeight, 0.105, TRIM_WHITE, 1.0);
  }
  for (const fraction of [0.28, 0.58]) {
    pushPanel(solid, frame, along, baseY + rectangularHeight * fraction, width, 0.055, 0.106, TRIM_WHITE, 1.0);
  }
  pushBoxFrame(solid, frame, along, 0.02, width + 0.42, 0.16, baseY - 0.16, baseY - 0.05, STONE);
}

export function pushOrientedPediment(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  width: number,
  baseY: number,
  apexY: number,
  outward: number,
  hex: number,
): void {
  const left = facadePoint3(frame, along - width / 2, outward, baseY);
  const right = facadePoint3(frame, along + width / 2, outward, baseY);
  const apex = facadePoint3(frame, along, outward, apexY);
  pushTriFacing(sink, left[0], left[1], left[2], right[0], right[1], right[2], apex[0], apex[1], apex[2], frame.nx, 0, frame.nz, hex, 0.98);
  pushBeamBetween(sink, left, apex, 0.16, hex);
  pushBeamBetween(sink, apex, right, 0.16, hex);
}

export function pushGlassStairBay(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  width: number,
  y0: number,
  y1: number,
  floorPitch: number,
): void {
  const centerY = (y0 + y1) / 2;
  const height = y1 - y0;
  pushPanel(solid, frame, 0, centerY, width + 0.34, height + 0.24, 0.038, WINDOW_DARK, 0.74);
  pushPanel(glazing, frame, 0, centerY, width, height, 0.072, GLASS, 0.82);
  for (const along of [-width / 4, 0, width / 4]) {
    pushPanel(solid, frame, along, centerY, 0.07, height, 0.098, TRIM_WHITE, 0.94);
  }
  for (let y = y0 + floorPitch; y < y1 - 0.2; y += floorPitch) {
    pushPanel(solid, frame, 0, y, width, 0.075, 0.1, TRIM_WHITE, 0.94);
  }
}

export function pushBaseShell(
  solid: Sink,
  ring: readonly Vec2[],
  wallHeight: number,
  skirtDepth: number,
  wallHex = BRICK,
  baseHex = BRICK_DARK,
): void {
  pushExtrudedWalls(solid, ring, -skirtDepth, wallHeight, wallHex);
  pushExtrudedWalls(solid, ring, -skirtDepth, 0.62, baseHex, -0.045);
  pushPolygonCap(solid, ring, undefined, wallHeight + 0.015, ROOF_MEMBRANE);
}

export function localRing(building: WorldBuilding | undefined, cx: number, cz: number, fallbackWidth: number, fallbackDepth: number, epsilon: number): Vec2[] {
  const source = building?.footprint && building.footprint.length >= 3
    ? building.footprint
    : [
      [cx - fallbackWidth / 2, cz - fallbackDepth / 2],
      [cx + fallbackWidth / 2, cz - fallbackDepth / 2],
      [cx + fallbackWidth / 2, cz + fallbackDepth / 2],
      [cx - fallbackWidth / 2, cz + fallbackDepth / 2],
    ] as Vec2[];
  const shifted = source.map(([x, z]): Vec2 => [x - cx, z - cz]);
  return simplifyRing(ensureCCW(shifted), epsilon);
}

export function projectedRoofRing(ring: readonly Vec2[], frame: FacadeFrame, inset = 0.8): { ring: Vec2[]; width: number; depth: number; center: Vec2 } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of ring) {
    const u = x * frame.tx + z * frame.tz;
    const v = x * frame.nx + z * frame.nz;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  minU += inset;
  maxU -= inset;
  minV += inset;
  maxV -= inset;
  const point = (u: number, v: number): Vec2 => [u * frame.tx + v * frame.nx, u * frame.tz + v * frame.nz];
  return {
    ring: [point(minU, minV), point(maxU, minV), point(maxU, maxV), point(minU, maxV)],
    width: maxU - minU,
    depth: maxV - minV,
    center: point((minU + maxU) / 2, (minV + maxV) / 2),
  };
}

export interface FinishLandmarkOptions {
  evidenceQuality?: string;
  provenance?: Record<string, unknown>;
  includeTriangleBudget?: boolean;
  /** Optional third merged sink for landmarks that evidence continuous modern
   * transparent curtain glass. This is deliberately opt-in so the shared opaque
   * punched-window material and all other landmark call sites remain unchanged. */
  transparentGlazing?: Sink;
  /** Optional dedicated merged sink for matte transparent aggregate metal
   * mesh. Kept separate from curtain glass so guard mesh cannot inherit
   * window reflection or warm interior-glow shader behavior. */
  transparentMeshGuard?: Sink;
}

export function finishLandmark(
  group: THREE.Group,
  name: string,
  cx: number,
  cz: number,
  solid: Sink,
  glazing: Sink,
  materials: WorldMaterials,
  features: Record<string, number | boolean | string>,
  evidenceSources: readonly string[],
  options: FinishLandmarkOptions = {},
): void {
  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = `${name}-body`;
  body.castShadow = true;
  body.receiveShadow = true;
  const landmark = new THREE.Group();
  landmark.name = name;
  landmark.add(body);
  if (glazing.triangleCount > 0) {
    const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
    glass.name = `${name}-glass`;
    glass.castShadow = false;
    glass.receiveShadow = true;
    landmark.add(glass);
  }
  const transparentGlazing = options.transparentGlazing;
  if (transparentGlazing && transparentGlazing.triangleCount > 0) {
    const curtainGlass = new THREE.Mesh(buildGeometry(transparentGlazing), materials.curtainGlass);
    curtainGlass.name = `${name}-transparent-curtain-glass`;
    curtainGlass.castShadow = false;
    curtainGlass.receiveShadow = false;
    landmark.add(curtainGlass);
  }
  const transparentMeshGuard = options.transparentMeshGuard;
  if (transparentMeshGuard && transparentMeshGuard.triangleCount > 0) {
    const meshGuard = new THREE.Mesh(buildGeometry(transparentMeshGuard), materials.meshGuard);
    meshGuard.name = `${name}-transparent-mesh-guard`;
    meshGuard.castShadow = false;
    meshGuard.receiveShadow = false;
    landmark.add(meshGuard);
  }
  landmark.userData.features = features;
  landmark.userData.evidenceQuality = options.evidenceQuality ?? "curated-public-evidence-inferred-dimensions";
  landmark.userData.evidenceSources = [...evidenceSources];
  if (options.provenance) landmark.userData.provenance = options.provenance;
  if (options.includeTriangleBudget) {
    landmark.userData.triangleBudget = {
      solid: solid.triangleCount,
      glazing: glazing.triangleCount,
      transparentGlazing: transparentGlazing?.triangleCount ?? 0,
      transparentMeshGuard: transparentMeshGuard?.triangleCount ?? 0,
      total: solid.triangleCount + glazing.triangleCount + (transparentGlazing?.triangleCount ?? 0) + (transparentMeshGuard?.triangleCount ?? 0),
    };
  }
  landmark.position.set(cx, 0, cz);
  group.add(landmark);
}

export function baseArchitecture(typology: "classical-academic" | "georgian-revival", opening: "punched" | "blank" | "punched-large", entrance: "recessed" | "portico" | "none"): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology,
    opening,
    groundFloor: opening === "blank" ? "blank" : "punched",
    trim: "painted-white",
    roofline: "cornice",
    entrance,
    confidence: "manual",
    sourceFlags: CURATED_SOURCE_FLAGS,
    featureFlags: 0,
  };
}


export { buildNewCabellLandmark } from "./new-cabell";
export { buildFralinMuseumLandmark } from "./fralin";
export { buildMemorialGymnasiumLandmark } from "./memorial-gym";
export { buildMcIntireAmphitheatreLandmark } from "./mcintire";
