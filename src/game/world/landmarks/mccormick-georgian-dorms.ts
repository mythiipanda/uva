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
const ROOF_OVERHANG_METERS = 0.24;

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
  groundY: number;
}

interface BuildingPlan {
  building: WorldBuilding;
  ring: Vec2[];
  edges: FacadeFrame[];
  sharedEdgeIndexes: Set<number>;
  pad: TerrainPad | TerrainPadFallback;
  measuredWallHeight: number;
  roofRise: number;
  roofPeakY: number;
  roofQuality: string;
  roofTriangles: number;
  entrances: EntrancePlacement[];
  windows: number;
  basementWindows: number;
}

interface CohortCounters {
  windows: number;
  basementWindows: number;
  entrances: number;
  sharedPartyWallEdges: number;
  foundationTriangles: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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
    const margin = Math.min(1.35, Math.max(0.65, best.edge.length * 0.22));
    const along = clamp(best.along, -best.edge.length / 2 + margin, best.edge.length / 2 - margin);
    placements.push({
      anchor,
      edge: best.edge,
      requestedAlong: best.along,
      along,
      clampedMeters: Math.abs(along - best.along),
      groundY: terrain?.sampleHeight(anchor.position[0], anchor.position[1]) ?? padBase,
    });
  }
  return placements;
}

function pushGeorgianSash(
  solid: Sink,
  glazing: Sink,
  edge: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  pushPanel(solid, edge, along, centerY, width + 0.3, height + 0.28, 0.045, TRIM_WHITE, 0.97);
  pushPanel(glazing, edge, along, centerY, width, height, 0.073, GLASS, 0.95);
  pushPanel(solid, edge, along, centerY, 0.052, height, 0.093, TRIM_WHITE, 1);
  for (const fraction of [-0.18, 0.18]) {
    pushPanel(solid, edge, along, centerY + height * fraction, width, 0.046, 0.096, TRIM_WHITE, 1);
  }
  pushPanel(solid, edge, along, centerY - height / 2 - 0.12, width + 0.36, 0.085, 0.086, STONE, 0.95);
}

function windowAlongs(edge: FacadeFrame, bayPitch: number): number[] {
  const margin = Math.min(1.25, Math.max(0.72, edge.length * 0.14));
  const usable = Math.max(0.4, edge.length - margin * 2);
  const count = Math.max(1, Math.floor(usable / bayPitch) + 1);
  if (count === 1) return [0];
  const out: number[] = [];
  for (let index = 0; index < count; index += 1) {
    out.push(-usable / 2 + (usable * index) / (count - 1));
  }
  return out;
}

function addWindowRhythm(solid: Sink, glazing: Sink, plan: BuildingPlan): void {
  const architecture = plan.building.architecture;
  const bayPitch = architecture?.bayPitch ?? 2.75;
  const width = architecture?.windowWidth ?? 0.84;
  const height = architecture?.windowHeight ?? 1.46;
  const mainRows = plan.measuredWallHeight >= 13 ? 4 : 3;
  for (const edge of plan.edges) {
    if (edge.length < 4.1 || plan.sharedEdgeIndexes.has(edge.index)) continue;
    const alongs = windowAlongs(edge, bayPitch);
    const entranceOnEdge = plan.entrances.filter((entrance) => entrance.edge.index === edge.index);
    for (const [bayIndex, along] of alongs.entries()) {
      const nearEntrance = entranceOnEdge.some((entrance) => Math.abs(entrance.along - along) < 1.42);
      if (edge.length > 7.2 && bayIndex % 2 === 0 && !nearEntrance) {
        pushGeorgianSash(solid, glazing, edge, along, plan.pad.base + 1.0, Math.max(0.68, width * 0.82), 0.64);
        plan.basementWindows += 1;
      }
      for (let row = 0; row < mainRows; row += 1) {
        if (row === 0 && nearEntrance) continue;
        const centerY = plan.pad.base + 2.3 + row * 3.05;
        if (centerY + height / 2 > plan.pad.base + plan.measuredWallHeight - 0.72) continue;
        pushGeorgianSash(solid, glazing, edge, along, centerY, width, height);
        plan.windows += 1;
      }
    }
  }
}

