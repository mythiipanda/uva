import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import { ARCHITECTURE_SOURCE_MANUAL, ARCHITECTURE_SOURCE_TYPOLOGY } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import type { ChunkBuilder } from "../chunks";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  MCCORMICK_DRUM_CENTER,
  MCCORMICK_OBSERVATORY_EVIDENCE,
  MCCORMICK_OBSERVATORY_OSM_FOOTPRINT,
  MCCORMICK_OBSERVATORY_OSM_WAY_ID,
  OHILL_FALSE_OBSERVATORY_CANDIDATE_ID,
} from "./ohill-observatory-evidence";

const METAL_DOME = 0xd3d9d6;
const METAL_DOME_SHADE = 0x9aa5a2;
const SLIT_DARK = 0x20282d;
const DOOR_DARK = 0x172224;

const DRUM_RADIUS = 6.2;
const DOME_RADIUS = 6.858;
const DRUM_TOP = 5.02;
const DOME_RISE = 5.88;
const SEGMENTS = 24;

function evidenceCounts(): OHillObservatorySummary["evidenceClassifiedElements"] {
  const counts = { measured: 0, derived: 0, inferred: 0, authoredDesign: 0 };
  for (const item of MCCORMICK_OBSERVATORY_EVIDENCE) {
    if (item.classification === "authored-design") counts.authoredDesign += 1;
    else counts[item.classification] += 1;
  }
  return counts;
}

interface Frame {
  ux: number;
  uz: number;
  nx: number;
  nz: number;
}

export interface OHillObservatorySummary {
  triangles: number;
  drumSegments: number;
  domeTriangles: number;
  domeSlits: number;
  buttresses: number;
  drumWindows: number;
  blindArches: number;
  wingMasses: number;
  wingWindows: number;
  entranceArch: boolean;
  chimney: boolean;
  footprintVertices: number;
  evidenceClassifiedElements: Record<"measured" | "derived" | "inferred" | "authoredDesign", number>;
}

function radialFrame(angle: number): Frame {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { ux: -s, uz: c, nx: c, nz: s };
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
  includeNegativeFace = true,
): void {
  const [cr, cg, cb] = colorRGB(hex);
  const uxh = (frame.ux * width) / 2;
  const uzh = (frame.uz * width) / 2;
  const nxh = (frame.nx * depth) / 2;
  const nzh = (frame.nz * depth) / 2;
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
    nx: number,
    ny: number,
    nz: number,
    shade = 1,
  ) => pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, cr * tint * shade, cg * tint * shade, cb * tint * shade);
  face(p(-1, 1, y0), p(1, 1, y0), p(1, 1, y1), p(-1, 1, y1), frame.nx, 0, frame.nz);
  if (includeNegativeFace) face(p(1, -1, y0), p(-1, -1, y0), p(-1, -1, y1), p(1, -1, y1), -frame.nx, 0, -frame.nz);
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
  const uxh = (frame.ux * width) / 2;
  const uzh = (frame.uz * width) / 2;
  const [r, g, b] = colorRGB(hex);
  pushQuad(sink, x - uxh, y0, z - uzh, x + uxh, y0, z + uzh, x + uxh, y1, z + uzh, x - uxh, y1, z - uzh, frame.nx, 0, frame.nz, r * tint, g * tint, b * tint);
}

function pushArchFan(
  sink: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  springY: number,
  radius: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const [r, g, b] = colorRGB(hex);
  const x = cx + frame.nx * outward;
  const z = cz + frame.nz * outward;
  const steps = 4;
  for (let i = 0; i < steps; i += 1) {
    const t0 = Math.PI * (i / steps);
    const t1 = Math.PI * ((i + 1) / steps);
    const x0 = x + frame.ux * Math.cos(t0) * radius;
    const z0 = z + frame.uz * Math.cos(t0) * radius;
    const x1 = x + frame.ux * Math.cos(t1) * radius;
    const z1 = z + frame.uz * Math.cos(t1) * radius;
    pushTri(sink, x, springY, z, x0, springY + Math.sin(t0) * radius, z0, x1, springY + Math.sin(t1) * radius, z1, frame.nx, 0, frame.nz, r * tint, g * tint, b * tint);
  }
}

