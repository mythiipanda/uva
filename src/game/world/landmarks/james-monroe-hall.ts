import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, GLASS, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, pushQuadHex } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { ensureCCW } from "../geo";
import {
  MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y,
  MONROE_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y,
  createMonroeTerminationProfile,
  monroeOuterOriginElevationMeters,
  pushMonroeInternalRoofWalls,
  pushMonroeMeasuredRoofscape,
  type MonroeWallTopProfile,
} from "../monroe-measured-roof";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";
import { pushSimpleColumn } from "./fabric";

const RECESSED_GLASS = 0x17252b;
const DOOR_DARK = 0x1d2428;
const LIMESTONE = 0xcfc7b6;

interface MonroeFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface UvExtents {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

function frameFromFootprint(ring: readonly Vec2[]): MonroeFrame {
  let bestLength = -1;
  let vx = 1;
  let vz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > bestLength) {
      bestLength = length;
      vx = dx / length;
      vz = dz / length;
    }
  }
  if (vz < 0) {
    vx = -vx;
    vz = -vz;
  }
  return { ux: vz, uz: -vx, vx, vz };
}

function xzOf(frame: MonroeFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvOf(frame: MonroeFrame, point: readonly number[]): [number, number] {
  return [point[0]! * frame.ux + point[1]! * frame.uz, point[0]! * frame.vx + point[1]! * frame.vz];
}

function uvExtents(frame: MonroeFrame, ring: readonly Vec2[]): UvExtents {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of ring) {
    const [u, v] = uvOf(frame, point);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

function uvRing(frame: MonroeFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function sideUExtentAtV(frame: MonroeFrame, ring: readonly Vec2[], v: number): { minU: number; maxU: number } | null {
  const intersections: number[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const [au, av] = uvOf(frame, ring[i]!);
    const [bu, bv] = uvOf(frame, ring[(i + 1) % ring.length]!);
    if (!((av <= v && bv > v) || (bv <= v && av > v))) continue;
    const t = (v - av) / (bv - av);
    intersections.push(au + (bu - au) * t);
  }
  if (intersections.length < 2) return null;
  return { minU: Math.min(...intersections), maxU: Math.max(...intersections) };
}

function pushUvBox(
  sink: Sink,
  frame: MonroeFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  y0: number,
  y1: number,
  hex: number,
  capHex = hex,
  cap = true,
): void {
  const ring = uvRing(frame, u0, v0, u1, v1);
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1, capHex);
}

function facadeV(frame: MonroeFrame, u0: number, u1: number, v: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, (u0 + u1) / 2, v);
  return {
    index: 0,
    x,
    z,
    tx: frame.ux,
    tz: frame.uz,
    nx: frame.vx * outwardSign,
    nz: frame.vz * outwardSign,
    length: Math.abs(u1 - u0),
  };
}

function facadeU(frame: MonroeFrame, v0: number, v1: number, u: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, u, (v0 + v1) / 2);
  return {
    index: 0,
    x,
    z,
    tx: frame.vx,
    tz: frame.vz,
    nx: frame.ux * outwardSign,
    nz: frame.uz * outwardSign,
    length: Math.abs(v1 - v0),
  };
}

function pushMonroeSashWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  simple = false,
): void {
  pushPanel(solid, frame, along, centerY, width + 0.3, height + 0.3, 0.045, TRIM_WHITE, 0.97);
  pushPanel(glazing, frame, along, centerY, width, height, 0.074, GLASS, 0.96);
  if (simple) return;
  pushPanel(solid, frame, along, centerY, 0.052, height, 0.094, TRIM_WHITE, 1);
  for (const fraction of [-0.18, 0.18]) {
    pushPanel(solid, frame, along, centerY + height * fraction, width, 0.048, 0.096, TRIM_WHITE, 1);
  }
  pushPanel(solid, frame, along, centerY - height / 2 - 0.13, width + 0.38, 0.1, 0.09, STONE, 0.95);
}

function sashOnV(
  solid: Sink,
  glazing: Sink,
  frame: MonroeFrame,
  u0: number,
  u1: number,
  v: number,
  outwardSign: 1 | -1,
  uCenter: number,
  centerY: number,
  width = 1.42,
  height = 2.62,
): void {
  const facade = facadeV(frame, u0, u1, v, outwardSign);
  pushMonroeSashWindow(solid, glazing, facade, uCenter - (u0 + u1) / 2, centerY, width, height);
}

