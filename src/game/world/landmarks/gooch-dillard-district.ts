import type * as THREE from "three";
import type { Vec2, WorldArea, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GRASS_DARK, GRASS_DRY, ROOF_DARK, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { ensureCCW, majorAxis, polygonCentroid } from "../geo";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { pushTerrainConformingFoundation } from "../foundation";
import { resolveBuildingHeight } from "../massing";
import { measureTerrainPad, type TerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox } from "./classical";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  nearestEdge,
  projectAlong,
  pushFacadeBox,
  pushGlassGrid,
  pushOrientedSteps,
  pushPanel,
  type FacadeEdge,
} from "./fabric";

export const GOOCH_DILLARD_MEASURED_BUILDING_IDS = ["w44528238", "w44528276"] as const;

const GOOCH_DILLARD_EVIDENCE = [
  "https://housing.virginia.edu/gooch-dillard — published UVA Housing evidence: nine four-floor renovated two-story-suite buildings for about 610 first-year students",
  "University of Virginia 2008 Grounds Plan — published planning evidence cited for southwest residential precincts as topographically graded building groups framing interior courtyards, pedestrian paths, and terracing",
  "https://www.openstreetmap.org/way/44528238 — measured OSM Dillard Houses footprint",
  "https://www.openstreetmap.org/way/44528276 — measured OSM Gooch Houses footprint",
  "USGS 3DEP terrain lattice already committed in world.json — measured terrain contact used for foundation and pad registration",
  "public aerial and UVA exterior imagery — derived/inferred exterior language: red brick, repetitive punched suite windows, light trim/coping, articulated entries, flat roofs behind parapets",
  "https://www.youtube.com/watch?v=njp_H8Luex0 — official UVA Housing Tour & Talk video (reviewed exterior frames at about 5, 24, 36, 48, and 620 seconds): deep brick entry/circulation fins, wide pale access-balcony slabs and rails, ground-floor common-room glazing bands, small paired punched suite windows, planted foundation edges",
] as const;

type Sink = ReturnType<typeof createSink>;
type DistrictName = "gooch" | "dillard";

interface HouseSpec {
  key: string;
  district: DistrictName;
  a: Vec2;
  b: Vec2;
  width: number;
  entranceTarget: Vec2;
  coping: "light" | "brick";
  roofVolume: boolean;
  planeOffset?: number;
  connectorKeys?: readonly string[];
}

interface ConnectorSpec {
  key: string;
  a: Vec2;
  b: Vec2;
  width: number;
}

const GOOCH_CHAIN_START: Vec2 = [-1260.75, 609.25];
const GOOCH_CHAIN_END: Vec2 = [-1153.0, 652.8];

function chainPoint(t: number): Vec2 {
  return [
    GOOCH_CHAIN_START[0] + (GOOCH_CHAIN_END[0] - GOOCH_CHAIN_START[0]) * t,
    GOOCH_CHAIN_START[1] + (GOOCH_CHAIN_END[1] - GOOCH_CHAIN_START[1]) * t,
  ];
}

function goochHouse(index: number, startAt: number, endAt: number, entranceTarget: Vec2, coping: "light" | "brick", roofVolume: boolean, planeOffset: number): HouseSpec {
  return {
    key: `gooch-${index}`,
    district: "gooch",
    a: chainPoint(startAt),
    b: chainPoint(endAt),
    width: 12.4,
    entranceTarget,
    coping,
    roofVolume,
    planeOffset,
  };
}

const DILLARD_SPINE_START: Vec2 = [-1289.8, 626.0];
const DILLARD_SPINE_END: Vec2 = [-1302.5, 742.5];

function dillardSpinePoint(t: number): Vec2 {
  return [
    DILLARD_SPINE_START[0] + (DILLARD_SPINE_END[0] - DILLARD_SPINE_START[0]) * t,
    DILLARD_SPINE_START[1] + (DILLARD_SPINE_END[1] - DILLARD_SPINE_START[1]) * t,
  ];
}

function dillardSpineHouse(index: number, entranceTarget: Vec2, coping: "light" | "brick", roofVolume: boolean, planeOffset: number, connectorKeys?: readonly string[]): HouseSpec {
  return {
    key: `dillard-${index}`,
    district: "dillard",
    a: dillardSpinePoint((index - 1) / 3),
    b: dillardSpinePoint(index / 3),
    width: index === 1 ? 12.8 : 12.5,
    entranceTarget,
    coping,
    roofVolume,
    planeOffset,
    ...(connectorKeys ? { connectorKeys } : {}),
  };
}

/**
 * Deterministic nine-house control metadata. The controls are deliberately not
 * massing truth: the measured OSM aggregate rings are the only outer building
 * silhouettes. These chain/spine/wing segments are retained to assign measured
 * facade edges, entries, coping rhythm, roof-volume positions, and facade
 * segmentation. The subdivision itself remains bounded inference from the
 * published nine-building count, footprint joints, and the official UVA Housing
 * map read as four Gooch plus five Dillard volumes.
 */
export const GOOCH_DILLARD_HOUSE_SPECS: readonly HouseSpec[] = [
  goochHouse(1, 0, 0.36, [-1242, 625], "light", true, 0),
  goochHouse(2, 0.36, 0.69, [-1206, 641], "brick", false, 0.46),
  goochHouse(3, 0.69, 1, [-1164, 659], "light", true, -0.28),
  {
    key: "gooch-4",
    district: "gooch",
    a: [-1153.0, 652.8],
    b: [-1170.3, 692.7],
    width: 11.5,
    planeOffset: 0.22,
    entranceTarget: [-1184, 675],
    coping: "brick",
    roofVolume: true,
  },
  dillardSpineHouse(1, [-1284, 650], "light", true, 0.38, ["dillard-north-entry-link"]),
  dillardSpineHouse(2, [-1289, 688], "brick", false, -0.32),
  dillardSpineHouse(3, [-1294, 724], "light", true, 0.18),
  {
    key: "dillard-4",
    district: "dillard",
    a: [-1302.5, 742.5],
    b: [-1273.0, 745.0],
    width: 13.0,
    planeOffset: 0.14,
    entranceTarget: [-1288, 734],
    coping: "light",
    roofVolume: false,
  },
  {
    key: "dillard-5",
    district: "dillard",
    a: [-1273.0, 745.0],
    b: [-1256.5, 747.2],
    width: 12.8,
    planeOffset: -0.2,
    entranceTarget: [-1267, 736],
    coping: "brick",
    roofVolume: true,
  },
];

const CONNECTOR_SPECS = new Map<string, ConnectorSpec>([
  ["dillard-north-entry-link", { key: "dillard-north-entry-link", a: [-1292.2, 624.4], b: [-1278.0, 633.0], width: 8.0 }],
]);

export interface GoochDillardMassingRun {
  readonly houseKey: string;
  readonly edgeIndexes: readonly number[];
  readonly perimeterMeters: number;
  readonly wrapsRingOrigin: boolean;
}

export interface GoochDillardMassingAssignment {
  readonly houseKey: string;
  readonly edgeIndexes: readonly number[];
  readonly runs: readonly GoochDillardMassingRun[];
  readonly perimeterMeters: number;
  readonly jointRevealEdgeIndex?: number;
}

export interface GoochDillardMassingShell {
  readonly buildingId: string;
  readonly ring: readonly Vec2[];
  readonly assignments: readonly GoochDillardMassingAssignment[];
  readonly edgeHouseKeys: readonly string[];
  readonly measuredAreaSquareMeters: number;
  readonly primaryMassingCoverageRatio: number;
  readonly primaryMassingOutsideRatio: number;
}

function polygonArea(ring: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area / 2);
}

function distanceToControlSquared(x: number, z: number, spec: HouseSpec): number {
  const dx = spec.b[0] - spec.a[0];
  const dz = spec.b[1] - spec.a[1];
  const lengthSquared = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - spec.a[0]) * dx + (z - spec.a[1]) * dz) / lengthSquared));
  const px = spec.a[0] + dx * t;
  const pz = spec.a[1] + dz * t;
  return (x - px) * (x - px) + (z - pz) * (z - pz);
}

interface MutableEdgeRun {
  houseIndex: number;
  start: number;
  end: number;
  edgeIndexes: number[];
  perimeterMeters: number;
}

function circularEdgeRuns(edgeHouseIndexes: readonly number[], edges: readonly FacadeEdge[]): MutableEdgeRun[] {
  const count = edgeHouseIndexes.length;
  if (count === 0) return [];
  let start = 0;
  for (let index = 0; index < count; index += 1) {
    if (edgeHouseIndexes[index] !== edgeHouseIndexes[(index - 1 + count) % count]) {
      start = index;
      break;
    }
  }

  const runs: MutableEdgeRun[] = [];
  let runHouse = edgeHouseIndexes[start]!;
  let runStart = start;
  let runEdges = [edges[start]!];
  const flush = (end: number): void => {
    runs.push({
      houseIndex: runHouse,
      start: runStart,
      end,
      edgeIndexes: runEdges.map((edge) => edge.index),
      perimeterMeters: runEdges.reduce((sum, edge) => sum + edge.length, 0),
    });
  };
  for (let step = 1; step < count; step += 1) {
    const index = (start + step) % count;
    const edge = edges[index]!;
    const houseIndex = edgeHouseIndexes[index]!;
    if (houseIndex !== runHouse) {
      flush((index - 1 + count) % count);
      runHouse = houseIndex;
      runStart = index;
      runEdges = [edge];
    } else {
      runEdges.push(edge);
    }
  }
  flush((start - 1 + count) % count);
  return runs;
}

