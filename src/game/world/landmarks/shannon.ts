import * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  LAMP_DARK,
  ROOF_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushHipRoof, pushPolygonCap } from "../extrude";
import { ensureCCW } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { shannonFrameFromFootprint, type ShannonFrame } from "../shannon-orientation";
import { pushBeamBetween, pushClassicalColumn, pushOrientedBox, pushOrientedVerticalPanel } from "./classical";

const HISTORIC_HEIGHT = 11.7;
const NORTH_HEIGHT = 18.35;
const NORTH_PARAPET_TOP = 19.12;
const PALE_GLASS = 0x2b4c5b;
const ROOF_MEMBRANE = 0x2d333a;
const SHANNON_SHADOW = 0x18242b;
const SHANNON_STONE = 0x7f786b;
const SHANNON_CREAM = 0xb7ad9c;
const SHANNON_STEP_STONE = 0xa79d8c;

type Sink = GeometrySink;

interface UvFacade {
  u: number;
  v: number;
  tu: number;
  tv: number;
  nu: number;
  nv: number;
}

interface NorthSpec {
  centerU: number;
  u0: number;
  u1: number;
  v: number;
  width: number;
}

function fallbackFootprint(cx: number, cz: number): Vec2[] {
  return [
    [cx - 23, cz - 15],
    [cx + 23, cz - 15],
    [cx + 23, cz + 15],
    [cx - 23, cz + 15],
  ];
}

function xzToUv(frame: ShannonFrame, x: number, z: number): [number, number] {
  return [x * frame.ux + z * frame.uz, x * frame.vx + z * frame.vz];
}

function uvToXz(frame: ShannonFrame, u: number, v: number): [number, number] {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvDir(frame: ShannonFrame, du: number, dv: number): [number, number] {
  return uvToXz(frame, du, dv);
}

function uvRect(frame: ShannonFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [
    uvToXz(frame, u0, v0),
    uvToXz(frame, u1, v0),
    uvToXz(frame, u1, v1),
    uvToXz(frame, u0, v1),
  ];
}

function facadePoint(frame: ShannonFrame, facade: UvFacade, along: number, outward: number): [number, number] {
  return uvToXz(
    frame,
    facade.u + facade.tu * along + facade.nu * outward,
    facade.v + facade.tv * along + facade.nv * outward,
  );
}

function pushTriFacing(
  sink: Sink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  normal: readonly [number, number, number],
  hex: number,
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
  const flip = crossX * normal[0] + crossY * normal[1] + crossZ * normal[2] < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) {
    pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], normal[0], normal[1], normal[2], r, g, bl);
  } else {
    pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], normal[0], normal[1], normal[2], r, g, bl);
  }
}

function pushRingWalls(
  sink: Sink,
  ring: readonly Vec2[],
  y0: number,
  y1: number,
  hex: number,
  inward = false,
  outset = 0,
  skipEdge?: (a: Vec2, c: Vec2) => boolean,
): void {
  const ccw = ensureCCW(ring);
  const sign = inward ? -1 : 1;
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < ccw.length; i += 1) {
    const a = ccw[i]!;
    const c = ccw[(i + 1) % ccw.length]!;
    if (skipEdge?.(a, c)) continue;
    const ex = c[0] - a[0];
    const ez = c[1] - a[1];
    const length = Math.hypot(ex, ez);
    if (length < 1e-6) continue;
    const nx = (ez / length) * sign;
    const nz = (-ex / length) * sign;
    const ax = a[0] + nx * outset;
    const az = a[1] + nz * outset;
    const cx = c[0] + nx * outset;
    const cz = c[1] + nz * outset;
    pushQuad(sink, ax, y0, az, ax, y1, az, cx, y1, cz, cx, y0, cz, nx, 0, nz, r, g, b);
  }
}

function pushPanel(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
  hex: number,
): void {
  const [cx, cz] = facadePoint(frame, facade, along, outward);
  const [tx, tz] = uvDir(frame, facade.tu, facade.tv);
  const [nx, nz] = uvDir(frame, facade.nu, facade.nv);
  const half = width / 2;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    cx - tx * half, y0, cz - tz * half,
    cx + tx * half, y0, cz + tz * half,
    cx + tx * half, y1, cz + tz * half,
    cx - tx * half, y1, cz - tz * half,
    nx, 0, nz,
    r, g, b,
  );
}

function pushFacadeBox(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  cap = true,
): void {
  const [cx, cz] = facadePoint(frame, facade, along, outward + depth / 2);
  const [tx, tz] = uvDir(frame, facade.tu, facade.tv);
  pushOrientedBox(sink, cx, cz, tx, tz, width, depth, y0, y1, hex, cap);
}

function pushBoxUv(
  sink: Sink,
  frame: ShannonFrame,
  u: number,
  v: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const [x, z] = uvToXz(frame, u, v);
  pushOrientedBox(sink, x, z, frame.ux, frame.uz, width, depth, y0, y1, hex);
}

function archPoint(
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  outward: number,
  s: number,
  y: number,
): [number, number, number] {
  const [cx, cz] = facadePoint(frame, facade, along, outward);
  const [tx, tz] = uvDir(frame, facade.tu, facade.tv);
  return [cx + tx * s, y, cz + tz * s];
}

function pushArchShape(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  baseY: number,
  width: number,
  height: number,
  outward: number,
  hex: number,
): void {
  const radius = width / 2;
  const springY = baseY + height - radius;
  const segments = 7;
  const shape: Array<[number, number]> = [
    [-radius, baseY],
    [radius, baseY],
    [radius, springY],
  ];
  for (let i = 1; i <= segments; i += 1) {
    const angle = (i / segments) * Math.PI;
    shape.push([Math.cos(angle) * radius, springY + Math.sin(angle) * radius]);
  }
  const [nx, nz] = uvDir(frame, facade.nu, facade.nv);
  const point = (index: number) => {
    const [s, y] = shape[index]!;
    return archPoint(frame, facade, along, outward, s, y);
  };
  for (let i = 1; i + 1 < shape.length; i += 1) {
    pushTriFacing(sink, point(0), point(i), point(i + 1), [nx, 0, nz], hex);
  }
}

function pushArchedWindow(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  baseY: number,
  width: number,
  height: number,
  outward: number,
  deepJambs = false,
  solidJambs = false,
): void {
  pushArchShape(solid, frame, facade, along, baseY - 0.18, width + 0.5, height + 0.34, outward + 0.004, SHANNON_SHADOW);
  pushArchShape(solid, frame, facade, along, baseY - 0.14, width + 0.34, height + 0.24, outward + 0.014, COLUMN_WHITE);
  pushArchShape(glazing, frame, facade, along, baseY + 0.08, width - 0.24, height - 0.16, outward + 0.028, PALE_GLASS);
  const radius = width / 2;
  const springY = baseY + height - radius;
  if (deepJambs) {
    // Low-cost reveal construction: a proud outer casing line plus a narrow
    // shadow liner at the glass edge. Paired planes preserve the walking-scale
    // depth cue without paying for mostly hidden solid box sides in merged
    // masonry. This is derived construction depth, not a surveyed jamb size.
    for (const side of [-1, 1]) {
      const jambAlong = along + side * (width / 2 + 0.08);
      if (solidJambs) {
        pushFacadeBox(solid, frame, facade, jambAlong, 0.22, 0.24, baseY - 0.1, springY + 0.04, outward + 0.02, COLUMN_WHITE, false);
      } else {
        pushPanel(solid, frame, facade, jambAlong, (baseY + springY) / 2 - 0.03, 0.22, springY - baseY + 0.14, outward + 0.205, COLUMN_WHITE);
      }
      pushPanel(solid, frame, facade, along + side * (width / 2 - 0.045), (baseY + springY) / 2 - 0.02, 0.07, springY - baseY - 0.02, outward + 0.086, SHANNON_SHADOW);
    }
  }
  const mullionOutward = outward + 0.078;
  pushPanel(solid, frame, facade, along, baseY + height / 2 - 0.05, 0.07, height - 0.28, mullionOutward, COLUMN_WHITE);
  for (const side of [-1, 1]) {
    const stripHeight = springY - baseY - 0.12;
    pushPanel(solid, frame, facade, along + side * width * 0.23, baseY + stripHeight / 2, 0.055, stripHeight, mullionOutward, COLUMN_WHITE);
  }
  for (const fraction of [0.28, 0.52, 0.72]) {
    pushPanel(solid, frame, facade, along, baseY + height * fraction, width * 0.82, 0.06, mullionOutward, COLUMN_WHITE);
  }
  pushFacadeBox(solid, frame, facade, along, width + 0.62, 0.3, baseY - 0.34, baseY - 0.15, outward, SHANNON_STONE);
}

