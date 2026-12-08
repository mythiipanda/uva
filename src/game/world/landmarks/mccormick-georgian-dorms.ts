import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushPolygonCap } from "../extrude";
import { pushTerrainConformingFoundation } from "../foundation";
import { ensureCCW } from "../geo";
import { MCCORMICK_GEORGIAN_DORM_ENTRANCES, type MccormickEntranceAnchor } from "../mccormick-georgian-dorm";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import { buildStraightSkeletonRoof, pushStraightSkeletonRoof } from "../roof-skeleton";
import { measureTerrainPad, type TerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  collectFacadeEdges,
  facadePoint,
  finishLandmark,
  pushBoxFrame,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";

const DOOR_DARK = 0x1c2529;
const BRICK_SHADOW = 0x60362e;
const RECESS_SHADOW = 0x2b1c18;
const ROOF_OVERHANG_METERS = 0.24;

export const MCCORMICK_BAY_MODULE_METERS = 2.85;
export const MCCORMICK_BAY_MODULE_INFERENCE_RANGE_METERS = Object.freeze([2.75, 3.10] as const);

export type MccormickFenestrationBayClassification =
  | "repetitive-sash"
  | "entrance-stair"
  | "lower-level-secondary"
  | "omitted-service/uncertain";

export interface MccormickFenestrationEntranceInput {
  osmNodeId: string;
  position: Vec2;
  edgeIndex: number;
  treatment: "grade" | "raised" | "lower-level";
}

export interface MccormickFenestrationInput {
  buildingId: string;
  ring: readonly Vec2[];
  sharedEdgeIndexes: readonly number[];
  entrances: readonly MccormickFenestrationEntranceInput[];
  padBase: number;
  wallHeightMeters: number;
  wallHeightProvenance: "measured" | "derived-osm-levels";
}

export interface MccormickFenestrationFrame {
  index: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  length: number;
}

export interface MccormickTallStairOpeningPlan {
  entranceNodeId: string;
  spansRowIndexes: [number, number];
  centerY: number;
  widthMeters: number;
  heightMeters: number;
  positionXY: Vec2;
  evidenceLabel: "inferred-not-measured";
}

export interface MccormickBasementLightPlan {
  centerY: number;
  sillY: number;
  widthMeters: number;
  heightMeters: number;
  positionXY: Vec2;
  sampledExteriorXY: Vec2;
  sampledExteriorGradeY: number;
  gradeBelowSillMeters: number;
  clearOfEntranceMeters: number | null;
}

export interface MccormickFenestrationBayPlan {
  index: number;
  along: number;
  centerXY: Vec2;
  spacingToNextMeters: number | null;
  classification: MccormickFenestrationBayClassification;
  entranceNodeIds: string[];
  repetitiveSashRowIndexes: number[];
  tallStairOpening?: MccormickTallStairOpeningPlan;
  basementLight?: MccormickBasementLightPlan;
}

export interface MccormickFenestrationRunPlan {
  runId: string;
  edgeIndexes: number[];
  frame: MccormickFenestrationFrame;
  lengthMeters: number;
  structuralBays: number;
  spacingMeters: number;
  principal: boolean;
  mergedAtEntranceNodeIds: string[];
  mergeTolerance: {
    maximumTurnDegrees: 3;
    maximumChordDeviationMeters: 0.3;
    exactEntranceAnchorsOnly: true;
  };
  bays: MccormickFenestrationBayPlan[];
  uncertainty: string[];
}

export interface MccormickFenestrationPlan {
  schemaVersion: 1;
  buildingId: string;
  evidenceLabel: "bounded-inferred-rhythm-not-measured-counts";
  bayModuleMeters: typeof MCCORMICK_BAY_MODULE_METERS;
  bayModuleInferenceRangeMeters: readonly [2.75, 3.10];
  principalRows: number;
  maximumPrincipalRows: 3;
  rowCenterYs: number[];
  wallHeightMeters: number;
  wallHeightProvenance: "measured" | "derived-osm-levels";
  runs: MccormickFenestrationRunPlan[];
  counts: {
    structuralBays: number;
    repetitiveSashOpenings: number;
    tallStairOpenings: number;
    basementLights: number;
    entranceStairBays: number;
    lowerLevelSecondaryBays: number;
    omittedServiceUncertainBays: number;
    documentedConflicts: number;
  };
  uncertainty: string[];
}

interface TerrainPadFallback {
  base: number;
  min: number;
  max: number;
  skirtDepth: number;
}

interface EntrancePlacement {
  anchor: MccormickEntranceAnchor;
  edge: FacadeFrame;
  requestedAlong: number;
  along: number;
  clampedMeters: number;
  positionXY: Vec2;
  anchorDisplacementMeters: number;
  groundY: number;
  thresholdY: number;
  stairRiseMeters: number;
  treatment: "grade" | "raised" | "lower-level";
}

interface BuildingPlan {
  building: WorldBuilding;
  ring: Vec2[];
  edges: FacadeFrame[];
  sharedEdgeIndexes: Set<number>;
  pad: TerrainPad | TerrainPadFallback;
  measuredWallHeight: number;
  wallHeightProvenance: "measured" | "derived-osm-levels";
  roofRise: number;
  roofPeakY: number;
  roofQuality: string;
  roofTriangles: number;
  entrances: EntrancePlacement[];
  windows: number;
  stairWindows: number;
  basementWindows: number;
  fenestration?: MccormickFenestrationPlan;
}

interface CohortCounters {
  windows: number;
  stairWindows: number;
  basementWindows: number;
  entrances: number;
  sharedPartyWallEdges: number;
  foundationTriangles: number;
}

function endpointKey(point: readonly number[]): string {
  return `${point[0]!.toFixed(3)},${point[1]!.toFixed(3)}`;
}

function edgeKey(a: readonly number[], b: readonly number[]): string {
  const ak = endpointKey(a);
  const bk = endpointKey(b);
  return ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
}

function sharedEdgeKeys(rings: readonly (readonly Vec2[])[]): Set<string> {
  const counts = new Map<string, number>();
  for (const ring of rings) {
    const local = new Set<string>();
    for (let index = 0; index < ring.length; index += 1) {
      local.add(edgeKey(ring[index]!, ring[(index + 1) % ring.length]!));
    }
    for (const key of local) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const shared = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) shared.add(key);
  }
  return shared;
}

function ringEdgeShared(ring: readonly Vec2[], index: number, shared: ReadonlySet<string>): boolean {
  return shared.has(edgeKey(ring[index]!, ring[(index + 1) % ring.length]!));
}

function pushWallEdges(
  sink: GeometrySink,
  ring: readonly Vec2[],
  skipIndexes: ReadonlySet<number>,
  y0: number,
  y1: number,
  hex: number,
  inset = 0,
): void {
  const source = ensureCCW(ring);
  const [r, g, b] = colorRGB(hex);
  for (let index = 0; index < source.length; index += 1) {
    if (skipIndexes.has(index)) continue;
    const a = source[index]!;
    const c = source[(index + 1) % source.length]!;
    const ex = c[0] - a[0];
    const ez = c[1] - a[1];
    const length = Math.hypot(ex, ez);
    if (length < 1e-6) continue;
    const nx = ez / length;
    const nz = -ex / length;
    const ax = a[0] - nx * inset;
    const az = a[1] - nz * inset;
    const cx = c[0] - nx * inset;
    const cz = c[1] - nz * inset;
    pushQuad(
      sink,
      ax, y0, az,
      ax, y1, az,
      cx, y1, cz,
      cx, y0, cz,
      nx, 0, nz,
      r, g, b,
    );
  }
}