/**
 * Projects measured facade-edge midpoints onto the retained house control
 * segments, then merges sub-threshold circular runs into the lower-cost
 * neighbouring run. This keeps long contiguous measured facade runs attached
 * to one inferred house instead of nearest-centre labels alternating across
 * the small surveyed jags in the OSM ways.
 */
function assignMeasuredFacadeEdges(ring: readonly Vec2[], specs: readonly HouseSpec[]): { edgeHouseIndexes: number[]; runs: GoochDillardMassingRun[] } {
  const edges = facadeEdges(ring);
  const edgeHouseIndexes = edges.map((edge) => {
    let bestHouse = 0;
    let bestDistance = Infinity;
    for (const [houseIndex, spec] of specs.entries()) {
      const distance = distanceToControlSquared(edge.x, edge.z, spec);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestHouse = houseIndex;
      }
    }
    return bestHouse;
  });

  const reassignmentCost = (run: MutableEdgeRun, houseIndex: number): number => {
    let cost = 0;
    for (const edgeIndex of run.edgeIndexes) {
      const edge = edges[edgeIndex]!;
      cost += edge.length * distanceToControlSquared(edge.x, edge.z, specs[houseIndex]!);
    }
    return cost / Math.max(1, run.perimeterMeters);
  };

  // Seven metres is a noise floor, not an architectural dimension. It is just
  // large enough to absorb the short surveyed indentation chains while leaving
  // real wing-scale contiguous runs intact.
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const runs = circularEdgeRuns(edgeHouseIndexes, edges);
    const run = runs.find((candidate) => candidate.perimeterMeters < 7 && runs.length > specs.length);
    if (!run) break;
    const runIndex = runs.indexOf(run);
    const previous = runs[(runIndex - 1 + runs.length) % runs.length]!;
    const next = runs[(runIndex + 1) % runs.length]!;
    const replacement = reassignmentCost(run, previous.houseIndex) <= reassignmentCost(run, next.houseIndex) ? previous.houseIndex : next.houseIndex;
    for (const edgeIndex of run.edgeIndexes) edgeHouseIndexes[edgeIndex] = replacement;
  }

  // Every published house must remain represented. Current measured geometry
  // naturally satisfies this; the deterministic fallback guards against a
  // future no-op world-data rounding change silently dropping a house.
  for (let houseIndex = 0; houseIndex < specs.length; houseIndex += 1) {
    if (edgeHouseIndexes.includes(houseIndex)) continue;
    let bestEdge = 0;
    let bestDistance = Infinity;
    for (const edge of edges) {
      const distance = distanceToControlSquared(edge.x, edge.z, specs[houseIndex]!);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestEdge = edge.index;
      }
    }
    edgeHouseIndexes[bestEdge] = houseIndex;
  }

  const mutableRuns = circularEdgeRuns(edgeHouseIndexes, edges);
  const runs = mutableRuns.map((run) => ({
    houseKey: specs[run.houseIndex]!.key,
    edgeIndexes: run.edgeIndexes,
    perimeterMeters: Number(run.perimeterMeters.toFixed(3)),
    wrapsRingOrigin: run.edgeIndexes.some((edgeIndex, index) => index + 1 < run.edgeIndexes.length && run.edgeIndexes[index + 1] !== (edgeIndex + 1) % edges.length),
  }));
  return { edgeHouseIndexes, runs };
}

function chooseTransitionJointEdge(ring: readonly Vec2[], edgeHouseIndexes: readonly number[], specs: readonly HouseSpec[], houseIndex: number): number {
  const edges = facadeEdges(ring);
  const first = specs[houseIndex]!;
  const second = specs[houseIndex + 1]!;
  const transition: Vec2 = [(first.b[0] + second.a[0]) / 2, (first.b[1] + second.a[1]) / 2];
  let bestEdge = -1;
  let bestScore = Infinity;
  for (const edge of edges) {
    const next = edges[(edge.index + 1) % edges.length]!;
    const labels = [edgeHouseIndexes[edge.index], edgeHouseIndexes[next.index]];
    if (!((labels[0] === houseIndex && labels[1] === houseIndex + 1) || (labels[0] === houseIndex + 1 && labels[1] === houseIndex))) continue;
    const vertex = ring[(edge.index + 1) % ring.length]!;
    const score = Math.hypot(vertex[0] - transition[0], vertex[1] - transition[1]) - Math.min(edge.length, next.length) * 0.015;
    if (score < bestScore) {
      bestScore = score;
      bestEdge = next.index;
    }
  }
  if (bestEdge >= 0) return bestEdge;

  // Fallback for a valid contiguous assignment whose adjacent inferred houses
  // do not touch around the outer perimeter: project the control transition to
  // the nearest measured edge rather than inventing a gap or extra volume.
  for (const edge of edges) {
    const distance = Math.hypot(edge.x - transition[0], edge.z - transition[1]);
    if (distance < bestScore) {
      bestScore = distance;
      bestEdge = edge.index;
    }
  }
  return Math.max(0, bestEdge);
}

/**
 * Production measured-massing model consumed by the actual landmark geometry.
 * The shell ring is copied unchanged from the measured OSM way; tests and the
 * browser proof inspect this same object rather than a parallel idealization.
 */
export function createGoochDillardMassingModel(world: WorldSnapshot): readonly GoochDillardMassingShell[] {
  const shells: GoochDillardMassingShell[] = [];
  for (const buildingId of GOOCH_DILLARD_MEASURED_BUILDING_IDS) {
    const building = world.buildings.find((candidate) => candidate.id === buildingId);
    if (!building) continue;
    const ring = ensureCCW(building.footprint.map((point) => [...point] as Vec2));
    const specs = GOOCH_DILLARD_HOUSE_SPECS.filter((spec) => spec.district === (buildingId === "w44528276" ? "gooch" : "dillard"));
    const { edgeHouseIndexes, runs } = assignMeasuredFacadeEdges(ring, specs);
    const assignments = specs.map((spec, houseIndex) => {
      const houseRuns = runs.filter((run) => run.houseKey === spec.key);
      const edgeIndexes = houseRuns.flatMap((run) => run.edgeIndexes);
      const perimeterMeters = houseRuns.reduce((sum, run) => sum + run.perimeterMeters, 0);
      const jointRevealEdgeIndex = houseIndex < specs.length - 1 ? chooseTransitionJointEdge(ring, edgeHouseIndexes, specs, houseIndex) : undefined;
      return {
        houseKey: spec.key,
        edgeIndexes,
        runs: houseRuns,
        perimeterMeters: Number(perimeterMeters.toFixed(3)),
        ...(jointRevealEdgeIndex !== undefined ? { jointRevealEdgeIndex } : {}),
      } satisfies GoochDillardMassingAssignment;
    });
    const measuredAreaSquareMeters = polygonArea(building.footprint);
    shells.push({
      buildingId,
      ring,
      assignments,
      edgeHouseKeys: edgeHouseIndexes.map((houseIndex) => specs[houseIndex]!.key),
      measuredAreaSquareMeters,
      primaryMassingCoverageRatio: polygonArea(ring) / measuredAreaSquareMeters,
      primaryMassingOutsideRatio: 0,
    } satisfies GoochDillardMassingShell);
  }
  return shells;
}

const MEASURED_HEIGHT_FALLBACK = 13.5;
const HOUSE_LEVELS = 4;
const HOUSE_COUNT = 9;
// The measured OSM ways aggregate attached houses. A shallow recessed joint is
// still part of that aggregate footprint; it is not a circulation gap or an
// invented detached-building setback. The reveal dimensions are bounded
// inference: visually deep enough to read at walking scale, but far too narrow
// for pedestrian passage.
const JOINT_REVEAL_WIDTH_METERS = 0.28;
const JOINT_REVEAL_DEPTH_METERS = 0.15;
const BRICK_FIN = 0x7f463c;
const WINDOW_GLASS = 0x2a3e47;
const WINDOW_RECESS = 0x282522;
const WINDOW_FRAME = 0x2f3432;
const ENTRY_SHADOW = 0x332a26;
const PLANTING_SOIL = 0x625d43;
const WORN_LAWN = GRASS_DRY;
// Slightly warmer than the generic campus concrete: the courtyard overlay is
// a pedestrian precinct wearing course, not another cool gray sidewalk strip.
// Keep the edge tonal step narrow; overly dark joints read as dirt smears at
// walking scale rather than bounded paving construction.
const COURTYARD_PATH = 0xaaa08a;
const COURTYARD_PATH_EDGE = 0x968d7b;
const GROUND_PATH_LIFT = 0.118;
const GROUND_PLANTING_LIFT = 0.086;
const GROUND_LAWN_LIFT = 0.038;

function appendSink(target: GeometrySink, source: GeometrySink, yOffset: number): void {
  for (let index = 0; index < source.positions.length; index += 3) {
    target.positions.push(source.positions[index]!, source.positions[index + 1]! + yOffset, source.positions[index + 2]!);
  }
  target.normals.push(...source.normals);
  target.colors.push(...source.colors);
  target.triangleCount += source.triangleCount;
}

