import * as THREE from "three";
import type { Vec2, WorldSnapshot } from "@/types/world";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, createSink, pushQuadHex, type GeometrySink } from "../../render/merge";
import { pushFlatRibbonTo } from "../ribbons";
import { createTerrainSampler, type TerrainSampler } from "../terrain-sampler";
import { collectMeasuredStairRuns, type MeasuredStairRun } from "../steps";
import {
  SOUTHLAWN_SEQUENCE_PROVENANCE,
  SOUTHLAWN_SEQUENCE_SOURCE_ID,
  type SouthlawnEvidenceClass,
} from "./southlawn-sequence-evidence";

/**
 * V3 is intentionally subtractive: only walking-surface fabric that survived
 * parent inspection is admitted. Every piece is flush, walkable, collisionless,
 * and clipped away from uncertain junctions rather than extended by invention.
 */
const HARDSCAPE_SURFACE_LIFT = 0.078;
const CONNECTIVE_INLAY_LIFT = 0.096;
const STAIR_INLAY_LIFT = 0.006;
const EDGE_INLAY_WIDTH = 0.26;
const EDGE_INLAY_INSET = 0.025;
const TRANSVERSE_CONTROL_DEPTH = 0.24;
const TRANSVERSE_CONTROL_SPACING = 4.2;
const JUNCTION_CLIP_DISTANCE = 2;
const ENDPOINT_CLIP_DISTANCE = 1.2;
const SHARP_TURN_RADIANS = (35 * Math.PI) / 180;
const SURFACE_SAMPLE_SPACING = 0.9;
const CONNECTIVE_BRICK = 0x835147;

interface Centerline {
  readonly points: readonly Vec2[];
  readonly cumulative: readonly number[];
  readonly length: number;
}

interface CenterFrame {
  readonly station: number;
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
}

export interface SouthlawnSurfaceBand {
  readonly id: string;
  readonly lineId: string;
  readonly role: "continuous-edge-inlay" | "transverse-control-inlay";
  readonly evidenceClass: SouthlawnEvidenceClass;
  readonly startStation: number;
  readonly endStation: number;
  readonly lateralCenter: number;
  readonly widthMeters: number;
  readonly liftAboveTerrainMeters: number;
  readonly lengthMeters: number;
  readonly color: number;
}

export interface SouthlawnStairInlay {
  readonly id: string;
  readonly lineId: string;
  readonly evidenceClass: SouthlawnEvidenceClass;
  readonly treadCount: number;
  readonly widthMeters: number;
  readonly liftAboveTreadMeters: number;
  readonly color: number;
}

export interface SouthlawnSequenceModel {
  readonly sourceId: string;
  readonly stair: {
    readonly lineId: string;
    readonly semanticStepCount: number;
    readonly inclineEvidence: "conflicts" | "agrees" | "indeterminate" | "not-provided";
    readonly lengthMeters: number;
  };
  readonly slope: {
    readonly lineId: string;
    readonly treatedAs: "sloped-terrace-walk";
    readonly intermediateStairsInvented: false;
    readonly lengthMeters: number;
    readonly treatmentStartStation: number;
    readonly treatmentEndStation: number;
    readonly lowerJunctionClipDistanceMeters: number;
  };
  readonly admissions: {
    readonly scholasticEdgeInlays: true;
    readonly scholasticControlInlays: true;
    measuredStairTreadInlays: true;
  };
  readonly omissions: {
    readonly cabellReleaseEdgeInlays: "v2-junction-fragments";
    readonly paverLinkEdgeInlays: "redundant-on-brick-paver-field";
    readonly fullWidthThresholdInlays: "clean-alignment-not-proven";
  };
  readonly surfaceBands: readonly SouthlawnSurfaceBand[];
  readonly stairInlays: readonly SouthlawnStairInlay[];
  readonly missingEvidence: readonly string[];
  readonly collisionVolumesAdded: 0;
}

