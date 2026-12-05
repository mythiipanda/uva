import type {
  CirculationAssembly,
  CirculationConstructionTemplate,
  CirculationStation,
  Vec2,
  WorldLine,
  WorldSnapshot,
} from "@/types/world";
import { closestPointOnSegment } from "./geo";

export const FLAT_ROAD_RIBBON_Y = 0.093;

export interface CirculationRampEvent {
  crossingLineId: string;
  chainageMeters: number;
  side: "left" | "right";
}

export interface CirculationSliceModel {
  assembly: CirculationAssembly;
  template: CirculationConstructionTemplate;
  line: WorldLine;
  startChainage: number;
  endChainage: number;
  centerline: ChainagePolyline;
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

function quantityUsableForGeometry(quantity: { use: string } | undefined): boolean {
  return quantity?.use === "geometry";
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

export function collectCirculationCrossSections(world: WorldSnapshot): CirculationSliceModel[] {
  const circulation = world.circulation;
  if (!circulation) return [];
  const models: CirculationSliceModel[] = [];
  for (const assembly of circulation.assemblies) {
    if (assembly.status !== "constructible" || assembly.stations.length < 2) continue;
    const line = world.lines.find((candidate) => candidate.id === assembly.roadLineId && candidate.kind === "road");
    if (!line || line.points.length < 2) continue;
    const centerline = createChainagePolyline(line.points);
    const startChainage = Math.max(0, assembly.chainageStartMeters);
    const endChainage = Math.min(centerline.length, assembly.chainageEndMeters);
    if (!(endChainage - startChainage > 1)) continue;
    const templateRef = assembly.stations.find((station) => station.sides.left?.curb.templateRef !== undefined || station.sides.right?.curb.templateRef !== undefined)
      ?.sides.left?.curb.templateRef ?? assembly.stations.find((station) => station.sides.right?.curb.templateRef !== undefined)?.sides.right?.curb.templateRef;
    const template = templateRef !== undefined
      ? circulation.templates[templateRef]
      : circulation.templates.find((candidate) => candidate.id === "curb-gutter-authored-v1");
    if (!template) continue;
    const widthsValid = assembly.stations.every((station) =>
      quantityUsableForGeometry(station.carriageway.leftEdgeOffsetMeters) &&
      quantityUsableForGeometry(station.carriageway.rightEdgeOffsetMeters) &&
      quantityUsableForGeometry(station.carriageway.widthMeters),
    );
    if (!widthsValid) continue;

    const ramps: CirculationRampEvent[] = [];
    for (const crossing of assembly.crossings) {
      for (const endpoint of crossing.endpoints) {
        if (endpoint.treatment === "geometric-lowered-or-flush-ramp") {
          ramps.push({ crossingLineId: crossing.lineId, chainageMeters: crossing.roadChainageMeters, side: endpoint.side });
        }
      }
    }
    models.push({
      assembly,
      template,
      line,
      startChainage,
      endChainage,
      centerline,
      ramps,
    });
  }
  return models;
}

export function sampleCirculationProfile(model: CirculationSliceModel, chainage: number): CirculationProfile {
  const clamped = Math.min(model.endChainage, Math.max(model.startChainage, chainage));
  const frame = chainagePointAt(model.centerline, clamped);
  const tangentLength = Math.max(1e-7, Math.hypot(frame.tangent[0], frame.tangent[1]));
  const tangent: Vec2 = [frame.tangent[0] / tangentLength, frame.tangent[1] / tangentLength];
  const leftNormal: Vec2 = [tangent[1], -tangent[0]];
  const stations = model.assembly.stations;
  const rawLeft = interpolatedStationValue(stations, clamped, (station) => station.carriageway.leftEdgeOffsetMeters.valueMeters);
  const rawRight = interpolatedStationValue(stations, clamped, (station) => station.carriageway.rightEdgeOffsetMeters.valueMeters);
  const rawSidewalkWidth = interpolatedOptionalStationValue(stations, clamped, (station) => {
    const sidewalk = station.sides.right?.sidewalk;
    if (!sidewalk || sidewalk.regularization === "omitted-insufficient-evidence") return undefined;
    if (sidewalk.presence !== "present" && sidewalk.presence !== "separate") return undefined;
    return quantityUsableForGeometry(sidewalk.widthMeters) ? sidewalk.widthMeters?.valueMeters : undefined;
  });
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
  const rightSidewalkWidth = (rawSidewalkWidth ?? 0) * detailFactor;
  const station = stationWindow(stations, clamped)[0];
  const leftCurb = station.sides.left?.curb.construction === "authored-template";
  const rightCurb = station.sides.right?.curb.construction === "authored-template";
  const outerLeftOffset = leftEdgeOffset + (leftCurb ? curbTopWidth : 0);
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

export function circulationHeightOffsetAt(model: CirculationSliceModel, chainage: number, lateral: number): number | null {
  const profile = sampleCirculationProfile(model, chainage);
  const roadY = FLAT_ROAD_RIBBON_Y;
  const rightFace = -profile.rightEdgeOffset;
  const leftFace = profile.leftEdgeOffset;
  if (lateral >= rightFace && lateral <= leftFace) {
    let depression = 0;
    if (profile.gutterWidth > 1e-6) {
      const rightInward = lateral - rightFace;
      if (rightInward >= 0 && rightInward <= profile.gutterWidth) {
        depression = Math.max(depression, profile.gutterDepression * (1 - rightInward / profile.gutterWidth));
      }
      const leftInward = leftFace - lateral;
      if (leftInward >= 0 && leftInward <= profile.gutterWidth) {
        depression = Math.max(depression, profile.gutterDepression * (1 - leftInward / profile.gutterWidth));
      }
    }
    return roadY - depression;
  }

  const side: "left" | "right" | null = lateral > leftFace ? "left" : lateral < rightFace ? "right" : null;
  if (!side) return roadY;
  const curbEnabled = side === "left" ? profile.leftCurb : profile.rightCurb;
  const edgeOffset = side === "left" ? profile.leftEdgeOffset : profile.rightEdgeOffset;
  const outward = side === "left" ? lateral - edgeOffset : -lateral - edgeOffset;
  if (outward < -1e-7) return null;
  const curbWidth = curbEnabled ? profile.curbTopWidth : 0;
  const sidewalkWidth = side === "right" ? profile.rightSidewalkWidth : 0;
  if (outward > curbWidth + sidewalkWidth + 1e-7) return null;

  const normalY = roadY + profile.curbReveal;
  const rampWeight = curbEnabled ? rampWeightAt(model, profile.chainage, side) : 0;
  if (rampWeight <= 0) return normalY;
  const rampRun = curbWidth + model.template.rampRunMeters * profile.detailFactor;
  const gutterY = roadY - profile.gutterDepression;
  const rampedY = rampRun <= 1e-6 ? normalY : gutterY + (normalY - gutterY) * clamp01(outward / rampRun);
  return lerp(normalY, rampedY, rampWeight);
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
  for (const station of model.assembly.stations) add(station.chainageMeters);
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
      id: `${model.assembly.id}:surface-${index}`,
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

export function circulationCurbCollisionRuns(model: CirculationSliceModel, maximumStep = 1): CirculationCurbCollisionRun[] {
  const runs: CirculationCurbCollisionRun[] = [];
  for (const side of ["left", "right"] as const) {
    let current: CirculationCurbCollisionPoint[] = [];
    const flush = (): void => {
      if (current.length >= 2) runs.push({ side, points: current });
      current = [];
    };
    for (let chainage = model.startChainage; chainage <= model.endChainage + 1e-6; chainage += maximumStep) {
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
        topOffset: FLAT_ROAD_RIBBON_Y + profile.curbReveal,
        halfWidth: Math.max(0.035, profile.curbTopWidth / 2),
      });
    }
    flush();
  }
  return runs;
}