function axisFor(spec: Pick<HouseSpec, "a" | "b">): { ux: number; uz: number; length: number } {
  const dx = spec.b[0] - spec.a[0];
  const dz = spec.b[1] - spec.a[1];
  const length = Math.hypot(dx, dz) || 1;
  return { ux: dx / length, uz: dz / length, length };
}

function orientedRing(a: Vec2, b: Vec2, width: number, endInset = 0, planeOffset = 0): Vec2[] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz) || 1;
  const ux = dx / length;
  const uz = dz / length;
  const vx = -uz;
  const vz = ux;
  const ax = a[0] + ux * endInset + vx * planeOffset;
  const az = a[1] + uz * endInset + vz * planeOffset;
  const bx = b[0] - ux * endInset + vx * planeOffset;
  const bz = b[1] - uz * endInset + vz * planeOffset;
  const half = width / 2;
  return ensureCCW([
    [ax + vx * half, az + vz * half],
    [bx + vx * half, bz + vz * half],
    [bx - vx * half, bz - vz * half],
    [ax - vx * half, az - vz * half],
  ]);
}

function centerlinePoint(spec: HouseSpec, t: number, outward = 0): Vec2 {
  const axis = axisFor(spec);
  const x = spec.a[0] + (spec.b[0] - spec.a[0]) * t;
  const z = spec.a[1] + (spec.b[1] - spec.a[1]) * t;
  return [x - axis.uz * outward, z + axis.ux * outward];
}

function gradeRelativeToPad(edge: FacadeEdge, along: number, pad: TerrainPad, terrain?: TerrainSampler): number {
  if (!terrain) return 0;
  const [x, z] = facadePoint(edge, along, 0.72);
  return terrain.sampleHeight(x, z) - pad.base;
}

type Rgb = readonly [number, number, number];

function scaledRgb(hex: number, tint: number): Rgb {
  const [r, g, b] = colorRGB(hex);
  return [r * tint, g * tint, b * tint];
}

function groundTint(x: number, z: number, seed: number): number {
  const wave = Math.sin(x * 0.173 + z * 0.311 + seed * 1.719) * 43758.5453;
  return 0.99 + (wave - Math.floor(wave)) * 0.015;
}

function pushTerrainTriangle(
  sink: Sink,
  terrain: TerrainSampler,
  a: Vec2,
  b: Vec2,
  c: Vec2,
  lift: number,
  colorA: Rgb,
  colorB: Rgb,
  colorC: Rgb,
): void {
  const pa: [number, number, number] = [a[0], terrain.sampleHeight(a[0], a[1]) + lift, a[1]];
  let pb: [number, number, number] = [b[0], terrain.sampleHeight(b[0], b[1]) + lift, b[1]];
  let pc: [number, number, number] = [c[0], terrain.sampleHeight(c[0], c[1]) + lift, c[1]];
  let rgbB = colorB;
  let rgbC = colorC;
  const abx = pb[0] - pa[0];
  const aby = pb[1] - pa[1];
  const abz = pb[2] - pa[2];
  const acx = pc[0] - pa[0];
  const acy = pc[1] - pa[1];
  const acz = pc[2] - pa[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  if (ny < 0) {
    const swapPoint = pb;
    pb = pc;
    pc = swapPoint;
    const swapColor = rgbB;
    rgbB = rgbC;
    rgbC = swapColor;
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const length = Math.hypot(nx, ny, nz) || 1;
  nx /= length;
  ny /= length;
  nz /= length;
  sink.positions.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]);
  sink.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  sink.colors.push(...colorA, ...rgbB, ...rgbC);
  sink.triangleCount += 1;
}

function pushTerrainQuad(
  sink: Sink,
  terrain: TerrainSampler,
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
  lift: number,
  colors: readonly [Rgb, Rgb, Rgb, Rgb],
): void {
  pushTerrainTriangle(sink, terrain, a, b, c, lift, colors[0], colors[1], colors[2]);
  pushTerrainTriangle(sink, terrain, a, c, d, lift, colors[0], colors[2], colors[3]);
}

interface RibbonSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

function resampleRibbonPolyline(points: readonly Vec2[], step: number): RibbonSample[] {
  if (points.length < 2) return [];
  const tangents: Vec2[] = [];
  const lengths: number[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    lengths.push(length);
    tangents.push(length > 1e-6 ? [dx / length, dz / length] : [1, 0]);
  }
  const tangentAtVertex = (vertex: number): Vec2 => {
    let tx = 0;
    let tz = 0;
    let count = 0;
    if (vertex > 0) {
      tx += tangents[vertex - 1]![0];
      tz += tangents[vertex - 1]![1];
      count += 1;
    }
    if (vertex < tangents.length) {
      tx += tangents[vertex]![0];
      tz += tangents[vertex]![1];
      count += 1;
    }
    const length = Math.hypot(tx, tz) || 1;
    return [tx / length, tz / length];
  };

  const samples: RibbonSample[] = [];
  for (let segment = 0; segment < points.length - 1; segment += 1) {
    const a = points[segment]!;
    const b = points[segment + 1]!;
    const length = lengths[segment]!;
    if (length < 1e-6) continue;
    const divisions = Math.max(1, Math.ceil(length / step));
    for (let division = 0; division <= divisions; division += 1) {
      if (segment > 0 && division === 0) continue;
      const t = division / divisions;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      const atStartVertex = division === 0;
      const atEndVertex = division === divisions;
      const [tx, tz] = atStartVertex
        ? tangentAtVertex(segment)
        : atEndVertex
          ? tangentAtVertex(segment + 1)
          : tangents[segment]!;
      samples.push({ x, z, tx, tz });
    }
  }
  return samples;
}

/**
 * Draped zero-thickness landscape overlay used only inside this landmark. The
 * lift values sit above the generic measured path/ground finish by centimetres
 * and every vertex is sampled from the authoritative terrain, so the overlay is
 * a replacement wearing course/planting surface rather than a floating slab.
 */
function pushTerrainRibbon(
  sink: Sink,
  terrain: TerrainSampler,
  points: readonly Vec2[],
  width: number,
  lift: number,
  hex: number,
  seed: number,
  step = 3.0,
  edgeHex?: number,
): number {
  const samples = resampleRibbonPolyline(points, step);
  if (samples.length < 2) return 0;
  const before = sink.triangleCount;
  const half = width / 2;
  const rails = samples.map((sample) => {
    const nx = -sample.tz;
    const nz = sample.tx;
    const center: Vec2 = [sample.x, sample.z];
    const left: Vec2 = [sample.x + nx * half, sample.z + nz * half];
    const right: Vec2 = [sample.x - nx * half, sample.z - nz * half];
    return { center, left, right };
  });
  for (let index = 0; index < rails.length - 1; index += 1) {
    const a = rails[index]!;
    const b = rails[index + 1]!;
    if (edgeHex === undefined) {
      const colors = [
        scaledRgb(hex, groundTint(a.left[0], a.left[1], seed)),
        scaledRgb(hex, groundTint(b.left[0], b.left[1], seed + 1)),
        scaledRgb(hex, groundTint(b.right[0], b.right[1], seed + 2)),
        scaledRgb(hex, groundTint(a.right[0], a.right[1], seed + 3)),
      ] as const;
      pushTerrainQuad(sink, terrain, a.left, b.left, b.right, a.right, lift, colors);
    } else {
      const leftColors = [
        scaledRgb(edgeHex, groundTint(a.left[0], a.left[1], seed)),
        scaledRgb(edgeHex, groundTint(b.left[0], b.left[1], seed + 1)),
        scaledRgb(hex, groundTint(b.center[0], b.center[1], seed + 2)),
        scaledRgb(hex, groundTint(a.center[0], a.center[1], seed + 3)),
      ] as const;
      const rightColors = [
        scaledRgb(hex, groundTint(a.center[0], a.center[1], seed + 4)),
        scaledRgb(hex, groundTint(b.center[0], b.center[1], seed + 5)),
        scaledRgb(edgeHex, groundTint(b.right[0], b.right[1], seed + 6)),
        scaledRgb(edgeHex, groundTint(a.right[0], a.right[1], seed + 7)),
      ] as const;
      pushTerrainQuad(sink, terrain, a.left, b.left, b.center, a.center, lift, leftColors);
      pushTerrainQuad(sink, terrain, a.center, b.center, b.right, a.right, lift, rightColors);
    }
  }
  return sink.triangleCount - before;
}

function pushTerrainNode(sink: Sink, terrain: TerrainSampler, x: number, z: number, radius: number, lift: number, hex: number, seed: number): number {
  const before = sink.triangleCount;
  const center: Vec2 = [x, z];
  const segments = 8;
  for (let index = 0; index < segments; index += 1) {
    const a0 = (index / segments) * Math.PI * 2 + Math.PI / 8;
    const a1 = ((index + 1) / segments) * Math.PI * 2 + Math.PI / 8;
    const p0: Vec2 = [x + Math.cos(a0) * radius, z + Math.sin(a0) * radius];
    const p1: Vec2 = [x + Math.cos(a1) * radius, z + Math.sin(a1) * radius];
    pushTerrainTriangle(
      sink,
      terrain,
      center,
      p0,
      p1,
      lift,
      scaledRgb(hex, groundTint(x, z, seed)),
      scaledRgb(hex, groundTint(p0[0], p0[1], seed + index)),
      scaledRgb(hex, groundTint(p1[0], p1[1], seed + index + 1)),
    );
  }
  return sink.triangleCount - before;
}

