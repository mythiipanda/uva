import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK_DARK, COLUMN_WHITE, CONCRETE, GLASS, ROOF_DARK, STONE, TRIM_WHITE, WOOD_AREA } from "../materials/palette";
import { colorRGB, pushQuad, type GeometrySink } from "../render/merge";
import { hashString, majorAxis, mulberry32, pointInPolygon, signedArea } from "./geo";

export type ArchitectureDetailStyle = "classical" | "residential" | "ribbon" | "sparse";

export interface ArchitectureDetailOptions {
  skipEntrance?: boolean;
  skipRoofline?: boolean;
  forceStyle?: ArchitectureDetailStyle;
  frontEdgeIndex?: number;
}

export interface ArchitectureDetailSummary {
  style: ArchitectureDetailStyle | null;
  windows: number;
  entrances: number;
  chimneys: number;
  roofVents: number;
  rooftopMassing: number;
  roofEquipment: number;
  frontEdgeIndex: number | null;
}

interface FacadeEdge {
  index: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  mx: number;
  mz: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  length: number;
}

const GLASS_PALETTE = [0x213442, 0x263d4b, 0x1d303c, 0x304650] as const;
const DOOR_DARK = 0x252a30;
const CORNICE_SHADOW = 0x6f3e31;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function collectFacadeEdges(ring: readonly Vec2[]): FacadeEdge[] {
  const edges: FacadeEdge[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;
    const ux = dx / length;
    const uz = dz / length;
    edges.push({
      index: i,
      ax: a[0],
      az: a[1],
      bx: b[0],
      bz: b[1],
      mx: (a[0] + b[0]) / 2,
      mz: (a[1] + b[1]) / 2,
      ux,
      uz,
      nx: uz,
      nz: -ux,
      length,
    });
  }
  return edges;
}

function pushQuadFacing(
  sink: GeometrySink,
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

function facadePoint(edge: FacadeEdge, along: number, outward: number): [number, number] {
  return [edge.mx + edge.ux * along + edge.nx * outward, edge.mz + edge.uz * along + edge.nz * outward];
}

function pushFacadePanel(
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
  const [cx, cz] = facadePoint(edge, along, outward);
  const halfW = width / 2;
  const lx = cx - edge.ux * halfW;
  const lz = cz - edge.uz * halfW;
  const rx = cx + edge.ux * halfW;
  const rz = cz + edge.uz * halfW;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  pushQuadFacing(sink, lx, y0, lz, rx, y0, rz, rx, y1, rz, lx, y1, lz, edge.nx, 0, edge.nz, hex, tint);
}

function pushOrientedBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  tint = 1,
): void {
  const uxh = (ux * width) / 2;
  const uzh = (uz * width) / 2;
  const nxh = (nx * depth) / 2;
  const nzh = (nz * depth) / 2;
  const p = (su: number, sn: number, y: number): [number, number, number] => [
    cx + uxh * su + nxh * sn,
    y,
    cz + uzh * su + nzh * sn,
  ];
  const face = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    ox: number,
    oy: number,
    oz: number,
  ) => pushQuadFacing(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], ox, oy, oz, hex, tint);

  face(p(-1, 1, y0), p(1, 1, y0), p(1, 1, y1), p(-1, 1, y1), nx, 0, nz);
  face(p(1, -1, y0), p(-1, -1, y0), p(-1, -1, y1), p(1, -1, y1), -nx, 0, -nz);
  face(p(1, 1, y0), p(1, -1, y0), p(1, -1, y1), p(1, 1, y1), ux, 0, uz);
  face(p(-1, -1, y0), p(-1, 1, y0), p(-1, 1, y1), p(-1, -1, y1), -ux, 0, -uz);
  face(p(-1, -1, y1), p(1, -1, y1), p(1, 1, y1), p(-1, 1, y1), 0, 1, 0);
}

function pushFacadeBox(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  width: number,
  depth: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const [cx, cz] = facadePoint(edge, along, outward + depth / 2);
  pushOrientedBox(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, width, depth, y0, y1, hex, tint);
}

function pushHorizontalOrientedQuad(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  width: number,
  depth: number,
  y: number,
  hex: number,
  tint = 1,
): void {
  const uxh = (ux * width) / 2;
  const uzh = (uz * width) / 2;
  const nxh = (nx * depth) / 2;
  const nzh = (nz * depth) / 2;
  pushQuadFacing(
    sink,
    cx - uxh - nxh, y, cz - uzh - nzh,
    cx + uxh - nxh, y, cz + uzh - nzh,
    cx + uxh + nxh, y, cz + uzh + nzh,
    cx - uxh + nxh, y, cz - uzh + nzh,
    0, 1, 0,
    hex,
    tint,
  );
}

