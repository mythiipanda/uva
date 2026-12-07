import * as THREE from "three";
import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
  WOOD_AREA,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, type GeometrySink } from "../../render/merge";
import type { TerrainSampler } from "../terrain-sampler";
import { pushFlatRibbon, pushWallStrip } from "../ribbons";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "../lawn";
import { buildLawnSection, colonnadeColumnPositions, sampleLongitudinalCenterline, terraceSegmentElevations, type ColonnadeColumnPosition, type LawnSection } from "../lawn-section";
import {
  polylineLength,
  pushLatticeSpan,
  pushOrientedBox,
  pushOrientedVerticalPanel,
  pushPrism,
} from "./classical";

const BRICK_PAVER = 0x87503f;
const SHUTTER_GREEN = 0x26362f;
const SHUTTER_SHADOW = 0x1d2924;

export const LAWN_COLONNADE_RHYTHM_MODEL = {
  source: "OSM covered-footway centerlines w267801594/w267801599 plus the documented small-room bay rhythm of Jefferson's ranges",
  structuralColumnSpacingMeters: 4.2,
  frontageBaySpacingMeters: 4.15,
  orderHeightMeters: 3.02,
  fasciaProjectionMeters: 0.48,
  sashBarWidthMeters: 0.032,
  shutterWidthMeters: 0.27,
  shutterHex: SHUTTER_GREEN,
  inference: "Bay spacing is a low-poly quantization of the repetitive student-room/colonnade rhythm, not a claim of HABS-exact spacing.",
} as const;

interface ColonnadeRun {
  side: 1 | -1;
  path: Vec2[];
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
    const path = sampleLongitudinalCenterline(line, section.axis, 12, 198, 6);
    const frontagePath = sampleLongitudinalCenterline(line, section.axis, 12, 198, LAWN_COLONNADE_RHYTHM_MODEL.frontageBaySpacingMeters);
    if (path.length >= 2 && frontagePath.length >= 2) {
      runs.push({
        side,
        path,
        frontagePath,
        columns: colonnadeColumnPositions(section, side, 12, 198, LAWN_COLONNADE_RHYTHM_MODEL.structuralColumnSpacingMeters),
      });
    }
  }
  return runs;
}

export function wallIsCentralSerpentine(line: WorldLine, axis: LawnAxis): boolean {
  if (line.kind !== "wall" || line.points.length < 4) return false;
  const coords = line.points.map((p) => axisCoords(axis, p[0], p[1]));
  const ts = coords.map((c) => c.t);
  const ls = coords.map((c) => c.l);
  if (Math.max(...ts) < 2 || Math.min(...ts) > axis.length - 45) return false;
  if (Math.max(...ls) < 34 && Math.min(...ls) > -34) return false;
  const length = polylineLength(line.points);
  if (length < 28) return false;
  const first = line.points[0]!;
  const last = line.points[line.points.length - 1]!;
  const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
  const closed = chord < 0.8;
  const meander = length / Math.max(chord, 0.8);
  return line.points.length >= 8 || closed || meander > 1.38;
}

