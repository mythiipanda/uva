import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, GLASS, ROOF_DARK, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import {
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";
import { pushBeamBetween } from "./classical";

const DOOR_DARK = 0x1d2428;
const BRICK_SHADOW = 0x573027;
const LIMESTONE = 0xcfc7b6;

interface KerchofFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface UvExtents {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

function frameFromFootprint(ring: readonly Vec2[]): KerchofFrame {
  let bestLength = -1;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > bestLength) {
      bestLength = length;
      ux = dx / length;
      uz = dz / length;
    }
  }
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  const vx = uz;
  const vz = -ux;
  return { ux, uz, vx, vz };
}

function xzOf(frame: KerchofFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvOf(frame: KerchofFrame, point: readonly number[]): [number, number] {
  return [point[0]! * frame.ux + point[1]! * frame.uz, point[0]! * frame.vx + point[1]! * frame.vz];
}

function uvExtents(frame: KerchofFrame, ring: readonly Vec2[]): UvExtents {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of ring) {
    const [u, v] = uvOf(frame, point);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

function uvRing(frame: KerchofFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function pushUvBox(
  sink: Sink,
  frame: KerchofFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  y0: number,
  y1: number,
  hex: number,
  capHex = hex,
  cap = true,
): void {
  const ring = uvRing(frame, u0, v0, u1, v1);
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1, capHex);
}

function facadeV(frame: KerchofFrame, u0: number, u1: number, v: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, (u0 + u1) / 2, v);
  return {
    index: 0,
    x,
    z,
    tx: frame.ux,
    tz: frame.uz,
    nx: frame.vx * outwardSign,
    nz: frame.vz * outwardSign,
    length: Math.abs(u1 - u0),
  };
}

function facadeU(frame: KerchofFrame, v0: number, v1: number, u: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, u, (v0 + v1) / 2);
  return {
    index: 0,
    x,
    z,
    tx: frame.vx,
    tz: frame.vz,
    nx: frame.ux * outwardSign,
    nz: frame.uz * outwardSign,
    length: Math.abs(v1 - v0),
  };
}

