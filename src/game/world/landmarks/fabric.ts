import * as THREE from "three";
import type { Vec2 } from "@/types/world";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { ensureCCW } from "../geo";
import { pushOrientedBox, pushPrism } from "./classical";

export interface FacadeEdge {
  index: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  length: number;
}

export function facadeEdges(ring: readonly Vec2[]): FacadeEdge[] {
  const source = ensureCCW(ring);
  const edges: FacadeEdge[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const a = source[i]!;
    const b = source[(i + 1) % source.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 0.001) continue;
    const tx = dx / length;
    const tz = dz / length;
    edges.push({
      index: i,
      ax: a[0],
      az: a[1],
      bx: b[0],
      bz: b[1],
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

export function longestEdge(edges: readonly FacadeEdge[]): FacadeEdge | undefined {
  return [...edges].sort((a, b) => b.length - a.length)[0];
}

export function nearestEdge(edges: readonly FacadeEdge[], x: number, z: number): FacadeEdge | undefined {
  const distance = (edge: FacadeEdge): number => {
    const px = x - edge.ax;
    const pz = z - edge.az;
    const t = Math.max(0, Math.min(edge.length, px * edge.tx + pz * edge.tz));
    const cx = edge.ax + edge.tx * t;
    const cz = edge.az + edge.tz * t;
    return Math.hypot(x - cx, z - cz);
  };
  return [...edges].sort((a, b) => distance(a) - distance(b))[0];
}

export function projectAlong(edge: FacadeEdge, x: number, z: number): number {
  return (x - edge.x) * edge.tx + (z - edge.z) * edge.tz;
}

export function facadePoint(edge: FacadeEdge, along: number, outward: number): Vec2 {
  return [edge.x + edge.tx * along + edge.nx * outward, edge.z + edge.tz * along + edge.nz * outward];
}

export function pushPanel(
  sink: GeometrySink,
  edge: FacadeEdge,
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
  const [lx, lz] = facadePoint(edge, along - width / 2, outward);
  const [rx, rz] = facadePoint(edge, along + width / 2, outward);
  const [r, g, b] = colorRGB(hex);
  pushQuad(sink, lx, y0, lz, rx, y0, rz, rx, y1, rz, lx, y1, lz, edge.nx, 0, edge.nz, r * tint, g * tint, b * tint);
}

export function pushFacadeBox(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  outward: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  cap = true,
): void {
  const [cx, cz] = facadePoint(edge, along, outward + depth / 2);
  pushOrientedBox(sink, cx, cz, edge.tx, edge.tz, width, depth, y0, y1, hex, cap);
}

export function pushOrientedSteps(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  depth: number,
  stepCount: number,
  baseY: number,
  topHeight: number,
  hex: number,
): void {
  const stepDepth = depth / stepCount;
  const drop = topHeight / stepCount;
  for (let step = 0; step < stepCount; step += 1) {
    const outward = stepDepth * (step + 0.5);
    const y1 = Math.max(0.07, topHeight - step * drop);
    pushFacadeBox(sink, edge, along, outward - stepDepth / 2, width + step * 0.14, stepDepth + 0.035, baseY - 0.22, baseY + y1, hex);
  }
}

function pushTriFacing(
  sink: GeometrySink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  nx: number,
  ny: number,
  nz: number,
  hex: number,
  tint = 1,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], nx, ny, nz, r * tint, g * tint, bl * tint);
  else pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], nx, ny, nz, r * tint, g * tint, bl * tint);
}

export function pushSashWindow(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  trimHex: number,
  glassHex: number,
): void {
  pushPanel(solid, edge, along, centerY, width + 0.24, height + 0.24, 0.045, trimHex, 0.98);
  pushPanel(glazing, edge, along, centerY, width, height, 0.078, glassHex, 0.94);
  pushPanel(solid, edge, along, centerY, 0.045, height, 0.102, trimHex, 1.02);
  for (const fraction of [-0.22, 0.16]) {
    pushPanel(solid, edge, along, centerY + height * fraction, width, 0.042, 0.104, trimHex, 1.02);
  }
  pushFacadeBox(solid, edge, along, 0.01, width + 0.32, 0.13, centerY - height / 2 - 0.16, centerY - height / 2 - 0.055, trimHex);
}

