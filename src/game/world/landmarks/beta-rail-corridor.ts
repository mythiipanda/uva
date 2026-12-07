import * as THREE from "three";
import type { Vec2 } from "@/types/world";
import { CONCRETE, STONE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, createSink, pushQuadHex, type GeometrySink } from "../../render/merge";
import type { TerrainSampler } from "../terrain-sampler";
import {
  BETA_RAIL_CORRIDOR_HALF_LENGTH_METERS,
  BETA_RAIL_CORRIDOR_OSM_WAYS,
  BETA_RAIL_CORRIDOR_PROVENANCE,
  projectBetaRailEvidencePoint,
} from "../beta-rail-corridor-evidence";
import { pushOrientedBox, pushOrientedVerticalPanel } from "./classical";
import { BETA_BRIDGE_ABUTMENT_WIDTH, betaBridgeLocalToWorld, type BetaBridgeLayout } from "./beta-bridge-layout";

export const BETA_RAIL_GAUGE_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.measuredConstants.gaugeMeters;
export const BETA_RAIL_TIE_SPACING_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.tieSpacingMeters;
export const BETA_RAIL_TIE_LENGTH_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.tieLengthMeters;
export const BETA_RAIL_TIE_WIDTH_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.tieWidthMeters;
export const BETA_RAIL_TIE_THICKNESS_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.tieThicknessMeters;
export const BETA_RAIL_HEAD_WIDTH_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railHeadWidthMeters;
export const BETA_RAIL_HEIGHT_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railHeightMeters;
export const BETA_RAIL_FOOT_WIDTH_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railFootWidthMeters;
export const BETA_RAIL_FOOT_HEIGHT_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railFootHeightMeters;
export const BETA_RAIL_WEB_WIDTH_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railWebWidthMeters;
export const BETA_RAIL_HEAD_HEIGHT_METERS = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railHeadHeightMeters;

const CENTERLINE_TARGET_STATION_SPACING = 1.55;
const BALLAST_TOP_WIDTH = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.ballastTopWidthMeters;
const BALLAST_SHOULDER_WIDTH = BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.ballastShoulderWidthMeters;
const BALLAST_TOP_LIFT = 0.1;
const BALLAST_SKIRT_DEPTH = 0.7;
const RAIL_SEAT_LIFT = 0.16;
const WALL_THICKNESS = 0.32;
const WINGWALL_BOTTOM_EMBED = 0.18;

const RAIL_HEX = 0x47443f;
const RAIL_HEAD_HEX = 0x777b74;
const TIE_HEX = 0x46362c;
const BALLAST_HEX = 0x73776d;
const BALLAST_SHOULDER_HEX = 0x62675e;
const WALL_SEAM_HEX = 0x76736a;
const ABUTMENT_FORMWORK_HEXES = [0xa8a397, 0x989389] as const;
const STATIC_PAINT_STRATA = [
  { gapBelowUnderside: 0.12, height: 0.052, hex: 0x607987 },
  { gapBelowUnderside: 0.215, height: 0.043, hex: 0x906255 },
  { gapBelowUnderside: 0.302, height: 0.034, hex: 0xa79261 },
] as const;

type P3 = readonly [number, number, number];

interface ProjectedChainNode {
  readonly wayId: number;
  readonly nodeId: number;
  readonly x: number;
  readonly z: number;
  readonly chainage: number;
}

export interface BetaRailCenterlineStation {
  readonly s: number;
  readonly chainage: number;
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
  readonly sourceWayId: number;
}

export interface BetaRailNearestPoint {
  readonly distance: number;
  readonly chainage: number;
  readonly x: number;
  readonly z: number;
  readonly sourceWayId: number;
}

export interface BetaRailCenterline {
  readonly stations: readonly BetaRailCenterlineStation[];
  readonly lengthMeters: number;
  readonly startChainage: number;
  readonly endChainage: number;
  readonly nearestToBridge: BetaRailNearestPoint;
  readonly dominantTangentAtBridge: Vec2;
  readonly sourceWayIds: readonly number[];
}

export interface BetaRailCorridorStation extends BetaRailCenterlineStation {
  readonly terrainY: number;
  readonly formationY: number;
}

export interface BetaRailTiePlacement {
  readonly s: number;
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
  readonly y: number;
}

export interface BetaRailCorridorModel {
  readonly centerline: BetaRailCenterline;
  readonly stations: readonly BetaRailCorridorStation[];
  readonly ties: readonly BetaRailTiePlacement[];
  readonly tieSpacingMeters: number;
  readonly formationMaxDeviationFromTerrain: number;
  readonly maxFormationGrade: number;
}

export interface BetaRailCorridorDiagnostics {
  readonly triangleCount: number;
  readonly tieCount: number;
  readonly tieSpacingMeters: number;
  readonly tieLengthMeters: number;
  readonly gaugeMeters: number;
  readonly railHeadWidthMeters: number;
  readonly railFootWidthMeters: number;
  readonly railWebWidthMeters: number;
  readonly railHeadHeightMeters: number;
  readonly railContinuousStationCount: number;
  readonly corridorLengthMeters: number;
  readonly ballastOuterLiftAtStations: { readonly min: number; readonly max: number };
  readonly ballastOuterLiftAtMidpoints: { readonly min: number; readonly max: number };
  readonly wingwallBottomRelativeToTerrain: { readonly min: number; readonly max: number };
}

