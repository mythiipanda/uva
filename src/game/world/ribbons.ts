import type { Vec2 } from "@/types/world";
import { CENTRAL_UNIT_PAVER_FIELD_KEY, CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY } from "../materials/palette";
import { CURVED_BLUESTONE_METADATA_RED } from "../render/materials";
import { colorRGB, pushQuad, type GeometrySink, type SinkResolver } from "../render/merge";
import { signedArea, valueNoise2 } from "./geo";
import { NEW_CABELL_CURVED_WALKWAY_PROFILE } from "./terrain-sampler";
import { pushTerrainConformingHorizontalTriangle, type TerrainConformance } from "./terrain-conformance";

interface SegmentFrame {
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  length: number;
}

interface RibbonVertex {
  leftX: number;
  leftZ: number;
  rightX: number;
  rightZ: number;
}

export interface BrickPaverLattice {
  fieldHalf: number;
  rowCount: number;
  rowWidth: number;
  brickLength: number;
}

/** Deterministic dimensions of the already emitted generic running-bond
 * construction. They are runtime construction dimensions, not measured historic
 * bond evidence. The shader reconstructs the same lattice from the encoded
 * row count and brick length, so this helper is the single TypeScript source
 * for both the geometric joints and the field metadata. */
export function brickPaverLatticeForWidth(width: number): BrickPaverLattice | null {
  const edgeBandWidth = Math.min(0.17, Math.max(0.11, width * 0.085));
  const innerHalf = width / 2 - edgeBandWidth;
  const fieldHalf = Math.max(0.2, innerHalf - 0.026);
  if (!(fieldHalf > 0.2)) return null;
  const rowCount = Math.max(4, Math.min(6, Math.round((fieldHalf * 2) / 0.34)));
  const rowWidth = (fieldHalf * 2) / rowCount;
  const brickLength = Math.max(0.56, rowWidth * 2);
  return { fieldHalf, rowCount, rowWidth, brickLength };
}

export const CENTRAL_UNIT_PAVER_METADATA_BASE = 12288;
export const CENTRAL_UNIT_PAVER_METADATA_ROW_STRIDE = 16384;
// The subtype is a high bit inside the brick-dimension field, not a second
// row stride. Runtime central brick lengths are below 0.8192 m, so bit 8192
// is unoccupied and keeps all valid keys within magnitude <200000 while
// preserving exact integer noncollision with facade, curved, and bench keys.
export const CENTRAL_UNIT_PAVER_METADATA_SUBTYPE_FLAG_UNITS = 8192;
export const CENTRAL_UNIT_PAVER_HERRINGBONE_SUBTYPE = 1;
export const CENTRAL_UNIT_PAVER_DIMENSION_SCALE = 10000;

/** Negative-red metadata key, deliberately above the facade metadata magnitude
 * range (<8192) and constant across a ribbon. The low field carries brick
 * length in 0.1 mm units; the stride field carries row count. Because all
 * current measured target footways use brickLength = rowWidth * 2, row width
 * and field half are derivable exactly enough without another channel. */
export function encodeCentralUnitPaverMetadataRed(lattice: BrickPaverLattice, herringboneSubtype = false): number | null {
  if (Math.abs(lattice.brickLength - lattice.rowWidth * 2) > 0.0002) return null;
  const brickUnits = Math.round(lattice.brickLength * CENTRAL_UNIT_PAVER_DIMENSION_SCALE);
  if (brickUnits <= 0 || brickUnits >= CENTRAL_UNIT_PAVER_METADATA_SUBTYPE_FLAG_UNITS) return null;
  return -(
    CENTRAL_UNIT_PAVER_METADATA_BASE
    + lattice.rowCount * CENTRAL_UNIT_PAVER_METADATA_ROW_STRIDE
    + brickUnits
    + (herringboneSubtype ? CENTRAL_UNIT_PAVER_METADATA_SUBTYPE_FLAG_UNITS : 0)
  );
}

export interface CentralUnitPaverMetadataDecode {
  rowCount: number;
  brickLength: number;
  rowWidth: number;
  fieldHalf: number;
  herringboneSubtype: boolean;
}

