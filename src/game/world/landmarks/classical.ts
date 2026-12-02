import type { Vec2 } from "@/types/world";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";

/** Axis-aligned box (walls + top cap) emitted into a triangle sink. */
export function pushBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  w: number,
  d: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const ring: [number, number][] = [
    [cx - w / 2, cz - d / 2],
    [cx + w / 2, cz - d / 2],
    [cx + w / 2, cz + d / 2],
    [cx - w / 2, cz + d / 2],
  ];
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  pushPolygonCap(sink, ring, undefined, y1, hex);
}

/** Box whose width axis follows (ux, uz), emitted as wall and cap triangles. */
export function pushOrientedBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const ul = Math.hypot(ux, uz) || 1;
  const xu = ux / ul;
  const zu = uz / ul;
  const xv = -zu;
  const zv = xu;
  const hw = width / 2;
  const hd = depth / 2;
  const ring: [number, number][] = [
    [cx - xu * hw - xv * hd, cz - zu * hw - zv * hd],
    [cx + xu * hw - xv * hd, cz + zu * hw - zv * hd],
    [cx + xu * hw + xv * hd, cz + zu * hw + zv * hd],
    [cx - xu * hw + xv * hd, cz - zu * hw + zv * hd],
  ];
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  pushPolygonCap(sink, ring, undefined, y1, hex);
}

/** Faceted tapered prism used for columns, drums, capitals and small ornaments. */
export function pushPrism(
  sink: GeometrySink,
  cx: number,
  cz: number,
  radiusBottom: number,
  radiusTop: number,
  y0: number,
  y1: number,
  sides: number,
  hex: number,
  cap = true,
): void {
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const s0 = Math.sin(a0);
    const c0 = Math.cos(a0);
    const s1 = Math.sin(a1);
    const c1 = Math.cos(a1);
    const nx = Math.sin((a0 + a1) / 2);
    const nz = Math.cos((a0 + a1) / 2);
    pushQuad(
      sink,
      cx + s0 * radiusBottom, y0, cz + c0 * radiusBottom,
      cx + s1 * radiusBottom, y0, cz + c1 * radiusBottom,
      cx + s1 * radiusTop, y1, cz + c1 * radiusTop,
      cx + s0 * radiusTop, y1, cz + c0 * radiusTop,
      nx, 0, nz,
      r, g, b,
    );
    if (cap) {
      pushTri(
        sink,
        cx, y1, cz,
        cx + s0 * radiusTop, y1, cz + c0 * radiusTop,
        cx + s1 * radiusTop, y1, cz + c1 * radiusTop,
        0, 1, 0,
        r, g, b,
      );
    }
  }
}

/** Triangular pediment prism with its ridge running along z. */
export function pushPediment(
  sink: GeometrySink,
  cx: number,
  cz: number,
  width: number,
  depth: number,
  y0: number,
  apexY: number,
  hex: number,
): void {
  const [r, g, b] = colorRGB(hex);
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const zf = cz + depth / 2;
  const zb = cz - depth / 2;
  pushTri(sink, x0, y0, zf, x1, y0, zf, cx, apexY, zf, 0, 0, 1, r, g, b);
  pushTri(sink, x1, y0, zb, x0, y0, zb, cx, apexY, zb, 0, 0, -1, r, g, b);
  const rise = apexY - y0;
  const slope = Math.hypot(rise, width / 2);
  pushQuad(sink, x0, y0, zf, x0, y0, zb, cx, apexY, zb, cx, apexY, zf, -rise / slope, width / 2 / slope, 0, r, g, b);
  pushQuad(sink, x1, y0, zb, x1, y0, zf, cx, apexY, zf, cx, apexY, zb, rise / slope, width / 2 / slope, 0, r, g, b);
  pushQuad(sink, x0, y0, zf, x1, y0, zf, x1, y0, zb, x0, y0, zb, 0, -1, 0, r, g, b);
}

export interface ColumnOptions {
  sides?: number;
  ux?: number;
  uz?: number;
  simple?: boolean;
}