interface ChainPoint {
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
  readonly sourceWayId: number;
}

function projectChain(): ProjectedChainNode[] {
  const raw: Omit<ProjectedChainNode, "chainage">[] = [];
  for (const way of BETA_RAIL_CORRIDOR_OSM_WAYS) {
    for (const node of way.nodes) {
      const last = raw[raw.length - 1];
      if (last?.nodeId === node.id) continue;
      const [x, z] = projectBetaRailEvidencePoint(node.lat, node.lon);
      raw.push({ wayId: way.id, nodeId: node.id, x, z });
    }
  }
  let chainage = 0;
  return raw.map((node, index) => {
    if (index > 0) {
      const previous = raw[index - 1]!;
      chainage += Math.hypot(node.x - previous.x, node.z - previous.z);
    }
    return { ...node, chainage };
  });
}

function sampleChainPoint(chain: readonly ProjectedChainNode[], chainage: number): ChainPoint {
  const first = chain[0]!;
  const last = chain[chain.length - 1]!;
  if (chainage <= first.chainage) {
    const next = chain[1]!;
    const length = Math.hypot(next.x - first.x, next.z - first.z) || 1;
    return {
      x: first.x,
      z: first.z,
      tx: (next.x - first.x) / length,
      tz: (next.z - first.z) / length,
      sourceWayId: next.wayId,
    };
  }
  if (chainage >= last.chainage) {
    const previous = chain[chain.length - 2]!;
    const length = Math.hypot(last.x - previous.x, last.z - previous.z) || 1;
    return {
      x: last.x,
      z: last.z,
      tx: (last.x - previous.x) / length,
      tz: (last.z - previous.z) / length,
      sourceWayId: last.wayId,
    };
  }
  for (let index = 0; index < chain.length - 1; index += 1) {
    const a = chain[index]!;
    const b = chain[index + 1]!;
    if (chainage > b.chainage) continue;
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const t = (chainage - a.chainage) / length;
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      tx: (b.x - a.x) / length,
      tz: (b.z - a.z) / length,
      sourceWayId: b.wayId,
    };
  }
  throw new Error("unreachable rail chainage");
}

function nearestChainPoint(chain: readonly ProjectedChainNode[], x: number, z: number): BetaRailNearestPoint {
  let best: BetaRailNearestPoint | null = null;
  for (let index = 0; index < chain.length - 1; index += 1) {
    const a = chain[index]!;
    const b = chain[index + 1]!;
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const lengthSquared = vx * vx + vz * vz;
    if (lengthSquared <= 1e-9) continue;
    const t = Math.min(1, Math.max(0, ((x - a.x) * vx + (z - a.z) * vz) / lengthSquared));
    const px = a.x + vx * t;
    const pz = a.z + vz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (!best || distance < best.distance) {
      best = {
        distance,
        chainage: a.chainage + Math.sqrt(lengthSquared) * t,
        x: px,
        z: pz,
        sourceWayId: b.wayId,
      };
    }
  }
  if (!best) throw new Error("rail centerline has no segments");
  return best;
}

export function createBetaRailCenterline(bridgeCenter: Vec2): BetaRailCenterline {
  const chain = projectChain();
  const totalChainage = chain[chain.length - 1]!.chainage;
  const nearest = nearestChainPoint(chain, bridgeCenter[0], bridgeCenter[1]);
  const unclampedStart = nearest.chainage - BETA_RAIL_CORRIDOR_HALF_LENGTH_METERS;
  const unclampedEnd = nearest.chainage + BETA_RAIL_CORRIDOR_HALF_LENGTH_METERS;
  const startChainage = Math.max(0, unclampedStart);
  const endChainage = Math.min(totalChainage, unclampedEnd);
  const lengthMeters = endChainage - startChainage;
  const segmentCount = Math.max(2, Math.round(lengthMeters / CENTERLINE_TARGET_STATION_SPACING));
  const raw: ChainPoint[] = [];
  for (let index = 0; index <= segmentCount; index += 1) {
    raw.push(sampleChainPoint(chain, startChainage + (lengthMeters * index) / segmentCount));
  }

  const stations: BetaRailCenterlineStation[] = raw.map((point, index) => {
    const previous = raw[Math.max(0, index - 1)]!;
    const next = raw[Math.min(raw.length - 1, index + 1)]!;
    const tangentLength = Math.hypot(next.x - previous.x, next.z - previous.z) || 1;
    const tx = (next.x - previous.x) / tangentLength;
    const tz = (next.z - previous.z) / tangentLength;
    const chainage = startChainage + (lengthMeters * index) / segmentCount;
    return {
      s: chainage - nearest.chainage,
      chainage,
      x: point.x,
      z: point.z,
      tx,
      tz,
      nx: -tz,
      nz: tx,
      sourceWayId: point.sourceWayId,
    };
  });

  const before = sampleChainPoint(chain, nearest.chainage - 5);
  const after = sampleChainPoint(chain, nearest.chainage + 5);
  const dominantLength = Math.hypot(after.x - before.x, after.z - before.z) || 1;
  return {
    stations,
    lengthMeters,
    startChainage,
    endChainage,
    nearestToBridge: nearest,
    dominantTangentAtBridge: [(after.x - before.x) / dominantLength, (after.z - before.z) / dominantLength],
    sourceWayIds: BETA_RAIL_CORRIDOR_OSM_WAYS.map((way) => way.id),
  };
}