export interface SouthlawnSequenceDiagnostics {
  readonly triangleCount: number;
  readonly drawCalls: 1;
  readonly continuousEdgeInlayLengthMeters: number;
  readonly stairTreadInlayCount: number;
  readonly transverseControlInlayCount: number;
  readonly surfaceLiftAbovePathMeters: number;
  readonly stairInlayLiftMeters: number;
  readonly maxVerticalReliefMeters: number;
  readonly collisionVolumesAdded: 0;
  readonly raisedObstructionsAdded: 0;
  readonly omittedSurfaceTreatments: 3;
}

function cleanPolyline(points: readonly Vec2[]): Vec2[] {
  const clean: Vec2[] = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) clean.push([point[0], point[1]]);
  }
  return clean;
}

function createCenterline(points: readonly Vec2[]): Centerline {
  const clean = cleanPolyline(points);
  if (clean.length < 2) throw new Error("South Lawn sequence requires a two-point centerline");
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < clean.length - 1; index += 1) {
    length += Math.hypot(clean[index + 1]![0] - clean[index]![0], clean[index + 1]![1] - clean[index]![1]);
    cumulative.push(length);
  }
  if (length <= 1e-7) throw new Error("South Lawn sequence centerline has zero length");
  return { points: clean, cumulative, length };
}

function frameAt(centerline: Centerline, station: number): CenterFrame {
  const clamped = Math.max(0, Math.min(centerline.length, station));
  let index = 0;
  while (index < centerline.cumulative.length - 2 && centerline.cumulative[index + 1]! < clamped) index += 1;
  const a = centerline.points[index]!;
  const b = centerline.points[index + 1]!;
  const s0 = centerline.cumulative[index]!;
  const s1 = centerline.cumulative[index + 1]!;
  const segmentLength = Math.max(1e-7, s1 - s0);
  const t = (clamped - s0) / segmentLength;
  const tx = (b[0] - a[0]) / segmentLength;
  const tz = (b[1] - a[1]) / segmentLength;
  return {
    station: clamped,
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    tx,
    tz,
    nx: tz,
    nz: -tx,
  };
}

function turnAngleAt(centerline: Centerline, vertexIndex: number): number {
  const previous = centerline.points[vertexIndex - 1];
  const vertex = centerline.points[vertexIndex];
  const next = centerline.points[vertexIndex + 1];
  if (!previous || !vertex || !next) return 0;
  const ax = vertex[0] - previous[0];
  const az = vertex[1] - previous[1];
  const bx = next[0] - vertex[0];
  const bz = next[1] - vertex[1];
  const la = Math.hypot(ax, az);
  const lb = Math.hypot(bx, bz);
  if (la <= 1e-7 || lb <= 1e-7) return 0;
  const dot = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb)));
  return Math.acos(dot);
}

function firstSharpTurnStation(centerline: Centerline): number | null {
  for (let index = 1; index < centerline.points.length - 1; index += 1) {
    if (turnAngleAt(centerline, index) >= SHARP_TURN_RADIANS) return centerline.cumulative[index]!;
  }
  return null;
}

function sampledClippedCenterlinePoints(centerline: Centerline, startStation: number, endStation: number): Vec2[] {
  const start = Math.max(0, Math.min(centerline.length, startStation));
  const end = Math.max(0, Math.min(centerline.length, endStation));
  if (end - start <= 1e-7) throw new Error("sampled South Lawn surface band has zero length");
  const divisions = Math.max(1, Math.ceil((end - start) / SURFACE_SAMPLE_SPACING));
  const points: Vec2[] = [];
  for (let division = 0; division <= divisions; division += 1) {
    const frame = frameAt(centerline, start + ((end - start) * division) / divisions);
    const last = points[points.length - 1];
    if (!last || Math.hypot(frame.x - last[0], frame.z - last[1]) > 1e-7) points.push([frame.x, frame.z]);
  }
  return points;
}

function offsetPathPoints(points: readonly Vec2[], lateral: number): Vec2[] {
  const out: Vec2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[Math.max(0, index - 1)]!;
    const b = points[Math.min(points.length - 1, index + 1)]!;
    const segmentLength = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const ux = (b[0] - a[0]) / segmentLength;
    const uz = (b[1] - a[1]) / segmentLength;
    out.push([points[index]![0] + uz * lateral, points[index]![1] - ux * lateral]);
  }
  return out;
}