function pushArchRing(
  sink: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  springY: number,
  innerRadius: number,
  outerRadius: number,
  outward: number,
  hex: number,
  tint = 1,
  steps = 4,
): void {
  const [r, g, b] = colorRGB(hex);
  const x = cx + frame.nx * outward;
  const z = cz + frame.nz * outward;
  const point = (theta: number, radius: number): [number, number, number] => [
    x + frame.ux * Math.cos(theta) * radius,
    springY + Math.sin(theta) * radius,
    z + frame.uz * Math.cos(theta) * radius,
  ];
  for (let i = 0; i < steps; i += 1) {
    const t0 = Math.PI * (i / steps);
    const t1 = Math.PI * ((i + 1) / steps);
    const inner0 = point(t0, innerRadius);
    const inner1 = point(t1, innerRadius);
    const outer0 = point(t0, outerRadius);
    const outer1 = point(t1, outerRadius);
    pushQuad(sink, inner0[0], inner0[1], inner0[2], inner1[0], inner1[1], inner1[2], outer1[0], outer1[1], outer1[2], outer0[0], outer0[1], outer0[2], frame.nx, 0, frame.nz, r * tint, g * tint, b * tint);
  }
}

function pushOffsetVerticalPanel(
  sink: GeometrySink,
  cx: number,
  cz: number,
  frame: Frame,
  tangentOffset: number,
  width: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  pushVerticalPanel(
    sink,
    cx + frame.ux * tangentOffset,
    cz + frame.uz * tangentOffset,
    frame,
    width,
    y0,
    y1,
    outward,
    hex,
    tint,
  );
}

function pushCylinderBand(
  sink: GeometrySink,
  cx: number,
  cz: number,
  radius: number,
  y0: number,
  y1: number,
  hex: number,
  segments = SEGMENTS,
  tint = 1,
): void {
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius;
    const z0 = cz + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius;
    const z1 = cz + Math.sin(a1) * radius;
    const nx = Math.cos((a0 + a1) / 2);
    const nz = Math.sin((a0 + a1) / 2);
    pushQuad(sink, x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0, nx, 0, nz, r * tint, g * tint, b * tint);
  }
}