function sashOnU(
  solid: Sink,
  glazing: Sink,
  frame: MonroeFrame,
  v0: number,
  v1: number,
  u: number,
  outwardSign: 1 | -1,
  vCenter: number,
  centerY: number,
  width = 1.28,
  height = 2.48,
): void {
  const facade = facadeU(frame, v0, v1, u, outwardSign);
  pushMonroeSashWindow(solid, glazing, facade, vCenter - (v0 + v1) / 2, centerY, width, height, true);
}

function addEntablatureV(
  solid: Sink,
  frame: MonroeFrame,
  u0: number,
  u1: number,
  v: number,
  outwardSign: 1 | -1,
  wallY: number,
): void {
  const facade = facadeV(frame, u0, u1, v, outwardSign);
  const length = Math.abs(u1 - u0);
  pushPanel(solid, facade, 0, wallY - 0.98, length, 1.72, 0.052, TRIM_WHITE, 0.98);
  pushBoxFrame(solid, facade, 0, 0.02, length + 0.26, 0.34, wallY - 0.26, wallY + 0.02, COLUMN_WHITE);
  pushBoxFrame(solid, facade, 0, 0.015, length + 0.18, 0.24, wallY - 1.86, wallY - 1.62, COLUMN_WHITE);
}

function addWaterTableV(
  solid: Sink,
  frame: MonroeFrame,
  u0: number,
  u1: number,
  v: number,
  outwardSign: 1 | -1,
): void {
  const facade = facadeV(frame, u0, u1, v, outwardSign);
  pushBoxFrame(solid, facade, 0, 0.015, Math.abs(u1 - u0) + 0.16, 0.2, 0.88, 1.1, STONE);
}

function addDoubleDoor(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  along: number,
  baseY: number,
  width: number,
  height: number,
  outwardBoost = 0,
): void {
  pushPanel(solid, facade, along, baseY + height / 2, width + 0.42, height + 0.24, 0.07 + outwardBoost, TRIM_WHITE, 0.98);
  pushPanel(glazing, facade, along, baseY + height / 2, width, height, 0.1 + outwardBoost, DOOR_DARK, 0.92);
  pushPanel(solid, facade, along, baseY + height / 2, 0.07, height, 0.12 + outwardBoost, TRIM_WHITE, 1);
  for (const fraction of [-0.18, 0.18]) {
    pushPanel(solid, facade, along, baseY + height / 2 + height * fraction, width, 0.055, 0.12 + outwardBoost, TRIM_WHITE, 1);
  }
}

function addNorthColonnade(
  solid: Sink,
  glazing: Sink,
  frame: MonroeFrame,
  centerU: number,
  northU0: number,
  northU1: number,
  northV: number,
  wallY: number,
): void {
  const facade = facadeV(frame, northU0, northU1, northV + 0.04, -1);
  const centerAlong = centerU - (northU0 + northU1) / 2;
  const colonnadeHalf = 7.25;
  const porchU0 = centerU - colonnadeHalf;
  const porchU1 = centerU + colonnadeHalf;

  pushUvBox(solid, frame, porchU0 - 0.35, northV - 1.27, porchU1 + 0.35, northV + 0.04, wallY - 1.72, wallY - 0.18, TRIM_WHITE, TRIM_WHITE, false);
  pushUvBox(solid, frame, porchU0 - 0.55, northV - 1.47, porchU1 + 0.55, northV - 1.19, wallY - 0.32, wallY + 0.02, COLUMN_WHITE, COLUMN_WHITE, false);
  pushUvBox(solid, frame, porchU0 - 0.4, northV - 1.33, porchU1 + 0.4, northV - 1.03, wallY - 1.94, wallY - 1.72, COLUMN_WHITE, COLUMN_WHITE, false);

  pushUvBox(solid, frame, porchU0, northV - 1.03, porchU1, northV - 0.06, 4.38, 4.58, LIMESTONE, LIMESTONE, false);
  pushUvBox(solid, frame, porchU0, northV - 1.01, porchU1, northV - 0.87, 4.6, 4.72, TRIM_WHITE, TRIM_WHITE, false);
  pushUvBox(solid, frame, porchU0, northV - 1.01, porchU1, northV - 0.87, 5.12, 5.26, TRIM_WHITE, TRIM_WHITE, false);
  for (const u of [centerU - 6.1, centerU - 4.2, centerU - 2.1, centerU, centerU + 2.1, centerU + 4.2, centerU + 6.1]) {
    pushUvBox(solid, frame, u - 0.055, northV - 0.99, u + 0.055, northV - 0.71, 4.58, 5.28, TRIM_WHITE, TRIM_WHITE, false);
  }
  for (const u of [centerU - 5.15, centerU - 3.15, centerU - 1.05, centerU + 1.05, centerU + 3.15, centerU + 5.15]) {
    pushUvBox(solid, frame, u - 0.045, northV - 0.95, u + 0.045, northV - 0.73, 4.72, 5.12, TRIM_WHITE, TRIM_WHITE, false);
  }

  for (const offset of [-4.85, -1.62, 1.62, 4.85]) {
    const u = centerU + offset;
    const [x, z] = xzOf(frame, u, northV - 0.81);
    pushSimpleColumn(solid, x, z, 0.88, wallY - 1.9, 0.39, COLUMN_WHITE);
    pushUvBox(solid, frame, u - 0.52, northV - 1.37, u + 0.52, northV - 0.27, 0.64, 0.9, STONE, STONE, false);
  }

  for (const offset of [-3.24, 0, 3.24]) {
    pushMonroeSashWindow(solid, glazing, facade, centerAlong + offset, 2.72, 1.18, 2.62);
    pushMonroeSashWindow(solid, glazing, facade, centerAlong + offset, 6.86, 1.18, 2.62);
  }
  addDoubleDoor(solid, glazing, facade, centerAlong, 1.02, 1.72, 2.54);
}