function pushRectWindow(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
): void {
  pushPanel(solid, frame, facade, along, centerY, width + 0.38, height + 0.38, outward + 0.004, SHANNON_SHADOW);
  pushPanel(solid, frame, facade, along, centerY, width + 0.28, height + 0.28, outward + 0.014, TRIM_WHITE);
  pushPanel(glazing, frame, facade, along, centerY, width, height, outward + 0.03, PALE_GLASS);
  pushPanel(solid, frame, facade, along, centerY, 0.05, height, outward + 0.072, TRIM_WHITE);
  pushPanel(solid, frame, facade, along, centerY, width, 0.05, outward + 0.072, TRIM_WHITE);
  pushFacadeBox(solid, frame, facade, along, width + 0.44, 0.26, centerY - height / 2 - 0.28, centerY - height / 2 - 0.12, outward, SHANNON_STONE);
}

function pushSimpleRectWindow(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
): void {
  pushPanel(solid, frame, facade, along, centerY, width + 0.24, height + 0.24, outward, TRIM_WHITE);
  pushPanel(glazing, frame, facade, along, centerY, width, height, outward + 0.032, PALE_GLASS);
  pushPanel(solid, frame, facade, along, centerY, 0.045, height, outward + 0.06, TRIM_WHITE);
  pushPanel(solid, frame, facade, along, centerY, width, 0.045, outward + 0.06, TRIM_WHITE);
  pushPanel(solid, frame, facade, along, centerY - height / 2 - 0.11, width + 0.34, 0.1, outward + 0.055, STONE);
}

function pushSimpleArchedWindow(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  baseY: number,
  width: number,
  height: number,
  outward: number,
): void {
  pushArchShape(solid, frame, facade, along, baseY - 0.1, width + 0.28, height + 0.2, outward, TRIM_WHITE);
  pushArchShape(glazing, frame, facade, along, baseY + 0.06, width - 0.16, height - 0.12, outward + 0.032, PALE_GLASS);
  pushPanel(solid, frame, facade, along, baseY + height * 0.44, 0.05, height * 0.76, outward + 0.06, TRIM_WHITE);
  pushPanel(solid, frame, facade, along, baseY + height * 0.42, width * 0.8, 0.05, outward + 0.06, TRIM_WHITE);
  pushPanel(solid, frame, facade, along, baseY - 0.16, width + 0.38, 0.1, outward + 0.055, STONE);
}

interface SashWindowDetail {
  verticals: readonly number[];
  horizontals: readonly number[];
  jackArch?: boolean;
  panelBelow?: boolean;
  crossettes?: boolean;
}

function pushCasedSashWindow(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
  detail: SashWindowDetail,
): void {
  pushPanel(solid, frame, facade, along, centerY, width + 0.16, height + 0.16, outward, TRIM_WHITE);
  pushPanel(glazing, frame, facade, along, centerY, width, height, outward + 0.032, PALE_GLASS);
  for (const fraction of detail.verticals) {
    pushPanel(solid, frame, facade, along + fraction * width, centerY, 0.045, height - 0.08, outward + 0.06, TRIM_WHITE);
  }
  for (const fraction of detail.horizontals) {
    pushPanel(solid, frame, facade, along, centerY + fraction * height, width - 0.06, 0.045, outward + 0.06, TRIM_WHITE);
  }
  pushPanel(solid, frame, facade, along, centerY - height / 2 - 0.12, width + 0.32, 0.1, outward + 0.055, STONE);
  if (detail.jackArch) {
    pushPanel(solid, frame, facade, along, centerY + height / 2 + 0.13, width + 0.38, 0.13, outward + 0.05, BRICK_DARK);
  }
  if (detail.panelBelow) {
    pushPanel(solid, frame, facade, along, centerY - height / 2 - 0.34, width + 0.44, 0.34, outward + 0.045, COLUMN_WHITE);
    pushPanel(solid, frame, facade, along, centerY - height / 2 - 0.34, width + 0.22, 0.16, outward + 0.07, TRIM_WHITE);
  }
  if (detail.crossettes) {
    for (const fraction of [-0.34, 0.34]) {
      pushPanel(solid, frame, facade, along, centerY + fraction * height, width + 0.34, 0.055, outward + 0.065, TRIM_WHITE);
    }
  }
}

function pushEngagedSideOrder(
  solid: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  y0: number,
  y1: number,
  outward: number,
): void {
  pushFacadeBox(solid, frame, facade, along, 0.38, 0.22, y0 + 0.18, y1 - 0.24, outward, COLUMN_WHITE);
  pushPanel(solid, frame, facade, along, y0 + 0.1, 0.64, 0.2, outward + 0.24, STONE);
  pushPanel(solid, frame, facade, along, y1 - 0.12, 0.68, 0.24, outward + 0.24, STONE);
}

function pushDentilCourse(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  start: number,
  end: number,
  y0: number,
  y1: number,
  outward: number,
): void {
  const spacing = 1.38;
  const count = Math.max(1, Math.floor((end - start - 0.45) / spacing));
  for (let i = 0; i < count; i += 1) {
    const along = start + 0.35 + i * spacing;
    pushPanel(sink, frame, facade, along, (y0 + y1) / 2, 0.3, y1 - y0, outward, COLUMN_WHITE);
  }
}

function sideLowerWindowRows(skirtDepth: number): readonly [number, number, number] {
  if (skirtDepth >= 6.2) return [-6.85, -3.9, -0.95];
  const bottom = -skirtDepth + 0.82;
  const top = 0.95;
  return [bottom, (bottom + top) / 2, top];
}

function pushSimpleBalustrade(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  start: number,
  end: number,
  y0: number,
  outward: number,
): void {
  const length = end - start;
  if (length < 0.55) return;
  const center = (start + end) / 2;
  pushFacadeBox(sink, frame, facade, center, length, 0.18, y0 + 0.52, y0 + 0.68, outward, COLUMN_WHITE);
  pushFacadeBox(sink, frame, facade, center, length, 0.15, y0 + 0.04, y0 + 0.16, outward, TRIM_WHITE);
  const posts = Math.max(2, Math.round(length / 0.95));
  for (let i = 0; i <= posts; i += 1) {
    const along = start + (i / posts) * length;
    pushPanel(sink, frame, facade, along, y0 + 0.34, 0.12, 0.38, outward + 0.15, COLUMN_WHITE);
  }
}

function pushDoubleDoor(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  baseY: number,
  width: number,
  height: number,
  outward: number,
): void {
  const centerY = baseY + height / 2;
  pushPanel(solid, frame, facade, along, centerY, width + 0.56, height + 0.42, outward + 0.004, SHANNON_SHADOW);
  pushPanel(solid, frame, facade, along, centerY, width + 0.42, height + 0.3, outward + 0.014, COLUMN_WHITE);
  for (const side of [-1, 1]) {
    pushPanel(glazing, frame, facade, along + side * width * 0.235, centerY - 0.05, width * 0.39, height - 0.28, outward + 0.03, PALE_GLASS);
  }
  pushPanel(solid, frame, facade, along, centerY, 0.075, height - 0.12, outward + 0.078, COLUMN_WHITE);
  pushPanel(solid, frame, facade, along, baseY + height - 0.18, width, 0.07, outward + 0.078, COLUMN_WHITE);
  pushFacadeBox(solid, frame, facade, along, width + 0.72, 0.28, baseY - 0.16, baseY - 0.02, outward, SHANNON_STONE);
}

