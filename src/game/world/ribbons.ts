import type { Vec2 } from "@/types/world";
import { colorRGB, pushQuad, type GeometrySink, type SinkResolver } from "../render/merge";
import { hashGrid } from "./geo";

export function pushFlatRibbon(
  sink: GeometrySink,
  points: readonly Vec2[],
  width: number,
  y: number,
  hex: number,
): void {
  pushFlatRibbonTo(points, width, y, hex, () => sink);
}

export function pushFlatRibbonTo(
  points: readonly Vec2[],
  width: number,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tintSeed = 0,
): void {
  if (points.length < 2 || width <= 0) return;
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  const normalsX: number[] = [];
  const normalsZ: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(points.length - 1, i + 1)]!;
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    normalsX.push(dz / len);
    normalsZ.push(-dx / len);
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const c = points[i + 1]!;
    const nax = normalsX[i]!;
    const naz = normalsZ[i]!;
    const ncx = normalsX[i + 1]!;
    const ncz = normalsZ[i + 1]!;
    const mx = (a[0] + c[0]) / 2;
    const mz = (a[1] + c[1]) / 2;
    const k = tintSeed === 0 ? 1 : 1 + (hashGrid(Math.floor(mx * 5 + tintSeed), Math.floor(mz * 5)) - 0.5) * 2 * 0.045;
    pushQuad(
      sinkFor(mx, mz),
      a[0] + nax * half, y, a[1] + naz * half,
      c[0] + ncx * half, y, c[1] + ncz * half,
      c[0] - ncx * half, y, c[1] - ncz * half,
      a[0] - nax * half, y, a[1] - naz * half,
      0, 1, 0,
      r * k, g * k, b * k,
    );
  }
}

export function pushWallStrip(
  sink: GeometrySink,
  points: readonly Vec2[],
  width: number,
  height: number,
  hex: number,
  baseY = 0,
): void {
  pushWallStripTo(points, width, height, hex, baseY, () => sink);
}

export function pushWallStripTo(
  points: readonly Vec2[],
  width: number,
  height: number,
  hex: number,
  baseY: number,
  sinkFor: SinkResolver,
): void {
  if (points.length < 2 || width <= 0 || height <= 0) return;
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  const topY = baseY + height;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const c = points[i + 1]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    const a1x = a[0] + nx * half;
    const a1z = a[1] + nz * half;
    const a2x = a[0] - nx * half;
    const a2z = a[1] - nz * half;
    const c1x = c[0] + nx * half;
    const c1z = c[1] + nz * half;
    const c2x = c[0] - nx * half;
    const c2z = c[1] - nz * half;
    const sink = sinkFor((a[0] + c[0]) / 2, (a[1] + c[1]) / 2);
    pushQuad(sink, a1x, baseY, a1z, c1x, baseY, c1z, c1x, topY, c1z, a1x, topY, a1z, nx, 0, nz, r, g, b);
    pushQuad(sink, c2x, baseY, c2z, a2x, baseY, a2z, a2x, topY, a2z, c2x, topY, c2z, -nx, 0, -nz, r, g, b);
    pushQuad(sink, a1x, topY, a1z, c1x, topY, c1z, c2x, topY, c2z, a2x, topY, a2z, 0, 1, 0, r, g, b);
  }
}
