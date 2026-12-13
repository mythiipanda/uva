import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Vec2, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import {
  ATMOSPHERE_UNIFORMS,
  ATMOSPHERIC_FOG_UNIFORM_DECLARATIONS,
  bindAtmosphericFogUniforms,
  createAtmosphericFogChunk,
  type WorldMaterials,
} from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, type GeometrySink } from "../../render/merge";
import type { TerrainSampler } from "../terrain-sampler";
import { pushFlatRibbon, pushWallStrip } from "../ribbons";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "../lawn";
import { buildLawnSection, colonnadeColumnPositions, colonnadeStripEdgesAt, colonnadeTerraceStairRectangles, LAWN_COLONNADE_COLUMN_SPACING_METERS, sampleLongitudinalCenterline, terraceSegmentElevations, type ColonnadeColumnPosition, type ColonnadeStripSideModel, type LawnSection } from "../lawn-section";
import {
  pushOrientedBox,
  pushPrism,
} from "./classical";
import { appendGeometrySink, pushAcademicalRailLattice, pushSingleSidedVerticalPanel, verticalPanelNormalSign } from "./academical-order";
import { emitSerpentineWalls } from "./serpentine-walls";
import { collectMeasuredStairRuns, type MeasuredStairRun } from "../steps";
import { createColonnadeContactTexture, LAWN_COLONNADE_CONTACT_MODEL } from "./lawn-colonnade-contact";
import { LAWN_RANGE_DOOR_EVIDENCE_ENTRIES, LAWN_RANGE_DOOR_TOTAL_CENSUS, lawnRangeDoorMassingPlaneForBuilding, type LawnRangeDoorMassingPlane } from "../lawn-range-evidence";

export { wallIsCentralSerpentine } from "./serpentine-walls";

// CF-003 proves diagonal brick units and visible joints/wear, not exact paint
// values. These warm tan/brown mineral tones are an inferred finish correction:
// the joint stays subordinate and darker than the paver without becoming the
// prior near-black contour line in covered shade.
const BRICK_PAVER_DARK = 0x967355;
const BRICK_PAVER_LIGHT = 0xc89b70;
const HERRINGBONE_MORTAR = 0x695444;
const HERRINGBONE_BORDER_DARK = 0x967350;
const HERRINGBONE_BORDER_LIGHT = 0xbe9169;
// Direct 2010 walking-scale evidence shows pale paneled student-room door
// leaves. The exact modern paint schedule is not measured, so these high-albedo
// warm off-white leaf/casing values are an inference limited to the painted
// joinery; they keep the pale joinery legible inside the covered-walk shade
// without moving the surface plane or changing global lighting.
const STUDENT_DOOR_PAINT = 0xf0e9d8;
const STUDENT_DOOR_CASING_PAINT = 0xf7f2e6;
// Painted six-panel joinery remains in the same warm off-white family as the
// leaf. The panel fields are only a restrained plaster/wood shadow step darker;
// the prior near-black continuous graphic strips are deliberately absent.
const STUDENT_DOOR_JOINERY_PAINT = 0xf5edde;
const STUDENT_DOOR_PANEL_FIELD = 0xcfc3ae;
const COLONNADE_CEILING_PLASTER = 0xe4ddcf;

export const LAWN_COLONNADE_HERRINGBONE_MODEL = {
  evidence: "Measured visual fact: evidence-pack CF-003 East Lawn colonnade photograph shows herringbone brick pavers; exact brick unit dimensions and wear are not measured.",
  floorWidthMeters: 2.72,
  tileLengthMeters: 1.44,
  brickLengthMeters: 0.225,
  brickWidthMeters: 0.095,
  borderWidthMeters: 0.22,
  mortarWidthMeters: 0.012,
  construction: "one replacement floor-ribbon mesh/material using exact physical-meter procedural brick ownership and a cropped CC0 photographic brick-detail atlas for albedo grain, normal, roughness, and bounded AO; no overlay polygons or coplanar joint geometry",
} as const;