function pushNorthEntrance(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  baseY: number,
  outward: number,
  inscribe: boolean,
): void {
  const portalWidth = 2.85;
  const doorWidth = 1.58;
  const leafWidth = 0.58;
  pushFacadeBox(solid, frame, facade, along, portalWidth - 0.45, 0.56, baseY - 0.16, baseY + 0.02, outward, STONE);
  for (const side of [-1, 1]) {
    pushFacadeBox(
      solid,
      frame,
      facade,
      along + side * (portalWidth / 2 - 0.16),
      0.32,
      0.44,
      baseY - 0.04,
      baseY + 2.82,
      outward,
      COLUMN_WHITE,
    );
  }
  pushFacadeBox(solid, frame, facade, along, portalWidth + 0.22, 0.54, baseY + 2.48, baseY + 2.9, outward, COLUMN_WHITE);
  pushFacadeBox(solid, frame, facade, along, portalWidth + 0.42, 0.62, baseY + 2.86, baseY + 3.02, outward, COLUMN_WHITE);

  pushPanel(solid, frame, facade, along, baseY + 1.34, 2.18, 2.46, outward + 0.075, COLUMN_WHITE);
  pushPanel(solid, frame, facade, along, baseY + 1.29, 1.82, 2.22, outward + 0.098, BRONZE);
  pushPanel(glazing, frame, facade, along, baseY + 2.03, 1.36, 0.38, outward + 0.14, PALE_GLASS);
  for (const offset of [-0.34, 0, 0.34]) {
    pushPanel(solid, frame, facade, along + offset, baseY + 2.03, 0.04, 0.44, outward + 0.165, COLUMN_WHITE);
  }
  pushPanel(solid, frame, facade, along, baseY + 2.03, 1.42, 0.04, outward + 0.165, COLUMN_WHITE);

  for (const side of [-1, 1]) {
    const leafAlong = along + side * 0.39;
    pushPanel(glazing, frame, facade, leafAlong, baseY + 1.26, leafWidth, 1.15, outward + 0.14, PALE_GLASS);
    pushPanel(solid, frame, facade, leafAlong, baseY + 0.57, leafWidth, 0.42, outward + 0.145, BRONZE);
  }
  for (const offset of [-doorWidth / 2, 0, doorWidth / 2]) {
    pushPanel(solid, frame, facade, along + offset, baseY + 1.12, 0.055, 1.95, outward + 0.168, COLUMN_WHITE);
  }
  pushPanel(solid, frame, facade, along, baseY + 1.05, doorWidth, 0.065, outward + 0.17, COLUMN_WHITE);
  pushPanel(solid, frame, facade, along, baseY + 1.82, doorWidth, 0.06, outward + 0.17, COLUMN_WHITE);

  if (inscribe) {
    pushPixelText(solid, frame, facade, "SHANNON LIBRARY", along, baseY + 2.62, 0.023, outward + 0.655, BRONZE);
  }
}

function pushNorthPilaster(
  solid: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  y0: number,
  y1: number,
  outward: number,
): void {
  pushFacadeBox(solid, frame, facade, along, 0.46, 0.26, y0 + 0.22, y1 - 0.24, outward, COLUMN_WHITE);
  pushFacadeBox(solid, frame, facade, along, 0.68, 0.34, y0, y0 + 0.22, outward, COLUMN_WHITE);
  pushFacadeBox(solid, frame, facade, along, 0.72, 0.36, y1 - 0.24, y1, outward, COLUMN_WHITE);
}

function pushDentils(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  halfWidth: number,
  y0: number,
  y1: number,
  outward: number,
): void {
  const spacing = 1.08;
  const count = Math.max(1, Math.floor((halfWidth * 2 - 0.5) / spacing));
  for (let i = 0; i < count; i += 1) {
    const along = -halfWidth + 0.45 + i * spacing;
    if (i % 4 === 0) {
      pushFacadeBox(sink, frame, facade, along, 0.32, 0.28, y0, y1, outward, COLUMN_WHITE, false);
    } else {
      pushPanel(sink, frame, facade, along, (y0 + y1) / 2, 0.32, y1 - y0, outward + 0.29, COLUMN_WHITE);
    }
  }
}

function pushBalustrade(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  start: number,
  end: number,
  y0: number,
  outward: number,
  intermittent: boolean,
  hex = COLUMN_WHITE,
): void {
  if (end <= start) return;
  const addPanel = (a: number, b: number) => {
    const length = b - a;
    if (length < 0.55) return;
    const center = (a + b) / 2;
    pushFacadeBox(sink, frame, facade, center, length, 0.18, y0 + 0.52, y0 + 0.68, outward, hex);
    pushFacadeBox(sink, frame, facade, center, length, 0.15, y0 + 0.04, y0 + 0.16, outward, hex);
    const posts = Math.max(2, Math.round(length / 0.95));
    const [tx, tz] = uvDir(frame, facade.tu, facade.tv);
    for (let i = 0; i <= posts; i += 1) {
      const along = a + (i / posts) * length;
      const [postX, postZ] = facadePoint(frame, facade, along, outward + 0.07);
      pushOrientedVerticalPanel(sink, postX, postZ, tx, tz, 0.12, y0 + 0.14, y0 + 0.54, hex);
    }
  };
  if (!intermittent) {
    addPanel(start, end);
    return;
  }
  let cursor = start;
  while (cursor < end) {
    addPanel(cursor, Math.min(cursor + 3.2, end));
    cursor += 4.65;
  }
}

function pushOrientedStairs(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  along: number,
  width: number,
  innerOutward: number,
  depth: number,
  stepCount: number,
  topY: number,
  bottomY: number,
  hex: number,
): void {
  const stepDepth = depth / stepCount;
  const supportBottom = Math.min(topY, bottomY) - 0.28;
  for (let i = 0; i < stepCount; i += 1) {
    const t = stepCount === 1 ? 0 : i / (stepCount - 1);
    const y1 = topY + (bottomY - topY) * t;
    const outward = innerOutward + (i + 0.5) * stepDepth;
    const [cx, cz] = facadePoint(frame, facade, along, outward);
    const [tx, tz] = uvDir(frame, facade.tu, facade.tv);
    const treadWidth = width + i * 0.16;
    pushOrientedBox(sink, cx, cz, tx, tz, treadWidth, stepDepth + 0.05, supportBottom, y1, hex);
    pushPanel(
      sink,
      frame,
      facade,
      along,
      y1 - 0.028,
      treadWidth + 0.05,
      0.055,
      innerOutward + (i + 1) * stepDepth + 0.022,
      TRIM_WHITE,
    );
  }
}

const PIXEL_FONT: Record<string, readonly string[]> = {
  S: ["01110", "10001", "10000", "01110", "00001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  Y: ["10001", "01010", "00100", "00100", "00100", "00100", "00100"],
};

function pushPixelText(
  sink: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  text: string,
  centerAlong: number,
  bottomY: number,
  scale: number,
  outward: number,
  hex: number,
): void {
  let cells = 0;
  for (const char of text) cells += char === " " ? 3 : 6;
  cells = Math.max(0, cells - 1);
  let cursor = centerAlong - (cells * scale) / 2;
  for (const char of text) {
    if (char === " ") {
      cursor += 3 * scale;
      continue;
    }
    const glyph = PIXEL_FONT[char];
    if (!glyph) {
      cursor += 6 * scale;
      continue;
    }
    for (let row = 0; row < glyph.length; row += 1) {
      let col = 0;
      while (col < glyph[row]!.length) {
        if (glyph[row]![col] !== "1") {
          col += 1;
          continue;
        }
        const start = col;
        while (col < glyph[row]!.length && glyph[row]![col] === "1") col += 1;
        const runLength = col - start;
        pushPanel(
          sink,
          frame,
          facade,
          cursor + (start + runLength / 2) * scale,
          bottomY + (glyph.length - row - 0.5) * scale,
          Math.max(scale * 0.72, (runLength - 0.28) * scale),
          scale * 0.72,
          outward,
          hex,
        );
      }
    }
    cursor += 6 * scale;
  }
}

function longestNorthEdge(localRing: readonly Vec2[], frame: ShannonFrame): NorthSpec {
  let bestLength = -1;
  let u0 = -19;
  let u1 = 20;
  let v = 50;
  for (let i = 0; i < localRing.length; i += 1) {
    const a = localRing[i]!;
    const b = localRing[(i + 1) % localRing.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length <= bestLength) continue;
    bestLength = length;
    const [au, av] = xzToUv(frame, a[0], a[1]);
    const [bu, bv] = xzToUv(frame, b[0], b[1]);
    u0 = Math.min(au, bu);
    u1 = Math.max(au, bu);
    v = (av + bv) / 2;
  }
  return { centerU: (u0 + u1) / 2, u0, u1, v, width: u1 - u0 };
}

function boundsUv(points: readonly Vec2[], frame: ShannonFrame): { minU: number; maxU: number; minV: number; maxV: number } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of points) {
    const [u, v] = xzToUv(frame, x, z);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

function pushFlaredNorthStairCheeks(
  solid: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  stairWidth: number,
  stairBottom: number,
): void {
  // The University Avenue stair is carried by brick cheek walls whose white
  // copings flare outward as they descend. Two straight runs per side are a
  // low-poly contraction of that curved/scroll-like retaining wall; they replace
  // the former parallel rectangular blocks that read as opaque red barriers.
  for (const side of [-1, 1]) {
    const stations = [
      { along: side * (stairWidth / 2 + 0.52), outward: 2.55, topY: 1.18 },
      { along: side * (stairWidth / 2 + 0.86), outward: 5.35, topY: 0.68 },
      { along: side * (stairWidth / 2 + 1.58), outward: 8.55, topY: 0.34 },
    ] as const;
    for (let index = 0; index + 1 < stations.length; index += 1) {
      const a = stations[index]!;
      const b = stations[index + 1]!;
      const [ax, az] = facadePoint(frame, facade, a.along, a.outward);
      const [bx, bz] = facadePoint(frame, facade, b.along, b.outward);
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz);
      if (length < 0.2) continue;
      const topY = (a.topY + b.topY) / 2;
      const bottomY = stairBottom - 0.44;
      pushOrientedBox(solid, (ax + bx) / 2, (az + bz) / 2, dx, dz, length + 0.22, 0.62, bottomY, topY - 0.15, BRICK_DARK);
      pushOrientedBox(solid, (ax + bx) / 2, (az + bz) / 2, dx, dz, length + 0.28, 0.78, topY - 0.18, topY, COLUMN_WHITE);
    }
  }
}

