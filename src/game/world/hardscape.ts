import type { Vec2, WorldLine, WorldLineSurface } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  CONCRETE,
  PARKING,
  PATH,
  PATH_BLEND,
  PATH_EDGE,
  PLAZA,
  ROAD,
  ROAD_EDGE,
  SPORTS,
  STONE,
  WOOD_AREA,
} from "../materials/palette";
import type { SinkResolver } from "../render/merge";
import { pushDashedRibbonTo, pushFlatRibbonTo } from "./ribbons";

export const CROSSWALK_PAINT = 0xd9d4c7;
export const CROSSING_PLATE_Y = 0.1;
export const CROSSING_STRIPE_Y = 0.116;
export const PATH_SURFACE_JOINT_Y = 0.082;

const ASPHALT_PATH = 0x555b61;
const CONCRETE_ROAD = 0x70736e;
const GRAVEL_PATH = 0x8a8069;
const UNPAVED_PATH = 0x807359;
const CONTROL_JOINT = 0x716e66;

function isHardSurface(surface: WorldLineSurface | undefined): boolean {
  return surface === "asphalt" || surface === "concrete" || surface === "paving-stones" || surface === "brick" || surface === "paved" || surface === "wood" || surface === "synthetic" || surface === "metal";
}

function isSoftSurface(surface: WorldLineSurface | undefined): boolean {
  return surface === "gravel" || surface === "unpaved" || surface === "grass";
}

export function pathSurfaceColor(line: WorldLine): number {
  switch (line.circulation?.surface) {
    case "asphalt":
      return ASPHALT_PATH;
    case "concrete":
      return CONCRETE;
    case "paving-stones":
    case "paved":
      return PLAZA;
    case "brick":
      return BRICK;
    case "gravel":
      return GRAVEL_PATH;
    case "unpaved":
    case "grass":
      return UNPAVED_PATH;
    case "wood":
      return WOOD_AREA;
    case "synthetic":
      return SPORTS;
    case "metal":
      return STONE;
    default:
      break;
  }
  const feature = line.circulation?.feature;
  if (feature === "sidewalk" || feature === "pedestrian" || feature === "corridor") return CONCRETE;
  if (feature === "cycleway") return ASPHALT_PATH;
  if (feature === "crossing") return ROAD;
  return line.width >= 4.5 ? PLAZA : PATH;
}

export function pathEdgeColor(line: WorldLine, centralLawn: boolean): number {
  const surface = line.circulation?.surface;
  if (surface === "brick") return BRICK_DARK;
  if (surface === "asphalt") return ROAD_EDGE;
  if (surface === "gravel" || surface === "unpaved" || surface === "grass") return PATH_BLEND;
  if (surface === "wood") return WOOD_AREA;
  if (surface === "metal") return STONE;
  if (centralLawn && (surface === undefined || surface === "paving-stones" || surface === "paved")) return BRICK_DARK;
  return PATH_EDGE;
}

export function usesConstructedPathEdge(line: WorldLine): boolean {
  const surface = line.circulation?.surface;
  if (isHardSurface(surface)) return true;
  if (isSoftSurface(surface)) return false;
  const feature = line.circulation?.feature;
  return feature === "footway" || feature === "sidewalk" || feature === "cycleway" || feature === "pedestrian" || feature === "corridor" || feature === "steps" || feature === "crossing";
}

interface PathJointSpec {
  spacing: number;
  depth: number;
  hex: number;
}

export function pathSurfaceJointSpec(line: WorldLine): PathJointSpec | null {
  const surface = line.circulation?.surface;
  if (surface === "concrete") return { spacing: 4.2, depth: 0.038, hex: CONTROL_JOINT };
  if (surface === "paving-stones" || surface === "paved") return { spacing: 1.38, depth: 0.026, hex: CONTROL_JOINT };
  if (surface === "brick") return { spacing: 0.64, depth: 0.022, hex: BRICK_DARK };
  if (surface !== undefined) return null;
  const feature = line.circulation?.feature;
  if (feature === "sidewalk" || feature === "pedestrian" || feature === "corridor") return { spacing: 4.2, depth: 0.038, hex: CONTROL_JOINT };
  return null;
}

