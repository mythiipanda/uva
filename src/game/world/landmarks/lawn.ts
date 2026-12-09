import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Vec2, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import { applyStylizedLighting, type WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, type GeometrySink } from "../../render/merge";
import type { TerrainSampler } from "../terrain-sampler";
import { pushFlatRibbon, pushWallStrip } from "../ribbons";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "../lawn";
import { buildLawnSection, colonnadeColumnPositions, colonnadeStripEdgesAt, colonnadeTerraceStairRectangles, LAWN_COLONNADE_COLUMN_SPACING_METERS, sampleLongitudinalCenterline, terraceSegmentElevations, type ColonnadeColumnPosition, type ColonnadeStripSideModel, type LawnSection } from "../lawn-section";
import {
  pushOrientedBox,
  pushOrientedVerticalPanel,
  pushPrism,
} from "./classical";
import { appendGeometrySink, pushAcademicalRailLattice, pushSingleSidedVerticalPanel, verticalPanelNormalSign } from "./academical-order";
import { emitSerpentineWalls } from "./serpentine-walls";
import { collectMeasuredStairRuns, type MeasuredStairRun } from "../steps";

export { wallIsCentralSerpentine } from "./serpentine-walls";

// CF-003 proves diagonal brick units and visible joints/wear, not exact paint
// values. These restrained value shifts are authored material-response
// calibration: keep the joint darker than the paver while preventing covered
// shade from merging the whole bounded texture into one near-black red field.
const BRICK_PAVER = 0x9f604c;
const HERRINGBONE_MORTAR = 0x4a3931;
const HERRINGBONE_BORDER = 0x83503f;
const SHUTTER_GREEN = 0x26362f;
const STUDENT_DOOR_GREEN = 0x40594d;
const SHUTTER_SHADOW = 0x1d2924;
const COLONNADE_CEILING_PLASTER = 0xe4ddcf;

export const LAWN_COLONNADE_HERRINGBONE_MODEL = {
  evidence: "Measured visual fact: evidence-pack CF-003 East Lawn colonnade photograph shows herringbone brick pavers; exact brick unit dimensions and wear are not measured.",
  floorWidthMeters: 2.72,
  tileLengthMeters: 1.44,
  brickLengthMeters: 0.225,
  brickWidthMeters: 0.095,
  borderWidthMeters: 0.22,
  mortarWidthMeters: 0.022,
  construction: "single bounded procedural DataTexture on the replacement floor ribbon; no overlay polygons or coplanar joint geometry",
} as const;

