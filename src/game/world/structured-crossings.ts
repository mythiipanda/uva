import type { Vec2, WorldLine, WorldLineSurface, WorldLineStructure, WorldSnapshot } from "@/types/world";
import { BRICK, CONCRETE, PATH, PLAZA, ROAD, STONE, WATER, WOOD_AREA } from "../materials/palette";
import { pushQuadHex, type SinkResolver } from "../render/merge";
import { betaBridgeWorldToLocal, createBetaBridgeLayout } from "./landmarks/beta-bridge-layout";
import type { TerrainSampler } from "./terrain-sampler";

export const STRUCTURED_CROSSING_MIN_LENGTH = 3.5;
export const STRUCTURED_CROSSING_MAX_LENGTH = 65;
export const STRUCTURED_CULVERT_MAX_LENGTH = 45;
export const STRUCTURED_CROSSING_MAX_TURN_RADIANS = 0.14;
export const STRUCTURED_CROSSING_MAX_LATERAL_DEVIATION = 0.6;
export const STRUCTURED_CROSSING_SURFACE_LIFT = 0.055;

const MAX_ENDPOINT_GRADE = 0.09;
const MAX_CULVERT_ENDPOINT_GRADE = 0.12;
const MAX_TERRAIN_ABOVE_DECK = 0.75;
const MAX_FLOOR_ABOVE_TERRAIN = 0.75;
const BRIDGE_UNDERSIDE_CLEARANCE = 0.7;

export type StructuredCrossingKind = "bridge-deck" | "underpass" | "culvert";

export interface StructuredCrossingPiece {
  points: Vec2[];
  centerX: number;
  centerZ: number;
  startCenterX: number;
  startCenterZ: number;
  axisX: number;
  axisZ: number;
  axisLength: number;
  startY: number;
  endY: number;
}

export interface StructuredCrossing {
  lineId: string;
  structure: WorldLineStructure;
  kind: StructuredCrossingKind;
  centerline: Vec2[];
  lineKind: WorldLine["kind"];
  width: number;
  length: number;
  startY: number;
  endY: number;
  terrainStartY: number;
  terrainEndY: number;
  layer: number;
  surface?: WorldLineSurface | undefined;
  covered?: boolean | undefined;
  explicitWidth?: boolean | undefined;
  minTerrainDelta: number;
  maxTerrainDelta: number;
  pieces: StructuredCrossingPiece[];
}

export type StructuredCrossingRejectionReason =
  | "unsupported-structure"
  | "unsupported-kind"
  | "unsupported-layer"
  | "invalid-geometry"
  | "too-short"
  | "too-long"
  | "sharp-turn"
  | "excessive-curvature"
  | "invalid-width"
  | "steep-endpoint-grade"
  | "terrain-above-deck"
  | "terrain-below-underpass"
  | "authored-beta-bridge";

export interface StructuredCrossingRejection {
  lineId: string;
  structure: WorldLineStructure;
  reason: StructuredCrossingRejectionReason;
}

export interface StructuredCrossingCollection {
  crossings: StructuredCrossing[];
  byLineId: Map<string, StructuredCrossing>;
  rejections: StructuredCrossingRejection[];
}

interface CenterlineMeasure {
  points: Vec2[];
  cumulative: number[];
  length: number;
  maxTurn: number;
  maxLateralDeviation: number;
}

interface VertexFrame {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

function cleanPolyline(points: readonly Vec2[]): Vec2[] {
  const clean: Vec2[] = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) clean.push([point[0], point[1]]);
  }
  return clean;
}

