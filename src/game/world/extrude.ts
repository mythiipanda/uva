import earcut from "earcut";
import type { Vec2 } from "@/types/world";
import { ensureCCW } from "./geo";
import { colorRGB, pushQuad, pushTri, type GeometrySink, type SinkResolver } from "../render/merge";

export function pushPolygonCap(
  sink: GeometrySink,
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  y: number,
  hex: number,
): void {
  pushPolygonCapTo(outline, holes, y, hex, () => sink);
}

export function pushPolygonCapTo(
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tint?: (cx: number, cz: number) => number,
): void {
  const outer = ensureCCW(outline);
  const flat: number[] = [];
  const holeIndices: number[] = [];
  for (const p of outer) flat.push(p[0], p[1]);
  if (holes) {
    for (const hole of holes) {
      holeIndices.push(flat.length / 2);
      const inner = ensureCCW(hole).reverse();
      for (const p of inner) flat.push(p[0], p[1]);
    }
  }
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ia = indices[i]! * 2;
    const ib = indices[i + 1]! * 2;
    const ic = indices[i + 2]! * 2;
    const cx = (flat[ia]! + flat[ib]! + flat[ic]!) / 3;
    const cz = (flat[ia + 1]! + flat[ib + 1]! + flat[ic + 1]!) / 3;
    const k = tint ? tint(cx, cz) : 1;
    pushTri(
      sinkFor(cx, cz),
      flat[ia]!, y, flat[ia + 1]!,
      flat[ic]!, y, flat[ic + 1]!,
      flat[ib]!, y, flat[ib + 1]!,
      0, 1, 0,
      r * k, g * k, b * k,
    );
  }
}

export function pushExtrudedWalls(
  sink: GeometrySink,
  outline: readonly Vec2[],
  y0: number,
  y1: number,
  hex: number,
  inset = 0,
): void {
  const ring = ensureCCW(outline);
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const c = ring[(i + 1) % ring.length]!;
    const ex = c[0] - a[0];
    const ez = c[1] - a[1];
    const len = Math.hypot(ex, ez);
    if (len < 1e-6) continue;
    const nx = ez / len;
    const nz = -ex / len;
    const ax = a[0] - nx * inset;
    const az = a[1] - nz * inset;
    const cx = c[0] - nx * inset;
    const cz = c[1] - nz * inset;
    pushQuad(
      sink,
      ax, y0, az,
      ax, y1, az,
      cx, y1, cz,
      cx, y0, cz,
      nx, 0, nz,
      r, g, b,
    );
  }
}

function slopeNormal(
  e0: Vec2,
  e1: Vec2,
  baseY: number,
  rx: number,
  rz: number,
  ry: number,
): [number, number, number] {
  const ux = e1[0] - e0[0];
  const uz = e1[1] - e0[1];
  const vx = rx - e0[0];
  const vy = ry - baseY;
  const vz = rz - e0[1];
  let nx = uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = -ux * vy;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return [nx, ny, nz];
}

function longestEdgeIndex(ring: readonly Vec2[]): { index: number; length: number } {
  let index = 0;
  let length = -1;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > length) {
      length = d;
      index = i;
    }
  }
  return { index, length };
}