function addNorthFacade(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  north: NorthSpec,
  skirtDepth: number,
  stairBottom: number,
): void {
  const facade: UvFacade = { u: north.centerU, v: north.v, tu: 1, tv: 0, nu: 0, nv: 1 };
  const half = north.width / 2;

  pushBoxUv(solid, frame, north.centerU, north.v + 1.48, north.width + 6.5, 3.0, -skirtDepth, 0.82, BRICK_DARK);
  pushBoxUv(solid, frame, north.centerU, north.v + 1.48, north.width + 6.8, 3.15, 0.8, 0.96, STONE);
  const stairWidth = Math.min(9.4, north.width * 0.24);
  const stairDepth = 6.2;
  const stairInnerOutward = 2.84;
  const stairTopY = 0.95;
  const railEnd = half + 3.0;
  pushBalustrade(solid, frame, facade, -railEnd, -stairWidth / 2 - 0.55, 0.96, 2.78, false);
  pushBalustrade(solid, frame, facade, stairWidth / 2 + 0.55, railEnd, 0.96, 2.78, false);
  pushOrientedStairs(solid, frame, facade, 0, stairWidth, stairInnerOutward, stairDepth, 8, stairTopY, stairBottom, SHANNON_STEP_STONE);
  pushBoxUv(solid, frame, 0, north.v + stairInnerOutward + stairDepth + 0.42, stairWidth + 1.3, 1.05, stairBottom - 0.05, stairBottom + 0.08, SHANNON_STEP_STONE);
  pushFlaredNorthStairCheeks(solid, frame, facade, stairWidth, stairBottom);
  const railAlongs = [
    -stairWidth / 2 + 0.32,
    0,
    stairWidth / 2 - 0.32,
  ];
  for (const railAlong of railAlongs) {
    const p0 = facadePoint(frame, facade, railAlong, stairInnerOutward + 0.25);
    const p1 = facadePoint(frame, facade, railAlong, stairInnerOutward + stairDepth - 0.25);
    pushBeamBetween(solid, [p0[0], stairTopY + 0.72, p0[1]], [p1[0], stairBottom + 0.7, p1[1]], 0.065, LAMP_DARK);
    for (const fraction of [0.36, 0.74]) {
      const outward = stairInnerOutward + stairDepth * fraction;
      const surfaceY = stairTopY + (stairBottom - stairTopY) * fraction;
      const post = facadePoint(frame, facade, railAlong, outward);
      pushBeamBetween(solid, [post[0], surfaceY + 0.04, post[1]], [post[0], surfaceY + 0.68, post[1]], 0.052, LAMP_DARK);
    }
  }

  const margin = Math.min(half * 0.42, Math.max(6.8, north.width * 0.2));
  const colonnadeStart = -half + margin;
  const colonnadeStep = (half * 2 - margin * 2) / 5;
  const archBase = 9.62;
  const archHeight = 6.86;
  const columnAlong: number[] = [];
  for (let i = 0; i < 6; i += 1) columnAlong.push(colonnadeStart + i * colonnadeStep);
  for (const along of columnAlong) {
    pushNorthPilaster(solid, frame, facade, along, archBase - 0.04, 16.58, 0.08);
  }
  const bayCenters: number[] = [];
  for (let i = 0; i < 5; i += 1) bayCenters.push((columnAlong[i]! + columnAlong[i + 1]!) / 2);
  const lowerWindowWidth = Math.min(1.72, colonnadeStep * 0.38);
  for (const along of bayCenters) {
    pushArchedWindow(solid, glazing, frame, facade, along, archBase, Math.min(4.25, colonnadeStep * 0.66), archHeight, 0.05, true, true);
    pushSimpleRectWindow(solid, glazing, frame, facade, along, 2.42, lowerWindowWidth, 1.48, 0.05);
    pushSimpleRectWindow(solid, glazing, frame, facade, along, 5.62, lowerWindowWidth, 1.72, 0.05);
  }

  const centralHalf = half - margin;
  const portalOffset = Math.min(half - 3.05, centralHalf + 1.75);
  for (const side of [-1, 1]) {
    pushNorthEntrance(solid, glazing, frame, facade, side * portalOffset, 0.98, 0.04, side < 0);
  }
  const sideWindowAlong = half - 3.05;
  for (const side of [-1, 1]) {
    pushSimpleRectWindow(solid, glazing, frame, facade, side * (sideWindowAlong + 0.35), 12.95, 0.68, 5.7, 0.05);
    pushSimpleRectWindow(solid, glazing, frame, facade, side * sideWindowAlong, 2.42, 0.95, 1.48, 0.05);
    pushSimpleRectWindow(solid, glazing, frame, facade, side * sideWindowAlong, 5.62, 0.95, 1.72, 0.05);
  }

  const compositionWidth = centralHalf * 2 + 1.2;
  pushFacadeBox(solid, frame, facade, 0, north.width + 1.0, 0.34, 16.58, 17.42, 0.02, COLUMN_WHITE);
  pushFacadeBox(solid, frame, facade, 0, compositionWidth, 0.46, 16.58, 17.42, 0.18, COLUMN_WHITE);
  pushPanel(solid, frame, facade, 0, 17.515, north.width + 0.9, 0.15, 0.05, SHANNON_SHADOW);
  pushDentils(solid, frame, facade, half + 0.1, 17.42, 17.72, 0.05);
  pushFacadeBox(solid, frame, facade, 0, north.width + 1.35, 0.78, 17.7, 18.22, 0.03, TRIM_WHITE);
  pushFacadeBox(solid, frame, facade, 0, north.width + 0.42, 0.32, NORTH_HEIGHT, NORTH_PARAPET_TOP - 0.16, 0.0, BRICK);
  pushFacadeBox(solid, frame, facade, 0, north.width + 0.72, 0.38, NORTH_PARAPET_TOP - 0.18, NORTH_PARAPET_TOP, 0.02, COLUMN_WHITE);
  pushBalustrade(solid, frame, facade, -half + 1.0, half - 1.0, NORTH_PARAPET_TOP, 0.08, true);
}

interface SouthRegistration {
  centerGradeY: number;
  centerToeGradeY: number;
  leftEndGradeY: number;
  rightEndGradeY: number;
  centerFloorY: number;
  leftEndSillY: number;
  rightEndSillY: number;
  stepOuterY: number;
  plinthBottomY: number;
  sampleCount: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
}

function facadeGradeSamples(
  sampleLocalHeight: (u: number, v: number) => number,
  facade: UvFacade,
  halfWidth: number,
  outward: number,
): number[] {
  const samples: number[] = [];
  for (const fraction of [-0.82, -0.42, 0, 0.42, 0.82]) {
    const along = fraction * halfWidth;
    samples.push(sampleLocalHeight(
      facade.u + facade.tu * along + facade.nu * outward,
      facade.v + facade.tv * along + facade.nv * outward,
    ));
  }
  return samples;
}

function measureSouthRegistration(
  sampleLocalHeight: (u: number, v: number) => number,
  minU: number,
  maxU: number,
  minV: number,
  skirtDepth: number,
): SouthRegistration {
  const centerWidth = 30.5;
  const endWidth = 12.2;
  const center: UvFacade = { u: 1.2, v: minV + 3.05, tu: 1, tv: 0, nu: 0, nv: -1 };
  const leftEnd: UvFacade = { u: minU + endWidth / 2 + 0.25, v: minV, tu: 1, tv: 0, nu: 0, nv: -1 };
  const rightEnd: UvFacade = { u: maxU - endWidth / 2 - 0.25, v: minV, tu: 1, tv: 0, nu: 0, nv: -1 };
  const centerSamples = facadeGradeSamples(sampleLocalHeight, center, centerWidth / 2, 0.62);
  const toeSamples = facadeGradeSamples(sampleLocalHeight, center, centerWidth / 2, 3.85);
  const leftSamples = facadeGradeSamples(sampleLocalHeight, leftEnd, endWidth / 2, 0.62);
  const rightSamples = facadeGradeSamples(sampleLocalHeight, rightEnd, endWidth / 2, 0.62);
  const centerGradeY = median(centerSamples);
  const centerToeGradeY = median(toeSamples);
  const leftEndGradeY = median(leftSamples);
  const rightEndGradeY = median(rightSamples);
  return {
    centerGradeY,
    centerToeGradeY,
    leftEndGradeY,
    rightEndGradeY,
    centerFloorY: clamp(Math.max(centerGradeY + 0.18, centerToeGradeY + 0.12), 0.52, 8.05),
    leftEndSillY: clamp(leftEndGradeY + 0.28, 0.95, 8.18),
    rightEndSillY: clamp(rightEndGradeY + 0.28, 0.95, 8.18),
    stepOuterY: clamp(centerToeGradeY + 0.04, 0, 8.35),
    plinthBottomY: -skirtDepth,
    sampleCount: centerSamples.length + toeSamples.length + leftSamples.length + rightSamples.length,
  };
}