function measureCenterline(points: readonly Vec2[]): CenterlineMeasure | null {
  const clean = cleanPolyline(points);
  if (clean.length < 2) return null;
  const cumulative = [0];
  let length = 0;
  let maxTurn = 0;
  for (let i = 0; i < clean.length - 1; i += 1) {
    const a = clean[i]!;
    const b = clean[i + 1]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  if (length < 1e-7) return null;

  const first = clean[0]!;
  const last = clean[clean.length - 1]!;
  const chordX = last[0] - first[0];
  const chordZ = last[1] - first[1];
  const chordLength = Math.max(1e-7, Math.hypot(chordX, chordZ));
  let maxLateralDeviation = 0;
  for (let i = 1; i < clean.length - 1; i += 1) {
    const previous = clean[i - 1]!;
    const point = clean[i]!;
    const next = clean[i + 1]!;
    const ax = point[0] - previous[0];
    const az = point[1] - previous[1];
    const bx = next[0] - point[0];
    const bz = next[1] - point[1];
    const la = Math.hypot(ax, az);
    const lb = Math.hypot(bx, bz);
    if (la > 1e-7 && lb > 1e-7) {
      const dot = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb)));
      maxTurn = Math.max(maxTurn, Math.acos(dot));
    }
    maxLateralDeviation = Math.max(
      maxLateralDeviation,
      Math.abs((point[0] - first[0]) * chordZ - (point[1] - first[1]) * chordX) / chordLength,
    );
  }
  return { points: clean, cumulative, length, maxTurn, maxLateralDeviation };
}

function vertexFrames(points: readonly Vec2[]): VertexFrame[] {
  const frames: VertexFrame[] = [];
  for (let i = 0; i < points.length; i += 1) {
    let sx = 0;
    let sz = 0;
    if (i > 0) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
      sx += (b[0] - a[0]) / length;
      sz += (b[1] - a[1]) / length;
    }
    if (i < points.length - 1) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
      sx += (b[0] - a[0]) / length;
      sz += (b[1] - a[1]) / length;
    }
    const length = Math.max(1e-7, Math.hypot(sx, sz));
    const dx = sx / length;
    const dz = sz / length;
    frames.push({ x: points[i]![0], z: points[i]![1], nx: dz, nz: -dx });
  }
  return frames;
}

function surfaceColor(lineKind: WorldLine["kind"], surface: WorldLineSurface | undefined): number {
  if (lineKind === "road") return ROAD;
  switch (surface) {
    case "concrete":
      return CONCRETE;
    case "paving-stones":
    case "paved":
      return PLAZA;
    case "brick":
      return BRICK;
    case "wood":
      return WOOD_AREA;
    default:
      return PATH;
  }
}