function smoothElevations(values: readonly number[], radius: number): number[] {
  return values.map((_, index) => {
    let weighted = 0;
    let weightTotal = 0;
    for (let offset = -radius; offset <= radius; offset += 1) {
      const sampleIndex = index + offset;
      if (sampleIndex < 0 || sampleIndex >= values.length) continue;
      const weight = radius + 1 - Math.abs(offset);
      weighted += values[sampleIndex]! * weight;
      weightTotal += weight;
    }
    return weighted / Math.max(weightTotal, 1);
  });
}

function sampleProfileAtS(stations: readonly BetaRailCorridorStation[], s: number): BetaRailCorridorStation {
  const first = stations[0]!;
  const last = stations[stations.length - 1]!;
  if (s <= first.s) return first;
  if (s >= last.s) return last;
  const spacing = (last.s - first.s) / (stations.length - 1);
  const position = (s - first.s) / spacing;
  const index = Math.min(stations.length - 2, Math.floor(position));
  const a = stations[index]!;
  const b = stations[index + 1]!;
  const t = position - index;
  const tx = a.tx + (b.tx - a.tx) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const tangentLength = Math.hypot(tx, tz) || 1;
  const ux = tx / tangentLength;
  const uz = tz / tangentLength;
  return {
    s,
    chainage: a.chainage + (b.chainage - a.chainage) * t,
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    tx: ux,
    tz: uz,
    nx: -uz,
    nz: ux,
    sourceWayId: t < 0.5 ? a.sourceWayId : b.sourceWayId,
    terrainY: a.terrainY + (b.terrainY - a.terrainY) * t,
    formationY: a.formationY + (b.formationY - a.formationY) * t,
  };
}

export function createBetaRailCorridorModel(layout: BetaBridgeLayout, terrain?: TerrainSampler): BetaRailCorridorModel {
  const centerline = createBetaRailCenterline(layout.center);
  const terrainElevations = centerline.stations.map((station) => (terrain?.hasTerrain ? terrain.sampleHeight(station.x, station.z) : 0));
  const once = smoothElevations(terrainElevations, 2);
  const twice = smoothElevations(once, 1);
  let formationMaxDeviationFromTerrain = 0;
  const stations: BetaRailCorridorStation[] = centerline.stations.map((station, index) => {
    const terrainY = terrainElevations[index]!;
    const deviationLimit = 0.28;
    const formationY = Math.min(terrainY + deviationLimit, Math.max(terrainY - deviationLimit, twice[index]!));
    formationMaxDeviationFromTerrain = Math.max(formationMaxDeviationFromTerrain, Math.abs(formationY - terrainY));
    return { ...station, terrainY, formationY };
  });

  let maxFormationGrade = 0;
  for (let index = 0; index < stations.length - 1; index += 1) {
    const a = stations[index]!;
    const b = stations[index + 1]!;
    const run = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    maxFormationGrade = Math.max(maxFormationGrade, Math.abs(b.formationY - a.formationY) / run);
  }

  const tieCount = Math.max(1, Math.round(centerline.lengthMeters / BETA_RAIL_TIE_SPACING_METERS));
  const tieSpacingMeters = centerline.lengthMeters / tieCount;
  const halfLength = centerline.lengthMeters / 2;
  const ties: BetaRailTiePlacement[] = [];
  for (let index = 0; index < tieCount; index += 1) {
    const s = -halfLength + tieSpacingMeters * (index + 0.5);
    const profile = sampleProfileAtS(stations, s);
    ties.push({
      s,
      x: profile.x,
      z: profile.z,
      tx: profile.tx,
      tz: profile.tz,
      nx: profile.nx,
      nz: profile.nz,
      y: profile.formationY + RAIL_SEAT_LIFT - BETA_RAIL_TIE_THICKNESS_METERS,
    });
  }

  return {
    centerline,
    stations,
    ties,
    tieSpacingMeters,
    formationMaxDeviationFromTerrain,
    maxFormationGrade,
  };
}

interface BallastCrossSection {
  readonly station: BetaRailCorridorStation;
  readonly positions: readonly P3[];
  readonly groundAtOuter: readonly [number, number];
}

const BALLAST_OFFSETS = [
  -BALLAST_SHOULDER_WIDTH / 2,
  -BALLAST_SHOULDER_WIDTH * 0.4,
  -BALLAST_TOP_WIDTH / 2,
  BALLAST_TOP_WIDTH / 2,
  BALLAST_SHOULDER_WIDTH * 0.4,
  BALLAST_SHOULDER_WIDTH / 2,
] as const;

