import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { ARCHITECTURE_SOURCE_MANUAL, ARCHITECTURE_SOURCE_TYPOLOGY } from "@/types/world";
import { BRICK_DARK, COLUMN_WHITE, CONCRETE, GLASS, STONE, TRIM_WHITE } from "../../materials/palette";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import type { ChunkBuilder } from "../chunks";
import { ensureCCW, polygonCentroid } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";

export const OHILL_DINING_ID = "w44528179";
export const GOOCH_DILLARD_IDS = ["w44528238", "w44528276"] as const;
export const HEREFORD_HOUSE_IDS = ["w44528599", "w44528550", "w44528260", "w44528647", "w44528700", "w44528594"] as const;
export const RUNK_DINING_ID = "w44528590";
export const OHILL_MASSING_IDS = new Set<string>([OHILL_DINING_ID, ...GOOCH_DILLARD_IDS, ...HEREFORD_HOUSE_IDS, RUNK_DINING_ID]);

const OHILL_RETAINING_LINE_IDS = new Set([
  "w737411426",
  "w737411427",
  "w737411428",
  "w765540080",
  "w765540081",
  "w765540082",
  "w765540083",
  "w765540084",
  "w765540085",
  "w765545422",
]);
export const OHILL_RETAINING_WALL_HEIGHT = 1.45;
const HEREFORD_GRAND_STAIR_IDS = new Set(["w1537713589", "w1537713591", "w1537713593", "w1537713594"]);

export function isOHillRetainingLine(id: string): boolean {
  return OHILL_RETAINING_LINE_IDS.has(id);
}

export interface OHillDetailSummary {
  triangles: number;
  diningWindowBays: number;
  roofMonitor: boolean;
  runkCurtainPanels: number;
  balconyCount: number;
  terrainContactEdges: number;
  retainingWallSegments: number;
  stairTreads: number;
  grandStairSegments: number;
  entranceEmphases: number;
}

interface Frame {
  ux: number;
  uz: number;
  nx: number;
  nz: number;
}

function frameFor(a: Vec2, b: Vec2, preferSouth = false): Frame {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz) || 1;
  const ux = dx / length;
  const uz = dz / length;
  let nx = uz;
  let nz = -ux;
  if (preferSouth && nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  return { ux, uz, nx, nz };
}

function pushBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  tint = 1,
): void {
  const [r, g, b] = colorRGB(hex);
  const uxh = frame.ux * width / 2;
  const uzh = frame.uz * width / 2;
  const nxh = frame.nx * depth / 2;
  const nzh = frame.nz * depth / 2;
  const p = (su: number, sn: number, y: number): [number, number, number] => [
    cx + uxh * su + nxh * sn,
    y,
    cz + uzh * su + nzh * sn,
  ];
  const face = (
    a: [number, number, number],
    b2: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    shade = 1,
  ) => pushQuad(sink, a[0], a[1], a[2], b2[0], b2[1], b2[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, r * tint * shade, g * tint * shade, b * tint * shade);
  face(p(-1, 1, y0), p(1, 1, y0), p(1, 1, y1), p(-1, 1, y1), frame.nx, 0, frame.nz);
  face(p(1, -1, y0), p(-1, -1, y0), p(-1, -1, y1), p(1, -1, y1), -frame.nx, 0, -frame.nz);
  face(p(1, 1, y0), p(1, -1, y0), p(1, -1, y1), p(1, 1, y1), frame.ux, 0, frame.uz, 0.92);
  face(p(-1, -1, y0), p(-1, 1, y0), p(-1, 1, y1), p(-1, -1, y1), -frame.ux, 0, -frame.uz, 0.92);
  face(p(-1, -1, y1), p(1, -1, y1), p(1, 1, y1), p(-1, 1, y1), 0, 1, 0, 1.03);
}

function pushVerticalPanel(
  sink: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  width: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const x = cx + frame.nx * outward;
  const z = cz + frame.nz * outward;
  const uxh = frame.ux * width / 2;
  const uzh = frame.uz * width / 2;
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    x - uxh, y0, z - uzh,
    x + uxh, y0, z + uzh,
    x + uxh, y1, z + uzh,
    x - uxh, y1, z - uzh,
    frame.nx, 0, frame.nz,
    r * tint, g * tint, b * tint,
  );
}