export function pushPathSurfaceJointsTo(
  points: readonly Vec2[],
  width: number,
  spec: PathJointSpec,
  sinkFor: SinkResolver,
): number {
  if (points.length < 2 || width < 1.1 || spec.spacing <= 0) return 0;
  const cumulative = [0];
  let length = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    length += Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
    cumulative.push(length);
  }
  if (length < spec.spacing * 1.35) return 0;

  const inset = Math.min(0.08, width * 0.08);
  const half = Math.max(0.2, width / 2 - inset);
  let count = 0;
  for (let station = spec.spacing; station < length - 0.42; station += spec.spacing) {
    let index = 0;
    while (index < cumulative.length - 2 && cumulative[index + 1]! < station) index += 1;
    const a = points[index]!;
    const b = points[index + 1]!;
    const segmentLength = Math.max(1e-7, cumulative[index + 1]! - cumulative[index]!);
    const t = (station - cumulative[index]!) / segmentLength;
    const cx = a[0] + (b[0] - a[0]) * t;
    const cz = a[1] + (b[1] - a[1]) * t;
    const ux = (b[0] - a[0]) / segmentLength;
    const uz = (b[1] - a[1]) / segmentLength;
    const nx = uz;
    const nz = -ux;
    pushFlatRibbonTo(
      [
        [cx + nx * half, cz + nz * half],
        [cx - nx * half, cz - nz * half],
      ],
      spec.depth,
      PATH_SURFACE_JOINT_Y,
      spec.hex,
      sinkFor,
    );
    count += 1;
  }
  return count;
}

export function roadSurfaceColor(line: WorldLine): number {
  switch (line.circulation?.surface) {
    case "concrete":
      return CONCRETE_ROAD;
    case "paving-stones":
      return PLAZA;
    case "brick":
      return BRICK_DARK;
    case "gravel":
    case "unpaved":
      return GRAVEL_PATH;
    case "paved":
    case "asphalt":
    default:
      return ROAD;
  }
}

export function usesConstructedRoadEdge(line: WorldLine): boolean {
  const surface = line.circulation?.surface;
  return surface !== "gravel" && surface !== "unpaved" && surface !== "grass";
}

function crossingPlateColor(surface: WorldLineSurface | undefined): number {
  switch (surface) {
    case "concrete":
      return CONCRETE;
    case "paving-stones":
    case "paved":
      return PLAZA;
    case "brick":
      return BRICK;
    case "gravel":
    case "unpaved":
      return GRAVEL_PATH;
    case "asphalt":
    default:
      return PARKING;
  }
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 0; i < points.length - 1; i += 1) length += Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
  return length;
}

function endBarPoints(points: readonly Vec2[], width: number, depth: number, end: "start" | "end"): Vec2[] | null {
  if (points.length < 2) return null;
  const a = end === "start" ? points[0]! : points[points.length - 1]!;
  const b = end === "start" ? points[1]! : points[points.length - 2]!;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return null;
  const ux = dx / length;
  const uz = dz / length;
  const nx = uz;
  const nz = -ux;
  const cx = a[0] + ux * depth * 0.55;
  const cz = a[1] + uz * depth * 0.55;
  const half = width / 2;
  return [
    [cx + nx * half, cz + nz * half],
    [cx - nx * half, cz - nz * half],
  ];
}

export function pushPedestrianCrossingTo(
  points: readonly Vec2[],
  width: number,
  surface: WorldLineSurface | undefined,
  detailed: boolean,
  sinkFor: SinkResolver,
  tintSeed = 0,
): void {
  if (points.length < 2 || width <= 0) return;
  pushFlatRibbonTo(points, width, CROSSING_PLATE_Y, crossingPlateColor(surface), sinkFor, tintSeed);
  if (!detailed) return;
  const length = polylineLength(points);
  if (length < 2.4) return;

  const stripeWidth = Math.min(0.16, Math.max(0.1, width * 0.075));
  const inset = Math.min(0.08, width * 0.04);
  const lateralOffset = width / 2 - inset - stripeWidth / 2;
  const endMargin = Math.min(0.16, length * 0.08);
  for (const side of [-1, 1] as const) {
    pushDashedRibbonTo(points, stripeWidth, CROSSING_STRIPE_Y, CROSSWALK_PAINT, sinkFor, length, 0, lateralOffset * side, endMargin);
  }

  const barDepth = Math.min(0.22, Math.max(0.14, length * 0.035));
  for (const end of ["start", "end"] as const) {
    const bar = endBarPoints(points, width, barDepth, end);
    if (bar) pushFlatRibbonTo(bar, barDepth, CROSSING_STRIPE_Y, CROSSWALK_PAINT, sinkFor);
  }
}