function pushTerrainPatch(
  sink: Sink,
  terrain: TerrainSampler,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  width: number,
  depth: number,
  lift: number,
  hex: number,
  seed: number,
  cellsX = 2,
  cellsZ = 2,
): number {
  const before = sink.triangleCount;
  const axisLength = Math.hypot(ux, uz) || 1;
  const xu = ux / axisLength;
  const zu = uz / axisLength;
  const xv = -zu;
  const zv = xu;
  const pointAt = (u: number, v: number): Vec2 => [cx + xu * u + xv * v, cz + zu * u + zv * v];
  for (let ix = 0; ix < cellsX; ix += 1) {
    for (let iz = 0; iz < cellsZ; iz += 1) {
      const u0 = -width / 2 + (width / cellsX) * ix;
      const u1 = -width / 2 + (width / cellsX) * (ix + 1);
      const v0 = -depth / 2 + (depth / cellsZ) * iz;
      const v1 = -depth / 2 + (depth / cellsZ) * (iz + 1);
      const a = pointAt(u0, v0);
      const b = pointAt(u1, v0);
      const c = pointAt(u1, v1);
      const d = pointAt(u0, v1);
      const colors = [
        scaledRgb(hex, groundTint(a[0], a[1], seed)),
        scaledRgb(hex, groundTint(b[0], b[1], seed + 1)),
        scaledRgb(hex, groundTint(c[0], c[1], seed + 2)),
        scaledRgb(hex, groundTint(d[0], d[1], seed + 3)),
      ] as const;
      pushTerrainQuad(sink, terrain, a, b, c, d, lift, colors);
    }
  }
  return sink.triangleCount - before;
}

/**
 * A thin but genuinely three-dimensional projecting sill: horizontal top plus
 * vertical front edge. Unlike a full box it costs only four triangles per
 * window, which is what allows the repeated suite openings to keep real depth
 * inside the district budget.
 */
function pushProjectingLedge(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  topY: number,
  width: number,
  thickness: number,
  projection: number,
  hex: number,
): void {
  const y1 = topY;
  const y0 = y1 - thickness;
  const half = width / 2;
  const inner = 0.035;
  const outer = projection;
  const [ilx, ilz] = facadePoint(edge, along - half, inner);
  const [irx, irz] = facadePoint(edge, along + half, inner);
  const [olx, olz] = facadePoint(edge, along - half, outer);
  const [orx, orz] = facadePoint(edge, along + half, outer);
  const [r, g, b] = colorRGB(hex);
  pushQuad(solid, ilx, y1, ilz, irx, y1, irz, orx, y1, orz, olx, y1, olz, 0, 1, 0, r * 0.96, g * 0.96, b * 0.96);
  pushQuad(solid, olx, y0, olz, orx, y0, orz, orx, y1, orz, olx, y1, olz, edge.nx, 0, edge.nz, r * 0.78, g * 0.78, b * 0.78);
}

function pushProjectingSill(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
): void {
  if (centerY < 2.15) {
    pushProjectingLedge(solid, edge, along, centerY, width, 0.115, 0.285, TRIM_WHITE);
    return;
  }
  // From pedestrian eye height the horizontal top of upper-floor sills is
  // invisible. Spend only two triangles on the bright vertical nose there;
  // the 25cm projection still catches light and breaks the flat brick plane.
  const y1 = centerY;
  const y0 = y1 - 0.115;
  const half = width / 2;
  const outer = 0.285;
  const [olx, olz] = facadePoint(edge, along - half, outer);
  const [orx, orz] = facadePoint(edge, along + half, outer);
  const [r, g, b] = colorRGB(TRIM_WHITE);
  pushQuad(solid, olx, y0, olz, orx, y0, orz, orx, y1, orz, olx, y1, olz, edge.nx, 0, edge.nz, r * 0.82, g * 0.82, b * 0.82);
}

/**
 * Suite-window assembly derived from the official exterior photograph: paired
 * dark rectangular lights in a repetitive brick field, with a shadowed masonry
 * reveal, dark paired sash frame, and a projecting sill. The broad dark reveal
 * is intentionally part of the opening rather than a pale applique panel, so
 * the rhythm reads as punched masonry at walking distance instead of small cyan
 * rectangles pasted onto a red plane.
 */
function pushSuiteWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  includeLintel = true,
): void {
  pushPanel(solid, edge, along, centerY, width + 0.38, height + 0.34, 0.018, WINDOW_RECESS, 0.68);
  pushPanel(glazing, edge, along, centerY, width, height, 0.038, WINDOW_GLASS, 0.78);
  pushPanel(solid, edge, along, centerY, 0.074, height + 0.02, 0.058, WINDOW_FRAME, 0.88);
  // A slim flush concrete head plus the projecting sill gives each punched
  // opening a readable lintel/sill hierarchy. The head is deliberately a thin
  // face rather than a full box: at walking angles the darkened masonry reveal
  // supplies the depth cue while this shared two-triangle band preserves cost.
  if (includeLintel) {
    pushPanel(solid, edge, along, centerY + height / 2 + 0.09, width + 0.34, 0.15, 0.052, CONCRETE, 0.86);
  }
  pushProjectingSill(solid, edge, along, centerY - height / 2 - 0.055, width + 0.42);
}

/**
 * Low-cost attached brick bay fin: front and two vertical side faces only.
 * The top and bottom are intentionally omitted because the fin is continuous
 * with the water table/parapet zone; those hidden caps would be invisible
 * support triangles. Fins sit in the brick pier between aligned window bays,
 * echoing the repeated projecting brick verticals visible in the official
 * tour exteriors without implying detached-house separation.
 */
function pushAttachedBayFin(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  width: number,
  projection: number,
): void {
  const half = width / 2;
  const inner = 0.024;
  const [ilx, ilz] = facadePoint(edge, along - half, inner);
  const [irx, irz] = facadePoint(edge, along + half, inner);
  const [olx, olz] = facadePoint(edge, along - half, projection);
  const [orx, orz] = facadePoint(edge, along + half, projection);
  const [r, g, b] = colorRGB(BRICK_FIN);
  pushQuad(solid, olx, y0, olz, orx, y0, orz, orx, y1, orz, olx, y1, olz, edge.nx, 0, edge.nz, r * 0.88, g * 0.88, b * 0.88);
  pushQuad(solid, ilx, y0, ilz, olx, y0, olz, olx, y1, olz, ilx, y1, ilz, -edge.tx, 0, -edge.tz, r * 0.68, g * 0.68, b * 0.68);
  pushQuad(solid, orx, y0, orz, irx, y0, irz, irx, y1, irz, orx, y1, orz, edge.tx, 0, edge.tz, r * 0.76, g * 0.76, b * 0.76);
}

/**
 * Broad ground-floor common-room glazing visible in the official UVA Housing
 * tour exterior frames. This is not a storefront or curtain wall: the dark
 * masonry recess, concrete head/sill lines, and closely spaced vertical sash
 * mullions keep it subordinate to the brick punched-opening field. One strip
 * is placed beside each inferred house entrance where the host edge is long
 * enough, replacing the repetitive suite windows that would otherwise occupy
 * that ground-floor bay.
 */
function pushCommonRoomWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  pushPanel(solid, edge, along, centerY, width + 0.42, height + 0.38, 0.016, WINDOW_RECESS, 0.66);
  pushGlassGrid(solid, glazing, edge, along, centerY - height / 2, width, height, Math.max(3, Math.round(width / 1.35)), 1, WINDOW_FRAME, WINDOW_GLASS, 0.038);
  pushPanel(solid, edge, along, centerY + height / 2 + 0.11, width + 0.48, 0.18, 0.054, CONCRETE, 0.88);
  pushPanel(solid, edge, along, centerY - height / 2 - 0.09, width + 0.5, 0.16, 0.056, TRIM_WHITE, 0.9);
}