function hexBytes(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function fraction(value: number): number {
  return value - Math.floor(value);
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** Small exact-integer lattice hash shared by the TypeScript scanner and the
 * injected paver branch. Multiplicative bitwise noise is deliberately avoided
 * so the WebGL arithmetic remains deterministic without sin/cos or a texture
 * noise sheet. */
export function paverLatticeHash(a: number, b: number): number {
  const ai = positiveModulo(Math.floor(a), 1024);
  const bi = positiveModulo(Math.floor(b), 1024);
  return positiveModulo(ai * 37 + bi * 91 + positiveModulo(ai + bi, 17) * 13, 101) / 100;
}

function mixHexChannel(darkHex: number, lightHex: number, tone: number, shift: number): [number, number, number] {
  const dark = hexBytes(darkHex);
  const light = hexBytes(lightHex);
  return [
    (dark[0] + (light[0] - dark[0]) * tone) * shift,
    (dark[1] + (light[1] - dark[1]) * tone) * shift,
    (dark[2] + (light[2] - dark[2]) * tone) * shift,
  ];
}

export interface HerringbonePaverSample {
  zone: "border" | "interior";
  material: "brick" | "mortar";
  orientation: "border" | "rising" | "falling" | "mortar";
  brickU: number;
  brickV: number;
  color: [number, number, number];
}

/** Procedural herringbone twin in physical meters. `xMeters` is lateral
 * distance from the measured front edge, `yMeters` is longitudinal Lawn
 * chainage, and `stripWidthMeters` is the local measured strip width. The
 * 0.225 x 0.095 m unit remains an inferred standard brick-paver scale: CF-003
 * proves the bond and narrow dark joints but not exact unit dimensions. */
export function herringbonePaverSample(xMeters: number, yMeters: number, stripWidthMeters: number = LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters): HerringbonePaverSample {
  const model = LAWN_COLONNADE_HERRINGBONE_MODEL;
  const width = Math.max(0.01, stripWidthMeters);
  const border = Math.min(model.borderWidthMeters, width * 0.5);
  const mortar = model.mortarWidthMeters;
  const joint = hexBytes(HERRINGBONE_MORTAR);

  if (xMeters < border || xMeters > width - border) {
    const jointAcross = fraction(yMeters / model.brickLengthMeters) * model.brickLengthMeters < mortar;
    const jointEdge = Math.min(xMeters, width - xMeters) < mortar * 0.7;
    if (jointAcross || jointEdge) {
      return { zone: "border", material: "mortar", orientation: "mortar", brickU: 0, brickV: Math.floor(yMeters / model.brickLengthMeters), color: joint };
    }
    const brickV = Math.floor(yMeters / model.brickLengthMeters);
    const side = xMeters < border ? 0 : 1;
    const tone = 0.22 + paverLatticeHash(brickV, side + 19) * 0.56;
    return {
      zone: "border",
      material: "brick",
      orientation: "border",
      brickU: side,
      brickV,
      color: mixHexChannel(HERRINGBONE_BORDER_DARK, HERRINGBONE_BORDER_LIGHT, tone, 0.985),
    };
  }

  // Alternating diagonal rectangular bonds. Starting the field at the inner
  // border arris keeps the physical phase stable as measured strip width varies;
  // the far edge is a naturally cut partial unit rather than a mirrored seam.
  const interiorX = xMeters - border;
  const diagonalScale = Math.SQRT1_2;
  const a = (interiorX + yMeters) * diagonalScale;
  const b = (interiorX - yMeters) * diagonalScale;
  const blockA = Math.floor(a / model.brickLengthMeters);
  const blockB = Math.floor(b / model.brickLengthMeters);
  const swap = positiveModulo(blockA + blockB, 2) === 1;
  const u = swap ? b : a;
  const v = swap ? a : b;
  const fu = fraction(u / model.brickWidthMeters) * model.brickWidthMeters;
  const fv = fraction(v / model.brickLengthMeters) * model.brickLengthMeters;
  const brickU = Math.floor(u / model.brickWidthMeters);
  const brickV = Math.floor(v / model.brickLengthMeters);
  if (fu < mortar || fv < mortar) {
    return { zone: "interior", material: "mortar", orientation: "mortar", brickU, brickV, color: joint };
  }

  // Restrained unit-to-unit mineral variation plus a few percent of broad
  // center/edge tonal unevenness. This is deliberately not high-frequency
  // speckle, grunge, stains, or bitmap noise.
  const tone = 0.18 + paverLatticeHash(brickU, brickV) * 0.64;
  const across = Math.max(0, Math.min(1, (fu - mortar) / Math.max(1e-6, model.brickWidthMeters - mortar)));
  const along = Math.max(0, Math.min(1, (fv - mortar) / Math.max(1e-6, model.brickLengthMeters - mortar)));
  const center = (1 - Math.abs(across * 2 - 1)) * (1 - Math.abs(along * 2 - 1));
  const shade = 0.965 + center * 0.035;
  return {
    zone: "interior",
    material: "brick",
    orientation: swap ? "falling" : "rising",
    brickU,
    brickV,
    color: mixHexChannel(BRICK_PAVER_DARK, BRICK_PAVER_LIGHT, tone, shade),
  };
}

export function herringbonePaverPixel(xMeters: number, yMeters: number, stripWidthMeters: number = LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters): [number, number, number] {
  return herringbonePaverSample(xMeters, yMeters, stripWidthMeters).color;
}

function pushUpTriangleIndices(indices: number[], positions: readonly number[], a: number, b: number, c: number): void {
  const ax = positions[a * 3]!;
  const az = positions[a * 3 + 2]!;
  const bx = positions[b * 3]!;
  const bz = positions[b * 3 + 2]!;
  const cx = positions[c * 3]!;
  const cz = positions[c * 3 + 2]!;
  const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  if (crossY >= 0) indices.push(a, b, c);
  else indices.push(a, c, b);
}

export function colonnadeStripSimplifiedPanelTimes(model: ColonnadeStripSideModel): number[] {
  const stations = model.stations;
  if (stations.length < 2) return [model.minT, model.maxT];
  const times = [stations[0]!.t];
  let start = 0;
  while (start < stations.length - 1) {
    let end = start + 1;
    for (let candidate = start + 2; candidate < stations.length; candidate += 1) {
      if (stations[candidate]!.t - stations[start]!.t > 24) break;
      const a = stations[start]!;
      const b = stations[candidate]!;
      let linear = true;
      for (let middle = start + 1; middle < candidate; middle += 1) {
        const m = stations[middle]!;
        const f = (m.t - a.t) / Math.max(1e-6, b.t - a.t);
        const front = a.frontL + (b.frontL - a.frontL) * f;
        const rear = a.rearL + (b.rearL - a.rearL) * f;
        // Five millimetres is deliberately tighter than the 50 mm measured-edge
        // gate; simplification is a cost optimization, not an edge redesign.
        if (Math.abs(m.frontL - front) > 0.005 || Math.abs(m.rearL - rear) > 0.005) {
          linear = false;
          break;
        }
      }
      if (!linear) break;
      end = candidate;
    }
    times.push(stations[end]!.t);
    start = end;
  }
  if (times[times.length - 1] !== model.maxT) times.push(model.maxT);
  return times;
}

interface AxisPlanPoint {
  t: number;
  l: number;
}

function signedPlanArea(points: readonly AxisPlanPoint[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a.t * b.l - b.t * a.l;
  }
  return area / 2;
}

function clipPlanPolygonConvex(subject: readonly AxisPlanPoint[], clip: readonly AxisPlanPoint[]): AxisPlanPoint[] {
  if (subject.length < 3 || clip.length < 3) return [];
  let output = [...subject];
  const orientation = signedPlanArea(clip) >= 0 ? 1 : -1;
  for (let edgeIndex = 0; edgeIndex < clip.length; edgeIndex += 1) {
    const a = clip[edgeIndex]!;
    const b = clip[(edgeIndex + 1) % clip.length]!;
    const input = output;
    output = [];
    if (input.length === 0) break;
    const cross = (point: AxisPlanPoint): number => (b.t - a.t) * (point.l - a.l) - (b.l - a.l) * (point.t - a.t);
    const inside = (point: AxisPlanPoint): boolean => cross(point) * orientation >= -1e-9;
    const intersection = (start: AxisPlanPoint, end: AxisPlanPoint): AxisPlanPoint => {
      const startCross = cross(start);
      const endCross = cross(end);
      const denominator = startCross - endCross;
      const fraction = Math.abs(denominator) < 1e-12 ? 0 : startCross / denominator;
      return {
        t: start.t + (end.t - start.t) * fraction,
        l: start.l + (end.l - start.l) * fraction,
      };
    };
    let previous = input[input.length - 1]!;
    let previousInside = inside(previous);
    for (const current of input) {
      const currentInside = inside(current);
      if (currentInside) {
        if (!previousInside) output.push(intersection(previous, current));
        output.push(current);
      } else if (previousInside) {
        output.push(intersection(previous, current));
      }
      previous = current;
      previousInside = currentInside;
    }
  }
  return output;
}

function clipPlanHalfplane(subject: readonly AxisPlanPoint[], a: AxisPlanPoint, b: AxisPlanPoint, keepSign: number): AxisPlanPoint[] {
  const output: AxisPlanPoint[] = [];
  if (subject.length === 0) return output;
  const cross = (point: AxisPlanPoint): number => (b.t - a.t) * (point.l - a.l) - (b.l - a.l) * (point.t - a.t);
  const inside = (point: AxisPlanPoint): boolean => cross(point) * keepSign >= -1e-9;
  const intersection = (start: AxisPlanPoint, end: AxisPlanPoint): AxisPlanPoint => {
    const startCross = cross(start);
    const endCross = cross(end);
    const denominator = startCross - endCross;
    const fraction = Math.abs(denominator) < 1e-12 ? 0 : startCross / denominator;
    return {
      t: start.t + (end.t - start.t) * fraction,
      l: start.l + (end.l - start.l) * fraction,
    };
  };
  let previous = subject[subject.length - 1]!;
  let previousInside = inside(previous);
  for (const current of subject) {
    const currentInside = inside(current);
    if (currentInside) {
      if (!previousInside) output.push(intersection(previous, current));
      output.push(current);
    } else if (previousInside) {
      output.push(intersection(previous, current));
    }
    previous = current;
    previousInside = currentInside;
  }
  return output;
}

/** Exact planar difference of a convex subject piece and one convex stair
 * ownership polygon. The complement is partitioned edge-by-edge as disjoint
 * outside-halfplane regions, avoiding duplicate coplanar brick fragments. */
function subtractConvexPlanObstacle(subject: readonly AxisPlanPoint[], obstacle: readonly AxisPlanPoint[]): AxisPlanPoint[][] {
  if (subject.length < 3 || obstacle.length < 3) return [[...subject]];
  const orientation = signedPlanArea(obstacle) >= 0 ? 1 : -1;
  const pieces: AxisPlanPoint[][] = [];
  for (let edgeIndex = 0; edgeIndex < obstacle.length; edgeIndex += 1) {
    const a = obstacle[edgeIndex]!;
    const b = obstacle[(edgeIndex + 1) % obstacle.length]!;
    let region = clipPlanHalfplane(subject, a, b, -orientation);
    for (let prior = 0; prior < edgeIndex && region.length >= 3; prior += 1) {
      const pa = obstacle[prior]!;
      const pb = obstacle[(prior + 1) % obstacle.length]!;
      region = clipPlanHalfplane(region, pa, pb, orientation);
    }
    if (region.length >= 3 && Math.abs(signedPlanArea(region)) > 1e-5) pieces.push(region);
  }
  return pieces;
}

function planBounds(points: readonly AxisPlanPoint[]): { minT: number; maxT: number; minL: number; maxL: number } {
  return {
    minT: Math.min(...points.map((point) => point.t)),
    maxT: Math.max(...points.map((point) => point.t)),
    minL: Math.min(...points.map((point) => point.l)),
    maxL: Math.max(...points.map((point) => point.l)),
  };
}

function planBoundsOverlap(a: { minT: number; maxT: number; minL: number; maxL: number }, b: { minT: number; maxT: number; minL: number; maxL: number }): boolean {
  return a.maxT >= b.minT && a.minT <= b.maxT && a.maxL >= b.minL && a.minL <= b.maxL;
}

interface StairPlanObstacle {
  ring: AxisPlanPoint[];
  bounds: ReturnType<typeof planBounds>;
}

function stairPlanObstacles(
  world: WorldSnapshot,
  section: LawnSection,
  model: ColonnadeStripSideModel,
  terrain: TerrainSampler | undefined,
): StairPlanObstacle[] {
  const stripBounds = planBounds([
    { t: model.minT, l: Math.min(...model.stations.map((station) => Math.min(station.frontL, station.rearL))) },
    { t: model.maxT, l: Math.max(...model.stations.map((station) => Math.max(station.frontL, station.rearL))) },
  ]);
  const obstacles: StairPlanObstacle[] = [];
  const appendWorldRing = (points: readonly Vec2[]): void => {
    if (points.length < 3) return;
    const ring = points.map(([x, z]) => {
      const coord = axisCoords(section.axis, x, z);
      return { t: coord.t, l: coord.l };
    });
    const bounds = planBounds(ring);
    if (planBoundsOverlap(bounds, stripBounds)) obstacles.push({ ring, bounds });
  };
  if (terrain) {
    const runs: MeasuredStairRun[] = collectMeasuredStairRuns(world, terrain).runs;
    for (const run of runs) {
      for (const cell of run.supportCells) appendWorldRing(cell.points);
      for (const piece of run.rampPieces) appendWorldRing(piece.points);
    }
  }
  // The authored terrace throat treads are collision-owning stair construction
  // in this same landmark. Reserve their exact axis-aligned rectangles rather
  // than forcing the continuous brick datum through the stair volume.
  for (const rectangle of colonnadeTerraceStairRectangles(section)) {
    const ring = [
      { t: rectangle.minT, l: rectangle.minL },
      { t: rectangle.maxT, l: rectangle.minL },
      { t: rectangle.maxT, l: rectangle.maxL },
      { t: rectangle.minT, l: rectangle.maxL },
    ];
    const bounds = planBounds(ring);
    if (planBoundsOverlap(bounds, stripBounds)) obstacles.push({ ring, bounds });
  }
  return obstacles;
}

function axisTriangulationVertices(
  originX: number,
  originZ: number,
  cellSize: number,
  gx: number,
  gz: number,
): Array<[number, number]> {
  const x0 = originX + gx * cellSize;
  const z0 = originZ + gz * cellSize;
  const x1 = x0 + cellSize;
  const z1 = z0 + cellSize;
  return [
    [x0, z0], [x1, z0], [x0, z1],
    [x1, z1], [x0, z1], [x1, z0],
  ];
}

/** Dense conformal covered-strip slab anchored to the measured service-roof
 * edges. The mesh is clipped from the same anti-diagonal 2 m heightfield
 * triangulation that the authoritative terrain sampler interpolates. Because
 * every clipped vertex remains coplanar with its source terrain triangle, the
 * brick top is terrain+105 mm throughout each triangle rather than only at
 * sparse ribbon vertices. */
function buildColonnadePavingGeometry(
  world: WorldSnapshot,
  section: LawnSection,
  model: ColonnadeStripSideModel,
  terrain: TerrainSampler | undefined,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const paverData: number[] = [];
  const indices: number[] = [];
  const appendVertex = (point: AxisPlanPoint): number => {
    const [x, z] = axisPoint(section.axis, point.t, point.l);
    const edges = colonnadeStripEdgesAt(model, point.t);
    const signedWidth = edges ? edges.rearL - edges.frontL : 0;
    const fraction = edges && Math.abs(signedWidth) > 1e-6 ? (point.l - edges.frontL) / signedWidth : 0.5;
    const stripWidth = edges ? Math.abs(signedWidth) : LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters;
    // Physical-unit paver data. `uv` remains a bounded repeating texture
    // coordinate in meter-scaled tile units for the legacy DataTexture/bump
    // path, while the shader reads exact lateral meters, Lawn chainage, and
    // local measured width from this one small custom attribute.
    const lateralMeters = fraction * stripWidth;
    positions.push(x, 0.105 + (terrain?.sampleHeight(x, z) ?? 0), z);
    normals.push(0, 1, 0);
    colors.push(1, 1, 1);
    uvs.push(lateralMeters / LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters, point.t / LAWN_COLONNADE_HERRINGBONE_MODEL.tileLengthMeters);
    paverData.push(lateralMeters, point.t, stripWidth);
    return positions.length / 3 - 1;
  };
  const stairObstacles = stairPlanObstacles(world, section, model, terrain);
  const appendClippedPiece = (piece: readonly AxisPlanPoint[]): void => {
    if (piece.length < 3 || Math.abs(signedPlanArea(piece)) < 1e-5) return;
    let pieces = [[...piece]];
    let bounds = planBounds(piece);
    for (const obstacle of stairObstacles) {
      if (!planBoundsOverlap(bounds, obstacle.bounds)) continue;
      const next: AxisPlanPoint[][] = [];
      for (const current of pieces) {
        if (!planBoundsOverlap(planBounds(current), obstacle.bounds)) {
          next.push(current);
          continue;
        }
        next.push(...subtractConvexPlanObstacle(current, obstacle.ring));
      }
      pieces = next;
      if (pieces.length === 0) return;
      bounds = planBounds(pieces.flat());
    }
    for (const ownedPiece of pieces) {
      if (ownedPiece.length < 3 || Math.abs(signedPlanArea(ownedPiece)) < 1e-5) continue;
      const remapped = ownedPiece.map(appendVertex);
      for (let vertex = 1; vertex + 1 < remapped.length; vertex += 1) {
        pushUpTriangleIndices(indices, positions, remapped[0]!, remapped[vertex]!, remapped[vertex + 1]!);
      }
    }
  };

  const inner = terrain?.terrain?.inner;
  if (inner && inner.cellSize > 0) {
    // Collinearity-simplified strip panels preserve measured edge breakpoints
    // within 5 mm while keeping each clipping quadrilateral compact and nearly convex.
    const panelTimes = colonnadeStripSimplifiedPanelTimes(model);
    const panels: Array<{ ring: AxisPlanPoint[]; minT: number; maxT: number; minL: number; maxL: number }> = [];
    for (let index = 0; index < panelTimes.length - 1; index += 1) {
      const t0 = panelTimes[index]!;
      const t1 = panelTimes[index + 1]!;
      const e0 = colonnadeStripEdgesAt(model, t0);
      const e1 = colonnadeStripEdgesAt(model, t1);
      if (!e0 || !e1) continue;
      const ring = [
        { t: t0, l: e0.frontL },
        { t: t1, l: e1.frontL },
        { t: t1, l: e1.rearL },
        { t: t0, l: e0.rearL },
      ];
      panels.push({
        ring,
        minT: Math.min(t0, t1),
        maxT: Math.max(t0, t1),
        minL: Math.min(e0.frontL, e1.frontL, e0.rearL, e1.rearL),
        maxL: Math.max(e0.frontL, e1.frontL, e0.rearL, e1.rearL),
      });
    }
    let minCellGX = Infinity;
    let maxCellGX = -Infinity;
    let minCellGZ = Infinity;
    let maxCellGZ = -Infinity;
    for (const panel of panels) {
      const corners = [
        axisPoint(section.axis, panel.minT, panel.minL),
        axisPoint(section.axis, panel.minT, panel.maxL),
        axisPoint(section.axis, panel.maxT, panel.minL),
        axisPoint(section.axis, panel.maxT, panel.maxL),
      ];
      for (const [x, z] of corners) {
        minCellGX = Math.min(minCellGX, Math.floor((x - inner.originX) / inner.cellSize));
        maxCellGX = Math.max(maxCellGX, Math.floor((x - inner.originX) / inner.cellSize));
        minCellGZ = Math.min(minCellGZ, Math.floor((z - inner.originZ) / inner.cellSize));
        maxCellGZ = Math.max(maxCellGZ, Math.floor((z - inner.originZ) / inner.cellSize));
      }
    }
    minCellGX = Math.max(0, minCellGX - 1);
    minCellGZ = Math.max(0, minCellGZ - 1);
    maxCellGX = Math.min(inner.cols - 2, maxCellGX + 1);
    maxCellGZ = Math.min(inner.rows - 2, maxCellGZ + 1);
    for (let gz = minCellGZ; gz <= maxCellGZ; gz += 1) {
      for (let gx = minCellGX; gx <= maxCellGX; gx += 1) {
        const vertices = axisTriangulationVertices(inner.originX, inner.originZ, inner.cellSize, gx, gz);
        for (let triangle = 0; triangle < 2; triangle += 1) {
          const subject = vertices.slice(triangle * 3, triangle * 3 + 3).map(([x, z]) => {
            const coord = axisCoords(section.axis, x, z);
            return { t: coord.t, l: coord.l };
          });
          const triMinT = Math.min(...subject.map((point) => point.t));
          const triMaxT = Math.max(...subject.map((point) => point.t));
          const triMinL = Math.min(...subject.map((point) => point.l));
          const triMaxL = Math.max(...subject.map((point) => point.l));
          for (const panel of panels) {
            if (triMaxT < panel.minT - 1e-7 || triMinT > panel.maxT + 1e-7 || triMaxL < panel.minL - 1e-7 || triMinL > panel.maxL + 1e-7) continue;
            appendClippedPiece(clipPlanPolygonConvex(subject, panel.ring));
          }
        }
      }
    }
  } else {
    // Terrain-less test fixtures do not have a measured lattice to conform to;
    // retain one coarse but valid strip quad rather than dropping the architectural floor.
    const first = colonnadeStripEdgesAt(model, model.minT);
    const last = colonnadeStripEdgesAt(model, model.maxT);
    if (first && last) appendClippedPiece([
      { t: model.minT, l: first.frontL },
      { t: model.maxT, l: last.frontL },
      { t: model.maxT, l: last.rearL },
      { t: model.minT, l: first.rearL },
    ]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("paverData", new THREE.Float32BufferAttribute(paverData, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

const PAVER_SHADER_CONSTANTS = {
  brickLength: LAWN_COLONNADE_HERRINGBONE_MODEL.brickLengthMeters.toFixed(6),
  brickWidth: LAWN_COLONNADE_HERRINGBONE_MODEL.brickWidthMeters.toFixed(6),
  borderWidth: LAWN_COLONNADE_HERRINGBONE_MODEL.borderWidthMeters.toFixed(6),
  mortarWidth: LAWN_COLONNADE_HERRINGBONE_MODEL.mortarWidthMeters.toFixed(6),
  diagonalScale: Math.SQRT1_2.toFixed(8),
} as const;

const COLONNADE_PAVER_FRAGMENT_FUNCTIONS = /* glsl */ `
varying vec3 vUvaPaverData;
varying vec3 vUvaPaverWorldPosition;
varying vec3 vUvaPaverWorldNormal;
uniform sampler2D uvaPaverPackedAtlas;
uniform sampler2D uvaPaverContactTable;
uniform float uvaPaverTextureActive;
${ATMOSPHERIC_FOG_UNIFORM_DECLARATIONS}
uniform vec3 uvaSunTint;
uniform vec3 uvaShadeTint;
uniform vec3 uvaBounceTint;
uniform float uvaGoldenAmount;
uniform float uvaWarmLightAmount;
uniform float uvaNightAmount;
uniform vec2 uvaPaverAxisOrigin;
uniform vec2 uvaPaverAxisDirection;

float uvaPaverPositiveModulo(float value, float divisor) {
  return mod(mod(value, divisor) + divisor, divisor);
}

float uvaPaverLatticeHash(float a, float b) {
  float ai = uvaPaverPositiveModulo(floor(a), 1024.0);
  float bi = uvaPaverPositiveModulo(floor(b), 1024.0);
  return uvaPaverPositiveModulo(ai * 37.0 + bi * 91.0 + uvaPaverPositiveModulo(ai + bi, 17.0) * 13.0, 101.0) / 100.0;
}

float uvaPaverJointCoverage(float position, float width, float period, float pitch) {
  float footprint = max(pitch, 0.0001);
  float halfPixel = footprint * 0.5;
  float intervalStart = position - halfPixel;
  float intervalEnd = position + halfPixel;
  float covered = max(0.0, min(intervalEnd, width) - max(intervalStart, 0.0));
  covered += max(0.0, min(intervalEnd, period + width) - max(intervalStart, period));
  return clamp(covered / footprint, 0.0, 1.0);
}

vec3 uvaPaverDecodeSrgb(vec3 encoded) {
  vec3 low = encoded / 12.92;
  vec3 high = pow((encoded + 0.055) / 1.055, vec3(2.4));
  return mix(low, high, step(vec3(0.04045), encoded));
}

/** Exact physical brick ownership inherited from the procedural model. The
 * photographic atlas supplies only inside-brick mineral detail; this function
 * still owns joints, borders, dimensions, orientation, and anti-aliased joint
 * coverage so bitmap seams cannot redefine the measured herringbone bond. */
void uvaPaverComputeSurface(vec3 data, out vec4 info, out vec2 brickIndex, out vec2 lengthDirection, out vec2 acrossDirection) {
  float xMeters = data.x;
  float yMeters = data.y;
  float width = max(data.z, 0.01);
  float border = min(${PAVER_SHADER_CONSTANTS.borderWidth}, width * 0.5);
  float mortar = ${PAVER_SHADER_CONSTANTS.mortarWidth};
  float jointCoverage;
  float across;
  float along;
  float brickU;
  float brickV;
  bool borderUnit = xMeters < border || xMeters > width - border;
  vec2 chainageDirection = normalize(uvaPaverAxisDirection);
  vec2 lateralDirection = vec2(-chainageDirection.y, chainageDirection.x);
  if (borderUnit) {
    float side = xMeters < border ? 0.0 : 1.0;
    float edgePosition = min(xMeters, width - xMeters);
    float acrossPosition = fract(yMeters / ${PAVER_SHADER_CONSTANTS.brickLength}) * ${PAVER_SHADER_CONSTANTS.brickLength};
    jointCoverage = max(
      uvaPaverJointCoverage(acrossPosition, mortar, ${PAVER_SHADER_CONSTANTS.brickLength}, fwidth(yMeters)),
      uvaPaverJointCoverage(edgePosition, mortar * 0.7, 1000.0, fwidth(xMeters))
    );
    brickU = side;
    brickV = floor(yMeters / ${PAVER_SHADER_CONSTANTS.brickLength});
    across = clamp(edgePosition / max(border, 0.000001), 0.0, 1.0);
    along = acrossPosition / ${PAVER_SHADER_CONSTANTS.brickLength};
    lengthDirection = chainageDirection;
    acrossDirection = lateralDirection * (side < 0.5 ? 1.0 : -1.0);
  } else {
    float interiorX = xMeters - border;
    float a = (interiorX + yMeters) * ${PAVER_SHADER_CONSTANTS.diagonalScale};
    float b = (interiorX - yMeters) * ${PAVER_SHADER_CONSTANTS.diagonalScale};
    float blockA = floor(a / ${PAVER_SHADER_CONSTANTS.brickLength});
    float blockB = floor(b / ${PAVER_SHADER_CONSTANTS.brickLength});
    float swap = uvaPaverPositiveModulo(blockA + blockB, 2.0);
    float u = swap > 0.5 ? b : a;
    float v = swap > 0.5 ? a : b;
    float fu = fract(u / ${PAVER_SHADER_CONSTANTS.brickWidth}) * ${PAVER_SHADER_CONSTANTS.brickWidth};
    float fv = fract(v / ${PAVER_SHADER_CONSTANTS.brickLength}) * ${PAVER_SHADER_CONSTANTS.brickLength};
    brickU = floor(u / ${PAVER_SHADER_CONSTANTS.brickWidth});
    brickV = floor(v / ${PAVER_SHADER_CONSTANTS.brickLength});
    jointCoverage = max(
      uvaPaverJointCoverage(fu, mortar, ${PAVER_SHADER_CONSTANTS.brickWidth}, fwidth(u)),
      uvaPaverJointCoverage(fv, mortar, ${PAVER_SHADER_CONSTANTS.brickLength}, fwidth(v))
    );
    across = clamp((fu - mortar) / max(0.000001, ${PAVER_SHADER_CONSTANTS.brickWidth} - mortar), 0.0, 1.0);
    along = clamp((fv - mortar) / max(0.000001, ${PAVER_SHADER_CONSTANTS.brickLength} - mortar), 0.0, 1.0);
    vec2 diagonalA = normalize(lateralDirection + chainageDirection);
    vec2 diagonalB = normalize(lateralDirection - chainageDirection);
    lengthDirection = swap > 0.5 ? diagonalA : diagonalB;
    acrossDirection = swap > 0.5 ? diagonalB : diagonalA;
  }
  float variant = floor(uvaPaverPositiveModulo(brickU * 5.0 + brickV * 11.0 + (borderUnit ? 3.0 : 0.0), 16.0));
  info = vec4(jointCoverage, across, along, variant);
  brickIndex = vec2(brickU, brickV);
}

/** Exact floor-only geometric contact visibility. Paver ownership supplies
 * lateral meters, chainage, and measured strip width; the tiny generated table
 * supplies only whether the exact 1.92 m column lattice slot survived pavilion
 * interruption filtering plus that generated column center. This is indirect
 * sky/ambient occlusion only: albedo and direct sunlight are deliberately not
 * multiplied here. */
float uvaPaverContactOcclusion(vec3 data, vec3 worldPosition) {
  vec2 chainageDirection = normalize(uvaPaverAxisDirection);
  vec2 lawnLateralDirection = vec2(chainageDirection.y, -chainageDirection.x);
  vec2 relative = worldPosition.xz - uvaPaverAxisOrigin;
  float signedLawnL = dot(relative, lawnLateralDirection);
  int row = signedLawnL >= 0.0 ? 1 : 0;
  float latticePosition = (data.y - 12.0) / 1.92;
  float latticeIndexFloat = floor(latticePosition + 0.5);
  if (latticeIndexFloat < 0.0 || latticeIndexFloat > 127.0) return 0.0;
  vec4 column = texelFetch(uvaPaverContactTable, ivec2(int(latticeIndexFloat), row), 0);

  float wallDistance = data.z - data.x;
  // The wall term is a soft decimetre band whose plateau starts just outside
  // the exact seam. The seam itself is usually occluded by the zero-thickness
  // wall face; making 0.12-0.35 m the strongest visible range avoids a flat
  // contour stripe while still grounding the wall.
  float rearWallShape = smoothstep(0.02, 0.12, wallDistance) * (1.0 - smoothstep(0.35, 0.70, wallDistance));
  float columnFootShape = 0.0;
  float columnRadial = 1000.0;
  if (column.x > 0.5) {
    vec2 columnDelta = vec2(data.y - column.z, data.x - column.y);
    columnRadial = length(columnDelta);
    columnFootShape = 1.0 - smoothstep(0.21, 0.62, columnRadial);
  }

  // Footprint fades are anisotropic and term-local. A down-corridor glancing
  // view can have a large chainage footprint while still resolving the lateral
  // wall gradient perfectly; using the maximum paver footprint for both terms
  // would incorrectly erase rear-wall contact in exactly those hero views.
  float wallPixelFade = 1.0 - smoothstep(0.16, 0.42, fwidth(wallDistance));
  float columnPixelFade = 1.0 - smoothstep(0.16, 0.42, fwidth(columnRadial));
  float cameraDistance = length(worldPosition - cameraPosition);
  float distanceFade = 1.0 - smoothstep(45.0, 120.0, cameraDistance);
  float rearWall = 0.22 * rearWallShape * wallPixelFade;
  float columnFoot = 0.18 * columnFootShape * columnPixelFade;
  return min(0.30, rearWall + columnFoot) * distanceFade;
}

vec2 uvaPaverAtlasUv(vec4 info) {
  float variant = info.w;
  vec2 cell = vec2(mod(variant, 4.0), floor(variant / 4.0));
  // Stay inside the clean extracted interior. This inset is also the gutter
  // policy: adjacent atlas cells are unrelated, so neither bilinear sampling
  // nor useful mip levels may pull a neighboring brick into this brick.
  vec2 local = mix(vec2(0.075), vec2(0.925), vec2(info.z, info.y));
  return (cell + local) * 0.25;
}

`;

/** R1 photographic-brick proof material. The original Lambert procedural
 * branch is intentionally not ported: measured brick ownership remains, but
 * albedo/roughness/AO/normal microstructure now come from a cropped CC0
 * photogrammetry atlas. The lighting adaptation below is local to this one
 * Standard material: it tints real direct/indirect transport with the scene's
 * time-of-day uniforms and adds the measured covered-walk diffuse floor fill,
 * while leaving specular transport and the global renderer architecture alone. */
function applyColonnadePaverLighting(material: THREE.MeshStandardMaterial, axis: LawnAxis, contactTexture: THREE.DataTexture): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uvaPaverPackedAtlas = { value: material.userData.uvaPaverPackedAtlas };
    shader.uniforms.uvaPaverContactTable = { value: contactTexture };
    shader.uniforms.uvaPaverTextureActive = material.userData.uvaPaverTextureActiveUniform;
    bindAtmosphericFogUniforms(shader.uniforms);
    shader.uniforms.uvaSunTint = ATMOSPHERE_UNIFORMS.sunTint;
    shader.uniforms.uvaShadeTint = ATMOSPHERE_UNIFORMS.shadeTint;
    shader.uniforms.uvaBounceTint = ATMOSPHERE_UNIFORMS.bounceTint;
    shader.uniforms.uvaGoldenAmount = ATMOSPHERE_UNIFORMS.goldenAmount;
    shader.uniforms.uvaWarmLightAmount = ATMOSPHERE_UNIFORMS.warmLightAmount;
    shader.uniforms.uvaNightAmount = ATMOSPHERE_UNIFORMS.nightAmount;
    shader.uniforms.uvaPaverAxisOrigin = { value: new THREE.Vector2(axis.ox, axis.oz) };
    shader.uniforms.uvaPaverAxisDirection = { value: new THREE.Vector2(axis.dx, axis.dz) };
    shader.vertexShader = shader.vertexShader
      .replace("#define STANDARD", "#define STANDARD\nattribute vec3 paverData;\nvarying vec3 vUvaPaverData;\nvarying vec3 vUvaPaverWorldPosition;\nvarying vec3 vUvaPaverWorldNormal;")
      .replace(
        "#include <defaultnormal_vertex>",
        `#include <defaultnormal_vertex>
        {
          vec3 uvaPaverObjectNormal = objectNormal;
          vUvaPaverWorldNormal = normalize(mat3(modelMatrix) * uvaPaverObjectNormal);
        }`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vUvaPaverData = paverData;
        vUvaPaverWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#define STANDARD", `#define STANDARD\n${COLONNADE_PAVER_FRAGMENT_FUNCTIONS}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec2 uvaPaverLengthDirection;
        vec2 uvaPaverAcrossDirection;
        vec2 uvaPaverBrickIndex;
        vec4 uvaPaverInfo;
        uvaPaverComputeSurface(vUvaPaverData, uvaPaverInfo, uvaPaverBrickIndex, uvaPaverLengthDirection, uvaPaverAcrossDirection);
        vec2 uvaPaverDetailUv = uvaPaverAtlasUv(uvaPaverInfo);
        vec4 uvaPaverColorSample = texture2D(uvaPaverPackedAtlas, vec2(uvaPaverDetailUv.x * 0.5, uvaPaverDetailUv.y));
        vec3 uvaPaverPhoto = uvaPaverDecodeSrgb(uvaPaverColorSample.rgb);
        vec4 uvaPaverNormalAoSample = texture2D(uvaPaverPackedAtlas, vec2(0.5 + uvaPaverDetailUv.x * 0.5, uvaPaverDetailUv.y));
        float uvaPaverPhotoLum = max(dot(uvaPaverPhoto, vec3(0.2126, 0.7152, 0.0722)), 0.025);
        vec3 uvaPaverPhotoChroma = uvaPaverPhoto / uvaPaverPhotoLum;
        float uvaPaverTone = 0.18 + uvaPaverLatticeHash(uvaPaverBrickIndex.x, uvaPaverBrickIndex.y) * 0.64;
        vec3 uvaPaverBrickDark = vec3(0.304987, 0.171441, 0.090842);
        vec3 uvaPaverBrickLight = vec3(0.577580, 0.327778, 0.162029);
        vec3 uvaPaverUnitAlbedo = mix(uvaPaverBrickDark, uvaPaverBrickLight, uvaPaverTone);
        float uvaPaverUnitLum = dot(uvaPaverUnitAlbedo, vec3(0.2126, 0.7152, 0.0722));
        uvaPaverUnitAlbedo = mix(vec3(uvaPaverUnitLum), uvaPaverUnitAlbedo, 0.95);
        // Photogrammetry contributes luminance grain and restrained chromatic
        // mineral variation, while the UVA-owned palette prevents moss, purple
        // outdoor units, or salmon source hue from overriding the colonnade.
        vec3 uvaPaverPhotographicBrick = uvaPaverUnitAlbedo * (0.98 + (uvaPaverPhotoLum - 0.23) * 1.45) * mix(vec3(1.0), uvaPaverPhotoChroma, 0.05);
        float uvaPaverCenter = (1.0 - abs(uvaPaverInfo.y * 2.0 - 1.0)) * (1.0 - abs(uvaPaverInfo.z * 2.0 - 1.0));
        vec3 uvaPaverProceduralBrick = uvaPaverUnitAlbedo * (0.965 + uvaPaverCenter * 0.035);
        vec3 uvaPaverBrick = mix(uvaPaverProceduralBrick, uvaPaverPhotographicBrick, uvaPaverTextureActive);
        vec3 uvaPaverMortar = vec3(0.141263, 0.088656, 0.057805) * mix(1.0, 0.88 + uvaPaverPhotoLum * 0.2, uvaPaverTextureActive);
        diffuseColor.rgb = mix(uvaPaverBrick, uvaPaverMortar, uvaPaverInfo.x);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = mix(0.86, clamp(0.58 + uvaPaverColorSample.a * 0.34 + uvaPaverInfo.x * 0.06, 0.62, 0.96), uvaPaverTextureActive);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `{
          vec3 uvaPaverTangentNormal = uvaPaverNormalAoSample.xyz * 2.0 - 1.0;
          uvaPaverTangentNormal.xy *= (1.0 - uvaPaverInfo.x) * 0.36 * uvaPaverTextureActive;
          vec3 uvaPaverWorldUp = normalize(vUvaPaverWorldNormal);
          vec3 uvaPaverLength3 = normalize(vec3(uvaPaverLengthDirection.x, 0.0, uvaPaverLengthDirection.y));
          vec3 uvaPaverAcross3 = normalize(cross(uvaPaverWorldUp, uvaPaverLength3));
          vec3 uvaPaverPerturbedWorld = normalize(
            uvaPaverWorldUp * max(0.35, uvaPaverTangentNormal.z) +
            uvaPaverLength3 * uvaPaverTangentNormal.x +
            uvaPaverAcross3 * uvaPaverTangentNormal.y
          );
          normal = normalize((viewMatrix * vec4(uvaPaverPerturbedWorld, 0.0)).xyz);
        }`,
      )
      .replace(
        "#include <aomap_fragment>",
        `float uvaPaverAmbientOcclusion = mix(0.78, 1.0, uvaPaverNormalAoSample.a);
        uvaPaverAmbientOcclusion *= 1.0 - uvaPaverInfo.x * 0.16;
        reflectedLight.indirectDiffuse *= mix(1.0, uvaPaverAmbientOcclusion, 0.42 * uvaPaverTextureActive);`,
      )
      .replace(
        "vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;",
        `vec3 uvaPaverWorldNormal = normalize(vUvaPaverWorldNormal);
        vec3 uvaPaverIndirectTint = mix(uvaBounceTint, uvaShadeTint, clamp(uvaPaverWorldNormal.y * 0.5 + 0.5, 0.0, 1.0));
        uvaPaverIndirectTint = mix(vec3(1.0), uvaPaverIndirectTint, 0.34 + uvaNightAmount * 0.12);
        vec3 uvaPaverDirectTint = mix(vec3(1.0), uvaSunTint, 0.18 + uvaGoldenAmount * 0.2);
        vec3 uvaPaverDirect = reflectedLight.directDiffuse * uvaPaverDirectTint * (1.02 + uvaGoldenAmount * 0.08);
        vec3 uvaPaverIndirect = reflectedLight.indirectDiffuse * uvaPaverIndirectTint;
        vec3 uvaPaverAlbedo = max(diffuseColor.rgb, vec3(0.0));
        float uvaPaverAlbedoLum = max(dot(uvaPaverAlbedo, vec3(0.2126, 0.7152, 0.0722)), 0.045);
        float uvaPaverDirectInputLum = dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722));
        float uvaPaverFullyShaded = 1.0 - smoothstep(0.012, 0.085, uvaPaverDirectInputLum);
        float uvaPaverShadeDaylight = 1.0 - uvaNightAmount * 0.82;
        uvaPaverIndirect *= 1.0 + uvaPaverFullyShaded * 0.34 * (0.24 + uvaGoldenAmount * 0.05) * uvaPaverShadeDaylight;
        vec3 uvaPaverAlbedoLift = mix(uvaPaverAlbedo, sqrt(uvaPaverAlbedo), 0.32);
        uvaPaverIndirect += uvaPaverAlbedoLift * uvaPaverIndirectTint * uvaPaverFullyShaded * 0.04 * uvaPaverShadeDaylight;
        // Measured covered-walk floor fill, reduced to the floor orientation
        // only. Deep strip remains dimmer than the open edge but never collapses
        // to the black response of an unmodified exterior PBR material.
        vec2 uvaPaverShaderAxisDirection = normalize(uvaPaverAxisDirection);
        vec2 uvaPaverLateralDirection = vec2(-uvaPaverShaderAxisDirection.y, uvaPaverShaderAxisDirection.x);
        vec2 uvaPaverRelative = vUvaPaverWorldPosition.xz - uvaPaverAxisOrigin;
        float uvaPaverAbsL = abs(dot(uvaPaverRelative, uvaPaverLateralDirection));
        float uvaPaverDepth = clamp(uvaPaverAbsL - 29.45, 0.0, 3.0);
        float uvaPaverOpenEdge = 1.0 - smoothstep(0.15, 2.65, uvaPaverDepth);
        float uvaPaverCoveredFill = mix(0.37, 0.51, uvaPaverOpenEdge) * uvaPaverFullyShaded * uvaPaverShadeDaylight;
        vec3 uvaPaverCoveredTint = mix(mix(vec3(1.0), uvaShadeTint, 0.46), uvaBounceTint * 1.25, 0.2);
        uvaPaverIndirect += uvaPaverAlbedo * uvaPaverCoveredTint * uvaPaverCoveredFill;
        float uvaPaverContactOcclusionAmount = uvaPaverContactOcclusion(vUvaPaverData, vUvaPaverWorldPosition);
        uvaPaverIndirect *= 1.0 - uvaPaverContactOcclusionAmount;
        vec3 outgoingLight = uvaPaverDirect + uvaPaverIndirect + totalSpecular + totalEmissiveRadiance;`,
      )
      .replace("#include <fog_fragment>", createAtmosphericFogChunk("vUvaPaverWorldPosition"));
  };
  material.customProgramCacheKey = () => "uva-r1brick1-standard-photographic-paver-v1-r2contact-v1-r4atm1-aerial";
  material.userData.uvaColonnadePaverScale = "physical-meters-photographic-atlas-v1";
}

let sharedPaverPackedAtlas: THREE.Texture | null = null;
let sharedPaverTextureLoadPromise: Promise<"active" | "fallback"> | null = null;
let sharedPaverTextureStatus: "unstarted" | "loading" | "active" | "fallback" = "unstarted";
const sharedPaverTextureActiveUniform = { value: 0 };

export function colonnadePaverTextureStatus(): "unstarted" | "loading" | "active" | "fallback" {
  return sharedPaverTextureStatus;
}

function updatePaverTextureActiveUniforms(): void {
  sharedPaverTextureActiveUniform.value = sharedPaverTextureStatus === "active" ? 1 : 0;
}

function configurePaverAtlasTexture(texture: THREE.Texture, name: string, colorSpace: THREE.ColorSpace): void {
  texture.name = name;
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
}

function nodePaverTexturePlaceholder(name: string): THREE.Texture {
  const placeholder = new THREE.Texture();
  placeholder.name = `${name}-node-placeholder`;
  return placeholder;
}

/** Start the packed atlas decode and expose one atomic readiness promise.
 * Texture objects are assigned synchronously inside the loader callbacks'
 * creation path, so world construction can reference them while GameEngine
 * awaits actual browser decode before mounting the world. */
export function preloadColonnadePaverTextures(): Promise<"active" | "fallback"> {
  if (!("window" in globalThis)) return Promise.resolve("fallback");
  if (sharedPaverTextureLoadPromise) return sharedPaverTextureLoadPromise;
  sharedPaverTextureStatus = "loading";
  updatePaverTextureActiveUniforms();
  const loader = new THREE.TextureLoader();
  const loadOne = (path: string, name: string, colorSpace: THREE.ColorSpace, assign: (texture: THREE.Texture) => void): Promise<void> => new Promise((resolve, reject) => {
    const texture = loader.load(
      path,
      () => {
        const image = texture.image as { decode?: () => Promise<void> } | undefined;
        if (image && typeof image.decode === "function") image.decode().then(() => resolve(), () => resolve());
        else resolve();
      },
      undefined,
      () => reject(new Error(`Unable to load ${path}`)),
    );
    configurePaverAtlasTexture(texture, name, colorSpace);
    assign(texture);
  });
  const decodeAll = loadOne("/assets/textures/paving/pavingstones114/brick-packed-atlas.webp", "pavingstones114-brick-packed-atlas", THREE.NoColorSpace, (texture) => {
    sharedPaverPackedAtlas = texture;
  });
  const boundedDecode = Promise.race([
    decodeAll.then(() => "active" as const),
    new Promise<"fallback">((resolve) => globalThis.setTimeout(() => resolve("fallback"), 2500)),
  ]);
  sharedPaverTextureLoadPromise = boundedDecode.then((status) => {
    sharedPaverTextureStatus = status;
    updatePaverTextureActiveUniforms();
    return status;
  }).catch(() => {
    sharedPaverTextureStatus = "fallback";
    updatePaverTextureActiveUniforms();
    return "fallback" as const;
  });
  return sharedPaverTextureLoadPromise;
}

function colonnadePaverPackedAtlasTexture(): THREE.Texture {
  if (!sharedPaverPackedAtlas) {
    if ("window" in globalThis) void preloadColonnadePaverTextures();
    if (!sharedPaverPackedAtlas) sharedPaverPackedAtlas = nodePaverTexturePlaceholder("pavingstones114-brick-packed-atlas");
  }
  return sharedPaverPackedAtlas;
}

function buildColonnadePavingMesh(world: WorldSnapshot, section: LawnSection, terrain: TerrainSampler | undefined): THREE.Mesh | null {
  const geometries = ([-1, 1] as const)
    .map((side) => section.colonnadeStrips[side])
    .filter((model): model is ColonnadeStripSideModel => Boolean(model))
    .map((model) => buildColonnadePavingGeometry(world, section, model, terrain));
  if (geometries.length === 0) return null;
  const geometry = geometries.length === 1 ? geometries[0]! : mergeGeometries(geometries, false);
  if (geometries.length > 1) for (const part of geometries) part.dispose();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.86,
  });
  material.name = "lawn-colonnade-herringbone-material";
  // Start image decode at material construction rather than first shader
  // compile. In the browser module preload below normally starts even earlier;
  // these same texture objects are then reused by the program uniforms.
  material.userData.uvaPaverPackedAtlas = colonnadePaverPackedAtlasTexture();
  sharedPaverTextureActiveUniform.value = sharedPaverTextureStatus === "active" ? 1 : 0;
  material.userData.uvaPaverTextureActiveUniform = sharedPaverTextureActiveUniform;
  const contactTexture = createColonnadeContactTexture(section);
  material.userData.uvaPaverContactTable = contactTexture;
  material.userData.uvaPaverContactProof = {
    tableWidth: LAWN_COLONNADE_CONTACT_MODEL.tableWidth,
    tableRows: LAWN_COLONNADE_CONTACT_MODEL.tableRows,
    gpuBytes: LAWN_COLONNADE_CONTACT_MODEL.tableWidth * LAWN_COLONNADE_CONTACT_MODEL.tableRows * 4 * 4,
    rearWallCap: LAWN_COLONNADE_CONTACT_MODEL.rearWallCap,
    columnFootCap: LAWN_COLONNADE_CONTACT_MODEL.columnFootCap,
    combinedCap: LAWN_COLONNADE_CONTACT_MODEL.combinedCap,
  };
  applyColonnadePaverLighting(material, section.axis, contactTexture);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "lawn-colonnade-herringbone-floors";
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

export const LAWN_COLONNADE_RHYTHM_MODEL = {
  source: "OSM covered-footway centerlines w267801594/w267801599 plus HABS VA,2-CHAR,1B measured plan/elevation: student rooms are documented 13 ft wide and the drawn colonnade-center spacing scales to roughly 6.3 ft (1.92 m), about two columns per room bay",
  structuralColumnSpacingMeters: LAWN_COLONNADE_COLUMN_SPACING_METERS,
  orderHeightMeters: 3.02,
  fasciaProjectionMeters: 0.48,
  openingRevealDepthMeters: 0.091,
  columnBaseHeightMeters: 0.26,
  inference: "Column spacing is a low-poly reading of the repetitive HABS plan rhythm, not a claim of HABS-exact spacing. Generic student-room columns terminate at pavilion fronts rather than duplicating the documented pavilion portico orders. Reveal depths are walking-scale construction derivations rather than surveyed jamb dimensions.",
} as const;

/** Restrained connector-column termination construction visible in
 * walking-scale Lawn colonnade photographs. The molded foot and capital casing
 * are bounded low-poly silhouette inference, not surveyed millwork. */
export const LAWN_COLONNADE_ORDER_MODEL = {
  baseBottomRadiusMeters: 0.235,
  shaftBottomRadiusMeters: 0.185,
  shaftTopYMeters: 2.56,
  shaftTopRadiusMeters: 0.158,
  capitalTopYMeters: 2.81,
  capitalTopRadiusMeters: 0.205,
  capitalSides: 8,
  netAddedTrianglesPerColumn: 8,
  construction: "the existing base prism is reprofiled into a projecting molded foot, the shaft stops at a neck, one capless smooth eight-sided capital casing bears into the continuous beam, and the redundant hidden square abacus is removed",
} as const;

/** Repetitive painted timber joist construction visible in walking-scale
 * photographs of the Lawn covered ways. Exact millwork dimensions are not
 * surveyed; the cross-section is bounded low-poly construction inference, while
 * the repetitive transverse solid-member system is direct photographic evidence. */
export const LAWN_COLONNADE_JOIST_MODEL = {
  evidence: "2010/2007 walking-scale Lawn colonnade photographs independently show repeated solid transverse ceiling joists bearing into rear-wall and outer longitudinal support construction",
  columnCenterlineOffsetMeters: 1.05,
  contiguousBaySpacingMeters: LAWN_COLONNADE_COLUMN_SPACING_METERS,
  contiguousBaySpacingToleranceMeters: 0.03,
  intermediateJoistsPerContiguousBay: 3,
  outerBearingOffsetMeters: 1.17,
  rearBearingOffsetMeters: 1.18,
  widthMeters: 2.35,
  longitudinalBeamWidthMeters: 0.26,
  longitudinalBeamBottomYMeters: 2.8,
  longitudinalBeamTopYMeters: 3.02,
  axialThicknessMeters: 0.08,
  bottomYMeters: 2.82,
  embeddedTopYMeters: 3.03,
  ceilingUndersideYMeters: 3.0,
  trianglesPerJoist: 6,
  construction: "solid transverse joists spanning from the continuous column-line beam to the rear wall plate; underside and two longitudinal side faces are emitted while embedded top/end faces are omitted",
  inference: "Joist thickness/drop and the exact bearing embedment are bounded inference rather than measured millwork.",
} as const;

export interface LawnColonnadeJoistPlacement {
  side: 1 | -1;
  station: "column" | "intermediate";
  columnIndex: number;
  bayIndex: number;
  intermediateIndex: number;
  t: number;
  centerlineL: number;
  x: number;
  z: number;
}

/** Deterministic joist stations. Column stations are retained at every existing
 * column, while exactly three intermediate stations subdivide only contiguous
 * 1.92 m column bays. Large pavilion/interruption gaps are deliberately not
 * bridged by connector joists. */
export function colonnadeJoistPlacements(
  axis: LawnAxis,
  run: { side: 1 | -1; columns: readonly ColonnadeColumnPosition[] },
): LawnColonnadeJoistPlacement[] {
  const model = LAWN_COLONNADE_JOIST_MODEL;
  const placements: LawnColonnadeJoistPlacement[] = [];
  const columnCenterlineL = (spot: ColonnadeColumnPosition): number => spot.l + run.side * model.columnCenterlineOffsetMeters;
  const pushPlacement = (
    station: LawnColonnadeJoistPlacement["station"],
    columnIndex: number,
    bayIndex: number,
    intermediateIndex: number,
    t: number,
    centerlineL: number,
  ): void => {
    const [x, z] = axisPoint(axis, t, centerlineL);
    placements.push({ side: run.side, station, columnIndex, bayIndex, intermediateIndex, t, centerlineL, x, z });
  };

  run.columns.forEach((spot, columnIndex) => {
    pushPlacement("column", columnIndex, -1, -1, spot.t, columnCenterlineL(spot));
  });
  for (let bayIndex = 0; bayIndex < run.columns.length - 1; bayIndex += 1) {
    const a = run.columns[bayIndex]!;
    const b = run.columns[bayIndex + 1]!;
    const spacing = b.t - a.t;
    if (Math.abs(spacing - model.contiguousBaySpacingMeters) > model.contiguousBaySpacingToleranceMeters) continue;
    const centerlineA = columnCenterlineL(a);
    const centerlineB = columnCenterlineL(b);
    for (let intermediateIndex = 0; intermediateIndex < model.intermediateJoistsPerContiguousBay; intermediateIndex += 1) {
      const fractionOfBay = (intermediateIndex + 1) / (model.intermediateJoistsPerContiguousBay + 1);
      pushPlacement(
        "intermediate",
        bayIndex,
        bayIndex,
        intermediateIndex,
        a.t + spacing * fractionOfBay,
        centerlineA + (centerlineB - centerlineA) * fractionOfBay,
      );
    }
  }
  return placements.sort((a, b) => a.t - b.t || a.station.localeCompare(b.station));
}

/** Evidence-backed student-room door composition. The HABS connector
 * elevations show one full-height pale six-panel door per student room and no
 * repetitive adjacent walk-facing sash/shutter pair. Exact joinery dimensions
 * remain bounded low-poly construction inference rather than measured millwork. */
export const LAWN_COLONNADE_OPENING_MODEL = {
  evidence: "HABS VA,2-CHAR,1B connector plans/elevations document one full-height six-panel door per student room and no repetitive walk-facing window/shutter pair",
  doorWidthMeters: 0.94,
  // The leaf sits just inside the inferred clear opening rather than
  // intersecting the beveled reveal returns; the surrounding deep shadow gap
  // is part of the walking-scale recess reading.
  doorLeafWidthMeters: 0.92,
  doorSillYMeters: 0.06,
  doorHeadYMeters: 2.24,
  doorHex: STUDENT_DOOR_PAINT,
  trimProudPlaneOffsetMeters: 0.125,
  // Positive offsets project toward the covered walk from the uncut rear-wall
  // plane while remaining well behind the proud architrave.
  revealBackingPlaneOffsetMeters: 0.034,
  doorLeafPlaneOffsetMeters: 0.058,
  doorPanelCenterVerticalStileCueCount: 1,
  doorPanelHorizontalRailCueCount: 2,
  doorPanelRowCount: 3,
  doorPanelColumnCount: 2,
  transomAssemblyCount: 0,
  targetDoorCount: LAWN_RANGE_DOOR_TOTAL_CENSUS,
  maxTrianglesPerDoor: 40,
  trianglesPerDoor: 30,
  construction: "exactly one door assembly per transcribed student-room center in the eight approved connector ranges; beveled side/head casing, full-height pale leaf backing, six discrete subdued panel fields in two columns by three rows, restrained painted stile/interior-rail layers, no walk-facing window/shutter/sash geometry, no door sill rectangle, no unsupported glazed transom, no punched room massing",
  inference: "Exact hinge side, panel molding dimensions, rail/stile widths, row rhythm, pale paint schedule, and bevel angles are bounded low-poly inference rather than millimeter-accurate millwork transcription; door centers are fixed HABS transcription derivations rather than a continuous cadence.",
} as const;

interface ColonnadeRun {
  side: 1 | -1;
  /** Architectural centerline, coarsened because redundant 6 m ribbon joints
 * do not change the nearly straight measured covered-walk silhouette. */
  path: Vec2[];
  /** Dense paving centerline retained separately so the bounded herringbone
 * replacement ribbon keeps its exact provenance and cost discipline. */
  pavingPath: Vec2[];
  columns: ColonnadeColumnPosition[];
  /** Exact chainage intervals outside measured pavilion-front interruptions.
   * Only generic connector upper construction is clipped by these intervals;
   * columns, joists, doors, paving, and collision retain their existing
   * independent evidence-backed ownership. */
  upperConstructionIntervals: readonly (readonly [number, number])[];
}

export const LAWN_COLONNADE_TERMINATION_MODEL = {
  evidence: "HABS VA,2-CHAR,1B measured elevations/plans show generic connector ceiling, fascia, roof edge, Chinese railing, and rear-wall construction terminating at pavilion masses rather than bridging pavilion fronts",
  domainMinT: 12,
  domainMaxT: 198,
  endpointToleranceMeters: 0.03,
  capWidthMeters: 3.5,
  capBottomYMeters: 3.0,
  capTopYMeters: 3.67,
} as const;

/** Complement of the existing exact per-side pavilion interruption chainages
 * inside the rendered connector domain. This helper does not redefine the
 * measured pavilion widths; it only subtracts those frozen intervals. */
export function colonnadeUpperConstructionIntervals(
  section: LawnSection,
  side: 1 | -1,
  t0: number = LAWN_COLONNADE_TERMINATION_MODEL.domainMinT,
  t1: number = LAWN_COLONNADE_TERMINATION_MODEL.domainMaxT,
): Array<readonly [number, number]> {
  const intervals = section.colonnadePavilionInterruptions
    .filter((entry) => entry.side === side)
    .map((entry) => [Math.max(t0, entry.minT), Math.min(t1, entry.maxT)] as const)
    .filter((entry) => entry[1] > entry[0])
    .sort((a, b) => a[0] - b[0]);
  const out: Array<readonly [number, number]> = [];
  let cursor = t0;
  for (const [minT, maxT] of intervals) {
    if (minT > cursor + 0.05) out.push([cursor, minT] as const);
    cursor = Math.max(cursor, maxT);
  }
  if (t1 > cursor + 0.05) out.push([cursor, t1] as const);
  return out;
}

/** Central colonnades follow the measured covered footways rather than the
 * simplified pavilion fronts; those footways are the surviving circulation
 * evidence and keep the roofed walk outside the grass panel. */
function colonnadeRuns(section: LawnSection): ColonnadeRun[] {
  const runs: ColonnadeRun[] = [];
  for (const side of [-1, 1] as const) {
    const line = section.colonnadePaths[side];
    if (!line) continue;
    const path = sampleLongitudinalCenterline(line, section.axis, 12, 198, 12);
    const pavingPath = sampleLongitudinalCenterline(line, section.axis, 12, 198, 6);
    if (path.length >= 2) {
      runs.push({
        side,
        path,
        pavingPath,
        columns: colonnadeColumnPositions(section, side, 12, 198, LAWN_COLONNADE_RHYTHM_MODEL.structuralColumnSpacingMeters),
        upperConstructionIntervals: colonnadeUpperConstructionIntervals(section, side),
      });
    }
  }
  return runs;
}

interface ColonnadeOpeningPlacement {
  side: 1 | -1;
  buildingId: string;
  roomIndex: number;
  bayIndex: number;
  centerT: number;
  centerL: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

function colonnadeRearWallPath(axis: LawnAxis, run: ColonnadeRun): Vec2[] {
  return run.path.map((p) => {
    const c = axisCoords(axis, p[0], p[1]);
    return axisPoint(axis, c.t, c.l + run.side * 1.2);
  });
}

function colonnadeRearWallLateralAt(axis: LawnAxis, run: ColonnadeRun, t: number): number {
  const stations = colonnadeRearWallPath(axis, run).map((point) => axisCoords(axis, point[0], point[1]));
  if (stations.length === 0) return 0;
  if (t <= stations[0]!.t) return stations[0]!.l;
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i]!;
    const b = stations[i + 1]!;
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return a.l + (b.l - a.l) * f;
    }
  }
  return stations[stations.length - 1]!.l;
}

function colonnadeRearWallStations(axis: LawnAxis, run: ColonnadeRun): readonly { t: number; l: number }[] {
  return colonnadeRearWallPath(axis, run).map((point) => axisCoords(axis, point[0], point[1]));
}

function massingPlaneLateralAt(axis: LawnAxis, plane: LawnRangeDoorMassingPlane, t: number): number {
  const a = axisCoords(axis, plane.ax, plane.az);
  const c = axisCoords(axis, plane.cx, plane.cz);
  const deltaT = c.t - a.t;
  const f = (t - a.t) / (Math.abs(deltaT) < 1e-6 ? 1e-6 : deltaT);
  return a.l + (c.l - a.l) * f;
}

/** Exact conservative backing plane for the surface-mounted no-puncture
 * omission. Both the generic connector shell and the custom zero-thickness
 * colonnade rear wall are possible visible occluders. For the full assembly
 * width, choose the walkward-most of their actual planes (maximum lateral on
 * the west, minimum on the east) and use that as the backing plane. This is a
 * derived contact plane, not a uniform visual offset: at least one sampled
 * occluding surface touches it and every other surface is behind it. */
function doorAssemblyBackingLateralAt(axis: LawnAxis, run: ColonnadeRun, plane: LawnRangeDoorMassingPlane, centerT: number): number {
  const assemblyWidth = LAWN_COLONNADE_OPENING_MODEL.doorWidthMeters + 0.22;
  const halfWidth = assemblyWidth / 2;
  const samples = new Set([centerT - halfWidth, centerT, centerT + halfWidth]);
  for (const station of colonnadeRearWallStations(axis, run)) {
    if (station.t > centerT - halfWidth && station.t < centerT + halfWidth) samples.add(station.t);
  }
  const westwardMost = run.side === -1;
  let backing = westwardMost ? -Infinity : Infinity;
  for (const sampleT of samples) {
    for (const lateral of [massingPlaneLateralAt(axis, plane, sampleT), colonnadeRearWallLateralAt(axis, run, sampleT)]) {
      backing = westwardMost ? Math.max(backing, lateral) : Math.min(backing, lateral);
    }
  }
  return backing;
}

/** Deterministic census placement twin used by both the mesh emitter and the
 * machine scan. Positions come only from the eight-ID HABS transcription table:
 * there is deliberately no continuous modulo frontage lattice and no legacy
 * paired-window ownership left to hide inside the scan. */
function colonnadeOpeningPlacements(axis: LawnAxis, run: ColonnadeRun, world: WorldSnapshot): ColonnadeOpeningPlacement[] {
  const placements: ColonnadeOpeningPlacement[] = [];
  let bay = 0;
  for (const evidence of LAWN_RANGE_DOOR_EVIDENCE_ENTRIES) {
    if (evidence.side !== run.side) continue;
    const building = world.buildings.find((candidate) => candidate.id === evidence.buildingId);
    const plane = building ? lawnRangeDoorMassingPlaneForBuilding(building) : undefined;
    // Partial fixture worlds used by renderer installation tests do not carry
    // the full eight-building connector census. Production completeness is
    // asserted against the real world in the census tests; generation itself
    // must remain total for reduced worlds.
    if (!plane) continue;
    evidence.axisPositionsMeters.forEach((t, roomIndex) => {
      // Register the assembly to the walkward-most exact visible shell/rear-wall
      // plane across its full casing width. Chainage remains HABS transcription;
      // this plane is only lateral occlusion registration, never an opening
      // endpoint/cadence or a uniform visual offset.
      const centerL = doorAssemblyBackingLateralAt(axis, run, plane, t);
      const point = axisPoint(axis, t, centerL);
      const tx = axis.dx;
      const tz = axis.dz;
      const nx = -run.side * tz;
      const nz = run.side * tx;
      bay += 1;
      placements.push({
        side: run.side,
        buildingId: evidence.buildingId,
        roomIndex,
        bayIndex: bay,
        centerT: t,
        centerL,
        x: point[0],
        z: point[1],
        tx,
        tz,
        nx,
        nz,
      });
    });
  }
  return placements;
}

interface OpeningPlaneRectangle {
  planeOffsetMeters: number;
  uMin: number;
  uMax: number;
  yMin: number;
  yMax: number;
}

function appendOpeningRectangles(rectangles: OpeningPlaneRectangle[], centerOffset: number, width: number, y0: number, y1: number): void {
  const trim = 0.11;
  const trimPlane = LAWN_COLONNADE_OPENING_MODEL.trimProudPlaneOffsetMeters;
  for (const side of [-1, 1]) {
    const center = centerOffset + side * (width / 2 + trim / 2);
    rectangles.push({ planeOffsetMeters: trimPlane, uMin: center - trim / 2, uMax: center + trim / 2, yMin: y0, yMax: y1 });
  }
  const headWidth = width + trim * 2;
  rectangles.push({ planeOffsetMeters: trimPlane, uMin: centerOffset - headWidth / 2, uMax: centerOffset + headWidth / 2, yMin: y1, yMax: y1 + trim });
  // Door casing deliberately has no stone sill rectangle: HABS leaf bottoms
  // meet the walk/floor line rather than sitting on a window-like knee sill.
}

function rectangleOverlapArea(a: OpeningPlaneRectangle, b: OpeningPlaneRectangle): number {
  const u = Math.min(a.uMax, b.uMax) - Math.max(a.uMin, b.uMin);
  const y = Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin);
  return u > 1e-7 && y > 1e-7 ? u * y : 0;
}

/** Positive-area coplanar overlap scan for the repeated trim family. Detail
 * bars occupy distinct 4 mm-separated planes at crossings, while leaf/glazing
 * plane. This scan validates the architrave family whose pieces share the
 * same proud plane. */
function colonnadeCoplanarTrimOverlapCount(): number {
  const model = LAWN_COLONNADE_OPENING_MODEL;
  const rectangles: OpeningPlaneRectangle[] = [];
  appendOpeningRectangles(rectangles, 0, model.doorWidthMeters, model.doorSillYMeters, model.doorHeadYMeters);
  let overlaps = 0;
  for (let i = 0; i < rectangles.length; i += 1) {
    for (let j = i + 1; j < rectangles.length; j += 1) {
      const a = rectangles[i]!;
      const b = rectangles[j]!;
      if (Math.abs(a.planeOffsetMeters - b.planeOffsetMeters) > 1e-6) continue;
      if (rectangleOverlapArea(a, b) > 1e-8) overlaps += 1;
    }
  }
  return overlaps;
}

function minimumDoorAssemblyGapMeters(placements: readonly ColonnadeOpeningPlacement[]): number {
  const trim = 0.11;
  const assemblyWidth = LAWN_COLONNADE_OPENING_MODEL.doorWidthMeters + trim * 2;
  let minimum = Infinity;
  for (const side of [-1, 1] as const) {
    const sidePlacements = placements.filter((placement) => placement.side === side).sort((a, b) => a.centerT - b.centerT);
    for (let index = 1; index < sidePlacements.length; index += 1) {
      minimum = Math.min(minimum, sidePlacements[index]!.centerT - sidePlacements[index - 1]!.centerT - assemblyWidth);
    }
  }
  return Number.isFinite(minimum) ? minimum : 0;
}

export interface LawnColonnadeOpeningScan {
  bayCount: number;
  doorCount: number;
  shutteredWindowCount: number;
  pairedCount: number;
  columnCount: number;
  unsupportedTransomCount: number;
  roomMassPunctureCount: number;
  coplanarDuplicateTrimCount: number;
  minDoorWindowGapMeters: number;
  minAssemblyGapMeters: number;
  correctedTargetDoorTriangles: number;
  legacyOutsideTargetCount: number;
  targetBuildingCounts: Record<string, number>;
  targetPlacements: readonly { buildingId: string; roomIndex: number; centerT: number; centerL: number; x: number; z: number }[];
  doorPanelScan: {
    centerVerticalStileCueCountPerDoor: number;
    horizontalRailCueCountPerDoor: number;
    rowCount: number;
    columnCount: number;
    panelCount: number;
  };
  revealDepthScan: {
    trimProudPlaneOffsetMeters: number;
    revealBackingPlaneOffsetMeters: number;
    doorLeafPlaneOffsetMeters: number;
    doorLeafToTrimPhysicalSeparationMeters: number;
  };
  perSide: Record<string, { bays: number; doors: number; shutteredWindows: number; columns: number }>;
}

/** Machine-readable scan of the deterministic generated census. The emitter
 * appends exactly one door assembly for every placement returned above. Target
 * versus legacy ownership is explicit: this replacement emits no legacy
 * continuous paired assemblies at all rather than hiding them in one count. */
function colonnadeDoorPanelScan(): LawnColonnadeOpeningScan["doorPanelScan"] {
  const model = LAWN_COLONNADE_OPENING_MODEL;
  return {
    centerVerticalStileCueCountPerDoor: model.doorPanelCenterVerticalStileCueCount,
    horizontalRailCueCountPerDoor: model.doorPanelHorizontalRailCueCount,
    rowCount: model.doorPanelRowCount,
    columnCount: model.doorPanelColumnCount,
    panelCount: model.doorPanelRowCount * model.doorPanelColumnCount,
  };
}

function colonnadeRevealDepthScan(): LawnColonnadeOpeningScan["revealDepthScan"] {
  const model = LAWN_COLONNADE_OPENING_MODEL;
  return {
    trimProudPlaneOffsetMeters: model.trimProudPlaneOffsetMeters,
    revealBackingPlaneOffsetMeters: model.revealBackingPlaneOffsetMeters,
    doorLeafPlaneOffsetMeters: model.doorLeafPlaneOffsetMeters,
    doorLeafToTrimPhysicalSeparationMeters: model.trimProudPlaneOffsetMeters - model.doorLeafPlaneOffsetMeters,
  };
}

export function scanLawnColonnadeOpeningRhythm(world: WorldSnapshot, terrain?: TerrainSampler): LawnColonnadeOpeningScan {
  const section = buildLawnSection(world, terrain);
  const empty = {
    bayCount: 0,
    doorCount: 0,
    shutteredWindowCount: 0,
    pairedCount: 0,
    columnCount: 0,
    unsupportedTransomCount: 0,
    roomMassPunctureCount: 0,
    coplanarDuplicateTrimCount: 0,
    minDoorWindowGapMeters: 0,
    minAssemblyGapMeters: 0,
    correctedTargetDoorTriangles: 0,
    legacyOutsideTargetCount: 0,
    targetBuildingCounts: {},
    targetPlacements: [],
    doorPanelScan: colonnadeDoorPanelScan(),
    revealDepthScan: colonnadeRevealDepthScan(),
    perSide: {},
  } satisfies LawnColonnadeOpeningScan;
  if (!section) return empty;
  const runs = colonnadeRuns(section);
  const perSide: LawnColonnadeOpeningScan["perSide"] = {};
  const targetBuildingCounts: Record<string, number> = {};
  const allPlacements: ColonnadeOpeningPlacement[] = [];
  let bayCount = 0;
  let columnCount = 0;
  for (const run of runs) {
    const placements = colonnadeOpeningPlacements(section.axis, run, world);
    allPlacements.push(...placements);
    bayCount += placements.length;
    columnCount += run.columns.length;
    for (const placement of placements) {
      targetBuildingCounts[placement.buildingId] = (targetBuildingCounts[placement.buildingId] ?? 0) + 1;
    }
    perSide[String(run.side)] = {
      bays: placements.length,
      doors: placements.length,
      shutteredWindows: 0,
      columns: run.columns.length,
    };
  }
  return {
    bayCount,
    doorCount: bayCount,
    shutteredWindowCount: 0,
    pairedCount: 0,
    columnCount,
    unsupportedTransomCount: bayCount * LAWN_COLONNADE_OPENING_MODEL.transomAssemblyCount,
    roomMassPunctureCount: 0,
    coplanarDuplicateTrimCount: colonnadeCoplanarTrimOverlapCount() * bayCount,
    minDoorWindowGapMeters: 0,
    minAssemblyGapMeters: minimumDoorAssemblyGapMeters(allPlacements),
    correctedTargetDoorTriangles: bayCount * LAWN_COLONNADE_OPENING_MODEL.trianglesPerDoor,
    legacyOutsideTargetCount: 0,
    targetBuildingCounts,
    targetPlacements: Object.freeze(allPlacements.map((placement) => Object.freeze({
      buildingId: placement.buildingId,
      roomIndex: placement.roomIndex,
      centerT: placement.centerT,
      centerL: placement.centerL,
      x: placement.x,
      z: placement.z,
    }))),
    doorPanelScan: colonnadeDoorPanelScan(),
    revealDepthScan: colonnadeRevealDepthScan(),
    perSide,
  };
}

function pushRibbonUnderside(sink: GeometrySink, points: readonly Vec2[], width: number, y: number, hex: number): void {
  if (points.length < 2 || width <= 0) return;
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const c = points[i + 1]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    pushQuad(
      sink,
      a[0] + nx * half, y, a[1] + nz * half,
      c[0] + nx * half, y, c[1] + nz * half,
      c[0] - nx * half, y, c[1] - nz * half,
      a[0] - nx * half, y, a[1] - nz * half,
      0, -1, 0,
      r, g, b,
    );
  }
}