function pushDome(sink: GeometrySink, cx: number, cz: number, springY: number): number {
  const start = sink.triangleCount;
  const elevations = [0, 18, 36, 54, 72, 90].map((degrees) => (degrees * Math.PI) / 180);
  const point = (azimuth: number, elevation: number, inset = 0): [number, number, number] => {
    const horizontal = Math.max(0.001, DOME_RADIUS * Math.cos(elevation) - inset);
    return [
      cx + Math.cos(azimuth) * horizontal,
      springY + DOME_RISE * Math.sin(elevation),
      cz + Math.sin(azimuth) * horizontal,
    ];
  };
  const [r, g, b] = colorRGB(METAL_DOME);
  for (let band = 0; band < elevations.length - 2; band += 1) {
    const e0 = elevations[band]!;
    const e1 = elevations[band + 1]!;
    for (let i = 0; i < SEGMENTS; i += 1) {
      const a0 = (i / SEGMENTS) * Math.PI * 2;
      const a1 = ((i + 1) / SEGMENTS) * Math.PI * 2;
      const p00 = point(a0, e0);
      const p01 = point(a1, e0);
      const p11 = point(a1, e1);
      const p10 = point(a0, e1);
      const shade = 0.9 + 0.1 * Math.max(0, Math.sin((a0 + a1) / 2));
      const normalY = Math.sin((e0 + e1) / 2) * 0.75 + 0.25;
      pushQuad(sink, p00[0], p00[1], p00[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], p10[0], p10[1], p10[2], Math.cos((a0 + a1) / 2) * 0.55, normalY, Math.sin((a0 + a1) / 2) * 0.55, r * shade, g * shade, b * shade);
    }
  }
  const apex: [number, number, number] = [cx, springY + DOME_RISE, cz];
  const topElevation = elevations[elevations.length - 2]!;
  for (let i = 0; i < SEGMENTS; i += 1) {
    const a0 = (i / SEGMENTS) * Math.PI * 2;
    const a1 = ((i + 1) / SEGMENTS) * Math.PI * 2;
    const p0 = point(a0, topElevation);
    const p1 = point(a1, topElevation);
    pushTri(sink, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], apex[0], apex[1], apex[2], 0, 1, 0, r, g, b);
  }

  const slitPanel = colorRGB(0x707b7e);
  const slitSeam = colorRGB(SLIT_DARK);
  const shutterWidth = (15.3 * Math.PI) / 180;
  const seamWidth = (1.1 * Math.PI) / 180;
  for (const slitAzimuth of [65, 185, 305].map((degrees) => (degrees * Math.PI) / 180)) {
    for (let band = 0; band < elevations.length - 2; band += 1) {
      const e0 = elevations[band]!;
      const e1 = elevations[band + 1]!;
      for (const [width, outward, color] of [
        [shutterWidth, 0.035, slitPanel],
        [seamWidth, 0.045, slitSeam],
      ] as const) {
        const a0 = slitAzimuth - width / 2;
        const a1 = slitAzimuth + width / 2;
        const p00 = point(a0, e0, -outward);
        const p01 = point(a1, e0, -outward);
        const p11 = point(a1, e1, -outward);
        const p10 = point(a0, e1, -outward);
        pushQuad(sink, p00[0], p00[1], p00[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], p10[0], p10[1], p10[2], Math.cos(slitAzimuth), 0.35, Math.sin(slitAzimuth), color[0], color[1], color[2]);
      }
    }
  }

  // Reference photographs show a fabricated metal skin: narrow radial panel
  // seams and horizontal courses, not a smooth balloon. The raised strips are
  // deliberately restrained so they read as seams at walking distance rather
  // than ribs or invented ornament.
  const panelSeam = colorRGB(METAL_DOME_SHADE);
  const radialSeamWidth = (0.36 * Math.PI) / 180;
  for (let seam = 0; seam < SEGMENTS; seam += 1) {
    const azimuth = (seam / SEGMENTS) * Math.PI * 2;
    for (let band = 0; band < elevations.length - 2; band += 1) {
      const e0 = elevations[band]!;
      const e1 = elevations[band + 1]!;
      const a0 = azimuth - radialSeamWidth / 2;
      const a1 = azimuth + radialSeamWidth / 2;
      const p00 = point(a0, e0, -0.018);
      const p01 = point(a1, e0, -0.018);
      const p11 = point(a1, e1, -0.018);
      const p10 = point(a0, e1, -0.018);
      pushQuad(sink, p00[0], p00[1], p00[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], p10[0], p10[1], p10[2], Math.cos(azimuth) * 0.55, 0.72, Math.sin(azimuth) * 0.55, panelSeam[0] * 1.04, panelSeam[1] * 1.04, panelSeam[2] * 1.04);
    }
  }
  const courseHalfWidth = (0.3 * Math.PI) / 180;
  for (const courseDegrees of [33, 55]) {
    const course = (courseDegrees * Math.PI) / 180;
    for (let i = 0; i < SEGMENTS; i += 1) {
      const a0 = (i / SEGMENTS) * Math.PI * 2;
      const a1 = ((i + 1) / SEGMENTS) * Math.PI * 2;
      const p00 = point(a0, course - courseHalfWidth, -0.021);
      const p01 = point(a1, course - courseHalfWidth, -0.021);
      const p11 = point(a1, course + courseHalfWidth, -0.021);
      const p10 = point(a0, course + courseHalfWidth, -0.021);
      pushQuad(sink, p00[0], p00[1], p00[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], p10[0], p10[1], p10[2], Math.cos((a0 + a1) / 2) * 0.55, 0.72, Math.sin((a0 + a1) / 2) * 0.55, panelSeam[0] * 0.98, panelSeam[1] * 0.98, panelSeam[2] * 0.98);
    }
  }
  return sink.triangleCount - start;
}

function pushArchedWindow(solid: GeometrySink, glazing: GeometrySink, cx: number, cz: number, angle: number, base: number): void {
  const frame = radialFrame(angle);
  const px = cx + Math.cos(angle) * (DRUM_RADIUS + 0.035);
  const pz = cz + Math.sin(angle) * (DRUM_RADIUS + 0.035);
  const y0 = base + 1.12;
  const spring = base + 3.16;

  // Recess first, then a projected brick arch ring and separate sash pieces.
  // This keeps the Romanesque opening readable as masonry construction rather
  // than a white sticker on the cylindrical drum.
  pushVerticalPanel(solid, px, pz, frame, 0.94, y0, spring, 0.014, DOOR_DARK, 0.72);
  pushArchFan(solid, px, pz, frame, spring, 0.47, 0.014, DOOR_DARK, 0.72);
  pushArchRing(solid, px, pz, frame, spring, 0.47, 0.68, 0.052, BRICK, 1.04);
  pushVerticalPanel(glazing, px, pz, frame, 0.72, y0 + 0.08, spring - 0.02, 0.04, GLASS, 0.78);
  pushArchFan(glazing, px, pz, frame, spring - 0.02, 0.36, 0.041, GLASS, 0.78);
  pushVerticalPanel(solid, px, pz, frame, 0.055, y0 + 0.06, spring + 0.27, 0.067, TRIM_WHITE, 1.0);
  pushVerticalPanel(solid, px, pz, frame, 0.7, base + 2.05, base + 2.12, 0.067, TRIM_WHITE, 1.0);
  pushVerticalPanel(solid, px, pz, frame, 1.08, y0 - 0.17, y0 - 0.03, 0.058, STONE, 0.96);
}