function pushHorizontalPanel(
  sink: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  width: number,
  depth: number,
  y: number,
  hex: number,
  tint = 1,
): void {
  const uxh = frame.ux * width / 2;
  const uzh = frame.uz * width / 2;
  const nxh = frame.nx * depth / 2;
  const nzh = frame.nz * depth / 2;
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    cx - uxh - nxh, y, cz - uzh - nzh,
    cx + uxh - nxh, y, cz + uzh - nzh,
    cx + uxh + nxh, y, cz + uzh + nzh,
    cx - uxh + nxh, y, cz - uzh + nzh,
    0, 1, 0,
    r * tint, g * tint, b * tint,
  );
}

function pushFramedWindow(
  solid: GeometrySink,
  glazing: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  centerY: number,
  width: number,
  height: number,
): void {
  pushVerticalPanel(solid, cx, cz, frame, width, centerY - height / 2, centerY + height / 2, 0.075, COLUMN_WHITE, 1.02);
  pushVerticalPanel(glazing, cx, cz, frame, width - 0.34, centerY - height / 2 + 0.18, centerY + height / 2 - 0.18, 0.105, GLASS, 0.82);
  for (const offset of [-0.22, 0, 0.22]) {
    pushVerticalPanel(solid, cx + frame.ux * offset * width, cz + frame.uz * offset * width, frame, 0.075, centerY - height / 2 + 0.12, centerY + height / 2 - 0.12, 0.13, COLUMN_WHITE, 1.05);
  }
  for (const y of [centerY - height * 0.16, centerY + height * 0.17]) {
    pushVerticalPanel(solid, cx, cz, frame, width - 0.16, y - 0.04, y + 0.04, 0.132, COLUMN_WHITE, 1.05);
  }
}