export function pushPunchedWindow(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  frameHex: number,
  glassHex: number,
): void {
  pushPanel(solid, edge, along, centerY, width + 0.22, height + 0.22, 0.038, frameHex, 0.76);
  pushPanel(glazing, edge, along, centerY, width, height, 0.078, glassHex, 0.93);
}

export function pushArchedWindow(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
  trimHex: number,
  glassHex: number,
): void {
  const radius = width / 2;
  const springY = baseY + rectangularHeight;
  pushPanel(solid, edge, along, baseY + rectangularHeight / 2, width + 0.3, rectangularHeight + 0.16, 0.042, trimHex, 0.97);
  pushPanel(glazing, edge, along, baseY + rectangularHeight / 2, width, rectangularHeight, 0.08, glassHex, 0.92);
  const segments = 7;
  for (const [scale, sink, hex, outward] of [
    [1.09, solid, trimHex, 0.048],
    [1, glazing, glassHex, 0.086],
  ] as const) {
    const cx = edge.x + edge.tx * along + edge.nx * outward;
    const cz = edge.z + edge.tz * along + edge.nz * outward;
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI;
      const a1 = ((segment + 1) / segments) * Math.PI;
      const p0x = cx + edge.tx * Math.cos(a0) * radius * scale;
      const p0z = cz + edge.tz * Math.cos(a0) * radius * scale;
      const p1x = cx + edge.tx * Math.cos(a1) * radius * scale;
      const p1z = cz + edge.tz * Math.cos(a1) * radius * scale;
      pushTriFacing(
        sink,
        [cx, springY, cz],
        [p0x, springY + Math.sin(a0) * radius * scale, p0z],
        [p1x, springY + Math.sin(a1) * radius * scale, p1z],
        edge.nx,
        0,
        edge.nz,
        hex,
        0.95,
      );
    }
  }
  for (const fraction of [-0.24, 0.24]) {
    pushPanel(solid, edge, along + width * fraction, baseY + rectangularHeight / 2, 0.046, rectangularHeight, 0.108, trimHex, 1.02);
  }
  pushPanel(solid, edge, along, baseY + rectangularHeight * 0.5, width, 0.046, 0.11, trimHex, 1.02);
  pushPanel(solid, edge, along, springY, 0.052, radius, 0.112, trimHex, 1.02);
  pushFacadeBox(solid, edge, along, 0.012, width + 0.36, 0.15, baseY - 0.15, baseY - 0.045, trimHex);
}

export function pushCorniceBand(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  hex: number,
  outward = 0.02,
): void {
  pushFacadeBox(sink, edge, along, outward, width, 0.22, baseY, baseY + 0.2, hex);
  pushFacadeBox(sink, edge, along, outward + 0.02, width + 0.34, 0.36, baseY + 0.18, baseY + 0.36, hex);
}

export function pushBalustrade(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  height: number,
  hex: number,
  outward = 0.04,
): void {
  pushFacadeBox(sink, edge, along, outward, width, 0.16, baseY, baseY + 0.12, hex);
  pushFacadeBox(sink, edge, along, outward, width + 0.1, 0.18, baseY + height - 0.12, baseY + height, hex);
  const posts = Math.max(2, Math.floor(width / 1.15) + 1);
  for (let index = 0; index < posts; index += 1) {
    const postAlong = along - width / 2 + (width / Math.max(1, posts - 1)) * index;
    pushFacadeBox(sink, edge, postAlong, outward, 0.13, 0.15, baseY + 0.1, baseY + height - 0.1, hex, false);
  }
}