function offsetPoint(station: BetaRailCorridorStation, offset: number, y: number): P3 {
  return [station.x + station.nx * offset, y, station.z + station.nz * offset];
}

function sampleGround(terrain: TerrainSampler | undefined, x: number, z: number, fallback: number): number {
  return terrain?.hasTerrain ? terrain.sampleHeight(x, z) : fallback;
}

function createBallastCrossSections(model: BetaRailCorridorModel, terrain?: TerrainSampler): BallastCrossSection[] {
  return model.stations.map((station) => {
    const outerLeft = offsetPoint(station, BALLAST_OFFSETS[0], 0);
    const outerRight = offsetPoint(station, BALLAST_OFFSETS[5], 0);
    const groundLeft = sampleGround(terrain, outerLeft[0], outerLeft[2], station.terrainY);
    const groundRight = sampleGround(terrain, outerRight[0], outerRight[2], station.terrainY);
    const topY = station.formationY + BALLAST_TOP_LIFT;

    // The rail formation is an engineered surface, not a drape over the cutting
    // slopes. Keep the shoulders in a shallow fixed section relative to the
    // formation; where the cutting terrain rises they are honestly buried,
    // and where it falls away the vertical skirts below provide the contact.
    // This avoids the former terrain-following shoulder reading as a broad,
    // featureless concrete-colored hillside at pedestrian eye level.
    const outerY = station.formationY - 0.24;
    const shoulderY = topY - (topY - outerY) * 0.42;
    const ys = [outerY, shoulderY, topY, topY, shoulderY, outerY];
    return {
      station,
      positions: BALLAST_OFFSETS.map((offset, index) => offsetPoint(station, offset, ys[index]!)),
      groundAtOuter: [groundLeft, groundRight],
    };
  });
}

function pushBallast(sink: GeometrySink, sections: readonly BallastCrossSection[]): void {
  for (let index = 0; index < sections.length - 1; index += 1) {
    const a = sections[index]!;
    const b = sections[index + 1]!;
    for (let band = 0; band < BALLAST_OFFSETS.length - 1; band += 1) {
      const hex = band === 2 ? BALLAST_HEX : BALLAST_SHOULDER_HEX;
      pushQuadHex(sink, a.positions[band]!, b.positions[band]!, b.positions[band + 1]!, a.positions[band + 1]!, [0, 1, 0], hex);
    }
    for (const side of [0, BALLAST_OFFSETS.length - 1] as const) {
      const outwardSign = side === 0 ? -1 : 1;
      const nx = ((a.station.nx + b.station.nx) / 2) * outwardSign;
      const nz = ((a.station.nz + b.station.nz) / 2) * outwardSign;
      const aTop = a.positions[side]!;
      const bTop = b.positions[side]!;
      const aBottom: P3 = [aTop[0], aTop[1] - BALLAST_SKIRT_DEPTH, aTop[2]];
      const bBottom: P3 = [bTop[0], bTop[1] - BALLAST_SKIRT_DEPTH, bTop[2]];
      pushQuadHex(sink, aTop, bTop, bBottom, aBottom, [nx, 0, nz], BALLAST_SHOULDER_HEX);
    }
  }

  for (const end of [0, sections.length - 1] as const) {
    const section = sections[end]!;
    const sign = end === 0 ? -1 : 1;
    const normal: P3 = [section.station.tx * sign, 0, section.station.tz * sign];
    for (let band = 0; band < BALLAST_OFFSETS.length - 1; band += 1) {
      const a = section.positions[band]!;
      const b = section.positions[band + 1]!;
      pushQuadHex(
        sink,
        [a[0], a[1] - 0.18, a[2]],
        [b[0], b[1] - 0.18, b[2]],
        b,
        a,
        normal,
        BALLAST_SHOULDER_HEX,
      );
    }
  }
}

function measureBallastConformance(sections: readonly BallastCrossSection[], terrain?: TerrainSampler): {
  readonly stations: { readonly min: number; readonly max: number };
  readonly midpoints: { readonly min: number; readonly max: number };
} {
  const stationLifts: number[] = [];
  const midpointLifts: number[] = [];
  for (const [index, section] of sections.entries()) {
    for (const side of [0, 1] as const) {
      const top = section.positions[side === 0 ? 0 : BALLAST_OFFSETS.length - 1]!;
      stationLifts.push(top[1] - section.groundAtOuter[side]);
    }
    if (!terrain?.hasTerrain || index + 1 >= sections.length) continue;
    const next = sections[index + 1]!;
    for (const offsetIndex of [0, BALLAST_OFFSETS.length - 1] as const) {
      const a = section.positions[offsetIndex]!;
      const b = next.positions[offsetIndex]!;
      const x = (a[0] + b[0]) / 2;
      const z = (a[2] + b[2]) / 2;
      const y = (a[1] + b[1]) / 2;
      midpointLifts.push(y - terrain.sampleHeight(x, z));
    }
  }
  return {
    stations: { min: Math.min(...stationLifts), max: Math.max(...stationLifts) },
    midpoints: { min: Math.min(...midpointLifts), max: Math.max(...midpointLifts) },
  };
}