// Horizontal ledges are the difference between applique trim and construction that
// reads at walking scale: the eave has a visible underside and the water table has
// a bearing cap. Both remain merged in the same single solid sink/material path.
function pushHorizontalStrip(
  sink: GeometrySink,
  edge: FacadeFrame,
  along: number,
  width: number,
  outwardInner: number,
  outwardOuter: number,
  y: number,
  hex: number,
  upward: boolean,
  tint = 1,
): void {
  const [ax, az] = facadePoint(edge, along - width / 2, outwardInner);
  const [bx, bz] = facadePoint(edge, along + width / 2, outwardInner);
  const [cx, cz] = facadePoint(edge, along + width / 2, outwardOuter);
  const [dx, dz] = facadePoint(edge, along - width / 2, outwardOuter);
  const [r, g, b] = colorRGB(hex);
  const ny = upward ? 1 : -1;
  pushQuad(sink, ax, y, az, bx, y, bz, cx, y, cz, dx, y, dz, 0, ny, 0, r * tint, g * tint, b * tint);
}


// A reveal is the masonry surface that makes a punched opening read as depth
// rather than a decal. These quads span from the dark sash plane forward toward
// the casing plane and are slightly splayed into the opening so they remain
// visible at walking-scale frontal views. Their dimensions are authored/inferred
// reconstruction limits, not measured joinery.
function pushSideReveal(
  sink: GeometrySink,
  edge: FacadeFrame,
  along: number,
  side: -1 | 1,
  y0: number,
  y1: number,
  inwardOutward: number,
  outwardOutward: number,
  hex: number,
  tint = 1,
  revealWidth = 0.08,
): void {
  const boundary = along; // caller passes the exact jamb boundary in along
  // Splay the inner end slightly into the opening. At a frontal walking view this
  // remains visible as a narrow shaded return instead of collapsing to a zero-width
  // edge-on quad, while its outward end still meets the projecting casing plane.
  const innerAlong = boundary - side * revealWidth;
  const [ix, iz] = facadePoint(edge, innerAlong, inwardOutward);
  const [ox, oz] = facadePoint(edge, boundary, outwardOutward);
  const [r, g, b] = colorRGB(hex);
  // The visible face points both outward and back toward the center of the
  // opening. Including the facade-normal component is essential: a purely
  // tangential normal makes the splayed quad back-face the walking view.
  const nxRaw = edge.nx * 0.72 - side * edge.tx * 0.7;
  const nzRaw = edge.nz * 0.72 - side * edge.tz * 0.7;
  const nLength = Math.hypot(nxRaw, nzRaw) || 1;
  const nx = nxRaw / nLength;
  const nz = nzRaw / nLength;
  pushQuad(sink, ix, y0, iz, ox, y0, oz, ox, y1, oz, ix, y1, iz, nx, 0, nz, r * tint, g * tint, b * tint);
}

function pushHeadReveal(
  sink: GeometrySink,
  edge: FacadeFrame,
  along: number,
  width: number,
  y: number,
  inwardOutward: number,
  outwardOutward: number,
  hex: number,
  tint = 1,
  verticalReveal = 0.08,
): void {
  // As with the side jambs, slope the inner edge down into the opening so the
  // shadowed head return remains visible rather than edge-on at frontal views.
  const innerY = y - verticalReveal;
  const [lix, liz] = facadePoint(edge, along - width / 2, inwardOutward);
  const [rix, riz] = facadePoint(edge, along + width / 2, inwardOutward);
  const [rox, roz] = facadePoint(edge, along + width / 2, outwardOutward);
  const [lox, loz] = facadePoint(edge, along - width / 2, outwardOutward);
  const [r, g, b] = colorRGB(hex);
  const nyRaw = -0.66;
  const outwardComponent = 0.75;
  const headNormalLength = Math.hypot(outwardComponent, nyRaw) || 1;
  pushQuad(
    sink,
    lix, innerY, liz,
    rix, innerY, riz,
    rox, y, roz,
    lox, y, loz,
    (edge.nx * outwardComponent) / headNormalLength,
    nyRaw / headNormalLength,
    (edge.nz * outwardComponent) / headNormalLength,
    r * tint, g * tint, b * tint,
  );
}

// A sloping stone sill nose uses the same two triangles as the former flat sill
// face, but its cross-section has both bearing depth and a small front projection.
function pushSlopingSillNose(
  sink: GeometrySink,
  edge: FacadeFrame,
  along: number,
  width: number,
  y: number,
  inwardOutward: number,
  outwardOutward: number,
  hex: number,
  tint = 1,
): void {
  const innerY = y + 0.012;
  const outerY = y - 0.048;
  const [lix, liz] = facadePoint(edge, along - width / 2, inwardOutward);
  const [rix, riz] = facadePoint(edge, along + width / 2, inwardOutward);
  const [rox, roz] = facadePoint(edge, along + width / 2, outwardOutward);
  const [lox, loz] = facadePoint(edge, along - width / 2, outwardOutward);
  const [r, g, b] = colorRGB(hex);
  const outwardComponent = 0.58;
  const upwardComponent = 0.82;
  const normalLength = Math.hypot(outwardComponent, upwardComponent) || 1;
  pushQuad(
    sink,
    lix, innerY, liz,
    rix, innerY, riz,
    rox, outerY, roz,
    lox, outerY, loz,
    (edge.nx * outwardComponent) / normalLength,
    upwardComponent / normalLength,
    (edge.nz * outwardComponent) / normalLength,
    r * tint, g * tint, b * tint,
  );
}

function pushTerrainFoundationAbsolute(
  sink: GeometrySink,
  ring: readonly Vec2[],
  terrain: TerrainSampler,
  pad: TerrainPad,
): number {
  const start = sink.positions.length;
  const stats = pushTerrainConformingFoundation(sink, ring, terrain, pad, BRICK_DARK, {
    plinthHeight: 0.62,
    outset: 0.026,
    embedDepth: 0.42,
    minimumSegmentLength: 1.5,
  });
  for (let index = start + 1; index < sink.positions.length; index += 3) {
    sink.positions[index] = (sink.positions[index] ?? 0) + pad.base;
  }
  return stats.triangles;
}

function projectToEdge(edge: FacadeFrame, position: readonly [number, number]): { along: number; outward: number } {
  const dx = position[0] - edge.x;
  const dz = position[1] - edge.z;
  return {
    along: dx * edge.tx + dz * edge.tz,
    outward: dx * edge.nx + dz * edge.nz,
  };
}

function placeEntrances(
  anchors: readonly MccormickEntranceAnchor[],
  edges: readonly FacadeFrame[],
  sharedEdgeIndexes: ReadonlySet<number>,
  padBase: number,
  terrain?: TerrainSampler,
): EntrancePlacement[] {
  const placements: EntrancePlacement[] = [];
  for (const anchor of anchors) {
    let best: { edge: FacadeFrame; along: number; score: number } | undefined;
    for (const edge of edges) {
      if (edge.length < 4 || sharedEdgeIndexes.has(edge.index)) continue;
      const projected = projectToEdge(edge, anchor.position);
      const endOverflow = Math.max(0, Math.abs(projected.along) - edge.length / 2);
      const score = Math.abs(projected.outward) + endOverflow;
      if (!best || score < best.score - 1e-7 || (Math.abs(score - best.score) <= 1e-7 && edge.length > best.edge.length)) {
        best = { edge, along: projected.along, score };
      }
    }
    if (!best) continue;
    // The OSM entrance nodes are deliberate way vertices inserted into nearly
    // collinear facade runs. The prior end-margin clamp moved every surround by
    // roughly a meter and contradicted the measured point layer. Keep the exact
    // projected anchor position instead: because the nodes lie on the measured
    // wall line (within floating-point noise), facadePoint(..., 0) round-trips to
    // the authoritative XY anchor while the narrow surround simply spans the
    // locally straight facade run across the inserted vertex.
    const along = best.along;
    const [positionX, positionZ] = facadePoint(best.edge, along, 0);
    const anchorDisplacementMeters = Math.hypot(positionX - anchor.position[0], positionZ - anchor.position[1]);
    const groundY = terrain?.sampleHeight(anchor.position[0], anchor.position[1]) ?? padBase;
    const waterTableY = padBase + 0.91;
    const riseToWaterTable = waterTableY - groundY;
    // OSM preserves positions but not door levels. Resolve the conflict locally and
    // conservatively: modest water-table rises become stair-served principal doors;
    // deeply exposed low-side doors remain simple lower-level openings below the band;
    // doors at or above the band stay at grade. This avoids the former impossible
    // condition where the continuous water table cut through fanlights and trim.
    const treatment = riseToWaterTable > 1.35 ? "lower-level" : riseToWaterTable > 0.18 ? "raised" : "grade";
    const thresholdY = treatment === "raised" ? waterTableY + 0.08 : groundY + 0.08;
    placements.push({
      anchor,
      edge: best.edge,
      requestedAlong: best.along,
      along,
      clampedMeters: Math.abs(along - best.along),
      positionXY: [positionX, positionZ],
      anchorDisplacementMeters,
      groundY,
      thresholdY,
      stairRiseMeters: treatment === "raised" ? Math.max(0, thresholdY - groundY) : 0,
      treatment,
    });
  }
  return placements;
}