type OpeningQuadPoint = readonly [number, number, number];

/** Single-sided planar quad whose winding and geometric normal face the
 * covered walk. Unlike the shared vertical-panel helper, the four corners may
 * step in depth; this is the inexpensive beveled reveal primitive used around
 * colonnade openings. */
function pushWalkFacingQuad(
  sink: GeometrySink,
  a: OpeningQuadPoint,
  b: OpeningQuadPoint,
  c: OpeningQuadPoint,
  d: OpeningQuadPoint,
  outwardX: number,
  outwardZ: number,
  hex: number,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  let qnx = aby * acz - abz * acy;
  let qny = abz * acx - abx * acz;
  let qnz = abx * acy - aby * acx;
  const length = Math.hypot(qnx, qny, qnz) || 1;
  qnx /= length;
  qny /= length;
  qnz /= length;
  const flip = qnx * outwardX + qnz * outwardZ < 0;
  if (flip) {
    qnx = -qnx;
    qny = -qny;
    qnz = -qnz;
  }
  const [r, g, bl] = colorRGB(hex);
  const aa = a;
  const bb = flip ? d : b;
  const cc = c;
  const dd = flip ? b : d;
  // The bevel primitive is currently used with a/d on the recessed arris and
  // b/c on the proud arris. A restrained vertex-color falloff bakes the deep
  // reveal occlusion without adding triangles, materials, textures, or draw
  // calls; outer trim remains full painted-white albedo.
  const pushShadedCornerTri = (
    pa: OpeningQuadPoint,
    sa: number,
    pb: OpeningQuadPoint,
    sb: number,
    pc: OpeningQuadPoint,
    sc: number,
  ): void => {
    sink.positions.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]);
    sink.normals.push(qnx, qny, qnz, qnx, qny, qnz, qnx, qny, qnz);
    sink.colors.push(
      r * sa, g * sa, bl * sa,
      r * sb, g * sb, bl * sb,
      r * sc, g * sc, bl * sc,
    );
    sink.triangleCount += 1;
  };
  pushShadedCornerTri(aa, 0.66, bb, flip ? 0.66 : 1, cc, 1);
  pushShadedCornerTri(aa, 0.66, cc, 1, dd, flip ? 1 : 0.66);
}

