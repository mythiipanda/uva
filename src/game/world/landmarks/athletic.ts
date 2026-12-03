import type { Vec2 } from "@/types/world";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushBeamBetween, pushOrientedBox, pushPrism } from "./classical";

/** Orthonormal plan frame: u is the cross-field axis and v is the longitudinal axis. */
export interface PlanFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

/**
 * Field alignment measured from the mapped Scott Stadium playing surface.
 * Positive v points toward the open north end, the Hill, pergola, and videoboard.
 */
export const SCOTT_STADIUM_FRAME: PlanFrame = {
  ux: 0.9541,
  uz: -0.2994,
  vx: -0.2994,
  vz: -0.9541,
};

export const JPJ_ARENA_FRAME: PlanFrame = {
  ux: 1,
  uz: 0,
  vx: 0,
  vz: 1,
};

export interface AthleticFrontageHint {
  id: string;
  label: string;
  direction: Vec2;
  distance: number;
  kind: "primary-entrance" | "plaza" | "gate" | "service" | "auxiliary-entrance";
}

/**
 * Canonical frontage facts gathered from public photo/map reference. The values
 * are landmark metadata and are independent of any particular routing consumer.
 */
export const ATHLETIC_FRONTAGE_HINTS: Record<"scott-stadium" | "john-paul-jones-arena", AthleticFrontageHint[]> = {
  "scott-stadium": [
    {
      id: "north-brickyard-pergola",
      label: "North Brickyard plaza and pergola above the Hill",
      direction: [SCOTT_STADIUM_FRAME.vx, SCOTT_STADIUM_FRAME.vz],
      distance: 108,
      kind: "primary-entrance",
    },
    {
      id: "south-bryant-concourse",
      label: "South Bryant Hall concourse and gate towers",
      direction: [-SCOTT_STADIUM_FRAME.vx, -SCOTT_STADIUM_FRAME.vz],
      distance: 104,
      kind: "gate",
    },
    {
      id: "east-side-gates",
      label: "East side perimeter gates",
      direction: [SCOTT_STADIUM_FRAME.ux, SCOTT_STADIUM_FRAME.uz],
      distance: 88,
      kind: "gate",
    },
    {
      id: "west-side-gates",
      label: "West side perimeter gates",
      direction: [-SCOTT_STADIUM_FRAME.ux, -SCOTT_STADIUM_FRAME.uz],
      distance: 88,
      kind: "gate",
    },
  ],
  "john-paul-jones-arena": [
    {
      id: "west-grand-pergola",
      label: "West grand pergola entrance plaza",
      direction: [-1, 0],
      distance: 70,
      kind: "primary-entrance",
    },
    {
      id: "east-terrace",
      label: "East terrace and glazed end",
      direction: [1, 0],
      distance: 68,
      kind: "plaza",
    },
    {
      id: "north-concourse-apron",
      label: "North concourse apron and auxiliary egress",
      direction: [0, -1],
      distance: 66,
      kind: "auxiliary-entrance",
    },
    {
      id: "south-service-dock",
      label: "South service and loading frontage",
      direction: [0, 1],
      distance: 68,
      kind: "service",
    },
  ],
};

