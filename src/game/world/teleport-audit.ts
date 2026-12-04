import type { WorldSnapshot } from "@/types/world";
import { DEFAULT_TUNING } from "../player/movement";
import { createCollisionSystem } from "./collision";
import { closestPointOnSegment, pointInPolygon, polygonDistance } from "./geo";
import { createTeleportPlanner, type TeleportDestination } from "./teleport";
import { measureArrivalFraming, type ArrivalFramingMetrics } from "./teleport-framing";
import { createTeleportMassingVolumes, teleportMassingVolumesForLandmark } from "./teleport-massing";
import { createViewOccluderIndex, MATERIAL_CENTRAL_VIEW_SEVERITY, type CentralViewOccluder } from "./teleport-sightlines";
import { createTerrainSampler } from "./terrain-sampler";
import { measureArrivalTerrainStability, MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE } from "./teleport-terrain";
import {
  CURATED_FRONT_COMPOSITIONS,
  measureCuratedFrontComposition,
  type FrontCompositionMetrics,
} from "./teleport-front-composition";

export interface TeleportAuditResult {
  landmarkId: string;
  destination: TeleportDestination;
  terrainY: number;
  rayDelta: number;
  massingClearance: number;
  nearestMassingId: string;
  walkwayDistance: number;
  walkwayKind: "road" | "path" | null;
  areaKinds: string[];
  yawErrorDegrees: number;
  yawAimErrorDegrees: number;
  aimDistance: number;
  terrainMaxSlope: number;
  terrainMeanSlope: number;
  terrainRelief: number;
  targetMassingClearance: number;
  targetMassingIds: string[];
  framing: ArrivalFramingMetrics | null;
  frontComposition: FrontCompositionMetrics | null;
  centralViewOccluders: CentralViewOccluder[];
  centralViewMaxSeverity: number;
}

export interface TeleportAuditViolation {
  landmarkId: string;
  code:
    | "missing-destination"
    | "terrain-mismatch"
    | "non-terrain-support"
    | "circle-collision"
    | "capsule-collision"
    | "water"
    | "massing-intrusion"
    | "excessive-offset"
    | "steep-terrain"
    | "central-view-occluder";
  detail: string;
}

export interface TeleportAuditReport {
  results: TeleportAuditResult[];
  violations: TeleportAuditViolation[];
}

const ARRIVAL_RADIUS = DEFAULT_TUNING.radius + 0.24;
const GROUND_PROBE_HEIGHT = 80;
const GROUND_TOLERANCE = 0.05;
const MAXIMUM_ARRIVAL_OFFSET = 165;

function angularDifferenceDegrees(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
}

function isWater(world: WorldSnapshot, x: number, z: number): boolean {
  for (const area of world.areas) {
    if (area.kind !== "water" || !pointInPolygon(x, z, area.outline)) continue;
    if (!(area.holes ?? []).some((hole) => pointInPolygon(x, z, hole))) return true;
  }
  return false;
}

function nearestWalkway(world: WorldSnapshot, x: number, z: number): { distance: number; kind: "road" | "path" | null } {
  let distance = Infinity;
  let kind: "road" | "path" | null = null;
  for (const line of world.lines) {
    if (line.kind !== "road" && line.kind !== "path") continue;
    for (let i = 0; i < line.points.length - 1; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
      const candidate = Math.max(0, Math.sqrt(close.d2) - line.width / 2);
      if (candidate < distance) {
        distance = candidate;
        kind = line.kind;
      }
    }
  }
  return { distance, kind };
}