function pushRidgeCap(
  sink: GeometrySink,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y: number,
  hex: number,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const length = Math.hypot(dx, dz);
  if (length < 1.2) return;
  const ux = dx / length;
  const uz = dz / length;
  const px = uz;
  const pz = -ux;
  const half = 0.18;
  const lift = 0.17;
  const slopeLength = Math.hypot(half, lift);
  const horizontalNormal = half / slopeLength;
  const verticalNormal = lift / slopeLength;
  const overhang = 0.16;
  const ax = x0 - ux * overhang;
  const az = z0 - uz * overhang;
  const bx = x1 + ux * overhang;
  const bz = z1 + uz * overhang;
  const baseY = y + 0.015;
  const apexY = y + lift;
  const [r, g, b] = colorRGB(hex);
  const tint = 0.88;

  pushQuad(
    sink,
    ax, apexY, az,
    bx, apexY, bz,
    bx + px * half, baseY, bz + pz * half,
    ax + px * half, baseY, az + pz * half,
    px * horizontalNormal, verticalNormal, pz * horizontalNormal,
    r * tint, g * tint, b * tint,
  );
  pushQuad(
    sink,
    bx, apexY, bz,
    ax, apexY, az,
    ax - px * half, baseY, az - pz * half,
    bx - px * half, baseY, bz - pz * half,
    -px * horizontalNormal, verticalNormal, -pz * horizontalNormal,
    r * tint, g * tint, b * tint,
  );
  pushTri(
    sink,
    ax + px * half, baseY, az + pz * half,
    ax - px * half, baseY, az - pz * half,
    ax, apexY, az,
    -ux, 0, -uz,
    r * tint, g * tint, b * tint,
  );
  pushTri(
    sink,
    bx + px * half, baseY, bz + pz * half,
    bx, apexY, bz,
    bx - px * half, baseY, bz - pz * half,
    ux, 0, uz,
    r * tint, g * tint, b * tint,
  );
}

export function pushHipRoof(
  sink: GeometrySink,
  outline: readonly Vec2[],
  baseY: number,
  rise: number,
  hex: number,
  ridgeCapHex?: number,
): void {
  const ring = ensureCCW(outline);
  const [r, g, b] = colorRGB(hex);
  if (ring.length === 4) {
    const { index: longI, length: longLen } = longestEdgeIndex(ring);
    const e0 = ring[longI]!;
    const e1 = ring[(longI + 1) % 4]!;
    const e2 = ring[(longI + 2) % 4]!;
    const e3 = ring[(longI + 3) % 4]!;
    const inset = Math.min(longLen * 0.3, longLen * 0.5 - 0.05);
    const dx = (e1[0] - e0[0]) / longLen;
    const dz = (e1[1] - e0[1]) / longLen;
    const r0x = e0[0] + dx * inset;
    const r0z = e0[1] + dz * inset;
    const r1x = e1[0] - dx * inset;
    const r1z = e1[1] - dz * inset;
    const ry = baseY + rise;
    const nA = slopeNormal(e0, e1, baseY, r0x, r0z, ry);
    pushQuad(sink, e0[0], baseY, e0[1], e1[0], baseY, e1[1], r1x, ry, r1z, r0x, ry, r0z, nA[0], nA[1], nA[2], r, g, b);
    const nB = slopeNormal(e2, e3, baseY, r1x, r1z, ry);
    pushQuad(sink, e2[0], baseY, e2[1], e3[0], baseY, e3[1], r0x, ry, r0z, r1x, ry, r1z, nB[0], nB[1], nB[2], r, g, b);
    const nC = slopeNormal(e1, e2, baseY, r1x, r1z, ry);
    pushTri(sink, e1[0], baseY, e1[1], e2[0], baseY, e2[1], r1x, ry, r1z, nC[0], nC[1], nC[2], r, g, b);
    const nD = slopeNormal(e3, e0, baseY, r0x, r0z, ry);
    pushTri(sink, e3[0], baseY, e3[1], e0[0], baseY, e0[1], r0x, ry, r0z, nD[0], nD[1], nD[2], r, g, b);
    if (ridgeCapHex !== undefined) pushRidgeCap(sink, r0x, r0z, r1x, r1z, ry, ridgeCapHex);
    return;
  }
  let cx = 0;
  let cz = 0;
  for (const p of ring) {
    cx += p[0];
    cz += p[1];
  }
  cx /= ring.length;
  cz /= ring.length;
  const ay = baseY + rise;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const c = ring[(i + 1) % ring.length]!;
    const n = slopeNormal(a, c, baseY, cx, cz, ay);
    pushTri(sink, a[0], baseY, a[1], c[0], baseY, c[1], cx, ay, cz, n[0], n[1], n[2], r, g, b);
  }
}