function normal3(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): [number, number, number] {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const x = aby * acz - abz * acy;
  const y = abz * acx - abx * acz;
  const z = abx * acy - aby * acx;
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function pushQuadAuto(
  sink: Sink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  hex: number,
  tint = 1,
): void {
  const normal = normal3(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const [r, g, bl] = colorRGB(hex);
  pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
}

function pushTriAuto(
  sink: Sink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  hex: number,
  tint = 1,
): void {
  const normal = normal3(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const [r, g, bl] = colorRGB(hex);
  pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
}

function point3(frame: KerchofFrame, u: number, v: number, y: number): [number, number, number] {
  const [x, z] = xzOf(frame, u, v);
  return [x, y, z];
}

function pushCrossGableRoof(
  sink: Sink,
  frame: KerchofFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  baseY: number,
  peakY: number,
): void {
  const uc = (u0 + u1) / 2;
  const inset = 0.22;
  const a0 = point3(frame, u0 - inset, v0 - inset, baseY);
  const a1 = point3(frame, u0 - inset, v1 + inset, baseY);
  const b0 = point3(frame, u1 + inset, v0 - inset, baseY);
  const b1 = point3(frame, u1 + inset, v1 + inset, baseY);
  const r0 = point3(frame, uc, v0 - inset, peakY);
  const r1 = point3(frame, uc, v1 + inset, peakY);
  pushQuadAuto(sink, a0, a1, r1, r0, ROOF_SLATE, 0.95);
  pushQuadAuto(sink, b1, b0, r0, r1, ROOF_SLATE, 0.9);
}

function pushGableFace(
  solid: Sink,
  frame: KerchofFrame,
  u0: number,
  u1: number,
  v: number,
  outwardSign: 1 | -1,
  baseY: number,
  peakY: number,
): void {
  const uc = (u0 + u1) / 2;
  const out = outwardSign * 0.055;
  const left = point3(frame, u0, v + out, baseY);
  const right = point3(frame, u1, v + out, baseY);
  const apex = point3(frame, uc, v + out, peakY);
  const nx = frame.vx * outwardSign;
  const nz = frame.vz * outwardSign;
  const [r, g, b] = colorRGB(BRICK);
  const cross = normal3(left[0], left[1], left[2], right[0], right[1], right[2], apex[0], apex[1], apex[2]);
  const flip = cross[0] * nx + cross[2] * nz < 0;
  if (flip) pushTri(solid, left[0], left[1], left[2], apex[0], apex[1], apex[2], right[0], right[1], right[2], nx, 0, nz, r, g, b);
  else pushTri(solid, left[0], left[1], left[2], right[0], right[1], right[2], apex[0], apex[1], apex[2], nx, 0, nz, r, g, b);
  pushBeamBetween(solid, left, apex, 0.15, TRIM_WHITE);
  pushBeamBetween(solid, apex, right, 0.15, TRIM_WHITE);
  pushBeamBetween(solid, left, right, 0.13, TRIM_WHITE);
}

function pushOculus(
  solid: Sink,
  glazing: Sink,
  frame: KerchofFrame,
  u: number,
  v: number,
  outwardSign: 1 | -1,
  centerY: number,
): void {
  const nx = frame.vx * outwardSign;
  const nz = frame.vz * outwardSign;
  for (const [sink, rx, ry, outward, hex] of [
    [solid, 0.82, 0.62, 0.075, TRIM_WHITE],
    [glazing, 0.62, 0.44, 0.095, GLASS],
  ] as const) {
    const center = point3(frame, u, v + outwardSign * outward, centerY);
    const segments = 8;
    const [r, g, b] = colorRGB(hex);
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI * 2;
      const a1 = ((segment + 1) / segments) * Math.PI * 2;
      const p0 = point3(
        frame,
        u + Math.cos(a0) * rx,
        v + outwardSign * outward,
        centerY + Math.sin(a0) * ry,
      );
      const p1 = point3(
        frame,
        u + Math.cos(a1) * rx,
        v + outwardSign * outward,
        centerY + Math.sin(a1) * ry,
      );
      pushTri(sink, center[0], center[1], center[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], nx, 0, nz, r, g, b);
    }
  }
}

function pushKerchofWindow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  along: number,
  centerY: number,
  width = 0.92,
  height = 1.72,
  detailed = false,
): void {
  pushPanel(solid, facade, along, centerY, width + 0.24, height + 0.24, 0.038, TRIM_WHITE, 0.96);
  pushPanel(glazing, facade, along, centerY, width, height, 0.066, GLASS, 0.94);
  if (detailed) {
    pushPanel(solid, facade, along, centerY, width, 0.052, 0.083, TRIM_WHITE, 1);
    pushPanel(solid, facade, along, centerY, 0.052, height, 0.086, TRIM_WHITE, 1);
  }
}

function addWindowRow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  u0: number,
  u1: number,
  count: number,
  centerY: number,
  width = 0.92,
  height = 1.72,
): void {
  const margin = 2.15;
  const usable = Math.max(1, u1 - u0 - margin * 2);
  for (let index = 0; index < count; index += 1) {
    const u = u0 + margin + usable * (count === 1 ? 0.5 : index / (count - 1));
    const along = u - (u0 + u1) / 2;
    pushKerchofWindow(solid, glazing, facade, along, centerY, width, height);
  }
}

function addEntablature(solid: Sink, facade: FacadeFrame, wallY: number): void {
  pushPanel(solid, facade, 0, wallY - 0.48, facade.length - 0.28, 0.68, 0.045, TRIM_WHITE, 0.97);
  pushBoxFrame(solid, facade, 0, 0.015, facade.length + 0.08, 0.25, wallY - 0.08, wallY + 0.12, COLUMN_WHITE);
}