/** Beveled architrave/reveal pieces around a colonnade opening. Each piece
 * remains exactly one paper-thin quad—the same triangle cost as the prior flat
 * appliqué—but its opening edge steps back to the deep backing plane while its
 * outer edge stays on the 125 mm proud trim plane. The oblique vertical jambs
 * catch walk-facing light as construction depth while the head and sill stay
 * crisp flat casing/sill planes rather than folded paper. No room mass is punched. */
function pushOpeningFrame(
  sink: GeometrySink,
  x: number,
  z: number,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  width: number,
  y0: number,
  y1: number,
): void {
  const trim = 0.11;
  const proud = LAWN_COLONNADE_OPENING_MODEL.trimProudPlaneOffsetMeters;
  const recessed = LAWN_COLONNADE_OPENING_MODEL.revealBackingPlaneOffsetMeters;
  const point = (u: number, y: number, offset: number): OpeningQuadPoint => [
    x + tx * u + nx * offset,
    y,
    z + tz * u + nz * offset,
  ];
  for (const side of [-1, 1]) {
    const center = side * (width / 2 + trim / 2);
    const innerU = center - side * trim / 2;
    const outerU = center + side * trim / 2;
    // Side architraves stop exactly at the sill/head arrises. Their inner
    // arris is recessed while the outer arris remains proud, forming a planar
    // bevel instead of a separate coplanar trim/jamb pair.
    pushWalkFacingQuad(
      sink,
      point(innerU, y0, recessed),
      point(outerU, y0, proud),
      point(outerU, y1, proud),
      point(innerU, y1, recessed),
      nx,
      nz,
      STUDENT_DOOR_CASING_PAINT,
    );
  }
  const faceSign = verticalPanelNormalSign(tx, tz, nx, nz);
  const headWidth = width + trim * 2;
  // The head remains a flat casing plane: folding it inward produced a
  // paper-like wedge rather than masonry joinery. The sloped side jambs carry
  // the reveal depth. There is deliberately no bottom sill rectangle across a
  // walk-facing door.
  pushSingleSidedVerticalPanel(sink, x + nx * proud, z + nz * proud, tx, tz, headWidth, y1, y1 + trim, STUDENT_DOOR_CASING_PAINT, faceSign);
}