export function pushGableRoof(
  sink: GeometrySink,
  outline: readonly Vec2[],
  baseY: number,
  rise: number,
  roofHex: number,
  gableHex: number,
  ridgeCapHex?: number,
  outwardGableEndWinding = false,
): void {
  const ring = ensureCCW(outline);
  if (ring.length !== 4) {
    pushHipRoof(sink, outline, baseY, rise, roofHex, ridgeCapHex);
    return;
  }
  const [rr, rg, rb] = colorRGB(roofHex);
  const [gr, gg, gb] = colorRGB(gableHex);
  const { index: longI } = longestEdgeIndex(ring);
  const e0 = ring[longI]!;
  const e1 = ring[(longI + 1) % 4]!;
  const e2 = ring[(longI + 2) % 4]!;
  const e3 = ring[(longI + 3) % 4]!;
  const mAx = (e1[0] + e2[0]) / 2;
  const mAz = (e1[1] + e2[1]) / 2;
  const mBx = (e3[0] + e0[0]) / 2;
  const mBz = (e3[1] + e0[1]) / 2;
  const ry = baseY + rise;
  const nA = slopeNormal(e0, e1, baseY, mBx, mBz, ry);
  pushQuad(sink, e0[0], baseY, e0[1], e1[0], baseY, e1[1], mAx, ry, mAz, mBx, ry, mBz, nA[0], nA[1], nA[2], rr, rg, rb);
  const nB = slopeNormal(e2, e3, baseY, mAx, mAz, ry);
  pushQuad(sink, e2[0], baseY, e2[1], e3[0], baseY, e3[1], mBx, ry, mBz, mAx, ry, mAz, nB[0], nB[1], nB[2], rr, rg, rb);
  if (outwardGableEndWinding) {
    // The legacy winding above faces the two end triangles inward. Keep that
    // byte-for-byte behavior as the default for existing roofs, but allow a
    // contracted single-shell correction to emit the same two triangles in
    // outward-facing order. Horizontal normals likewise point away from the
    // parallelogram centroid so the visible end gable lights as a wall plane.
    const cx = (e0[0] + e1[0] + e2[0] + e3[0]) / 4;
    const cz = (e0[1] + e1[1] + e2[1] + e3[1]) / 4;
    const outwardNormal = (mx: number, mz: number): [number, number, number] => {
      const nx = mx - cx;
      const nz = mz - cz;
      const length = Math.hypot(nx, nz) || 1;
      return [nx / length, 0, nz / length];
    };
    const outA = outwardNormal(mAx, mAz);
    pushTri(sink, e2[0], baseY, e2[1], e1[0], baseY, e1[1], mAx, ry, mAz, outA[0], outA[1], outA[2], gr, gg, gb);
    const outB = outwardNormal(mBx, mBz);
    pushTri(sink, e0[0], baseY, e0[1], e3[0], baseY, e3[1], mBx, ry, mBz, outB[0], outB[1], outB[2], gr, gg, gb);
  } else {
    const g1 = slopeNormal(e1, e2, baseY, mAx, mAz, ry);
    pushTri(sink, e1[0], baseY, e1[1], e2[0], baseY, e2[1], mAx, ry, mAz, -g1[0], -g1[1], -g1[2], gr, gg, gb);
    const g2 = slopeNormal(e3, e0, baseY, mBx, mBz, ry);
    pushTri(sink, e3[0], baseY, e3[1], e0[0], baseY, e0[1], mBx, ry, mBz, -g2[0], -g2[1], -g2[2], gr, gg, gb);
  }
  if (ridgeCapHex !== undefined) pushRidgeCap(sink, mBx, mBz, mAx, mAz, ry, ridgeCapHex);
}