function addWaterTable(solid: Sink, facade: FacadeFrame, centerY = 0.72): void {
  pushPanel(solid, facade, 0, centerY, facade.length - 0.2, 0.46, 0.035, BRICK_SHADOW, 0.95);
  pushBoxFrame(solid, facade, 0, 0.012, facade.length + 0.04, 0.18, centerY + 0.14, centerY + 0.31, BRICK_DARK);
}

function addPortico(
  solid: Sink,
  glazing: Sink,
  frame: KerchofFrame,
  centerU: number,
  northV: number,
  baseY: number,
): void {
  const facade = facadeV(frame, centerU - 5.35, centerU + 5.35, northV + 0.04, 1);
  const roofY0 = baseY + 2.42;
  const roofY1 = baseY + 2.86;
  pushUvBox(solid, frame, centerU - 5.15, northV - 0.12, centerU + 5.15, northV + 0.82, roofY0, roofY1, TRIM_WHITE, COLUMN_WHITE, true);
  pushUvBox(solid, frame, centerU - 5.32, northV - 0.18, centerU + 5.32, northV + 0.92, roofY1, roofY1 + 0.16, COLUMN_WHITE, COLUMN_WHITE, true);

  for (const offset of [-3.62, -1.22, 1.22, 3.62]) {
    const u = centerU + offset;
    pushUvBox(solid, frame, u - 0.17, northV + 0.45, u + 0.17, northV + 0.79, baseY, roofY0, COLUMN_WHITE, COLUMN_WHITE, false);
    pushUvBox(solid, frame, u - 0.28, northV + 0.36, u + 0.28, northV + 0.88, baseY - 0.22, baseY + 0.02, LIMESTONE, LIMESTONE, false);
    pushUvBox(solid, frame, u - 0.26, northV + 0.37, u + 0.26, northV + 0.87, roofY0 - 0.18, roofY0 + 0.02, COLUMN_WHITE, COLUMN_WHITE, false);
  }

  pushPanel(solid, facade, 0, baseY + 1.15, 2.35, 2.55, 0.07, TRIM_WHITE, 0.98);
  pushPanel(glazing, facade, 0, baseY + 1.08, 1.72, 2.18, 0.105, DOOR_DARK, 0.95);
  pushPanel(solid, facade, 0, baseY + 1.08, 0.06, 2.18, 0.125, TRIM_WHITE, 1);
  pushPanel(glazing, facade, 0, baseY + 2.0, 1.6, 0.38, 0.112, GLASS, 0.96);
  for (const offset of [-3.15, 3.15]) {
    pushKerchofWindow(solid, glazing, facade, offset, baseY + 1.22, 1.02, 1.74, true);
  }

  for (const step of [0, 1, 2]) {
    const depth = 0.48;
    const v0 = northV + 0.95 + step * depth;
    pushUvBox(solid, frame, centerU - 3.7 - step * 0.18, v0, centerU + 3.7 + step * 0.18, v0 + depth + 0.03, baseY - 0.42 - step * 0.2, baseY - 0.14 - step * 0.2, STONE, STONE, true);
  }
}