/** TypeScript decoder mirrored by the solid-material shader. Subtype zero is
 * byte-for-byte the legacy running-bond ownership; subtype one is emitted only
 * through the exact positive herringbone pilot routing key, never inferred
 * from width or lattice dimensions. */
export function decodeCentralUnitPaverMetadataRed(red: number): CentralUnitPaverMetadataDecode | null {
  const packed = Math.floor(-red + 0.5) - CENTRAL_UNIT_PAVER_METADATA_BASE;
  if (!(packed >= 0)) return null;
  const rowCount = Math.floor(packed / CENTRAL_UNIT_PAVER_METADATA_ROW_STRIDE);
  const brickUnitsPacked = packed - rowCount * CENTRAL_UNIT_PAVER_METADATA_ROW_STRIDE;
  const subtype = Math.floor(brickUnitsPacked / CENTRAL_UNIT_PAVER_METADATA_SUBTYPE_FLAG_UNITS);
  const brickUnits = brickUnitsPacked - subtype * CENTRAL_UNIT_PAVER_METADATA_SUBTYPE_FLAG_UNITS;
  if (subtype > 1 || rowCount < 3.5 || rowCount > 6.5 || brickUnits <= 1000 || brickUnits >= CENTRAL_UNIT_PAVER_METADATA_SUBTYPE_FLAG_UNITS) return null;
  const brickLength = brickUnits / CENTRAL_UNIT_PAVER_DIMENSION_SCALE;
  const rowWidth = brickLength * 0.5;
  return {
    rowCount,
    brickLength,
    rowWidth,
    fieldHalf: rowWidth * rowCount * 0.5,
    herringboneSubtype: subtype === CENTRAL_UNIT_PAVER_HERRINGBONE_SUBTYPE,
  };
}

export interface CentralUnitPaverMetadataEmission {
  lattice: BrickPaverLattice;
  herringboneSubtype: boolean;
  coordinateAt?: (x: number, z: number) => readonly [number, number];
}

const NEW_CABELL_TERRACE_CHAINAGE = (() => {
  const cumulative = [0];
  for (let index = 0; index < NEW_CABELL_CURVED_WALKWAY_PROFILE.length - 1; index += 1) {
    const a = NEW_CABELL_CURVED_WALKWAY_PROFILE[index]!;
    const b = NEW_CABELL_CURVED_WALKWAY_PROFILE[index + 1]!;
    cumulative.push(cumulative[index]! + Math.hypot(b.x - a.x, b.z - a.z));
  }
  return cumulative;
})();

/** Deterministic closest-point coordinate in the combined measured curved
 * New Cabell terrace frame. Chainage starts at the west endpoint of combined
 * w879956821/w879956819; lateral metres use the same left-normal convention as
 * ribbon construction. This is a coordinate/ownership convention, not a claim
 * that exact unit dimensions are measured. */
export function newCabellTerracePathCoordinate(x: number, z: number): readonly [number, number] {
  let bestDistanceSquared = Infinity;
  let bestU = 0;
  let bestV = 0;
  for (let index = 0; index < NEW_CABELL_CURVED_WALKWAY_PROFILE.length - 1; index += 1) {
    const a = NEW_CABELL_CURVED_WALKWAY_PROFILE[index]!;
    const b = NEW_CABELL_CURVED_WALKWAY_PROFILE[index + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = Math.max(1e-10, dx * dx + dz * dz);
    const length = Math.sqrt(lengthSquared);
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const ox = x - px;
    const oz = z - pz;
    const distanceSquared = ox * ox + oz * oz;
    if (distanceSquared < bestDistanceSquared) {
      bestDistanceSquared = distanceSquared;
      bestU = NEW_CABELL_TERRACE_CHAINAGE[index]! + length * t;
      bestV = (ox * dz - oz * dx) / length;
    }
  }
  return [bestU, bestV];
}

export function newCabellBluestoneVertexColor(x: number, z: number): readonly [number, number, number] {
  const [u, v] = newCabellTerracePathCoordinate(x, z);
  return [CURVED_BLUESTONE_METADATA_RED, u, v];
}

function cleanPolyline(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) out.push(point);
  }
  return out;
}