function requiredLine(world: WorldSnapshot, id: string) {
  const line = world.lines.find((candidate) => candidate.id === id);
  if (!line) throw new Error(`South Lawn sequence missing measured circulation line ${id}`);
  return line;
}

function edgeBand(lineId: string, id: string, startStation: number, endStation: number, lateralCenter: number): SouthlawnSurfaceBand {
  return {
    id,
    lineId,
    role: "continuous-edge-inlay",
    evidenceClass: "derived",
    startStation,
    endStation,
    lateralCenter,
    widthMeters: EDGE_INLAY_WIDTH,
    liftAboveTerrainMeters: CONNECTIVE_INLAY_LIFT,
    lengthMeters: endStation - startStation,
    color: CONNECTIVE_BRICK,
  };
}

function controlBand(lineId: string, id: string, station: number, widthMeters: number): SouthlawnSurfaceBand {
  return {
    id,
    lineId,
    role: "transverse-control-inlay",
    evidenceClass: "derived",
    startStation: station - TRANSVERSE_CONTROL_DEPTH / 2,
    endStation: station + TRANSVERSE_CONTROL_DEPTH / 2,
    lateralCenter: 0,
    widthMeters,
    liftAboveTerrainMeters: CONNECTIVE_INLAY_LIFT,
    lengthMeters: TRANSVERSE_CONTROL_DEPTH,
    color: CONNECTIVE_BRICK,
  };
}

export function createSouthlawnSequenceModel(world: WorldSnapshot, terrain: TerrainSampler): SouthlawnSequenceModel {
  const stairLine = requiredLine(world, "w341343967");
  const slope = requiredLine(world, "w339366956");
  const slopeCenterline = createCenterline(slope.points);
  const stairRun = collectMeasuredStairRuns(world, terrain).byLineId.get(stairLine.id);
  if (!stairRun) throw new Error("South Lawn sequence missing measured east stair run w341343967");

  const firstJunctionTurn = firstSharpTurnStation(slopeCenterline) ?? slopeCenterline.length;
  const treatmentStart = Math.min(ENDPOINT_CLIP_DISTANCE, slopeCenterline.length / 4);
  const treatmentEnd = Math.max(treatmentStart + 8, firstJunctionTurn - JUNCTION_CLIP_DISTANCE);
  const slopeEdgeCenter = slope.width / 2 - EDGE_INLAY_WIDTH / 2 - EDGE_INLAY_INSET;
  const surfaceBands: SouthlawnSurfaceBand[] = [
    edgeBand(slope.id, "scholastic-walk-edge-inlay-negative", treatmentStart, treatmentEnd, -slopeEdgeCenter),
    edgeBand(slope.id, "scholastic-walk-edge-inlay-positive", treatmentStart, treatmentEnd, slopeEdgeCenter),
  ];

  const controlWidth = 2 * (Math.abs(slopeEdgeCenter) - EDGE_INLAY_WIDTH / 2);
  const firstControlIndex = Math.ceil((treatmentStart + TRANSVERSE_CONTROL_DEPTH / 2) / TRANSVERSE_CONTROL_SPACING);
  const lastControlIndex = Math.floor((treatmentEnd - TRANSVERSE_CONTROL_DEPTH / 2) / TRANSVERSE_CONTROL_SPACING);
  const controlStations: number[] = [];
  for (let index = firstControlIndex; index <= lastControlIndex; index += 1) {
    controlStations.push(index * TRANSVERSE_CONTROL_SPACING);
  }
  controlStations.forEach((station, index) => {
    surfaceBands.push(controlBand(slope.id, `scholastic-control-inlay-${String(index + 1).padStart(2, "0")}`, station, controlWidth));
  });

  return {
    sourceId: SOUTHLAWN_SEQUENCE_SOURCE_ID,
    stair: {
      lineId: stairRun.lineId,
      semanticStepCount: stairRun.semanticStepCount ?? stairRun.stepCount,
      inclineEvidence: stairRun.inclineAgreement,
      lengthMeters: stairRun.length,
    },
    slope: {
      lineId: slope.id,
      treatedAs: "sloped-terrace-walk",
      intermediateStairsInvented: false,
      lengthMeters: slopeCenterline.length,
      treatmentStartStation: treatmentStart,
      treatmentEndStation: treatmentEnd,
      lowerJunctionClipDistanceMeters: JUNCTION_CLIP_DISTANCE,
    },
    admissions: {
      scholasticEdgeInlays: true,
      scholasticControlInlays: true,
      measuredStairTreadInlays: true,
    },
    omissions: {
      cabellReleaseEdgeInlays: "v2-junction-fragments",
      paverLinkEdgeInlays: "redundant-on-brick-paver-field",
      fullWidthThresholdInlays: "clean-alignment-not-proven",
    },
    surfaceBands,
    stairInlays: [
      {
        id: "measured-stair-edge-inlays",
        lineId: stairRun.lineId,
        evidenceClass: "derived",
        treadCount: stairRun.treads.length,
        widthMeters: EDGE_INLAY_WIDTH,
        liftAboveTreadMeters: STAIR_INLAY_LIFT,
        color: CONNECTIVE_BRICK,
      },
    ],
    missingEvidence: ["jpa-crossing-at-w339366956-w931720399"],
    collisionVolumesAdded: 0,
  };
}

