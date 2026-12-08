import type {
  CirculationAssembly,
  CirculationConstructionTemplate,
  CirculationCrossing,
  CirculationQuantity,
  CirculationStation,
  Vec2,
  WorldLine,
  WorldSnapshot,
} from "@/types/world";
import { closestPointOnSegment } from "./geo";
import {
  circulationRuntimeActivationForAssembly,
  type CirculationRuntimeActivation,
} from "./circulation-runtime-activation";

export const FLAT_ROAD_RIBBON_Y = 0.093;
// Curb collision uses the prior coarse default except where a runtime
// activation explicitly requests finer terrain-following segmentation. A
// small walkable-top clearance prevents a capsule standing on the adjacent
// measured sidewalk from being falsely clipped by endpoint-averaged segment
// tops. The visual
// curb reveal and surface solver remain unchanged.
const CURB_COLLISION_MAXIMUM_STEP = 1;
const CURB_COLLISION_WALKABLE_TOP_CLEARANCE = 0.005;

export interface CirculationRampEvent {
  crossingLineId: string;
  chainageMeters: number;
  side: "left" | "right";
}

export interface CirculationSliceModel {
  assembly: CirculationAssembly;
  activation: CirculationRuntimeActivation;
  activationId: string;
  template: CirculationConstructionTemplate;
  line: WorldLine;
  startChainage: number;
  endChainage: number;
  centerline: ChainagePolyline;
  stations: readonly CirculationStation[];
  crossings: readonly CirculationCrossing[];
  ramps: CirculationRampEvent[];
}

export interface CirculationProfile {
  chainage: number;
  center: Vec2;
  tangent: Vec2;
  leftNormal: Vec2;
  detailFactor: number;
  leftEdgeOffset: number;
  rightEdgeOffset: number;
  gutterWidth: number;
  gutterDepression: number;
  curbReveal: number;
  curbTopWidth: number;
  leftCurb: boolean;
  rightCurb: boolean;
  leftSidewalkWidth: number;
  rightSidewalkWidth: number;
  outerLeftOffset: number;
  outerRightOffset: number;
}

interface ChainagePolyline {
  points: Vec2[];
  cumulative: number[];
  length: number;
}