function segmentFrames(points: readonly Vec2[]): SegmentFrame[] {
  const frames: SegmentFrame[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-7) continue;
    frames.push({
      dx: dx / length,
      dz: dz / length,
      nx: dz / length,
      nz: -dx / length,
      length,
    });
  }
  return frames;
}

function joinedOffset(
  x: number,
  z: number,
  before: SegmentFrame,
  after: SegmentFrame,
  side: 1 | -1,
  half: number,
): [number, number] {
  const denominator = before.dx * after.dz - before.dz * after.dx;
  let ox = before.nx * side * half;
  let oz = before.nz * side * half;
  if (Math.abs(denominator) > 1e-7) {
    const rx = (after.nx - before.nx) * side * half;
    const rz = (after.nz - before.nz) * side * half;
    const along = (rx * after.dz - rz * after.dx) / denominator;
    ox += before.dx * along;
    oz += before.dz * along;
  }
  const length = Math.hypot(ox, oz);
  const cap = half * 2.15;
  if (length > cap) {
    ox = (ox / length) * cap;
    oz = (oz / length) * cap;
  }
  return [x + ox, z + oz];
}

function ribbonVertices(points: readonly Vec2[], half: number, frames: readonly SegmentFrame[]): RibbonVertex[] {
  const out: RibbonVertex[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    if (i === 0) {
      const frame = frames[0]!;
      out.push({
        leftX: p[0] + frame.nx * half,
        leftZ: p[1] + frame.nz * half,
        rightX: p[0] - frame.nx * half,
        rightZ: p[1] - frame.nz * half,
      });
    } else if (i === points.length - 1) {
      const frame = frames[frames.length - 1]!;
      out.push({
        leftX: p[0] + frame.nx * half,
        leftZ: p[1] + frame.nz * half,
        rightX: p[0] - frame.nx * half,
        rightZ: p[1] - frame.nz * half,
      });
    } else {
      const before = frames[i - 1]!;
      const after = frames[i]!;
      const [leftX, leftZ] = joinedOffset(p[0], p[1], before, after, 1, half);
      const [rightX, rightZ] = joinedOffset(p[0], p[1], before, after, -1, half);
      out.push({ leftX, leftZ, rightX, rightZ });
    }
  }
  return out;
}

function pushHorizontalTri(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  y: number,
  r: number,
  g: number,
  b: number,
  at = 1,
  bt = 1,
  ct = 1,
  terrainConformance?: TerrainConformance,
): void {
  const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  if (terrainConformance) {
    const av = { x: ax, z: az, r: r * at, g: g * at, b: b * at };
    const bv = { x: bx, z: bz, r: r * bt, g: g * bt, b: b * bt };
    const cv = { x: cx, z: cz, r: r * ct, g: g * ct, b: b * ct };
    if (crossY >= 0) pushTerrainConformingHorizontalTriangle(sink, av, bv, cv, y, terrainConformance);
    else pushTerrainConformingHorizontalTriangle(sink, av, cv, bv, y, terrainConformance);
    return;
  }
  sink.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  if (crossY >= 0) {
    sink.positions.push(ax, y, az, bx, y, bz, cx, y, cz);
    sink.colors.push(r * at, g * at, b * at, r * bt, g * bt, b * bt, r * ct, g * ct, b * ct);
  } else {
    sink.positions.push(ax, y, az, cx, y, cz, bx, y, bz);
    sink.colors.push(r * at, g * at, b * at, r * ct, g * ct, b * ct, r * bt, g * bt, b * bt);
  }
  sink.triangleCount += 1;
}

function pushHorizontalQuad(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
  y: number,
  r: number,
  g: number,
  b: number,
  at = 1,
  bt = 1,
  ct = 1,
  dt = 1,
  terrainConformance?: TerrainConformance,
): void {
  pushHorizontalTri(sink, ax, az, bx, bz, cx, cz, y, r, g, b, at, bt, ct, terrainConformance);
  pushHorizontalTri(sink, ax, az, cx, cz, dx, dz, y, r, g, b, at, ct, dt, terrainConformance);
}

type VertexColor = readonly [number, number, number];