function addSouthSection(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  facade: UvFacade,
  width: number,
  central: boolean,
  registration: SouthRegistration,
  endSillY = 0.95,
): void {
  const half = width / 2;
  const plinthTop = central ? registration.centerFloorY - 0.04 : endSillY - 0.1;
  pushFacadeBox(solid, frame, facade, 0, width + 0.52, 0.48, registration.plinthBottomY, plinthTop, -0.015, BRICK);
  pushFacadeBox(solid, frame, facade, 0, width + 0.68, 0.56, plinthTop, plinthTop + 0.18, -0.005, SHANNON_STONE);
  pushFacadeBox(solid, frame, facade, 0, width + 0.35, 0.3, 0.68, 0.95, 0.02, STONE);
  pushFacadeBox(solid, frame, facade, 0, width + 0.22, 0.24, 3.02, 3.22, 0.02, TRIM_WHITE);
  pushFacadeBox(solid, frame, facade, 0, width + 0.28, 0.28, 9.28, 9.43, 0.02, SHANNON_CREAM);
  pushPanel(solid, frame, facade, 0, 9.505, width + 0.24, 0.17, 0.045, SHANNON_SHADOW);
  pushFacadeBox(solid, frame, facade, 0, width + 0.55, 0.54, 9.58, 10.42, 0.02, SHANNON_CREAM);
  pushDentils(solid, frame, facade, half + 0.1, 10.4, 10.68, 0.04);
  pushFacadeBox(solid, frame, facade, 0, width + 0.8, 0.68, 10.66, 11.08, 0.02, SHANNON_CREAM);
  pushFacadeBox(solid, frame, facade, 0, width + 0.3, 0.28, 11.08, 11.58, 0.0, BRICK);
  pushBalustrade(solid, frame, facade, -half + 0.5, half - 0.5, 11.58, 0.05, false, SHANNON_CREAM);

  if (central) {
    const floorY = registration.centerFloorY;
    const lift = clamp((floorY - 0.52) / 4.4, 0, 1);
    const registeredColumnBase = floorY + 0.14;
    const columnBase = 0.88 + (registeredColumnBase - 0.88) * lift;
    const columnHeight = Math.max(1.25, 8.62 - columnBase);
    const registeredArchBase = floorY + 0.18;
    const archBase = 3.55 + (registeredArchBase - 3.55) * lift;
    const registeredArchHeight = Math.max(1.62, 9.02 - registeredArchBase);
    const archHeight = 5.7 + (registeredArchHeight - 5.7) * lift;
    const doorHeight = clamp(9.02 - floorY, 1.55, 2.34);
    const columns = [-13.2, -8.8, -4.4, 0, 4.4, 8.8, 13.2];
    for (const along of columns) {
      if (along < -half + 0.6 || along > half - 0.6) continue;
      const [x, z] = facadePoint(frame, facade, along, 0.25);
      pushClassicalColumn(solid, x, z, columnBase, columnHeight, 0.3, COLUMN_WHITE, { sides: 10, ux: frame.ux, uz: frame.uz, simple: true });
    }
    for (const along of [-11, -6.6, -2.2, 2.2, 6.6, 11]) {
      pushArchedWindow(solid, glazing, frame, facade, along, archBase, 2.55, archHeight, 0.05, true);
    }
    for (const along of [-4.25, 0, 4.25]) {
      pushDoubleDoor(solid, glazing, frame, facade, along, floorY, 1.72, doorHeight, 0.06);
    }
    pushPixelText(solid, frame, facade, "SHANNON LIBRARY", 0, 9.66, 0.13, 0.34, BRONZE);
    return;
  }

  for (const side of [-1, 1]) {
    pushFacadeBox(solid, frame, facade, side * (half - 0.32), 0.34, 0.22, 0.9, 9.42, 0.04, TRIM_WHITE);
  }
  const hillsideEnd = endSillY > 2.2;
  if (!hillsideEnd) {
    for (const side of [-1, 1]) {
      pushRectWindow(solid, glazing, frame, facade, side * (half - 2.0), 1.82, 0.52, 1.85, 0.05);
    }
    pushArchedWindow(solid, glazing, frame, facade, 0, 3.45, 2.35, 5.55, 0.05);
    return;
  }
  const windowHeight = clamp(9.05 - endSillY, 0.9, 1.55);
  const windowCenterY = endSillY + windowHeight / 2;
  for (const side of [-1, 1]) {
    pushRectWindow(solid, glazing, frame, facade, side * (half - 2.0), windowCenterY, 0.52, windowHeight, 0.05);
  }
  pushRectWindow(solid, glazing, frame, facade, 0, windowCenterY, 1.28, windowHeight, 0.05);
}

function addSouthFacades(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  minU: number,
  maxU: number,
  minV: number,
  registration: SouthRegistration,
): void {
  const center: UvFacade = { u: 1.2, v: minV + 3.05, tu: 1, tv: 0, nu: 0, nv: -1 };
  addSouthSection(solid, glazing, frame, center, 30.5, true, registration);
  const stairWidth = 22.5;
  const stairDepth = 3.4;
  const stairTopY = registration.centerFloorY - 0.06;
  const stairOuterY = registration.stepOuterY;
  pushOrientedStairs(solid, frame, center, 0, stairWidth, 0.45, stairDepth, 6, stairTopY, stairOuterY, SHANNON_STONE);
  const [runX, runZ] = uvDir(frame, center.nu, center.nv);
  const supportBottom = Math.min(stairTopY, stairOuterY) - 0.42;
  const supportTop = Math.max(stairTopY, stairOuterY) + 0.28;
  for (const side of [-1, 1]) {
    const [cheekX, cheekZ] = facadePoint(frame, center, side * (stairWidth / 2 + 0.58), 2.15);
    pushOrientedBox(solid, cheekX, cheekZ, runX, runZ, stairDepth + 0.75, 0.62, supportBottom, supportTop, BRICK_DARK);
  }
  for (const side of [-1, 1]) {
    const railAlong = side * 10.35;
    const p0 = facadePoint(frame, center, railAlong, 0.85);
    const p1 = facadePoint(frame, center, railAlong, 4.05);
    pushBeamBetween(solid, [p0[0], stairTopY + 0.72, p0[1]], [p1[0], stairOuterY + 0.68, p1[1]], 0.065, LAMP_DARK);
    const post = facadePoint(frame, center, railAlong, 2.45);
    const postSurfaceY = stairTopY + (stairOuterY - stairTopY) * ((2.45 - 0.45) / stairDepth);
    pushBeamBetween(solid, [post[0], postSurfaceY + 0.04, post[1]], [post[0], postSurfaceY + 0.72, post[1]], 0.052, LAMP_DARK);
  }
  const endWidth = 12.2;
  for (const side of [-1, 1]) {
    const u = side < 0 ? minU + endWidth / 2 + 0.25 : maxU - endWidth / 2 - 0.25;
    addSouthSection(
      solid,
      glazing,
      frame,
      { u, v: minV, tu: 1, tv: 0, nu: 0, nv: -1 },
      endWidth,
      false,
      registration,
      side < 0 ? registration.leftEndSillY : registration.rightEndSillY,
    );
  }
}