interface RhythmRunAssembly {
  edgeIndexes: number[];
  frame: FacadeFrame;
  lengthMeters: number;
  mergedAtEntranceNodeIds: string[];
  principal: boolean;
}

function round5(value: number): number {
  return Number(value.toFixed(5));
}

function roundVec2(value: readonly [number, number]): Vec2 {
  return [round5(value[0]), round5(value[1])];
}

function serializableFrame(frame: FacadeFrame): MccormickFenestrationFrame {
  return {
    index: frame.index,
    x: round5(frame.x),
    z: round5(frame.z),
    tx: round5(frame.tx),
    tz: round5(frame.tz),
    nx: round5(frame.nx),
    nz: round5(frame.nz),
    length: round5(frame.length),
  };
}

function frameFromPlan(frame: MccormickFenestrationFrame): FacadeFrame {
  return { ...frame };
}

function directionTurnDegrees(a: FacadeFrame, b: FacadeFrame): number {
  const dot = Math.max(-1, Math.min(1, a.tx * b.tx + a.tz * b.tz));
  return Math.acos(dot) * 180 / Math.PI;
}

function pointLineDistance2D(point: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-8) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  return Math.abs((point[0] - a[0]) * dz - (point[1] - a[1]) * dx) / length;
}

function exactEntranceAtPoint(
  entrances: readonly MccormickFenestrationEntranceInput[],
  point: readonly [number, number],
): MccormickFenestrationEntranceInput | undefined {
  return entrances.find((entrance) => Math.hypot(entrance.position[0] - point[0], entrance.position[1] - point[1]) <= 0.006);
}

function chordDeviationWithinTolerance(
  ring: readonly Vec2[],
  chain: readonly FacadeFrame[],
): boolean {
  const first = chain[0]!;
  const last = chain[chain.length - 1]!;
  const start = ring[first.index]!;
  const end = ring[(last.index + 1) % ring.length]!;
  for (const edge of chain.slice(1)) {
    const joint = ring[edge.index]!;
    if (pointLineDistance2D(joint, start, end) > 0.3) return false;
  }
  return true;
}

function makeRunFrame(ring: readonly Vec2[], chain: readonly FacadeFrame[]): FacadeFrame {
  const first = chain[0]!;
  const last = chain[chain.length - 1]!;
  const start = ring[first.index]!;
  const end = ring[(last.index + 1) % ring.length]!;
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const length = Math.hypot(dx, dz);
  const tx = dx / length;
  const tz = dz / length;
  return {
    index: first.index,
    x: (start[0] + end[0]) / 2,
    z: (start[1] + end[1]) / 2,
    tx,
    tz,
    nx: tz,
    nz: -tx,
    length,
  };
}

// OSM entrance nodes are often inserted as vertices into otherwise straight wall
// polylines. Reconstruct only that narrow logical rhythm run: every merge must be
// anchored at an exact preserved entrance node, remain nearly collinear, and stay
// close to the original chord. Broader jogs, returns, party walls, and facade
// articulation remain separate runs rather than being rewritten into idealized walls.
function assembleRhythmRuns(
  ringInput: readonly Vec2[],
  sharedEdgeIndexes: ReadonlySet<number>,
  entrances: readonly MccormickFenestrationEntranceInput[],
): RhythmRunAssembly[] {
  const ring = ensureCCW(ringInput);
  const edges = collectFacadeEdges(ring);
  const edgeByIndex = new Map(edges.map((edge) => [edge.index, edge]));
  const consumed = new Set<number>();
  const assemblies: RhythmRunAssembly[] = [];

  for (const edge of edges) {
    if (consumed.has(edge.index) || sharedEdgeIndexes.has(edge.index)) continue;
    const chain: FacadeFrame[] = [edge];
    consumed.add(edge.index);
    const mergedAtEntranceNodeIds: string[] = [];

    for (;;) {
      const last = chain[chain.length - 1]!;
      const nextIndex = (last.index + 1) % ring.length;
      const next = edgeByIndex.get(nextIndex);
      if (!next || consumed.has(next.index) || sharedEdgeIndexes.has(next.index)) break;
      const joint = ring[next.index]!;
      const anchor = exactEntranceAtPoint(entrances, joint);
      if (!anchor) break;
      if (directionTurnDegrees(last, next) > 3) break;
      const candidate = [...chain, next];
      if (!chordDeviationWithinTolerance(ring, candidate)) break;
      chain.push(next);
      consumed.add(next.index);
      mergedAtEntranceNodeIds.push(anchor.osmNodeId);
    }

    const frame = makeRunFrame(ring, chain);
    assemblies.push({
      edgeIndexes: chain.map((chainEdge) => chainEdge.index),
      frame,
      lengthMeters: frame.length,
      mergedAtEntranceNodeIds,
      principal: frame.length >= 4.1,
    });
  }
  return assemblies;
}