function pushFacadeSteps(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  steps: number,
  hex: number,
): void {
  const rise = 0.15;
  const treadDepth = 0.42;
  for (let layer = 1; layer <= steps; layer += 1) {
    const inner = (steps - layer) * treadDepth;
    const outer = inner + treadDepth;
    const y = layer * rise;
    const stepWidth = width + (steps - layer) * 0.14;
    const [cx, cz] = facadePoint(edge, along, (inner + outer) / 2);
    pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, stepWidth, outer - inner, y, hex, 1.02 - layer * 0.025);
    const [rx, rz] = facadePoint(edge, along, outer);
    const halfW = stepWidth / 2;
    const lx = rx - edge.ux * halfW;
    const lz = rz - edge.uz * halfW;
    const rrX = rx + edge.ux * halfW;
    const rrZ = rz + edge.uz * halfW;
    pushQuadFacing(sink, lx, (layer - 1) * rise, lz, rrX, (layer - 1) * rise, rrZ, rrX, y, rrZ, lx, y, lz, edge.nx, 0, edge.nz, hex, 0.94);
  }
}

function pushFacadeSill(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  width: number,
  hex: number,
): void {
  const height = 0.1;
  const depth = 0.16;
  const [cx, cz] = facadePoint(edge, along, depth / 2);
  pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, width, depth, y0 + height, hex, 1.04);
  pushFacadePanel(sink, edge, along, y0 + height / 2, width, height, depth, hex, 0.95);
}

function pushPerimeterBand(
  sink: GeometrySink,
  ring: readonly Vec2[],
  y0: number,
  y1: number,
  hex: number,
  outset: number,
  tint = 1,
): void {
  for (const edge of collectFacadeEdges(ring)) {
    if (edge.length < 1.4) continue;
    const ax = edge.ax + edge.nx * outset;
    const az = edge.az + edge.nz * outset;
    const bx = edge.bx + edge.nx * outset;
    const bz = edge.bz + edge.nz * outset;
    pushQuadFacing(sink, ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az, edge.nx, 0, edge.nz, hex, tint);
  }
}

function pushPerimeterCoping(
  sink: GeometrySink,
  ring: readonly Vec2[],
  y: number,
  hex: number,
  outset: number,
  depth: number,
  tint = 1,
): void {
  for (const edge of collectFacadeEdges(ring)) {
    if (edge.length < 1.4) continue;
    const [cx, cz] = facadePoint(edge, 0, outset);
    pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, edge.length + 0.1, depth, y, hex, tint);
  }
}

function chooseStyle(building: WorldBuilding, area: number): ArchitectureDetailStyle | null {
  if (building.kind === "athletics" && building.roof === "custom") return null;
  if (building.kind === "parking") return "sparse";
  if (building.material === "glass" || building.kind === "commercial") return "ribbon";
  if (
    building.kind === "academic" ||
    building.kind === "religious" ||
    building.kind === "landmark" ||
    building.material === "white"
  ) {
    return "classical";
  }
  if (building.kind === "medical" || building.kind === "athletics") return building.material === "concrete" ? "ribbon" : "sparse";
  if (building.kind === "residential" || building.material === "brick") return "residential";
  if (building.material === "concrete") return area > 80 ? "ribbon" : "sparse";
  if (area >= 42 && building.height >= 5.2) return "sparse";
  return null;
}

function windowSpec(style: ArchitectureDetailStyle): {
  spacing: number;
  width: number;
  height: number;
  minEdge: number;
  edgeLimit: number;
  maxPerEdge: number;
  skipChance: number;
} {
  switch (style) {
    case "classical":
      return { spacing: 2.65, width: 1.02, height: 1.66, minEdge: 4.2, edgeLimit: 99, maxPerEdge: 12, skipChance: 0 };
    case "residential":
      return { spacing: 3.05, width: 0.86, height: 1.24, minEdge: 4.4, edgeLimit: 3, maxPerEdge: 4, skipChance: 0.06 };
    case "ribbon":
      return { spacing: 2.85, width: 2.12, height: 1.34, minEdge: 5, edgeLimit: 4, maxPerEdge: 10, skipChance: 0 };
    case "sparse":
      return { spacing: 3.8, width: 0.78, height: 1.08, minEdge: 4.8, edgeLimit: 2, maxPerEdge: 3, skipChance: 0.16 };
  }
}