function pushHorizontalTriVertexColors(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  y: number,
  ca: VertexColor,
  cb: VertexColor,
  cc: VertexColor,
  terrainConformance?: TerrainConformance,
): void {
  const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  if (terrainConformance) {
    const av = { x: ax, z: az, r: ca[0], g: ca[1], b: ca[2] };
    const bv = { x: bx, z: bz, r: cb[0], g: cb[1], b: cb[2] };
    const cv = { x: cx, z: cz, r: cc[0], g: cc[1], b: cc[2] };
    if (crossY >= 0) pushTerrainConformingHorizontalTriangle(sink, av, bv, cv, y, terrainConformance);
    else pushTerrainConformingHorizontalTriangle(sink, av, cv, bv, y, terrainConformance);
    return;
  }
  sink.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  if (crossY >= 0) {
    sink.positions.push(ax, y, az, bx, y, bz, cx, y, cz);
    sink.colors.push(...ca, ...cb, ...cc);
  } else {
    sink.positions.push(ax, y, az, cx, y, cz, bx, y, bz);
    sink.colors.push(...ca, ...cc, ...cb);
  }
  sink.triangleCount += 1;
}

function pushHorizontalQuadVertexColors(
  sink: GeometrySink,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
  y: number,
  ca: VertexColor,
  cb: VertexColor,
  cc: VertexColor,
  cd: VertexColor,
  terrainConformance?: TerrainConformance,
): void {
  pushHorizontalTriVertexColors(sink, ax, az, bx, bz, cx, cz, y, ca, cb, cc, terrainConformance);
  pushHorizontalTriVertexColors(sink, ax, az, cx, cz, dx, dz, y, ca, cc, cd, terrainConformance);
}

export function pushFlatRibbon(
  sink: GeometrySink,
  points: readonly Vec2[],
  width: number,
  y: number,
  hex: number,
): void {
  pushFlatRibbonTo(points, width, y, hex, () => sink);
}

function createRibbonTint(tintSeed: number, tintScale: number): ((x: number, z: number) => number) | undefined {
  if (tintSeed === 0) return undefined;
  return (x: number, z: number) => {
    const broad = valueNoise2(x * 0.018 + tintSeed * 0.013, z * 0.018 - tintSeed * 0.007);
    const close = valueNoise2(x * 0.065 - tintSeed * 0.017, z * 0.065 + tintSeed * 0.011);
    const grain = valueNoise2(x * 0.31 + tintSeed * 0.019, z * 0.31 - tintSeed * 0.023);
    // Keep vertex tint as a low-amplitude stability layer only. Strong broad/
    // close per-vertex noise becomes faceted diamond quilting once terrain
    // conformance subdivides the ribbon; continuous mineral aggregate detail
    // now comes from the shared world-space hardscape shader instead.
    return tintScale * (1 + (broad - 0.5) * 0.007 + (close - 0.5) * 0.003 + (grain - 0.5) * 0.005);
  };
}