function hexBytes(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function fraction(value: number): number {
  return value - Math.floor(value);
}

function patternHash(a: number, b: number): number {
  let n = (a * 374761393 + b * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Rasterizes a restrained herringbone-like mortar/bond pattern in physical
 * meters. This is intentionally a bounded texture redesign rather than thousands
 * of overlaid joint ribbons: the diagonal unit scale is visible at walking
 * range while mipmapping, not stacked coplanar geometry, carries the detail.
 * The 0.225 x 0.095 m unit is an inferred standard brick-paver scale, not a
 * measurement: CF-003 proves the bond but not unit dimensions. */
export function herringbonePaverPixel(xMeters: number, yMeters: number): [number, number, number] {
  const model = LAWN_COLONNADE_HERRINGBONE_MODEL;
  const width = model.floorWidthMeters;
  const border = model.borderWidthMeters;
  const mortar = model.mortarWidthMeters;
  const brick = hexBytes(BRICK_PAVER);
  const borderBrick = hexBytes(HERRINGBONE_BORDER);
  const joint = hexBytes(HERRINGBONE_MORTAR);

  if (xMeters < border || xMeters > width - border) {
    const jointAcross = fraction(yMeters / model.brickLengthMeters) * model.brickLengthMeters < mortar;
    const jointEdge = Math.min(xMeters, width - xMeters) < mortar * 0.7;
    if (jointAcross || jointEdge) return joint;
    const shade = 0.94 + patternHash(Math.floor(yMeters / model.brickLengthMeters), xMeters < border ? 0 : 1) * 0.1;
    return [borderBrick[0] * shade, borderBrick[1] * shade, borderBrick[2] * shade];
  }

  // Alternating diagonal rectangular bonds. The coordinate swap makes the
  // brick courses oppose one another in herringbone fashion while remaining
  // periodic over the short texture tile.
  const diagonalScale = Math.SQRT1_2;
  const a = (xMeters + yMeters) * diagonalScale;
  const b = (xMeters - yMeters) * diagonalScale;
  const blockA = Math.floor(a / model.brickLengthMeters);
  const blockB = Math.floor(b / model.brickLengthMeters);
  const swap = ((blockA + blockB) % 2 + 2) % 2 === 1;
  const u = swap ? b : a;
  const v = swap ? a : b;
  const fu = fraction(u / model.brickWidthMeters) * model.brickWidthMeters;
  const fv = fraction(v / model.brickLengthMeters) * model.brickLengthMeters;
  if (fu < mortar || fv < mortar) return joint;
  const brickU = Math.floor(u / model.brickWidthMeters);
  const brickV = Math.floor(v / model.brickLengthMeters);
  const shade = 0.93 + patternHash(brickU, brickV) * 0.12;
  return [brick[0] * shade, brick[1] * shade, brick[2] * shade];
}

let sharedHerringboneTexture: THREE.DataTexture | null = null;

export function colonnadeHerringboneTexture(): THREE.DataTexture {
  if (sharedHerringboneTexture) return sharedHerringboneTexture;
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const model = LAWN_COLONNADE_HERRINGBONE_MODEL;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const xm = ((x + 0.5) / size) * model.floorWidthMeters;
      const ym = ((y + 0.5) / size) * model.tileLengthMeters;
      const [r, g, b] = herringbonePaverPixel(xm, ym);
      const offset = (y * size + x) * 4;
      data[offset] = Math.max(0, Math.min(255, Math.round(r)));
      data[offset + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[offset + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  texture.name = "lawn-colonnade-herringbone-brick";
  sharedHerringboneTexture = texture;
  return texture;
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
  const indices: number[] = [];
  const appendVertex = (point: AxisPlanPoint): number => {
    const [x, z] = axisPoint(section.axis, point.t, point.l);
    const edges = colonnadeStripEdgesAt(model, point.t);
    const fraction = edges ? Math.max(0, Math.min(1, (point.l - edges.frontL) / Math.max(1e-6, edges.rearL - edges.frontL))) : 0.5;
    positions.push(x, 0.105 + (terrain?.sampleHeight(x, z) ?? 0), z);
    normals.push(0, 1, 0);
    colors.push(1, 1, 1);
    uvs.push(fraction, point.t / LAWN_COLONNADE_HERRINGBONE_MODEL.tileLengthMeters);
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
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildColonnadePavingMesh(world: WorldSnapshot, section: LawnSection, terrain: TerrainSampler | undefined): THREE.Mesh | null {
  const geometries = ([-1, 1] as const)
    .map((side) => section.colonnadeStrips[side])
    .filter((model): model is ColonnadeStripSideModel => Boolean(model))
    .map((model) => buildColonnadePavingGeometry(world, section, model, terrain));
  if (geometries.length === 0) return null;
  const geometry = geometries.length === 1 ? geometries[0]! : mergeGeometries(geometries, false);
  if (geometries.length > 1) for (const part of geometries) part.dispose();
  const material = new THREE.MeshLambertMaterial({ map: colonnadeHerringboneTexture() });
  material.name = "lawn-colonnade-herringbone-material";
  applyStylizedLighting(material, "none");
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "lawn-colonnade-herringbone-floors";
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

export const LAWN_COLONNADE_RHYTHM_MODEL = {
  source: "OSM covered-footway centerlines w267801594/w267801599 plus HABS VA,2-CHAR,1B measured plan/elevation: student rooms are documented 13 ft wide and the drawn colonnade-center spacing scales to roughly 6.3 ft (1.92 m), about two columns per room bay",
  structuralColumnSpacingMeters: LAWN_COLONNADE_COLUMN_SPACING_METERS,
  frontageBaySpacingMeters: 4.15,
  orderHeightMeters: 3.02,
  fasciaProjectionMeters: 0.48,
  sashBarWidthMeters: 0.032,
  shutterWidthMeters: 0.27,
  openingRevealDepthMeters: 0.105,
  openingJambDepthMeters: 0.18,
  columnBaseHeightMeters: 0.26,
  shutterHex: SHUTTER_GREEN,
  inference: "Column spacing is a low-poly reading of the repetitive HABS plan rhythm, not a claim of HABS-exact spacing. Generic student-room columns terminate at pavilion fronts rather than duplicating the documented pavilion portico orders. Reveal depths are walking-scale construction derivations rather than surveyed jamb dimensions.",
} as const;

interface ColonnadeRun {
  side: 1 | -1;
  /** Architectural centerline, coarsened because redundant 6 m ribbon joints
 * do not change the nearly straight measured covered-walk silhouette. */
  path: Vec2[];
  /** Dense paving centerline retained separately so the bounded herringbone
 * replacement ribbon keeps its exact provenance and cost discipline. */
  pavingPath: Vec2[];
  frontagePath: Vec2[];
  columns: ColonnadeColumnPosition[];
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
    const frontagePath = sampleLongitudinalCenterline(line, section.axis, 12, 198, LAWN_COLONNADE_RHYTHM_MODEL.frontageBaySpacingMeters);
    if (path.length >= 2 && frontagePath.length >= 2) {
      runs.push({
        side,
        path,
        pavingPath,
        frontagePath,
        columns: colonnadeColumnPositions(section, side, 12, 198, LAWN_COLONNADE_RHYTHM_MODEL.structuralColumnSpacingMeters),
      });
    }
  }
  return runs;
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

/** Paper-thin projecting architrave pieces around a colonnade opening. Using
 * separate side/head/sill pieces keeps the glass visibly recessed instead of
 * hiding it behind a solid white backing box. */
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
  const proud = 0.095;
  const faceSign = verticalPanelNormalSign(tx, tz, nx, nz);
  for (const side of [-1, 1]) {
    const cx = x + tx * side * (width / 2 + trim / 2) + nx * proud;
    const cz = z + tz * side * (width / 2 + trim / 2) + nz * proud;
    pushSingleSidedVerticalPanel(sink, cx, cz, tx, tz, trim, y0 - 0.04, y1 + 0.04, TRIM_WHITE, faceSign);

    // Full-thickness painted jambs connect the proud architrave back to the
    // recessed leaf/glazing. They are planar thickness cues, not surface paint:
    // at an oblique walking view the opening reads as a measured architrave depth even though the underlying room massing is not punched.
    const jamb = LAWN_COLONNADE_RHYTHM_MODEL.openingJambDepthMeters;
    const jx = x + tx * side * (width / 2 - 0.012) - nx * jamb * 0.5;
    const jz = z + tz * side * (width / 2 - 0.012) - nz * jamb * 0.5;
    const jambSign = verticalPanelNormalSign(nx, nz, -side * tx, -side * tz);
    pushSingleSidedVerticalPanel(sink, jx, jz, nx, nz, jamb, y0 + 0.02, y1 - 0.02, TRIM_WHITE, jambSign);
  }
  pushSingleSidedVerticalPanel(sink, x + nx * proud, z + nz * proud, tx, tz, width + trim * 2, y1, y1 + trim, TRIM_WHITE, faceSign);
  pushSingleSidedVerticalPanel(sink, x + nx * proud, z + nz * proud, tx, tz, width + trim * 1.55, y0 - trim, y0, STONE, faceSign);
}

/** Close-range colonnade sash and shutter cues. Bars are paper-thin planar
 * geometry in the same merged vertex-colored draw; they make the repetitive
 * 4 m room bays legible without texture splitting or invented ornament. */
function pushColonnadeWindowDetail(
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
  const bar = LAWN_COLONNADE_RHYTHM_MODEL.sashBarWidthMeters;
  const faceSign = verticalPanelNormalSign(tx, tz, nx, nz);
  const detailX = x + nx * 0.024;
  const detailZ = z + nz * 0.024;
  for (const offset of [-width / 6, width / 6]) {
    pushSingleSidedVerticalPanel(sink, detailX + tx * offset, detailZ + tz * offset, tx, tz, bar, y0 + 0.04, y1 - 0.04, TRIM_WHITE, faceSign);
  }
  for (const fraction of [0.34, 0.5, 0.67]) {
    const y = y0 + (y1 - y0) * fraction;
    pushSingleSidedVerticalPanel(sink, detailX, detailZ, tx, tz, width * 0.88, y - bar / 2, y + bar / 2, TRIM_WHITE, faceSign);
  }
  const shutterW = LAWN_COLONNADE_RHYTHM_MODEL.shutterWidthMeters;
  for (const side of [-1, 1]) {
    const sx = x + tx * side * (width / 2 + shutterW / 2 + 0.045) + nx * 0.032;
    const sz = z + tz * side * (width / 2 + shutterW / 2 + 0.045) + nz * 0.032;
    pushSingleSidedVerticalPanel(sink, sx, sz, tx, tz, shutterW, y0 - 0.01, y1 + 0.01, SHUTTER_GREEN, faceSign);
    for (const fraction of [0.5]) {
      const y = y0 + (y1 - y0) * fraction;
      pushSingleSidedVerticalPanel(sink, sx + nx * 0.004, sz + nz * 0.004, tx, tz, shutterW * 0.84, y - 0.016, y + 0.016, SHUTTER_SHADOW, faceSign);
    }
  }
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
  const detailX = x + nx * 0.024;
  const detailZ = z + nz * 0.024;
  for (const offset of [-0.24, 0.24]) {
    pushSingleSidedVerticalPanel(sink, detailX + tx * offset, detailZ + tz * offset, tx, tz, 0.04, 0.72, 2.16, SHUTTER_SHADOW, faceSign);
  }
  for (const y of [1.04, 1.52, 1.98]) {
    pushSingleSidedVerticalPanel(sink, detailX, detailZ, tx, tz, 0.76, y - 0.02, y + 0.02, SHUTTER_SHADOW, faceSign);
  }
}

function emitColonnadeRun(sink: GeometrySink, axis: LawnAxis, run: ColonnadeRun): void {
  const { side, path } = run;
  const tx = axis.dx;
  const tz = axis.dz;
  const lx = axis.dz;
  const lz = -axis.dx;

  pushRibbonUnderside(sink, path, 3.02, 3.0, COLONNADE_CEILING_PLASTER);
  // Three stepped fascia tiers preserve the cornice depth without paying for
  // a fourth nearly coplanar strip in every 6 m segment.
  pushWallStrip(sink, path, 3.02, 0.18, TRIM_WHITE, 3.0, false);
  pushWallStrip(sink, path, 3.3, 0.22, COLUMN_WHITE, 3.18, false);
  pushWallStrip(sink, path, 3.5, 0.26, TRIM_WHITE, 3.4);
  pushFlatRibbon(sink, path, 3.18, 3.67, ROOF_SLATE);

  const columnSpots = run.columns;
  for (const spot of columnSpots) {
    // A round casing over the square terrain post, flared into a restrained
    // base and finished with a square abacus. The profile keeps the covered
    // walk reading as a classical order rather than a row of white pipes;
    // eight sides are enough at this radius because silhouette and spacing carry the evidence.
    const baseH = LAWN_COLONNADE_RHYTHM_MODEL.columnBaseHeightMeters;
    pushOrientedBox(sink, spot.x, spot.z, tx, tz, 0.36, 0.36, 0.02, 0.12, COLUMN_WHITE, true);
    pushPrism(sink, spot.x, spot.z, 0.21, 0.185, 0.1, baseH, 8, COLUMN_WHITE, true, true);
    pushPrism(sink, spot.x, spot.z, 0.185, 0.155, baseH, 2.82, 8, COLUMN_WHITE, false, true);
    pushOrientedBox(sink, spot.x, spot.z, tx, tz, 0.34, 0.34, 2.8, 3.02, COLUMN_WHITE, false);
    const tieCenter = axisPoint(axis, spot.t, spot.l + side * 0.845);
    pushOrientedVerticalPanel(sink, tieCenter[0], tieCenter[1], lx, lz, 2.02, 2.74, 3.03, TRIM_WHITE);
  }

  // Chinese-railing lattice at the Lawn-facing roof edge. The lane-local rail
  // sits directly on the roof fascia and uses thinner, tighter wood fretwork:
  // the evidence supports the repeated railing silhouette, but the prior coarse
  // oversized X grid read as a sequence of schematic arches in close views.
  const outer: Vec2[] = path.map((p) => {
    const c = axisCoords(axis, p[0], p[1]);
    return axisPoint(axis, c.t, c.l - side * 1.5);
  });
  for (let i = 0; i < outer.length - 1; i += 1) {
    pushAcademicalRailLattice(sink, outer[i]![0], outer[i]![1], outer[i + 1]![0], outer[i + 1]![1], 3.67, 0.68, TRIM_WHITE, 1.15, i === outer.length - 2);
  }

  // Continuous brick rear wall. The covered walk is a room-depth pedestrian
  // order, not a freestanding white screen: the brick wall physically closes
  // the back of the walk while the door/window assemblies below remain visually
  // recessed behind proud architraves; the uncut measured room massing is an explicit omission.
  const rearWallPath: Vec2[] = path.map((p) => {
    const c = axisCoords(axis, p[0], p[1]);
    return axisPoint(axis, c.t, c.l + side * 1.2);
  });
  const normalX = -side * lx;
  const normalZ = -side * lz;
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
    pushSingleSidedVerticalPanel(sink, cx + normalX * 0.025, cz + normalZ * 0.025, dx, dz, length + 0.055, 2.72, 2.88, TRIM_WHITE, faceSign);
  }

  // End responds terminate the measured covered-walk order where each run
  // meets the pavilion/Rotunda-end mass. They are restrained rectangular
  // pilaster strips rather than invented ornament, and capless side faces keep
  // their cost bounded because the entablature and paving close the ends.
  for (const endPoint of [rearWallPath[0], rearWallPath[rearWallPath.length - 1]]) {
    if (!endPoint) continue;
    pushOrientedBox(sink, endPoint[0], endPoint[1], tx, tz, 0.32, 0.14, 0.08, 2.88, TRIM_WHITE, false);
  }

  // Repeating doors and windows on the brick back wall.
  let bay = 0;
  for (let i = 0; i < run.frontagePath.length - 1; i += 1) {
    const a = run.frontagePath[i]!;
    const b = run.frontagePath[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.round(len / LAWN_COLONNADE_RHYTHM_MODEL.frontageBaySpacingMeters));
    for (let s = 0; s < count; s += 1) {
      const f = (s + 0.5) / count;
      const x0 = a[0] + (b[0] - a[0]) * f;
      const z0 = a[1] + (b[1] - a[1]) * f;
      const c = axisCoords(axis, x0, z0);
      const p = axisPoint(axis, c.t, c.l + side * 0.64);
      bay += 1;
      if (bay % 3 === 0) {
        pushOpeningFrame(sink, p[0], p[1], tx, tz, normalX, normalZ, 1.08, 0.48, 2.5);
        pushSingleSidedVerticalPanel(sink, p[0] + normalX * 0.012, p[1] + normalZ * 0.012, tx, tz, 0.98, 0.5, 2.38, STUDENT_DOOR_GREEN, verticalPanelNormalSign(tx, tz, normalX, normalZ));
        pushColonnadeDoorPanels(sink, p[0], p[1], tx, tz, normalX, normalZ);
        pushOrientedVerticalPanel(sink, p[0] + normalX * 0.006, p[1] + normalZ * 0.006, tx, tz, 0.78, 2.2, 2.52, GLASS);
        const transomX = p[0] + normalX * 0.012;
        const transomZ = p[1] + normalZ * 0.012;
        for (const offset of [-0.25, 0, 0.25]) {
          pushSingleSidedVerticalPanel(sink, transomX + tx * offset, transomZ + tz * offset, tx, tz, 0.034, 2.22, 2.5, TRIM_WHITE, verticalPanelNormalSign(tx, tz, normalX, normalZ));
        }
        for (const y of [2.3, 2.43]) {
          pushSingleSidedVerticalPanel(sink, transomX, transomZ, tx, tz, 0.76, y - 0.017, y + 0.017, TRIM_WHITE, verticalPanelNormalSign(tx, tz, normalX, normalZ));
        }
      } else {
        pushOpeningFrame(sink, p[0], p[1], tx, tz, normalX, normalZ, 0.94, 1.02, 2.32);
        pushOrientedVerticalPanel(sink, p[0] + normalX * 0.012, p[1] + normalZ * 0.012, tx, tz, 0.86, 1.13, 2.2, GLASS);
        pushColonnadeWindowDetail(sink, p[0], p[1], tx, tz, normalX, normalZ, 0.86, 1.13, 2.2);
      }
    }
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
    for (const run of runs) emitColonnadeRun(colonnadeSink, axis, run);
    appendTerrainLockedColonnade(sink, colonnadeSink, axis, runs, terrain);
  }

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = serpentineCount > 0 ? "landmark-the-lawn-body-serpentine" : "landmark-the-lawn-body";
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  group.add(g);
}