function nearestBayIndex(alongs: readonly number[], along: number): number {
  let best = 0;
  let bestDistance = Infinity;
  for (const [index, candidate] of alongs.entries()) {
    const distance = Math.abs(candidate - along);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Bounded deterministic fenestration inference for the McCormick cohort.
 *
 * This function deliberately does not claim measured window counts. It quantizes
 * exposed logical wall runs to the evidence-bounded nominal 2.85 m bay module,
 * reserves exact OSM entrance/stair bays, caps repetitive sash at three principal
 * rows, and admits basement lights only when sampled terrain exposes their sills.
 * The serializable result is the authoritative provenance census consumed by both
 * geometry emission and tests.
 */
export function planMccormickFenestration(
  input: MccormickFenestrationInput,
  terrain?: TerrainSampler,
): MccormickFenestrationPlan {
  const shared = new Set(input.sharedEdgeIndexes);
  const assemblies = assembleRhythmRuns(input.ring, shared, input.entrances);
  const width = 0.84;
  const height = 1.46;
  const rowCenterYs: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    const centerY = input.padBase + 2.3 + row * 3.05;
    if (centerY + height / 2 <= input.padBase + input.wallHeightMeters - 0.72 + 1e-7) {
      rowCenterYs.push(centerY);
    }
  }
  const rowIndexes = rowCenterYs.map((_, index) => index);
  const uncertainty: string[] = [
    "exact as-built window counts, bay phase relative to entrances, bathroom/service exceptions, and joinery are unknown; this census is a deterministic bounded inference rather than measured fact",
  ];
  if (!terrain) {
    uncertainty.push("terrain sampler unavailable in this build context, so no basement lights are emitted because exterior grade exposure cannot be verified");
  }
  if (rowCenterYs.length < 3) {
    uncertainty.push(`${input.buildingId === "w44528229" ? "Bonnycastle" : input.buildingId} floorCountEvidenceConflict: the packed wall envelope only fits ${rowCenterYs.length} principal row(s) without compressing floors or drawing through the roof; this is a conflict exposure, not a claim of an exact two-story as-built house`);
  }
  if (input.buildingId === "w44528094") {
    uncertainty.push("Hancock floorCountEvidenceConflict: the OSM two-level tag conflicts with the confidence-100 measured tall wall/roof envelope; the cohort-wide three-row inference is exposed instead of treating either source as an exact floor census");
  }

  const runs: MccormickFenestrationRunPlan[] = [];
  let documentedConflicts = 0;

  for (const [runIndex, assembly] of assemblies.entries()) {
    const frame = assembly.frame;
    const outputFrame = serializableFrame(frame);
    const emissionFrame = frameFromPlan(outputFrame);
    const runLength = outputFrame.length;
    const structuralBays = Math.max(1, Math.round(runLength / MCCORMICK_BAY_MODULE_METERS));
    const spacing = runLength / structuralBays;
    const alongs = Array.from({ length: structuralBays }, (_, index) => -runLength / 2 + (index + 0.5) * spacing);
    const entranceProjections = input.entrances
      .filter((entrance) => assembly.edgeIndexes.includes(entrance.edgeIndex))
      .map((entrance) => ({
        entrance,
        along: projectToEdge(frame, entrance.position).along,
      }));
    const bays = alongs.map((along, index): MccormickFenestrationBayPlan => {
      const quantizedAlong = round5(along);
      const [x, z] = facadePoint(emissionFrame, quantizedAlong, 0);
      return {
        index,
        along: quantizedAlong,
        centerXY: roundVec2([x, z]),
        spacingToNextMeters: index + 1 < alongs.length ? round5(round5(alongs[index + 1]!) - round5(along)) : null,
        classification: "repetitive-sash",
        entranceNodeIds: [],
        repetitiveSashRowIndexes: [],
      };
    });
    const runUncertainty: string[] = [];

    for (const projection of entranceProjections) {
      const bayIndex = nearestBayIndex(alongs, projection.along);
      const bay = bays[bayIndex]!;
      if (projection.entrance.treatment === "lower-level") {
        if (bay.classification === "repetitive-sash" || bay.classification === "lower-level-secondary") {
          bay.classification = "lower-level-secondary";
          bay.entranceNodeIds.push(projection.entrance.osmNodeId);
        } else {
          documentedConflicts += 1;
          runUncertainty.push(`lower-level entrance ${projection.entrance.osmNodeId} conflicts with an already-reserved upper entrance-stair bay and is not promoted`);
        }
        continue;
      }

      if (bay.classification === "entrance-stair") {
        documentedConflicts += 1;
        bay.entranceNodeIds.push(projection.entrance.osmNodeId);
        runUncertainty.push(`multiple grade/raised entrances resolve to structural bay ${bay.index}; service/circulation variation is unknown, so the conflict is documented rather than inventing a second monumental stair opening`);
        continue;
      }
      if (bay.classification === "omitted-service/uncertain") {
        documentedConflicts += 1;
        bay.entranceNodeIds.push(projection.entrance.osmNodeId);
        runUncertainty.push(`additional grade/raised entrance ${projection.entrance.osmNodeId} shares an uncertain service/circulation bay; no extra tall stair opening is inferred`);
        continue;
      }

      bay.classification = "entrance-stair";
      bay.entranceNodeIds.push(projection.entrance.osmNodeId);
      if (assembly.principal && rowCenterYs.length >= 3) {
        const bottom = rowCenterYs[1]! - height / 2;
        const top = rowCenterYs[2]! + height / 2;
        const tallHeight = top - bottom;
        const centerY = (top + bottom) / 2;
        const [x, z] = facadePoint(emissionFrame, round5(alongs[bayIndex]!), 0);
        bay.tallStairOpening = {
          entranceNodeId: projection.entrance.osmNodeId,
          spansRowIndexes: [1, 2],
          centerY: round5(centerY),
          widthMeters: 0.96,
          heightMeters: round5(tallHeight),
          positionXY: roundVec2([x, z]),
          evidenceLabel: "inferred-not-measured",
        };
      } else {
        documentedConflicts += 1;
        runUncertainty.push(`entrance ${projection.entrance.osmNodeId} is reserved as a stair bay, but a two-row tall upper stair opening is not geometrically supportable within the bounded wall/row evidence`);
      }
    }

    const emittedRowIndexes = assembly.principal ? rowIndexes : [];
    for (const bay of bays) {
      if (bay.classification === "entrance-stair" || bay.classification === "omitted-service/uncertain") {
        bay.repetitiveSashRowIndexes = [];
      } else if (bay.classification === "lower-level-secondary") {
        bay.repetitiveSashRowIndexes = emittedRowIndexes.filter((row) => row !== 0);
      } else {
        bay.repetitiveSashRowIndexes = [...emittedRowIndexes];
      }
    }

    if (assembly.principal && assembly.lengthMeters >= 7.2) {
      for (const [bayIndex, along] of alongs.entries()) {
        const bay = bays[bayIndex]!;
        if (bay.classification !== "repetitive-sash" || !terrain) continue;
        const nearestEntranceDistance = entranceProjections.length === 0
          ? null
          : Math.min(...entranceProjections.map((projection) => Math.abs(projection.along - along)));
        if (nearestEntranceDistance !== null && nearestEntranceDistance < 1.42) continue;
        const basementWidth = Math.max(0.62, width * 0.76);
        const basementHeight = 0.44;
        const centerY = input.padBase + 0.43;
        const sillY = centerY - basementHeight / 2;
        const quantizedAlong = round5(along);
        const exteriorXY = roundVec2(facadePoint(emissionFrame, quantizedAlong, 0.32));
        const sampledGrade = terrain.sampleHeight(exteriorXY[0], exteriorXY[1]);
        const exposure = sillY - sampledGrade;
        if (exposure < 0.08) continue;
        const [x, z] = facadePoint(emissionFrame, quantizedAlong, 0);
        bay.basementLight = {
          centerY: round5(centerY),
          sillY: round5(sillY),
          widthMeters: round5(basementWidth),
          heightMeters: basementHeight,
          positionXY: roundVec2([x, z]),
          sampledExteriorXY: exteriorXY,
          sampledExteriorGradeY: round5(sampledGrade),
          gradeBelowSillMeters: round5(exposure),
          clearOfEntranceMeters: nearestEntranceDistance === null ? null : round5(nearestEntranceDistance),
        };
      }
    }

    runs.push({
      runId: `${input.buildingId}:run-${runIndex}`,
      edgeIndexes: [...assembly.edgeIndexes],
      frame: outputFrame,
      lengthMeters: runLength,
      structuralBays,
      spacingMeters: round5(spacing),
      principal: assembly.principal,
      mergedAtEntranceNodeIds: [...assembly.mergedAtEntranceNodeIds],
      mergeTolerance: {
        maximumTurnDegrees: 3,
        maximumChordDeviationMeters: 0.3,
        exactEntranceAnchorsOnly: true,
      },
      bays,
      uncertainty: runUncertainty,
    });
  }

  const counts = {
    structuralBays: 0,
    repetitiveSashOpenings: 0,
    tallStairOpenings: 0,
    basementLights: 0,
    entranceStairBays: 0,
    lowerLevelSecondaryBays: 0,
    omittedServiceUncertainBays: 0,
    documentedConflicts,
  };
  for (const run of runs) {
    counts.structuralBays += run.structuralBays;
    for (const bay of run.bays) {
      counts.repetitiveSashOpenings += bay.repetitiveSashRowIndexes.length;
      if (bay.tallStairOpening) counts.tallStairOpenings += 1;
      if (bay.basementLight) counts.basementLights += 1;
      if (bay.classification === "entrance-stair") counts.entranceStairBays += 1;
      if (bay.classification === "lower-level-secondary") counts.lowerLevelSecondaryBays += 1;
      if (bay.classification === "omitted-service/uncertain") counts.omittedServiceUncertainBays += 1;
    }
  }

  return {
    schemaVersion: 1,
    buildingId: input.buildingId,
    evidenceLabel: "bounded-inferred-rhythm-not-measured-counts",
    bayModuleMeters: MCCORMICK_BAY_MODULE_METERS,
    bayModuleInferenceRangeMeters: MCCORMICK_BAY_MODULE_INFERENCE_RANGE_METERS,
    principalRows: rowCenterYs.length,
    maximumPrincipalRows: 3,
    rowCenterYs: rowCenterYs.map(round5),
    wallHeightMeters: round5(input.wallHeightMeters),
    wallHeightProvenance: input.wallHeightProvenance,
    runs,
    counts,
    uncertainty,
  };
}

// The former sash used a solid white rectangle behind an outward-floating glass
// quad. At close range that read as a flat applique rather than a punched opening.
// This replacement keeps the restrained low-poly sash language but reallocates
// the former repetitive muntin/flat-sill triangles into shadowed brick side
// returns, a forward casing plane, and a continuous stone sill bearing surface.
// The roughly 0.1 m casing-to-glass separation is an inferred low-poly masonry
// reveal depth; it does not claim measured joinery or a boolean-cut wall core.
function pushGeorgianSash(
  solid: Sink,
  glazing: Sink,
  edge: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  const glassOutward = 0.031;
  const sashOutward = 0.046;
  const casingOutward = 0.128;
  const revealOutward = 0.128;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  pushPanel(glazing, edge, along, centerY, width, height, glassOutward, GLASS, 0.68);
  for (const side of [-1, 1] as const) {
    const jambAlong = along + side * width / 2;
    pushSideReveal(solid, edge, jambAlong, side, y0 - 0.015, y1 + 0.015, glassOutward - 0.003, revealOutward, RECESS_SHADOW, 0.86);
    pushPanel(
      solid,
      edge,
      along + side * (width / 2 + 0.065),
      centerY,
      0.13,
      height + 0.02,
      casingOutward,
      TRIM_WHITE,
      0.97,
    );
  }
  pushPanel(solid, edge, along, centerY + height / 2 + 0.065, width + 0.26, 0.13, casingOutward, TRIM_WHITE, 0.98);
  pushPanel(solid, edge, along, centerY + height * 0.02, width * 0.94, 0.052, sashOutward + 0.002, TRIM_WHITE, 0.94);
  const sillTop = centerY - height / 2 - 0.02;
  pushSlopingSillNose(solid, edge, along, width + 0.34, sillTop + 0.004, glassOutward - 0.002, casingOutward + 0.048, STONE, 0.97);
  pushHeadReveal(solid, edge, along, width, y1 + 0.01, glassOutward - 0.003, revealOutward, RECESS_SHADOW, 0.84, 0.075);
}

// Small raised-basement lights are deliberately simpler than principal sash.
// Replacement-first cost control reduces the former four-piece applique frame to
// one stone backing border plus a sloping sill nose; the dark glass inset still
// separates the opening from the proud foundation brick without fabricated
// muntin detail. Their vertical position is below the water table rather than
// bisected by it, correcting the prior floating-band artifact on sloped terrain.
function pushBasementWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  // The raised foundation brick is intentionally proud of the upper wall. Keep the
  // stone border and glass just in front of that darker plinth; otherwise the
  // opening is occluded by the plinth and only floating trim survives.
  pushPanel(solid, edge, along, centerY, width + 0.18, height + 0.15, 0.057, STONE, 0.92);
  pushPanel(glazing, edge, along, centerY, width, height, 0.069, GLASS, 0.76);
  pushSlopingSillNose(solid, edge, along, width + 0.24, centerY - height / 2 - 0.02, 0.056, 0.105, STONE, 0.94);
}