export function pushFlatRibbonTo(
  points: readonly Vec2[],
  width: number,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tintSeed = 0,
  tintScale = 1,
  terrainConformance?: TerrainConformance,
  newCabellBluestoneMetadata = false,
  centralUnitPaverMetadata?: CentralUnitPaverMetadataEmission,
): void {
  const line = cleanPolyline(points);
  if (line.length < 2 || width <= 0) return;
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  const frames = segmentFrames(line);
  if (frames.length !== line.length - 1) return;
  const vertices = ribbonVertices(line, half, frames);
  const tint = createRibbonTint(tintSeed, tintScale);
  const leftTints = new Array<number>(vertices.length).fill(1);
  const rightTints = new Array<number>(vertices.length).fill(1);
  if (tint) {
    for (let i = 0; i < vertices.length; i += 1) {
      const vertex = vertices[i]!;
      leftTints[i] = tint(vertex.leftX, vertex.leftZ);
      rightTints[i] = tint(vertex.rightX, vertex.rightZ);
    }
  }

  // Exact target-key branch for measured central unit-paver fields. Red is a
  // constant negative metadata key; green/blue are affine chainage and lateral
  // physical metres. No continuous vertex tint is applied to these vertices:
  // the color channels are ownership coordinates, not albedo modulation.
  const centralPaverFieldKey = hex === CENTRAL_UNIT_PAVER_FIELD_KEY || hex === CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY;
  const centralPaverLattice = !newCabellBluestoneMetadata
    ? centralUnitPaverMetadata?.lattice ?? (centralPaverFieldKey ? brickPaverLatticeForWidth(width) : null)
    : null;
  const centralPaverHerringboneSubtype = centralUnitPaverMetadata?.herringboneSubtype ?? hex === CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY;
  const centralPaverRed = centralPaverLattice && (centralPaverFieldKey || centralUnitPaverMetadata)
    ? encodeCentralUnitPaverMetadataRed(centralPaverLattice, centralPaverHerringboneSubtype)
    : null;
  let centralPaverLeft: VertexColor[] | null = null;
  let centralPaverRight: VertexColor[] | null = null;
  if (centralPaverLattice && centralPaverRed !== null) {
    const chainage = [0];
    for (let i = 0; i < line.length - 1; i += 1) {
      chainage.push(chainage[i]! + Math.hypot(line[i + 1]![0] - line[i]![0], line[i + 1]![1] - line[i]![1]));
    }
    if (centralUnitPaverMetadata?.coordinateAt) {
      centralPaverLeft = vertices.map((vertex) => {
        const [station, lateral] = centralUnitPaverMetadata.coordinateAt!(vertex.leftX, vertex.leftZ);
        return [centralPaverRed, station, lateral];
      });
      centralPaverRight = vertices.map((vertex) => {
        const [station, lateral] = centralUnitPaverMetadata.coordinateAt!(vertex.rightX, vertex.rightZ);
        return [centralPaverRed, station, lateral];
      });
    } else {
      centralPaverLeft = chainage.map((station) => [centralPaverRed, station, half + centralPaverLattice.fieldHalf]);
      centralPaverRight = chainage.map((station) => [centralPaverRed, station, -half + centralPaverLattice.fieldHalf]);
    }
  }
  if (newCabellBluestoneMetadata) {
    centralPaverLeft = vertices.map((vertex) => newCabellBluestoneVertexColor(vertex.leftX, vertex.leftZ));
    centralPaverRight = vertices.map((vertex) => newCabellBluestoneVertexColor(vertex.rightX, vertex.rightZ));
  }

  for (let i = 0; i < line.length - 1; i += 1) {
    const a = line[i]!;
    const c = line[i + 1]!;
    const va = vertices[i]!;
    const vc = vertices[i + 1]!;
    const mx = (a[0] + c[0]) / 2;
    const mz = (a[1] + c[1]) / 2;
    if (centralPaverLeft && centralPaverRight) {
      pushHorizontalQuadVertexColors(
        sinkFor(mx, mz),
        va.leftX, va.leftZ,
        vc.leftX, vc.leftZ,
        vc.rightX, vc.rightZ,
        va.rightX, va.rightZ,
        y,
        centralPaverLeft[i]!,
        centralPaverLeft[i + 1]!,
        centralPaverRight[i + 1]!,
        centralPaverRight[i]!,
        terrainConformance,
      );
      continue;
    }
    pushHorizontalQuad(
      sinkFor(mx, mz),
      va.leftX, va.leftZ,
      vc.leftX, vc.leftZ,
      vc.rightX, vc.rightZ,
      va.rightX, va.rightZ,
      y,
      r, g, b,
      leftTints[i]!,
      leftTints[i + 1]!,
      rightTints[i + 1]!,
      rightTints[i]!,
      terrainConformance,
    );
  }
}

