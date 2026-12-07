import type { Vec2 } from "@/types/world";
import { BRICK, BRONZE, COLUMN_WHITE, STONE, TRIM_WHITE } from "../../materials/palette";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";

type Sink = GeometrySink;

export interface FralinFacadeFrame {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

export interface FralinEntranceComposition {
  bayWidth: number;
  bayDepth: number;
  bayFrontOutward: number;
  portalOpeningWidth: number;
  portalRecessOutward: number;
  portalRecessDepth: number;
  archSpringY: number;
  archApexY: number;
  projectedCircularWindows: number;
  entrancePilasters: number;
}

const FRALIN_GLASS = 0x2f4a58;
const WINDOW_DARK = 0x1f292e;
const BAY_WIDTH = 7.15;
const BAY_OUTWARD = 0.03;
const BAY_DEPTH = 1.0;
const BAY_Y0 = 0.32;
const BAY_Y1 = 7.65;
const PORTAL_WIDTH = 2.78;
const PORTAL_SPRING_Y = 3.58;
const PORTAL_BASE_Y = 0.72;
const PORTAL_RECESS_OUTWARD = 0.24;
const ARCH_SEGMENTS = 10;
const CIRCULAR_WINDOW_SEGMENTS = 8;

function facadePoint(frame: FralinFacadeFrame, along: number, outward: number): Vec2 {
  return [frame.x + frame.tx * along + frame.nx * outward, frame.z + frame.tz * along + frame.nz * outward];
}

function facadePoint3(frame: FralinFacadeFrame, along: number, outward: number, y: number): [number, number, number] {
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

function pushPanel(
  sink: Sink,
  frame: FralinFacadeFrame,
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

function pushBoxFrame(
  sink: Sink,
  frame: FralinFacadeFrame,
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

function pushArchRing(
  sink: Sink,
  frame: FralinFacadeFrame,
  springY: number,
  innerRadius: number,
  outerRadius: number,
  outward: number,
  hex: number,
): void {
  for (let segment = 0; segment < ARCH_SEGMENTS; segment += 1) {
    const a0 = (segment / ARCH_SEGMENTS) * Math.PI;
    const a1 = ((segment + 1) / ARCH_SEGMENTS) * Math.PI;
    const inner0 = facadePoint3(frame, Math.cos(a0) * innerRadius, outward, springY + Math.sin(a0) * innerRadius);
    const inner1 = facadePoint3(frame, Math.cos(a1) * innerRadius, outward, springY + Math.sin(a1) * innerRadius);
    const outer0 = facadePoint3(frame, Math.cos(a0) * outerRadius, outward, springY + Math.sin(a0) * outerRadius);
    const outer1 = facadePoint3(frame, Math.cos(a1) * outerRadius, outward, springY + Math.sin(a1) * outerRadius);
    pushQuadFacing(
      sink,
      inner0[0], inner0[1], inner0[2],
      inner1[0], inner1[1], inner1[2],
      outer1[0], outer1[1], outer1[2],
      outer0[0], outer0[1], outer0[2],
      frame.nx, 0, frame.nz,
      hex,
      0.98,
    );
  }
}

function pushArchFill(
  sink: Sink,
  frame: FralinFacadeFrame,
  springY: number,
  radius: number,
  outward: number,
  hex: number,
): void {
  const center = facadePoint3(frame, 0, outward, springY);
  for (let segment = 0; segment < ARCH_SEGMENTS; segment += 1) {
    const a0 = (segment / ARCH_SEGMENTS) * Math.PI;
    const a1 = ((segment + 1) / ARCH_SEGMENTS) * Math.PI;
    const p0 = facadePoint3(frame, Math.cos(a0) * radius, outward, springY + Math.sin(a0) * radius);
    const p1 = facadePoint3(frame, Math.cos(a1) * radius, outward, springY + Math.sin(a1) * radius);
    pushTriFacing(sink, center[0], center[1], center[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], frame.nx, 0, frame.nz, hex, 0.95);
  }
}

function pushBrickSpandrels(
  sink: Sink,
  frame: FralinFacadeFrame,
  springY: number,
  radius: number,
  outward: number,
): void {
  const apexY = springY + radius;
  for (const side of [-1, 1]) {
    const corner = facadePoint3(frame, side * radius, outward, apexY);
    for (let segment = 0; segment < ARCH_SEGMENTS; segment += 1) {
      const a0 = (segment / ARCH_SEGMENTS) * Math.PI * 0.5;
      const a1 = ((segment + 1) / ARCH_SEGMENTS) * Math.PI * 0.5;
      const p0 = facadePoint3(frame, side * Math.cos(a0) * radius, outward, springY + Math.sin(a0) * radius);
      const p1 = facadePoint3(frame, side * Math.cos(a1) * radius, outward, springY + Math.sin(a1) * radius);
      pushTriFacing(sink, corner[0], corner[1], corner[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], frame.nx, 0, frame.nz, BRICK, 0.93);
    }
  }
}

export function pushFralinCircularWindow(
  solid: Sink,
  glazing: Sink,
  frame: FralinFacadeFrame,
  along: number,
  centerY: number,
  radius: number,
  outward: number,
): void {
  for (const [scale, sink, hex, extraOutward] of [
    [1.18, solid, TRIM_WHITE, 0],
    [1, glazing, FRALIN_GLASS, 0.034],
  ] as const) {
    const center = facadePoint3(frame, along, outward + extraOutward, centerY);
    for (let segment = 0; segment < CIRCULAR_WINDOW_SEGMENTS; segment += 1) {
      const a0 = (segment / CIRCULAR_WINDOW_SEGMENTS) * Math.PI * 2;
      const a1 = ((segment + 1) / CIRCULAR_WINDOW_SEGMENTS) * Math.PI * 2;
      const p0 = facadePoint3(frame, along + Math.cos(a0) * radius * scale, outward + extraOutward, centerY + Math.sin(a0) * radius * scale);
      const p1 = facadePoint3(frame, along + Math.cos(a1) * radius * scale, outward + extraOutward, centerY + Math.sin(a1) * radius * scale);
      pushTriFacing(sink, center[0], center[1], center[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], frame.nx, 0, frame.nz, hex, 0.96);
    }
  }
  pushPanel(solid, frame, along, centerY, 0.045, radius * 1.5, outward + 0.058, TRIM_WHITE, 1.0);
  pushPanel(solid, frame, along, centerY, radius * 1.5, 0.045, outward + 0.059, TRIM_WHITE, 1.0);
}

export function pushFralinEntranceComposition(
  solid: Sink,
  glazing: Sink,
  frame: FralinFacadeFrame,
): FralinEntranceComposition {
  const bayFrontOutward = BAY_OUTWARD + BAY_DEPTH;
  const openingHalf = PORTAL_WIDTH / 2;
  const archApexY = PORTAL_SPRING_Y + openingHalf;
  const pierWidth = (BAY_WIDTH - PORTAL_WIDTH) / 2;
  const pierCenter = openingHalf + pierWidth / 2;

  for (const side of [-1, 1]) {
    pushBoxFrame(solid, frame, side * pierCenter, BAY_OUTWARD, pierWidth, BAY_DEPTH, BAY_Y0, BAY_Y1, BRICK);
  }
  pushBoxFrame(solid, frame, 0, BAY_OUTWARD, BAY_WIDTH, BAY_DEPTH, archApexY, BAY_Y1, BRICK);
  pushBrickSpandrels(solid, frame, PORTAL_SPRING_Y, openingHalf, bayFrontOutward + 0.006);
  pushBoxFrame(solid, frame, 0, BAY_OUTWARD, 7.6, 1.12, 7.28, 7.72, TRIM_WHITE);

  const revealDepth = bayFrontOutward - PORTAL_RECESS_OUTWARD;
  for (const side of [-1, 1]) {
    pushBoxFrame(
      solid,
      frame,
      side * (openingHalf - 0.015),
      PORTAL_RECESS_OUTWARD,
      0.22,
      revealDepth,
      0.56,
      PORTAL_SPRING_Y,
      TRIM_WHITE,
      false,
    );
  }

  pushPanel(solid, frame, 0, (PORTAL_BASE_Y + PORTAL_SPRING_Y) / 2, PORTAL_WIDTH - 0.12, PORTAL_SPRING_Y - PORTAL_BASE_Y, PORTAL_RECESS_OUTWARD, WINDOW_DARK, 0.62);
  pushArchFill(glazing, frame, PORTAL_SPRING_Y, openingHalf - 0.13, PORTAL_RECESS_OUTWARD + 0.035, FRALIN_GLASS);

  pushArchRing(solid, frame, PORTAL_SPRING_Y, openingHalf + 0.01, openingHalf + 0.42, bayFrontOutward + 0.032, COLUMN_WHITE);
  pushBoxFrame(solid, frame, 0, bayFrontOutward, 4.1, 0.24, PORTAL_SPRING_Y - 0.26, PORTAL_SPRING_Y + 0.08, COLUMN_WHITE);
  pushBoxFrame(solid, frame, 0, bayFrontOutward + 0.015, 0.44, 0.18, archApexY - 0.04, archApexY + 0.38, COLUMN_WHITE);

  for (const side of [-1, 1]) {
    const pilasterAlong = side * (openingHalf + 0.42);
    pushBoxFrame(solid, frame, pilasterAlong, bayFrontOutward, 0.44, 0.2, 0.68, PORTAL_SPRING_Y - 0.08, COLUMN_WHITE);
    pushBoxFrame(solid, frame, pilasterAlong, bayFrontOutward + 0.01, 0.64, 0.24, 0.5, 0.78, COLUMN_WHITE);
    pushBoxFrame(solid, frame, pilasterAlong, bayFrontOutward + 0.01, 0.64, 0.24, PORTAL_SPRING_Y - 0.34, PORTAL_SPRING_Y - 0.04, COLUMN_WHITE);
  }

  pushPanel(solid, frame, 0, 1.82, 2.02, 2.28, PORTAL_RECESS_OUTWARD + 0.055, COLUMN_WHITE, 0.96);
  pushPanel(solid, frame, 0, 1.81, 1.66, 2.02, PORTAL_RECESS_OUTWARD + 0.082, BRONZE, 0.9);
  for (const side of [-1, 1]) {
    pushPanel(glazing, frame, side * 0.41, 2.27, 0.66, 0.86, PORTAL_RECESS_OUTWARD + 0.112, FRALIN_GLASS, 0.96);
    pushPanel(solid, frame, side * 0.41, 1.22, 0.64, 0.42, PORTAL_RECESS_OUTWARD + 0.115, BRONZE, 1.0);
  }
  for (const along of [-0.83, 0, 0.83]) {
    pushPanel(solid, frame, along, 1.83, 0.072, 2.02, PORTAL_RECESS_OUTWARD + 0.138, COLUMN_WHITE, 1.0);
  }
  pushPanel(solid, frame, 0, 1.67, 1.66, 0.072, PORTAL_RECESS_OUTWARD + 0.14, COLUMN_WHITE, 1.0);
  pushPanel(glazing, frame, 0, 3.17, 1.92, 0.62, PORTAL_RECESS_OUTWARD + 0.1, FRALIN_GLASS, 0.94);
  pushPanel(solid, frame, 0, 2.88, 2.0, 0.085, PORTAL_RECESS_OUTWARD + 0.13, COLUMN_WHITE, 1.0);
  pushPanel(solid, frame, 0, PORTAL_SPRING_Y + 0.5, 0.065, 0.96, PORTAL_RECESS_OUTWARD + 0.13, COLUMN_WHITE, 1.0);
  pushPanel(solid, frame, 0, PORTAL_SPRING_Y + 0.4, 2.05, 0.065, PORTAL_RECESS_OUTWARD + 0.132, COLUMN_WHITE, 1.0);

  pushBoxFrame(solid, frame, 0, bayFrontOutward, 7.5, 0.28, 0.38, 0.67, STONE);
  pushBoxFrame(solid, frame, 0, bayFrontOutward + 0.035, 3.35, 0.18, 0.64, 0.78, STONE);

  let projectedCircularWindows = 0;
  for (const along of [-2.15, 2.15]) {
    const onProjectedBay = Math.abs(along) < BAY_WIDTH / 2;
    if (onProjectedBay) projectedCircularWindows += 1;
    pushFralinCircularWindow(solid, glazing, frame, along, 5.65, 0.58, onProjectedBay ? bayFrontOutward + 0.018 : 0.046);
  }

  return {
    bayWidth: BAY_WIDTH,
    bayDepth: BAY_DEPTH,
    bayFrontOutward,
    portalOpeningWidth: PORTAL_WIDTH,
    portalRecessOutward: PORTAL_RECESS_OUTWARD,
    portalRecessDepth: revealDepth,
    archSpringY: PORTAL_SPRING_Y,
    archApexY,
    projectedCircularWindows,
    entrancePilasters: 2,
  };
}