function pushTies(sink: GeometrySink, model: BetaRailCorridorModel): void {
  for (const tie of model.ties) {
    pushOrientedBox(
      sink,
      tie.x,
      tie.z,
      tie.nx,
      tie.nz,
      BETA_RAIL_TIE_LENGTH_METERS,
      BETA_RAIL_TIE_WIDTH_METERS,
      tie.y,
      tie.y + BETA_RAIL_TIE_THICKNESS_METERS,
      TIE_HEX,
    );
  }
}

function railPoint(station: BetaRailCorridorStation, lateralOffset: number, y: number): P3 {
  return [station.x + station.nx * lateralOffset, y, station.z + station.nz * lateralOffset];
}

function pushRailLayer(
  sink: GeometrySink,
  model: BetaRailCorridorModel,
  centerOffset: number,
  width: number,
  bottomLift: number,
  topLift: number,
  topHex: number,
  sideHex: number,
  emitTop = true,
): void {
  const lowOffset = centerOffset - width / 2;
  const highOffset = centerOffset + width / 2;
  const stations = model.stations;
  for (let index = 0; index < stations.length - 1; index += 1) {
    const a = stations[index]!;
    const b = stations[index + 1]!;
    const aBottom = a.formationY + bottomLift;
    const bBottom = b.formationY + bottomLift;
    const aTop = a.formationY + topLift;
    const bTop = b.formationY + topLift;
    const lowTop0 = railPoint(a, lowOffset, aTop);
    const lowTop1 = railPoint(b, lowOffset, bTop);
    const highTop0 = railPoint(a, highOffset, aTop);
    const highTop1 = railPoint(b, highOffset, bTop);
    if (emitTop) pushQuadHex(sink, lowTop0, lowTop1, highTop1, highTop0, [0, 1, 0], topHex);

    const lowBottom0 = railPoint(a, lowOffset, aBottom);
    const lowBottom1 = railPoint(b, lowOffset, bBottom);
    const highBottom0 = railPoint(a, highOffset, aBottom);
    const highBottom1 = railPoint(b, highOffset, bBottom);
    const nx = (a.nx + b.nx) / 2;
    const nz = (a.nz + b.nz) / 2;
    pushQuadHex(sink, highBottom0, highBottom1, highTop1, highTop0, [nx, 0, nz], sideHex);
    pushQuadHex(sink, lowBottom0, lowBottom1, lowTop1, lowTop0, [-nx, 0, -nz], sideHex);
  }
}

function pushRailEndCap(
  sink: GeometrySink,
  station: BetaRailCorridorStation,
  centerOffset: number,
  width: number,
  bottomY: number,
  topY: number,
  normalSign: -1 | 1,
): void {
  pushQuadHex(
    sink,
    railPoint(station, centerOffset - width / 2, bottomY),
    railPoint(station, centerOffset + width / 2, bottomY),
    railPoint(station, centerOffset + width / 2, topY),
    railPoint(station, centerOffset - width / 2, topY),
    [station.tx * normalSign, 0, station.tz * normalSign],
    RAIL_HEX,
  );
}

function pushRail(sink: GeometrySink, model: BetaRailCorridorModel, side: -1 | 1): void {
  const centerOffset = side * (BETA_RAIL_GAUGE_METERS / 2 + BETA_RAIL_HEAD_WIDTH_METERS / 2);
  const railBottomLift = RAIL_SEAT_LIFT;
  const footTopLift = railBottomLift + BETA_RAIL_FOOT_HEIGHT_METERS;
  const railTopLift = railBottomLift + BETA_RAIL_HEIGHT_METERS;
  const headBottomLift = railTopLift - BETA_RAIL_HEAD_HEIGHT_METERS;

  // A rectangular bar was enough for distant continuity, but at walking range
  // it read as a blue steel beam. The foot/web/head layering uses explicitly
  // declared design constants while preserving the measured OSM gauge.
  pushRailLayer(sink, model, centerOffset, BETA_RAIL_FOOT_WIDTH_METERS, railBottomLift, footTopLift, RAIL_HEX, RAIL_HEX);
  pushRailLayer(sink, model, centerOffset, BETA_RAIL_WEB_WIDTH_METERS, footTopLift, headBottomLift, RAIL_HEX, RAIL_HEX, false);
  pushRailLayer(sink, model, centerOffset, BETA_RAIL_HEAD_WIDTH_METERS, headBottomLift, railTopLift, RAIL_HEAD_HEX, RAIL_HEX);

  for (const end of [0, model.stations.length - 1] as const) {
    const station = model.stations[end]!;
    const normalSign = end === 0 ? -1 : 1;
    const bottom = station.formationY + railBottomLift;
    const footTop = station.formationY + footTopLift;
    const headBottom = station.formationY + headBottomLift;
    const top = station.formationY + railTopLift;
    pushRailEndCap(sink, station, centerOffset, BETA_RAIL_FOOT_WIDTH_METERS, bottom, footTop, normalSign);
    pushRailEndCap(sink, station, centerOffset, BETA_RAIL_WEB_WIDTH_METERS, footTop, headBottom, normalSign);
    pushRailEndCap(sink, station, centerOffset, BETA_RAIL_HEAD_WIDTH_METERS, headBottom, top, normalSign);
  }
}