function pushBlindArch(solid: GeometrySink, cx: number, cz: number, angle: number, base: number): void {
  const frame = radialFrame(angle);
  const px = cx + Math.cos(angle) * (DRUM_RADIUS + 0.025);
  const pz = cz + Math.sin(angle) * (DRUM_RADIUS + 0.025);
  const y0 = base + 1.14;
  const spring = base + 3.16;
  pushVerticalPanel(solid, px, pz, frame, 0.94, y0, spring, 0.014, BRICK_DARK, 0.82);
  pushArchFan(solid, px, pz, frame, spring, 0.47, 0.014, BRICK_DARK, 0.82);
  pushArchRing(solid, px, pz, frame, spring, 0.47, 0.68, 0.046, BRICK, 1.02);
  pushVerticalPanel(solid, px, pz, frame, 1.08, y0 - 0.17, y0 - 0.03, 0.052, STONE, 0.94);
}

function pushSteppedButtress(solid: GeometrySink, cx: number, cz: number, angle: number, base: number): void {
  const frame = radialFrame(angle);
  const pierOffset = DRUM_RADIUS + 0.02 + 0.24;
  const bx = cx + Math.cos(angle) * pierOffset;
  const bz = cz + Math.sin(angle) * pierOffset;
  pushBox(solid, bx, bz, frame, 0.74, 0.48, base + 0.08, base + 3.9, BRICK, 0.95, false);

  // The nomination and exterior photographs show stone-trimmed stepped cheek
  // blocks. Each lower course projects farther down the slope of the pier;
  // shallow rectangular slabs are the deliberate low-poly representation of
  // those weathered stone caps.
  const steps = [
    { y0: 0.02, y1: 0.42, width: 1.08, depth: 1.12, tint: 0.9 },
    { y0: 0.98, y1: 1.15, width: 1.0, depth: 0.92, tint: 0.94 },
    { y0: 1.76, y1: 1.92, width: 0.9, depth: 0.74, tint: 0.97 },
    { y0: 3.68, y1: 3.96, width: 0.86, depth: 0.64, tint: 1.0 },
  ] as const;
  for (const step of steps) {
    const offset = DRUM_RADIUS + 0.02 + step.depth / 2;
    pushBox(
      solid,
      cx + Math.cos(angle) * offset,
      cz + Math.sin(angle) * offset,
      frame,
      step.width,
      step.depth,
      base + step.y0,
      base + step.y1,
      STONE,
      step.tint,
      false,
    );
  }
}

function pushRectangularMass(solid: GeometrySink, minX: number, maxX: number, minZ: number, maxZ: number, y0: number, y1: number): void {
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  pushBox(solid, cx, cz, { ux: 1, uz: 0, nx: 0, nz: 1 }, maxX - minX, maxZ - minZ, y0, y1, BRICK, 0.94);
  pushBox(solid, cx, cz, { ux: 1, uz: 0, nx: 0, nz: 1 }, maxX - minX + 0.18, maxZ - minZ + 0.18, y1 - 0.03, y1 + 0.14, ROOF_SLATE, 0.86);
}

function pushWingWindow(solid: GeometrySink, glazing: GeometrySink, cx: number, cz: number, frame: Frame, base: number): void {
  pushVerticalPanel(solid, cx, cz, frame, 1.18, base + 1.0, base + 2.78, 0.04, TRIM_WHITE, 0.96);
  pushVerticalPanel(glazing, cx, cz, frame, 0.84, base + 1.16, base + 2.6, 0.07, GLASS, 0.78);
  pushVerticalPanel(solid, cx, cz, frame, 0.07, base + 1.14, base + 2.62, 0.095, TRIM_WHITE, 1.02);
  pushVerticalPanel(solid, cx, cz, frame, 0.9, base + 1.82, base + 1.9, 0.095, TRIM_WHITE, 1.02);
}