function windowBudget(style: ArchitectureDetailStyle, area: number): number {
  switch (style) {
    case "classical":
      return clamp(Math.round(area / 42), 8, 36);
    case "residential":
      return clamp(Math.round(area / 38), 2, 5);
    case "ribbon":
      return clamp(Math.round(area / 55), 6, 28);
    case "sparse":
      return clamp(Math.round(area / 70), 2, 5);
  }
}

function glassHex(rng: () => number): { hex: number; tint: number } {
  const hex = GLASS_PALETTE[Math.floor(rng() * GLASS_PALETTE.length)]!;
  return { hex, tint: 0.9 + rng() * 0.22 };
}

function pushWindow(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  style: ArchitectureDetailStyle,
  rng: () => number,
): void {
  const glass = glassHex(rng);
  if (style === "sparse" || style === "ribbon") {
    pushFacadePanel(glazing, edge, along, centerY, width, height, 0.046, glass.hex, glass.tint);
    if (style === "ribbon") {
      pushFacadePanel(solid, edge, along, centerY + height / 2 + 0.08, width + 0.2, 0.08, 0.038, CONCRETE, 0.86);
    }
    return;
  }

  const trimTint = 0.94 + rng() * 0.08;
  pushFacadePanel(solid, edge, along, centerY, width + 0.18, height + 0.18, 0.032, COLUMN_WHITE, trimTint);
  pushFacadePanel(glazing, edge, along, centerY, width, height, 0.052, glass.hex, glass.tint);

  if (style === "classical") {
    pushFacadeSill(solid, edge, along, centerY - height / 2 - 0.14, width + 0.34, STONE);
    pushFacadePanel(solid, edge, along, centerY, 0.045, height, 0.064, COLUMN_WHITE, trimTint);
    pushFacadePanel(solid, edge, along, centerY, width, 0.045, 0.064, COLUMN_WHITE, trimTint);
  } else {
    pushFacadePanel(solid, edge, along, centerY - height / 2 - 0.065, width + 0.25, 0.09, 0.05, TRIM_WHITE, 0.95);
    pushFacadePanel(solid, edge, along, centerY, 0.042, height, 0.062, TRIM_WHITE, trimTint);
  }
}

function entranceSpec(style: ArchitectureDetailStyle): { width: number; height: number; steps: number } {
  if (style === "classical") return { width: 1.72, height: 2.52, steps: 3 };
  if (style === "ribbon") return { width: 1.9, height: 2.35, steps: 2 };
  return { width: 1.08, height: 2.08, steps: 2 };
}

function pushEntrance(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  style: ArchitectureDetailStyle,
  rng: () => number,
): { along: number; width: number } {
  const spec = entranceSpec(style);
  const along = style === "classical" || style === "ribbon" ? 0 : (rng() - 0.5) * Math.min(1.8, edge.length * 0.2);
  const centerY = spec.height / 2 + 0.03;
  const trim = style === "sparse" ? CONCRETE : COLUMN_WHITE;

  if (style !== "sparse") {
    pushFacadePanel(solid, edge, along, centerY + 0.06, spec.width + 0.3, spec.height + 0.22, 0.035, trim, 0.98);
  }
  pushFacadePanel(solid, edge, along, centerY, spec.width, spec.height, 0.058, style === "residential" ? WOOD_AREA : DOOR_DARK, 0.9);

  if (style === "classical") {
    pushFacadePanel(glazing, edge, along, spec.height + 0.34, spec.width * 0.72, 0.42, 0.06, GLASS, 0.62);
    pushFacadeBox(solid, edge, along, spec.height + 0.2, spec.height + 0.42, spec.width + 0.82, 0.52, 0.01, COLUMN_WHITE, 1);
    pushFacadeBox(solid, edge, along - spec.width / 2 - 0.19, 0.02, spec.height + 0.2, 0.16, 0.13, 0.015, COLUMN_WHITE, 0.98);
    pushFacadeBox(solid, edge, along + spec.width / 2 + 0.19, 0.02, spec.height + 0.2, 0.16, 0.13, 0.015, COLUMN_WHITE, 0.98);
  } else if (style === "residential") {
    pushFacadePanel(solid, edge, along, spec.height + 0.11, spec.width + 0.42, 0.16, 0.048, TRIM_WHITE, 0.96);
  } else if (style === "ribbon") {
    pushFacadePanel(glazing, edge, along, spec.height + 0.32, spec.width + 0.5, 0.44, 0.052, GLASS, 0.72);
  }

  pushFacadeSteps(solid, edge, along, spec.width + (style === "classical" ? 1.15 : 0.72), spec.steps, STONE);
  return { along, width: spec.width };
}