export function pushFlatRibbonSideBandsTo(
  points: readonly Vec2[],
  innerHalfWidth: number,
  outerHalfWidth: number,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tintSeed = 0,
  tintScale = 1,
  terrainConformance?: TerrainConformance,
): void {
  const line = cleanPolyline(points);
  if (line.length < 2 || innerHalfWidth < 0 || outerHalfWidth <= innerHalfWidth) return;
  const [r, g, b] = colorRGB(hex);
  const frames = segmentFrames(line);
  if (frames.length !== line.length - 1) return;
  const inner = ribbonVertices(line, innerHalfWidth, frames);
  const outer = ribbonVertices(line, outerHalfWidth, frames);
  const tint = createRibbonTint(tintSeed, tintScale);
  const tintAt = (x: number, z: number): number => tint?.(x, z) ?? 1;

  for (let i = 0; i < line.length - 1; i += 1) {
    const next = i + 1;
    const ia = inner[i]!;
    const ic = inner[next]!;
    const oa = outer[i]!;
    const oc = outer[next]!;
    const sink = sinkFor((line[i]![0] + line[next]![0]) / 2, (line[i]![1] + line[next]![1]) / 2);
    pushHorizontalQuad(
      sink,
      ia.leftX, ia.leftZ,
      ic.leftX, ic.leftZ,
      oc.leftX, oc.leftZ,
      oa.leftX, oa.leftZ,
      y,
      r, g, b,
      tintAt(ia.leftX, ia.leftZ) * 1.007,
      tintAt(ic.leftX, ic.leftZ) * 1.007,
      tintAt(oc.leftX, oc.leftZ) * 0.955,
      tintAt(oa.leftX, oa.leftZ) * 0.955,
      terrainConformance,
    );
    pushHorizontalQuad(
      sink,
      oa.rightX, oa.rightZ,
      oc.rightX, oc.rightZ,
      ic.rightX, ic.rightZ,
      ia.rightX, ia.rightZ,
      y,
      r, g, b,
      tintAt(oa.rightX, oa.rightZ) * 0.955,
      tintAt(oc.rightX, oc.rightZ) * 0.955,
      tintAt(ic.rightX, ic.rightZ) * 1.007,
      tintAt(ia.rightX, ia.rightZ) * 1.007,
      terrainConformance,
    );
  }
}

export function pushClosedPerimeterBandTo(
  points: readonly Vec2[],
  width: number,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tintSeed = 0,
  tintScale = 1,
  terrainConformance?: TerrainConformance,
): void {
  const line = cleanPolyline(points);
  if (line.length >= 2) {
    const first = line[0]!;
    const last = line[line.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-7) line.pop();
  }
  if (line.length < 3 || width <= 0) return;

  const frames: SegmentFrame[] = [];
  for (let i = 0; i < line.length; i += 1) {
    const a = line[i]!;
    const b = line[(i + 1) % line.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-7) return;
    frames.push({ dx: dx / length, dz: dz / length, nx: dz / length, nz: -dx / length, length });
  }

  const outsideSide = signedArea(line) >= 0 ? 1 : -1;
  const [r, g, b] = colorRGB(hex);
  const tint = createRibbonTint(tintSeed, tintScale);
  const outer: Array<[number, number]> = [];
  const innerTints = new Array<number>(line.length).fill(1);
  const outerTints = new Array<number>(line.length).fill(1);
  for (let i = 0; i < line.length; i += 1) {
    const point = line[i]!;
    const before = frames[(i + line.length - 1) % line.length]!;
    const after = frames[i]!;
    const [outerX, outerZ] = joinedOffset(point[0], point[1], before, after, outsideSide, width);
    outer.push([outerX, outerZ]);
    if (tint) {
      innerTints[i] = tint(point[0], point[1]);
      outerTints[i] = tint(outerX, outerZ);
    }
  }

  for (let i = 0; i < line.length; i += 1) {
    const next = (i + 1) % line.length;
    const a = line[i]!;
    const c = line[next]!;
    const ao = outer[i]!;
    const co = outer[next]!;
    pushHorizontalQuad(
      sinkFor((a[0] + c[0] + ao[0] + co[0]) / 4, (a[1] + c[1] + ao[1] + co[1]) / 4),
      a[0], a[1],
      c[0], c[1],
      co[0], co[1],
      ao[0], ao[1],
      y,
      r, g, b,
      innerTints[i]! * 1.006,
      innerTints[next]! * 1.006,
      outerTints[next]! * 0.956,
      outerTints[i]! * 0.956,
      terrainConformance,
    );
  }
}