export function pushGlassGrid(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  height: number,
  columns: number,
  rows: number,
  frameHex: number,
  glassHex: number,
  outward = 0.06,
): void {
  pushPanel(glazing, edge, along, baseY + height / 2, width, height, outward, glassHex, 0.9);
  pushPanel(solid, edge, along, baseY + 0.04, width + 0.22, 0.14, outward + 0.035, frameHex, 0.98);
  pushPanel(solid, edge, along, baseY + height - 0.04, width + 0.22, 0.14, outward + 0.035, frameHex, 0.98);
  for (let column = 0; column <= columns; column += 1) {
    const mullionAlong = along - width / 2 + (width / Math.max(1, columns)) * column;
    pushPanel(solid, edge, mullionAlong, baseY + height / 2, 0.075, height + 0.1, outward + 0.05, frameHex, 1);
  }
  for (let row = 1; row < rows; row += 1) {
    pushPanel(solid, edge, along, baseY + (height / rows) * row, width + 0.08, 0.075, outward + 0.05, frameHex, 1);
  }
}

export function pushOrientedPedimentFace(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  apexY: number,
  outward: number,
  hex: number,
): void {
  const [lx, lz] = facadePoint(edge, along - width / 2, outward);
  const [rx, rz] = facadePoint(edge, along + width / 2, outward);
  const [ax, az] = facadePoint(edge, along, outward);
  pushTriFacing(sink, [lx, baseY, lz], [rx, baseY, rz], [ax, apexY, az], edge.nx, 0, edge.nz, hex, 0.98);
}

export function pushSimpleColumn(
  sink: GeometrySink,
  x: number,
  z: number,
  y0: number,
  y1: number,
  radius: number,
  hex: number,
): void {
  pushPrism(sink, x, z, radius * 1.08, radius * 0.9, y0, y1, 8, hex, true, true);
}

export function pushPortico(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  depth: number,
  columnHeight: number,
  columns: number,
  trimHex: number,
  roofHex: number,
  glassHex: number,
): void {
  pushPanel(glazing, edge, along, baseY + 1.45, width * 0.3, 2.35, 0.06, glassHex, 0.9);
  pushPanel(solid, edge, along, baseY + 1.45, 0.07, 2.35, 0.1, trimHex, 1.0);
  pushFacadeBox(solid, edge, along, 0.04, width, depth, baseY + columnHeight, baseY + columnHeight + 0.34, trimHex);
  pushFacadeBox(solid, edge, along, 0.04, width + 0.32, depth + 0.2, baseY + columnHeight + 0.31, baseY + columnHeight + 0.5, roofHex);
  const spacing = columns > 1 ? width * 0.72 / (columns - 1) : 0;
  for (let i = 0; i < columns; i += 1) {
    const columnAlong = along - width * 0.36 + spacing * i;
    const [x, z] = facadePoint(edge, columnAlong, depth * 0.78);
    pushSimpleColumn(solid, x, z, baseY + 0.18, baseY + columnHeight, 0.16, trimHex);
  }
  pushOrientedPedimentFace(solid, edge, along, width + 0.28, baseY + columnHeight + 0.5, baseY + columnHeight + 1.55, depth + 0.08, trimHex);
}

export function finishFabricLandmark(
  group: THREE.Group,
  name: string,
  position: readonly [number, number],
  solid: GeometrySink,
  glazing: GeometrySink,
  materials: WorldMaterials,
  features: Record<string, number | boolean | string>,
  evidenceSources: readonly string[],
  evidenceQuality = "curated-public-evidence-inferred-dimensions",
): void {
  const landmark = new THREE.Group();
  landmark.name = name;
  if (solid.triangleCount > 0) {
    const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
    body.name = `${name}-body`;
    body.castShadow = true;
    body.receiveShadow = true;
    landmark.add(body);
  }
  if (glazing.triangleCount > 0) {
    const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
    glass.name = `${name}-glass`;
    glass.castShadow = false;
    glass.receiveShadow = true;
    landmark.add(glass);
  }
  landmark.userData.features = features;
  landmark.userData.evidenceQuality = evidenceQuality;
  landmark.userData.evidenceSources = [...evidenceSources];
  landmark.userData.triangleBudget = {
    solid: solid.triangleCount,
    glazing: glazing.triangleCount,
    total: solid.triangleCount + glazing.triangleCount,
  };
  landmark.position.set(position[0], 0, position[1]);
  group.add(landmark);
}