/** A tapered classical column with a plinth, necking and restrained capital. */
export function pushClassicalColumn(
  sink: GeometrySink,
  x: number,
  z: number,
  y0: number,
  height: number,
  radius: number,
  hex: number,
  options: ColumnOptions = {},
): void {
  const sides = options.sides ?? 10;
  const ux = options.ux ?? 1;
  const uz = options.uz ?? 0;
  const baseH = Math.min(0.2, height * 0.06);
  const capH = options.simple ? Math.min(0.18, height * 0.06) : Math.min(0.46, height * 0.085);
  const shaftY0 = y0 + baseH;
  const shaftY1 = y0 + height - capH;
  pushOrientedBox(sink, x, z, ux, uz, radius * 2.7, radius * 2.7, y0, y0 + baseH, hex);
  pushPrism(sink, x, z, radius * 1.08, radius * 0.9, shaftY0, shaftY1, sides, hex);
  if (!options.simple) {
    pushPrism(sink, x, z, radius * 0.94, radius * 1.18, shaftY1, shaftY1 + capH * 0.52, sides, hex);
    pushPrism(sink, x, z, radius * 1.18, radius * 1.28, shaftY1 + capH * 0.52, y0 + height - 0.08, sides, hex, false);
  }
  pushOrientedBox(sink, x, z, ux, uz, radius * 2.55, radius * 2.55, y0 + height - 0.08, y0 + height, hex);
}

/** A faceted shallow dome, with theta stepped from springing to crown. */
export function pushDome(
  sink: GeometrySink,
  cx: number,
  cz: number,
  radius: number,
  yBase: number,
  rise: number,
  segments: number,
  rings: number,
  hex: number,
): void {
  const [r, g, b] = colorRGB(hex);
  for (let band = 0; band < rings; band += 1) {
    const t0 = (band / rings) * Math.PI / 2;
    const t1 = ((band + 1) / rings) * Math.PI / 2;
    const r0 = Math.cos(t0) * radius;
    const r1 = Math.cos(t1) * radius;
    const y0 = yBase + Math.sin(t0) * rise;
    const y1 = yBase + Math.sin(t1) * rise;
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const p00: [number, number, number] = [cx + Math.sin(a0) * r0, y0, cz + Math.cos(a0) * r0];
      const p01: [number, number, number] = [cx + Math.sin(a1) * r0, y0, cz + Math.cos(a1) * r0];
      const p11: [number, number, number] = [cx + Math.sin(a1) * r1, y1, cz + Math.cos(a1) * r1];
      const p10: [number, number, number] = [cx + Math.sin(a0) * r1, y1, cz + Math.cos(a0) * r1];
      const midR = (r0 + r1) / 2;
      const midY = (y0 + y1) / 2 - yBase;
      const nx = Math.sin((a0 + a1) / 2) * midR / Math.max(radius, 0.001);
      const nz = Math.cos((a0 + a1) / 2) * midR / Math.max(radius, 0.001);
      const ny = Math.max(0.25, midY / Math.max(rise, 0.001));
      const nl = Math.hypot(nx, ny, nz) || 1;
      pushQuad(sink, p00[0], p00[1], p00[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], p10[0], p10[1], p10[2], nx / nl, ny / nl, nz / nl, r, g, b);
    }
  }
}

type P3 = readonly [number, number, number];