function addSouthEntrance(
  solid: Sink,
  glazing: Sink,
  frame: MonroeFrame,
  centerU: number,
  southU0: number,
  southU1: number,
  southV: number,
): void {
  const facade = facadeV(frame, southU0, southU1, southV - 0.04, 1);
  const along = centerU - (southU0 + southU1) / 2;
  pushPanel(solid, facade, along, 2.92, 3.42, 4.34, 0.075, LIMESTONE, 0.98);
  pushPanel(solid, facade, along, 2.82, 2.72, 3.82, 0.105, TRIM_WHITE, 0.99);
  pushPanel(glazing, facade, along, 3.58, 1.88, 0.92, 0.13, RECESSED_GLASS, 0.95);
  for (const offset of [-0.58, 0, 0.58]) {
    pushPanel(solid, facade, along + offset, 3.58, 0.055, 0.92, 0.15, TRIM_WHITE, 1);
  }
  for (const y of [3.36, 3.8]) {
    pushPanel(solid, facade, along, y, 1.88, 0.052, 0.15, TRIM_WHITE, 1);
  }
  addDoubleDoor(solid, glazing, facade, along, 0.98, 1.86, 2.36, 0.055);
  pushBoxFrame(solid, facade, along, 0.02, 3.72, 0.3, 4.86, 5.12, LIMESTONE);
  pushPanel(solid, facade, along, 5.0, 2.55, 0.24, 0.16, LIMESTONE, 0.92);
}