function pushColonnadeDoorPanels(
  sink: GeometrySink,
  x: number,
  z: number,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
): void {
  const faceSign = verticalPanelNormalSign(tx, tz, nx, nz);
  const model = LAWN_COLONNADE_OPENING_MODEL;
  // Millimeter-scale layered construction inference. The uncut leaf backing
  // remains at the frozen 58 mm plane; discrete panel fields are a 2 mm
  // walkward visual-recess proxy, painted stiles rise to 68 mm, and interior
  // rails rise to 72 mm. All remain far behind the 125 mm architrave arris and
  // in front of the 34 mm backing plane. These are bounded low-poly relative
  // proportions, not millimeter-accurate millwork transcription.
  const panelOffset = model.doorLeafPlaneOffsetMeters + 0.002;
  const stileOffset = model.doorLeafPlaneOffsetMeters + 0.010;
  const railOffset = model.doorLeafPlaneOffsetMeters + 0.014;
  const centerAt = (u: number, offset: number): readonly [number, number] => [
    x + tx * u + nx * offset,
    z + tz * u + nz * offset,
  ];
  const pushRectangle = (u: number, offset: number, width: number, y0: number, y1: number, hex: number): void => {
    const [cx, cz] = centerAt(u, offset);
    pushSingleSidedVerticalPanel(sink, cx, cz, tx, tz, width, y0, y1, hex, faceSign);
  };

  // Six discrete subdued panel fields are the dominant reading, matching the
  // robust two-column/three-row HABS elevation rhythm. The direct elevation
  // crop contradicts large modern-looking fields: the readable rectangles are
  // small and approximately equal, with broad pale painted leaf margins. Exact
  // width/spacing remains bounded inference because the scanned elevation lines
  // do not support millimeter-scale millwork measurement. No field spans across
  // a rail or stile, so they cannot merge into the rejected continuous plus sign.
  const panelWidth = 0.15;
  for (const columnU of [-0.15, 0.15]) {
    for (const [y0, y1] of [
      [0.36, 0.60],
      [1.18, 1.42],
      [1.78, 2.02],
    ] as const) {
      pushRectangle(columnU, panelOffset, panelWidth, y0, y1, STUDENT_DOOR_PANEL_FIELD);
    }
  }

  // Restrained pale painted wood stiles and the two interior rails physically
  // frame those fields. They intentionally stay close to the leaf albedo rather
  // than becoming near-black graphic lines. Distinct 4 mm layer steps prevent
  // coplanar overlap at stile/rail crossings and glancing z-fighting.
  const leafBottom = model.doorSillYMeters;
  const leafTop = model.doorHeadYMeters - 0.04;
  for (const side of [-1, 1]) {
    pushRectangle(side * 0.415, stileOffset, 0.09, leafBottom, leafTop, STUDENT_DOOR_JOINERY_PAINT);
  }
  pushRectangle(0, stileOffset, 0.10, leafBottom, leafTop, STUDENT_DOOR_JOINERY_PAINT);
  for (const y of [1.02, 1.62]) {
    pushRectangle(0, railOffset, 0.74, y - 0.055, y + 0.055, STUDENT_DOOR_JOINERY_PAINT);
  }
}