function pointOnLine(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function facadeCenter(a: Vec2, b: Vec2, frame: Frame, along: number): Vec2 {
  const mid = pointOnLine(a, b, 0.5);
  return [mid[0] + frame.ux * along, mid[1] + frame.uz * along];
}

function pushOHillDining(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  terrain: TerrainSampler,
  summary: OHillDetailSummary,
): void {
  const pad = measureTerrainPad(terrain, building.footprint);
  const base = pad.base;
  const sinkAt = (x: number, z: number, slot: "solid" | "window") => chunks.sinkFor(x, z, slot);
  const a: Vec2 = [-1047.0, 116.9];
  const b: Vec2 = [-989.5, 96.2];
  const frame = frameFor(a, b, true);
  const solid = (x: number, z: number) => sinkAt(x, z, "solid");
  const glazing = (x: number, z: number) => sinkAt(x, z, "window");
  for (let i = 0; i < 10; i += 1) {
    const along = -26.1 + i * 5.8;
    const [cx, cz] = facadeCenter(a, b, frame, along);
    pushFramedWindow(solid(cx, cz), glazing(cx, cz), cx, cz, frame, base + 7.0, 3.25, 4.15);
    summary.triangles += 14;
    summary.diningWindowBays += 1;
    if (i > 1 && i < 9) {
      pushVerticalPanel(glazing(cx, cz), cx, cz, frame, 3.05, base + 0.72, base + 3.05, 0.11, GLASS, 0.72);
      pushVerticalPanel(solid(cx, cz), cx, cz, frame, 0.08, base + 0.62, base + 3.15, 0.14, COLUMN_WHITE, 1.03);
      pushVerticalPanel(solid(cx, cz), cx, cz, frame, 3.18, base + 3.02, base + 3.16, 0.14, COLUMN_WHITE, 1.03);
      summary.triangles += 6;
    }
  }
  const mid = facadeCenter(a, b, frame, 0);
  pushVerticalPanel(solid(mid[0], mid[1]), mid[0], mid[1], frame, 59.5, base + 9.32, base + 9.76, 0.09, COLUMN_WHITE, 0.98);
  pushBox(solid(mid[0], mid[1]), mid[0] + frame.nx * 0.85, mid[1] + frame.nz * 0.85, frame, 12.5, 1.7, base + 3.28, base + 3.52, COLUMN_WHITE, 0.96);
  summary.triangles += 12;
  const axis = frameFor([-1054, 105], [-994, 85], true);
  const monitorCx = -1024.5;
  const monitorCz = 95.3;
  pushBox(solid(monitorCx, monitorCz), monitorCx, monitorCz, axis, 57, 7.2, base + 11.45, base + 13.45, COLUMN_WHITE, 0.97);
  summary.triangles += 10;
  summary.roofMonitor = true;
  for (let i = 0; i < 13; i += 1) {
    const along = -25.2 + i * 4.2;
    const cx = monitorCx + axis.ux * along + axis.nx * 3.68;
    const cz = monitorCz + axis.uz * along + axis.nz * 3.68;
    pushVerticalPanel(glazing(cx, cz), cx, cz, axis, 1.55, base + 11.88, base + 12.62, 0.06, GLASS, 0.78);
    summary.triangles += 2;
  }

  const fanCx = monitorCx + axis.nx * 3.74;
  const fanCz = monitorCz + axis.nz * 3.74;
  const fanBaseY = base + 12.05;
  const radius = 2.05;
  const segments = 8;
  const [gr, gg, gb] = colorRGB(GLASS);
  for (let i = 0; i < segments; i += 1) {
    const t0 = Math.PI * (i / segments);
    const t1 = Math.PI * ((i + 1) / segments);
    const x0 = fanCx + axis.ux * Math.cos(t0) * radius;
    const z0 = fanCz + axis.uz * Math.cos(t0) * radius;
    const x1 = fanCx + axis.ux * Math.cos(t1) * radius;
    const z1 = fanCz + axis.uz * Math.cos(t1) * radius;
    pushTri(
      glazing(fanCx, fanCz),
      fanCx, fanBaseY, fanCz,
      x0, fanBaseY + Math.sin(t0) * radius, z0,
      x1, fanBaseY + Math.sin(t1) * radius, z1,
      axis.nx, 0, axis.nz,
      gr * 0.82, gg * 0.82, gb * 0.82,
    );
    summary.triangles += 1;
  }
  pushVerticalPanel(solid(fanCx, fanCz), fanCx, fanCz, axis, radius * 2.25, fanBaseY - 0.12, fanBaseY + 0.08, 0.045, COLUMN_WHITE, 1.04);
  pushVerticalPanel(solid(fanCx, fanCz), fanCx, fanCz, axis, 0.09, fanBaseY, fanBaseY + radius, 0.05, COLUMN_WHITE, 1.04);
  summary.triangles += 4;
  const eastFrame: Frame = { ux: 0.31, uz: -0.95, nx: 0.95, nz: 0.31 };
  const ex = -984.2;
  const ez = 84.4;
  pushVerticalPanel(glazing(ex, ez), ex, ez, eastFrame, 3.4, base + 0.7, base + 4.6, 0.12, GLASS, 0.7);
  pushBox(solid(ex, ez), ex + eastFrame.nx * 0.8, ez + eastFrame.nz * 0.8, eastFrame, 5.4, 1.55, base + 4.58, base + 4.86, CONCRETE, 0.9);
  summary.triangles += 12;
}

interface DetailEdge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  mx: number;
  mz: number;
  frame: Frame;
  length: number;
  downhillRelief: number;
}

function downhillEdges(building: WorldBuilding, terrain: TerrainSampler): DetailEdge[] {
  const ring = ensureCCW(building.footprint);
  const edges: DetailEdge[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 5.5 || length > 60) continue;
    const frame = frameFor(a, b);
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[1] + b[1]) / 2;
    const hEdge = terrain.sampleHeight(mx, mz);
    const hOut = terrain.sampleHeight(mx + frame.nx * 4, mz + frame.nz * 4);
    const downhillRelief = hEdge - hOut;
    if (downhillRelief > 0.45) edges.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], mx, mz, frame, length, downhillRelief });
  }
  return edges.sort((a, b) => b.downhillRelief - a.downhillRelief || b.length - a.length).slice(0, 3);
}

