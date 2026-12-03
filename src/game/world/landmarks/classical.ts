import type { Vec2 } from "@/types/world";
import { colorRGB, pushQuad, pushQuadHex, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";

/** Axis-aligned box (walls + caps) emitted into a triangle sink. */
export function pushBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  w: number,
  d: number,
  y0: number,
  y1: number,
  hex: number,
  underside = false,
): void {
  const ring: [number, number][] = [
    [cx - w / 2, cz - d / 2],
    [cx + w / 2, cz - d / 2],
    [cx + w / 2, cz + d / 2],
    [cx - w / 2, cz + d / 2],
  ];
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  pushPolygonCap(sink, ring, undefined, y1, hex);
  if (underside) {
    const [r, g, b] = colorRGB(hex);
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    pushTri(sink, x0, y0, z0, x1, y0, z0, x1, y0, z1, 0, -1, 0, r, g, b);
    pushTri(sink, x0, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, r, g, b);
  }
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
  cap = true,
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
  if (cap) pushPolygonCap(sink, ring, undefined, y1, hex);
}

/** Thin vertical rectangular panel whose width axis follows (ux, uz).
 * Both faces are emitted explicitly so thin glazing, muntins and continuous
 * rails do not need the triangle cost of a shallow solid box. */
export function pushOrientedVerticalPanel(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  width: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const ul = Math.hypot(ux, uz) || 1;
  const xu = ux / ul;
  const zu = uz / ul;
  const nx = -zu;
  const nz = xu;
  const hw = width / 2;
  const x0 = cx - xu * hw;
  const z0 = cz - zu * hw;
  const x1 = cx + xu * hw;
  const z1 = cz + zu * hw;
  const [r, g, b] = colorRGB(hex);
  pushTri(sink, x0, y0, z0, x1, y0, z1, x1, y1, z1, nx, 0, nz, r, g, b);
  pushTri(sink, x0, y0, z0, x1, y1, z1, x0, y1, z0, nx, 0, nz, r, g, b);
  pushTri(sink, x0, y0, z0, x0, y1, z0, x1, y1, z1, -nx, 0, -nz, r, g, b);
  pushTri(sink, x0, y0, z0, x1, y1, z1, x1, y0, z1, -nx, 0, -nz, r, g, b);
}

type ShadedPoint = readonly [number, number, number];

function pushShadedTri(
  sink: GeometrySink,
  a: ShadedPoint,
  b: ShadedPoint,
  c: ShadedPoint,
  na: ShadedPoint,
  nb: ShadedPoint,
  nc: ShadedPoint,
  r: number,
  g: number,
  bhex: number,
  ta = 1,
  tb = 1,
  tc = 1,
): void {
  sink.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  sink.normals.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
  sink.colors.push(r * ta, g * ta, bhex * ta, r * tb, g * tb, bhex * tb, r * tc, g * tc, bhex * tc);
  sink.triangleCount += 1;
}