function vsub(a: P3, b: P3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vcross(a: P3, b: P3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vnorm(a: P3): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Rectangular beam between arbitrary 3D endpoints, useful for rails and lattice braces. */
export function pushBeamBetween(
  sink: GeometrySink,
  a: P3,
  b: P3,
  thickness: number,
  hex: number,
): void {
  const axis = vnorm(vsub(b, a));
  let side: P3 = [axis[2], 0, -axis[0]];
  if (Math.hypot(side[0], side[1], side[2]) < 1e-5) side = [1, 0, 0];
  side = vnorm(side);
  const up = vnorm(vcross(axis, side));
  const h = thickness / 2;
  const corner = (p: P3, sm: number, um: number): [number, number, number] => [
    p[0] + side[0] * h * sm + up[0] * h * um,
    p[1] + side[1] * h * sm + up[1] * h * um,
    p[2] + side[2] * h * sm + up[2] * h * um,
  ];
  const a00 = corner(a, -1, -1);
  const a01 = corner(a, -1, 1);
  const a10 = corner(a, 1, -1);
  const a11 = corner(a, 1, 1);
  const b00 = corner(b, -1, -1);
  const b01 = corner(b, -1, 1);
  const b10 = corner(b, 1, -1);
  const b11 = corner(b, 1, 1);
  const [r, g, bl] = colorRGB(hex);
  const face = (p0: number[], p1: number[], p2: number[], p3: number[], n: P3) => {
    pushQuad(sink, p0[0]!, p0[1]!, p0[2]!, p1[0]!, p1[1]!, p1[2]!, p2[0]!, p2[1]!, p2[2]!, p3[0]!, p3[1]!, p3[2]!, n[0], n[1], n[2], r, g, bl);
  };
  face(a00, b00, b10, a10, [-up[0], -up[1], -up[2]]);
  face(a01, a11, b11, b01, up);
  face(a00, a01, b01, b00, [-side[0], -side[1], -side[2]]);
  face(a10, b10, b11, a11, side);
  face(a00, a10, a11, a01, [-axis[0], -axis[1], -axis[2]]);
  face(b00, b01, b11, b10, axis);
}

/** Alternating diagonal lattice between two points in a vertical plane. */
export function pushLatticeSpan(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  baseY: number,
  height: number,
  hex: number,
  panelLength = 1.8,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  if (length < 0.4 || height <= 0) return;
  const panels = Math.max(1, Math.ceil(length / panelLength));
  const thickness = 0.085;
  pushBeamBetween(sink, [ax, baseY, az], [bx, baseY, bz], thickness, hex);
  pushBeamBetween(sink, [ax, baseY + height, az], [bx, baseY + height, bz], thickness, hex);
  for (let i = 0; i < panels; i += 1) {
    const t0 = i / panels;
    const t1 = (i + 1) / panels;
    const x0 = ax + dx * t0;
    const z0 = az + dz * t0;
    const x1 = ax + dx * t1;
    const z1 = az + dz * t1;
    pushBeamBetween(sink, [x0, baseY + 0.04, z0], [x1, baseY + height - 0.04, z1], thickness * 0.82, hex);
    pushBeamBetween(sink, [x0, baseY + height - 0.04, z0], [x1, baseY + 0.04, z1], thickness * 0.82, hex);
    if (i % 4 === 0) pushBeamBetween(sink, [x0, baseY, z0], [x0, baseY + height, z0], thickness, hex);
  }
}

/** Circular disc in a vertical x/y plane, used for clocks and restrained medallions. */
export function pushVerticalDisc(
  sink: GeometrySink,
  cx: number,
  cy: number,
  z: number,
  radius: number,
  sides: number,
  hex: number,
  facing: 1 | -1 = 1,
): void {
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius;
    const y0 = cy + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius;
    const y1 = cy + Math.sin(a1) * radius;
    if (facing > 0) pushTri(sink, cx, cy, z, x0, y0, z, x1, y1, z, 0, 0, 1, r, g, b);
    else pushTri(sink, cx, cy, z, x1, y1, z, x0, y0, z, 0, 0, -1, r, g, b);
  }
}

/** Broad solid stair run descending toward positive z. */
export function pushSteps(
  sink: GeometrySink,
  cx: number,
  z0: number,
  width: number,
  depth: number,
  stepCount: number,
  topY: number,
  hex: number,
): void {
  const stepDepth = depth / stepCount;
  const drop = topY / stepCount;
  for (let i = 0; i < stepCount; i += 1) {
    const y1 = Math.max(0.08, topY - i * drop);
    pushBox(sink, cx, z0 + stepDepth * (i + 0.5), width + i * 0.32, stepDepth + 0.04, 0, y1, hex);
  }
}

export function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  }
  return length;
}