export function pushDashedRibbonTo(
  points: readonly Vec2[],
  width: number,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  dashLength: number,
  gapLength: number,
  lateralOffset = 0,
  endMargin = 0,
  terrainConformance?: TerrainConformance,
): void {
  const line = cleanPolyline(points);
  if (line.length < 2 || width <= 0 || dashLength <= 0 || gapLength < 0) return;
  const frames = segmentFrames(line);
  if (frames.length !== line.length - 1) return;
  let totalLength = 0;
  for (const frame of frames) totalLength += frame.length;
  const startAt = Math.max(0, endMargin);
  const endAt = totalLength - Math.max(0, endMargin);
  if (!(endAt > startAt)) return;

  const [r, g, b] = colorRGB(hex);
  const half = width / 2;
  let position = startAt;
  let inDash = true;
  let dashRemaining = dashLength;
  let gapRemaining = 0;
  let travelled = 0;

  for (let i = 0; i < frames.length && position < endAt; i += 1) {
    const frame = frames[i]!;
    const a = line[i]!;
    const segmentEnd = travelled + frame.length;
    while (position < segmentEnd - 1e-7 && position < endAt - 1e-7) {
      const stateRemaining = inDash ? dashRemaining : gapRemaining;
      const take = Math.min(stateRemaining, segmentEnd - position, endAt - position);
      if (take <= 1e-7) {
        position = segmentEnd;
        break;
      }
      const s0 = position - travelled;
      const s1 = s0 + take;
      if (inDash) {
        const cx0 = a[0] + frame.dx * s0 + frame.nx * lateralOffset;
        const cz0 = a[1] + frame.dz * s0 + frame.nz * lateralOffset;
        const cx1 = a[0] + frame.dx * s1 + frame.nx * lateralOffset;
        const cz1 = a[1] + frame.dz * s1 + frame.nz * lateralOffset;
        pushHorizontalQuad(
          sinkFor((cx0 + cx1) / 2, (cz0 + cz1) / 2),
          cx0 + frame.nx * half, cz0 + frame.nz * half,
          cx1 + frame.nx * half, cz1 + frame.nz * half,
          cx1 - frame.nx * half, cz1 - frame.nz * half,
          cx0 - frame.nx * half, cz0 - frame.nz * half,
          y,
          r, g, b,
          1, 1, 1, 1,
          terrainConformance,
        );
      }
      position += take;
      if (inDash) {
        dashRemaining -= take;
        if (dashRemaining <= 1e-7) {
          inDash = false;
          gapRemaining = gapLength;
          dashRemaining = 0;
        }
      } else {
        gapRemaining -= take;
        if (gapRemaining <= 1e-7) {
          inDash = true;
          dashRemaining = dashLength;
          gapRemaining = 0;
        }
      }
    }
    travelled = segmentEnd;
  }
}

export function pushWallStrip(
  sink: GeometrySink,
  points: readonly Vec2[],
  width: number,
  height: number,
  hex: number,
  baseY = 0,
  cap = true,
): void {
  pushWallStripTo(points, width, height, hex, baseY, () => sink, cap);
}

export function pushWallStripTo(
  points: readonly Vec2[],
  width: number,
  height: number,
  hex: number,
  baseY: number,
  sinkFor: SinkResolver,
  cap = true,
): void {
  if (points.length < 2 || width <= 0 || height <= 0) return;
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  const topY = baseY + height;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const c = points[i + 1]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    const a1x = a[0] + nx * half;
    const a1z = a[1] + nz * half;
    const a2x = a[0] - nx * half;
    const a2z = a[1] - nz * half;
    const c1x = c[0] + nx * half;
    const c1z = c[1] + nz * half;
    const c2x = c[0] - nx * half;
    const c2z = c[1] - nz * half;
    const sink = sinkFor((a[0] + c[0]) / 2, (a[1] + c[1]) / 2);
    pushQuad(sink, a1x, baseY, a1z, c1x, baseY, c1z, c1x, topY, c1z, a1x, topY, a1z, nx, 0, nz, r, g, b);
    pushQuad(sink, c2x, baseY, c2z, a2x, baseY, a2z, a2x, topY, a2z, c2x, topY, c2z, -nx, 0, -nz, r, g, b);
    if (cap) pushQuad(sink, a1x, topY, a1z, c1x, topY, c1z, c2x, topY, c2z, a2x, topY, a2z, 0, 1, 0, r, g, b);
  }
}