function addWindowRhythm(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  height: number,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  pad: TerrainPad,
  terrain?: TerrainSampler,
): { windows: number; lightSills: number; basementWindows: number; lintels: number; commonRoomWindows: number; bayFins: number } {
  let windows = 0;
  let lightSills = 0;
  let basementWindows = 0;
  let lintels = 0;
  let commonRoomWindows = 0;
  let bayFins = 0;
  const floorPitch = 3.1;
  for (const edge of edges) {
    const longFacade = edge.length > 15;
    // The measured aggregate facades are long, but the published suite plan is
    // not a dense hotel grid. A slightly wider bay pitch gives each pair of
    // punched lights enough brick pier to read as residential suite scale; the
    // reduced count also pays for the deeper reveal/sill construction within
    // the same landmark triangle budget.
    const bayPitch = longFacade ? 4.88 : 3.95;
    const margin = longFacade ? 1.75 : 0.9;
    const bays = Math.floor((edge.length - margin * 2) / bayPitch);
    if (bays < 1) continue;
    const span = (bays - 1) * bayPitch;

    let commonAlong: number | undefined;
    let commonWidth = 0;
    if (entrance?.edge.index === edge.index) {
      commonWidth = Math.min(6.2, Math.max(4.6, edge.length * 0.18));
      if (edge.length >= commonWidth + 10.5) {
        const preferredSide = entrance.along <= 0 ? 1 : -1;
        const requiredClearance = commonWidth / 2 + 2.5;
        for (const side of [preferredSide, -preferredSide]) {
          const candidate = clampAlong(edge, entrance.along + side * (commonWidth / 2 + 3.25), commonWidth, 0.85);
          if (Math.abs(candidate - entrance.along) >= requiredClearance) {
            commonAlong = candidate;
            break;
          }
        }
      }
      if (commonAlong !== undefined) {
        pushCommonRoomWindow(solid, glazing, edge, commonAlong, 1.82, commonWidth, 1.42);
        commonRoomWindows += 1;
      }
    }

    if (bays > 1) {
      for (let bay = 0; bay < bays - 1; bay += 1) {
        const finAlong = -span / 2 + bay * bayPitch + bayPitch / 2;
        if (entrance?.edge.index === edge.index && Math.abs(finAlong - entrance.along) < 2.8) continue;
        if (commonAlong !== undefined && Math.abs(finAlong - commonAlong) < commonWidth / 2 + 0.65) continue;
        pushAttachedBayFin(solid, edge, finAlong, -pad.skirtDepth + 0.18, height - 0.58, 0.58, 0.34);
        bayFins += 1;
      }
    }

    if (longFacade && terrain) {
      for (let bay = 0; bay < bays; bay += 1) {
        const along = -span / 2 + bay * bayPitch;
        const grade = gradeRelativeToPad(edge, along, pad, terrain);
        const centerY = grade + 0.98;
        if (grade < -0.7 && centerY - 0.5 > -pad.skirtDepth + 0.25 && centerY + 0.5 < 1.38) {
          pushSuiteWindow(solid, glazing, edge, along, centerY, 0.98, 0.9);
          basementWindows += 1;
          lintels += 1;
        }
      }
    }
    for (let floor = 0; floor < HOUSE_LEVELS; floor += 1) {
      const centerY = 1.86 + floor * floorPitch;
      if (centerY + 0.76 > height - 0.82) continue;
      for (let bay = 0; bay < bays; bay += 1) {
        const along = -span / 2 + bay * bayPitch;
        if (floor === 0 && entrance?.edge.index === edge.index && Math.abs(along - entrance.along) < 2.55) continue;
        if (floor === 0 && commonAlong !== undefined && Math.abs(along - commonAlong) < commonWidth / 2 + 1.08) continue;
        const width = longFacade ? 1.66 : 1.28;
        const windowHeight = floor === 0 ? 1.36 : 1.56;
        pushSuiteWindow(solid, glazing, edge, along, centerY, width, windowHeight, floor < 2);
        lightSills += 1;
        windows += 1;
        if (floor < 2) lintels += 1;
      }
    }
  }
  return { windows, lightSills, basementWindows, lintels, commonRoomWindows, bayFins };
}

function entranceFor(edges: readonly FacadeEdge[], spec: HouseSpec): { edge: FacadeEdge; along: number } | undefined {
  const usableEdges = edges.filter((edge) => edge.length >= 5);
  const edge = nearestEdge(usableEdges.length > 0 ? usableEdges : edges, spec.entranceTarget[0], spec.entranceTarget[1]);
  if (!edge) return undefined;
  return { edge, along: projectAlong(edge, spec.entranceTarget[0], spec.entranceTarget[1]) };
}

function decorateEntrance(
  solid: Sink,
  glazing: Sink,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  terrain?: TerrainSampler,
): boolean {
  if (!entrance) return false;
  const { edge, along } = entrance;
  const grade = gradeRelativeToPad(edge, along, pad, terrain);
  const baseY = Math.max(-pad.skirtDepth + 0.35, grade + 0.08);
  const width = Math.min(4.45, Math.max(3.55, edge.length * 0.2));
  const height = 2.76;

  // Recessed shadowed opening, paired glazed doors, projecting masonry cheeks,
  // a deep header and the horizontal canopy visible in the official UVA Housing
  // tour frames. The cheeks/header are solid returns rather than thin applique
  // strips. Their depth is bounded inference, but the enlarged projecting frame
  // makes the doorway read as a genuine thickened masonry portal at oblique
  // pedestrian angles without moving the measured outer wall silhouette.
  pushPanel(solid, edge, along, baseY + height / 2, width, height, 0.014, ENTRY_SHADOW, 0.6);
  pushGlassGrid(solid, glazing, edge, along, baseY + 0.08, width * 0.62, height - 0.24, 2, 1, WINDOW_FRAME, WINDOW_GLASS, 0.038);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.27), 0.0, 0.54, 0.9, baseY - 0.06, baseY + height + 0.2, BRICK);
  }
  pushFacadeBox(solid, edge, along, 0.0, width + 0.9, 0.68, baseY + height - 0.1, baseY + height + 0.3, BRICK_DARK);
  pushFacadeBox(solid, edge, along, 0.08, width + 1.02, 1.54, baseY + height + 0.24, baseY + height + 0.54, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.02, width + 0.62, 0.38, baseY - 0.2, baseY + 0.04, STONE);
  pushOrientedSteps(solid, edge, along, width + 0.82, 1.58, 3, baseY - 0.03, 0.18, CONCRETE);
  return true;
}

function clampAlong(edge: FacadeEdge, along: number, width: number, margin: number): number {
  const limit = Math.max(0, edge.length / 2 - width / 2 - margin);
  return Math.max(-limit, Math.min(limit, along));
}

/**
 * Courtyard access balcony/terrace piece visible in the official Gooch/Dillard
 * exterior photograph: a pale horizontal slab and open rail spanning a limited
 * entry bay, held between plain brick fins. Only one restrained bay is added
 * per house; it is architectural access structure, not decorative ornament.
 */
function addCourtyardAccessTerrace(
  solid: Sink,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  height: number,
): { terraces: number; brickFins: number; railingPosts: number } {
  if (!entrance) return { terraces: 0, brickFins: 0, railingPosts: 0 };
  const { edge } = entrance;
  // The official tour frames show access balconies as long horizontal pale
  // slabs spanning most of a house bay, not small entry-only porches. Width is
  // therefore derived from the host measured edge and clamped to bounded
  // inference: broad enough to establish the horizontal residential layer, but
  // never a continuous campus-wide balcony invented across house transitions.
  const width = Math.max(6.4, Math.min(18.4, edge.length * 0.62, edge.length - 1.5));
  const along = clampAlong(edge, entrance.along, width, 0.75);
  const deckY0 = Math.max(3.18, -pad.skirtDepth + 3.0);
  const deckY1 = deckY0 + 0.38;
  const railBase = deckY1 + 0.18;
  const railTop = railBase + 0.88;
  const outward = 1.28;

  pushFacadeBox(solid, edge, along, 0.02, width, 1.34, deckY0, deckY1, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.04, width + 0.56, 1.42, deckY0 + 3.02, deckY0 + 3.4, TRIM_WHITE);
  pushPanel(solid, edge, along, railBase + 0.08, width, 0.09, outward + 0.09, TRIM_WHITE, 0.96);
  pushPanel(solid, edge, along, railTop, width + 0.08, 0.11, outward + 0.1, TRIM_WHITE, 0.98);
  const posts = Math.max(4, Math.floor(width / 1.45));
  for (let post = 0; post <= posts; post += 1) {
    const postAlong = along - width / 2 + (width / posts) * post;
    pushPanel(solid, edge, postAlong, (railBase + railTop) / 2, 0.052, railTop - railBase, outward + 0.11, TRIM_WHITE, 0.94);
  }

  let brickFins = 0;
  for (const side of [-1, 1]) {
    // The official exterior shows full-height brick cheeks at the edges of the
    // access balconies. Keep those cheeks aligned with the slab edges and deep
    // enough to reach the rail line; shallow decorative strips read as floating
    // fragments at oblique walking-scale views.
    const finAlong = clampAlong(edge, along + side * (width / 2 - 0.58), 1.16, 0.18);
    pushFacadeBox(solid, edge, finAlong, 0.01, 1.16, 1.02, 0.28, height - 0.48, BRICK_DARK);
    brickFins += 1;
  }
  return { terraces: 1, brickFins, railingPosts: posts + 1 };
}

function pointInRing(point: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]!;
    const b = ring[previous]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function roofVolumeInsideRing(spec: HouseSpec, ring: readonly Vec2[], cx: number, cz: number, length: number, depth: number): boolean {
  const axis = axisFor(spec);
  const vx = -axis.uz;
  const vz = axis.ux;
  for (const sideU of [-1, 1]) {
    for (const sideV of [-1, 1]) {
      if (!pointInRing([cx + axis.ux * sideU * length * 0.5 + vx * sideV * depth * 0.5, cz + axis.uz * sideU * length * 0.5 + vz * sideV * depth * 0.5], ring)) return false;
    }
  }
  return true;
}

/**
 * Roof/parapet construction for one measured aggregate shell. The cap and
 * parapet follow the exact measured ring once; the retained house controls only
 * modulate coping colour/projection rhythm and locate small roof volumes that
 * are verified to sit inside that measured ring.
 */