const OHILL_DOOR_DARK = 0x232c30;

interface EntranceHit {
  x: number;
  z: number;
  frame: Frame;
  edgeLength: number;
}

// Measured OSM entrance nodes (kind "entrance" in the world point layer) projected
// onto the nearest footprint edge. Positions are measured; the surround language is
// inferred restrained residential-college entrance emphasis, not measured joinery.
function measuredEntranceHits(building: WorldBuilding, world: WorldSnapshot): EntranceHit[] {
  const ring = ensureCCW(building.footprint);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [vx, vz] of ring) {
    minX = Math.min(minX, vx);
    maxX = Math.max(maxX, vx);
    minZ = Math.min(minZ, vz);
    maxZ = Math.max(maxZ, vz);
  }
  const hits: EntranceHit[] = [];
  for (const point of world.points) {
    if (point.kind !== "entrance") continue;
    const [px, pz] = point.position;
    if (px < minX - 1.5 || px > maxX + 1.5 || pz < minZ - 1.5 || pz > maxZ + 1.5) continue;
    let best: { distance: number; frame: Frame; x: number; z: number; edgeLength: number } | undefined;
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = Math.hypot(dx, dz);
      if (length < 3) continue;
      const l2 = dx * dx + dz * dz;
      let t = ((px - a[0]) * dx + (pz - a[1]) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const qx = a[0] + dx * t;
      const qz = a[1] + dz * t;
      const distance = Math.hypot(px - qx, pz - qz);
      if (!best || distance < best.distance) {
        best = { distance, frame: frameFor(a, b), x: qx, z: qz, edgeLength: length };
      }
    }
    if (best && best.distance < 1.2) {
      hits.push({ x: best.x, z: best.z, frame: best.frame, edgeLength: best.edgeLength });
    }
  }
  return hits;
}

function pushMeasuredEntrances(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  world: WorldSnapshot,
  terrain: TerrainSampler,
  summary: OHillDetailSummary,
): void {
  const pad = measureTerrainPad(terrain, building.footprint);
  for (const hit of measuredEntranceHits(building, world)) {
    const frame = hit.frame;
    const ground = terrain.sampleHeight(hit.x + frame.nx * 1.2, hit.z + frame.nz * 1.2);
    const threshold = Math.max(ground + 0.12, pad.base + 0.08);
    const x = hit.x;
    const z = hit.z;
    const solid = chunks.sinkFor(x, z, "solid");
    const glazing = chunks.sinkFor(x, z, "window");
    // Recess interior planes close to the wall face.
    pushVerticalPanel(glazing, x, z, frame, 1.35, threshold + 0.02, threshold + 2.28, 0.05, OHILL_DOOR_DARK, 0.85);
    pushVerticalPanel(solid, x, z, frame, 1.7, threshold + 2.26, threshold + 2.52, 0.045, BRICK_DARK, 0.8);
    // Projecting surround: flanking pilaster boxes with real perpendicular reveal faces.
    for (const side of [-1, 1]) {
      const px = x + frame.ux * side * 1.02;
      const pz = z + frame.uz * side * 1.02;
      pushBox(chunks.sinkFor(px, pz, "solid"), px + frame.nx * 0.15, pz + frame.nz * 0.15, frame, 0.32, 0.3, threshold - 0.02, threshold + 2.62, CONCRETE, 0.94);
    }
    // Lintel band and shallow entrance canopy.
    pushBox(solid, x + frame.nx * 0.15, z + frame.nz * 0.15, frame, 2.36, 0.3, threshold + 2.58, threshold + 2.82, CONCRETE, 0.95);
    pushBox(solid, x + frame.nx * 0.62, z + frame.nz * 0.62, frame, 2.5, 1.24, threshold + 2.82, threshold + 3.02, CONCRETE, 0.9);
    // Ground-contact stoop following terrain.
    pushBox(solid, x + frame.nx * 0.72, z + frame.nz * 0.72, frame, 2.3, 1.44, threshold - 0.34, threshold, STONE, 0.9);
    summary.triangles += 4 + 2 * 10 + 10 + 10 + 10;
    summary.entranceEmphases += 1;
  }
}

