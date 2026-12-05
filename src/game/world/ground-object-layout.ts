import type { Vec2, WorldLine, WorldPoint } from "@/types/world";

export type GroundObjectKind = "bench" | "bicycle-rack" | "bollard" | "waste-bin" | "drinking-water";

export const GROUND_OBJECT_KINDS = ["bench", "bicycle-rack", "bollard", "waste-bin", "drinking-water"] as const;

export const GROUND_OBJECT_TAG_KEYS = {
  positionEvidence: "evidence:position",
  orientationEvidence: "evidence:orientation",
  dimensionEvidence: "evidence:dimensions",
  appearanceEvidence: "evidence:appearance",
  orientationYaw: "orientation:yaw",
  orientationReference: "orientation:reference",
  measuredLength: "measured:length_m",
} as const;

export const BICYCLE_RACK_HOOP_SPACING_METERS = 0.762;
export const DEFAULT_BICYCLE_RACK_HOOPS = 3;

export function isGroundObjectKind(kind: WorldPoint["kind"]): kind is GroundObjectKind {
  return (GROUND_OBJECT_KINDS as readonly string[]).includes(kind);
}

interface ScopeRectangle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface ScopeCircle {
  x: number;
  z: number;
  radius: number;
}

const CENTRAL_SCOPE_RECTANGLES: readonly ScopeRectangle[] = [
  { minX: -70, maxX: 70, minZ: -60, maxZ: 65 },
  { minX: -145, maxX: 45, minZ: 0, maxZ: 230 },
  { minX: -235, maxX: -60, minZ: 210, maxZ: 365 },
  { minX: -400, maxX: -155, minZ: -135, maxZ: 105 },
  { minX: -350, maxX: -80, minZ: -210, maxZ: 35 },
];

const CENTRAL_SCOPE_CIRCLES: readonly ScopeCircle[] = [
  { x: -66.1, z: 156.1, radius: 130 },
  { x: -130.3, z: 306.5, radius: 115 },
  { x: -286.5, z: -22, radius: 125 },
  { x: -160.3, z: -109.5, radius: 105 },
];

export function isCentralGroundObjectScope([x, z]: Vec2): boolean {
  for (const rect of CENTRAL_SCOPE_RECTANGLES) {
    if (x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ) return true;
  }
  return CENTRAL_SCOPE_CIRCLES.some((circle) => Math.hypot(x - circle.x, z - circle.z) <= circle.radius);
}

function segmentClosest(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { x: number; z: number; d2: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const length2 = abx * abx + abz * abz;
  const t = length2 <= 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / length2));
  const x = ax + abx * t;
  const z = az + abz * t;
  const dx = px - x;
  const dz = pz - z;
  return { x, z, d2: dx * dx + dz * dz };
}

export interface NearestPathFrame {
  lineId: string;
  x: number;
  z: number;
  tangentX: number;
  tangentZ: number;
  distance: number;
}

export function nearestPathFrame(lines: readonly WorldLine[], x: number, z: number): NearestPathFrame | null {
  let best: (NearestPathFrame & { d2: number; width: number }) | null = null;
  for (const line of lines) {
    if (line.kind !== "path" || line.points.length < 2) continue;
    for (let index = 0; index < line.points.length - 1; index += 1) {
      const a = line.points[index]!;
      const b = line.points[index + 1]!;
      const close = segmentClosest(x, z, a[0], a[1], b[0], b[1]);
      if (best && close.d2 >= best.d2) continue;
      const tx = b[0] - a[0];
      const tz = b[1] - a[1];
      const length = Math.hypot(tx, tz);
      if (length <= 1e-9) continue;
      best = {
        lineId: line.id,
        x: close.x,
        z: close.z,
        tangentX: tx / length,
        tangentZ: tz / length,
        distance: Math.sqrt(close.d2),
        d2: close.d2,
        width: line.width,
      };
    }
  }
  if (!best) return null;
  return {
    lineId: best.lineId,
    x: best.x,
    z: best.z,
    tangentX: best.tangentX,
    tangentZ: best.tangentZ,
    distance: best.distance,
  };
}

export function orientationYawTowardNearestPath(lines: readonly WorldLine[], [x, z]: Vec2): { yaw: number; frame: NearestPathFrame | null } {
  const frame = nearestPathFrame(lines, x, z);
  if (!frame) return { yaw: 0, frame: null };
  const dx = frame.x - x;
  const dz = frame.z - z;
  if (Math.hypot(dx, dz) < 1e-4) {
    return { yaw: Math.atan2(frame.tangentX, frame.tangentZ), frame };
  }
  return { yaw: Math.atan2(dx, dz), frame };
}

export function groundObjectYaw(point: Pick<WorldPoint, "position" | "tags">, lines: readonly WorldLine[]): number {
  const encoded = point.tags?.[GROUND_OBJECT_TAG_KEYS.orientationYaw];
  const parsed = encoded === undefined ? Number.NaN : Number(encoded);
  if (Number.isFinite(parsed)) return parsed;
  return orientationYawTowardNearestPath(lines, point.position).yaw;
}

export function bicycleRackHoopCount(point: Pick<WorldPoint, "tags">): number {
  const capacity = Number(point.tags?.["capacity"]);
  if (Number.isFinite(capacity) && capacity > 0) return Math.max(1, Math.round(capacity / 2));
  const measuredLength = parseFiniteTag(point, GROUND_OBJECT_TAG_KEYS.measuredLength);
  if (measuredLength !== undefined && measuredLength > 0) return Math.max(1, Math.round(measuredLength / BICYCLE_RACK_HOOP_SPACING_METERS));
  return DEFAULT_BICYCLE_RACK_HOOPS;
}

export function bicycleRackHoopOffsets(point: Pick<WorldPoint, "tags">): number[] {
  const count = bicycleRackHoopCount(point);
  const center = (count - 1) / 2;
  return Array.from({ length: count }, (_, index) => (index - center) * BICYCLE_RACK_HOOP_SPACING_METERS);
}

export function parseFiniteTag(point: Pick<WorldPoint, "tags">, key: string): number | undefined {
  const value = point.tags?.[key];
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