function pushSurfaceBand(
  sink: GeometrySink,
  centerline: Centerline,
  band: SouthlawnSurfaceBand,
): void {
  if (band.role === "continuous-edge-inlay") {
    const clipped = sampledClippedCenterlinePoints(centerline, band.startStation, band.endStation);
    pushFlatRibbonTo(offsetPathPoints(clipped, band.lateralCenter), band.widthMeters, band.liftAboveTerrainMeters, band.color, () => sink);
    return;
  }

  const station = (band.startStation + band.endStation) / 2;
  const frame = frameAt(centerline, station);
  const halfWidth = band.widthMeters / 2;
  pushFlatRibbonTo(
    [
      [frame.x - frame.nx * halfWidth, frame.z - frame.nz * halfWidth],
      [frame.x + frame.nx * halfWidth, frame.z + frame.nz * halfWidth],
    ],
    band.lengthMeters,
    band.liftAboveTerrainMeters,
    band.color,
    () => sink,
  );
}

function displaceSurfaceVerticesToTerrain(sink: GeometrySink, startPositionIndex: number, terrain: TerrainSampler): void {
  for (let index = startPositionIndex; index < sink.positions.length; index += 3) {
    sink.positions[index + 1] = (sink.positions[index + 1] ?? 0) + terrain.sampleHeight(sink.positions[index] ?? 0, sink.positions[index + 2] ?? 0);
  }
}

function pushStairInlays(sink: GeometrySink, run: MeasuredStairRun, inlay: SouthlawnStairInlay): void {
  const centerline = createCenterline(run.centerline);
  for (const tread of run.treads) {
    for (const side of [-1, 1] as const) {
      const lateralCenter = side * (run.width / 2 - inlay.widthMeters / 2 - EDGE_INLAY_INSET);
      const inner = lateralCenter - inlay.widthMeters / 2;
      const outer = lateralCenter + inlay.widthMeters / 2;
      const f0 = frameAt(centerline, tread.stationStart);
      const f1 = frameAt(centerline, tread.stationEnd);
      const y = tread.topY + inlay.liftAboveTreadMeters;
      const point = (frame: CenterFrame, lateral: number): [number, number, number] => [
        frame.x + frame.nx * lateral,
        y,
        frame.z + frame.nz * lateral,
      ];
      pushQuadHex(
        sink,
        point(f0, inner),
        point(f1, inner),
        point(f1, outer),
        point(f0, outer),
        [0, 1, 0],
        inlay.color,
        tread.index % 2 === 0 ? 1 : 0.965,
      );
    }
  }
}