function taperedNormal(angle: number, radiusBottom: number, radiusTop: number, y0: number, y1: number): ShadedPoint {
  const rise = Math.max(y1 - y0, 1e-5);
  const slope = (radiusTop - radiusBottom) / rise;
  const nx = Math.sin(angle);
  const ny = -slope;
  const nz = Math.cos(angle);
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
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
  smooth = false,
): void {
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const s0 = Math.sin(a0);
    const c0 = Math.cos(a0);
    const s1 = Math.sin(a1);
    const c1 = Math.cos(a1);
    if (smooth) {
      const n0 = taperedNormal(a0, radiusBottom, radiusTop, y0, y1);
      const n1 = taperedNormal(a1, radiusBottom, radiusTop, y0, y1);
      const p00: ShadedPoint = [cx + s0 * radiusBottom, y0, cz + c0 * radiusBottom];
      const p01: ShadedPoint = [cx + s1 * radiusBottom, y0, cz + c1 * radiusBottom];
      const p10: ShadedPoint = [cx + s0 * radiusTop, y1, cz + c0 * radiusTop];
      const p11: ShadedPoint = [cx + s1 * radiusTop, y1, cz + c1 * radiusTop];
      pushShadedTri(sink, p00, p01, p11, n0, n1, n1, r, g, b);
      pushShadedTri(sink, p00, p11, p10, n0, n1, n0, r, g, b);
    } else {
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
    }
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

type PedimentPoint = readonly [number, number, number];

interface PedimentRecess {
  depth: number;
  reveal: number;
  hex: number;
}

function pedimentFaceNormal(a: PedimentPoint, b: PedimentPoint, c: PedimentPoint): PedimentPoint {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  const sign = nz < 0 ? -1 : 1;
  return [(nx / length) * sign, (ny / length) * sign, (nz / length) * sign];
}

function pushPedimentShell(
  sink: GeometrySink,
  cx: number,
  cz: number,
  width: number,
  depth: number,
  y0: number,
  apexY: number,
  hex: number,
  rakingCornice: number,
  recess?: PedimentRecess,
): void {
  const [r, g, b] = colorRGB(hex);
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const zf = cz + depth / 2;
  const zb = cz - depth / 2;
  const rise = apexY - y0;
  if (recess && recess.depth > 0) {
    const rz = zf - recess.depth;
    const halfWidth = width / 2;
    const slopeLength = Math.hypot(halfWidth, rise);
    const xInset = Math.min(halfWidth * 0.24, (recess.reveal * slopeLength) / Math.max(rise, 0.001));
    const baseInset = recess.reveal;
    const apexInset = recess.reveal * 1.18;
    const left: PedimentPoint = [x0, y0, zf];
    const right: PedimentPoint = [x1, y0, zf];
    const apex: PedimentPoint = [cx, apexY, zf];
    const innerLeft: PedimentPoint = [x0 + xInset, y0 + baseInset, rz];
    const innerRight: PedimentPoint = [x1 - xInset, y0 + baseInset, rz];
    const innerApex: PedimentPoint = [cx, apexY - apexInset, rz];
    pushQuadHex(sink, left, right, innerRight, innerLeft, pedimentFaceNormal(left, right, innerLeft), hex);
    pushQuadHex(sink, left, apex, innerApex, innerLeft, pedimentFaceNormal(left, apex, innerLeft), hex);
    pushQuadHex(sink, right, innerRight, innerApex, apex, pedimentFaceNormal(right, innerRight, apex), hex);
    const [tr, tg, tb] = colorRGB(recess.hex);
    pushTri(sink, innerLeft[0], innerLeft[1], innerLeft[2], innerRight[0], innerRight[1], innerRight[2], innerApex[0], innerApex[1], innerApex[2], 0, 0, 1, tr, tg, tb);
  } else {
    pushTri(sink, x0, y0, zf, x1, y0, zf, cx, apexY, zf, 0, 0, 1, r, g, b);
  }
  pushTri(sink, x1, y0, zb, x0, y0, zb, cx, apexY, zb, 0, 0, -1, r, g, b);
  const slope = Math.hypot(rise, width / 2);
  pushQuad(sink, x0, y0, zf, x0, y0, zb, cx, apexY, zb, cx, apexY, zf, -rise / slope, width / 2 / slope, 0, r, g, b);
  pushQuad(sink, x1, y0, zb, x1, y0, zf, cx, apexY, zf, cx, apexY, zb, rise / slope, width / 2 / slope, 0, r, g, b);
  if (rakingCornice > 0) {
    const inset = rakingCornice * 0.45;
    for (const z of [zf + rakingCornice * 0.38, zb - rakingCornice * 0.38]) {
      pushBeamBetween(sink, [x0 + inset, y0 + inset, z], [cx, apexY + inset * 0.35, z], rakingCornice, hex);
      pushBeamBetween(sink, [cx, apexY + inset * 0.35, z], [x1 - inset, y0 + inset, z], rakingCornice, hex);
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
  rakingCornice = 0,
): void {
  pushPedimentShell(sink, cx, cz, width, depth, y0, apexY, hex, rakingCornice);
}

export interface RecessedPedimentOptions {
  rakingCornice?: number;
  recessDepth?: number;
  reveal?: number;
  tympanumHex?: number;
}

export function pushRecessedPediment(
  sink: GeometrySink,
  cx: number,
  cz: number,
  width: number,
  depth: number,
  y0: number,
  apexY: number,
  hex: number,
  options: RecessedPedimentOptions = {},
): void {
  pushPedimentShell(sink, cx, cz, width, depth, y0, apexY, hex, options.rakingCornice ?? 0, {
    depth: options.recessDepth ?? 0.24,
    reveal: options.reveal ?? 0.42,
    hex: options.tympanumHex ?? hex,
  });
}

export function pushDentilCourse(
  sink: GeometrySink,
  cx: number,
  z: number,
  width: number,
  y0: number,
  y1: number,
  depth: number,
  hex: number,
  spacing = 0.78,
): void {
  const count = Math.max(1, Math.floor(width / spacing));
  const actualSpacing = width / count;
  const toothWidth = Math.min(0.26, actualSpacing * 0.42);
  for (let i = 0; i < count; i += 1) {
    const x = cx - width / 2 + actualSpacing * (i + 0.5);
    pushBox(sink, x, z, toothWidth, depth, y0, y1, hex);
  }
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
  const sides = options.sides ?? 12;
  const ux = options.ux ?? 1;
  const uz = options.uz ?? 0;
  const baseH = options.simple ? Math.min(0.18, height * 0.05) : Math.min(0.28, height * 0.055);
  const capH = options.simple ? Math.min(0.22, height * 0.07) : Math.min(0.64, height * 0.095);
  const plinthH = baseH * 0.48;
  const shaftY0 = y0 + baseH;
  const shaftY1 = y0 + height - capH;
  pushOrientedBox(sink, x, z, ux, uz, radius * 2.7, radius * 2.7, y0, y0 + plinthH, hex);
  pushPrism(sink, x, z, radius * 1.24, radius * 1.1, y0 + plinthH, shaftY0, sides, hex, false, true);
  pushPrism(sink, x, z, radius * 1.08, radius * 0.9, shaftY0, shaftY1, sides, hex, false, true);
  if (!options.simple) {
    const neckY = shaftY1 + capH * 0.14;
    const flareY = shaftY1 + capH * 0.62;
    pushPrism(sink, x, z, radius * 0.9, radius * 0.95, shaftY1, neckY, sides, hex, false, true);
    pushPrism(sink, x, z, radius * 0.95, radius * 1.2, neckY, flareY, sides, hex, false, true);
    pushPrism(sink, x, z, radius * 1.2, radius * 1.31, flareY, y0 + height - 0.08, sides, hex, false, true);
  } else {
    pushPrism(sink, x, z, radius * 0.94, radius * 1.14, shaftY1, y0 + height - 0.08, sides, hex, false, true);
  }
  pushOrientedBox(sink, x, z, ux, uz, radius * 2.55, radius * 2.55, y0 + height - 0.08, y0 + height, hex);
}

/** A smooth-shaded shallow dome, theta stepped from springing to crown. */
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
  const point = (angle: number, theta: number): ShadedPoint => {
    const ringRadius = Math.cos(theta) * radius;
    return [
      cx + Math.sin(angle) * ringRadius,
      yBase + Math.sin(theta) * rise,
      cz + Math.cos(angle) * ringRadius,
    ];
  };
  const normal = (angle: number, theta: number): ShadedPoint => {
    const nx = Math.sin(angle) * Math.cos(theta) / Math.max(radius, 0.001);
    const ny = Math.sin(theta) / Math.max(rise, 0.001);
    const nz = Math.cos(angle) * Math.cos(theta) / Math.max(radius, 0.001);
    const length = Math.hypot(nx, ny, nz) || 1;
    return [nx / length, ny / length, nz / length];
  };
  const tint = (theta: number) => 0.965 + Math.sin(theta) * 0.035;
  for (let band = 0; band < rings; band += 1) {
    const t0 = (band / rings) * Math.PI / 2;
    const t1 = ((band + 1) / rings) * Math.PI / 2;
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const p00 = point(a0, t0);
      const p01 = point(a1, t0);
      const p11 = point(a1, t1);
      const p10 = point(a0, t1);
      const n00 = normal(a0, t0);
      const n01 = normal(a1, t0);
      const n11 = normal(a1, t1);
      const n10 = normal(a0, t1);
      const tint0 = tint(t0);
      const tint1 = tint(t1);
      pushShadedTri(sink, p00, p01, p11, n00, n01, n11, r, g, b, tint0, tint0, tint1);
      if (band < rings - 1) pushShadedTri(sink, p00, p11, p10, n00, n11, n10, r, g, b, tint0, tint1, tint1);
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

function pushLatticeSlat(
  sink: GeometrySink,
  a: P3,
  b: P3,
  width: number,
  hex: number,
): void {
  const axis = vnorm(vsub(b, a));
  const horizontal = Math.hypot(axis[0], axis[2]);
  const normal: P3 = horizontal > 1e-5 ? vnorm([axis[2], 0, -axis[0]]) : [0, 0, 1];
  const across = vnorm(vcross(normal, axis));
  const h = width / 2;
  const am: [number, number, number] = [a[0] - across[0] * h, a[1] - across[1] * h, a[2] - across[2] * h];
  const ap: [number, number, number] = [a[0] + across[0] * h, a[1] + across[1] * h, a[2] + across[2] * h];
  const bm: [number, number, number] = [b[0] - across[0] * h, b[1] - across[1] * h, b[2] - across[2] * h];
  const bp: [number, number, number] = [b[0] + across[0] * h, b[1] + across[1] * h, b[2] + across[2] * h];
  const [r, g, bl] = colorRGB(hex);
  pushTri(sink, am[0], am[1], am[2], bp[0], bp[1], bp[2], ap[0], ap[1], ap[2], normal[0], normal[1], normal[2], r, g, bl);
  pushTri(sink, am[0], am[1], am[2], bm[0], bm[1], bm[2], bp[0], bp[1], bp[2], normal[0], normal[1], normal[2], r, g, bl);
  pushTri(sink, am[0], am[1], am[2], ap[0], ap[1], ap[2], bp[0], bp[1], bp[2], -normal[0], -normal[1], -normal[2], r, g, bl);
  pushTri(sink, am[0], am[1], am[2], bp[0], bp[1], bp[2], bm[0], bm[1], bm[2], -normal[0], -normal[1], -normal[2], r, g, bl);
}

/** Dense Chinese-railing lattice between two points in a vertical plane. */
export function pushLatticeSpan(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  baseY: number,
  height: number,
  hex: number,
  panelLength = 1.2,
  planarRails = false,
  includeEndPost = true,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  if (length < 0.4 || height <= 0) return;
  const panels = Math.max(1, Math.ceil(length / panelLength));
  const thickness = 0.085;
  const nx = dz / length;
  const nz = -dx / length;
  const weave = thickness * 0.22;
  if (planarRails) {
    pushLatticeSlat(sink, [ax, baseY, az], [bx, baseY, bz], thickness, hex);
    pushLatticeSlat(sink, [ax, baseY + height, az], [bx, baseY + height, bz], thickness, hex);
  } else {
    pushBeamBetween(sink, [ax, baseY, az], [bx, baseY, bz], thickness, hex);
    pushBeamBetween(sink, [ax, baseY + height, az], [bx, baseY + height, bz], thickness, hex);
  }
  for (let i = 0; i < panels; i += 1) {
    const t0 = i / panels;
    const t1 = (i + 1) / panels;
    const x0 = ax + dx * t0;
    const z0 = az + dz * t0;
    const x1 = ax + dx * t1;
    const z1 = az + dz * t1;
    pushLatticeSlat(sink, [x0 + nx * weave, baseY + 0.045, z0 + nz * weave], [x1 + nx * weave, baseY + height - 0.045, z1 + nz * weave], thickness * 0.72, hex);
    pushLatticeSlat(sink, [x0 - nx * weave, baseY + height - 0.045, z0 - nz * weave], [x1 - nx * weave, baseY + 0.045, z1 - nz * weave], thickness * 0.72, hex);
  }
  for (let i = 0; i <= panels; i += 1) {
    if (i % 4 !== 0 || (i === panels && !includeEndPost)) continue;
    const t = i / panels;
    const x = ax + dx * t;
    const z = az + dz * t;
    pushLatticeSlat(sink, [x, baseY, z], [x, baseY + height, z], thickness, hex);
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
  flarePerStep = 0.32,
): void {
  const stepDepth = depth / stepCount;
  const drop = topY / stepCount;
  for (let i = 0; i < stepCount; i += 1) {
    const y1 = Math.max(0.08, topY - i * drop);
    pushBox(sink, cx, z0 + stepDepth * (i + 0.5), width + i * flarePerStep, stepDepth + 0.04, 0, y1, hex);
  }
}

export function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  }
  return length;
}