function addFacadeWindows(
  solid: Sink,
  glazing: Sink,
  frame: MonroeFrame,
  extents: UvExtents,
  outerRing: readonly Vec2[],
  northU0: number,
  northU1: number,
  wallY: number,
): void {
  const centerU = (northU0 + northU1) / 2;
  const northV = extents.minV + 0.04;
  const southV = extents.maxV - 1.58;

  for (const u of [northU0 + 2.45, northU1 - 2.45]) {
    sashOnV(solid, glazing, frame, northU0, northU1, northV, -1, u, 2.72);
    sashOnV(solid, glazing, frame, northU0, northU1, northV, -1, u, 6.86);
  }

  const connectorWest = (extents.minU + northU0) / 2;
  const connectorEast = (extents.maxU + northU1) / 2;
  for (const u of [connectorWest, connectorEast]) {
    sashOnV(solid, glazing, frame, extents.minU, extents.maxU, extents.minV + 4.65, -1, u, 2.42, 1.08, 2.05);
    sashOnV(solid, glazing, frame, extents.minU, extents.maxU, extents.minV + 4.65, -1, u, 6.1, 0.92, 1.28);
  }

  const westWingU0 = extents.minU + 0.35;
  const westWingU1 = northU0 - 3.1;
  const eastWingU0 = northU1 + 3.4;
  const eastWingU1 = extents.maxU - 0.35;
  for (const fraction of [0.32, 0.68]) {
    const westU = westWingU0 + (westWingU1 - westWingU0) * fraction;
    sashOnV(solid, glazing, frame, westWingU0, westWingU1, extents.minV + 0.7, -1, westU, 2.72);
    sashOnV(solid, glazing, frame, westWingU0, westWingU1, extents.minV + 0.7, -1, westU, 6.86);
    const eastU = eastWingU0 + (eastWingU1 - eastWingU0) * fraction;
    sashOnV(solid, glazing, frame, eastWingU0, eastWingU1, extents.minV + 1.55, -1, eastU, 2.72);
    sashOnV(solid, glazing, frame, eastWingU0, eastWingU1, extents.minV + 1.55, -1, eastU, 6.86);
  }

  const southU0 = centerU - 15.2;
  const southU1 = centerU + 15.2;
  for (const offset of [-12.1, -8.1, -4.1, 4.1, 8.1, 12.1]) {
    const u = centerU + offset;
    sashOnV(solid, glazing, frame, southU0, southU1, southV, 1, u, 2.72);
    sashOnV(solid, glazing, frame, southU0, southU1, southV, 1, u, 6.86);
  }
  sashOnV(solid, glazing, frame, southU0, southU1, southV, 1, centerU, 6.86, 1.5, 2.7);

  const southWestU0 = centerU - 29.4;
  const southWestU1 = centerU - 17.6;
  const southEastU0 = centerU + 17.6;
  const southEastU1 = centerU + 29.2;
  const southWestV = extents.maxV - 0.9;
  const southEastV = extents.maxV - 0.2;
  for (const offset of [-24.8, -20.4]) {
    const u = centerU + offset;
    sashOnV(solid, glazing, frame, southWestU0, southWestU1, southWestV, 1, u, 2.72);
    sashOnV(solid, glazing, frame, southWestU0, southWestU1, southWestV, 1, u, 6.86);
  }
  for (const offset of [20.4, 24.8]) {
    const u = centerU + offset;
    sashOnV(solid, glazing, frame, southEastU0, southEastU1, southEastV, 1, u, 2.72);
    sashOnV(solid, glazing, frame, southEastU0, southEastU1, southEastV, 1, u, 6.86);
  }

  const sideV0 = extents.minV + 6.0;
  const sideV1 = extents.maxV - 6.0;
  for (const side of [-1, 1] as const) {
    for (const fraction of [0.1, 0.32, 0.58, 0.82]) {
      const v = sideV0 + (sideV1 - sideV0) * fraction;
      const sideExtent = sideUExtentAtV(frame, outerRing, v);
      if (!sideExtent) continue;
      const u = side < 0 ? sideExtent.minU : sideExtent.maxU;
      sashOnU(solid, glazing, frame, sideV0, sideV1, u, side, v, 2.72);
      sashOnU(solid, glazing, frame, sideV0, sideV1, u, side, v, 6.86);
    }
  }

  addEntablatureV(solid, frame, northU0, northU1, northV, -1, wallY);
  addEntablatureV(solid, frame, southU0, southU1, southV, 1, wallY);
  addEntablatureV(solid, frame, southWestU0, southWestU1, southWestV, 1, wallY);
  addEntablatureV(solid, frame, southEastU0, southEastU1, southEastV, 1, wallY);
  addWaterTableV(solid, frame, northU0, northU1, northV, -1);
  addWaterTableV(solid, frame, southU0, southU1, southV, 1);
  addWaterTableV(solid, frame, southWestU0, southWestU1, southWestV, 1);
  addWaterTableV(solid, frame, southEastU0, southEastU1, southEastV, 1);
  addNorthColonnade(solid, glazing, frame, centerU, northU0, northU1, northV, wallY);
  addSouthEntrance(solid, glazing, frame, centerU, southU0, southU1, southV);
}

function localHoleRing(hole: readonly Vec2[], cx: number, cz: number): Vec2[] {
  return hole.map(([x, z]) => [x - cx, z - cz] as Vec2);
}

function northFacadeURange(frame: MonroeFrame, ring: readonly Vec2[], extents: UvExtents): [number, number] {
  const threshold = extents.minV + 0.95;
  let bestLength = -1;
  let best: [number, number] | null = null;
  for (let i = 0; i < ring.length; i += 1) {
    const [au, av] = uvOf(frame, ring[i]!);
    const [bu, bv] = uvOf(frame, ring[(i + 1) % ring.length]!);
    if (av > threshold || bv > threshold) continue;
    const length = Math.abs(bu - au);
    if (length > bestLength) {
      bestLength = length;
      best = [Math.min(au, bu), Math.max(au, bu)];
    }
  }
  if (best) return best;
  return [extents.minU + 17.2, extents.maxU - 16.1];
}