function addSideFacades(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  minU: number,
  maxU: number,
  minV: number,
  skirtDepth: number,
): void {
  const start = minV + 2.1;
  const end = 22.8;
  const length = end - start;
  const centerAlong = (start + end) / 2;
  const projectionWidth = 4.7;
  const projectionCenters = [start + 4.4, end - 4.4];
  const inner0 = projectionCenters[0]! + projectionWidth / 2 + 0.45;
  const inner1 = projectionCenters[1]! - projectionWidth / 2 - 0.45;
  const bayStep = (inner1 - inner0) / 7;
  const columnAlongs = Array.from({ length: 8 }, (_, index) => inner0 + index * bayStep);
  const bayCenters = Array.from({ length: 7 }, (_, index) => columnAlongs[index]! + bayStep / 2);
  const lowerRows = sideLowerWindowRows(skirtDepth);
  const projectionBottom = -skirtDepth + 0.18;
  const fourthFloorWindow = { verticals: [-0.22, 0.22], horizontals: [-0.22, 0.08] } as const;
  const fifthFloorWindow = { verticals: [0], horizontals: [0] } as const;
  const lowerWindow = { verticals: [], horizontals: [0], jackArch: true } as const;
  const projectionLowerWindow = { verticals: [], horizontals: [], jackArch: true } as const;

  for (const side of [-1, 1]) {
    const facade: UvFacade = {
      u: side < 0 ? minU : maxU,
      v: 0,
      tu: 0,
      tv: 1,
      nu: side,
      nv: 0,
    };

    pushFacadeBox(solid, frame, facade, centerAlong, length, 0.26, 0.68, 0.95, 0.02, STONE);
    pushFacadeBox(solid, frame, facade, centerAlong, length, 0.2, 3.72, 3.94, 0.02, TRIM_WHITE);
    pushFacadeBox(solid, frame, facade, centerAlong, length, 0.24, 9.52, 9.82, 0.03, COLUMN_WHITE);
    pushFacadeBox(solid, frame, facade, centerAlong, length, 0.3, 9.82, 10.28, 0.04, TRIM_WHITE);
    pushDentilCourse(solid, frame, facade, start + 0.45, end - 0.45, 10.28, 10.52, 0.36);
    pushFacadeBox(solid, frame, facade, centerAlong, length + 0.18, 0.42, 10.5, 10.9, 0.04, COLUMN_WHITE);

    for (const along of columnAlongs) {
      pushEngagedSideOrder(solid, frame, facade, along, 3.9, 9.58, 0.04);
    }
    for (const along of bayCenters) {
      pushCasedSashWindow(solid, glazing, frame, facade, along, 5.28, 1.06, 1.72, 0.05, fourthFloorWindow);
      pushCasedSashWindow(solid, glazing, frame, facade, along, 8.12, 1.02, 1.34, 0.05, fifthFloorWindow);
      for (const centerY of lowerRows) {
        pushCasedSashWindow(solid, glazing, frame, facade, along, centerY, 0.82, 1.18, 0.05, lowerWindow);
      }
    }

    for (const projectionAlong of projectionCenters) {
      pushFacadeBox(solid, frame, facade, projectionAlong, projectionWidth, 0.24, projectionBottom, 9.55, 0.02, BRICK);
      for (const pilasterSide of [-1, 1]) {
        const pilasterAlong = projectionAlong + pilasterSide * (projectionWidth / 2 - 0.24);
        pushFacadeBox(solid, frame, facade, pilasterAlong, 0.42, 0.28, projectionBottom + 0.17, 9.5, 0.22, BRICK_DARK);
        pushPanel(solid, frame, facade, pilasterAlong, 9.5, 0.58, 0.18, 0.53, STONE);
      }
      pushCasedSashWindow(solid, glazing, frame, facade, projectionAlong, 5.28, 1.08, 1.72, 0.29, {
        ...fourthFloorWindow,
        panelBelow: true,
      });
      pushCasedSashWindow(solid, glazing, frame, facade, projectionAlong, 8.12, 1.02, 1.34, 0.29, {
        ...fifthFloorWindow,
        crossettes: true,
      });
      for (const centerY of lowerRows) {
        for (const offset of [-1.22, 0, 1.22]) {
          pushCasedSashWindow(solid, glazing, frame, facade, projectionAlong + offset, centerY, 0.42, 1.08, 0.29, projectionLowerWindow);
        }
      }
      pushSimpleBalustrade(solid, frame, facade, projectionAlong - projectionWidth / 2 + 0.18, projectionAlong + projectionWidth / 2 - 0.18, 11.58, 0.18);
    }

    for (const along of [start + 0.32, end - 0.32]) {
      pushFacadeBox(solid, frame, facade, along, 0.36, 0.22, projectionBottom + 0.28, 9.55, 0.04, BRICK_DARK);
    }
  }
}

interface FacadeSegment {
  facade: UvFacade;
  length: number;
}

function courtyardFacadeSegments(hole: readonly Vec2[], frame: ShannonFrame): FacadeSegment[] {
  const points = hole.map(([x, z]) => xzToUv(frame, x, z));
  let centerU = 0;
  let centerV = 0;
  for (const [u, v] of points) {
    centerU += u / points.length;
    centerV += v / points.length;
  }
  const segments: FacadeSegment[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const du = b[0] - a[0];
    const dv = b[1] - a[1];
    const length = Math.hypot(du, dv);
    if (length < 3.2) continue;
    const tu = du / length;
    const tv = dv / length;
    const midU = (a[0] + b[0]) / 2;
    const midV = (a[1] + b[1]) / 2;
    const baseNu = -tv;
    const baseNv = tu;
    const towardCenter = (centerU - midU) * baseNu + (centerV - midV) * baseNv;
    const sign = towardCenter >= 0 ? 1 : -1;
    segments.push({
      facade: { u: midU, v: midV, tu, tv, nu: baseNu * sign, nv: baseNv * sign },
      length,
    });
  }
  return segments;
}

function addCourtyardFacades(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  localHoles: readonly Vec2[][],
): void {
  for (const hole of localHoles) {
    const segments = courtyardFacadeSegments(hole, frame);
    let doorSegment: FacadeSegment | undefined;
    for (const segment of segments) {
      if (!doorSegment || segment.length > doorSegment.length) doorSegment = segment;
    }
    for (const segment of segments) {
      const { facade, length } = segment;
      const margin = 0.78;
      const usable = Math.max(0.5, length - margin * 2);
      const bays = Math.max(1, Math.round(usable / 3.8));
      const spacing = usable / bays;
      const width = Math.min(1.08, spacing * 0.34);
      const start = -length / 2 + margin;
      const isDoorSegment = segment === doorSegment;
      for (let bay = 0; bay < bays; bay += 1) {
        const along = start + spacing * (bay + 0.5);
        for (const centerY of [1.86, 5.18, 8.42]) {
          if (isDoorSegment && centerY < 2 && Math.abs(along) < 1.18) continue;
          pushSimpleRectWindow(solid, glazing, frame, facade, along, centerY, width, 1.58, 0.045);
        }
      }
      if (isDoorSegment) {
        pushDoubleDoor(solid, glazing, frame, facade, 0, 0.52, 1.62, 2.24, 0.05);
      }
      pushPanel(solid, frame, facade, 0, 0.68, length - 0.45, 0.12, 0.04, STONE);
      pushPanel(solid, frame, facade, 0, 10.56, length - 0.45, 0.13, 0.04, TRIM_WHITE);
    }
  }
}

function addUpperNorthMassFacades(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  north: NorthSpec,
): void {
  const u0 = north.u0 + 0.18;
  const u1 = north.u1 - 0.18;
  const v0 = north.v - 26.2;
  const v1 = north.v - 0.08;
  const sideLength = v1 - v0;
  const sideCenter = (v0 + v1) / 2;

  for (const side of [-1, 1]) {
    const facade: UvFacade = { u: side < 0 ? u0 : u1, v: 0, tu: 0, tv: 1, nu: side, nv: 0 };
    pushFacadeBox(solid, frame, facade, sideCenter, sideLength - 0.35, 0.22, HISTORIC_HEIGHT - 0.03, HISTORIC_HEIGHT + 0.2, 0.025, STONE);
    pushFacadeBox(solid, frame, facade, sideCenter, sideLength - 0.35, 0.22, 16.54, 16.78, 0.025, TRIM_WHITE);
    pushFacadeBox(solid, frame, facade, sideCenter, sideLength - 0.25, 0.28, 17.68, 18.08, 0.025, COLUMN_WHITE);
    for (const v of [v0 + 0.34, v1 - 0.34]) {
      pushFacadeBox(solid, frame, facade, v, 0.34, 0.2, 0.82, NORTH_HEIGHT - 0.32, 0.025, BRICK_DARK);
    }
    const lowerFacade: UvFacade = { ...facade, u: facade.u + side * 0.24 };
    const first = v0 + 2.5;
    const step = (sideLength - 5) / 4;
    const lowerFirst = v0 + 4.3;
    const lowerStep = (v1 - 2.3 - lowerFirst) / 3;
    for (let bay = 0; bay < 5; bay += 1) {
      const v = first + bay * step;
      pushSimpleArchedWindow(solid, glazing, frame, facade, v, 12.08, 1.5, 4.18, 0.045);
    }
    for (let bay = 0; bay < 4; bay += 1) {
      const v = lowerFirst + bay * lowerStep;
      for (const centerY of [1.9, 5.14, 8.38]) {
        pushSimpleRectWindow(solid, glazing, frame, lowerFacade, v, centerY, 0.96, 1.56, 0.045);
      }
    }
  }

  const centerU = (u0 + u1) / 2;
  const width = u1 - u0 - 0.8;
  const rear: UvFacade = { u: centerU, v: v0, tu: 1, tv: 0, nu: 0, nv: -1 };
  pushFacadeBox(solid, frame, rear, 0, width, 0.22, HISTORIC_HEIGHT - 0.03, HISTORIC_HEIGHT + 0.2, 0.025, STONE);
  pushFacadeBox(solid, frame, rear, 0, width, 0.22, 16.54, 16.78, 0.025, TRIM_WHITE);
  pushFacadeBox(solid, frame, rear, 0, width + 0.1, 0.28, 17.68, 18.08, 0.025, COLUMN_WHITE);
  for (let bay = 0; bay < 7; bay += 1) {
    const along = -width / 2 + 2.15 + bay * ((width - 4.3) / 6);
    pushSimpleRectWindow(solid, glazing, frame, rear, along, 14.55, 1.08, 3.18, 0.045);
    if (bay < 6) {
      pushFacadeBox(solid, frame, rear, along + (width - 4.3) / 12, 0.24, 0.18, HISTORIC_HEIGHT + 0.3, 17.62, 0.02, BRICK_DARK);
    }
  }
}

