import type { Vec2, WorldLine, WorldPoint } from "../../src/types/world";
import {
  GROUND_OBJECT_TAG_KEYS,
  isCentralGroundObjectScope,
  isGroundObjectKind,
  orientationYawTowardNearestPath,
  type GroundObjectKind,
} from "../../src/game/world/ground-object-layout";
import { quantize } from "./geo";
import type { Tags } from "./normalize";

export function classifyGroundObjectKind(tags: Tags): GroundObjectKind | null {
  if (tags["amenity"] === "bench") return "bench";
  if (tags["amenity"] === "bicycle_parking") return "bicycle-rack";
  if (tags["barrier"] === "bollard") return "bollard";
  if (tags["amenity"] === "waste_basket") return "waste-bin";
  if (tags["amenity"] === "drinking_water") return "drinking-water";
  return null;
}

function roundedYaw(yaw: number): number {
  return Math.round(yaw * 1000) / 1000;
}

function longestEdge(points: readonly Vec2[]): { length: number; tangentX: number; tangentZ: number } | null {
  if (points.length < 2) return null;
  let best: { length: number; tangentX: number; tangentZ: number } | null = null;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length <= 0.05) continue;
    if (!best || length > best.length) best = { length, tangentX: dx / length, tangentZ: dz / length };
  }
  return best;
}

function angularDifference(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

export interface GroundObjectCompileInput {
  kind: GroundObjectKind;
  elementType: "node" | "way" | "relation";
  position: Vec2;
  wayPoints?: readonly Vec2[] | undefined;
  tags: Tags;
  lines: readonly WorldLine[];
}

export interface CompiledGroundObject {
  kind: GroundObjectKind;
  tags: Record<string, string>;
}

export function compileGroundObject(input: GroundObjectCompileInput): CompiledGroundObject | null {
  if (input.kind !== "bench" && !isCentralGroundObjectScope(input.position)) return null;

  const tags: Record<string, string> = { ...input.tags };
  const pathOrientation = orientationYawTowardNearestPath(input.lines, input.position);
  let yaw = pathOrientation.yaw;
  let measuredLength: number | undefined;

  if (input.kind === "bicycle-rack" && input.wayPoints && input.wayPoints.length >= 2) {
    const edge = longestEdge(input.wayPoints);
    if (edge) {
      measuredLength = quantize(edge.length, 0.1);
      const perpendicularA = Math.atan2(-edge.tangentZ, edge.tangentX);
      const perpendicularB = Math.atan2(edge.tangentZ, -edge.tangentX);
      yaw = angularDifference(perpendicularA, pathOrientation.yaw) <= angularDifference(perpendicularB, pathOrientation.yaw)
        ? perpendicularA
        : perpendicularB;
    }
  }

  const distance = pathOrientation.frame?.distance ?? Infinity;
  const orientationEvidence = input.kind === "bollard"
    ? "derived"
    : distance <= 5 || input.wayPoints !== undefined
      ? "derived"
      : "inferred";
  const hasDerivedDimensions = input.tags["capacity"] !== undefined || measuredLength !== undefined;

  tags[GROUND_OBJECT_TAG_KEYS.positionEvidence] = input.elementType === "node" ? "measured" : "derived";
  tags[GROUND_OBJECT_TAG_KEYS.orientationEvidence] = orientationEvidence;
  tags[GROUND_OBJECT_TAG_KEYS.dimensionEvidence] = hasDerivedDimensions ? "derived" : "inferred";
  tags[GROUND_OBJECT_TAG_KEYS.appearanceEvidence] = "authored";
  if (input.kind !== "bollard") tags[GROUND_OBJECT_TAG_KEYS.orientationYaw] = roundedYaw(yaw).toFixed(3);
  if (pathOrientation.frame) tags[GROUND_OBJECT_TAG_KEYS.orientationReference] = pathOrientation.frame.lineId;
  if (measuredLength !== undefined) tags[GROUND_OBJECT_TAG_KEYS.measuredLength] = measuredLength.toFixed(1);

  return { kind: input.kind, tags };
}

const EVIDENCE_VALUES = new Set(["measured", "derived", "inferred", "authored"]);
const OBJECT_EVIDENCE_KEYS = [
  GROUND_OBJECT_TAG_KEYS.positionEvidence,
  GROUND_OBJECT_TAG_KEYS.orientationEvidence,
  GROUND_OBJECT_TAG_KEYS.dimensionEvidence,
  GROUND_OBJECT_TAG_KEYS.appearanceEvidence,
] as const;

export function validateGroundObjectPoint(point: WorldPoint): string[] {
  if (!isGroundObjectKind(point.kind)) return [];
  const errors: string[] = [];
  const tags = point.tags ?? {};
  for (const key of OBJECT_EVIDENCE_KEYS) {
    const value = tags[key];
    if (value === undefined || !EVIDENCE_VALUES.has(value)) errors.push(`point ${point.id} has missing or invalid ${key}`);
  }
  if (point.kind !== "bollard") {
    const yaw = Number(tags[GROUND_OBJECT_TAG_KEYS.orientationYaw]);
    if (!Number.isFinite(yaw) || Math.abs(yaw) > Math.PI + 0.002) errors.push(`point ${point.id} has missing or invalid orientation yaw`);
  }
  if (point.kind === "bicycle-rack" && tags["amenity"] !== "bicycle_parking") {
    errors.push(`point ${point.id} lost bicycle_parking tag identity`);
  }
  return errors;
}