/** Emit one vertical shell/courtyard wall whose top follows the measured piecewise
 * roof-termination profile. The ring XY and inset semantics are identical to the prior
 * uniform extrusion; only the previously false scalar wallplate is replaced. */
function pushMonroeProfiledWalls(
  sink: Sink,
  outline: readonly Vec2[],
  y0: number,
  profile: MonroeWallTopProfile,
  hex: number,
  inset = 0,
): void {
  const ring = ensureCCW(outline);
  for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
    const a = ring[edgeIndex]!;
    const c = ring[(edgeIndex + 1) % ring.length]!;
    const ex = c[0] - a[0];
    const ez = c[1] - a[1];
    const length = Math.hypot(ex, ez);
    if (length < 1e-6) continue;
    const nx = ez / length;
    const nz = -ex / length;
    const stops = [0, ...profile.breakpointsForEdge(edgeIndex), 1];
    for (let index = 0; index + 1 < stops.length; index += 1) {
      const t0 = stops[index]!;
      const t1 = stops[index + 1]!;
      if (t1 - t0 < 1e-7) continue;
      const x0 = a[0] + ex * t0 - nx * inset;
      const z0 = a[1] + ez * t0 - nz * inset;
      const x1 = a[0] + ex * t1 - nx * inset;
      const z1 = a[1] + ez * t1 - nz * inset;
      const top0 = Math.max(y0 + 0.02, profile.heightAtEdge(edgeIndex, t0));
      const top1 = Math.max(y0 + 0.02, profile.heightAtEdge(edgeIndex, t1));
      pushQuadHex(
        sink,
        [x0, y0, z0],
        [x0, top0, z0],
        [x1, top1, z1],
        [x1, y0, z1],
        [nx, 0, nz],
        hex,
      );
    }
  }
}