function floorCountFor(building: WorldBuilding, height: number, style: ArchitectureDetailStyle): number {
  const inferred = building.levels ?? Math.round((height - 0.8) / 3.3);
  const cap = style === "ribbon" ? 7 : style === "classical" ? 5 : 3;
  return clamp(inferred, 1, cap);
}

function pushWindows(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  edges: readonly FacadeEdge[],
  height: number,
  style: ArchitectureDetailStyle,
  area: number,
  primary: FacadeEdge | undefined,
  entrance: { along: number; width: number } | null,
  rng: () => number,
): number {
  const spec = windowSpec(style);
  const floors = floorCountFor(building, height, style);
  const floorPitch = clamp((height - 1.1) / floors, 2.65, 3.35);
  const ranked = new Map<number, number>();
  [...edges].sort((a, b) => b.length - a.length).forEach((edge, rank) => ranked.set(edge.index, rank));
  const layouts = new Map<number, { bays: number; first: number }>();
  for (const edge of edges) {
    if (edge.length < spec.minEdge || (ranked.get(edge.index) ?? 99) >= spec.edgeLimit) continue;
    const endInset = Math.min(style === "classical" ? 1.25 : 0.9, edge.length * 0.17);
    const usable = edge.length - endInset * 2;
    if (usable < spec.width + 0.35) continue;
    const bays = clamp(Math.floor((usable - spec.width) / spec.spacing) + 1, 1, spec.maxPerEdge);
    layouts.set(edge.index, { bays, first: -((bays - 1) * spec.spacing) / 2 });
  }

  let remaining = windowBudget(style, area);
  let count = 0;
  for (let floor = 0; floor < floors && remaining > 0; floor += 1) {
    let centerY = 1.76 + floor * floorPitch + (style === "classical" ? 0.16 : 0);
    centerY = Math.min(centerY, height - 0.76 - spec.height / 2);
    if (centerY - spec.height / 2 < 0.82) continue;
    for (const edge of edges) {
      const layout = layouts.get(edge.index);
      if (!layout) continue;
      for (let bay = 0; bay < layout.bays && remaining > 0; bay += 1) {
        const along = layout.first + bay * spec.spacing;
        if (rng() < spec.skipChance) continue;
        if (
          floor === 0 &&
          primary &&
          entrance &&
          edge.index === primary.index &&
          Math.abs(along - entrance.along) < entrance.width / 2 + spec.width / 2 + 0.46
        ) {
          continue;
        }
        pushWindow(solid, glazing, edge, along, centerY, spec.width, spec.height, style, rng);
        count += 1;
        remaining -= 1;
      }
    }
  }
  return count;
}

function pushRoofline(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  style: ArchitectureDetailStyle,
): void {
  const decorative = style === "classical" || style === "residential";
  if (decorative && height > 3.4) {
    if (style === "classical") {
      pushPerimeterBand(solid, ring, height - 0.64, height - 0.5, building.material === "white" ? STONE : CORNICE_SHADOW, 0.045, 0.92);
    }
    pushPerimeterBand(solid, ring, height - 0.25, height + 0.015, COLUMN_WHITE, 0.105, 0.98);
    if (style === "classical") pushPerimeterBand(solid, ring, height - 0.05, height + 0.07, ROOF_DARK, 0.13, 0.82);
  }
  if (building.roof === "flat" && height > 3.2) {
    const parapet = building.material === "brick" || building.kind === "landmark" ? BRICK_DARK : CONCRETE;
    pushPerimeterBand(solid, ring, height + 0.01, height + 0.42, parapet, 0.025, 0.9);
    if (decorative) pushPerimeterBand(solid, ring, height + 0.42, height + 0.55, COLUMN_WHITE, 0.095, 0.96);
    const coping = decorative ? COLUMN_WHITE : building.material === "brick" ? BRICK_DARK : STONE;
    pushPerimeterCoping(solid, ring, decorative ? height + 0.565 : height + 0.435, coping, 0.045, 0.28, decorative ? 0.98 : 0.9);
  }
}