/** Rectangular painted ceiling joist reduced to the three visible faces that
 * carry its walking-scale construction: underside plus the two long vertical
 * sides. The top is embedded in the ceiling/entablature plane and the crosswise
 * ends bear into continuous support zones, so those hidden faces are not worth
 * triangles. `pushQuad` resolves winding from the supplied outward normals. */
function pushColonnadeJoist(
  sink: GeometrySink,
  axis: LawnAxis,
  placement: LawnColonnadeJoistPlacement,
): void {
  const model = LAWN_COLONNADE_JOIST_MODEL;
  const tx = axis.dx;
  const tz = axis.dz;
  const lx = axis.dz;
  const lz = -axis.dx;
  const halfThickness = model.axialThicknessMeters / 2;
  const outerL = -placement.side * model.outerBearingOffsetMeters;
  const rearL = placement.side * model.rearBearingOffsetMeters;
  const y0 = model.bottomYMeters;
  const y1 = model.embeddedTopYMeters;
  const point = (alongT: number, alongL: number, y: number): readonly [number, number, number] => [
    placement.x + tx * alongT + lx * alongL,
    y,
    placement.z + tz * alongT + lz * alongL,
  ];
  const quad = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    nx: number,
    ny: number,
    nz: number,
  ): void => {
    const [r, g, bhex] = colorRGB(TRIM_WHITE);
    pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, r, g, bhex);
  };

  quad(
    point(-halfThickness, outerL, y0),
    point(halfThickness, outerL, y0),
    point(halfThickness, rearL, y0),
    point(-halfThickness, rearL, y0),
    0,
    -1,
    0,
  );
  for (const side of [-1, 1]) {
    const alongT = side * halfThickness;
    quad(
      point(alongT, outerL, y0),
      point(alongT, rearL, y0),
      point(alongT, rearL, y1),
      point(alongT, outerL, y1),
      side * tx,
      0,
      side * tz,
    );
  }
}