export function buildJamesMonroeHallLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = ensureCCW(localRing(building, cx, cz, 86, 72, 0.035));
  const holes = building?.holes
    ?.map((hole) => ensureCCW(localHoleRing(hole, cx, cz)))
    .filter((hole) => hole.length >= 3) ?? [];
  const frame = frameFromFootprint(localOuter);
  const extents = uvExtents(frame, localOuter);
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 4.8 };
  const skirtDepth = Math.max(4.8, pad.skirtDepth);
  // This remains only the nominal photographic facade-detail datum. It is no
  // longer a wallplate or roof ownership height.
  const wallY = 10.8;
  const outerOriginElevation = monroeOuterOriginElevationMeters(terrain);
  const measuredPadBase = terrain ? pad.base : MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y;
  const terminationVerticalOffset = MONROE_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y - (outerOriginElevation + measuredPadBase);
  const outerTermination = createMonroeTerminationProfile(localOuter, "outerShell", cx, cz, Infinity, terminationVerticalOffset);
  const courtyardTermination = holes.length > 0
    ? createMonroeTerminationProfile(holes[0]!, "courtyardRing", cx, cz, Infinity, terminationVerticalOffset)
    : undefined;

  const solid = createSink();
  const glazing = createSink();
  pushMonroeProfiledWalls(solid, localOuter, -skirtDepth, outerTermination, BRICK, -0.025);
  for (const hole of holes) {
    if (!courtyardTermination) continue;
    pushMonroeProfiledWalls(solid, hole, -skirtDepth, courtyardTermination, BRICK_DARK, 0.018);
  }

  const measuredRoofTriangles = pushMonroeMeasuredRoofscape(solid, cx, cz, measuredPadBase, outerOriginElevation, ROOF_SLATE);
  const measuredInternalTransitionTriangles = pushMonroeInternalRoofWalls(solid, cx, cz, measuredPadBase, outerOriginElevation, BRICK_DARK);

  const [northU0, northU1] = northFacadeURange(frame, localOuter, extents);
  // Facade/fenestration ownership is outside this narrow roof lane. Keep the
  // inherited photographic detail intact rather than clipping or redesigning it;
  // the cost ceiling is instead met by evidence-bounded roof closure.
  addFacadeWindows(solid, glazing, frame, extents, localOuter, northU0, northU1, wallY);

  finishLandmark(
    group,
    "landmark-james-monroe-hall",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      relationFootprintPreservesCourtyardHole: holes.length === 1,
      measuredOsmHeightTagMeters: building?.height ?? 15.7,
      georgianRevivalMassing: true,
      brickPunchedOpenings: true,
      paintedWhiteClassicalTrim: true,
      monumentalNorthColonnade: true,
      northColonnadeColumns: 4,
      recessedSecondFloorBalcony: true,
      southStoneEntranceSurround: true,
      latticeTransomSuggested: true,
      raisedWaterTable: true,
      continuousClassicalEntablature: true,
      hippedSlateRoofscape: true,
      straightSkeletonRoof: false,
      uniformSkeletonRoofSuppressedForShell: true,
      measuredLidarRoofscape: true,
      measuredRoofPlaneCount: 32,
      measuredRoofFaceTriangles: measuredRoofTriangles,
      measuredInternalRoofTransitionTriangles: measuredInternalTransitionTriangles,
      piecewiseMeasuredWalltopTermination: true,
      courtyardLowRoofsPreserved: true,
      sideElevationsSelectivelyFenestrated: true,
      balfourAdditionMassingIntegrated: true,
      measuredHeightEvidence: true,
      uncertainty: "window rhythm, cornice depth, balcony lattice, entrance joinery, occluded vertical-wall XY, membrane seams, gutters, rooftop equipment, and sparse lidar fragments 28/29/30 remain uncertain; facade detail is inherited photographic simplification outside this roof lane and may intersect measured roof ownership where the prior facade datum was too high",
    },
    [
      "OpenStreetMap relation/4167951 — measured multipolygon footprint with outer way/44528193, inner courtyard way/44528373, brick material, hipped roof role, 15.7 m height tag, and McCormick Road address",
      "OpenStreetMap entrance nodes 3455078050 and 3455078053 — entrance=main evidence for principal access points",
      "https://officearchitect.virginia.edu/sites/officearchitect/files/2025-06/2025UVAHPFP.pdf — 2025 UVA Historic Preservation Framework Plan: Monroe Hall context, Alderman Quad addition relationship, and importance classification",
      "https://commons.wikimedia.org/wiki/File:Monroe_Hall,_UVA_(2026).jpg — north elevation photograph: red brick, colossal white four-column portico, recessed balcony, tall sash windows, entablature, and slate roof",
      "https://commons.wikimedia.org/wiki/File:Monroehall.jpg — south entrance photograph: limestone/white surround, Monroe Hall entablature, lattice transom, double doors, and regular sash-window hierarchy",
      "https://commons.wikimedia.org/wiki/File:Monroe_Hall.JPG — frontal south facade photograph corroborating symmetrical punched openings, raised brick water table, pale trim, and broad classical entablature",
      "https://commons.wikimedia.org/wiki/File:Univ._VA_Monroe_Hall_IMG_4268.JPG — second corroborating entrance/facade photograph",
      "McIntire School centennial/addition history and UVA Board of Visitors facility records — Balfour Addition dating and integration context used only for massing interpretation, not as dimensional evidence",
    ],
    {
      evidenceQuality: "measured-osm-multipolygon-and-height-plus-complete-lidar-roof-plane-segmentation; facade-detail-derived-not-dimensioned",
      provenance: {
        measured: "OSM relation footprint/courtyard ring, material=brick, roof=hipped, height=15.7, main-entrance node tags, terrain pad, R5MONROEEV0 32-plane LAZ roofscape and piecewise walltop termination",
        derived: "deterministic measured plane arrangement clipped to unchanged shell/courtyard ownership, live terrain/provenance vertical registration, and measured wall-backed vertical transitions",
        inferred: "two principal raised stories above a water table, broad white entablature, sash rhythm, and integrated addition massing",
        authoredDesign: "low-poly simplification of columns, balcony lattice, transom lattice, sash muntins, entrance surround, cornice projection, and selective side windows; no facade redesign in this roof lane",
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          nominalFacadeDetailDatumY: wallY,
          measuredOuterWalltopMinY: outerTermination.minimumY,
          measuredOuterWalltopMaxY: outerTermination.maximumY,
          measuredCourtyardWalltopMinY: courtyardTermination?.minimumY ?? null,
          measuredCourtyardWalltopMaxY: courtyardTermination?.maximumY ?? null,
          nominalRoofPeakUpperBound: building?.height ?? 15.7,
        },
      },
      includeTriangleBudget: true,
    },
  );
}