function addMeasuredShellParapetAndRoof(
  solid: Sink,
  shell: GoochDillardMassingShell,
  specs: readonly HouseSpec[],
  height: number,
): { copingEdges: number; roofVolumes: number } {
  const ring = shell.ring;
  const edgeByIndex = new Map(facadeEdges(ring).map((edge) => [edge.index, edge]));
  pushPolygonCap(solid, ring, undefined, height - 0.34, ROOF_DARK);
  pushExtrudedWalls(solid, ring, height - 0.66, height, BRICK_DARK, -0.035);

  let copingEdges = 0;
  for (const assignment of shell.assignments) {
    const spec = specs.find((candidate) => candidate.key === assignment.houseKey);
    if (!spec) continue;
    const copingHex = spec.coping === "light" ? TRIM_WHITE : CONCRETE;
    // The old ±0.46m massing-plane offsets are demoted to shallow coping nose
    // variation (roughly ±5.5cm). They still break up the long parapet rhythm
    // without moving the measured outer wall silhouette outside the OSM ring.
    const copingProjection = 0.31 + (spec.planeOffset ?? 0) * 0.12;
    for (const edgeIndex of assignment.edgeIndexes) {
      const edge = edgeByIndex.get(edgeIndex);
      if (!edge) continue;
      pushPanel(solid, edge, 0, height - 0.52, Math.max(1, edge.length - 0.16), 0.18, 0.048, BRICK_DARK, 0.72);
      pushProjectingLedge(solid, edge, 0, height - 0.015, Math.max(1, edge.length - 0.1), 0.295, copingProjection, copingHex);
      copingEdges += 1;
    }
  }

  let roofVolumes = 0;
  for (const spec of specs) {
    if (!spec.roofVolume) continue;
    const axis = axisFor(spec);
    const [cx, cz] = centerlinePoint(spec, spec.district === "gooch" ? 0.68 : 0.42);
    const length = Math.min(5.2, Math.max(3.2, axis.length * 0.18));
    const depth = Math.max(2.8, spec.width * 0.34);
    if (!roofVolumeInsideRing(spec, ring, cx, cz, length + 0.16, depth + 0.16)) continue;
    pushOrientedBox(solid, cx, cz, axis.ux, axis.uz, length, depth, height - 1.38, height - 0.12, BRICK_DARK);
    pushOrientedBox(solid, cx, cz, axis.ux, axis.uz, length + 0.16, depth + 0.16, height - 0.14, height - 0.045, ROOF_DARK);
    roofVolumes += 1;
  }
  return { copingEdges, roofVolumes };
}

function addHouseTransitionReveals(
  solid: Sink,
  shell: GoochDillardMassingShell,
  height: number,
  pad: TerrainPad,
): number {
  const edgeByIndex = new Map(facadeEdges(shell.ring).map((edge) => [edge.index, edge]));
  let reveals = 0;
  for (const assignment of shell.assignments) {
    if (assignment.jointRevealEdgeIndex === undefined) continue;
    const edge = edgeByIndex.get(assignment.jointRevealEdgeIndex);
    if (!edge) continue;
    const along = -edge.length / 2 + JOINT_REVEAL_WIDTH_METERS / 2 + 0.035;
    // The wall plane behind this dark narrow line is continuous. Brick cheeks
    // project only enough to make the centreline read as a bounded shallow
    // recessed construction joint. Their wider face also carries the vertical
    // circulation/entry fin rhythm visible in the official tour exterior; it
    // is not a boolean cut, circulation slot, or detached-building separation.
    pushPanel(solid, edge, along, height / 2, JOINT_REVEAL_WIDTH_METERS, height - 1.05, 0.012, ENTRY_SHADOW, 0.46);
    const plinthBottom = -pad.skirtDepth + 0.12;
    const plinthTop = 0.66;
    if (plinthTop - plinthBottom > 0.35) {
      pushPanel(solid, edge, along, (plinthTop + plinthBottom) / 2, 0.16, plinthTop - plinthBottom, 0.034, BRICK_DARK, 0.56);
    }
    const cheekWidth = 0.72;
    for (const side of [-1, 1]) {
      pushFacadeBox(
        solid,
        edge,
        along + side * (JOINT_REVEAL_WIDTH_METERS / 2 + cheekWidth / 2),
        0.0,
        cheekWidth,
        JOINT_REVEAL_DEPTH_METERS,
        0.42,
        height - 0.48,
        BRICK_DARK,
      );
    }
    reveals += 1;
  }
  return reveals;
}

function addFoundationLedge(solid: Sink, edges: readonly FacadeEdge[]): void {
  for (const edge of edges) {
    if (edge.length < 5) continue;
    // A dark brick water-table wall plus a projecting stone-cap ledge makes
    // the masonry-to-ground transition legible where the terrain-stepped
    // plinth is exposed; the cap is deeper than the old symbolic line but uses
    // the same box primitive count.
    pushPanel(solid, edge, 0, 0.25, Math.max(1, edge.length - 0.18), 0.5, 0.018, BRICK_DARK, 0.76);
    pushProjectingLedge(solid, edge, 0, 0.66, Math.max(1, edge.length - 0.18), 0.24, 0.34, STONE);
  }
}

interface HouseBuildStats {
  windows: number;
  lightSills: number;
  punchedWindowLintels: number;
  commonRoomWindows: number;
  attachedBayFins: number;
  entrances: number;
  foundationSegments: number;
  copingEdges: number;
  roofVolumes: number;
  connectorVolumes: number;
  basementWindows: number;
  houseEndPilasters: number;
  courtyardAccessTerraces: number;
  terraceBrickFins: number;
  terraceRailingPosts: number;
  entryAprons: number;
  plantingBedSegments: number;
  foundationHedges: number;
  jointReveals: number;
  maxLocalY: number;
  minLocalY: number;
}

interface CourtyardGroundscapeStats {
  measuredPathOverlays: number;
  pathOverlayTriangles: number;
  pavedNodes: number;
  wornLawnPatches: number;
  seatEdges: number;
}

const COURTYARD_PATH_OVERLAYS = [
  { id: "w735006548", width: 3.25, edged: true },
  { id: "w735006550", width: 3.05, edged: true },
  { id: "w925524208", width: 3.05, edged: true },
  { id: "w449780440", width: 2.85, edged: true },
  { id: "w735006552", width: 3.0, edged: true },
  { id: "w449780444", width: 3.15, edged: true },
  { id: "w449780445", width: 2.75, edged: true },
  { id: "w735006555", width: 2.3, edged: false },
  { id: "w449780443", width: 2.25, edged: false },
  { id: "w449780446", width: 2.2, edged: false },
  { id: "w449780447", width: 2.2, edged: false },
  { id: "w765540079", width: 2.45, edged: false },
] as const;

const COURTYARD_PAVED_NODES = [
  [-1230.1, 652.2, 3.1],
  [-1261.7, 674.0, 3.0],
  [-1244.1, 717.7, 3.4],
  [-1186.6, 699.8, 2.8],
  [-1217.0, 654.1, 2.7],
] as const;

const MEASURED_WORN_LAWN_AREA_IDS = [
  "w449780449",
  "w449780782",
  "w449780784",
  "w735006551",
  "w735006553",
  "w735006554",
  "w735006556",
  "w765540086",
] as const;

function addEntryApron(solid: Sink, entrance: { edge: FacadeEdge; along: number } | undefined, terrain: TerrainSampler | undefined): number {
  if (!entrance || !terrain) return 0;
  const { edge, along } = entrance;
  const width = Math.min(4.9, Math.max(4.1, edge.length * 0.18));
  const [cx, cz] = facadePoint(edge, clampAlong(edge, along, width, 0.65), 1.42);
  pushTerrainPatch(solid, terrain, cx, cz, edge.tx, edge.tz, width, 2.35, GROUND_PATH_LIFT + 0.012, COURTYARD_PATH, 41 + edge.index, 2, 1);
  return 1;
}