function addWindowRhythm(solid: Sink, glazing: Sink, plan: BuildingPlan): void {
  const architecture = plan.building.architecture;
  const width = architecture?.windowWidth ?? 0.84;
  const height = architecture?.windowHeight ?? 1.46;
  const fenestration = plan.fenestration;
  if (!fenestration) return;

  for (const run of fenestration.runs) {
    if (!run.principal) continue;
    const edge = frameFromPlan(run.frame);
    for (const bay of run.bays) {
      for (const row of bay.repetitiveSashRowIndexes) {
        const centerY = fenestration.rowCenterYs[row];
        if (centerY === undefined) continue;
        pushGeorgianSash(solid, glazing, edge, bay.along, centerY, width, height);
        plan.windows += 1;
      }
      if (bay.tallStairOpening) {
        // One tall circulation opening replaces the two ordinary upper-row sash
        // positions in the reserved entrance/stair bay. It uses the same masonry
        // reveal, casing, horizontal meeting rail, and sloping sill construction;
        // only the vertical span changes, so the bay reads as deliberate stair
        // circulation rather than missing windows. Width/height remain inferred.
        pushGeorgianSash(
          solid,
          glazing,
          edge,
          bay.along,
          bay.tallStairOpening.centerY,
          bay.tallStairOpening.widthMeters,
          bay.tallStairOpening.heightMeters,
        );
        plan.stairWindows += 1;
      }
      if (bay.basementLight) {
        pushBasementWindow(
          solid,
          glazing,
          edge,
          bay.along,
          bay.basementLight.centerY,
          bay.basementLight.widthMeters,
          bay.basementLight.heightMeters,
        );
        plan.basementWindows += 1;
      }
    }
  }
}

function addContinuousTrim(solid: Sink, plan: BuildingPlan): void {
  const eaveY = plan.pad.base + plan.measuredWallHeight;
  const waterTableY = plan.pad.base + 0.88;
  for (const edge of plan.edges) {
    if (edge.length < 1.25 || plan.sharedEdgeIndexes.has(edge.index)) continue;
    // Eave: a downward-facing soffit and a vertical fascia aligned with the
    // authored 0.24 m roof overhang. The redundant flat brick necking stripe is
    // omitted so those triangles can fund actual opening reveals instead.
    pushHorizontalStrip(solid, edge, 0, edge.length + 0.04, 0.026, 0.205, eaveY - 0.055, TRIM_WHITE, false, 0.93);
    pushPanel(solid, edge, 0, eaveY - 0.1, edge.length + 0.05, 0.21, 0.207, COLUMN_WHITE, 0.98);
    // Water table: a slim vertical stone fascia plus a visible top cap. The dark
    // raised-basement brick wall below is already real wall geometry, so no broad
    // floating gray band is needed across entrances or basement lights.
    pushPanel(solid, edge, 0, waterTableY, edge.length + 0.03, 0.12, 0.061, STONE, 0.94);
    pushHorizontalStrip(solid, edge, 0, edge.length + 0.02, 0.024, 0.064, waterTableY + 0.064, STONE, true, 0.97);
  }
}

function facadePoint3(edge: FacadeFrame, along: number, outward: number, y: number): [number, number, number] {
  const [x, z] = facadePoint(edge, along, outward);
  return [x, y, z];
}