/** Keeps every other tightly sampled OSM vertex; the wave survives, the triangle count halves. */
function wallRenderPoints(points: readonly Vec2[]): readonly Vec2[] {
  if (points.length <= 20) return points;
  const thinned = points.filter((_point, index) => index % 2 === 0);
  const last = points[points.length - 1]!;
  if (thinned[thinned.length - 1] !== last) thinned.push(last);
  return thinned;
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
  for (const side of [-1, 1]) {
    const cx = x + tx * side * (width / 2 + trim / 2) + nx * proud;
    const cz = z + tz * side * (width / 2 + trim / 2) + nz * proud;
    pushOrientedVerticalPanel(sink, cx, cz, tx, tz, trim, y0 - 0.04, y1 + 0.04, TRIM_WHITE);
  }
  pushOrientedVerticalPanel(sink, x + nx * proud, z + nz * proud, tx, tz, width + trim * 2, y1, y1 + trim, TRIM_WHITE);
  pushOrientedVerticalPanel(sink, x + nx * proud, z + nz * proud, tx, tz, width + trim * 1.55, y0 - trim, y0, STONE);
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
  const detailX = x + nx * 0.058;
  const detailZ = z + nz * 0.058;
  pushOrientedVerticalPanel(sink, detailX, detailZ, tx, tz, bar, y0 + 0.04, y1 - 0.04, TRIM_WHITE);
  const midY = (y0 + y1) / 2;
  pushOrientedVerticalPanel(sink, detailX, detailZ, tx, tz, width * 0.88, midY - bar / 2, midY + bar / 2, TRIM_WHITE);
  const shutterW = LAWN_COLONNADE_RHYTHM_MODEL.shutterWidthMeters;
  for (const side of [-1, 1]) {
    const sx = x + tx * side * (width / 2 + shutterW / 2 + 0.045) + nx * 0.05;
    const sz = z + tz * side * (width / 2 + shutterW / 2 + 0.045) + nz * 0.05;
    pushOrientedVerticalPanel(sink, sx, sz, tx, tz, shutterW, y0 - 0.01, y1 + 0.01, SHUTTER_GREEN);
    for (const fraction of [0.3, 0.68]) {
      const y = y0 + (y1 - y0) * fraction;
      pushOrientedVerticalPanel(sink, sx + nx * 0.004, sz + nz * 0.004, tx, tz, shutterW * 0.84, y - 0.016, y + 0.016, SHUTTER_SHADOW);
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
  const detailX = x + nx * 0.07;
  const detailZ = z + nz * 0.07;
  for (const offset of [-0.24, 0.24]) {
    pushOrientedVerticalPanel(sink, detailX + tx * offset, detailZ + tz * offset, tx, tz, 0.04, 0.72, 2.16, BRICK_DARK);
  }
  for (const y of [1.04, 1.52, 1.98]) {
    pushOrientedVerticalPanel(sink, detailX, detailZ, tx, tz, 0.76, y - 0.02, y + 0.02, BRICK_DARK);
  }
}

function emitColonnadeRun(sink: GeometrySink, axis: LawnAxis, run: ColonnadeRun): void {
  const { side, path } = run;
  const tx = axis.dx;
  const tz = axis.dz;
  const lx = axis.dz;
  const lz = -axis.dx;

  pushFlatRibbon(sink, path, 2.72, 0.105, BRICK_PAVER);
  pushRibbonUnderside(sink, path, 3.02, 3.0, TRIM_WHITE);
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
    // ten sides are enough at this radius because silhouette and spacing carry the evidence.
    pushPrism(sink, spot.x, spot.z, 0.295, 0.215, 0.02, 2.88, 10, COLUMN_WHITE, false, true);
    pushOrientedBox(sink, spot.x, spot.z, tx, tz, 0.46, 0.46, 2.86, 3.02, COLUMN_WHITE, false);
    const tieCenter = axisPoint(axis, spot.t, spot.l + side * 0.845);
    pushOrientedVerticalPanel(sink, tieCenter[0], tieCenter[1], lx, lz, 2.02, 2.74, 3.03, TRIM_WHITE);
  }

  // X lattice at the Lawn-facing roof edge, the strongest repeated silhouette
  // in the reference photos.
  const outer: Vec2[] = path.map((p) => {
    const c = axisCoords(axis, p[0], p[1]);
    return axisPoint(axis, c.t, c.l - side * 1.5);
  });
  for (let i = 0; i < outer.length - 1; i += 1) {
    pushLatticeSpan(sink, outer[i]![0], outer[i]![1], outer[i + 1]![0], outer[i + 1]![1], 3.72, 0.78, TRIM_WHITE, 1.55, true, i === outer.length - 2);
  }

  // Repeating doors and windows on the brick back wall.
  const normalX = -side * lx;
  const normalZ = -side * lz;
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
        pushOrientedVerticalPanel(sink, p[0] + normalX * 0.038, p[1] + normalZ * 0.038, tx, tz, 0.98, 0.5, 2.38, WOOD_AREA);
        pushColonnadeDoorPanels(sink, p[0], p[1], tx, tz, normalX, normalZ);
        pushOrientedVerticalPanel(sink, p[0] + normalX * 0.048, p[1] + normalZ * 0.048, tx, tz, 0.78, 2.2, 2.52, GLASS);
      } else {
        pushOpeningFrame(sink, p[0], p[1], tx, tz, normalX, normalZ, 0.94, 1.02, 2.32);
        pushOrientedVerticalPanel(sink, p[0] + normalX * 0.038, p[1] + normalZ * 0.038, tx, tz, 0.86, 1.13, 2.2, GLASS);
        pushOrientedVerticalPanel(sink, p[0] + normalX * 0.048, p[1] + normalZ * 0.048, tx, tz, 0.08, 1.13, 2.2, TRIM_WHITE);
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

  let serpentineCount = 0;
  for (const line of world.lines) {
    if (!wallIsCentralSerpentine(line, axis)) continue;
    serpentineCount += 1;
    const renderPoints = wallRenderPoints(line.points);
    // Slightly wider and taller than the base terrain wall, with dark soldier-course coping.
    pushWallStrip(sink, renderPoints, Math.max(0.46, line.width + 0.06), 1.31, BRICK, 0.015);
    pushWallStrip(sink, renderPoints, Math.max(0.56, line.width + 0.16), 0.13, BRICK_DARK, 1.32);
  }

  if (section) {
    for (const run of colonnadeRuns(section)) emitColonnadeRun(sink, axis, run);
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
  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = serpentineCount > 0 ? "landmark-the-lawn-body-serpentine" : "landmark-the-lawn-body";
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  group.add(g);
}