function pushRooftopMassing(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  area: number,
  rng: () => number,
): number {
  if (building.roof !== "flat" || area < 320 || height < 5.4) return 0;
  if (
    building.kind === "parking" ||
    building.kind === "athletics" ||
    building.kind === "service" ||
    building.kind === "landmark"
  ) {
    return 0;
  }
  if (area < 800 && rng() < 0.65) return 0;

  const axis = majorAxis(ring);
  const width = clamp(axis.halfLength * (0.15 + rng() * 0.07), 2.2, 4.8);
  const depth = clamp(axis.halfWidth * (0.34 + rng() * 0.12), 1.7, 3.8);
  const massHeight = clamp(height * (0.15 + rng() * 0.06), 1.45, 2.45);
  const hex = building.material === "brick" ? BRICK_DARK : building.material === "white" ? TRIM_WHITE : CONCRETE;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const alongRange = axis.halfLength * (attempt === 0 ? 0.24 : 0.52);
    const sideRange = axis.halfWidth * (attempt === 0 ? 0.18 : 0.36);
    const along = (rng() - 0.5) * alongRange;
    const side = (rng() - 0.5) * sideRange;
    const px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
    const pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
    if (!pointInPolygon(px, pz, ring)) continue;
    const y0 = height + 0.035;
    const y1 = y0 + massHeight;
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width, depth, y0, y1, hex, 0.9);
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width + 0.18, depth + 0.18, y1, y1 + 0.09, ROOF_DARK, 0.86);
    return 1;
  }
  return 0;
}

function pushRoofVents(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  halfWidth: number,
  area: number,
  hasChimney: boolean,
  rng: () => number,
): number {
  if (area < 38 || height < 3.4) return 0;
  if (building.kind === "parking" || building.kind === "athletics" || building.kind === "landmark") return 0;
  const pitched = building.roof === "hipped" || building.roof === "gabled" || building.roof === "custom";
  if (!pitched && building.roof !== "flat") return 0;

  let target = 0;
  if (building.roof === "flat") {
    if (rng() < (area > 180 ? 0.28 : 0.18)) target = 1;
    if (area > 320 && rng() < 0.12) target += 1;
  } else if (!hasChimney && area > 48 && rng() < 0.12) {
    target = 1;
  }
  if (target === 0) return 0;

  const axis = majorAxis(ring);
  const rise = Math.min(halfWidth * 0.42, height * 0.45, 5.5);
  let placed = 0;
  for (let i = 0; i < target; i += 1) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const along = (rng() - 0.5) * axis.halfLength * (attempt === 0 ? 0.38 : 0.62);
      const size = 0.24 + rng() * 0.14;
      let px: number;
      let pz: number;
      let y0: number;
      let y1: number;
      if (building.roof === "flat") {
        const side = (rng() - 0.5) * axis.halfWidth * (attempt === 0 ? 0.32 : 0.52);
        px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
        pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
        y0 = height + 0.04;
        y1 = height + 0.48 + rng() * 0.22;
      } else {
        const sideMagnitude = axis.halfWidth * (0.12 + rng() * 0.14);
        const side = (rng() < 0.5 ? -1 : 1) * sideMagnitude;
        px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
        pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
        const slopeFraction = clamp(1 - Math.abs(side) / Math.max(axis.halfWidth, 0.1), 0.35, 0.92);
        const roofY = height + rise * slopeFraction;
        y0 = roofY - 0.03;
        y1 = roofY + 0.36 + rng() * 0.18;
      }
      if (!pointInPolygon(px, pz, ring)) continue;
      pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, size, size, y0, y1, ROOF_DARK, 0.82);
      pushHorizontalOrientedQuad(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, size * 1.45, size * 1.45, y1 + 0.025, STONE, 0.88);
      placed += 1;
      break;
    }
  }
  return placed;
}

function pushRoofEquipment(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  area: number,
  rng: () => number,
): number {
  const eligible =
    building.material === "concrete" ||
    building.material === "glass" ||
    building.kind === "commercial" ||
    building.kind === "parking" ||
    building.kind === "academic" ||
    building.kind === "medical" ||
    building.kind === "service";
  if (!eligible || building.roof !== "flat" || area < 180 || height < 5) return 0;
  const axis = majorAxis(ring);
  const count = area > 700 ? 2 : 1;
  let placed = 0;
  for (let i = 0; i < count; i += 1) {
    const along = (rng() - 0.5) * axis.halfLength * 0.58;
    const side = (rng() - 0.5) * axis.halfWidth * 0.42;
    const px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
    const pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
    if (!pointInPolygon(px, pz, ring)) continue;
    const width = 1.55 + rng() * 1.25;
    const depth = 1.15 + rng() * 0.9;
    const unitH = 0.75 + rng() * 0.65;
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width, depth, height + 0.04, height + 0.04 + unitH, CONCRETE, 0.72);
    pushHorizontalOrientedQuad(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width * 0.72, depth * 0.72, height + 0.08 + unitH, ROOF_DARK, 0.9);
    placed += 1;
  }
  return placed;
}