interface WallConformanceTracker {
  values: number[];
}

function trackWallBottom(tracker: WallConformanceTracker, bottomY: number, terrainY: number): void {
  tracker.values.push(bottomY - terrainY);
}

function pushWingWall(
  sink: GeometrySink,
  layout: BetaBridgeLayout,
  abutmentSign: -1 | 1,
  endSign: -1 | 1,
  terrain: TerrainSampler | undefined,
  tracker: WallConformanceTracker,
): void {
  const innerU = abutmentSign * (layout.halfLength - BETA_BRIDGE_ABUTMENT_WIDTH + 0.08);
  const outerU = abutmentSign * (layout.halfLength - 0.08);
  const startV = endSign * (layout.halfWidth - 0.78);
  const endV = endSign * (layout.halfWidth + 2.0);
  const start = betaBridgeLocalToWorld(layout, innerU, startV);
  const end = betaBridgeLocalToWorld(layout, outerU, endV);
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (length < 0.5) return;
  const tx = (end[0] - start[0]) / length;
  const tz = (end[1] - start[1]) / length;
  const nx = -tz;
  const nz = tx;
  const endTerrain = terrain?.hasTerrain ? terrain.sampleHeight(end[0], end[1]) : 0;
  const startHeightAboveTerrain = 1.12;
  const endHeightAboveTerrain = 0.58;
  const segmentCount = Math.max(2, Math.ceil(length / 1.1));
  const halfThickness = WALL_THICKNESS / 2;
  const stations: {
    readonly centerX: number;
    readonly centerZ: number;
    readonly bottomY: number;
    readonly left: P3;
    readonly right: P3;
    readonly leftBottom: P3;
    readonly rightBottom: P3;
    readonly topY: number;
  }[] = [];

  for (let index = 0; index <= segmentCount; index += 1) {
    const t = index / segmentCount;
    const x = start[0] + (end[0] - start[0]) * t;
    const z = start[1] + (end[1] - start[1]) * t;
    const centerTerrain = sampleGround(terrain, x, z, endTerrain);
    const leftTerrain = sampleGround(terrain, x + nx * halfThickness, z + nz * halfThickness, centerTerrain);
    const rightTerrain = sampleGround(terrain, x - nx * halfThickness, z - nz * halfThickness, centerTerrain);
    const lowestTerrain = Math.min(centerTerrain, leftTerrain, rightTerrain);
    const bottomY = lowestTerrain - WINGWALL_BOTTOM_EMBED;
    const heightAboveTerrain = startHeightAboveTerrain + (endHeightAboveTerrain - startHeightAboveTerrain) * t;
    const topY = Math.max(
      bottomY + 0.32,
      Math.min(layout.deckUndersideY - 0.34, centerTerrain + heightAboveTerrain),
    );
    trackWallBottom(tracker, bottomY, lowestTerrain);
    stations.push({
      centerX: x,
      centerZ: z,
      bottomY,
      left: [x + nx * halfThickness, topY, z + nz * halfThickness],
      right: [x - nx * halfThickness, topY, z - nz * halfThickness],
      leftBottom: [x + nx * halfThickness, bottomY, z + nz * halfThickness],
      rightBottom: [x - nx * halfThickness, bottomY, z - nz * halfThickness],
      topY,
    });
  }

  for (let index = 0; index < stations.length - 1; index += 1) {
    const a = stations[index]!;
    const b = stations[index + 1]!;
    pushQuadHex(sink, a.leftBottom, b.leftBottom, b.left, a.left, [nx, 0, nz], CONCRETE);
    pushQuadHex(sink, a.rightBottom, b.rightBottom, b.right, a.right, [-nx, 0, -nz], CONCRETE);
    pushQuadHex(sink, a.left, b.left, b.right, a.right, [0, 1, 0], STONE);
  }

  // Construction joints make the short retaining-wall returns read as built
  // concrete at walking range instead of a single untextured terrain-like
  // triangular plane. Their spacing derives from the wall segmentation above
  // and is design inference, not a measured Beta Bridge joint survey.
  const seamHalfWidth = 0.022;
  for (let index = 1; index < stations.length - 1; index += 1) {
    const station = stations[index]!;
    if (station.topY - station.bottomY < 0.42) continue;
    for (const side of [-1, 1] as const) {
      const surfaceX = station.centerX + nx * halfThickness * side + nx * 0.006 * side;
      const surfaceZ = station.centerZ + nz * halfThickness * side + nz * 0.006 * side;
      const ax = surfaceX - tx * seamHalfWidth;
      const az = surfaceZ - tz * seamHalfWidth;
      const bx = surfaceX + tx * seamHalfWidth;
      const bz = surfaceZ + tz * seamHalfWidth;
      pushQuadHex(
        sink,
        [ax, station.bottomY + 0.04, az],
        [bx, station.bottomY + 0.04, bz],
        [bx, station.topY - 0.035, bz],
        [ax, station.topY - 0.035, az],
        [nx * side, 0, nz * side],
        WALL_SEAM_HEX,
      );
    }
  }
  for (const endIndex of [0, stations.length - 1] as const) {
    const station = stations[endIndex]!;
    const sign = endIndex === 0 ? -1 : 1;
    pushQuadHex(
      sink,
      station.leftBottom,
      station.rightBottom,
      station.right,
      station.left,
      [tx * sign, 0, tz * sign],
      CONCRETE,
    );
  }
}