function pushHousingFabric(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  terrain: TerrainSampler,
  summary: OHillDetailSummary,
): void {
  const pad = measureTerrainPad(terrain, building.footprint);
  const base = pad.base;
  const edges = downhillEdges(building, terrain);
  for (const edge of edges) {
    summary.terrainContactEdges += 1;
    const pieces = Math.max(2, Math.min(5, Math.ceil(edge.length / 5)));
    for (let i = 0; i < pieces; i += 1) {
      const t = (i + 0.5) / pieces;
      const x = edge.ax + (edge.bx - edge.ax) * t + edge.frame.nx * 0.08;
      const z = edge.az + (edge.bz - edge.az) * t + edge.frame.nz * 0.08;
      const ground = terrain.sampleHeight(x, z);
      pushVerticalPanel(chunks.sinkFor(x, z, "solid"), x, z, edge.frame, edge.length / pieces + 0.08, ground - 0.06, ground + 0.72, 0.035, BRICK_DARK, 0.82);
      summary.triangles += 2;
    }
    const balconyLevels = building.id === "w44528594" ? [1, 2] : [1, 2, 3];
    const width = Math.min(6.4, Math.max(3.8, edge.length * 0.48));
    for (const level of balconyLevels) {
      if (summary.balconyCount >= 34) break;
      const y = base + 1.15 + level * 3.05;
      if (y > base + building.height - 1.1) continue;
      const cx = edge.mx + edge.frame.nx * 0.74;
      const cz = edge.mz + edge.frame.nz * 0.74;
      const solid = chunks.sinkFor(cx, cz, "solid");
      pushBox(solid, cx, cz, edge.frame, width, 1.25, y - 0.12, y + 0.04, CONCRETE, 0.88);
      pushBox(solid, cx + edge.frame.nx * 0.54, cz + edge.frame.nz * 0.54, edge.frame, width, 0.11, y + 0.05, y + 0.92, TRIM_WHITE, 0.98);
      summary.triangles += 20;
      summary.balconyCount += 1;
    }
  }
}