function pushEntrance(solid: GeometrySink, glazing: GeometrySink, base: number): void {
  const frame: Frame = { ux: 0, uz: 1, nx: 1, nz: 0 };
  const cx = -1657.77;
  const cz = 297.9;
  const spring = base + 3.08;

  // The wing entrance has a pale stone surround around a dark arched door.
  // Model the surround as jambs plus a ring instead of filling the whole arch
  // with white, preserving the door recess visible in the reference view.
  pushVerticalPanel(solid, cx, cz, frame, 1.38, base + 0.42, base + 2.88, 0.034, DOOR_DARK, 0.72);
  pushArchFan(solid, cx, cz, frame, base + 2.88, 0.69, 0.034, DOOR_DARK, 0.72);
  pushOffsetVerticalPanel(solid, cx, cz, frame, -0.9, 0.24, base + 0.34, spring, 0.064, TRIM_WHITE, 1.0);
  pushOffsetVerticalPanel(solid, cx, cz, frame, 0.9, 0.24, base + 0.34, spring, 0.064, TRIM_WHITE, 1.0);
  pushArchRing(solid, cx, cz, frame, base + 2.88, 0.69, 1.03, 0.064, TRIM_WHITE, 1.0, 5);
  pushVerticalPanel(glazing, cx, cz, frame, 0.055, base + 0.52, base + 2.74, 0.071, 0x2b3c40, 0.8);
  pushBox(solid, cx + 0.55, cz, frame, 2.08, 1.02, base + 0.1, base + 0.28, STONE, 0.94);
  pushBox(solid, cx + 0.78, cz, frame, 2.42, 1.44, base - 0.02, base + 0.12, STONE, 0.88);
}

/**
 * Corrects only the visual massing role of the false candidate when stale world
 * data still carries the lane-base mis-match. The way is a real research facility;
 * its former landmark linkage and 12 m landmark/default height were not evidence.
 */
export function applyOHillObservatoryMassingOverride(building: WorldBuilding): WorldBuilding {
  const baseId = building.id.split(":")[0] ?? building.id;
  if (baseId !== OHILL_FALSE_OBSERVATORY_CANDIDATE_ID) return building;
  if (
    building.landmarkId === undefined &&
    building.kind === "service" &&
    building.roof === "flat" &&
    building.material === "concrete" &&
    building.height <= 5.3
  ) return building;
  const withoutLandmark = { ...building };
  delete withoutLandmark.landmarkId;
  const corrected: WorldBuilding = {
    ...withoutLandmark,
    footprint: building.footprint,
    kind: "service",
    height: 5.2,
    material: "concrete",
    roof: "flat",
    architecture: {
      typology: "utilitarian",
      opening: "sparse",
      groundFloor: "service",
      trim: "concrete",
      roofline: "parapet",
      entrance: "service",
      floorPitch: 3.1,
      bayPitch: 4.2,
      windowWidth: 0.72,
      windowHeight: 0.92,
      confidence: "inferred",
      sourceFlags: ARCHITECTURE_SOURCE_MANUAL | ARCHITECTURE_SOURCE_TYPOLOGY,
      featureFlags: 0,
    },
  };
  if (building.holes !== undefined) corrected.holes = building.holes;
  return corrected;
}

export function worldContainsOHillObservatorySite(bounds: WorldSnapshot["bounds"]): boolean {
  return MCCORMICK_OBSERVATORY_OSM_FOOTPRINT.every(
    ([x, z]) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ,
  );
}

export function isMcCormickObservatoryBuildingId(id: string): boolean {
  return (id.split(":")[0] ?? id) === MCCORMICK_OBSERVATORY_OSM_WAY_ID;
}

export function shouldUseAuthoredOHillObservatory(building: WorldBuilding, bounds: WorldSnapshot["bounds"]): boolean {
  return isMcCormickObservatoryBuildingId(building.id) && worldContainsOHillObservatorySite(bounds);
}