export function planPoint(frame: PlanFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

export function planDirection(frame: PlanFrame, du: number, dv: number): Vec2 {
  return planPoint(frame, du, dv);
}

export function pushPlanBox(
  sink: GeometrySink,
  frame: PlanFrame,
  u: number,
  v: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const [x, z] = planPoint(frame, u, v);
  pushOrientedBox(sink, x, z, frame.ux, frame.uz, width, depth, y0, y1, hex);
}

export function ellipsePoint(frame: PlanFrame, centerU: number, centerV: number, radiusU: number, radiusV: number, theta: number): Vec2 {
  return planPoint(frame, centerU + Math.cos(theta) * radiusU, centerV + Math.sin(theta) * radiusV);
}

function ellipseRadialDirection(frame: PlanFrame, theta: number): Vec2 {
  return planDirection(frame, Math.cos(theta), Math.sin(theta));
}

function ellipseTangentDirection(frame: PlanFrame, radiusU: number, radiusV: number, theta: number): Vec2 {
  return planDirection(frame, -Math.sin(theta) * radiusU, Math.cos(theta) * radiusV);
}

export function pushEllipseBand(
  sink: GeometrySink,
  frame: PlanFrame,
  centerU: number,
  centerV: number,
  innerU: number,
  innerV: number,
  outerU: number,
  outerV: number,
  thetaStart: number,
  thetaEnd: number,
  segments: number,
  yInner: (theta: number) => number,
  yOuter: (theta: number) => number,
  hex: number,
  colorForTheta?: (theta: number) => number,
  visibleForTheta?: (theta: number) => boolean,
): void {
  for (let i = 0; i < segments; i += 1) {
    const t0 = thetaStart + ((thetaEnd - thetaStart) * i) / segments;
    const t1 = thetaStart + ((thetaEnd - thetaStart) * (i + 1)) / segments;
    const tm = (t0 + t1) / 2;
    if (visibleForTheta && !visibleForTheta(tm)) continue;
    const p00 = ellipsePoint(frame, centerU, centerV, innerU, innerV, t0);
    const p01 = ellipsePoint(frame, centerU, centerV, innerU, innerV, t1);
    const p11 = ellipsePoint(frame, centerU, centerV, outerU, outerV, t1);
    const p10 = ellipsePoint(frame, centerU, centerV, outerU, outerV, t0);
    const [r, g, b] = colorRGB(colorForTheta?.(tm) ?? hex);
    pushQuad(
      sink,
      p00[0], yInner(t0), p00[1],
      p01[0], yInner(t1), p01[1],
      p11[0], yOuter(t1), p11[1],
      p10[0], yOuter(t0), p10[1],
      0, 1, 0,
      r, g, b,
    );
  }
}

export function pushEllipseWall(
  sink: GeometrySink,
  frame: PlanFrame,
  centerU: number,
  centerV: number,
  radiusU: number,
  radiusV: number,
  thetaStart: number,
  thetaEnd: number,
  segments: number,
  y0: (theta: number) => number,
  y1: (theta: number) => number,
  hex: number,
  outward = true,
  colorForTheta?: (theta: number) => number,
  visibleForTheta?: (theta: number) => boolean,
): void {
  const sign = outward ? 1 : -1;
  for (let i = 0; i < segments; i += 1) {
    const t0 = thetaStart + ((thetaEnd - thetaStart) * i) / segments;
    const t1 = thetaStart + ((thetaEnd - thetaStart) * (i + 1)) / segments;
    const tm = (t0 + t1) / 2;
    if (visibleForTheta && !visibleForTheta(tm)) continue;
    const p0 = ellipsePoint(frame, centerU, centerV, radiusU, radiusV, t0);
    const p1 = ellipsePoint(frame, centerU, centerV, radiusU, radiusV, t1);
    const [nx, nz] = ellipseRadialDirection(frame, tm);
    const [r, g, b] = colorRGB(colorForTheta?.(tm) ?? hex);
    pushQuad(
      sink,
      p0[0], y0(t0), p0[1],
      p0[0], y1(t0), p0[1],
      p1[0], y1(t1), p1[1],
      p1[0], y0(t1), p1[1],
      nx * sign, 0, nz * sign,
      r, g, b,
    );
  }
}

export function pushRadialBox(
  sink: GeometrySink,
  frame: PlanFrame,
  centerU: number,
  centerV: number,
  radiusU: number,
  radiusV: number,
  theta: number,
  radialOffset: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  cap = true,
): void {
  const base = ellipsePoint(frame, centerU, centerV, radiusU, radiusV, theta);
  const radial = ellipseRadialDirection(frame, theta);
  const tangent = ellipseTangentDirection(frame, radiusU, radiusV, theta);
  const x = base[0] + radial[0] * radialOffset;
  const z = base[1] + radial[1] * radialOffset;
  pushOrientedBox(sink, x, z, tangent[0], tangent[1], width, depth, y0, y1, hex, cap);
}

export function pushTaperedColumn(
  sink: GeometrySink,
  x: number,
  z: number,
  y0: number,
  height: number,
  radius: number,
  hex: number,
  sides = 8,
): void {
  pushOrientedBox(sink, x, z, 1, 0, radius * 2.45, radius * 2.45, y0, y0 + 0.18, hex);
  pushPrism(sink, x, z, radius * 1.08, radius * 0.86, y0 + 0.18, y0 + height - 0.28, sides, hex, false, true);
  pushOrientedBox(sink, x, z, 1, 0, radius * 2.25, radius * 2.25, y0 + height - 0.28, y0 + height, hex);
}

export function pushSlopedQuad(
  sink: GeometrySink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  hex: number,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz) || 1;
  nx /= length;
  ny /= length;
  nz /= length;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const [r, g, blue] = colorRGB(hex);
  pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, r, g, blue);
}

export function pushBeam(frame: PlanFrame, sink: GeometrySink, u0: number, v0: number, y0: number, u1: number, v1: number, y1: number, thickness: number, hex: number): void {
  const a = planPoint(frame, u0, v0);
  const b = planPoint(frame, u1, v1);
  pushBeamBetween(sink, [a[0], y0, a[1]], [b[0], y1, b[1]], thickness, hex);
}

export function ellipseRingInWorld(
  cx: number,
  cz: number,
  frame: PlanFrame,
  centerU: number,
  centerV: number,
  radiusU: number,
  radiusV: number,
  sides: number,
): Vec2[] {
  const ring: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    const theta = (i / sides) * Math.PI * 2;
    const [x, z] = ellipsePoint(frame, centerU, centerV, radiusU, radiusV, theta);
    ring.push([cx + x, cz + z]);
  }
  return ring;
}

export function pushFlatTriangle(
  sink: GeometrySink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  hex: number,
): void {
  const [r, g, bl] = colorRGB(hex);
  pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], 0, 1, 0, r, g, bl);
}