function createChainagePolyline(points: readonly Vec2[]): ChainagePolyline {
  const clean: Vec2[] = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) clean.push([point[0], point[1]]);
  }
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < clean.length - 1; index += 1) {
    const a = clean[index]!;
    const b = clean[index + 1]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  return { points: clean, cumulative, length };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth01(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

export function chainagePointAt(polyline: ChainagePolyline, chainage: number): { center: Vec2; tangent: Vec2 } {
  if (polyline.points.length < 2 || polyline.length <= 0) return { center: [0, 0], tangent: [1, 0] };
  const clamped = Math.min(polyline.length, Math.max(0, chainage));
  let index = 0;
  while (index < polyline.cumulative.length - 2 && polyline.cumulative[index + 1]! < clamped) index += 1;
  const a = polyline.points[index]!;
  const b = polyline.points[index + 1]!;
  const start = polyline.cumulative[index]!;
  const end = polyline.cumulative[index + 1]!;
  const length = Math.max(1e-7, end - start);
  const t = (clamped - start) / length;
  const dx = (b[0] - a[0]) / length;
  const dz = (b[1] - a[1]) / length;
  return {
    center: [lerp(a[0], b[0], t), lerp(a[1], b[1], t)],
    tangent: [dx, dz],
  };
}

function chainageSection(points: readonly Vec2[], start: number, end: number): Vec2[] {
  const polyline = createChainagePolyline(points);
  const clampedStart = Math.max(0, Math.min(polyline.length, start));
  const clampedEnd = Math.max(0, Math.min(polyline.length, end));
  if (clampedEnd - clampedStart < 0.05) return [];
  const out: Vec2[] = [];
  const first = chainagePointAt(polyline, clampedStart).center;
  out.push(first);
  for (let index = 1; index < polyline.points.length - 1; index += 1) {
    const chainage = polyline.cumulative[index]!;
    if (chainage > clampedStart + 1e-6 && chainage < clampedEnd - 1e-6) out.push(polyline.points[index]!);
  }
  const last = chainagePointAt(polyline, clampedEnd).center;
  const prior = out[out.length - 1]!;
  if (Math.hypot(last[0] - prior[0], last[1] - prior[1]) > 1e-6) out.push(last);
  return out.length >= 2 ? out : [];
}

export function clipPolylineOutsideChainage(points: readonly Vec2[], start: number, end: number): Vec2[][] {
  const polyline = createChainagePolyline(points);
  const runs: Vec2[][] = [];
  const before = chainageSection(points, 0, Math.min(start, polyline.length));
  if (before.length >= 2) runs.push(before);
  const after = chainageSection(points, Math.min(end, polyline.length), polyline.length);
  if (after.length >= 2) runs.push(after);
  return runs;
}

function quantityUsableForGeometry(assembly: CirculationAssembly, quantity: CirculationQuantity | undefined): boolean {
  if (quantity?.use !== "geometry") return false;
  const provenance = quantity.provenanceRef === undefined ? undefined : assembly.provenance[quantity.provenanceRef];
  return provenance?.level !== "low";
}

function interpolateStationQuantity(
  before: CirculationStation,
  after: CirculationStation,
  chainage: number,
  select: (station: CirculationStation) => number,
): number {
  const span = Math.max(1e-7, after.chainageMeters - before.chainageMeters);
  return lerp(select(before), select(after), (chainage - before.chainageMeters) / span);
}

function stationWindow(stations: readonly CirculationStation[], chainage: number): [CirculationStation, CirculationStation] {
  if (chainage <= stations[0]!.chainageMeters) return [stations[0]!, stations[0]!];
  for (let index = 0; index < stations.length - 1; index += 1) {
    const before = stations[index]!;
    const after = stations[index + 1]!;
    if (chainage <= after.chainageMeters) return [before, after];
  }
  const last = stations[stations.length - 1]!;
  return [last, last];
}

function interpolatedStationValue(stations: readonly CirculationStation[], chainage: number, select: (station: CirculationStation) => number): number {
  const [before, after] = stationWindow(stations, chainage);
  if (before === after) return select(before);
  return interpolateStationQuantity(before, after, chainage, select);
}

function interpolatedOptionalStationValue(
  stations: readonly CirculationStation[],
  chainage: number,
  select: (station: CirculationStation) => number | undefined,
): number | undefined {
  const [before, after] = stationWindow(stations, chainage);
  const a = select(before);
  const b = select(after);
  if (a === undefined || b === undefined) return undefined;
  if (before === after) return a;
  return interpolateStationQuantity(before, after, chainage, (station) => select(station) ?? 0);
}

function cloneStationAtChainage(station: CirculationStation, chainage: number): CirculationStation {
  const clone = structuredClone(station) as CirculationStation;
  clone.chainageMeters = chainage;
  clone.stationKind = "assembly-endpoint";
  return clone;
}

function activationStations(assembly: CirculationAssembly, startChainage: number, endChainage: number): readonly CirculationStation[] {
  const sorted = [...assembly.stations].sort((a, b) => a.chainageMeters - b.chainageMeters);
  const inside = sorted.filter((station) => station.chainageMeters > startChainage + 1e-6 && station.chainageMeters < endChainage - 1e-6);
  const exactStart = sorted.find((station) => Math.abs(station.chainageMeters - startChainage) <= 1e-6);
  const exactEnd = sorted.find((station) => Math.abs(station.chainageMeters - endChainage) <= 1e-6);
  const firstInterior = sorted.find((station) => station.chainageMeters >= startChainage - 1e-6 && station.chainageMeters <= endChainage + 1e-6 && station.stationKind === "evidence");
  const reverseInterior = [...sorted].reverse().find((station) => station.chainageMeters >= startChainage - 1e-6 && station.chainageMeters <= endChainage + 1e-6 && station.stationKind === "evidence");
  const start = exactStart ?? (firstInterior ? cloneStationAtChainage(firstInterior, startChainage) : undefined);
  const end = exactEnd ?? (reverseInterior ? cloneStationAtChainage(reverseInterior, endChainage) : undefined);
  const stations = [...(start ? [start] : []), ...inside, ...(end ? [end] : [])]
    .sort((a, b) => a.chainageMeters - b.chainageMeters)
    .filter((station, index, all) => index === 0 || station.chainageMeters - all[index - 1]!.chainageMeters > 1e-6);
  return stations.length >= 2 ? stations : sorted;
}

export function collectCirculationCrossSections(world: WorldSnapshot): CirculationSliceModel[] {
  const circulation = world.circulation;
  if (!circulation) return [];
  const models: CirculationSliceModel[] = [];
  for (const assembly of circulation.assemblies) {
    if (assembly.status !== "constructible" || assembly.stations.length < 2) continue;
    const activation = circulationRuntimeActivationForAssembly(assembly);
    if (!activation) continue;
    const line = world.lines.find((candidate) => candidate.id === assembly.roadLineId && candidate.kind === "road");
    if (!line || line.points.length < 2) continue;
    const centerline = createChainagePolyline(line.points);
    const startChainage = Math.max(0, activation.chainageStartMeters);
    const endChainage = Math.min(centerline.length, activation.chainageEndMeters);
    if (!(endChainage - startChainage > 1)) continue;
    const stations = activationStations(assembly, startChainage, endChainage);
    const templateRef = stations.find((station) => station.sides.left?.curb.templateRef !== undefined || station.sides.right?.curb.templateRef !== undefined)
      ?.sides.left?.curb.templateRef ?? stations.find((station) => station.sides.right?.curb.templateRef !== undefined)?.sides.right?.curb.templateRef;
    const template = templateRef !== undefined
      ? circulation.templates[templateRef]
      : circulation.templates.find((candidate) => candidate.id === "curb-gutter-authored-v1");
    if (!template) continue;
    const widthsValid = stations.every((station) =>
      quantityUsableForGeometry(assembly, station.carriageway.leftEdgeOffsetMeters) &&
      quantityUsableForGeometry(assembly, station.carriageway.rightEdgeOffsetMeters) &&
      quantityUsableForGeometry(assembly, station.carriageway.widthMeters),
    );
    if (!widthsValid) continue;

    const crossings = assembly.crossings.filter((crossing) =>
      crossing.roadChainageMeters >= startChainage - 1e-6 && crossing.roadChainageMeters <= endChainage + 1e-6,
    );
    const ramps: CirculationRampEvent[] = [];
    for (const crossing of crossings) {
      for (const endpoint of crossing.endpoints) {
        if (endpoint.treatment === "geometric-lowered-or-flush-ramp") {
          ramps.push({ crossingLineId: crossing.lineId, chainageMeters: crossing.roadChainageMeters, side: endpoint.side });
        }
      }
    }
    models.push({
      assembly,
      activation,
      activationId: activation.id,
      template,
      line,
      startChainage,
      endChainage,
      centerline,
      stations,
      crossings,
      ramps,
    });
  }
  return models;
}

function measuredSidewalkWidthAtStation(model: CirculationSliceModel, station: CirculationStation, side: "left" | "right"): number | undefined {
  const sidewalk = station.sides[side]?.sidewalk;
  if (!sidewalk || sidewalk.regularization === "omitted-insufficient-evidence") return undefined;
  if (sidewalk.presence !== "present" && sidewalk.presence !== "separate") return undefined;
  return quantityUsableForGeometry(model.assembly, sidewalk.widthMeters) ? sidewalk.widthMeters?.valueMeters : undefined;
}

export function sampleCirculationProfile(model: CirculationSliceModel, chainage: number): CirculationProfile {
  const clamped = Math.min(model.endChainage, Math.max(model.startChainage, chainage));
  const frame = chainagePointAt(model.centerline, clamped);
  const tangentLength = Math.max(1e-7, Math.hypot(frame.tangent[0], frame.tangent[1]));
  const tangent: Vec2 = [frame.tangent[0] / tangentLength, frame.tangent[1] / tangentLength];
  const leftNormal: Vec2 = [tangent[1], -tangent[0]];
  const stations = model.stations;
  const rawLeft = interpolatedStationValue(stations, clamped, (station) => station.carriageway.leftEdgeOffsetMeters.valueMeters);
  const rawRight = interpolatedStationValue(stations, clamped, (station) => station.carriageway.rightEdgeOffsetMeters.valueMeters);
  const rawLeftSidewalkWidth = interpolatedOptionalStationValue(stations, clamped, (station) => measuredSidewalkWidthAtStation(model, station, "left"));
  const rawRightSidewalkWidth = interpolatedOptionalStationValue(stations, clamped, (station) => measuredSidewalkWidthAtStation(model, station, "right"));
  const blend = Math.max(0, model.template.legacyBlendLengthMeters);
  const distanceInward = Math.min(clamped - model.startChainage, model.endChainage - clamped);
  const detailFactor = blend <= 0 ? 1 : clamp01(distanceInward / blend);
  const legacyHalfWidth = model.line.width / 2;
  const leftEdgeOffset = lerp(legacyHalfWidth, rawLeft, detailFactor);
  const rightEdgeOffset = lerp(legacyHalfWidth, rawRight, detailFactor);
  const gutterWidth = model.template.gutterWidthMeters * detailFactor;
  const gutterDepression = model.template.gutterDepressionMeters * detailFactor;
  const curbReveal = model.template.curbRevealMeters * detailFactor;
  const curbTopWidth = model.template.curbTopWidthMeters * detailFactor;
  const leftSidewalkWidth = (rawLeftSidewalkWidth ?? 0) * detailFactor;
  const rightSidewalkWidth = (rawRightSidewalkWidth ?? 0) * detailFactor;
  const [beforeStation, afterStation] = stationWindow(stations, clamped);
  const station = Math.abs(clamped - beforeStation.chainageMeters) <= Math.abs(afterStation.chainageMeters - clamped) ? beforeStation : afterStation;
  const leftCurb = station.sides.left?.curb.construction === "authored-template";
  const rightCurb = station.sides.right?.curb.construction === "authored-template";
  const outerLeftOffset = leftEdgeOffset + (leftCurb ? curbTopWidth : 0) + leftSidewalkWidth;
  const outerRightOffset = rightEdgeOffset + (rightCurb ? curbTopWidth : 0) + rightSidewalkWidth;
  return {
    chainage: clamped,
    center: frame.center,
    tangent,
    leftNormal,
    detailFactor,
    leftEdgeOffset,
    rightEdgeOffset,
    gutterWidth,
    gutterDepression,
    curbReveal,
    curbTopWidth,
    leftCurb,
    rightCurb,
    leftSidewalkWidth,
    rightSidewalkWidth,
    outerLeftOffset,
    outerRightOffset,
  };
}

export function circulationPointAtLateral(profile: CirculationProfile, lateral: number): Vec2 {
  return [
    profile.center[0] + profile.leftNormal[0] * lateral,
    profile.center[1] + profile.leftNormal[1] * lateral,
  ];
}

function rampWeightAt(model: CirculationSliceModel, chainage: number, side: "left" | "right"): number {
  let weight = 0;
  const halfWidth = model.template.rampWidthMeters / 2;
  for (const ramp of model.ramps) {
    if (ramp.side !== side || halfWidth <= 0) continue;
    const normalized = 1 - Math.abs(chainage - ramp.chainageMeters) / halfWidth;
    weight = Math.max(weight, smooth01(normalized));
  }
  return weight;
}

export type CirculationSurfaceKind = "carriageway" | "gutter" | "curb-top" | "sidewalk";
export type CirculationCollisionClass = "walkable-carriageway" | "walkable-gutter" | "walkable-curb-top" | "walkable-sidewalk";

export interface CirculationSurfaceSample {
  assemblyId: string;
  activationId: string;
  chainage: number;
  lateralOffset: number;
  side: "left" | "right" | null;
  surfaceKind: CirculationSurfaceKind;
  heightOffset: number;
  collisionClass: CirculationCollisionClass;
  provenance: {
    horizontalBasis?: CirculationQuantity["basis"];
    horizontalUse?: CirculationQuantity["use"];
    horizontalConfidence?: string;
    horizontalLevel?: string;
    construction: "flat-carriageway-solver-constraint" | "authored-curb-gutter-template" | "curb-aligned-sidewalk-solver-constraint";
    verticalStatus: "vertical-profile-unmeasured";
    positionStatus?: "sidewalk-position-unvalidated";
  };
}

function nearestStation(stations: readonly CirculationStation[], chainage: number): CirculationStation {
  const [before, after] = stationWindow(stations, chainage);
  return Math.abs(chainage - before.chainageMeters) <= Math.abs(after.chainageMeters - chainage) ? before : after;
}

/**
 * Shared measured-cross-section sampler used by both rendering and collision.
 * It is the single runtime authority for surface classification, height offset,
 * evidence/provenance status, and walkable collision class inside an active footprint.
 */
export function sampleCirculationSurface(model: CirculationSliceModel, chainage: number, lateral: number): CirculationSurfaceSample | null {
  const profile = sampleCirculationProfile(model, chainage);
  const roadY = FLAT_ROAD_RIBBON_Y;
  const rightFace = -profile.rightEdgeOffset;
  const leftFace = profile.leftEdgeOffset;
  const station = nearestStation(model.stations, profile.chainage);
  const quantityFor = (surfaceKind: CirculationSurfaceKind, side: "left" | "right" | null): CirculationQuantity | undefined => {
    if (surfaceKind === "sidewalk" && side) return station.sides[side]?.sidewalk?.widthMeters;
    if (side === "left") return station.carriageway.leftEdgeOffsetMeters;
    if (side === "right") return station.carriageway.rightEdgeOffsetMeters;
    return station.carriageway.widthMeters;
  };
  const finish = (
    surfaceKind: CirculationSurfaceKind,
    collisionClass: CirculationCollisionClass,
    heightOffset: number,
    side: "left" | "right" | null,
    construction: CirculationSurfaceSample["provenance"]["construction"],
  ): CirculationSurfaceSample => {
    const quantity = quantityFor(surfaceKind, side);
    const provenanceEntry = quantity?.provenanceRef === undefined ? undefined : model.assembly.provenance[quantity.provenanceRef];
    return {
      assemblyId: model.assembly.id,
      activationId: model.activationId,
      chainage: profile.chainage,
      lateralOffset: lateral,
      side,
      surfaceKind,
      heightOffset,
      collisionClass,
      provenance: {
        ...(quantity?.basis !== undefined ? { horizontalBasis: quantity.basis } : {}),
        ...(quantity?.use !== undefined ? { horizontalUse: quantity.use } : {}),
        ...(provenanceEntry?.confidence !== undefined ? { horizontalConfidence: provenanceEntry.confidence } : {}),
        ...(provenanceEntry?.level !== undefined ? { horizontalLevel: provenanceEntry.level } : {}),
        construction,
        verticalStatus: "vertical-profile-unmeasured",
        ...(surfaceKind === "sidewalk" && side ? { positionStatus: "sidewalk-position-unvalidated" as const } : {}),
      },
    };
  };

  if (lateral >= rightFace && lateral <= leftFace) {
    let depression = 0;
    let gutterSide: "left" | "right" | null = null;
    if (profile.gutterWidth > 1e-6) {
      const rightInward = lateral - rightFace;
      if (rightInward >= 0 && rightInward <= profile.gutterWidth) {
        depression = Math.max(depression, profile.gutterDepression * (1 - rightInward / profile.gutterWidth));
        gutterSide = "right";
      }
      const leftInward = leftFace - lateral;
      if (leftInward >= 0 && leftInward <= profile.gutterWidth) {
        const leftDepression = profile.gutterDepression * (1 - leftInward / profile.gutterWidth);
        if (leftDepression >= depression) {
          depression = leftDepression;
          gutterSide = "left";
        }
      }
    }
    if (depression > 1e-7 && gutterSide) {
      return finish("gutter", "walkable-gutter", roadY - depression, gutterSide, "authored-curb-gutter-template");
    }
    return finish("carriageway", "walkable-carriageway", roadY - depression, null, "flat-carriageway-solver-constraint");
  }

  const side: "left" | "right" | null = lateral > leftFace ? "left" : lateral < rightFace ? "right" : null;
  if (!side) return null;
  const curbEnabled = side === "left" ? profile.leftCurb : profile.rightCurb;
  const edgeOffset = side === "left" ? profile.leftEdgeOffset : profile.rightEdgeOffset;
  const outward = side === "left" ? lateral - edgeOffset : -lateral - edgeOffset;
  if (outward < -1e-7) return null;
  const curbWidth = curbEnabled ? profile.curbTopWidth : 0;
  const sidewalkWidth = side === "left" ? profile.leftSidewalkWidth : profile.rightSidewalkWidth;
  if (outward > curbWidth + sidewalkWidth + 1e-7) return null;

  const normalY = roadY + profile.curbReveal;
  const rampWeight = curbEnabled ? rampWeightAt(model, profile.chainage, side) : 0;
  let heightOffset = normalY;
  if (rampWeight > 0) {
    const rampRun = curbWidth + model.template.rampRunMeters * profile.detailFactor;
    const gutterY = roadY - profile.gutterDepression;
    const rampedY = rampRun <= 1e-6 ? normalY : gutterY + (normalY - gutterY) * clamp01(outward / rampRun);
    heightOffset = lerp(normalY, rampedY, rampWeight);
  }
  const surfaceKind: CirculationSurfaceKind = outward <= curbWidth + 1e-7 ? "curb-top" : "sidewalk";
  return finish(
    surfaceKind,
    surfaceKind === "curb-top" ? "walkable-curb-top" : "walkable-sidewalk",
    heightOffset,
    side,
    surfaceKind === "curb-top" ? "authored-curb-gutter-template" : "curb-aligned-sidewalk-solver-constraint",
  );
}

export function circulationHeightOffsetAt(model: CirculationSliceModel, chainage: number, lateral: number): number | null {
  return sampleCirculationSurface(model, chainage, lateral)?.heightOffset ?? null;
}

export function circulationGeometryChainages(model: CirculationSliceModel, maximumStep = 2.5): number[] {
  const values = new Set<number>();
  const add = (value: number): void => {
    if (value >= model.startChainage - 1e-6 && value <= model.endChainage + 1e-6) {
      values.add(Math.min(model.endChainage, Math.max(model.startChainage, value)));
    }
  };
  add(model.startChainage);
  add(model.endChainage);
  for (const station of model.stations) add(station.chainageMeters);
  add(model.startChainage + model.template.legacyBlendLengthMeters);
  add(model.endChainage - model.template.legacyBlendLengthMeters);
  for (const ramp of model.ramps) {
    add(ramp.chainageMeters - model.template.rampWidthMeters / 2);
    add(ramp.chainageMeters);
    add(ramp.chainageMeters + model.template.rampWidthMeters / 2);
  }
  for (let chainage = model.startChainage; chainage < model.endChainage; chainage += maximumStep) add(chainage);
  return [...values].sort((a, b) => a - b).filter((value, index, sorted) => index === 0 || value - sorted[index - 1]! > 1e-5);
}

export function projectToCirculationSlice(model: CirculationSliceModel, x: number, z: number): { chainage: number; lateral: number } | null {
  let best: { chainage: number; lateral: number; d2: number } | null = null;
  const points = model.centerline.points;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const segmentStart = model.centerline.cumulative[index]!;
    const segmentEnd = model.centerline.cumulative[index + 1]!;
    if (segmentEnd < model.startChainage || segmentStart > model.endChainage) continue;
    const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
    const length = Math.max(1e-7, segmentEnd - segmentStart);
    const along = Math.hypot(close.x - a[0], close.z - a[1]);
    const chainage = segmentStart + Math.min(length, along);
    if (chainage < model.startChainage - 0.35 || chainage > model.endChainage + 0.35) continue;
    const dx = (b[0] - a[0]) / length;
    const dz = (b[1] - a[1]) / length;
    const lateral = (x - close.x) * dz + (z - close.z) * -dx;
    const longitudinalD2 = Math.max(0, close.d2 - lateral * lateral);
    if (longitudinalD2 > 0.35 * 0.35) continue;
    if (!best || close.d2 < best.d2) best = { chainage, lateral, d2: close.d2 };
  }
  if (!best) return null;
  const profile = sampleCirculationProfile(model, best.chainage);
  const withinLeft = best.lateral <= profile.outerLeftOffset + 0.08;
  const withinRight = best.lateral >= -profile.outerRightOffset - 0.08;
  if (!withinLeft || !withinRight) return null;
  return { chainage: best.chainage, lateral: best.lateral };
}

export function circulationSurfaceHeightOffset(model: CirculationSliceModel, x: number, z: number): number | null {
  const projected = projectToCirculationSlice(model, x, z);
  if (!projected) return null;
  return circulationHeightOffsetAt(model, projected.chainage, projected.lateral);
}

export interface CirculationSurfacePatch {
  id: string;
  points: Vec2[];
}

export function circulationSurfacePatches(model: CirculationSliceModel, maximumStep = 2): CirculationSurfacePatch[] {
  const chainages = circulationGeometryChainages(model, maximumStep);
  const profiles = chainages.map((chainage) => sampleCirculationProfile(model, chainage));
  const patches: CirculationSurfacePatch[] = [];
  for (let index = 0; index < profiles.length - 1; index += 1) {
    const a = profiles[index]!;
    const b = profiles[index + 1]!;
    const aRight = circulationPointAtLateral(a, -a.outerRightOffset);
    const aLeft = circulationPointAtLateral(a, a.outerLeftOffset);
    const bLeft = circulationPointAtLateral(b, b.outerLeftOffset);
    const bRight = circulationPointAtLateral(b, -b.outerRightOffset);
    patches.push({
      id: `${model.activationId}:surface-${index}`,
      points: [aRight, aLeft, bLeft, bRight],
    });
  }
  return patches;
}

export interface CirculationCurbCollisionPoint {
  x: number;
  z: number;
  bottomOffset: number;
  topOffset: number;
  halfWidth: number;
}

export interface CirculationCurbCollisionRun {
  side: "left" | "right";
  points: CirculationCurbCollisionPoint[];
}

export function circulationCurbCollisionRuns(model: CirculationSliceModel, maximumStep = CURB_COLLISION_MAXIMUM_STEP, walkableTopClearance = CURB_COLLISION_WALKABLE_TOP_CLEARANCE, honorActivationStep = true): CirculationCurbCollisionRun[] {
  const runs: CirculationCurbCollisionRun[] = [];
  for (const side of ["left", "right"] as const) {
    let current: CirculationCurbCollisionPoint[] = [];
    const flush = (): void => {
      if (current.length >= 2) runs.push({ side, points: current });
      current = [];
    };
    const chainageStep = honorActivationStep ? (model.activation.collisionChainageStepMeters ?? maximumStep) : maximumStep;
    for (let chainage = model.startChainage; chainage <= model.endChainage + 1e-6; chainage += chainageStep) {
      const clamped = Math.min(model.endChainage, chainage);
      const profile = sampleCirculationProfile(model, clamped);
      const enabled = side === "left" ? profile.leftCurb : profile.rightCurb;
      const gap = model.ramps.some((ramp) => ramp.side === side && Math.abs(clamped - ramp.chainageMeters) <= model.template.rampWidthMeters / 2);
      if (!enabled || gap || profile.curbReveal < 0.012 || profile.curbTopWidth < 0.01) {
        flush();
        continue;
      }
      const lateral = side === "left" ? profile.leftEdgeOffset : -profile.rightEdgeOffset;
      const [x, z] = circulationPointAtLateral(profile, lateral);
      current.push({
        x,
        z,
        bottomOffset: FLAT_ROAD_RIBBON_Y - profile.gutterDepression - 0.025,
        topOffset: FLAT_ROAD_RIBBON_Y + profile.curbReveal - walkableTopClearance,
        halfWidth: Math.max(0.035, profile.curbTopWidth / 2),
      });
    }
    flush();
  }
  return runs;
}