/** Continuous column-line beam that makes the intermediate joist field
 * physically readable: without it, joists between columns terminate in air
 * instead of bearing into the outer longitudinal support visible in the
 * reference photographs. The beam is clipped to contiguous column clusters so
 * it does not bridge pavilion/interruption gaps. Six triangles per coarsened
 * centerline segment omit only hidden end caps. */
function pushColonnadeLongitudinalBeam(sink: GeometrySink, axis: LawnAxis, run: ColonnadeRun): void {
  const model = LAWN_COLONNADE_JOIST_MODEL;
  const halfWidth = model.longitudinalBeamWidthMeters / 2;
  const [r, g, bhex] = colorRGB(TRIM_WHITE);
  const supportIntervals: Array<[number, number]> = [];
  if (run.columns.length > 0) {
    let startT = run.columns[0]!.t;
    let previousT = startT;
    for (let i = 1; i < run.columns.length; i += 1) {
      const t = run.columns[i]!.t;
      if (Math.abs(t - previousT - model.contiguousBaySpacingMeters) <= model.contiguousBaySpacingToleranceMeters) {
        previousT = t;
      } else {
        if (previousT - startT > 0.5) supportIntervals.push([startT, previousT]);
        startT = t;
        previousT = t;
      }
    }
    if (previousT - startT > 0.5) supportIntervals.push([startT, previousT]);
  }
  const pathStations = run.path.map((point) => axisCoords(axis, point[0], point[1]));
  const emitSegment = (t0: number, t1: number): void => {
    if (t1 - t0 < 0.35) return;
    const centerL0 = centerlineLateralAt(run, axis, t0) - run.side * model.columnCenterlineOffsetMeters;
    const centerL1 = centerlineLateralAt(run, axis, t1) - run.side * model.columnCenterlineOffsetMeters;
    const aCenter = axisPoint(axis, t0, centerL0);
    const bCenter = axisPoint(axis, t1, centerL1);
    const dx0 = bCenter[0] - aCenter[0];
    const dz0 = bCenter[1] - aCenter[1];
    const length = Math.hypot(dx0, dz0);
    if (length < 1e-6) return;
    const tx = dx0 / length;
    const tz = dz0 / length;
    const lx = tz;
    const lz = -tx;
    const point = (end: number, alongL: number, y: number): readonly [number, number, number] => {
      const center = end === 0 ? aCenter : bCenter;
      return [center[0] + lx * alongL, y, center[1] + lz * alongL];
    };
    const quad = (
      a: readonly [number, number, number],
      b: readonly [number, number, number],
      c: readonly [number, number, number],
      d: readonly [number, number, number],
      nx: number,
      ny: number,
      nz: number,
    ): void => {
      pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, r, g, bhex);
    };
    const y0 = model.longitudinalBeamBottomYMeters;
    const y1 = model.longitudinalBeamTopYMeters;
    quad(point(0, -halfWidth, y0), point(1, -halfWidth, y0), point(1, halfWidth, y0), point(0, halfWidth, y0), 0, -1, 0);
    for (const side of [-1, 1]) {
      const alongL = side * halfWidth;
      quad(point(0, alongL, y0), point(1, alongL, y0), point(1, alongL, y1), point(0, alongL, y1), side * lx, 0, side * lz);
    }
  };

  for (const [supportT0, supportT1] of supportIntervals) {
    for (let i = 0; i < pathStations.length - 1; i += 1) {
      const a = pathStations[i]!;
      const b = pathStations[i + 1]!;
      const t0 = Math.max(supportT0, a.t);
      const t1 = Math.min(supportT1, b.t);
      if (t1 > t0) emitSegment(t0, t1);
    }
  }
}

function colonnadePathPointAt(run: ColonnadeRun, axis: LawnAxis, t: number): Vec2 {
  return axisPoint(axis, t, centerlineLateralAt(run, axis, t));
}

/** Snap only the newly emitted ribbon vertices at the two clipped centerline
 * endpoints onto the exact Lawn-axis chainage planes. The generic ribbon
 * helpers correctly use local segment normals inside continuous runs, but a
 * curved local normal would let the lateral edge project up to roughly a
 * decimetre past a measured pavilion-front chainage. Moving the endpoint edge
 * in the axis tangent/lateral basis preserves the authored width exactly while
 * leaving every interior miter and continuous-run vertex untouched. */
function snapEmittedRibbonEndpointsToChainagePlanes(
  sink: GeometrySink,
  startPosition: number,
  axis: LawnAxis,
  path: readonly Vec2[],
  halfWidth: number,
  toleranceMeters = 0.22,
): void {
  const first = path[0];
  const last = path[path.length - 1];
  if (!first || !last) return;
  const endpoints = [axisCoords(axis, first[0], first[1]), axisCoords(axis, last[0], last[1])];
  for (let i = startPosition; i < sink.positions.length; i += 3) {
    const x = sink.positions[i] ?? 0;
    const z = sink.positions[i + 2] ?? 0;
    const coord = axisCoords(axis, x, z);
    let endpoint = endpoints[0]!;
    let distance = Math.abs(coord.t - endpoint.t);
    const lastDistance = Math.abs(coord.t - endpoints[1]!.t);
    if (lastDistance < distance) {
      endpoint = endpoints[1]!;
      distance = lastDistance;
    }
    if (distance > toleranceMeters) continue;
    const lateralSign = coord.l >= endpoint.l ? 1 : -1;
    const targetL = endpoint.l + lateralSign * halfWidth;
    const [snappedX, snappedZ] = axisPoint(axis, endpoint.t, targetL);
    sink.positions[i] = snappedX;
    sink.positions[i + 2] = snappedZ;
  }
}

/** Rebuild the coarsened rendered centerline only outside exact pavilion-front
 * interruption chainages. Original 12 m stations are retained wherever they
 * remain inside a connector run, so unaffected collinear ribbon pieces keep
 * their existing positions; only the measured interruption endpoints split
 * the former continuous ribbons. */
function interruptedColonnadePaths(run: ColonnadeRun, axis: LawnAxis): Vec2[][] {
  const baseKnots = run.path
    .map((point) => axisCoords(axis, point[0], point[1]).t)
    .sort((a, b) => a - b);
  const paths: Vec2[][] = [];
  for (const [minT, maxT] of run.upperConstructionIntervals) {
    const knots: number[] = [minT];
    for (const t of baseKnots) {
      if (t > minT + 1e-6 && t < maxT - 1e-6 && t - knots[knots.length - 1]! > 1e-6) knots.push(t);
    }
    if (maxT - knots[knots.length - 1]! > 1e-6) knots.push(maxT);
    const path = knots.map((t) => colonnadePathPointAt(run, axis, t));
    if (path.length >= 2) paths.push(path);
  }
  return paths;
}

/** Lattice spans use the same interrupted chainages as the other upper
 * construction but merge only sub-metre clipping leftovers into the adjacent
 * original 12 m lattice span. This prevents a fractional clipping artifact
 * from becoming a compressed floating X-panel while preserving the existing
 * cadence on all full unaffected spans. */
function interruptedLatticePaths(run: ColonnadeRun, axis: LawnAxis): Vec2[][] {
  const paths: Vec2[][] = [];
  for (const upperPath of interruptedColonnadePaths(run, axis)) {
    const stations = upperPath.map((point) => ({ point, t: axisCoords(axis, point[0], point[1]).t }));
    if (stations.length < 2) continue;
    if (stations.length === 2) {
      paths.push(upperPath);
      continue;
    }
    const kept = [stations[0]!];
    for (let i = 1; i < stations.length - 1; i += 1) {
      const previous = kept[kept.length - 1]!;
      const current = stations[i]!;
      const next = stations[i + 1]!;
      const shortBefore = current.t - previous.t < 0.9;
      const shortAfter = next.t - current.t < 0.9;
      if (!shortBefore && !shortAfter) kept.push(current);
    }
    kept.push(stations[stations.length - 1]!);
    if (kept.length >= 2) paths.push(kept.map((station) => station.point));
  }
  return paths;
}

/** Single minimal orthogonal closure at each newly terminated roof-edge end.
 * The cap faces back into the terminated connector run, closing the visible
 * roof-edge cross-section while its outer edge remains embedded in the measured
 * pavilion bearing margin. It spans only the already rendered maximum fascia
 * width; it does not add a pilaster, projection, ornament, or lower wall return. */
function pushColonnadeTerminationCaps(sink: GeometrySink, axis: LawnAxis, run: ColonnadeRun): void {
  const model = LAWN_COLONNADE_TERMINATION_MODEL;
  const lx = axis.dz;
  const lz = -axis.dx;
  const caps: Array<{ t: number; outwardSign: 1 | -1 }> = [];
  for (const [minT, maxT] of run.upperConstructionIntervals) {
    if (minT > model.domainMinT + 0.05) caps.push({ t: minT, outwardSign: -1 });
    if (maxT < model.domainMaxT - 0.05) caps.push({ t: maxT, outwardSign: 1 });
  }
  for (const cap of caps) {
    const [x, z] = colonnadePathPointAt(run, axis, cap.t);
    const outwardX = cap.outwardSign * axis.dx;
    const outwardZ = cap.outwardSign * axis.dz;
    pushSingleSidedVerticalPanel(
      sink,
      x,
      z,
      lx,
      lz,
      model.capWidthMeters,
      model.capBottomYMeters,
      model.capTopYMeters,
      TRIM_WHITE,
      verticalPanelNormalSign(lx, lz, -outwardX, -outwardZ),
    );
  }
}