function addFacadeRhythm(
  solid: Sink,
  glazing: Sink,
  frame: KerchofFrame,
  wallY: number,
): void {
  const westNorth = facadeV(frame, -30.35, -2.05, 3.1, 1);
  const eastNorth = facadeV(frame, 9.85, 37.8, 1.82, 1);
  const south = facadeV(frame, -30.35, 37.8, -10.43, -1);
  const centerNorth = facadeV(frame, -1.55, 9.45, 6.38, 1);
  const centerSouth = facadeV(frame, -1.55, 9.45, -10.47, -1);
  const centerU = 3.95;

  for (const y of [2.05, 5.1, 8.1, 10.95]) {
    addWindowRow(solid, glazing, westNorth, -30.35, -2.05, 8, y);
    addWindowRow(solid, glazing, eastNorth, 9.85, 37.8, 8, y);
    addWindowRow(solid, glazing, south, -30.35, -2.05, 8, y);
    addWindowRow(solid, glazing, south, 9.85, 37.8, 8, y);
  }
  for (const y of [8.1, 10.95]) {
    for (const u of [centerU - 3.1, centerU, centerU + 3.1]) {
      pushKerchofWindow(solid, glazing, centerNorth, u - centerU, y, 0.98, 1.78);
      pushKerchofWindow(solid, glazing, centerSouth, u - centerU, y, 0.98, 1.78);
    }
  }
  for (const y of [2.05, 5.1]) {
    for (const u of [centerU - 3.1, centerU, centerU + 3.1]) {
      pushKerchofWindow(solid, glazing, centerSouth, u - centerU, y, 0.98, 1.74);
    }
  }

  for (const side of [-1, 1] as const) {
    const end = side < 0
      ? facadeU(frame, -10.1, 2.75, -30.62, -1)
      : facadeU(frame, -10.1, 1.5, 38.02, 1);
    for (const y of [8.1, 10.95]) {
      for (const along of [-2.3, 2.3]) pushKerchofWindow(solid, glazing, end, along, y, 0.86, 1.58);
    }
    addEntablature(solid, end, wallY);
    addWaterTable(solid, end);
  }

  for (const facade of [westNorth, eastNorth, centerNorth, centerSouth]) addEntablature(solid, facade, wallY);
  addEntablature(solid, facadeV(frame, -30.35, -2.05, -10.43, -1), wallY);
  addEntablature(solid, facadeV(frame, 9.85, 37.8, -10.43, -1), wallY);
  for (const facade of [westNorth, eastNorth, centerNorth, centerSouth]) addWaterTable(solid, facade);
  addWaterTable(solid, facadeV(frame, -30.35, -2.05, -10.43, -1));
  addWaterTable(solid, facadeV(frame, 9.85, 37.8, -10.43, -1));
}