function addFoundationPlanting(
  solid: Sink,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  terrain: TerrainSampler | undefined,
  seed: number,
): { bedSegments: number; hedges: number } {
  if (!entrance || !terrain || entrance.edge.length < 7) return { bedSegments: 0, hedges: 0 };
  const { edge } = entrance;
  const start = -edge.length / 2 + 0.72;
  const end = edge.length / 2 - 0.72;
  const clearStart = entrance.along - 3.15;
  const clearEnd = entrance.along + 3.15;
  const intervals: Array<[number, number]> = [];
  if (clearStart - start > 2.1) intervals.push([start, clearStart]);
  if (end - clearEnd > 2.1) intervals.push([clearEnd, end]);
  if (intervals.length === 0 && end - start > 2.1) intervals.push([start, end]);

  // Break the bed into short maintained runs with real gaps. One continuous
  // dark ribbon becomes a wedge-like stripe in oblique terrain views; bounded
  // mulched runs read as foundation planting instead of a pavement defect.
  const bedRuns: Array<[number, number]> = [];
  for (const [intervalStart, intervalEnd] of intervals) {
    let cursor = intervalStart;
    while (intervalEnd - cursor > 2.35) {
      const runEnd = Math.min(cursor + 5.8, intervalEnd);
      if (runEnd - cursor > 2.35) bedRuns.push([cursor, runEnd]);
      cursor = runEnd + 1.15;
    }
  }

  let bedSegments = 0;
  let hedges = 0;
  for (const [intervalStart, intervalEnd] of bedRuns) {
    const a = facadePoint(edge, intervalStart, 0.64);
    const b = facadePoint(edge, intervalEnd, 0.64);
    pushTerrainRibbon(solid, terrain, [a, b], 0.82, GROUND_PLANTING_LIFT + edge.index * 0.0015, PLANTING_SOIL, seed + bedSegments * 7, 2.35);
    bedSegments += 1;

    if (hedges < 1 && intervalEnd - intervalStart > 3.4) {
      const hedgeAlong = intervalStart + (intervalEnd - intervalStart) * 0.46;
      const [hx, hz] = facadePoint(edge, hedgeAlong, 0.7);
      const grade = terrain.sampleHeight(hx, hz);
      const length = Math.min(1.9, Math.max(1.2, (intervalEnd - intervalStart) * 0.34));
      // Low clipped hedge volumes are part of the maintained foundation bed,
      // not free-standing landscape clutter. They are sunk 3cm into the sampled
      // grade so sloped contact does not produce floating greenery.
      pushOrientedBox(solid, hx, hz, edge.tx, edge.tz, length, 0.5, grade - 0.03, grade + 0.42, GRASS_DARK);
      hedges += 1;
    }
  }
  return { bedSegments, hedges };
}

function addCourtyardGroundscape(world: WorldSnapshot, solid: Sink, terrain: TerrainSampler): CourtyardGroundscapeStats {
  let measuredPathOverlays = 0;
  let pathOverlayTriangles = 0;
  for (const [index, overlay] of COURTYARD_PATH_OVERLAYS.entries()) {
    const line = world.lines.find((candidate) => candidate.id === overlay.id);
    if (!line || line.points.length < 2) continue;
    measuredPathOverlays += 1;
    pathOverlayTriangles += pushTerrainRibbon(
      solid,
      terrain,
      line.points,
      overlay.width,
      GROUND_PATH_LIFT + (index % 4) * 0.0015,
      COURTYARD_PATH,
      101 + index * 17,
      // Cost-by-redesign: 3.4m terrain samples still follow the measured path
      // centreline and gentle courtyard terrain, while reserving triangles for
      // walking-scale house articulation rather than invisible subdivisions in
      // coplanar paving ribbons.
      3.4,
      overlay.edged ? COURTYARD_PATH_EDGE : undefined,
    );
  }

  let pavedNodes = 0;
  for (const [index, [x, z, radius]] of COURTYARD_PAVED_NODES.entries()) {
    pushTerrainNode(solid, terrain, x, z, radius, GROUND_PATH_LIFT + 0.011, COURTYARD_PATH, 211 + index * 11);
    pavedNodes += 1;
  }

  let wornLawnPatches = 0;
  for (const [areaIndex, areaId] of MEASURED_WORN_LAWN_AREA_IDS.entries()) {
    const area: WorldArea | undefined = world.areas.find((candidate) => candidate.id === areaId && candidate.kind === "grass");
    if (!area || area.outline.length < 3) continue;
    const axis = majorAxis(area.outline);
    if (axis.halfLength < 3 || axis.halfWidth < 1.6) continue;
    const patchCount = axis.halfLength > 15 ? 2 : 1;
    for (let patch = 0; patch < patchCount; patch += 1) {
      const centered = patch - (patchCount - 1) / 2;
      const offset = centered * Math.min(7.2, axis.halfLength * 0.46);
      const cx = axis.center[0] + axis.dirX * offset;
      const cz = axis.center[1] + axis.dirZ * offset;
      const width = Math.min(13.5, Math.max(4.2, axis.halfLength * (patchCount === 1 ? 0.64 : 0.43)));
      const depth = Math.min(7.2, Math.max(2.6, axis.halfWidth * 1.05));
      pushTerrainPatch(solid, terrain, cx, cz, axis.dirX, axis.dirZ, width, depth, GROUND_LAWN_LIFT, WORN_LAWN, 307 + areaIndex * 19 + patch * 5, 2, 2);
      wornLawnPatches += 1;
    }
  }

  // Seat-edge prototypes were rejected for this corrective lane: rigid level
  // prisms exposed dark triangular undersides on the steep courtyard terrain.
  // Keep the count explicit at zero rather than leaving floating or partially
  // buried furniture-like clutter in the proof views.
  const seatEdges = 0;

  return { measuredPathOverlays, pathOverlayTriangles, pavedNodes, wornLawnPatches, seatEdges };
}

function buildMass(
  localSolid: Sink,
  ring: readonly Vec2[],
  pad: TerrainPad,
  height: number,
  hex: number,
): void {
  pushExtrudedWalls(localSolid, ring, -pad.skirtDepth, height, hex);
}

function buildConnector(
  connector: ConnectorSpec,
  height: number,
  solid: Sink,
  glazing: Sink,
  terrain?: TerrainSampler,
): void {
  const ring = orientedRing(connector.a, connector.b, connector.width, 0.04);
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.4 };
  const local = createSink();
  const localGlazing = createSink();
  // The small north link is circulation/fabric rather than a tenth house. It is
  // deliberately lower than the four-floor residences, matching the published
  // map's secondary gray links while remaining well below the measured cap.
  const linkHeight = Math.min(6.35, height * 0.48);
  pushExtrudedWalls(local, ring, -pad.skirtDepth, linkHeight, BRICK);
  pushPolygonCap(local, ring, undefined, linkHeight - 0.3, ROOF_DARK);
  pushExtrudedWalls(local, ring, linkHeight - 0.56, linkHeight, BRICK_DARK, -0.032);
  const edges = facadeEdges(ring);
  for (const edge of edges) {
    pushFacadeBox(local, edge, 0, 0.015, Math.max(1, edge.length - 0.1), 0.24, linkHeight - 0.28, linkHeight - 0.02, CONCRETE);
    if (edge.length < 7) continue;
    for (let floor = 0; floor < 2; floor += 1) {
      const centerY = 1.75 + floor * 2.85;
      if (centerY + 0.7 > linkHeight - 0.55) continue;
      for (const side of [-0.5, 0.5]) pushSuiteWindow(local, localGlazing, edge, side * Math.min(2.1, edge.length * 0.22), centerY, 1.22, 1.22);
    }
  }
  appendSink(solid, local, pad.base);
  appendSink(glazing, localGlazing, pad.base);
}

function buildMeasuredShell(
  buildingHeight: number,
  shell: GoochDillardMassingShell,
  solid: Sink,
  glazing: Sink,
  terrain?: TerrainSampler,
): HouseBuildStats {
  const specs = GOOCH_DILLARD_HOUSE_SPECS.filter((spec) => spec.district === (shell.buildingId === "w44528276" ? "gooch" : "dillard"));
  const ring = shell.ring;
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const localSolid = createSink();
  const localGlazing = createSink();
  const height = buildingHeight;
  const allEdges = facadeEdges(ring);
  const edgeByIndex = new Map(allEdges.map((edge) => [edge.index, edge]));

  // One continuous masonry shell carries the measured aggregate footprint.
  // House articulation is layered onto this shell; no gap is subtracted from
  // the footprint at inferred house boundaries.
  buildMass(localSolid, ring, pad, height, BRICK);
  const roof = addMeasuredShellParapetAndRoof(localSolid, shell, specs, height);
  let foundationSegments = 0;
  if (terrain) {
    foundationSegments = pushTerrainConformingFoundation(localSolid, ring, terrain, pad, CONCRETE, {
      plinthHeight: 0.52,
      outset: 0.026,
      embedDepth: 0.42,
      minimumSegmentLength: 1.35,
    }).segments;
  }
  addFoundationLedge(localSolid, allEdges);
  const jointReveals = addHouseTransitionReveals(localSolid, shell, height, pad);

  let windows = 0;
  let lightSills = 0;
  let punchedWindowLintels = 0;
  let commonRoomWindows = 0;
  let attachedBayFins = 0;
  let basementWindows = 0;
  let entrances = 0;
  let courtyardAccessTerraces = 0;
  let terraceBrickFins = 0;
  let terraceRailingPosts = 0;
  let entryAprons = 0;
  let plantingBedSegments = 0;
  let foundationHedges = 0;

  for (const assignment of shell.assignments) {
    const spec = specs.find((candidate) => candidate.key === assignment.houseKey);
    if (!spec) continue;
    const assignedEdges = assignment.edgeIndexes.map((edgeIndex) => edgeByIndex.get(edgeIndex)).filter((edge): edge is FacadeEdge => edge !== undefined);
    const entrance = entranceFor(assignedEdges, spec);
    const rhythm = addWindowRhythm(localSolid, localGlazing, assignedEdges, height, entrance, pad, terrain);
    windows += rhythm.windows;
    lightSills += rhythm.lightSills;
    punchedWindowLintels += rhythm.lintels;
    commonRoomWindows += rhythm.commonRoomWindows;
    attachedBayFins += rhythm.bayFins;
    basementWindows += rhythm.basementWindows;
    if (decorateEntrance(localSolid, localGlazing, pad, entrance, terrain)) entrances += 1;
    const terrace = addCourtyardAccessTerrace(localSolid, pad, entrance, height);
    courtyardAccessTerraces += terrace.terraces;
    terraceBrickFins += terrace.brickFins;
    terraceRailingPosts += terrace.railingPosts;
    entryAprons += addEntryApron(solid, entrance, terrain);
    const planting = addFoundationPlanting(solid, entrance, terrain, 503 + spec.key.length * 11);
    plantingBedSegments += planting.bedSegments;
    foundationHedges += planting.hedges;
  }

  appendSink(solid, localSolid, pad.base);
  appendSink(glazing, localGlazing, pad.base);

  return {
    windows,
    lightSills,
    punchedWindowLintels,
    commonRoomWindows,
    attachedBayFins,
    entrances,
    foundationSegments,
    copingEdges: roof.copingEdges,
    roofVolumes: roof.roofVolumes,
    connectorVolumes: 0,
    basementWindows,
    houseEndPilasters: 0,
    courtyardAccessTerraces,
    terraceBrickFins,
    terraceRailingPosts,
    entryAprons,
    plantingBedSegments,
    foundationHedges,
    jointReveals,
    maxLocalY: pad.base + height,
    minLocalY: pad.base - pad.skirtDepth,
  };
}