export function createSouthlawnSequenceGeometry(
  model: SouthlawnSequenceModel,
  terrain: TerrainSampler,
  world?: WorldSnapshot,
): { geometry: THREE.BufferGeometry; diagnostics: SouthlawnSequenceDiagnostics } {
  if (!world) throw new Error("createSouthlawnSequenceGeometry requires the world snapshot for measured line geometry");
  const sink = createSink();
  const centerlines = new Map<string, Centerline>();
  for (const band of model.surfaceBands) {
    if (!centerlines.has(band.lineId)) centerlines.set(band.lineId, createCenterline(requiredLine(world, band.lineId).points));
  }
  const surfaceStartPositionIndex = sink.positions.length;
  for (const band of model.surfaceBands) pushSurfaceBand(sink, centerlines.get(band.lineId)!, band);
  displaceSurfaceVerticesToTerrain(sink, surfaceStartPositionIndex, terrain);

  const stairRun = collectMeasuredStairRuns(world, terrain).byLineId.get(model.stair.lineId);
  if (!stairRun) throw new Error(`South Lawn sequence missing measured stair ${model.stair.lineId}`);
  for (const inlay of model.stairInlays) pushStairInlays(sink, stairRun, inlay);

  const geometry = buildGeometry(sink);
  const continuousLength = model.surfaceBands
    .filter((band) => band.role === "continuous-edge-inlay")
    .reduce((sum, band) => sum + band.lengthMeters, 0);
  return {
    geometry,
    diagnostics: {
      triangleCount: sink.triangleCount,
      drawCalls: 1,
      continuousEdgeInlayLengthMeters: Number(continuousLength.toFixed(3)),
      stairTreadInlayCount: model.stairInlays.reduce((sum, inlay) => sum + inlay.treadCount * 2, 0),
      transverseControlInlayCount: model.surfaceBands.filter((band) => band.role === "transverse-control-inlay").length,
      surfaceLiftAbovePathMeters: Number((CONNECTIVE_INLAY_LIFT - HARDSCAPE_SURFACE_LIFT).toFixed(6)),
      stairInlayLiftMeters: STAIR_INLAY_LIFT,
      maxVerticalReliefMeters: Number(Math.max(CONNECTIVE_INLAY_LIFT - HARDSCAPE_SURFACE_LIFT, STAIR_INLAY_LIFT).toFixed(6)),
      collisionVolumesAdded: 0,
      raisedObstructionsAdded: 0,
      omittedSurfaceTreatments: 3,
    },
  };
}

export function buildSouthlawnSequenceLandmark(
  root: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): THREE.Mesh | null {
  const hasMeasuredSequence = world.lines.some((line) => line.id === "w341343967")
    && world.lines.some((line) => line.id === "w339366956");
  if (!hasMeasuredSequence) return null;
  const effectiveTerrain = terrain ?? createTerrainSampler(world.terrain);
  const model = createSouthlawnSequenceModel(world, effectiveTerrain);
  const { geometry, diagnostics } = createSouthlawnSequenceGeometry(model, effectiveTerrain, world);
  const mesh = new THREE.Mesh(geometry, materials.solid);
  mesh.name = "landmark-southlawn-sequence";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.userData = {
    sourceId: model.sourceId,
    features: {
      continuousFlushEdgeInlays: true,
      transverseControlInlays: diagnostics.transverseControlInlayCount,
      measuredStairTreadInlays: true,
      cabellReleaseEdgeInlaysOmitted: true,
      paverLinkEdgeInlaysOmitted: true,
      fullWidthThresholdInlaysOmitted: true,
      noRaisedCheekOrCurbBlocks: true,
      noIntermediateStairsInvented: true,
    },
    evidenceQuality: {
      measuredAnchors: "measured",
      connectiveSurfaceInlays: "derived",
      stairIncline: model.stair.inclineEvidence,
      crossingGap: "missing-evidence",
    },
    evidenceSources: SOUTHLAWN_SEQUENCE_PROVENANCE,
    triangleCount: diagnostics.triangleCount,
    drawCalls: diagnostics.drawCalls,
    terrainRegraded: false,
    collisionVolumesAdded: 0,
    raisedObstructionsAdded: 0,
    intermediateStairsInvented: false,
  };
  root.add(mesh);
  return mesh;
}