function pushAbutmentExteriorTreatments(sink: GeometrySink, layout: BetaBridgeLayout): void {
  const faceHalfV = (layout.width - 0.9) / 2;
  const faceWidth = BETA_BRIDGE_ABUTMENT_WIDTH - 0.08;
  for (const abutment of layout.abutments) {
    const bottomY = abutment.bottomY + 0.16;
    const topY = layout.deckUndersideY - 0.045;
    const plinthTopY = bottomY + 0.74;
    for (const sideSign of [-1, 1] as const) {
      const faceV = sideSign * faceHalfV;
      const outwardStripV = (offset: number) => faceV + sideSign * offset;

      // The rail-side end faces of the abutment boxes are the surfaces a
      // pedestrian actually sees from the cutting. Treat them as narrow
      // formed-concrete end walls: proud base course, two vertical formwork
      // bays, horizontal course joints, and one center vertical joint. All
      // proportions are restrained design inference because the OSM evidence
      // supplies only the bridge plan and rail centerline.
      const [baseX, baseZ] = betaBridgeLocalToWorld(layout, abutment.centerU, outwardStripV(0.012));
      pushOrientedVerticalPanel(sink, baseX, baseZ, layout.ux, layout.uz, faceWidth, bottomY, plinthTopY, STONE);

      for (const bay of [0, 1] as const) {
        const bayWidth = faceWidth / 2;
        const centerU = abutment.centerU + (bay - 0.5) * bayWidth;
        const [x, z] = betaBridgeLocalToWorld(layout, centerU, outwardStripV(0.015 + bay * 0.005));
        pushOrientedVerticalPanel(
          sink,
          x,
          z,
          layout.ux,
          layout.uz,
          bayWidth - 0.04,
          plinthTopY,
          topY - 0.05,
          ABUTMENT_FORMWORK_HEXES[bay]!,
        );
      }

      for (const seam of [1, 2] as const) {
        const y = plinthTopY + ((topY - plinthTopY) * seam) / 3;
        const [x, z] = betaBridgeLocalToWorld(layout, abutment.centerU, outwardStripV(0.026));
        pushOrientedVerticalPanel(sink, x, z, layout.ux, layout.uz, faceWidth - 0.04, y - 0.018, y + 0.018, WALL_SEAM_HEX);
      }
      const [jointX, jointZ] = betaBridgeLocalToWorld(layout, abutment.centerU, outwardStripV(0.027));
      pushOrientedVerticalPanel(sink, jointX, jointZ, layout.ux, layout.uz, 0.038, plinthTopY - 0.02, topY - 0.06, WALL_SEAM_HEX);
    }
  }
}

function pushAbutmentTreatments(sink: GeometrySink, layout: BetaBridgeLayout): void {
  for (const abutment of layout.abutments) {
    const sign = abutment.sign;
    const innerU = sign * (layout.halfLength - BETA_BRIDGE_ABUTMENT_WIDTH);
    const panelU = innerU - sign * 0.024;
    const panelWidth = layout.width - 1.15;
    const bottomY = abutment.bottomY + 0.16;
    const topY = layout.deckUndersideY - 0.045;

    // Retaining-abutment construction logic: a slightly proud bottom plinth
    // plus a restrained formwork joint grid. The rail evidence does not survey
    // these joints; they are small-scale design inference that keeps the tall
    // wall legible without inventing ornament.
    const plinthTopY = bottomY + 0.74;
    const [plinthX, plinthZ] = betaBridgeLocalToWorld(layout, innerU - sign * 0.085, 0);
    pushOrientedBox(
      sink,
      plinthX,
      plinthZ,
      layout.vx,
      layout.vz,
      panelWidth - 0.22,
      0.15,
      bottomY,
      plinthTopY,
      STONE,
      false,
    );

    const bayCount = 6;
    const bayWidth = panelWidth / bayCount;
    for (let bay = 0; bay < bayCount; bay += 1) {
      const centerV = -panelWidth / 2 + bayWidth * (bay + 0.5);
      const panelOffset = 0.014 + (bay % 2) * 0.005;
      const [x, z] = betaBridgeLocalToWorld(layout, panelU - sign * panelOffset, centerV);
      pushOrientedVerticalPanel(
        sink,
        x,
        z,
        layout.vx,
        layout.vz,
        bayWidth - 0.045,
        plinthTopY,
        topY - 0.048,
        ABUTMENT_FORMWORK_HEXES[bay % ABUTMENT_FORMWORK_HEXES.length]!,
      );
    }

    const seamCount = 4;
    for (let seam = 1; seam <= seamCount; seam += 1) {
      const y = plinthTopY + ((topY - plinthTopY) * seam) / (seamCount + 1);
      const [x, z] = betaBridgeLocalToWorld(layout, panelU - sign * 0.024, 0);
      pushOrientedBox(sink, x, z, layout.vx, layout.vz, panelWidth - 0.35, 0.022, y - 0.017, y + 0.017, WALL_SEAM_HEX, false);
    }
    for (let joint = 1; joint < bayCount; joint += 1) {
      const centerV = -panelWidth / 2 + bayWidth * joint;
      const [x, z] = betaBridgeLocalToWorld(layout, panelU - sign * 0.026, centerV);
      pushOrientedBox(sink, x, z, layout.vx, layout.vz, 0.042, 0.024, plinthTopY - 0.02, topY - 0.055, WALL_SEAM_HEX, false);
    }

    STATIC_PAINT_STRATA.forEach((layer, index) => {
      const paintU = innerU - sign * (0.044 + index * 0.004);
      const [x, z] = betaBridgeLocalToWorld(layout, paintU, 0);
      const y1 = layout.deckUndersideY - layer.gapBelowUnderside;
      const y0 = y1 - layer.height;
      pushOrientedBox(sink, x, z, layout.vx, layout.vz, panelWidth - 0.72, 0.025 + index * 0.004, y0, y1, layer.hex, false);
    });
  }
}