function normal3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): [number, number, number] {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const x = aby * acz - abz * acy;
  const y = abz * acx - abx * acz;
  const z = abx * acy - aby * acx;
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function pushGableTriangle(solid: Sink, edge: FacadeFrame, baseY: number, peakY: number): void {
  const inset = Math.min(0.32, edge.length * 0.06);
  const left = facadePoint3(edge, -edge.length / 2 + inset, 0.064, baseY);
  const right = facadePoint3(edge, edge.length / 2 - inset, 0.064, baseY);
  const apex = facadePoint3(edge, 0, 0.064, peakY);
  const cross = normal3(left, right, apex);
  const dot = cross[0] * edge.nx + cross[2] * edge.nz;
  const [r, g, b] = colorRGB(BRICK);
  if (dot < 0) pushTri(solid, left[0], left[1], left[2], apex[0], apex[1], apex[2], right[0], right[1], right[2], edge.nx, 0, edge.nz, r, g, b);
  else pushTri(solid, left[0], left[1], left[2], right[0], right[1], right[2], apex[0], apex[1], apex[2], edge.nx, 0, edge.nz, r, g, b);
}

// Rake (bargeboard) trim along the sloped gable edges. Evidence label: inferred —
// UVA Housing & Residence Life exterior photographs corroborate light eave/gable
// trim qualitatively, but exact board width/projection is not measured.
function pushSlopeBoard(
  solid: Sink,
  edge: FacadeFrame,
  start: readonly [number, number, number],
  end: readonly [number, number, number],
  width: number,
  hex: number,
): void {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const dz = end[2] - start[2];
  const length = Math.hypot(dx, dy, dz);
  if (length < 0.5) return;
  const ux = dx / length;
  const uy = dy / length;
  const uz = dz / length;
  // In-plane perpendicular within the vertical gable plane:
  // cross((nx,0,nz),(ux,uy,uz)) = (0*uz - nz*uy, nz*ux - nx*uz, nx*uy - 0*ux)
  let px = -edge.nz * uy;
  let py = edge.nz * ux - edge.nx * uz;
  let pz = edge.nx * uy;
  const plen = Math.hypot(px, py, pz) || 1;
  px = (px / plen) * width / 2;
  py = (py / plen) * width / 2;
  pz = (pz / plen) * width / 2;
  const [r, g, b] = colorRGB(hex);
  const ax = start[0] - px;
  const ay = start[1] - py;
  const az = start[2] - pz;
  const bx = start[0] + px;
  const by = start[1] + py;
  const bz = start[2] + pz;
  const cx = end[0] + px;
  const cy = end[1] + py;
  const cz = end[2] + pz;
  const ex = end[0] - px;
  const ey = end[1] - py;
  const ez = end[2] - pz;
  const cross = normal3([ax, ay, az], [bx, by, bz], [cx, cy, cz]);
  const dot = cross[0] * edge.nx + cross[2] * edge.nz;
  if (dot < 0) {
    pushQuad(solid, ax, ay, az, ex, ey, ez, cx, cy, cz, bx, by, bz, edge.nx, 0, edge.nz, r, g, b);
  } else {
    pushQuad(solid, ax, ay, az, bx, by, bz, cx, cy, cz, ex, ey, ez, edge.nx, 0, edge.nz, r, g, b);
  }
}

function pushGableRakeTrim(solid: Sink, edge: FacadeFrame, baseY: number, peakY: number): void {
  const inset = Math.min(0.32, edge.length * 0.06);
  const outward = 0.098;
  const left = facadePoint3(edge, -edge.length / 2 + inset, outward, baseY + 0.02);
  const right = facadePoint3(edge, edge.length / 2 - inset, outward, baseY + 0.02);
  const apex = facadePoint3(edge, 0, outward, peakY + 0.06);
  pushSlopeBoard(solid, edge, left, apex, 0.17, COLUMN_WHITE);
  pushSlopeBoard(solid, edge, right, apex, 0.17, COLUMN_WHITE);
}

function addGableEndCues(solid: Sink, plan: BuildingPlan): void {
  const longest = [...plan.edges].sort((a, b) => b.length - a.length)[0];
  if (!longest) return;
  const axisX = longest.tx;
  const axisZ = longest.tz;
  const candidates = plan.edges.filter((edge) => (
    edge.length > 3.2 &&
    !plan.sharedEdgeIndexes.has(edge.index) &&
    Math.abs(edge.tx * axisX + edge.tz * axisZ) < 0.68
  ));
  if (candidates.length < 2) return;
  const projection = (edge: FacadeFrame) => edge.x * axisX + edge.z * axisZ;
  const low = [...candidates].sort((a, b) => projection(a) - projection(b))[0]!;
  const high = [...candidates].sort((a, b) => projection(b) - projection(a))[0]!;
  const baseY = plan.pad.base + plan.measuredWallHeight - 0.02;
  const peakY = plan.pad.base + plan.measuredWallHeight + plan.roofRise * 0.92;
  for (const edge of new Set([low, high])) {
    pushGableTriangle(solid, edge, baseY, peakY);
    pushGableRakeTrim(solid, edge, baseY, peakY);
  }
}

// Entrance reconstruction follows the evidence-pack "recessed" classification: the
// door plane sits at the measured wall face while white surround pilasters and the
// entablature project as real boxes, so the entry reads with genuine masonry depth
// at walking scale rather than as flat applied decoration. Depth values are
// authored low-poly interpretation, not measured joinery.
function addEntranceEmphasis(solid: Sink, glazing: Sink, plan: BuildingPlan): void {
  for (const entrance of plan.entrances) {
    const edge = entrance.edge;
    const along = entrance.along;
    const threshold = entrance.thresholdY;

    if (entrance.treatment === "lower-level") {
      // Deeply exposed low-side OSM entrances are not promoted to piano-nobile
      // porticos without level evidence. A compact stone-linteled opening stays
      // below the water table and makes the raised foundation legible instead.
      const doorBottom = threshold + 0.02;
      pushPanel(glazing, edge, along, doorBottom + 0.96, 1.02, 1.92, 0.038, DOOR_DARK, 0.78);
      for (const side of [-1, 1] as const) {
        pushSideReveal(solid, edge, along + side * 0.54, side, doorBottom, doorBottom + 1.98, 0.035, 0.105, RECESS_SHADOW, 0.84, 0.11);
      }
      pushHeadReveal(solid, edge, along, 1.08, doorBottom + 1.98, 0.035, 0.105, RECESS_SHADOW, 0.82, 0.1);
      pushPanel(solid, edge, along, doorBottom + 2.02, 1.34, 0.14, 0.108, STONE, 0.95);
      pushHorizontalStrip(solid, edge, along, 1.28, 0.058, 0.118, doorBottom + 2.095, STONE, true, 0.97);
      pushBoxFrame(solid, edge, along, 0.012, 1.76, 0.34, threshold - 0.13, threshold, STONE);
      continue;
    }

    // Principal entries use the evidence-backed restrained Georgian surround.
    // Dark splayed jamb/head returns sit behind the projecting white pilasters,
    // giving readable depth without pretending that the merged wall shell has
    // actual boolean openings.
    const doorBottom = threshold + 0.02;
    const doorHeight = 2.12;
    pushPanel(glazing, edge, along, doorBottom + doorHeight / 2, 1.08, doorHeight, 0.038, DOOR_DARK, 0.78);
    for (const side of [-1, 1] as const) {
      pushSideReveal(solid, edge, along + side * 0.57, side, doorBottom, doorBottom + 2.18, 0.035, 0.158, RECESS_SHADOW, 0.84, 0.12);
    }
    pushHeadReveal(solid, edge, along, 1.14, doorBottom + 2.18, 0.035, 0.158, RECESS_SHADOW, 0.82, 0.11);
    pushPanel(solid, edge, along, doorBottom + 1.06, 0.032, 1.98, 0.045, BRICK_SHADOW, 0.68);

    // A modest transom is part of the existing qualitative entrance language; it
    // is small enough not to collide with the water table because raised/grade
    // placement is resolved before this full surround is selected.
    pushPanel(glazing, edge, along, threshold + 2.38, 0.98, 0.32, 0.041, GLASS, 0.72);
    pushPanel(solid, edge, along, threshold + 2.2, 1.1, 0.055, 0.052, TRIM_WHITE, 0.98);
    pushPanel(solid, edge, along, threshold + 2.56, 1.1, 0.055, 0.052, TRIM_WHITE, 0.98);
    pushPanel(solid, edge, along, threshold + 2.38, 0.042, 0.32, 0.05, TRIM_WHITE, 0.96);

    for (const offset of [-0.82, 0.82]) {
      pushBoxFrame(solid, edge, along + offset, 0.016, 0.29, 0.25, threshold, threshold + 2.78, COLUMN_WHITE, false);
    }
    // Shadow gaps sit just inside the pilaster edges rather than on top of the
    // white boxes. They are a low-poly shadow/separation cue for the projecting
    // surround, not additional unsupported ornamental joinery.
    for (const offset of [-0.655, 0.655]) {
      pushPanel(solid, edge, along + offset, threshold + 1.39, 0.05, 2.72, 0.043, RECESS_SHADOW, 0.78);
    }
    pushPanel(solid, edge, along, threshold + 2.735, 1.78, 0.055, 0.043, RECESS_SHADOW, 0.76);
    pushBoxFrame(solid, edge, along, 0.016, 2.02, 0.28, threshold + 2.78, threshold + 2.96, COLUMN_WHITE);
    pushBoxFrame(solid, edge, along, 0.018, 2.14, 0.33, threshold + 2.96, threshold + 3.05, TRIM_WHITE);

    // The landing is always grounded. Where terrain falls modestly below the
    // water table, individual treads descend outward instead of the door floating
    // or the continuous foundation band slicing through the entry.
    pushBoxFrame(solid, edge, along, 0.012, 1.9, 0.42, threshold - 0.14, threshold, STONE);
    if (entrance.stairRiseMeters > 0.09) {
      const intervalCount = Math.max(2, Math.ceil(entrance.stairRiseMeters / 0.17));
      const stepBoxes = intervalCount - 1;
      for (let step = 0; step < stepBoxes; step += 1) {
        const fraction = (step + 1) / intervalCount;
        const treadTop = threshold - entrance.stairRiseMeters * fraction;
        pushBoxFrame(
          solid,
          edge,
          along,
          0.4 + step * 0.29,
          2.02 + step * 0.08,
          0.31,
          treadTop - 0.18,
          treadTop,
          STONE,
        );
      }
    }
  }
}

function makePlan(
  building: WorldBuilding,
  sharedKeys: ReadonlySet<string>,
  terrain?: TerrainSampler,
): BuildingPlan {
  const ring = ensureCCW(building.footprint.map(([x, z]): Vec2 => [x, z]));
  const edges = collectFacadeEdges(ring);
  const sharedEdgeIndexes = new Set<number>();
  for (let index = 0; index < ring.length; index += 1) {
    if (ringEdgeShared(ring, index, sharedKeys)) sharedEdgeIndexes.add(index);
  }
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const measuredHeightEvidence = MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id);
  const measuredWallHeight = measuredHeightEvidence?.heightMeters ?? building.height;
  const wallHeightProvenance = measuredHeightEvidence?.confidence === 100 ? "measured" as const : "derived-osm-levels" as const;
  const entrances = placeEntrances(MCCORMICK_GEORGIAN_DORM_ENTRANCES[building.id] ?? [], edges, sharedEdgeIndexes, pad.base, terrain);
  const plan: BuildingPlan = {
    building,
    ring,
    edges,
    sharedEdgeIndexes,
    pad,
    measuredWallHeight,
    wallHeightProvenance,
    roofRise: 0,
    roofPeakY: pad.base + measuredWallHeight,
    roofQuality: "unbuilt",
    roofTriangles: 0,
    entrances,
    windows: 0,
    stairWindows: 0,
    basementWindows: 0,
  };
  plan.fenestration = planMccormickFenestration({
    buildingId: building.id,
    ring,
    sharedEdgeIndexes: [...sharedEdgeIndexes],
    entrances: entrances.map((entrance) => ({
      osmNodeId: entrance.anchor.osmNodeId,
      position: entrance.anchor.position,
      edgeIndex: entrance.edge.index,
      treatment: entrance.treatment,
    })),
    padBase: pad.base,
    wallHeightMeters: measuredWallHeight,
    wallHeightProvenance,
  }, terrain);
  return plan;
}