function pushChimney(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  halfWidth: number,
  area: number,
  rng: () => number,
): number {
  const pitched = building.roof === "hipped" || building.roof === "gabled" || building.roof === "custom";
  if (!pitched || building.material !== "brick" || area < 55 || height < 4.2) return 0;
  if (rng() < (building.kind === "residential" ? 0.84 : 0.86)) return 0;
  const axis = majorAxis(ring);
  const rise = Math.min(halfWidth * 0.42, height * 0.45, 5.5);
  const sign = rng() < 0.5 ? -1 : 1;
  for (const factor of [0.28 * sign, -0.28 * sign, 0]) {
    const px = axis.center[0] + axis.dirX * axis.halfLength * factor + -axis.dirZ * axis.halfWidth * 0.16;
    const pz = axis.center[1] + axis.dirZ * axis.halfLength * factor + axis.dirX * axis.halfWidth * 0.16;
    if (!pointInPolygon(px, pz, ring)) continue;
    const y0 = height + rise * 0.18;
    const y1 = height + rise + 0.92;
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, 0.68, 0.68, y0, y1, BRICK_DARK, 0.94);
    pushHorizontalOrientedQuad(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, 0.86, 0.86, y1 + 0.03, STONE, 0.95);
    return 1;
  }
  return 0;
}

function approximateHalfWidth(ring: readonly Vec2[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

export function pushBuildingArchitecture(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  options: ArchitectureDetailOptions = {},
): ArchitectureDetailSummary {
  const summary: ArchitectureDetailSummary = { style: null, windows: 0, entrances: 0, chimneys: 0, roofVents: 0, rooftopMassing: 0, roofEquipment: 0, frontEdgeIndex: null };
  if (ring.length < 3 || height < 2.7) return summary;
  const area = Math.abs(signedArea(ring));
  const halfWidth = approximateHalfWidth(ring);
  if (area < 24 || halfWidth < 2.1) return summary;

  const style = options.forceStyle ?? chooseStyle(building, area);
  if (!style) return summary;
  summary.style = style;

  const rng = mulberry32(hashString(`${building.id}:architecture`));
  const edges = collectFacadeEdges(ring);
  if (edges.length === 0) return summary;
  const longest = edges.reduce((best, edge) => (edge.length > (best?.length ?? -1) ? edge : best), undefined as FacadeEdge | undefined);
  const preferred = options.frontEdgeIndex === undefined ? undefined : edges.find((edge) => edge.index === options.frontEdgeIndex);
  const primary = preferred ?? longest;
  summary.frontEdgeIndex = primary?.index ?? null;

  let entrance: { along: number; width: number } | null = null;
  if (!options.skipEntrance && primary && primary.length > 5.2 && style !== "sparse" && building.kind !== "parking") {
    entrance = pushEntrance(solid, glazing, primary, style, rng);
    summary.entrances = 1;
  }

  summary.windows = pushWindows(solid, glazing, building, edges, height, style, area, primary, entrance, rng);
  if (!options.skipRoofline) {
    pushRoofline(solid, ring, building, height, style);
    summary.rooftopMassing = pushRooftopMassing(solid, ring, building, height, area, rng);
    summary.roofEquipment = pushRoofEquipment(solid, ring, building, height, area, rng);
    summary.chimneys = pushChimney(solid, ring, building, height, halfWidth, area, rng);
    summary.roofVents = pushRoofVents(solid, ring, building, height, halfWidth, area, summary.chimneys > 0, rng);
  }
  return summary;
}

export function pushLocalClassicalWindow(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  centerY: number,
  width: number,
  height: number,
  seed: number,
): void {
  const edge: FacadeEdge = {
    index: 0,
    ax: cx - ux,
    az: cz - uz,
    bx: cx + ux,
    bz: cz + uz,
    mx: cx,
    mz: cz,
    ux,
    uz,
    nx,
    nz,
    length: 2,
  };
  const rng = mulberry32(seed);
  pushWindow(sink, sink, edge, 0, centerY, width, height, "classical", rng);
}