function northWingEndSegments(
  localOuter: readonly Vec2[],
  frame: ShannonFrame,
  north: NorthSpec,
): FacadeSegment[] {
  const points = localOuter.map(([x, z]) => xzToUv(frame, x, z));
  let centerU = 0;
  let centerV = 0;
  for (const [u, v] of points) {
    centerU += u / points.length;
    centerV += v / points.length;
  }
  const upperSouthV = north.v - 26.2;
  const segments: FacadeSegment[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const du = b[0] - a[0];
    const dv = b[1] - a[1];
    const length = Math.hypot(du, dv);
    if (length < 6 || Math.abs(du) / length < 0.88) continue;
    const midU = (a[0] + b[0]) / 2;
    const midV = (a[1] + b[1]) / 2;
    if (midV < upperSouthV - 0.6 || midV > upperSouthV + 3.4) continue;
    let tu = du / length;
    let tv = dv / length;
    if (tu < 0) {
      tu = -tu;
      tv = -tv;
    }
    const baseNu = -tv;
    const baseNv = tu;
    const awayFromCenter = (midU - centerU) * baseNu + (midV - centerV) * baseNv;
    const sign = awayFromCenter >= 0 ? 1 : -1;
    const nu = baseNu * sign;
    const nv = baseNv * sign;
    if (nv < 0.72) continue;
    segments.push({
      facade: { u: midU, v: midV, tu, tv, nu, nv },
      length,
    });
  }
  return segments;
}

function addNorthWingEndFacades(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  localOuter: readonly Vec2[],
  north: NorthSpec,
): void {
  for (const segment of northWingEndSegments(localOuter, frame, north)) {
    const { facade, length } = segment;
    const margin = 0.9;
    const usable = length - margin * 2;
    const bays = Math.max(2, Math.round(usable / 3.8));
    const spacing = usable / bays;
    const width = Math.min(1.14, spacing * 0.34);
    const start = -length / 2 + margin;
    for (let bay = 0; bay < bays; bay += 1) {
      const along = start + spacing * (bay + 0.5);
      for (const centerY of [1.9, 5.14, 8.38]) {
        pushSimpleRectWindow(solid, glazing, frame, facade, along, centerY, width, 1.62, 0.045);
      }
    }
    pushPanel(solid, frame, facade, 0, 9.62, length - 0.55, 0.14, 0.04, TRIM_WHITE);
    pushPanel(solid, frame, facade, 0, 0.72, length - 0.55, 0.14, 0.04, STONE);
  }
}

function addContinuousRoofEdges(
  solid: Sink,
  frame: ShannonFrame,
  localOuter: readonly Vec2[],
  upperRing: readonly Vec2[],
  north: NorthSpec,
): void {
  const upperSouthV = north.v - 26.2;
  const withinUpperNorth = (a: Vec2, c: Vec2): boolean => {
    const [au, av] = xzToUv(frame, a[0], a[1]);
    const [cu, cv] = xzToUv(frame, c[0], c[1]);
    const u = (au + cu) / 2;
    const v = (av + cv) / 2;
    return u > north.u0 - 0.45 && u < north.u1 + 0.45 && v > upperSouthV + 0.2;
  };
  pushRingWalls(solid, localOuter, 0.68, 0.9, STONE, false, 0.075);
  pushRingWalls(solid, localOuter, 3.04, 3.2, TRIM_WHITE, false, 0.055);
  pushRingWalls(solid, localOuter, 9.4, 9.58, TRIM_WHITE, false, 0.05);
  pushRingWalls(solid, localOuter, 11.04, 11.5, BRICK, false, 0.025, withinUpperNorth);
  pushRingWalls(solid, localOuter, 11.5, 11.64, COLUMN_WHITE, false, 0.035, withinUpperNorth);
  pushRingWalls(solid, upperRing, HISTORIC_HEIGHT - 0.02, HISTORIC_HEIGHT + 0.18, STONE, false, 0.03);
  pushRingWalls(solid, upperRing, 16.56, 16.82, TRIM_WHITE, false, 0.03);
  pushRingWalls(solid, upperRing, 17.72, 18.16, COLUMN_WHITE, false, 0.035);
  pushRingWalls(solid, upperRing, NORTH_HEIGHT, NORTH_PARAPET_TOP - 0.16, BRICK, false, 0.018);
  pushRingWalls(solid, upperRing, NORTH_PARAPET_TOP - 0.16, NORTH_PARAPET_TOP, COLUMN_WHITE, false, 0.026);
}