function addRoofscape(solid: Sink, plan: BuildingPlan): void {
  const wallTopY = plan.pad.base + plan.measuredWallHeight;
  const skeleton = buildStraightSkeletonRoof({
    buildingId: plan.building.id,
    outline: plan.ring,
    wallHeight: plan.measuredWallHeight,
    overhang: ROOF_OVERHANG_METERS,
  });
  if (skeleton.model) {
    plan.roofTriangles = pushStraightSkeletonRoof(solid, skeleton.model, wallTopY, ROOF_SLATE);
    plan.roofRise = skeleton.model.rise;
    plan.roofPeakY = wallTopY + skeleton.model.rise;
    plan.roofQuality = skeleton.model.quality;
  } else {
    pushPolygonCap(solid, plan.ring, undefined, wallTopY + 0.02, ROOF_DARK);
    plan.roofTriangles = 0;
    plan.roofRise = 0;
    plan.roofPeakY = wallTopY;
    plan.roofQuality = "fallback-flat-cap";
  }
}

function addBuildingMassing(
  solid: Sink,
  plan: BuildingPlan,
  terrain: TerrainSampler | undefined,
  counters: CohortCounters,
): void {
  const base = plan.pad.base;
  const wallTopY = base + plan.measuredWallHeight;
  const skirtDepth = Math.max(1.6, plan.pad.skirtDepth);
  pushWallEdges(solid, plan.ring, plan.sharedEdgeIndexes, base - skirtDepth, wallTopY, BRICK, -0.018);
  pushWallEdges(solid, plan.ring, plan.sharedEdgeIndexes, base - skirtDepth, base + 0.86, BRICK_DARK, -0.048);
  if (terrain) counters.foundationTriangles += pushTerrainFoundationAbsolute(solid, plan.ring, terrain, plan.pad as TerrainPad);
  addRoofscape(solid, plan);
}