function addContinuousTrim(solid: Sink, plan: BuildingPlan): void {
  const eaveY = plan.pad.base + plan.measuredWallHeight;
  for (const edge of plan.edges) {
    if (edge.length < 1.25 || plan.sharedEdgeIndexes.has(edge.index)) continue;
    pushPanel(solid, edge, 0, eaveY - 0.42, edge.length + 0.04, 0.42, 0.044, TRIM_WHITE, 0.97);
    pushPanel(solid, edge, 0, eaveY - 0.09, edge.length + 0.06, 0.13, 0.056, COLUMN_WHITE, 0.98);
    pushPanel(solid, edge, 0, plan.pad.base + 0.91, edge.length + 0.03, 0.17, 0.052, STONE, 0.94);
    pushPanel(solid, edge, 0, plan.pad.base + 0.55, edge.length + 0.01, 0.5, 0.028, BRICK_SHADOW, 0.93);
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
    const threshold = entrance.groundY + 0.1;
    // Recess interior: dark planes essentially flush with the wall face read as the shadowed opening.
    pushPanel(glazing, edge, along, threshold + 1.18, 1.16, 2.16, 0.027, DOOR_DARK, 0.9);
    for (const jambOffset of [-0.68, 0.68]) {
      pushPanel(solid, edge, along + jambOffset, threshold + 1.24, 0.18, 2.36, 0.025, BRICK_SHADOW, 0.86);
    }
    pushPanel(solid, edge, along, threshold + 2.42, 1.5, 0.18, 0.025, BRICK_SHADOW, 0.86);
    pushPanel(glazing, edge, along, threshold + 2.62, 1.04, 0.4, 0.029, GLASS, 0.9);
    pushPanel(solid, edge, along, threshold + 1.18, 0.055, 2.16, 0.042, TRIM_WHITE, 1);
    // Projecting surround: pilaster boxes and entablature with real perpendicular reveal faces.
    for (const offset of [-0.88, 0.88]) {
      pushBoxFrame(solid, edge, along + offset, 0.018, 0.34, 0.3, threshold + 0.02, threshold + 2.88, COLUMN_WHITE);
    }
    pushBoxFrame(solid, edge, along, 0.018, 2.2, 0.3, threshold + 2.84, threshold + 3.04, COLUMN_WHITE);
    pushBoxFrame(solid, edge, along, 0.02, 2.36, 0.64, threshold + 2.95, threshold + 3.16, COLUMN_WHITE);
    pushBoxFrame(solid, edge, along, 0.0, 2.52, 0.74, threshold + 3.14, threshold + 3.28, TRIM_WHITE);
    for (const step of [0, 1, 2]) {
      const treadTop = threshold - step * 0.12;
      pushBoxFrame(
        solid,
        edge,
        along,
        0.02 + step * 0.34,
        2.16 + step * 0.22,
        0.4,
        treadTop - 0.16,
        treadTop,
        STONE,
      );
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
  const measuredWallHeight = MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id)?.heightMeters ?? building.height;
  const plan: BuildingPlan = {
    building,
    ring,
    edges,
    sharedEdgeIndexes,
    pad,
    measuredWallHeight,
    roofRise: 0,
    roofPeakY: pad.base + measuredWallHeight,
    roofQuality: "unbuilt",
    roofTriangles: 0,
    entrances: placeEntrances(MCCORMICK_GEORGIAN_DORM_ENTRANCES[building.id] ?? [], edges, sharedEdgeIndexes, pad.base, terrain),
    windows: 0,
    basementWindows: 0,
  };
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
    counters.basementWindows += plan.basementWindows;
    counters.entrances += plan.entrances.length;
  }

  const exactRoofs = plans.every((plan) => plan.roofQuality === "exact");
  const measuredEvidence = plans.every((plan) => MEASURED_BUILDING_HEIGHT_BY_ID.get(plan.building.id)?.confidence === 100);
  const terrainFit = Object.fromEntries(plans.map((plan) => [plan.building.id, {
    padBase: plan.pad.base,
    padMin: plan.pad.min,
    padMax: plan.pad.max,
    skirtDepth: Math.max(1.6, plan.pad.skirtDepth),
    wallTopY: plan.pad.base + plan.measuredWallHeight,
    measuredWallHeightMeters: plan.measuredWallHeight,
    modeledRoofPeakY: plan.roofPeakY,
    footprintVertices: plan.ring.length,
    roofQuality: plan.roofQuality,
    roofTriangles: plan.roofTriangles,
    windows: plan.windows,
    basementWindows: plan.basementWindows,
    entranceCount: plan.entrances.length,
    entranceClampMeters: plan.entrances.map((entrance) => Number(entrance.clampedMeters.toFixed(3))),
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
      kentDabneySharedPartyWallEdges: counters.sharedPartyWallEdges / 2,
      georgianRevivalDormitoryRhythm: true,
      redBrickMassing: true,
      paintedWhiteTrimAndEaves: true,
      repetitivePunchedSashWindows: counters.windows,
      raisedBasementWindows: counters.basementWindows,
      restrainedOsmEntranceEmphasis: counters.entrances,
      recessedEntranceMasonryDepth: true,
      gableRakeTrimBoards: true,
      pitchedSlateRoofscape: true,
      exactStraightSkeletonRoofs: exactRoofs,
      terrainFollowingFoundations: terrain !== undefined,
      measuredHeightEvidence: measuredEvidence,
      unsupportedDormersAndChimneysOmitted: true,
    },
    [
      "OpenStreetMap ways 338429403, 44528132, and 44528094 — measured Kent House, Dabney House, and Hancock House dormitory footprints, dormitory/residential identities, brick material tags, gabled roof tags, and preserved entrance-node positions",
      "in-repo measured building height evidence — confidence-100 measured cohort values used as wall-height envelopes: Kent 10.8 m, Dabney 11.2 m, Hancock 14.1 m; measured q98 peaks bound but do not invent additional roof detail",
      "data/evidence/facade-entrance/mccormick-georgian-dorm.v1.json — bounded facade/entrance evidence pack preserving exact OSM entrance anchors and deliberately omitting unsupported exact bay counts, portico dimensions, shutters, dormers, downspouts, lettering, and rear microdetail",
      "University of Virginia Library, Architecture After Jefferson — McCormick Road Dormitories and Munford Hall, 1946-1951, and The McCormick Road Dormitories Quadrangle, 1949: Eggers and Higgins paired-courtyard dormitory group with restrained Georgian Revival character",
      "University of Virginia Housing & Residence Life, McCormick Road Hall-Style page — current house names and exterior photographs corroborating red brick walls, repetitive light-trimmed punched windows, light eave/gable trim, dark pitched roofs, and restrained entrance surrounds",
    ],
    {
      evidenceQuality: "measured-osm-footprints-and-heights-plus-official-qualitative-dormitory-evidence; facade-rhythm-derived-not-dimensioned",
      provenance: {
        measured: "OSM way footprints, OSM entrance-node positions, brick/dormitory/gabled-roof tags, confidence-100 in-repo measured wall-height evidence, and measured terrain pads",
        derived: "per-building facade-edge orientation, shared Kent/Dabney party-wall suppression, roof skeletons, entrance edge assignment, floor-row count from measured wall height, terrain skirt depth, and cohort-scale street-edge continuity",
        inferred: "repetitive multi-floor punched sash rhythm, raised-basement window cue, restrained recessed-entrance surround/canopy language with projecting pilaster/entablature depth, pale eave/gable rake trim and water-table lines, and simplified gable-end cues from the OSM gabled-roof tag and official qualitative exterior evidence",
        authoredDesign: "low-poly sash muntins, entrance canopy/stoop geometry, trim projections, material color modulation, roof eave overhang, and the exact simplified spacing of bays within each measured facade segment",
        uncertainty: [
          "official evidence supports the repetitive punched-window character qualitatively but does not measure exact bay pitch, window size, muntin count, or floor count; the prior manual facade metadata supplies only a bounded stylized pitch/size starting point",
          "entrance nodes are preserved as exact plan anchors, but several sit at footprint corners/vertices in OSM; entrance surrounds are centered on the nearest production facade edge with documented clamping rather than wrapped around corners",
          "the measured evidence is used as a wall-height envelope; complex-footprint roof rise remains capped by the repository roof solver, so exact ridge/valley geometry and the measured q98 peak are not claimed as measured reconstruction",
          "the exact mixture of gabled and hipped roof returns is uncertain on these bent footprints; vertical end cues communicate the OSM gabled-roof evidence while the straight skeleton resolves valleys conservatively",
          "Hancock's OSM two-level tag conflicts with its measured tall roof envelope, so visible floor rows are inferred from the measured height rather than copied from the unreliable level tag",
          "no unsupported chimneys, dormers, shutters, downspouts, lettering, rear service microdetail, or exact portico joinery are introduced",
        ],
        terrainFit,
      },
      includeTriangleBudget: true,
    },
  );
}