export interface GoochDillardDistrictBuildInfo {
  consumedBuildingIds: readonly string[];
  houseCount: number;
}

export function buildGoochDillardDistrictLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): readonly string[] {
  const measuredBuildings = GOOCH_DILLARD_MEASURED_BUILDING_IDS
    .map((id) => world.buildings.find((building) => building.id === id))
    .filter((building): building is WorldBuilding => building !== undefined);
  if (measuredBuildings.length === 0) return [];

  const solid = createSink();
  const glazing = createSink();
  const height = Math.max(...measuredBuildings.map((building) => resolveBuildingHeight(building)), MEASURED_HEIGHT_FALLBACK);
  const massingModel = createGoochDillardMassingModel(world);
  const stats: HouseBuildStats[] = [];
  for (const shell of massingModel) {
    stats.push(buildMeasuredShell(height, shell, solid, glazing, terrain));
  }
  let connectorVolumes = 0;
  for (const key of GOOCH_DILLARD_HOUSE_SPECS.flatMap((spec) => spec.connectorKeys ?? [])) {
    const connector = CONNECTOR_SPECS.get(key);
    if (!connector) continue;
    buildConnector(connector, height, solid, glazing, terrain);
    connectorVolumes += 1;
  }
  const groundscape = terrain
    ? addCourtyardGroundscape(world, solid, terrain)
    : { measuredPathOverlays: 0, pathOverlayTriangles: 0, pavedNodes: 0, wornLawnPatches: 0, seatEdges: 0 };

  const consumed = measuredBuildings.map((building) => building.id);
  const goochCount = GOOCH_DILLARD_HOUSE_SPECS.filter((spec) => spec.district === "gooch").length;
  const dillardCount = GOOCH_DILLARD_HOUSE_SPECS.filter((spec) => spec.district === "dillard").length;
  const measuredCentroids = measuredBuildings.map((building) => polygonCentroid(building.footprint));
  finishFabricLandmark(
    group,
    "landmark-gooch-dillard-district",
    [0, 0],
    solid,
    glazing,
    materials,
    {
      detailedResidenceHalls: GOOCH_DILLARD_HOUSE_SPECS.length,
      publishedNineBuildingCount: HOUSE_COUNT,
      goochAttachedHouseIdentities: goochCount,
      dillardAttachedHouseIdentities: dillardCount,
      courtyardStructure: "four-attached-gooch-house-identities-in-chain-and-south-east-wing-plus-five-attached-dillard-identities-in-west-spine-and-south-wing",
      consumesBuildingFootprint: true,
      consumedBuildingIds: consumed.join(","),
      measuredFootprintCentroids: measuredCentroids.map((point) => point.map((value) => Number(value.toFixed(2))).join("/")).join(","),
      measuredHeightMeters: height,
      measuredHeightPolicy: "wall and parapet tops remain at the committed 13.5m height; roof planes and roof volumes sit below that cap",
      repetitivePunchedWindowOpenings: stats.reduce((sum, item) => sum + item.windows, 0),
      lightWindowSills: stats.reduce((sum, item) => sum + item.lightSills, 0),
      punchedWindowLintels: stats.reduce((sum, item) => sum + item.punchedWindowLintels, 0),
      groundFloorCommonRoomGlazingStrips: stats.reduce((sum, item) => sum + item.commonRoomWindows, 0),
      attachedResidentialBayFins: stats.reduce((sum, item) => sum + item.attachedBayFins, 0),
      exposedBasementWindows: stats.reduce((sum, item) => sum + item.basementWindows, 0),
      houseEndPilasters: stats.reduce((sum, item) => sum + item.houseEndPilasters, 0),
      courtyardAccessTerraces: stats.reduce((sum, item) => sum + item.courtyardAccessTerraces, 0),
      terraceBrickFins: stats.reduce((sum, item) => sum + item.terraceBrickFins, 0),
      terraceRailingPosts: stats.reduce((sum, item) => sum + item.terraceRailingPosts, 0),
      articulatedEntries: stats.reduce((sum, item) => sum + item.entrances, 0),
      recessedEntryDepthAndCanopies: true,
      pavedEntryAprons: stats.reduce((sum, item) => sum + item.entryAprons, 0),
      foundationPlantingBedSegments: stats.reduce((sum, item) => sum + item.plantingBedSegments, 0),
      clippedFoundationHedges: stats.reduce((sum, item) => sum + item.foundationHedges, 0),
      measuredCourtyardPathOverlays: groundscape.measuredPathOverlays,
      courtyardPathOverlayTriangles: groundscape.pathOverlayTriangles,
      pavedCourtyardNodes: groundscape.pavedNodes,
      wornOliveLawnPatches: groundscape.wornLawnPatches,
      groundedCourtyardSeatEdges: groundscape.seatEdges,
      lightTrimCopingEdges: stats.reduce((sum, item) => sum + item.copingEdges, 0),
      roofscapeVolumesBelowMeasuredCap: stats.reduce((sum, item) => sum + item.roofVolumes, 0),
      connectorVolumesNotCountedAsHouses: connectorVolumes,
      loweredConnectorLinksBelowMeasuredCap: connectorVolumes,
      connectorEvidence: "bounded inferred secondary circulation fabric: retained within its prior bounded extent, not counted as a tenth house, and excluded from primary measured-footprint coverage/outside accounting",
      terrainConformingFoundationSegments: stats.reduce((sum, item) => sum + item.foundationSegments, 0),
      measuredMassingShells: massingModel.length,
      measuredMassingCoverageRatios: massingModel.map((shell) => `${shell.buildingId}:${shell.primaryMassingCoverageRatio.toFixed(4)}`).join(","),
      measuredMassingOutsideRatios: massingModel.map((shell) => `${shell.buildingId}:${shell.primaryMassingOutsideRatio.toFixed(4)}`).join(","),
      measuredMassingRatioExclusions: "primary exact-ring shell only; the bounded inferred connector plus shallow coping/window/entry/terrace/foundation projections are excluded from outside-area accounting",
      attachedHouseArticulationWithoutFootprintGaps: true,
      houseTransitionJointReveals: stats.reduce((sum, item) => sum + item.jointReveals, 0),
      houseTransitionJointRevealPolicy: `bounded inferred shallow recessed reveals, ${JOINT_REVEAL_WIDTH_METERS}m wide and about ${JOINT_REVEAL_DEPTH_METERS}m deep visually; no physical circulation gap or detached-building separation`,
      highestRenderedLocalY: Math.max(...stats.map((item) => item.maxLocalY)),
      lowestRenderedLocalY: Math.min(...stats.map((item) => item.minLocalY)),
      houseSubdivisionEvidence: "derived/bounded inference: the two measured OSM ways aggregate attached houses; the nine-house split uses the published nine-building count, visible footprint joints, the official UVA Housing map read as four Gooch plus five Dillard volumes, and public aerial/exterior imagery",
      facadeEvidence: "derived/inferred: repetitive paired punched openings with reveal/sill/lintel hierarchy, red brick, pale flat coping/sills, deep entry portal frames/canopies, wide courtyard access balcony slabs/rails, full-height brick fins, and ground-floor common-room glazing bands come from the official UVA Housing exterior photograph and Tour & Talk video frames; exact individual sash proportions, balcony widths, fin widths, and portal depths remain bounded inference rather than surveyed dimensions",
      terrainEvidence: "measured: committed USGS 3DEP terrain lattice controls pads, foundations, stairs, and terrain contact; no terrain lattice is regraded by this landmark",
      courtyardEvidence: "published Grounds Plan structure plus measured footprint spacing and measured OSM footway/grass areas: building groups frame the interior courtyard and pedestrian-path network rather than forming one monolithic slab; wider warm wearing courses, bounded planting beds, entry aprons, and worn lawn panels are inferred residential-scale landscape construction rather than surveyed amenities",
    },
    GOOCH_DILLARD_EVIDENCE,
    "measured-osm-footprints-and-published-count-with-bounded-inferred-house-subdivision",
  );
  return consumed;
}