export function auditTeleportDestinations(world: WorldSnapshot): TeleportAuditReport {
  const collision = createCollisionSystem(world);
  const planner = createTeleportPlanner(world, collision);
  const terrain = createTerrainSampler(world.terrain);
  const viewOccluders = createViewOccluderIndex(world);
  const massingVolumes = createTeleportMassingVolumes(world, terrain);
  const results: TeleportAuditResult[] = [];
  const violations: TeleportAuditViolation[] = [];

  for (const landmark of world.landmarks.filter((item) => !item.hidden)) {
    const destination = planner.destinationFor(landmark.id, 0);
    if (!destination) {
      violations.push({ landmarkId: landmark.id, code: "missing-destination", detail: "planner returned null" });
      continue;
    }

    const terrainY = terrain.sampleHeight(destination.x, destination.z);
    const ray = collision.raycastDown(destination.x, destination.z, terrainY + GROUND_PROBE_HEIGHT);
    const rayDelta = ray === null ? Infinity : ray - terrainY;
    if (Math.abs(destination.groundY - terrainY) > GROUND_TOLERANCE) {
      violations.push({
        landmarkId: landmark.id,
        code: "terrain-mismatch",
        detail: `groundY ${destination.groundY.toFixed(3)} differs from terrain ${terrainY.toFixed(3)}`,
      });
    }
    if (ray === null || Math.abs(rayDelta) > GROUND_TOLERANCE) {
      violations.push({
        landmarkId: landmark.id,
        code: "non-terrain-support",
        detail: ray === null ? "downward ray found no support" : `support is ${rayDelta.toFixed(3)}m above terrain`,
      });
    }

    const circleHits = collision.resolveCircle(destination.x, destination.z, ARRIVAL_RADIUS, terrainY);
    if (circleHits.length > 0) {
      violations.push({
        landmarkId: landmark.id,
        code: "circle-collision",
        detail: circleHits.map((hit) => hit.id).join("|"),
      });
    }
    const capsuleHits = collision.resolveCapsule(
      destination.x,
      destination.z,
      ARRIVAL_RADIUS,
      terrainY + 0.03,
      terrainY + DEFAULT_TUNING.height + 0.3,
    );
    if (capsuleHits.length > 0) {
      violations.push({
        landmarkId: landmark.id,
        code: "capsule-collision",
        detail: capsuleHits.map((hit) => hit.id).join("|"),
      });
    }
    if (isWater(world, destination.x, destination.z)) {
      violations.push({ landmarkId: landmark.id, code: "water", detail: "destination is in a water area" });
    }
    if (destination.arrivalOffset > MAXIMUM_ARRIVAL_OFFSET) {
      violations.push({
        landmarkId: landmark.id,
        code: "excessive-offset",
        detail: `arrival offset ${destination.arrivalOffset.toFixed(2)}m exceeds ${MAXIMUM_ARRIVAL_OFFSET}m`,
      });
    }

    let massingClearance = Infinity;
    let nearestMassingId = "";
    const intrusions: string[] = [];
    for (const volume of massingVolumes) {
      if (Math.hypot(destination.x - volume.cx, destination.z - volume.cz) - volume.radius > 70) continue;
      const clearance = polygonDistance(destination.x, destination.z, volume.points, volume.holes);
      if (clearance < massingClearance) {
        massingClearance = clearance;
        nearestMassingId = volume.id;
      }
      if (clearance < ARRIVAL_RADIUS) intrusions.push(`${volume.id}@${clearance.toFixed(2)}`);
    }
    if (intrusions.length > 0) {
      violations.push({
        landmarkId: landmark.id,
        code: "massing-intrusion",
        detail: intrusions.join("|"),
      });
    }

    const walkway = nearestWalkway(world, destination.x, destination.z);
    const areaKinds = world.areas
      .filter((area) => pointInPolygon(destination.x, destination.z, area.outline))
      .filter((area) => !(area.holes ?? []).some((hole) => pointInPolygon(destination.x, destination.z, hole)))
      .map((area) => area.kind);
    const centroidAngle = Math.atan2(destination.targetZ - destination.z, destination.targetX - destination.x);
    const aimAngle = Math.atan2(destination.aimZ - destination.z, destination.aimX - destination.x);
    const lookAngle = Math.atan2(-Math.cos(destination.yaw), -Math.sin(destination.yaw));
    const aimDistance = Math.hypot(destination.aimX - destination.x, destination.aimZ - destination.z);
    const terrainStability = measureArrivalTerrainStability(terrain, destination.x, destination.z);
    if (terrainStability.maxSlope > MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE) {
      violations.push({
        landmarkId: landmark.id,
        code: "steep-terrain",
        detail: `local terrain slope ${(terrainStability.maxSlope * 100).toFixed(1)}% exceeds ${(MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE * 100).toFixed(0)}%`,
      });
    }
    const targetMassing = teleportMassingVolumesForLandmark(massingVolumes, landmark.id);
    const targetMassingClearance = targetMassing.length === 0
      ? Infinity
      : Math.min(...targetMassing.map((volume) => polygonDistance(destination.x, destination.z, volume.points, volume.holes)));
    const sightline = viewOccluders.assessSightline(destination.x, destination.z, destination.aimX, destination.aimZ);
    const framing = measureArrivalFraming(
      destination.x,
      destination.z,
      destination.groundY,
      destination.aimX,
      destination.aimZ,
      targetMassing,
    );
    const curatedFront = CURATED_FRONT_COMPOSITIONS[landmark.id];
    const frontComposition = curatedFront
      ? measureCuratedFrontComposition(destination.x, destination.z, destination.targetX, destination.targetZ, curatedFront)
      : null;
    if (sightline.maxSeverity >= MATERIAL_CENTRAL_VIEW_SEVERITY) {
      violations.push({
        landmarkId: landmark.id,
        code: "central-view-occluder",
        detail: sightline.occluders
          .filter((occluder) => occluder.severity >= MATERIAL_CENTRAL_VIEW_SEVERITY)
          .slice(0, 3)
          .map((occluder) => `${occluder.id}@${occluder.alongDistance.toFixed(1)}m severity ${occluder.severity.toFixed(2)}`)
          .join("|"),
      });
    }
    results.push({
      landmarkId: landmark.id,
      destination,
      terrainY,
      rayDelta,
      massingClearance,
      nearestMassingId,
      walkwayDistance: walkway.distance,
      walkwayKind: walkway.kind,
      areaKinds,
      yawErrorDegrees: angularDifferenceDegrees(lookAngle, centroidAngle),
      yawAimErrorDegrees: aimDistance < 1 ? 0 : angularDifferenceDegrees(lookAngle, aimAngle),
      aimDistance,
      terrainMaxSlope: terrainStability.maxSlope,
      terrainMeanSlope: terrainStability.meanSlope,
      terrainRelief: terrainStability.relief,
      targetMassingClearance,
      targetMassingIds: targetMassing.map((volume) => volume.id),
      framing,
      frontComposition,
      centralViewOccluders: sightline.occluders,
      centralViewMaxSeverity: sightline.maxSeverity,
    });
  }

  return { results, violations };
}