export function createBetaRailCorridorGeometry(
  model: BetaRailCorridorModel,
  layout: BetaBridgeLayout,
  terrain?: TerrainSampler,
): { readonly geometry: THREE.BufferGeometry; readonly diagnostics: BetaRailCorridorDiagnostics } {
  const sink = createSink();
  const ballastSections = createBallastCrossSections(model, terrain);
  pushBallast(sink, ballastSections);
  pushTies(sink, model);
  pushRail(sink, model, -1);
  pushRail(sink, model, 1);
  pushAbutmentTreatments(sink, layout);
  pushAbutmentExteriorTreatments(sink, layout);
  const wallTracker: WallConformanceTracker = { values: [] };
  for (const abutmentSign of [-1, 1] as const) {
    for (const endSign of [-1, 1] as const) {
      pushWingWall(sink, layout, abutmentSign, endSign, terrain, wallTracker);
    }
  }
  const ballastConformance = measureBallastConformance(ballastSections, terrain);
  const diagnostics: BetaRailCorridorDiagnostics = {
    triangleCount: sink.triangleCount,
    tieCount: model.ties.length,
    tieSpacingMeters: model.tieSpacingMeters,
    tieLengthMeters: BETA_RAIL_TIE_LENGTH_METERS,
    gaugeMeters: BETA_RAIL_GAUGE_METERS,
    railHeadWidthMeters: BETA_RAIL_HEAD_WIDTH_METERS,
    railFootWidthMeters: BETA_RAIL_FOOT_WIDTH_METERS,
    railWebWidthMeters: BETA_RAIL_WEB_WIDTH_METERS,
    railHeadHeightMeters: BETA_RAIL_HEAD_HEIGHT_METERS,
    railContinuousStationCount: model.stations.length,
    corridorLengthMeters: model.centerline.lengthMeters,
    ballastOuterLiftAtStations: ballastConformance.stations,
    ballastOuterLiftAtMidpoints: ballastConformance.midpoints,
    wingwallBottomRelativeToTerrain: {
      min: Math.min(...wallTracker.values),
      max: Math.max(...wallTracker.values),
    },
  };
  return { geometry: buildGeometry(sink), diagnostics };
}

export function buildBetaRailCorridorLandmark(
  group: THREE.Group,
  materials: WorldMaterials,
  terrain: TerrainSampler | undefined,
  layout: BetaBridgeLayout,
): THREE.Mesh {
  const model = createBetaRailCorridorModel(layout, terrain);
  const { geometry, diagnostics } = createBetaRailCorridorGeometry(model, layout, terrain);
  const mesh = new THREE.Mesh(geometry, materials.solid);
  mesh.name = "landmark-beta-rail-corridor";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.betaRailCorridor = true;
  mesh.userData.sourceId = BETA_RAIL_CORRIDOR_PROVENANCE.sourceId;
  mesh.userData.osmWayIds = [...model.centerline.sourceWayIds];
  mesh.userData.triangleCount = diagnostics.triangleCount;
  mesh.userData.corridorLengthMeters = diagnostics.corridorLengthMeters;
  mesh.userData.gaugeMeters = diagnostics.gaugeMeters;
  mesh.userData.tieSpacingMeters = diagnostics.tieSpacingMeters;
  mesh.userData.tieCount = diagnostics.tieCount;
  mesh.userData.staticPaintStrata = true;
  mesh.userData.repaintable = false;
  group.add(mesh);
  return mesh;
}