export function buildMcCormickGeorgianDormCohortLandmark(
  group: THREE.Group,
  buildings: readonly WorldBuilding[],
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  if (buildings.length === 0) return;
  const ordered = [...buildings].sort((a, b) => a.id.localeCompare(b.id));
  const sharedKeys = sharedEdgeKeys(ordered.map((building) => ensureCCW(building.footprint)));
  const plans = ordered.map((building) => makePlan(building, sharedKeys, terrain));
  const counters: CohortCounters = {
    windows: 0,
    stairWindows: 0,
    basementWindows: 0,
    entrances: 0,
    sharedPartyWallEdges: 0,
    foundationTriangles: 0,
  };

  const solid = createSink();
  const glazing = createSink();
  for (const plan of plans) {
    counters.sharedPartyWallEdges += plan.sharedEdgeIndexes.size;
    addBuildingMassing(solid, plan, terrain, counters);
  }
  for (const plan of plans) {
    addContinuousTrim(solid, plan);
    addWindowRhythm(solid, glazing, plan);
    addEntranceEmphasis(solid, glazing, plan);
    addGableEndCues(solid, plan);
  }
  for (const plan of plans) {
    counters.windows += plan.windows;
    counters.stairWindows += plan.stairWindows;
    counters.basementWindows += plan.basementWindows;
    counters.entrances += plan.entrances.length;
  }

  const exactRoofs = plans.every((plan) => plan.roofQuality === "exact");
  const measuredHeightCount = plans.filter((plan) => plan.wallHeightProvenance === "measured").length;
  const derivedHeightCount = plans.length - measuredHeightCount;
  const raisedEntrances = plans.reduce((sum, plan) => sum + plan.entrances.filter((entrance) => entrance.treatment === "raised").length, 0);
  const lowerLevelEntrances = plans.reduce((sum, plan) => sum + plan.entrances.filter((entrance) => entrance.treatment === "lower-level").length, 0);
  const terrainFit = Object.fromEntries(plans.map((plan) => [plan.building.id, {
    padBase: plan.pad.base,
    padMin: plan.pad.min,
    padMax: plan.pad.max,
    skirtDepth: Math.max(1.6, plan.pad.skirtDepth),
    wallTopY: plan.pad.base + plan.measuredWallHeight,
    wallHeightMeters: plan.measuredWallHeight,
    wallHeightProvenance: plan.wallHeightProvenance,
    // Compatibility field for existing diagnostics; consult wallHeightProvenance
    // before treating it as measured evidence for the seven derived-height houses.
    measuredWallHeightMeters: plan.measuredWallHeight,
    modeledRoofPeakY: plan.roofPeakY,
    footprintVertices: plan.ring.length,
    roofQuality: plan.roofQuality,
    roofTriangles: plan.roofTriangles,
    windows: plan.windows,
    basementWindows: plan.basementWindows,
    entranceCount: plan.entrances.length,
    entranceClampMeters: plan.entrances.map((entrance) => Number(entrance.clampedMeters.toFixed(3))),
    entrancePositionsXY: plan.entrances.map((entrance) => [Number(entrance.positionXY[0].toFixed(3)), Number(entrance.positionXY[1].toFixed(3))]),
    entranceAnchorDisplacementMeters: plan.entrances.map((entrance) => Number(entrance.anchorDisplacementMeters.toFixed(5))),
    entranceOsmNodeIds: plan.entrances.map((entrance) => entrance.anchor.osmNodeId),
    entranceTreatments: plan.entrances.map((entrance) => entrance.treatment),
    entranceStairRiseMeters: plan.entrances.map((entrance) => Number(entrance.stairRiseMeters.toFixed(3))),
  }]));

  finishLandmark(
    group,
    "landmark-mccormick-georgian-dorm-cohort",
    0,
    0,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprints: true,
      cohortBuildingCount: plans.length,
      connectedResidentialEdge: true,
      pairedSharedPartyWallEdges: counters.sharedPartyWallEdges / 2,
      pairedCourtyardNegativeSpacePreserved: true,
      individualMeasuredHouseFootprints: true,
      monolithicDormitorySlabAvoided: true,
      georgianRevivalDormitoryRhythm: true,
      redBrickMassing: true,
      paintedWhiteTrimAndEaves: true,
      repetitivePunchedSashWindows: counters.windows,
      inferredTallStairOpenings: counters.stairWindows,
      raisedBasementWindows: counters.basementWindows,
      bayModuleMeters: MCCORMICK_BAY_MODULE_METERS,
      bayModuleInferenceRangeMeters: "2.75-3.10",
      maximumPrincipalRows: 3,
      unsupportedSpacingMultipliersRemoved: true,
      restrainedOsmEntranceEmphasis: counters.entrances,
      recessedEntranceMasonryDepth: true,
      deepSetSashCasingAndSills: true,
      splayedMasonryRevealReturns: true,
      slopingStoneSillNoses: true,
      entranceSurroundShadowSeparation: true,
      inferredSashRevealDepthMeters: 0.097,
      inferredEntranceRevealDepthMeters: 0.12,
      eaveSoffitAndFasciaEdges: true,
      stoneWaterTableCaps: true,
      terrainAdaptiveEntranceThresholds: raisedEntrances,
      lowerLevelEntranceOpenings: lowerLevelEntrances,
      gableRakeTrimBoards: true,
      pitchedSlateRoofscape: true,
      exactStraightSkeletonRoofs: exactRoofs,
      terrainFollowingFoundations: terrain !== undefined,
      measuredWallHeightEvidenceCount: measuredHeightCount,
      derivedOsmLevelWallHeightCount: derivedHeightCount,
      wallHeightEvidence: "3-measured-7-derived-osm-levels",
      committedTriangleBudgetMax: 30000,
      unsupportedDormersAndChimneysOmitted: true,
    },
    [
      "OpenStreetMap ways 338429403, 44528132, 44528094, 44528657, 44528229, 44528738, 44528235, 338429291, 338429400, and 338429292 — measured Kent, Dabney, Hancock, Lefevre, Bonnycastle, Echols, Emmet, Humphreys, Metcalf, and Page dormitory footprints, dormitory/residential identities, brick material tags, gabled roof tags, and 21 preserved entrance-node positions",
      "in-repo measured building height evidence — confidence-100 measured wall-height envelopes only for Kent 10.8 m, Dabney 11.2 m, and Hancock 14.1 m; measured q98 peaks bound but do not invent additional roof detail; the other seven wall heights remain derived from packed OSM level/height data rather than lidar measurements",
      "data/evidence/facade-entrance/mccormick-georgian-dorm.v1.json — ten-house facade/entrance evidence pack preserving all 21 exact OSM entrance anchors and deliberately omitting unsupported exact bay counts, portico dimensions, shutters, dormers, downspouts, lettering, and rear microdetail",
      "University of Virginia Library, Architecture After Jefferson — McCormick Road Dormitories and Munford Hall, 1946-1951, and The McCormick Road Dormitories Quadrangle, 1949: Eggers and Higgins paired-courtyard dormitory group with restrained Georgian Revival character",
      "University of Virginia Housing & Residence Life, McCormick Road Hall-Style page — current house names and exterior photographs corroborating red brick walls, repetitive light-trimmed punched windows, light eave/gable trim, dark pitched roofs, and restrained entrance surrounds",
    ],
    {
      evidenceQuality: "measured-osm-footprints-and-entrances; mixed-measured-and-derived-wall-heights; official-qualitative-dormitory-evidence; facade-rhythm-derived-not-dimensioned",
      provenance: {
        measured: "all ten OSM way footprints, all 21 OSM entrance-node positions, brick/dormitory/gabled-roof tags, confidence-100 in-repo measured wall-height evidence for Kent/Dabney/Hancock only, and measured terrain pads",
        derived: "packed OSM level/height wall envelopes for Lefevre/Bonnycastle/Echols/Emmet/Humphreys/Metcalf/Page, per-building facade-edge orientation, exact shared party-wall suppression for the four abutting house pairs, roof skeletons, entrance edge assignment without XY clamping, logical rhythm-run reconstruction only across exact entrance-anchor splits in near-collinear OSM fragments, terrain-exposed basement-light eligibility, terrain skirt depth, and cohort-scale paired-courtyard negative space",
        inferred: "roof pitch/rise for the seven houses without measured height evidence, the evidence-bounded 2.85 m nominal bay module with a 2.75-3.10 m inference range, repetitive punched sash limited to at most three principal rows, one simplified tall upper stair opening in each geometrically supportable grade/raised entrance bay, stone-framed raised-basement window cues only where sampled exterior grade exposes their sills, restrained recessed-entrance surround language with inferred roughly 0.1 m sash/entrance reveal separation, splayed masonry shadow returns, sloping stone sill noses, projecting pilaster/entablature depth and shadow separation, pale eave/gable rake trim, eave soffit/fascia and stone water-table bearing surfaces, and simplified gable-end cues from the OSM gabled-roof tag and official qualitative exterior evidence",
        authoredDesign: "low-poly sash casing and horizontal meeting rail, entrance transom/stoop geometry and terrain-adaptive threshold resolution, trim projections, material color modulation, roof eave overhang, and the simplified rectangular tall-stair opening profile",
        uncertainty: [
          "official evidence and the 1949 rendering support repetitive punched windows, three principal rows, and entrance-plus-tall-stair organization qualitatively, but do not measure exact as-built window counts, bay pitch/phase relative to entrances, window size, muntin count, service variation, or floor count; the 2.85 m nominal module is a bounded inference within 2.75-3.10 m rather than a measured dimension",
          "entrance nodes are preserved as exact plan anchors at inserted, nearly collinear OSM wall vertices; entrance surrounds are centered on the nearest production facade edge without XY clamping, so the anchor displacement is limited to floating-point noise rather than a surveyed door width/level claim",
          "the preserved OSM entrance nodes do not carry level metadata; on sloped terrain the generator therefore records grade, raised, or lower-level treatments and stair rises as bounded local resolutions rather than claiming surveyed door elevations",
          "measured evidence supplies wall-height envelopes only for Kent, Dabney, and Hancock; the seven additional house heights are derived from packed OSM level/height data, complex-footprint roof rise remains capped or inferred by the repository roof solver, and exact ridge/valley geometry plus measured q98 peaks are not claimed as measured reconstruction",
          "the exact mixture of gabled and hipped roof returns is uncertain on these bent footprints; vertical end cues communicate the OSM gabled-roof evidence while the straight skeleton resolves valleys conservatively",
          "Hancock's OSM two-level tag conflicts with its measured tall roof envelope, so the cohort-wide three-row inference is exposed rather than treating either source as an exact floor census",
          "Bonnycastle's low 7.5 m packed wall envelope conflicts with the cohort-wide three-row inference; only the rows that fit are emitted and the conflict is recorded rather than compressing floors, drawing through the roof, or claiming an exact two-story as-built house",
          "no unsupported chimneys, dormers, shutters, downspouts, lettering, rear service microdetail, or exact portico joinery are introduced",
        ],
        terrainFit,
        fenestration: Object.fromEntries(plans.map((plan) => [plan.building.id, plan.fenestration])),
      },
      includeTriangleBudget: true,
    },
  );
}