function pushRunkDining(
  chunks: ChunkBuilder,
  building: WorldBuilding,
  terrain: TerrainSampler,
  summary: OHillDetailSummary,
): void {
  const pad = measureTerrainPad(terrain, building.footprint);
  const base = pad.base;
  const a: Vec2 = [-1365.1, 725.3];
  const b: Vec2 = [-1332.3, 731.6];
  const frame = frameFor(a, b);
  const panels = 6;
  for (let i = 0; i < panels; i += 1) {
    const t0 = i / panels;
    const t1 = (i + 1) / panels;
    const p0 = pointOnLine(a, b, t0);
    const p1 = pointOnLine(a, b, t1);
    const outBottom = 0.16;
    const outTop = 1.45;
    const y0 = base + 0.82;
    const y1 = base + 8.35;
    const x0 = p0[0] + frame.nx * outBottom;
    const z0 = p0[1] + frame.nz * outBottom;
    const x1 = p1[0] + frame.nx * outBottom;
    const z1 = p1[1] + frame.nz * outBottom;
    const xt1 = p1[0] + frame.nx * outTop;
    const zt1 = p1[1] + frame.nz * outTop;
    const xt0 = p0[0] + frame.nx * outTop;
    const zt0 = p0[1] + frame.nz * outTop;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const [gr, gg, gb] = colorRGB(GLASS);
    pushQuad(chunks.sinkFor(cx, cz, "window"), x0, y0, z0, x1, y0, z1, xt1, y1, zt1, xt0, y1, zt0, frame.nx, 0.18, frame.nz, gr * 0.78, gg * 0.78, gb * 0.78);
    pushVerticalPanel(chunks.sinkFor(cx, cz, "solid"), cx, cz, frame, 0.09, y0 - 0.04, y1 + 0.05, outBottom + 0.04, 0x59636a, 0.9);
    summary.triangles += 4;
    summary.runkCurtainPanels += 1;
  }
  const mid = pointOnLine(a, b, 0.52);
  pushHorizontalPanel(chunks.sinkFor(mid[0], mid[1], "solid"), mid[0] + frame.nx * 0.86, mid[1] + frame.nz * 0.86, frame, 33.5, 0.14, base + 4.35, 0x59636a, 0.92);
  pushHorizontalPanel(chunks.sinkFor(mid[0], mid[1], "solid"), mid[0] + frame.nx * 0.86, mid[1] + frame.nz * 0.86, frame, 33.5, 0.14, base + 7.08, 0x59636a, 0.92);
  summary.triangles += 4;
  const canopyCx = mid[0] + frame.nx * 1.7;
  const canopyCz = mid[1] + frame.nz * 1.7;
  pushBox(chunks.sinkFor(canopyCx, canopyCz, "solid"), canopyCx, canopyCz, frame, 9.2, 3.2, base + 3.0, base + 3.34, 0x59636a, 0.88);
  for (const side of [-1, 1]) {
    const px = canopyCx + frame.ux * side * 3.75 + frame.nx * 1.18;
    const pz = canopyCz + frame.uz * side * 3.75 + frame.nz * 1.18;
    pushBox(chunks.sinkFor(px, pz, "solid"), px, pz, frame, 0.16, 0.16, base + 0.12, base + 3.02, 0x59636a, 0.8);
  }
  summary.triangles += 30;
}

function pushRetainingWalls(world: WorldSnapshot, chunks: ChunkBuilder, terrain: TerrainSampler, summary: OHillDetailSummary): void {
  for (const line of world.lines) {
    if (!isOHillRetainingLine(line.id)) continue;
    for (let i = 0; i < line.points.length - 1; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.5) continue;
      const frame = frameFor(a, b);
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      const ga = terrain.sampleHeight(a[0], a[1]);
      const gb = terrain.sampleHeight(b[0], b[1]);
      const y0 = Math.min(ga, gb) - 0.18;
      const y1 = Math.max(ga, gb) + OHILL_RETAINING_WALL_HEIGHT;
      pushBox(chunks.sinkFor(mx, mz, "solid"), mx, mz, frame, length + 0.08, 0.52, y0, y1, STONE, 0.88);
      summary.triangles += 10;
      summary.retainingWallSegments += 1;
    }
  }
}

function pushStairTreads(world: WorldSnapshot, chunks: ChunkBuilder, terrain: TerrainSampler, summary: OHillDetailSummary): void {
  for (const line of world.lines) {
    if (line.kind !== "path" || line.width < 2.35 || line.width > 2.65) continue;
    const [cx] = polygonCentroid(line.points as Vec2[]);
    const cz = line.points.reduce((sum, point) => sum + point[1], 0) / line.points.length;
    const inDiningSlope = cx > -1135 && cx < -920 && cz > 20 && cz < 260;
    const inHousingSlope = cx > -1505 && cx < -1070 && cz > 535 && cz < 825;
    if (!inDiningSlope && !inHousingSlope) continue;
    for (let i = 0; i < line.points.length - 1; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.8) continue;
      const frame = frameFor(a, b);
      const isGrandStair = HEREFORD_GRAND_STAIR_IDS.has(line.id);
      const treadWidth = isGrandStair ? 5.4 : line.width + 0.12;
      if (isGrandStair) {
        const mx = (a[0] + b[0]) / 2;
        const mz = (a[1] + b[1]) / 2;
        const ground = terrain.sampleHeight(mx, mz);
        for (const side of [-1, 1]) {
          const x = mx + frame.nx * side * (treadWidth / 2 + 0.12);
          const z = mz + frame.nz * side * (treadWidth / 2 + 0.12);
          pushBox(chunks.sinkFor(x, z, "solid"), x, z, frame, length + 0.15, 0.2, ground - 0.08, ground + 0.42, CONCRETE, 0.82);
          summary.triangles += 10;
        }
        summary.grandStairSegments += 1;
      }
      if (line.circulation?.feature === "steps") continue;
      const count = Math.max(1, Math.floor(length / 0.82));
      for (let step = 1; step <= count; step += 1) {
        const t = step / (count + 1);
        const x = a[0] + (b[0] - a[0]) * t;
        const z = a[1] + (b[1] - a[1]) * t;
        const ground = terrain.sampleHeight(x, z);
        pushHorizontalPanel(chunks.sinkFor(x, z, "solid"), x, z, frame, 0.12, treadWidth, ground + 0.105, PATH_EDGE_COLOR, 0.86);
        summary.triangles += 2;
        summary.stairTreads += 1;
      }
    }
  }
}

