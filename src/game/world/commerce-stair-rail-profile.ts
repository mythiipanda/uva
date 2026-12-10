import type { Vec2 } from "@/types/world";
import type { MeasuredStairRun } from "./steps";

/** Measured Commerce stair ways owned by the evidence-bounded rail family. */
export const COMMERCE_MEASURED_STAIR_RAIL_IDS = Object.freeze([
  "w341343968",
  "w341343974",
  "w339366938",
] as const);

export interface CommerceStairCenterline {
  points: Vec2[];
  cumulative: number[];
  length: number;
}

export interface CommerceStairFrame {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

export function createCommerceStairCenterline(points: readonly Vec2[]): CommerceStairCenterline | null {
  if (points.length < 2) return null;
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
    cumulative.push(length);
  }
  return length > 1e-6 ? { points: [...points], cumulative, length } : null;
}

export function commerceStairFrameAt(centerline: CommerceStairCenterline, station: number): CommerceStairFrame {
  const clamped = Math.max(0, Math.min(centerline.length, station));
  let index = 0;
  while (index < centerline.cumulative.length - 2 && centerline.cumulative[index + 1]! < clamped) index += 1;
  const a = centerline.points[index]!;
  const b = centerline.points[index + 1]!;
  const segmentStart = centerline.cumulative[index]!;
  const segmentLength = Math.max(1e-7, centerline.cumulative[index + 1]! - segmentStart);
  const t = (clamped - segmentStart) / segmentLength;
  let dx = (b[0] - a[0]) / segmentLength;
  let dz = (b[1] - a[1]) / segmentLength;
  if (index > 0 && index < centerline.points.length - 1 && (clamped - segmentStart < 1e-6 || segmentLength - (clamped - segmentStart) < 1e-6)) {
    const before = centerline.points[index - 1]!;
    const at = centerline.points[clamped - segmentStart < 1e-6 ? index : index + 1]!;
    const after = centerline.points[Math.min(centerline.points.length - 1, (clamped - segmentStart < 1e-6 ? index : index + 1) + 1)]!;
    const bx = at[0] - before[0];
    const bz = at[1] - before[1];
    const cx = after[0] - at[0];
    const cz = after[1] - at[1];
    const bl = Math.hypot(bx, bz);
    const cl = Math.hypot(cx, cz);
    if (bl > 1e-7 && cl > 1e-7) {
      dx = (bx / bl + cx / cl) * 0.5;
      dz = (bz / bl + cz / cl) * 0.5;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
    }
  }
  return {
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    nx: dz,
    nz: -dx,
  };
}

export function stairProfilePoint(run: MeasuredStairRun, centerline: CommerceStairCenterline, station: number, terrainY: number) {
  const chord = run.startY + run.signedRise * (station / centerline.length);
  const structuralDepth = Math.max(0.42, run.riserHeight * 1.5);
  return {
    topY: Math.max(chord + run.riserHeight * 0.5 + 0.018, terrainY + 0.025),
    bottomY: Math.min(chord - structuralDepth, terrainY - 0.16),
  };
}

export interface CommerceRailNode {
  station: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  outwardX: number;
  outwardZ: number;
  capY: number;
  capSlope: number;
}

export const COMMERCE_RAIL_HEIGHT_METERS = 0.94;
export const COMMERCE_RAIL_TOP_THICKNESS_METERS = 0.064;
export const COMMERCE_RAIL_TOP_WIDTH_METERS = 0.07;
export const COMMERCE_RAIL_VERTICAL_CUE_SPACING_METERS = 0.48;
export const COMMERCE_RAIL_MOUNT_CLEARANCE_METERS = 0.008;
export const COMMERCE_RAIL_VERTICAL_THICKNESS_OFFSET_METERS = 0.003;
export const COMMERCE_RAIL_CENTER_FROM_HALF_WIDTH_METERS = 0.105;
export const COMMERCE_MASONRY_FACE_FROM_HALF_WIDTH_METERS = 0.176;

export function createCommerceRailNodes(
  run: MeasuredStairRun,
  centerline: CommerceStairCenterline,
  side: -1 | 1,
): CommerceRailNode[] {
  const profile = side < 0 ? run.sideProfiles.negative : run.sideProfiles.positive;
  const halfWidth = run.width / 2;
  const railOffset = side * (halfWidth + COMMERCE_RAIL_CENTER_FROM_HALF_WIDTH_METERS);
  const nodes = profile.map((sample) => {
    const frame = commerceStairFrameAt(centerline, sample.station);
    const masonry = stairProfilePoint(run, centerline, sample.station, sample.terrainY);
    // Center the metal line on the pale cheek cap. The measured masonry cap
    // spans roughly halfWidth-0.015 through halfWidth+0.215, so +0.105 sits
    // inside that ownership rather than in the walkable tread width.
    return {
      station: sample.station,
      x: frame.x + frame.nx * railOffset,
      z: frame.z + frame.nz * railOffset,
      tx: -frame.nz,
      tz: frame.nx,
      outwardX: frame.nx * side,
      outwardZ: frame.nz * side,
      capY: masonry.topY + 0.03,
      capSlope: 0,
    };
  });
  for (let index = 0; index < nodes.length; index += 1) {
    const before = nodes[Math.max(0, index - 1)]!;
    const after = nodes[Math.min(nodes.length - 1, index + 1)]!;
    const horizontal = Math.hypot(after.x - before.x, after.z - before.z);
    nodes[index]!.capSlope = horizontal > 1e-7 ? (after.capY - before.capY) / horizontal : 0;
  }
  return nodes;
}

export function commerceRailNodeAt(nodes: readonly CommerceRailNode[], station: number): CommerceRailNode {
  const clamped = Math.max(0, Math.min(nodes[nodes.length - 1]!.station, station));
  let index = 0;
  while (index < nodes.length - 2 && nodes[index + 1]!.station < clamped) index += 1;
  const a = nodes[index]!;
  const b = nodes[index + 1]!;
  const span = Math.max(1e-7, b.station - a.station);
  const t = Math.max(0, Math.min(1, (clamped - a.station) / span));
  const lerp = (av: number, bv: number) => av + (bv - av) * t;
  let tx = lerp(a.tx, b.tx);
  let tz = lerp(a.tz, b.tz);
  const tl = Math.hypot(tx, tz) || 1;
  tx /= tl;
  tz /= tl;
  let outwardX = lerp(a.outwardX, b.outwardX);
  let outwardZ = lerp(a.outwardZ, b.outwardZ);
  const ol = Math.hypot(outwardX, outwardZ) || 1;
  outwardX /= ol;
  outwardZ /= ol;
  return {
    station: clamped,
    x: lerp(a.x, b.x),
    z: lerp(a.z, b.z),
    tx,
    tz,
    outwardX,
    outwardZ,
    capY: lerp(a.capY, b.capY),
    capSlope: lerp(a.capSlope, b.capSlope),
  };
}