export function pushOHillObservatory(chunks: ChunkBuilder, terrain: TerrainSampler): OHillObservatorySummary {
  const [cx, cz] = MCCORMICK_DRUM_CENTER;
  const pad = measureTerrainPad(terrain, MCCORMICK_OBSERVATORY_OSM_FOOTPRINT);
  const base = pad.base;
  const solid = chunks.sinkFor(cx, cz, "solid");
  const glazing = chunks.sinkFor(cx, cz, "window");
  const solidStart = solid.triangleCount;
  const glazingStart = glazing.triangleCount;
  let wingMasses = 0;
  let buttresses = 0;
  let drumWindows = 0;
  let blindArches = 0;
  let wingWindows = 0;

  const bottom = base - pad.skirtDepth;
  pushRectangularMass(solid, -1668.1, -1657.8, 290.4, 305.2, bottom, base + 3.82);
  wingMasses += 1;
  pushRectangularMass(solid, -1682.8, -1670.8, 291.0, 298.4, bottom, base + 3.48);
  wingMasses += 1;
  pushRectangularMass(solid, -1670.8, -1668.1, 294.8, 298.4, bottom, base + 3.48);
  wingMasses += 1;

  pushCylinderBand(solid, cx, cz, DRUM_RADIUS, bottom, base + DRUM_TOP, BRICK, SEGMENTS, 0.97);
  pushCylinderBand(solid, cx, cz, DRUM_RADIUS + 0.16, base + 0.02, base + 0.34, STONE, SEGMENTS, 0.9);
  pushCylinderBand(solid, cx, cz, DRUM_RADIUS + 0.18, base + 4.66, base + 5.02, STONE, SEGMENTS, 0.92);

  for (let i = 0; i < 16; i += 1) {
    const angle = ((11.25 + i * 22.5) * Math.PI) / 180;
    pushSteppedButtress(solid, cx, cz, angle, base);
    buttresses += 1;
  }

  // Eight measured double-hung dome-room windows alternate with blind round
  // arches at twice that angular frequency. Occluded rear bays are still
  // emitted so the drum does not collapse into a facade that only works from
  // the proof side.
  for (let i = 0; i < 8; i += 1) {
    const degrees = i * 45;
    pushArchedWindow(solid, glazing, cx, cz, (degrees * Math.PI) / 180, base);
    drumWindows += 1;
  }
  for (let i = 0; i < 8; i += 1) {
    const degrees = 22.5 + i * 45;
    pushBlindArch(solid, cx, cz, (degrees * Math.PI) / 180, base);
    blindArches += 1;
  }

  const domeTriangles = pushDome(solid, cx, cz, base + DRUM_TOP);
  pushCylinderBand(solid, cx, cz, DOME_RADIUS - 0.04, base + DRUM_TOP - 0.16, base + DRUM_TOP + 0.13, METAL_DOME_SHADE, SEGMENTS, 0.74);
  pushCylinderBand(solid, cx, cz, 0.28, base + DRUM_TOP + DOME_RISE - 0.02, base + DRUM_TOP + DOME_RISE + 0.5, METAL_DOME_SHADE, 8, 0.95);

  pushEntrance(solid, glazing, base);
  const eastFrame: Frame = { ux: 0, uz: 1, nx: 1, nz: 0 };
  for (const z of [292.4, 302.6]) {
    pushWingWindow(solid, glazing, -1657.76, z, eastFrame, base);
    wingWindows += 1;
  }
  const southFrame: Frame = { ux: 1, uz: 0, nx: 0, nz: 1 };
  for (const x of [-1679.7, -1674.5]) {
    pushWingWindow(solid, glazing, x, 298.43, southFrame, base);
    wingWindows += 1;
  }
  pushBox(solid, -1659.4, 292.1, { ux: 1, uz: 0, nx: 0, nz: 1 }, 0.82, 0.82, base + 3.78, base + 5.0, BRICK, 0.9);

  return {
    triangles: solid.triangleCount - solidStart + glazing.triangleCount - glazingStart,
    drumSegments: SEGMENTS,
    domeTriangles,
    domeSlits: 3,
    buttresses,
    drumWindows,
    blindArches,
    wingMasses,
    wingWindows,
    entranceArch: true,
    chimney: true,
    footprintVertices: MCCORMICK_OBSERVATORY_OSM_FOOTPRINT.length,
    evidenceClassifiedElements: evidenceCounts(),
  };
}

export const OHILL_OBSERVATORY_COLORS = {
  brick: BRICK,
  stone: STONE,
  metalDome: METAL_DOME,
  glass: GLASS,
  concreteFalseCandidate: CONCRETE,
} as const;