function addRoofscape(
  solid: Sink,
  glazing: Sink,
  frame: ShannonFrame,
  localHoles: readonly Vec2[][],
  north: NorthSpec,
  minU: number,
  maxU: number,
  minV: number,
): void {
  for (const side of [-1, 1]) {
    const centerU = side < 0 ? minU + 6.5 : maxU - 6.5;
    const centerV = minV + 12.0;
    pushHipRoof(
      solid,
      uvRect(frame, centerU - 5.7, centerV - 7.2, centerU + 5.7, centerV + 7.2),
      HISTORIC_HEIGHT + 0.08,
      1.85,
      ROOF_SLATE,
      ROOF_DARK,
    );
  }

  for (const hole of localHoles) {
    pushRingWalls(solid, hole, HISTORIC_HEIGHT - 0.05, HISTORIC_HEIGHT + 0.34, TRIM_WHITE, true);
    pushPolygonCap(glazing, hole, undefined, HISTORIC_HEIGHT + 0.36, PALE_GLASS);
    const bounds = boundsUv(hole, frame);
    const centerU = (bounds.minU + bounds.maxU) / 2;
    const centerV = (bounds.minV + bounds.maxV) / 2;
    const width = bounds.maxU - bounds.minU;
    const depth = bounds.maxV - bounds.minV;
    for (const fraction of [0.32, 0.68]) {
      pushBoxUv(solid, frame, bounds.minU + width * fraction, centerV, 0.16, depth * 0.86, HISTORIC_HEIGHT + 0.36, HISTORIC_HEIGHT + 0.48, TRIM_WHITE);
    }
    pushBoxUv(solid, frame, centerU, centerV, width * 0.86, 0.16, HISTORIC_HEIGHT + 0.36, HISTORIC_HEIGHT + 0.48, TRIM_WHITE);
  }

  const monitorU = north.centerU;
  const monitorV = north.v - 13.0;
  const monitorWidth = Math.min(29.5, north.width * 0.76);
  const monitorDepth = 3.8;
  const monitorRing = uvRect(frame, monitorU - monitorWidth / 2, monitorV - monitorDepth / 2, monitorU + monitorWidth / 2, monitorV + monitorDepth / 2);
  pushRingWalls(solid, monitorRing, NORTH_HEIGHT, 20.16, BRICK_DARK);
  pushPolygonCap(solid, monitorRing, undefined, 20.16, ROOF_MEMBRANE);
  pushFacadeBox(solid, frame, { u: monitorU, v: monitorV - monitorDepth / 2, tu: 1, tv: 0, nu: 0, nv: -1 }, 0, monitorWidth + 0.3, 0.26, 19.95, 20.24, 0.0, TRIM_WHITE);
  pushFacadeBox(solid, frame, { u: monitorU, v: monitorV + monitorDepth / 2, tu: 1, tv: 0, nu: 0, nv: 1 }, 0, monitorWidth + 0.3, 0.26, 19.95, 20.24, 0.0, TRIM_WHITE);
  for (const side of [-1, 1]) {
    const facade: UvFacade = { u: monitorU, v: monitorV + side * monitorDepth / 2, tu: 1, tv: 0, nu: 0, nv: side };
    for (let i = 0; i < 7; i += 1) {
      const along = -monitorWidth / 2 + 2.5 + i * ((monitorWidth - 5) / 6);
      pushPanel(glazing, frame, facade, along, 19.22, 2.35, 0.68, 0.04, PALE_GLASS);
      pushPanel(solid, frame, facade, along + 1.32, 19.22, 0.09, 0.82, 0.07, TRIM_WHITE);
    }
  }

  const rooftopBlocks: Array<[number, number, number, number, number]> = [
    [minU + 7.4, 10.5, 4.1, 3.2, 1.45],
    [maxU - 7.2, 12.0, 4.4, 3.4, 1.35],
    [maxU - 8.0, minV + 5.0, 3.2, 2.8, 1.2],
  ];
  for (const [u, v, width, depth, height] of rooftopBlocks) {
    pushBoxUv(solid, frame, u, v, width, depth, HISTORIC_HEIGHT, HISTORIC_HEIGHT + height, BRICK_DARK);
    pushBoxUv(solid, frame, u, v, width + 0.18, depth + 0.18, HISTORIC_HEIGHT + height, HISTORIC_HEIGHT + height + 0.14, ROOF_MEMBRANE);
  }
  for (const [u, v] of [[minU + 13, -2], [maxU - 13, 1], [north.centerU - 13, north.v - 6]] as const) {
    pushBoxUv(solid, frame, u, v, 0.82, 0.82, HISTORIC_HEIGHT, HISTORIC_HEIGHT + 1.85, BRICK_DARK);
    pushBoxUv(solid, frame, u, v, 1.0, 1.0, HISTORIC_HEIGHT + 1.85, HISTORIC_HEIGHT + 2.0, ROOF_MEMBRANE);
  }
  for (const [u, v, width] of [[minU + 15, 7.5, 4.4], [maxU - 15, 6.8, 4.2]] as const) {
    pushBoxUv(glazing, frame, u, v, width, 1.3, HISTORIC_HEIGHT + 0.04, HISTORIC_HEIGHT + 0.24, PALE_GLASS);
  }
}

export function buildShannonLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const sourceRing = building?.footprint && building.footprint.length >= 3 ? building.footprint : fallbackFootprint(cx, cz);
  const outerWorld = ensureCCW(sourceRing);
  const frame = shannonFrameFromFootprint(outerWorld);
  const localOuter = outerWorld.map(([x, z]): Vec2 => [x - cx, z - cz]);
  const localHoles = (building?.holes ?? [])
    .filter((hole) => hole.length >= 3)
    .map((hole) => ensureCCW(hole).map(([x, z]): Vec2 => [x - cx, z - cz]));
  const pad = terrain && building ? measureTerrainPad(terrain, outerWorld) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const skirtDepth = Math.max(1.6, pad.skirtDepth);

  const solid = createSink();
  const glazing = createSink();
  const bounds = boundsUv(localOuter, frame);
  const north = longestNorthEdge(localOuter, frame);

  pushRingWalls(solid, localOuter, -skirtDepth, HISTORIC_HEIGHT, BRICK);
  for (const hole of localHoles) pushRingWalls(solid, hole, -0.25, HISTORIC_HEIGHT, BRICK, true);
  pushPolygonCap(solid, localOuter, localHoles, HISTORIC_HEIGHT, ROOF_MEMBRANE);
  pushRingWalls(solid, localOuter, -skirtDepth, 0.72, BRICK_DARK, false, 0.055);

  const upperRing = uvRect(frame, north.u0 + 0.18, north.v - 26.2, north.u1 - 0.18, north.v - 0.08);
  pushRingWalls(solid, upperRing, HISTORIC_HEIGHT, NORTH_HEIGHT, BRICK);
  pushPolygonCap(solid, upperRing, undefined, NORTH_HEIGHT, ROOF_MEMBRANE);
  addContinuousRoofEdges(solid, frame, localOuter, upperRing, north);

  const sampleLocalHeight = (u: number, v: number): number => {
    if (!terrain) return 0;
    const [x, z] = uvToXz(frame, u, v);
    return terrain.sampleHeight(cx + x, cz + z) - pad.base;
  };
  const northStepBottom = Math.max(-2.4, Math.min(0, sampleLocalHeight(north.centerU, north.v + 8.8) - 0.04));
  const southRegistration = measureSouthRegistration(sampleLocalHeight, bounds.minU, bounds.maxU, bounds.minV, skirtDepth);

  addNorthFacade(solid, glazing, frame, north, skirtDepth, northStepBottom);
  addSouthFacades(solid, glazing, frame, bounds.minU, bounds.maxU, bounds.minV, southRegistration);
  addSideFacades(solid, glazing, frame, bounds.minU, bounds.maxU, bounds.minV, skirtDepth);
  addUpperNorthMassFacades(solid, glazing, frame, north);
  addNorthWingEndFacades(solid, glazing, frame, localOuter, north);
  addCourtyardFacades(solid, glazing, frame, localHoles);
  addRoofscape(solid, glazing, frame, localHoles, north, bounds.minU, bounds.maxU, bounds.minV);

  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = "landmark-shannon-library-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
  glass.name = "landmark-shannon-library-glass";
  glass.castShadow = false;
  glass.receiveShadow = true;

  const shannon = new THREE.Group();
  shannon.name = "landmark-shannon-library";
  shannon.userData.features = {
    courtyardHoles: localHoles.length,
    northArchedBays: 5,
    northEngagedPilasters: 6,
    northEntranceDoorPairs: 2,
    northEntrancePortals: 2,
    northStairRails: 3,
    northFlaredStairCheekRuns: 4,
    southDoorPairs: 3,
    southTerrainRegistered: true,
    southRetainingPlinths: 3,
    southEntranceStairSteps: 6,
    southEntablatureShadowGaps: 3,
    facadeReliefDepthMeters: 0.18,
    deepArchedWindowRevealBays: 11,
    sideProjectingPavilions: 4,
    sideEngagedOrders: 16,
    sideSevenBayColonnades: 2,
    sideLowerWindowRows: 3,
    sideParapetBalustrades: 4,
    roofMonitor: true,
    dome: false,
    pediment: false,
  };
  shannon.userData.terrainFit = {
    padBase: pad.base,
    skirtDepth,
    northStepBottom,
    south: {
      centerGradeY: southRegistration.centerGradeY,
      centerToeGradeY: southRegistration.centerToeGradeY,
      leftEndGradeY: southRegistration.leftEndGradeY,
      rightEndGradeY: southRegistration.rightEndGradeY,
      centerFloorY: southRegistration.centerFloorY,
      leftEndSillY: southRegistration.leftEndSillY,
      rightEndSillY: southRegistration.rightEndSillY,
      stepOuterY: southRegistration.stepOuterY,
      plinthBottomY: southRegistration.plinthBottomY,
      sampleCount: southRegistration.sampleCount,
    },
  };
  shannon.userData.evidence = {
    historicSideElevations: {
      url: "https://officearchitect.virginia.edu/sites/officearchitect/files/2020-12/AldermanHSF.pdf",
      note: "UVA Historic Features Survey (2015), pp. 4-7 to 4-10: east and west elevations use two slightly projecting pavilions, seven bays of engaged two-story columns, upper double-hung sash windows, less-ornamented punched lower windows with brick jack arches, a dentilled entablature, and parapet balustrades at the projections.",
    },
    hillsidePlinth: {
      url: "https://www.traditionalbuilding.com/the-edgar-shannon-library-at-the-university-of-virginia-hbra-architects-inc",
      note: "HBRA account: the renovation extends the existing plinth levels emerging from the hillside; the historic building uses Flemish-bond brick, cast stone, painted wood trim, and engaged colonnades on the south, west, and east facades.",
    },
    northFrontage: {
      url: "https://library.virginia.edu/news/2024/depth-look-new-library",
      note: "UVA Library renovation account and photography: University Avenue entrance, opposing doors, terrace, clerestory, enlarged windows, and skylit study courts.",
    },
  };
  shannon.add(body, glass);
  shannon.position.set(cx, 0, cz);
  group.add(shannon);
}