function emitColonnadeRun(sink: GeometrySink, axis: LawnAxis, run: ColonnadeRun, world: WorldSnapshot): void {
  const { side, path } = run;
  const tx = axis.dx;
  const tz = axis.dz;
  const lx = axis.dz;
  const lz = -axis.dx;

  const upperConstructionPaths = interruptedColonnadePaths(run, axis);
  const emitSnappedUpperRibbon = (upperPath: readonly Vec2[], width: number, emit: () => void): void => {
    const startPosition = sink.positions.length;
    emit();
    snapEmittedRibbonEndpointsToChainagePlanes(sink, startPosition, axis, upperPath, width / 2);
  };
  for (const upperPath of upperConstructionPaths) {
    emitSnappedUpperRibbon(upperPath, 3.02, () => pushRibbonUnderside(sink, upperPath, 3.02, 3.0, COLONNADE_CEILING_PLASTER));
    // Three stepped fascia tiers preserve the cornice depth without paying for
    // a fourth nearly coplanar strip in every 6 m segment.
    emitSnappedUpperRibbon(upperPath, 3.02, () => pushWallStrip(sink, upperPath, 3.02, 0.18, TRIM_WHITE, 3.0, false));
    emitSnappedUpperRibbon(upperPath, 3.3, () => pushWallStrip(sink, upperPath, 3.3, 0.22, COLUMN_WHITE, 3.18, false));
    emitSnappedUpperRibbon(upperPath, 3.5, () => pushWallStrip(sink, upperPath, 3.5, 0.26, TRIM_WHITE, 3.4));
    emitSnappedUpperRibbon(upperPath, 3.18, () => pushFlatRibbon(sink, upperPath, 3.18, 3.67, ROOF_SLATE));
  }
  pushColonnadeTerminationCaps(sink, axis, run);

  const columnSpots = run.columns;
  const order = LAWN_COLONNADE_ORDER_MODEL;
  for (const spot of columnSpots) {
    // A round casing over the square terrain post, with a molded projecting
    // foot and a capital casing bearing into the continuous beam. The former
    // square abacus is removed rather than duplicated inside that beam.
    const baseH = LAWN_COLONNADE_RHYTHM_MODEL.columnBaseHeightMeters;
    pushOrientedBox(sink, spot.x, spot.z, tx, tz, 0.36, 0.36, 0.02, 0.12, COLUMN_WHITE, true);
    pushPrism(sink, spot.x, spot.z, order.baseBottomRadiusMeters, order.shaftBottomRadiusMeters, 0.1, baseH, 8, COLUMN_WHITE, false, true);
    pushPrism(sink, spot.x, spot.z, order.shaftBottomRadiusMeters, order.shaftTopRadiusMeters, baseH, order.shaftTopYMeters, 8, COLUMN_WHITE, false, true);
    pushPrism(sink, spot.x, spot.z, order.shaftTopRadiusMeters, order.capitalTopRadiusMeters, order.shaftTopYMeters, order.capitalTopYMeters, order.capitalSides, COLUMN_WHITE, false, true);
  }

  // Repetitive solid ceiling joists replace the former zero-thickness tie
  // planes. The continuous outer beam is emitted with them so intermediate
  // stations visibly bear into construction rather than stopping in air.
  pushColonnadeLongitudinalBeam(sink, axis, run);
  for (const placement of colonnadeJoistPlacements(axis, run)) {
    pushColonnadeJoist(sink, axis, placement);
  }

  // Chinese-railing lattice at the Lawn-facing roof edge. The lane-local rail
  // sits directly on the roof fascia and uses thinner, tighter wood fretwork:
  // the evidence supports the repeated railing silhouette, but the prior coarse
  // oversized X grid read as a sequence of schematic arches in close views.
  for (const upperPath of interruptedLatticePaths(run, axis)) {
    const outer: Vec2[] = upperPath.map((p) => {
      const c = axisCoords(axis, p[0], p[1]);
      return axisPoint(axis, c.t, c.l - side * 1.5);
    });
    for (let i = 0; i < outer.length - 1; i += 1) {
      pushAcademicalRailLattice(sink, outer[i]![0], outer[i]![1], outer[i + 1]![0], outer[i + 1]![1], 3.67, 0.68, TRIM_WHITE, 1.15, i === outer.length - 2);
    }
  }

  // Continuous brick rear wall. The covered walk is a room-depth pedestrian
  // order, not a freestanding white screen: the brick wall physically closes
  // the back of the walk while the door/window assemblies below remain visually
  // recessed behind proud architraves; the uncut measured room massing is an explicit omission.
  const rearWallPaths: Vec2[][] = upperConstructionPaths.map((upperPath) => upperPath.map((p) => {
    const c = axisCoords(axis, p[0], p[1]);
    return axisPoint(axis, c.t, c.l + side * 1.2);
  }));
  const normalX = -side * lx;
  const normalZ = -side * lz;
  for (const rearWallPath of rearWallPaths) {
    for (let i = 0; i < rearWallPath.length - 1; i += 1) {
      const a = rearWallPath[i]!;
      const b = rearWallPath[i + 1]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = Math.hypot(dx, dz);
      if (length < 1e-6) continue;
      const cx = (a[0] + b[0]) / 2;
      const cz = (a[1] + b[1]) / 2;
      const faceSign = verticalPanelNormalSign(dx / length, dz / length, normalX, normalZ);
      // Zero-thickness walk-facing masonry and plate surfaces replace the prior
      // double-sided strip: generic measured room massing already supplies the
      // hidden backing volume, so the room-facing duplicate faces are redundant.
      pushSingleSidedVerticalPanel(sink, cx, cz, dx, dz, length + 0.045, 0.06, 2.72, BRICK, faceSign);
      // Continue the painted wall plate to the ceiling underside. The former
      // 120 mm open slot read as a dark construction break rather than a bearing
      // surface for the repetitive joist field.
      pushSingleSidedVerticalPanel(sink, cx + normalX * 0.025, cz + normalZ * 0.025, dx, dz, length + 0.055, 2.72, 3.0, TRIM_WHITE, faceSign);
    }
  }

  // End responds terminate the measured covered-walk order where each run
  // meets the pavilion/Rotunda-end mass. They are restrained rectangular
  // pilaster strips rather than invented ornament, and capless side faces keep
  // their cost bounded because the entablature and paving close the ends.
  const fullRearWallPath: Vec2[] = colonnadeRearWallPath(axis, run);
  for (const endPoint of [fullRearWallPath[0], fullRearWallPath[fullRearWallPath.length - 1]]) {
    if (!endPoint) continue;
    pushOrientedBox(sink, endPoint[0], endPoint[1], tx, tz, 0.32, 0.14, 0.08, 2.88, TRIM_WHITE, false);
  }

  // Evidence-backed student-room door census. Exactly one surface-mounted
  // full-height pale door is emitted at each transcribed room center in the
  // eight approved connector ranges. The continuous measured rear-wall/massing
  // plane is retained; the lane deliberately does not punch room massing, add
  // a second freestanding row, or emit any repetitive walk-facing window,
  // shutter, sash, sill, or transom geometry.
  const openingModel = LAWN_COLONNADE_OPENING_MODEL;
  for (const placement of colonnadeOpeningPlacements(axis, run, world)) {
    const doorX = placement.x;
    const doorZ = placement.z;
    const faceSign = verticalPanelNormalSign(placement.tx, placement.tz, placement.nx, placement.nz);
    pushOpeningFrame(sink, doorX, doorZ, placement.tx, placement.tz, placement.nx, placement.nz, openingModel.doorWidthMeters, openingModel.doorSillYMeters, openingModel.doorHeadYMeters);
    pushSingleSidedVerticalPanel(
      sink,
      doorX + placement.nx * openingModel.doorLeafPlaneOffsetMeters,
      doorZ + placement.nz * openingModel.doorLeafPlaneOffsetMeters,
      placement.tx,
      placement.tz,
      openingModel.doorLeafWidthMeters,
      openingModel.doorSillYMeters,
      openingModel.doorHeadYMeters - 0.04,
      openingModel.doorHex,
      faceSign,
    );
    pushColonnadeDoorPanels(sink, doorX, doorZ, placement.tx, placement.tz, placement.nx, placement.nz);

  }
}

function compensateAbsoluteVertices(sink: GeometrySink, start: number, terrain: TerrainSampler | undefined): void {
  if (!terrain) return;
  for (let i = start; i < sink.positions.length; i += 3) {
    const x = sink.positions[i] ?? 0;
    const localY = sink.positions[i + 1] ?? 0;
    const z = sink.positions[i + 2] ?? 0;
    sink.positions[i + 1] = localY - terrain.sampleHeight(x, z);
  }
}

function centerlineLateralAt(run: ColonnadeRun, axis: LawnAxis, t: number): number {
  const stations = run.path.map((point) => axisCoords(axis, point[0], point[1]));
  if (stations.length === 0) return 0;
  if (t <= stations[0]!.t) return stations[0]!.l;
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i]!;
    const b = stations[i + 1]!;
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return a.l + (b.l - a.l) * f;
    }
  }
  return stations[stations.length - 1]!.l;
}

/** Append the colonnade with elevations locked to the covered-walk centerline
 * at the same Lawn-chainage. The prior per-vertex terrain conformance made
 * crosswise ceiling beams, capitals, and wall plates lean with local terrain
 * samples. Real construction instead steps/slopes longitudinally while each
 * cross-section remains horizontally coherent. Longitudinal terrain following
 * is preserved because the centerline elevation is evaluated at every vertex's
 * own axis position. */
function appendTerrainLockedColonnade(
  target: GeometrySink,
  source: GeometrySink,
  axis: LawnAxis,
  runs: readonly ColonnadeRun[],
  terrain: TerrainSampler | undefined,
): void {
  if (!terrain) {
    appendGeometrySink(target, source);
    return;
  }
  const east = runs.find((run) => run.side === 1);
  const west = runs.find((run) => run.side === -1);
  for (let i = 0; i < source.positions.length; i += 3) {
    const x = source.positions[i] ?? 0;
    const z = source.positions[i + 2] ?? 0;
    const coord = axisCoords(axis, x, z);
    const run = coord.l >= 0 ? east : west;
    if (!run) continue;
    const centerL = centerlineLateralAt(run, axis, coord.t);
    const [centerX, centerZ] = axisPoint(axis, coord.t, centerL);
    source.positions[i + 1] = (source.positions[i + 1] ?? 0) + terrain.sampleHeight(centerX, centerZ);
  }
  appendGeometrySink(target, source);
}

/** Lawn terraces, serpentine garden walls and the architectural colonnade layer in world coordinates. */
export function buildLawnLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const g = new THREE.Group();
  g.name = "landmark-the-lawn";
  const axis = lawnAxis(world);
  if (!axis) {
    group.add(g);
    return;
  }
  const sink = createSink();
  const section = buildLawnSection(world, terrain);
  const runs = section ? colonnadeRuns(section) : [];
  const lx = axis.dz;
  const lz = -axis.dx;
  if (section) {
    for (const edge of section.terraceEdges) {
      const intervals: Array<[number, number]> = [];
      let cursor = edge.minL;
      for (const gap of edge.gaps) {
        const end = gap.centerL - gap.halfWidth;
        if (end - cursor > 0.6) intervals.push([cursor, end]);
        cursor = Math.max(cursor, gap.centerL + gap.halfWidth);
      }
      if (edge.maxL - cursor > 0.6) intervals.push([cursor, edge.maxL]);
      for (const [l0, l1] of intervals) {
        const segmentCount = Math.max(1, Math.ceil((l1 - l0) / 8));
        for (let segment = 0; segment < segmentCount; segment += 1) {
          const a = l0 + ((l1 - l0) * segment) / segmentCount;
          const b = l0 + ((l1 - l0) * (segment + 1)) / segmentCount;
          const mid = (a + b) / 2;
          const p = axisPoint(axis, edge.t, mid);
          const elevations = terrain ? terraceSegmentElevations(section, edge, a, b, terrain) : { upper: edge.wallHeight - 0.14, lower: -0.8, crown: edge.wallHeight, bottom: -0.18, drop: edge.wallHeight };
          const start = sink.positions.length;
          pushOrientedBox(sink, p[0], p[1], lx, lz, b - a - 0.08, 0.52, elevations.bottom, elevations.crown - 0.02, BRICK);
          const nose = axisPoint(axis, edge.t - 0.18, mid);
          pushOrientedBox(sink, nose[0], nose[1], lx, lz, b - a - 0.02, 0.24, elevations.crown - 0.04, elevations.crown + 0.11, TRIM_WHITE);
          compensateAbsoluteVertices(sink, start, terrain);
        }
      }
      for (const gap of edge.gaps) {
        const elevations = terrain ? terraceSegmentElevations(section, edge, gap.centerL - gap.halfWidth, gap.centerL + gap.halfWidth, terrain) : null;
        for (let step = 0; step < 5; step += 1) {
          const t = edge.t - 1.55 + step * 0.72;
          const p = axisPoint(axis, t, gap.centerL);
          const top = elevations ? elevations.upper - ((step + 1) * elevations.drop) / 5 : 0.13 + step * 0.018;
          const bottom = elevations ? elevations.lower - 0.12 : 0.015;
          const start = sink.positions.length;
          pushOrientedBox(sink, p[0], p[1], lx, lz, gap.halfWidth * 2 - 0.2, 0.58, bottom, top, STONE);
          compensateAbsoluteVertices(sink, start, terrain);
        }
      }
    }
  }

  const serpentineCount = emitSerpentineWalls(sink, world, axis);

  if (section) {
    const paving = buildColonnadePavingMesh(world, section, terrain);
    // The root landmark merger strips UVs, so the single textured floor mesh
    // intentionally remains a direct root child rather than being absorbed
    // into the vertex-colored Lawn body. This preserves the shared-material
    // body merge while bounding the texture cost to one additional draw call.
    if (paving) group.add(paving);
  }

  if (terrain) {
    for (let i = 0; i < sink.positions.length; i += 3) {
      sink.positions[i + 1] = (sink.positions[i + 1] ?? 0) + terrain.sampleHeight(sink.positions[i] ?? 0, sink.positions[i + 2] ?? 0);
    }
    for (let tri = 0; tri + 8 < sink.positions.length; tri += 9) {
      let flatShaded = true;
      for (let vertex = 1; vertex < 3; vertex += 1) {
        for (let component = 0; component < 3; component += 1) {
          if (Math.abs((sink.normals[tri + component] ?? 0) - (sink.normals[tri + vertex * 3 + component] ?? 0)) > 1e-6) flatShaded = false;
        }
      }
      if (!flatShaded) continue;
      const ax = sink.positions[tri]!;
      const ay = sink.positions[tri + 1]!;
      const az = sink.positions[tri + 2]!;
      const ux = sink.positions[tri + 3]! - ax;
      const uy = sink.positions[tri + 4]! - ay;
      const uz = sink.positions[tri + 5]! - az;
      const vx = sink.positions[tri + 6]! - ax;
      const vy = sink.positions[tri + 7]! - ay;
      const vz = sink.positions[tri + 8]! - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz);
      if (length < 1e-8) continue;
      nx /= length;
      ny /= length;
      nz /= length;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const n = tri + vertex * 3;
        sink.normals[n] = nx;
        sink.normals[n + 1] = ny;
        sink.normals[n + 2] = nz;
      }
    }
  }
  if (runs.length > 0) {
    const colonnadeSink = createSink();
    for (const run of runs) emitColonnadeRun(colonnadeSink, axis, run, world);
    appendTerrainLockedColonnade(sink, colonnadeSink, axis, runs, terrain);
  }

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = serpentineCount > 0 ? "landmark-the-lawn-body-serpentine" : "landmark-the-lawn-body";
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  group.add(g);
}