function overlapsBetaBridge(line: WorldLine, terrain: TerrainSampler): boolean {
  const layout = createBetaBridgeLayout(terrain);
  const halfU = layout.halfLength + line.width / 2 + 0.65;
  const halfV = layout.halfWidth + line.width / 2 + 0.65;
  for (let i = 0; i < line.points.length - 1; i += 1) {
    const a = line.points[i]!;
    const b = line.points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const samples = Math.max(1, Math.ceil(length / 1.25));
    for (let sample = 0; sample <= samples; sample += 1) {
      const t = sample / samples;
      const [u, v] = betaBridgeWorldToLocal(layout, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      if (Math.abs(u) <= halfU && Math.abs(v) <= halfV) return true;
    }
  }
  return false;
}

function rejection(line: WorldLine, reason: StructuredCrossingRejectionReason): StructuredCrossingRejection {
  return { lineId: line.id, structure: line.circulation!.structure!, reason };
}

export function measureStructuredCrossing(line: WorldLine, terrain: TerrainSampler): StructuredCrossing | StructuredCrossingRejection | null {
  const circulation = line.circulation;
  const structure = circulation?.structure;
  if (!structure) return null;
  if (structure === "boardwalk" || structure === "building-passage") return rejection(line, "unsupported-structure");
  if ((structure === "bridge" || structure === "tunnel") && line.kind !== "road" && line.kind !== "path") {
    return rejection(line, "unsupported-kind");
  }
  if (structure === "culvert" && line.kind !== "water") return rejection(line, "unsupported-kind");

  const layer = circulation?.layer ?? 0;
  if (structure === "bridge" && layer <= 0) return rejection(line, "unsupported-layer");
  if ((structure === "tunnel" || structure === "culvert") && layer >= 0) return rejection(line, "unsupported-layer");
  if (overlapsBetaBridge(line, terrain)) return rejection(line, "authored-beta-bridge");

  const centerline = measureCenterline(line.points);
  if (!centerline) return rejection(line, "invalid-geometry");
  if (centerline.length < STRUCTURED_CROSSING_MIN_LENGTH) return rejection(line, "too-short");
  const maxLength = structure === "culvert" ? STRUCTURED_CULVERT_MAX_LENGTH : STRUCTURED_CROSSING_MAX_LENGTH;
  if (centerline.length > maxLength) return rejection(line, "too-long");
  if (centerline.maxTurn > STRUCTURED_CROSSING_MAX_TURN_RADIANS) return rejection(line, "sharp-turn");
  if (centerline.maxLateralDeviation > STRUCTURED_CROSSING_MAX_LATERAL_DEVIATION) return rejection(line, "excessive-curvature");
  if (!Number.isFinite(line.width) || line.width < 0.55 || line.width > 16) return rejection(line, "invalid-width");

  const first = centerline.points[0]!;
  const last = centerline.points[centerline.points.length - 1]!;
  const terrainStartY = terrain.sampleHeight(first[0], first[1]);
  const terrainEndY = terrain.sampleHeight(last[0], last[1]);
  const signedRise = terrainEndY - terrainStartY;
  const maxGrade = structure === "culvert" ? MAX_CULVERT_ENDPOINT_GRADE : MAX_ENDPOINT_GRADE;
  if (Math.abs(signedRise) / centerline.length > maxGrade) return rejection(line, "steep-endpoint-grade");

  let minTerrainDelta = Infinity;
  let maxTerrainDelta = -Infinity;
  for (const fraction of [0.25, 0.5, 0.75]) {
    const x = first[0] + (last[0] - first[0]) * fraction;
    const z = first[1] + (last[1] - first[1]) * fraction;
    const deckY = terrainStartY + signedRise * fraction;
    const delta = deckY - terrain.sampleHeight(x, z);
    minTerrainDelta = Math.min(minTerrainDelta, delta);
    maxTerrainDelta = Math.max(maxTerrainDelta, delta);
  }
  if (structure === "bridge" && minTerrainDelta < -MAX_TERRAIN_ABOVE_DECK) return rejection(line, "terrain-above-deck");
  if (structure === "tunnel" && maxTerrainDelta > MAX_FLOOR_ABOVE_TERRAIN) return rejection(line, "terrain-below-underpass");

  const kind: StructuredCrossingKind = structure === "bridge" ? "bridge-deck" : structure === "tunnel" ? "underpass" : "culvert";
  const frames = vertexFrames(centerline.points);
  const halfWidth = line.width / 2;
  const pieces: StructuredCrossingPiece[] = [];
  for (let i = 0; i < centerline.points.length - 1; i += 1) {
    const a = centerline.points[i]!;
    const b = centerline.points[i + 1]!;
    const fa = frames[i]!;
    const fb = frames[i + 1]!;
    const axisX = b[0] - a[0];
    const axisZ = b[1] - a[1];
    const axisLength = Math.hypot(axisX, axisZ);
    if (axisLength < 1e-6) continue;
    const startY = terrainStartY + signedRise * (centerline.cumulative[i]! / centerline.length) + STRUCTURED_CROSSING_SURFACE_LIFT;
    const endY = terrainStartY + signedRise * (centerline.cumulative[i + 1]! / centerline.length) + STRUCTURED_CROSSING_SURFACE_LIFT;
    pieces.push({
      points: [
        [fa.x + fa.nx * halfWidth, fa.z + fa.nz * halfWidth],
        [fb.x + fb.nx * halfWidth, fb.z + fb.nz * halfWidth],
        [fb.x - fb.nx * halfWidth, fb.z - fb.nz * halfWidth],
        [fa.x - fa.nx * halfWidth, fa.z - fa.nz * halfWidth],
      ],
      centerX: (a[0] + b[0]) / 2,
      centerZ: (a[1] + b[1]) / 2,
      startCenterX: a[0],
      startCenterZ: a[1],
      axisX,
      axisZ,
      axisLength,
      startY,
      endY,
    });
  }
  if (pieces.length === 0) return rejection(line, "invalid-geometry");

  return {
    lineId: line.id,
    structure,
    kind,
    centerline: centerline.points,
    lineKind: line.kind,
    width: line.width,
    length: centerline.length,
    startY: pieces[0]!.startY,
    endY: pieces[pieces.length - 1]!.endY,
    terrainStartY,
    terrainEndY,
    layer,
    surface: circulation?.surface,
    covered: circulation?.covered,
    explicitWidth: circulation?.explicitWidth,
    minTerrainDelta,
    maxTerrainDelta,
    pieces,
  };
}

export function collectStructuredCrossings(world: WorldSnapshot, terrain: TerrainSampler): StructuredCrossingCollection {
  const crossings: StructuredCrossing[] = [];
  const rejections: StructuredCrossingRejection[] = [];
  for (const line of world.lines) {
    const measured = measureStructuredCrossing(line, terrain);
    if (!measured) continue;
    if ("reason" in measured) rejections.push(measured);
    else crossings.push(measured);
  }
  return {
    crossings,
    byLineId: new Map(crossings.map((crossing) => [crossing.lineId, crossing])),
    rejections,
  };
}

export function sampleStructuredCrossingPieceHeight(piece: StructuredCrossingPiece, x: number, z: number): number {
  const lengthSquared = Math.max(1e-8, piece.axisLength * piece.axisLength);
  const t = Math.max(0, Math.min(1, ((x - piece.startCenterX) * piece.axisX + (z - piece.startCenterZ) * piece.axisZ) / lengthSquared));
  return piece.startY + (piece.endY - piece.startY) * t;
}

function pushColored(
  sinkFor: SinkResolver,
  cx: number,
  cz: number,
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  normal: readonly [number, number, number],
  hex: number,
  tint = 1,
): void {
  const sink = sinkFor(cx, cz);
  pushQuadHex(sink, a, b, c, d, normal, hex, tint);
}

function deckPieceNormals(piece: StructuredCrossingPiece): { left: [number, number, number]; right: [number, number, number] } {
  const nx = piece.axisZ / piece.axisLength;
  const nz = -piece.axisX / piece.axisLength;
  return { left: [nx, 0, nz], right: [-nx, 0, -nz] };
}

function pushBridgeDeck(crossing: StructuredCrossing, sinkFor: SinkResolver): void {
  const color = surfaceColor(crossing.lineKind, crossing.surface);
  const thickness = crossing.lineKind === "road" ? 0.42 : 0.3;
  const includeUnderside = crossing.maxTerrainDelta > BRIDGE_UNDERSIDE_CLEARANCE;
  for (const piece of crossing.pieces) {
    const [aLeft, bLeft, bRight, aRight] = piece.points as [Vec2, Vec2, Vec2, Vec2];
    const y0 = piece.startY;
    const y1 = piece.endY;
    const b0 = y0 - thickness;
    const b1 = y1 - thickness;
    const normals = deckPieceNormals(piece);
    const riseNormal: [number, number, number] = [
      -(piece.axisX / piece.axisLength) * ((y1 - y0) / piece.axisLength),
      1,
      -(piece.axisZ / piece.axisLength) * ((y1 - y0) / piece.axisLength),
    ];
    const inv = 1 / Math.max(1e-8, Math.hypot(riseNormal[0], riseNormal[1], riseNormal[2]));
    riseNormal[0] *= inv;
    riseNormal[1] *= inv;
    riseNormal[2] *= inv;
    pushColored(
      sinkFor,
      piece.centerX,
      piece.centerZ,
      [aLeft[0], y0, aLeft[1]],
      [bLeft[0], y1, bLeft[1]],
      [bRight[0], y1, bRight[1]],
      [aRight[0], y0, aRight[1]],
      riseNormal,
      color,
    );
    pushColored(
      sinkFor,
      piece.centerX,
      piece.centerZ,
      [aLeft[0], b0, aLeft[1]],
      [bLeft[0], b1, bLeft[1]],
      [bLeft[0], y1, bLeft[1]],
      [aLeft[0], y0, aLeft[1]],
      normals.left,
      STONE,
      0.58,
    );
    pushColored(
      sinkFor,
      piece.centerX,
      piece.centerZ,
      [bRight[0], b1, bRight[1]],
      [aRight[0], b0, aRight[1]],
      [aRight[0], y0, aRight[1]],
      [bRight[0], y1, bRight[1]],
      normals.right,
      STONE,
      0.58,
    );
    if (includeUnderside) {
      pushColored(
        sinkFor,
        piece.centerX,
        piece.centerZ,
        [aRight[0], b0, aRight[1]],
        [bRight[0], b1, bRight[1]],
        [bLeft[0], b1, bLeft[1]],
        [aLeft[0], b0, aLeft[1]],
        [0, -1, 0],
        STONE,
        0.34,
      );
    }
  }

  const first = crossing.pieces[0]!;
  const last = crossing.pieces[crossing.pieces.length - 1]!;
  const firstLeft = first.points[0]!;
  const firstRight = first.points[3]!;
  const lastLeft = last.points[1]!;
  const lastRight = last.points[2]!;
  const startNormal: [number, number, number] = [-first.axisX / first.axisLength, 0, -first.axisZ / first.axisLength];
  const endNormal: [number, number, number] = [last.axisX / last.axisLength, 0, last.axisZ / last.axisLength];
  pushColored(
    sinkFor,
    crossing.centerline[0]![0],
    crossing.centerline[0]![1],
    [firstRight[0], first.startY - thickness, firstRight[1]],
    [firstLeft[0], first.startY - thickness, firstLeft[1]],
    [firstLeft[0], first.startY, firstLeft[1]],
    [firstRight[0], first.startY, firstRight[1]],
    startNormal,
    STONE,
    0.5,
  );
  pushColored(
    sinkFor,
    crossing.centerline[crossing.centerline.length - 1]![0],
    crossing.centerline[crossing.centerline.length - 1]![1],
    [lastLeft[0], last.endY - thickness, lastLeft[1]],
    [lastRight[0], last.endY - thickness, lastRight[1]],
    [lastRight[0], last.endY, lastRight[1]],
    [lastLeft[0], last.endY, lastLeft[1]],
    endNormal,
    STONE,
    0.5,
  );
}

function pushUnderpassFloor(crossing: StructuredCrossing, sinkFor: SinkResolver): void {
  const color = surfaceColor(crossing.lineKind, crossing.surface);
  for (const piece of crossing.pieces) {
    const [aLeft, bLeft, bRight, aRight] = piece.points as [Vec2, Vec2, Vec2, Vec2];
    pushColored(
      sinkFor,
      piece.centerX,
      piece.centerZ,
      [aLeft[0], piece.startY, aLeft[1]],
      [bLeft[0], piece.endY, bLeft[1]],
      [bRight[0], piece.endY, bRight[1]],
      [aRight[0], piece.startY, aRight[1]],
      [0, 1, 0],
      color,
      0.66,
    );
  }
}

function pushCulvertPortals(crossing: StructuredCrossing, sinkFor: SinkResolver): void {
  for (const end of [0, 1] as const) {
    const piece = end === 0 ? crossing.pieces[0]! : crossing.pieces[crossing.pieces.length - 1]!;
    const reverse = end === 1;
    const length = Math.min(1.35, piece.axisLength * 0.45);
    const t = length / piece.axisLength;
    const cx = reverse
      ? piece.startCenterX + piece.axisX * (1 - t * 0.5)
      : piece.startCenterX + piece.axisX * t * 0.5;
    const cz = reverse
      ? piece.startCenterZ + piece.axisZ * (1 - t * 0.5)
      : piece.startCenterZ + piece.axisZ * t * 0.5;
    const station = reverse ? 1 - t : t;
    const yOuter = reverse ? piece.endY : piece.startY;
    const yInner = piece.startY + (piece.endY - piece.startY) * station;
    const nx = piece.axisZ / piece.axisLength;
    const nz = -piece.axisX / piece.axisLength;
    const half = crossing.width / 2;
    const outerX = reverse ? piece.startCenterX + piece.axisX : piece.startCenterX;
    const outerZ = reverse ? piece.startCenterZ + piece.axisZ : piece.startCenterZ;
    const innerX = piece.startCenterX + piece.axisX * station;
    const innerZ = piece.startCenterZ + piece.axisZ * station;
    pushColored(
      sinkFor,
      cx,
      cz,
      [outerX + nx * half, yOuter, outerZ + nz * half],
      [innerX + nx * half, yInner, innerZ + nz * half],
      [innerX - nx * half, yInner, innerZ - nz * half],
      [outerX - nx * half, yOuter, outerZ - nz * half],
      [0, 1, 0],
      WATER,
      0.34,
    );
  }
}

/** Emits absolute-elevation crossing geometry. Callers must not terrain-displace these vertices again. */
export function pushStructuredCrossing(crossing: StructuredCrossing, sinkFor: SinkResolver): void {
  if (crossing.kind === "bridge-deck") pushBridgeDeck(crossing, sinkFor);
  else if (crossing.kind === "underpass") pushUnderpassFloor(crossing, sinkFor);
  else pushCulvertPortals(crossing, sinkFor);
}