const PATH_EDGE_COLOR = 0x958b78;

function architecture(typology: "generic" | "residential-college", trim: "brick" | "metal"): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology,
    opening: typology === "generic" ? "blank" : "punched",
    groundFloor: typology === "generic" ? "blank" : "punched",
    trim,
    roofline: "parapet",
    entrance: typology === "generic" ? "none" : "recessed",
    floorPitch: 3.1,
    bayPitch: typology === "generic" ? 5.8 : 3.55,
    windowWidth: typology === "generic" ? 0.7 : 0.86,
    windowHeight: typology === "generic" ? 0.8 : 1.08,
    confidence: "manual",
    sourceFlags: ARCHITECTURE_SOURCE_MANUAL | ARCHITECTURE_SOURCE_TYPOLOGY,
    featureFlags: 0,
  };
}

function overrideMassing(building: WorldBuilding, typology: "generic" | "residential-college", material: "brick" | "metal"): WorldBuilding {
  const overridden: WorldBuilding = {
    ...building,
    footprint: building.footprint,
    roof: "flat",
    material: "brick",
    architecture: architecture(typology, material),
  };
  if (building.holes !== undefined) overridden.holes = building.holes;
  return overridden;
}

export function applyOHillMassingOverride(building: WorldBuilding): WorldBuilding {
  const baseId = building.id.split(":")[0] ?? building.id;
  if (!OHILL_MASSING_IDS.has(baseId)) return building;
  if (baseId === OHILL_DINING_ID) return overrideMassing(building, "generic", "brick");
  if (baseId === RUNK_DINING_ID) return overrideMassing(building, "generic", "metal");
  return overrideMassing(building, "residential-college", "brick");
}

export function pushOHillDistrictDetail(chunks: ChunkBuilder, world: WorldSnapshot, terrain: TerrainSampler): OHillDetailSummary {
  const summary: OHillDetailSummary = {
    triangles: 0,
    diningWindowBays: 0,
    roofMonitor: false,
    runkCurtainPanels: 0,
    balconyCount: 0,
    terrainContactEdges: 0,
    retainingWallSegments: 0,
    stairTreads: 0,
    grandStairSegments: 0,
    entranceEmphases: 0,
  };
  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  const dining = byId.get(OHILL_DINING_ID);
  if (dining) pushOHillDining(chunks, applyOHillMassingOverride(dining), terrain, summary);
  for (const id of [...GOOCH_DILLARD_IDS, ...HEREFORD_HOUSE_IDS]) {
    const building = byId.get(id);
    if (building) pushHousingFabric(chunks, applyOHillMassingOverride(building), terrain, summary);
  }
  const runk = byId.get(RUNK_DINING_ID);
  if (runk) pushRunkDining(chunks, applyOHillMassingOverride(runk), terrain, summary);
  for (const id of OHILL_MASSING_IDS) {
    const building = byId.get(id);
    if (!building) continue;
    const overridden = applyOHillMassingOverride(building);
    pushMeasuredEntrances(chunks, overridden, world, terrain, summary);
  }
  pushRetainingWalls(world, chunks, terrain, summary);
  pushStairTreads(world, chunks, terrain, summary);
  return summary;
}