export function buildKerchofHallLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = localRing(building, cx, cz, 69, 13, 0.025);
  const frame = frameFromFootprint(localOuter);
  const extents = uvExtents(frame, localOuter);
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 2.2 };
  const skirtDepth = Math.max(2.2, pad.skirtDepth);
  const measuredHeight = MEASURED_BUILDING_HEIGHT_BY_ID.get(building?.id ?? "w44528119")?.heightMeters ?? building?.height ?? 12.3;
  const wallY = measuredHeight;
  const roofPeakY = wallY + 3.05;

  const solid = createSink();
  const glazing = createSink();

  pushExtrudedWalls(solid, localOuter, -skirtDepth, wallY, BRICK, -0.018);
  pushExtrudedWalls(solid, localOuter, -skirtDepth, 0.92, BRICK_DARK, -0.045);

  const wingBase = wallY + 0.03;
  const wingPeak = wallY + 2.05;
  pushHipRoof(solid, uvRing(frame, -30.9, -10.75, -1.45, 3.32), wingBase, wingPeak - wingBase, ROOF_SLATE, ROOF_DARK);
  pushHipRoof(solid, uvRing(frame, 9.35, -10.75, 38.32, 2.1), wingBase, wingPeak - wingBase, ROOF_SLATE, ROOF_DARK);
  pushCrossGableRoof(solid, frame, -1.72, -10.55, 9.62, 6.52, wallY + 0.08, roofPeakY);
  pushGableFace(solid, frame, -1.72, 9.62, 6.43, 1, wallY, roofPeakY);
  pushGableFace(solid, frame, -1.72, 9.62, -10.48, -1, wallY, roofPeakY);
  pushOculus(solid, glazing, frame, 3.95, 6.49, 1, wallY + 1.46);
  pushOculus(solid, glazing, frame, 3.95, -10.54, -1, wallY + 1.46);

  for (const u of [-1.15, 9.05]) {
    pushUvBox(solid, frame, u - 0.34, -1.6, u + 0.34, -0.9, wingPeak - 0.2, roofPeakY + 0.05, BRICK_DARK, BRICK_DARK, true);
    pushUvBox(solid, frame, u - 0.43, -1.69, u + 0.43, -0.81, roofPeakY + 0.02, roofPeakY + 0.22, BRICK_DARK, BRICK_DARK, true);
  }

  addFacadeRhythm(solid, glazing, frame, wallY);
  addPortico(solid, glazing, frame, 3.95, 6.38, 2.65);

  finishLandmark(
    group,
    "landmark-kerchof-hall",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      osmWayId: "w44528119",
      georgianFederalDormitoryMassing: true,
      longRectangularDoubleLoadedBar: true,
      centralPedimentedPavilion: true,
      pedimentOculus: true,
      tuscanInspiredNorthPortico: true,
      flemishBondBrickWaterTableCue: true,
      moldedBrickWaterTable: true,
      classicalEntablature: true,
      punchedWoodSashRhythm: true,
      crossGabledSlateRoof: true,
      lowHippedWingRoofs: true,
      pairedBrickChimneys: 2,
      measuredHeightEvidence: MEASURED_BUILDING_HEIGHT_BY_ID.has(building?.id ?? "w44528119"),
      uncertainty: "interior plan, exact sash muntin count, portico joinery, chimney caps, and roof pitch are simplified; no Kerchof-specific lidar roof-plane decomposition was available",
    },
    [
      "OpenStreetMap way/44528119 — measured university-building footprint, name=Kerchof Hall, building:levels=2 tag retained as source evidence but not treated as a reliable above-grade floor count",
      "https://officearchitect.virginia.edu/sites/officearchitect/files/2025-06/2025UVAHPFPBuildInvForms.pdf — Kerchof Hall inventory form, pp. 422-424: 1956, Johnson Craven and Gibson, Georgian/Federal attributes, red brick and white trim, Flemish bond, molded brick water table, central pedimented pavilion with oculus, classical entablature, Tuscan-inspired north portico, wood sash windows, double-loaded corridors",
      "Kerchof Hall north/south elevations and first-floor plan, February 18, 1957, reproduced in the 2025 UVA Historic Preservation Framework Plan building inventory — massing, central pavilion, portico, chimneys, repetitive sash rhythm, and roof orientation",
      "https://officearchitect.virginia.edu/sites/officearchitect/files/2025-06/2025UVAHPFP.pdf — postwar UVA context: JAG dormitory use, Colonial Revival red-brick/white-trim tradition, and circular-head masonry motifs",
      "The Army Lawyer, Military Justice's New Blueprint (2019) — the built JAG quarters became Kerchof Hall: a simple rectangle four stories tall, now the mathematics department",
      "in-repo measured building height evidence w44528119 — confidence-100 measured peak cohort value used to bound the roofscape at 12.3 m",
    ],
    {
      evidenceQuality: "measured-osm-footprint-and-height-plus-historic-elevations; facade-detail-derived-not-dimensioned",
      provenance: {
        measured: "OSM way footprint, in-repo measured height evidence, terrain pad",
        derived: "long-axis facade frame, north/south facade orientation, central projection extents, terrain skirt depth",
        inferred: "three principal raised floors with downhill exposed lower level, repetitive double-loaded dormitory sash rhythm, low hipped wing roofs, and through cross-gabled central pavilion",
        authoredDesign: "low-poly simplification of Flemish bond coloration, sash muntins, Tuscan columns, portico joinery, oculus rings, entablature projection, chimneys, and roof junctions",
        uncertainty: [
          "the OSM building:levels=2 tag conflicts with the historic four-story description and three-story permit-era descriptions, so the facade uses the elevation drawings and the four-story historical description rather than the tag count",
          "the exact roof pitch and hidden valley geometry are inferred because the scanned elevations are faint and no measured roof-plane decomposition is available",
          "the portico is dimensioned from the OSM projection and scaled elevation rhythm, not from a CAD elevation",
        ],
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          wallTopY: wallY,
          measuredWallHeightMeters: measuredHeight,
          modeledRoofPeakY: roofPeakY,
          uvExtents: extents,
        },
      },
      includeTriangleBudget: true,
    },
  );
}
