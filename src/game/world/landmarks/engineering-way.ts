import type * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import { BENCH_WOOD, BRICK, BRICK_DARK, COLUMN_WHITE, CONCRETE, GLASS, GRASS_DARK, ROOF_DARK, ROOF_SLATE, TREE_TRUNK, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuadHex, pushTri } from "../../render/merge";
import { pushBeamBetween, pushClassicalColumn, pushOrientedBox } from "./classical";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  longestEdge,
  nearestEdge,
  projectAlong,
  pushArchedWindow,
  pushFacadeBox,
  pushOrientedSteps,
  pushPanel,
  type FacadeEdge,
} from "./fabric";

export const ENGINEERING_WAY_BUILDING_IDS = {
  thornton: "r330904",
  olsson: "w44528325",
  wilsdorf: "w44528451",
} as const;

const ENGINEERING_EVIDENCE = {
  thornton: [
    "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEng_SelfGuidedTour_Summer2025_WEB.pdf",
    "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEngineering_Map-Handout_Summer2025_WEB.pdf",
    "https://commons.wikimedia.org/wiki/File:Thornton_Hall_University_of_Virginia_2007.jpg",
    "https://www.openstreetmap.org/relation/330904",
  ],
  olsson: [
    "https://engineering.virginia.edu/about-our-school/visit-us",
    "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEngineering_Map-Handout_Summer2025_WEB.pdf",
    "https://commons.wikimedia.org/wiki/File:Olsson_Hall_University_of_Virginia_2007.jpg",
    "https://www.openstreetmap.org/way/44528325",
  ],
  wilsdorf: [
    "https://www.rfd.com/projects/detail/wilsdorf_hall",
    "https://www.engr.psu.edu/AE/THESIS/portfolios/2005/lmm273/final%20report/general%20project%20data.pdf",
    "https://www.engr.psu.edu/ae/Thesis/portfolios/2005/lmm273/Martynuska%20FINAL%20PRESENTATION.pdf",
    "https://www.openstreetmap.org/way/44528451",
  ],
} as const;

function flipEdge(edge: FacadeEdge): FacadeEdge {
  return { ...edge, nx: -edge.nx, nz: -edge.nz };
}

function baseYFor(building: WorldBuilding, terrain?: TerrainSampler): number {
  return terrain ? measureTerrainPad(terrain, building.footprint).base : 0;
}

type Sink = ReturnType<typeof createSink>;
type Point3 = readonly [number, number, number];

const COURT_TURF = 0x5f653b;
const COURT_BRICK = 0x83503f;
const COURT_EVERGREEN = 0x344f31;
const COURT_OLIVE_SHRUB = 0x59643d;
const COURT_GLASS_RECESS = 0x24383f;
const WILSDORF_METAL_ROOF = 0x76828c;

function facadePoint3(edge: FacadeEdge, along: number, outward: number, y: number): Point3 {
  const [x, z] = facadePoint(edge, along, outward);
  return [x, y, z];
}

function normalFor(a: Point3, b: Point3, c: Point3): Point3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
}

function pushTriFacing(
  sink: Sink,
  a: Point3,
  b: Point3,
  c: Point3,
  nx: number,
  ny: number,
  nz: number,
  hex: number,
  tint = 1,
): void {
  const normal = normalFor(a, b, c);
  const flip = normal[0] * nx + normal[1] * ny + normal[2] * nz < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], nx, ny, nz, r * tint, g * tint, bl * tint);
  else pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], nx, ny, nz, r * tint, g * tint, bl * tint);
}

/** Closed triangular gable prism oriented to a facade. The triangular end is
 * at the outer portico edge and the ridge runs back to the wall, so the
 * pediment reads as a roof volume rather than a floating triangular decal. */
function pushFacadeGablePrism(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  depth: number,
  y0: number,
  apexY: number,
  faceHex: number,
  roofHex: number,
): void {
  const half = width / 2;
  for (const [outward, sign] of [[depth, 1], [0.02, -1]] as const) {
    const left = facadePoint3(edge, along - half, outward, y0);
    const right = facadePoint3(edge, along + half, outward, y0);
    const apex = facadePoint3(edge, along, outward, apexY);
    pushTriFacing(sink, left, right, apex, edge.nx * sign, 0, edge.nz * sign, faceHex, 0.98);
  }
  for (const side of [-1, 1]) {
    const frontEave = facadePoint3(edge, along + side * half, depth, y0);
    const backEave = facadePoint3(edge, along + side * half, 0.02, y0);
    const backApex = facadePoint3(edge, along, 0.02, apexY);
    const frontApex = facadePoint3(edge, along, depth, apexY);
    const normal = normalFor(frontEave, backEave, backApex);
    const upward: Point3 = normal[1] >= 0 ? normal : [-normal[0], -normal[1], -normal[2]];
    pushQuadHex(sink, frontEave, backEave, backApex, frontApex, upward, roofHex, 0.96);
  }
}

/** Solid stair run beginning outside a landing. Every tread extends below the
 * sampled grade, so slope variation buries the bottom rather than exposing a
 * floating slab edge. */
function pushGroundedStairRun(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  startOutward: number,
  width: number,
  depth: number,
  stepCount: number,
  gradeY: number,
  topY: number,
  hex: number,
  terrain?: TerrainSampler,
): void {
  const stepDepth = depth / stepCount;
  const rise = (topY - gradeY) / stepCount;
  for (let step = 0; step < stepCount; step += 1) {
    const outward = startOutward + stepDepth * step;
    const top = topY - rise * step;
    let bottom = gradeY - 0.35;
    if (terrain) {
      for (const side of [-1, 1]) {
        for (const end of [0.04, 0.96]) {
          const [x, z] = facadePoint(edge, along + side * (width + step * 0.16) * 0.44, outward + stepDepth * end);
          bottom = Math.min(bottom, terrain.sampleHeight(x, z) - 0.16);
        }
      }
    }
    pushFacadeBox(sink, edge, along, outward, width + step * 0.16, stepDepth + 0.045, bottom, top, hex);
  }
}

function pushStairHandrails(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  startOutward: number,
  depth: number,
  gradeY: number,
  topY: number,
): void {
  for (const side of [-1, 1]) {
    const railAlong = along + side * (width / 2 + 0.12);
    const bottom = facadePoint3(edge, railAlong, startOutward + depth - 0.12, gradeY + 0.88);
    const top = facadePoint3(edge, railAlong, startOutward + 0.12, topY + 0.88);
    pushBeamBetween(sink, bottom, top, 0.045, ROOF_DARK);
    for (const [outward, y] of [
      [startOutward + depth - 0.12, gradeY],
      [startOutward + depth * 0.52, gradeY + (topY - gradeY) * 0.48],
      [startOutward + 0.12, topY],
    ] as const) {
      const postBase = facadePoint3(edge, railAlong, outward, y);
      const postTop = facadePoint3(edge, railAlong, outward, y + 0.88);
      pushBeamBetween(sink, postBase, postTop, 0.04, ROOF_DARK);
    }
  }
}

/** Short terrain-following ground strips used only for immediate landmark
 * thresholds and planting edges. Segments are sampled at their corners and
 * buried slightly so sloping grass cannot expose a floating underside. */
function pushGroundedFacadeStrip(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  startOutward: number,
  endOutward: number,
  width: number,
  hex: number,
  terrain: TerrainSampler | undefined,
  lift = 0.035,
  endAlong = along,
  endWidth = width,
): void {
  const length = endOutward - startOutward;
  const segments = Math.max(1, Math.ceil(length / 2.2));
  const segmentDepth = length / segments;
  for (let segment = 0; segment < segments; segment += 1) {
    const outward = startOutward + segmentDepth * segment;
    const centerOutward = outward + segmentDepth / 2;
    const fraction = (segment + 0.5) / segments;
    const segmentAlong = along + (endAlong - along) * fraction;
    const segmentWidth = width + (endWidth - width) * fraction;
    let ground: number | null = null;
    if (terrain) {
      for (const side of [-1, 1]) {
        for (const end of [-1, 1]) {
          const [x, z] = facadePoint(edge, segmentAlong + side * segmentWidth * 0.42, centerOutward + end * segmentDepth * 0.42);
          const sample = terrain.sampleHeight(x, z);
          ground = ground === null ? sample : Math.min(ground, sample);
        }
      }
    }
    const y = ground ?? 0;
    pushFacadeBox(sink, edge, segmentAlong, outward, segmentWidth, segmentDepth + 0.035, y - 0.055, y + lift, hex);
  }
}


function terrainY(terrain: TerrainSampler | undefined, x: number, z: number, fallback = 0): number {
  return terrain ? terrain.sampleHeight(x, z) : fallback;
}

/** Emit a triangle using its measured face normal. The mounds and sloped
 * ground fragments are intentionally faceted, so flat geometric normals are
 * more truthful than forcing every surface to read as a horizontal decal. */
function pushAutoTri(sink: Sink, a: Point3, b: Point3, c: Point3, hex: number, tint = 1): void {
  const normal = normalFor(a, b, c);
  pushTriFacing(sink, a, b, c, normal[0], normal[1], normal[2], hex, tint);
}

/** Terrain-following muted turf confined exactly to Thornton's measured
 * courtyard hole. The coarse radial tessellation preserves the irregular OSM
 * boundary while introducing restrained value variation instead of the shared
 * bright-green lawn field. */
function pushCourtyardTurf(
  sink: Sink,
  courtyard: readonly (readonly [number, number])[],
  terrain: TerrainSampler | undefined,
  fallbackY: number,
): void {
  if (courtyard.length < 3) return;
  const cx = courtyard.reduce((total, point) => total + point[0], 0) / courtyard.length;
  const cz = courtyard.reduce((total, point) => total + point[1], 0) / courtyard.length;
  const lift = 0.085;
  const subdivisions = 4;
  const pointAt = (point: readonly [number, number], fraction: number): Point3 => {
    const x = cx + (point[0] - cx) * fraction;
    const z = cz + (point[1] - cz) * fraction;
    return [x, terrainY(terrain, x, z, fallbackY) + lift, z];
  };
  const center: Point3 = [cx, terrainY(terrain, cx, cz, fallbackY) + lift, cz];
  for (let sector = 0; sector < courtyard.length; sector += 1) {
    const a = courtyard[sector]!;
    const b = courtyard[(sector + 1) % courtyard.length]!;
    for (let ring = 1; ring <= subdivisions; ring += 1) {
      const outer0 = pointAt(a, ring / subdivisions);
      const outer1 = pointAt(b, ring / subdivisions);
      if (ring === 1) {
        pushAutoTri(sink, center, outer0, outer1, COURT_TURF, 0.97);
      } else {
        const inner0 = pointAt(a, (ring - 1) / subdivisions);
        const inner1 = pointAt(b, (ring - 1) / subdivisions);
        pushAutoTri(sink, inner0, outer0, outer1, COURT_TURF, 0.97);
        pushAutoTri(sink, inner0, outer1, inner1, COURT_TURF, 0.97);
      }
    }
  }
}

/** Flat terrain-following walk surface. It uses two triangles per short segment
 * instead of a boxed slab, keeping the brick approach legible without spending
 * the landmark budget on buried underside geometry. */
function pushGroundedFlatWalk(
  sink: Sink,
  edge: FacadeEdge,
  startAlong: number,
  startOutward: number,
  endAlong: number,
  endOutward: number,
  width: number,
  hex: number,
  terrain: TerrainSampler | undefined,
  lift = 0.11,
  lateralOffset = 0,
  fallbackY = 0,
): void {
  const [sx0, sz0] = facadePoint(edge, startAlong, startOutward);
  const [ex0, ez0] = facadePoint(edge, endAlong, endOutward);
  const dx0 = ex0 - sx0;
  const dz0 = ez0 - sz0;
  const length = Math.hypot(dx0, dz0);
  if (length <= 0.01) return;
  const dx = dx0 / length;
  const dz = dz0 / length;
  const wx = -dz;
  const wz = dx;
  const sx = sx0 + wx * lateralOffset;
  const sz = sz0 + wz * lateralOffset;
  const segments = Math.max(1, Math.ceil(length / 3.3));
  const segmentLength = length / segments;
  for (let segment = 0; segment < segments; segment += 1) {
    const d0 = segment * segmentLength;
    const d1 = (segment + 1) * segmentLength;
    const corner = (distance: number, side: number): Point3 => {
      const x = sx + dx * distance + wx * side * width * 0.5;
      const z = sz + dz * distance + wz * side * width * 0.5;
      return [x, terrainY(terrain, x, z, fallbackY) + lift, z];
    };
    pushQuadHex(sink, corner(d0, -1), corner(d0, 1), corner(d1, 1), corner(d1, -1), [0, 1, 0], hex, 0.92 + (segment % 4) * 0.022);
  }
}

/** Low-poly irregular shrub mound, grounded by a slightly buried lower ring.
 * Deterministic radius variation keeps the foundation planting uneven without
 * introducing a runtime random source or depending on the global vegetation system. */
function pushShrubMound(
  sink: Sink,
  x: number,
  z: number,
  groundY: number,
  radius: number,
  height: number,
  hex: number,
  seed: number,
  tint = 1,
): void {
  const sides = 4;
  const middle: Point3[] = [];
  const upper: Point3[] = [];
  for (let side = 0; side < sides; side += 1) {
    const angle = seed * 0.37 + (side / sides) * Math.PI * 2;
    const irregular = 0.84 + (((seed * 17 + side * 11) % 7) / 6) * 0.22;
    const rx = radius * irregular * (1 + ((seed + side) % 3) * 0.045);
    const rz = radius * (1.04 - ((seed + side * 2) % 3) * 0.04) * irregular;
    const sx = Math.sin(angle);
    const cz = Math.cos(angle);
    middle.push([x + sx * rx, groundY - 0.035, z + cz * rz]);
    upper.push([x + sx * rx * 0.68, groundY + height * 0.78, z + cz * rz * 0.68]);
  }
  const top: Point3 = [
    x + Math.sin(seed * 1.7) * radius * 0.12,
    groundY + height,
    z + Math.cos(seed * 1.3) * radius * 0.12,
  ];
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    pushAutoTri(sink, middle[side]!, middle[next]!, upper[next]!, hex, tint * 0.9);
    pushAutoTri(sink, middle[side]!, upper[next]!, upper[side]!, hex, tint * 0.96);
    pushAutoTri(sink, upper[side]!, upper[next]!, top, hex, tint * 1.02);
  }
}

function pushCourtyardBench(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  outward: number,
  terrain: TerrainSampler | undefined,
  fallbackY: number,
): void {
  const [cx, cz] = facadePoint(edge, along, outward);
  const ground = terrainY(terrain, cx, cz, fallbackY);
  const seatY = ground + 0.43;
  // Backless courtyard benches use solid masonry end supports rather than thin
  // floating rails. The wood seat is long enough to read as shared occupation
  // in the walking view, and both supports are sunk slightly into the turf.
  const lengthX = edge.tx;
  const lengthZ = edge.tz;
  pushOrientedBox(sink, cx, cz, lengthX, lengthZ, 1.95, 0.56, seatY, seatY + 0.12, BENCH_WOOD);
  for (const end of [-0.72, 0.72]) {
    const sx = cx + lengthX * end;
    const sz = cz + lengthZ * end;
    const supportGround = terrainY(terrain, sx, sz, ground) - 0.045;
    pushOrientedBox(sink, sx, sz, lengthX, lengthZ, 0.26, 0.62, supportGround, seatY + 0.02, CONCRETE, false);
  }
}

/** Dark recessed rectangular-and-round-arch opening with physical jambs,
 * imposts, arch rim, keystone, sill/threshold, and simple door mullions. */
function pushArchedEntrance(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
): void {
  const radius = width / 2;
  const springY = baseY + rectangularHeight;
  pushPanel(solid, edge, along, baseY + rectangularHeight / 2, width + 0.42, rectangularHeight + 0.2, 0.032, BRICK_DARK, 0.64);
  pushPanel(solid, edge, along, baseY + rectangularHeight / 2, width, rectangularHeight, 0.074, ROOF_DARK, 0.74);
  pushPanel(glazing, edge, along, baseY + rectangularHeight * 0.42, width * 0.56, rectangularHeight * 0.74, 0.084, GLASS, 0.58);
  const segments = 9;
  for (const [scale, sink, hex, outward, tint] of [
    [1.12, solid, TRIM_WHITE, 0.044, 0.98],
    [1, solid, ROOF_DARK, 0.082, 0.74],
  ] as const) {
    const cx = edge.x + edge.tx * along + edge.nx * outward;
    const cz = edge.z + edge.tz * along + edge.nz * outward;
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI;
      const a1 = ((segment + 1) / segments) * Math.PI;
      const p0x = cx + edge.tx * Math.cos(a0) * radius * scale;
      const p0z = cz + edge.tz * Math.cos(a0) * radius * scale;
      const p1x = cx + edge.tx * Math.cos(a1) * radius * scale;
      const p1z = cz + edge.tz * Math.cos(a1) * radius * scale;
      pushTriFacing(
        sink,
        [cx, springY, cz],
        [p0x, springY + Math.sin(a0) * radius * scale, p0z],
        [p1x, springY + Math.sin(a1) * radius * scale, p1z],
        edge.nx,
        0,
        edge.nz,
        hex,
        tint,
      );
    }
  }
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.1), 0.0, 0.22, 0.32, baseY - 0.04, springY + 0.04, TRIM_WHITE);
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.1), 0.01, 0.5, 0.36, springY - 0.11, springY + 0.12, TRIM_WHITE);
  }
  pushFacadeBox(solid, edge, along, 0.015, 0.3, 0.34, springY + radius * 0.54, springY + radius * 1.02, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.0, width + 0.44, 0.34, baseY - 0.13, baseY + 0.02, CONCRETE);
  pushPanel(solid, edge, along, baseY + rectangularHeight * 0.48, 0.052, rectangularHeight * 0.9, 0.112, TRIM_WHITE, 1.0);
  for (const side of [-1, 1]) {
    pushPanel(solid, edge, along + side * width * 0.25, baseY + rectangularHeight * 0.48, 0.04, rectangularHeight * 0.86, 0.108, TRIM_WHITE, 1.0);
  }
}

/** Projecting jambs, head, sill, and muntins make a walking-scale masonry
 * opening while leaving the collision-owning base footprint untouched. */
function pushSashWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  trimHex: number,
  glassHex: number,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  pushPanel(solid, edge, along, centerY, width + 0.08, height + 0.08, 0.034, BRICK_DARK, 0.68);
  pushPanel(glazing, edge, along, centerY, width, height, 0.082, glassHex, 0.94);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.055), 0.008, 0.14, 0.25, y0 - 0.04, y1 + 0.05, trimHex);
  }
  pushFacadeBox(solid, edge, along, 0.012, width + 0.28, 0.27, y1 + 0.015, y1 + 0.18, trimHex);
  pushFacadeBox(solid, edge, along, 0.005, width + 0.36, 0.36, y0 - 0.18, y0 - 0.045, trimHex);
  // Fine two-tier sash muntins: two interior vertical bars divide the lights
  // into thirds, while three thin horizontal rails plus a slightly stronger
  // meeting rail make the upper/lower sash construction legible at walking range.
  for (const side of [-1, 1]) {
    pushPanel(solid, edge, along + side * width / 6, centerY, 0.026, height * 0.9, 0.13, trimHex, 1.02);
  }
  for (const fraction of [-0.27, 0.25]) {
    pushPanel(solid, edge, along, centerY + height * fraction, width * 0.9, 0.028, 0.132, trimHex, 1.02);
  }
  pushPanel(solid, edge, along, centerY, width * 0.92, 0.052, 0.134, trimHex, 1.03);
}

function pushArchReveal(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
): void {
  const springY = baseY + rectangularHeight;
  const radius = width / 2;
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.07), 0.006, 0.17, 0.28, baseY - 0.03, springY + 0.04, TRIM_WHITE);
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.07), 0.018, 0.43, 0.34, springY - 0.1, springY + 0.12, TRIM_WHITE);
  }
  pushFacadeBox(solid, edge, along, 0.006, width + 0.38, 0.34, baseY - 0.17, baseY - 0.045, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.02, 0.28, 0.32, springY + radius * 0.54, springY + radius * 0.98, TRIM_WHITE);
}

function pushDetailedArchedWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
  glassHex = GLASS,
  fineSashMuntins = false,
): void {
  pushArchedWindow(solid, glazing, edge, along, baseY, width, rectangularHeight, TRIM_WHITE, glassHex);
  pushArchReveal(solid, edge, along, baseY, width, rectangularHeight);
  if (fineSashMuntins) {
    // Thornton upper sash are pale multi-pane assemblies, not single sheets of
    // cyan glass. Keep the fine bars inside the rectangular sash field; the
    // round arch itself retains the centered radial bar from pushArchedWindow.
    for (const side of [-1, 1]) {
      pushPanel(solid, edge, along + side * width / 6, baseY + rectangularHeight * 0.47, 0.024, rectangularHeight * 0.86, 0.132, TRIM_WHITE, 1.02);
    }
    for (const fraction of [0.24, 0.5, 0.75]) {
      pushPanel(solid, edge, along, baseY + rectangularHeight * fraction, width * 0.88, 0.026, 0.134, TRIM_WHITE, 1.02);
    }
    pushPanel(solid, edge, along, baseY + rectangularHeight * 0.5, width * 0.9, 0.048, 0.136, TRIM_WHITE, 1.03);
  }
}

function decorateThornton(
  building: WorldBuilding,
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  baseY: number,
  terrain?: TerrainSampler,
): void {
  const courtyard = building.holes?.find((hole) => hole.length >= 3);
  if (!courtyard) return;
  const edge = flipEdge(longestEdge(facadeEdges(courtyard))!);
  const baySpacing = edge.length / 10;

  // Upper tier: nine disciplined tall arched sash windows. Their trim is
  // physical masonry relief, while the dark glazing remains visually recessed
  // behind the white surrounds rather than coplanar with the brick wall.
  for (let bay = 0; bay < 9; bay += 1) {
    const along = -edge.length / 2 + baySpacing * (bay + 1);
    pushDetailedArchedWindow(solid, glazing, edge, along, baseY + 3.72, 1.34, 2.15, COURT_GLASS_RECESS, true);
  }

  // Lower tier: the central trio is entry architecture, not a continuation of
  // the window rhythm. Rectangular sash windows resume only outside that trio.
  for (let bay = 0; bay < 9; bay += 1) {
    const along = -edge.length / 2 + baySpacing * (bay + 1);
    if (Math.abs(along) > baySpacing * 1.45) {
      pushSashWindow(solid, glazing, edge, along, baseY + 1.58, 1.16, 1.68, TRIM_WHITE, COURT_GLASS_RECESS);
    }
  }
  for (const [index, along] of [-baySpacing, 0, baySpacing].entries()) {
    const width = index === 1 ? 1.9 : 1.72;
    pushArchedEntrance(solid, glazing, edge, along, baseY + 0.12, width, 2.2);
    pushOrientedSteps(solid, edge, along, width + 0.44, 0.62, 2, baseY - 0.02, 0.16, CONCRETE);
  }

  // Immediate courtyard ground and occupation, still bounded to the measured
  // Thornton hole rather than the shared hardscape system. A muted olive turf
  // skin follows the terrain across the irregular court; the central approach
  // is a warm brick walking surface with dark brick soldier edges rather than
  // the pale generic strip; narrow dark joints keep it reading as brick paving.
  pushCourtyardTurf(solid, courtyard, terrain, baseY);
  const courtPathWidth = 3.45;
  pushGroundedFlatWalk(solid, edge, 0, 0.72, 0, 33.5, courtPathWidth, COURT_BRICK, terrain, 0.15, 0, baseY);
  for (const side of [-1, 1]) {
    pushGroundedFlatWalk(solid, edge, 0, 0.72, 0, 33.5, 0.24, BRICK_DARK, terrain, 0.16, side * (courtPathWidth / 2 + 0.15), baseY);
  }
  for (let jointOutward = 4.2; jointOutward < 32.8; jointOutward += 3.0) {
    pushGroundedFlatWalk(solid, edge, -courtPathWidth / 2, jointOutward, courtPathWidth / 2, jointOutward, 0.07, BRICK_DARK, terrain, 0.163, 0, baseY);
  }
  // Foundation planting is layered and uneven but remains inside two low brick
  // curb beds. The central triple-entry bay and the axial walk stay open;
  // additional asymmetric omissions keep the beds from reading as continuous
  // dark wallpaper strips. Low mulch surfaces provide ground contact beneath
  // evergreen and olive deciduous mounds.
  for (const side of [-1, 1]) {
    const bedAlong = side * 13.8;
    pushGroundedFacadeStrip(solid, edge, bedAlong, 0.55, 1.78, 14.5, BRICK_DARK, terrain, 0.18);
    pushGroundedFacadeStrip(solid, edge, bedAlong, 0.72, 1.62, 13.9, TREE_TRUNK, terrain, 0.14);
    const shrubStations = [7.1, 8.5, 9.9, 11.6, 13.4, 15.0, 16.7, 18.4];
    for (const [index, magnitude] of shrubStations.entries()) {
      if ((side < 0 && index === 2) || (side > 0 && index === 4)) continue;
      const along = side * (magnitude + (side < 0 ? 0.24 : 0));
      const outward = 1.04 + ((index * 5 + (side > 0 ? 2 : 0)) % 4) * 0.09;
      const [x, z] = facadePoint(edge, along, outward);
      const ground = terrainY(terrain, x, z, baseY);
      const seed = index + (side > 0 ? 11 : 3);
      const radius = 1.02 + ((index * 3 + (side > 0 ? 1 : 0)) % 4) * 0.12;
      const height = 0.76 + ((index * 7 + (side > 0 ? 2 : 0)) % 5) * 0.11;
      const evergreen = (index + (side > 0 ? 1 : 0)) % 3 !== 1;
      pushShrubMound(solid, x, z, ground, radius, height, evergreen ? COURT_EVERGREEN : COURT_OLIVE_SHRUB, seed, evergreen ? 0.92 : 0.98);
      if (index === 0 || index === 6) {
        const frontAlong = along + side * 0.28;
        const frontOutward = outward + 0.42;
        const [fx, fz] = facadePoint(edge, frontAlong, frontOutward);
        const frontGround = terrainY(terrain, fx, fz, baseY);
        pushShrubMound(solid, fx, fz, frontGround, radius * 0.58, height * 0.58, evergreen ? COURT_OLIVE_SHRUB : COURT_EVERGREEN, seed + 5, 0.96);
      }
    }
  }

  // Grounded backless benches provide walking-scale occupation without
  // blocking the axial brick route. They sit beside the path on the muted lawn
  // and remain visual landmark fabric, outside the collision system.
  for (const [along, outward] of [
    [-7.4, 11.5],
    [7.4, 15.5],
  ] as const) {
    pushCourtyardBench(solid, edge, along, outward, terrain, baseY);
  }
  // Strong horizontal hierarchy: masonry plinth, entrance entablature/name
  // tablet, lower-to-upper stringcourse, and a deeper eaves course. These are
  // shallow closed boxes with visible thickness rather than coplanar stripes.
  pushFacadeBox(solid, edge, 0, 0.0, edge.length * 0.94, 0.2, baseY - 0.08, baseY + 0.38, BRICK_DARK);
  pushFacadeBox(solid, edge, 0, 0.02, edge.length * 0.95, 0.24, baseY + 0.34, baseY + 0.47, CONCRETE);
  pushFacadeBox(solid, edge, 0, 0.01, edge.length * 0.92, 0.18, baseY + 3.28, baseY + 3.47, TRIM_WHITE);
  pushFacadeBox(solid, edge, 0, 0.025, 5.4, 0.22, baseY + 3.52, baseY + 3.82, TRIM_WHITE);
  pushFacadeBox(solid, edge, 0, 0.01, edge.length * 0.9, 0.22, baseY + 7.16, baseY + 7.4, TRIM_WHITE);

  // End chimney masses remain brick with restrained stone caps; sinking them
  // slightly into the roof edge avoids the hovering white tablets visible in
  // the prior correction.
  const endOffset = edge.length * 0.43;
  for (const along of [-endOffset, endOffset]) {
    pushFacadeBox(solid, edge, along, -0.35, 1.08, 1.08, baseY + 6.95, baseY + 10.18, BRICK_DARK);
    pushFacadeBox(solid, edge, along, -0.35, 1.24, 1.24, baseY + 10.12, baseY + 10.34, TRIM_WHITE);
  }
}

function decorateOlsson(
  building: WorldBuilding,
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  baseY: number,
  terrain?: TerrainSampler,
): void {
  const edges = facadeEdges(building.footprint);
  const edge = nearestEdge(edges, -611.8, 433.4) ?? longestEdge(edges)!;
  // Keep the broad portico inside the short measured entrance wing while
  // giving it the deep projecting porch visible in the reference. The prior
  // fragment was both off-center and too shallow, so the corner mass occluded
  // one support and made the pediment read as a paper plane.
  const entranceAlong = -0.7;
  const porticoWidth = 5.8;
  const porticoDepth = 2.8;
  const stairDepth = 2.35;
  const [stairX, stairZ] = facadePoint(edge, entranceAlong, porticoDepth + stairDepth);
  const stairGrade = terrain ? terrain.sampleHeight(stairX, stairZ) : baseY;
  const entryBase = stairGrade + 1.2;
  const supportGrades = [stairGrade];
  if (terrain) {
    for (const side of [-1, 1]) {
      for (const outward of [0.2, porticoDepth, porticoDepth + stairDepth]) {
        const [x, z] = facadePoint(edge, entranceAlong + side * (porticoWidth / 2), outward);
        supportGrades.push(terrain.sampleHeight(x, z));
      }
    }
  }
  const supportBottom = Math.min(...supportGrades) - 0.22;
  const stairRunGrade = stairGrade;
  const stairStepCount = 6;

  // A compact brick-and-stone entrance plinth fills the volume below the
  // landing. The thin concrete cap is the walking surface; no part of the
  // columns, roof, or first tread is left unsupported above the slope.
  pushFacadeBox(solid, edge, entranceAlong, 0.0, porticoWidth + 0.28, porticoDepth, supportBottom, entryBase - 0.09, BRICK_DARK);
  pushFacadeBox(solid, edge, entranceAlong, 0.0, porticoWidth + 0.42, porticoDepth + 0.08, entryBase - 0.1, entryBase + 0.02, CONCRETE);
  pushGroundedStairRun(solid, edge, entranceAlong, porticoDepth, porticoWidth + 0.35, stairDepth, stairStepCount, stairRunGrade, entryBase, CONCRETE, terrain);
  pushStairHandrails(solid, edge, entranceAlong, porticoWidth + 0.28, porticoDepth, stairDepth, stairRunGrade, entryBase);

  // Recessed double-door assembly at the wall plane.
  pushPanel(solid, edge, entranceAlong, entryBase + 1.28, 2.0, 2.56, 0.035, BRICK_DARK, 0.74);
  pushPanel(glazing, edge, entranceAlong, entryBase + 1.26, 1.62, 2.32, 0.078, GLASS, 0.78);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, entranceAlong + side * 0.93, 0.0, 0.2, 0.24, entryBase - 0.02, entryBase + 2.58, TRIM_WHITE);
  }
  pushFacadeBox(solid, edge, entranceAlong, 0.0, 2.08, 0.26, entryBase + 2.44, entryBase + 2.68, TRIM_WHITE);
  pushPanel(solid, edge, entranceAlong, entryBase + 1.24, 0.052, 2.28, 0.11, TRIM_WHITE, 1.0);

  // Two real tapered columns carry a continuous architrave. Rear pilasters
  // make the support chain visible at the wall without inventing extra free
  // columns hidden inside the porch.
  const columnHeight = 3.62;
  for (const side of [-1, 1]) {
    const columnAlong = entranceAlong + side * porticoWidth * 0.32;
    const [x, z] = facadePoint(edge, columnAlong, porticoDepth * 0.88);
    pushClassicalColumn(solid, x, z, entryBase, columnHeight, 0.22, COLUMN_WHITE, { sides: 10, ux: edge.tx, uz: edge.tz });
    pushFacadeBox(solid, edge, columnAlong, 0.0, 0.34, 0.18, entryBase, entryBase + columnHeight, COLUMN_WHITE);
    const antaAlong = entranceAlong + side * porticoWidth * 0.48;
    pushFacadeBox(solid, edge, antaAlong, porticoDepth * 0.62, 0.3, 0.34, entryBase, entryBase + columnHeight, COLUMN_WHITE);
    pushFacadeBox(solid, edge, antaAlong, porticoDepth * 0.62, 0.42, 0.42, entryBase - 0.04, entryBase + 0.16, CONCRETE);
  }
  const entablatureY = entryBase + columnHeight;
  pushFacadeBox(solid, edge, entranceAlong, 0.0, porticoWidth + 0.5, porticoDepth + 0.06, entablatureY, entablatureY + 0.42, COLUMN_WHITE);
  pushFacadeBox(solid, edge, entranceAlong, 0.0, porticoWidth + 0.72, porticoDepth + 0.18, entablatureY + 0.38, entablatureY + 0.58, TRIM_WHITE);
  pushFacadeBox(solid, edge, entranceAlong, 0.04, 3.35, 0.1, entablatureY + 0.11, entablatureY + 0.34, TRIM_WHITE);

  // Closed gabled roof volume with a recessed light tympanum and raking edge
  // beams. It bears directly on the cornice and returns into the facade.
  const pedimentY = entablatureY + 0.58;
  const pedimentApex = pedimentY + 1.65;
  pushFacadeGablePrism(solid, edge, entranceAlong, porticoWidth + 0.64, porticoDepth + 0.1, pedimentY, pedimentApex, COLUMN_WHITE, ROOF_SLATE);
  const frontOut = porticoDepth + 0.12;
  // A slightly recessed, quieter tympanum field makes the triangular pediment
  // legible in the oblique walking view while the white raking trim remains the
  // outer molding.
  pushTriFacing(
    solid,
    facadePoint3(edge, entranceAlong - (porticoWidth + 0.64) * 0.36, frontOut + 0.012, pedimentY + 0.16),
    facadePoint3(edge, entranceAlong + (porticoWidth + 0.64) * 0.36, frontOut + 0.012, pedimentY + 0.16),
    facadePoint3(edge, entranceAlong, frontOut + 0.012, pedimentApex - 0.18),
    edge.nx,
    0,
    edge.nz,
    CONCRETE,
    0.9,
  );
  const leftBase = facadePoint3(edge, entranceAlong - (porticoWidth + 0.64) / 2, frontOut, pedimentY + 0.02);
  const rightBase = facadePoint3(edge, entranceAlong + (porticoWidth + 0.64) / 2, frontOut, pedimentY + 0.02);
  const apex = facadePoint3(edge, entranceAlong, frontOut, pedimentApex + 0.02);
  pushBeamBetween(solid, leftBase, apex, 0.16, TRIM_WHITE);
  pushBeamBetween(solid, apex, rightBase, 0.16, TRIM_WHITE);
  pushBeamBetween(solid, leftBase, rightBase, 0.14, TRIM_WHITE);

  // The long northeast brick range is coplanar with the small entry face in
  // the measured footprint. Put the sash rhythm there instead of compressing
  // eight bays onto the portico fragment.
  const runEdge = edges.find((candidate) => candidate.index === 6 && candidate.length > 12) ?? edge;
  const runUsable = Math.min(runEdge.length * 0.76, 15.8);
  const firstAlong = -runUsable / 2 + 0.85;
  const spacing = (runUsable - 1.7) / 5;
  for (let bay = 0; bay < 6; bay += 1) {
    const along = firstAlong + spacing * bay;
    pushSashWindow(solid, glazing, runEdge, along, baseY + 2.35, 1.16, 1.86, TRIM_WHITE, GLASS);
    pushSashWindow(solid, glazing, runEdge, along, baseY + 6.42, 1.1, 1.78, TRIM_WHITE, GLASS);
  }
  pushFacadeBox(solid, runEdge, 0, 0.005, runUsable + 1.0, 0.14, baseY + 4.08, baseY + 4.25, TRIM_WHITE);
  pushFacadeBox(solid, runEdge, 0, 0.005, runUsable + 1.0, 0.18, baseY + 9.18, baseY + 9.42, TRIM_WHITE);
  const dentilCount = 16;
  for (let i = 0; i < dentilCount; i += 1) {
    const dentilAlong = -runUsable / 2 + 0.45 + ((runUsable - 0.9) / (dentilCount - 1)) * i;
    pushFacadeBox(solid, runEdge, dentilAlong, 0.03, 0.2, 0.13, baseY + 8.92, baseY + 9.16, TRIM_WHITE);
  }
  pushFacadeBox(solid, runEdge, 0, 0.0, runUsable + 0.8, 0.16, baseY - 0.08, baseY + 0.4, BRICK_DARK);
}

function pushCurtainWall(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  height: number,
  columns: number,
  rows: number,
  frameHex = CONCRETE,
): void {
  pushPanel(glazing, edge, along, baseY + height / 2, width, height, 0.052, GLASS, 0.82);
  pushFacadeBox(solid, edge, along, 0.02, width + 0.24, 0.2, baseY - 0.04, baseY + 0.11, frameHex);
  pushFacadeBox(solid, edge, along, 0.02, width + 0.24, 0.2, baseY + height - 0.11, baseY + height + 0.04, frameHex);
  for (let column = 0; column <= columns; column += 1) {
    const xAlong = along - width / 2 + (width / columns) * column;
    pushFacadeBox(solid, edge, xAlong, 0.022, 0.11, 0.24, baseY - 0.04, baseY + height + 0.04, frameHex);
  }
  for (let row = 1; row < rows; row += 1) {
    const y = baseY + (height / rows) * row;
    pushFacadeBox(solid, edge, along, 0.02, width + 0.1, 0.22, y - 0.055, y + 0.055, frameHex);
  }
}

function decorateWilsdorf(
  building: WorldBuilding,
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  baseY: number,
  terrain?: TerrainSampler,
): void {
  const edges = facadeEdges(building.footprint);
  // OSM splits the long southeast laboratory front into several nearly
  // collinear segments. Edge 18 is therefore used as a measured facade frame
  // for the continuous composition rather than treating the short entrance
  // segment as a self-contained seven-metre front.
  const front = edges.find((candidate) => candidate.index === 18 && candidate.length > 15)
    ?? nearestEdge(edges, -676.9, 252.0)
    ?? longestEdge(edges)!;
  const entryAlong = projectAlong(front, -676.9, 252.0);
  const curtainAlong = entryAlong + 0.55;
  const curtainWidth = 11.4;
  const curtainBase = baseY + 0.48;
  const curtainHeight = 6.45;

  // Signature two-storey curtain wall: subdivided metal grid, flanking brick
  // piers, and a visible lower entry rail. The frame members are shallow
  // closed solids so the glass reads as held construction, not a pasted wall.
  pushCurtainWall(solid, glazing, front, curtainAlong, curtainBase, curtainWidth, curtainHeight, 3, 4, ROOF_DARK);
  for (const side of [-1, 1]) {
    const pierAlong = curtainAlong + side * (curtainWidth / 2 + 0.68);
    pushFacadeBox(solid, front, pierAlong, -0.02, 1.18, 0.44, baseY - 0.04, baseY + 8.05, BRICK);
    pushFacadeBox(solid, front, pierAlong, 0.0, 1.28, 0.5, baseY - 0.08, baseY + 0.38, BRICK_DARK);
  }
  pushPanel(glazing, front, curtainAlong, curtainBase + 1.16, 1.82, 2.24, 0.09, GLASS, 0.68);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, front, curtainAlong + side * 0.98, 0.035, 0.12, 0.25, curtainBase, curtainBase + 2.38, ROOF_DARK);
  }
  pushPanel(solid, front, curtainAlong, curtainBase + 1.14, 0.06, 2.22, 0.125, ROOF_DARK, 1);
  pushFacadeBox(solid, front, curtainAlong, 0.0, 2.2, 0.25, curtainBase - 0.08, curtainBase + 0.08, CONCRETE);

  // Tall pale architectural-precast stair/entry element. The public-domain
  // Wilsdorf reference (Wikimedia Commons, Vtn5n 2009) places this tower at
  // the opposite end of the glass bay from the prior construction and shows
  // its face carrying stacked horizontal ribbon window bands separated by
  // precast spandrels rather than one narrow vertical slit. The complex
  // curved stair volume inside remains unresolved by the single-view evidence
  // and is not invented.
  const towerAlong = curtainAlong + curtainWidth / 2 + 2.55;
  const towerWidth = 3.25;
  const towerDepth = 0.98;
  pushFacadeBox(solid, front, towerAlong, 0.0, towerWidth, towerDepth, baseY - 0.08, baseY + 9.55, COLUMN_WHITE);
  pushFacadeBox(solid, front, towerAlong, 0.02, towerWidth + 0.2, towerDepth + 0.1, baseY + 9.45, baseY + 9.72, ROOF_DARK);
  const ribbonRows = 5;
  const ribbonBottom = baseY + 1.42;
  const ribbonTop = baseY + 8.62;
  const ribbonPitch = (ribbonTop - ribbonBottom) / ribbonRows;
  for (let row = 0; row < ribbonRows; row += 1) {
    const bandCenterY = ribbonBottom + ribbonPitch * (row + 0.5);
    pushPanel(glazing, front, towerAlong, bandCenterY, towerWidth - 0.52, ribbonPitch - 0.42, towerDepth + 0.035, GLASS, 0.78);
    pushPanel(solid, front, towerAlong, bandCenterY, towerWidth - 0.52, 0.055, towerDepth + 0.052, ROOF_DARK, 0.9);
  }
  for (let row = 0; row <= ribbonRows; row += 1) {
    const spandrelY = ribbonBottom + ribbonPitch * row;
    pushPanel(solid, front, towerAlong, spandrelY, towerWidth - 0.3, 0.12, towerDepth + 0.045, CONCRETE, 0.9);
  }
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, front, towerAlong + side * (towerWidth / 2 - 0.14), towerDepth - 0.03, 0.12, 0.13, baseY + 1.3, baseY + 8.5, COLUMN_WHITE);
  }

  // Standing-seam metal roof plane over the central glass bay, pitched down
  // toward the plaza exactly as the reference reads it: a broad light metal
  // slope with visible seam lines, deep front overhang, and a dark fascia.
  const roofCenterAlong = curtainAlong + 0.55;
  const roofHalfWidth = 8.1;
  const roofFrontOutward = 1.42;
  const roofBackOutward = -2.1;
  const roofFrontY = baseY + 10.06;
  const roofBackY = baseY + 10.98;
  const roofFrontLeft = facadePoint3(front, roofCenterAlong - roofHalfWidth, roofFrontOutward, roofFrontY);
  const roofFrontRight = facadePoint3(front, roofCenterAlong + roofHalfWidth, roofFrontOutward, roofFrontY);
  const roofBackRight = facadePoint3(front, roofCenterAlong + roofHalfWidth, roofBackOutward, roofBackY);
  const roofBackLeft = facadePoint3(front, roofCenterAlong - roofHalfWidth, roofBackOutward, roofBackY);
  pushQuadHex(solid, roofFrontLeft, roofFrontRight, roofBackRight, roofBackLeft, [front.nx * 0.42, 0.86, front.nz * 0.42], WILSDORF_METAL_ROOF, 0.98);
  for (let seam = 0; seam <= 6; seam += 1) {
    const seamAlong = roofCenterAlong - roofHalfWidth + (roofHalfWidth * 2 * seam) / 6;
    const seamFront = facadePoint3(front, seamAlong, roofFrontOutward - 0.02, roofFrontY + 0.015);
    const seamBack = facadePoint3(front, seamAlong, roofBackOutward + 0.04, roofBackY + 0.015);
    pushBeamBetween(solid, seamFront, seamBack, 0.035, ROOF_DARK);
  }
  for (const edgeY of [roofFrontY - 0.18, roofFrontY + 0.02]) {
    pushPanel(solid, front, roofCenterAlong, edgeY, roofHalfWidth * 2 + 0.3, 0.2, roofFrontOutward + 0.02, ROOF_DARK, 1);
  }

  // Pale architectural-precast band course wrapping the flanking brick masses
  // at the curtain-wall transom line, a continuous horizontal light edge the
  // reference shows tying the brick piers to the glass bay.
  for (const side of [-1, 1]) {
    const bandAlong = curtainAlong + side * (curtainWidth / 2 + 4.6);
    pushPanel(solid, front, bandAlong, curtainBase + 2.62, 6.4, 0.3, 0.075, COLUMN_WHITE, 0.95);
  }

  // Regular punched-window rhythm on the flanking brick laboratory masses.
  // The reference shows plain rectangular punched windows at a mid level
  // between the transom band and the upper slit row, not a blank brick field.
  // The precast tower zone on the positive side and the entrance glass bay are
  // deliberately kept clear.
  const punchedRowY = baseY + 4.42;
  for (const along of [
    curtainAlong - curtainWidth / 2 - 2.3,
    curtainAlong - curtainWidth / 2 - 5.5,
    curtainAlong - curtainWidth / 2 - 8.7,
    curtainAlong + curtainWidth / 2 + 6.9,
    curtainAlong + curtainWidth / 2 + 10.1,
  ]) {
    pushSashWindow(solid, glazing, front, along, punchedRowY, 1.05, 1.5, CONCRETE, GLASS);
  }

  // Broad dark metal roof edge/overhang. The ordinary measured hipped roof
  // remains behind it; this deep fascia is the part legible at walking height.
  const roofAlong = entryAlong + 2.0;
  pushFacadeBox(solid, front, roofAlong, -0.02, 39.0, 0.76, baseY + 9.88, baseY + 10.24, ROOF_DARK);
  pushFacadeBox(solid, front, roofAlong, -0.03, 39.4, 0.44, baseY + 10.2, baseY + 10.42, ROOF_SLATE);

  // Entry steps and rails make a plausible grounded transition to the glazed
  // lobby. Treads are compact and remain outside the walking spine.
  const [stairX, stairZ] = facadePoint(front, curtainAlong, 1.75);
  const stairGrade = terrain ? terrain.sampleHeight(stairX, stairZ) : baseY;
  const lobbyY = Math.max(curtainBase, stairGrade + 0.72);
  pushGroundedStairRun(solid, front, curtainAlong, 0.12, 4.35, 1.45, 4, stairGrade, lobbyY, CONCRETE, terrain);
  pushStairHandrails(solid, front, curtainAlong, 4.2, 0.12, 1.45, stairGrade, lobbyY);

  // A narrow pale threshold pad continues the bottom step toward the walk.
  // Low planted retaining beds flank it close to the facade; brick curbs and
  // recessed evergreen massing keep them from reading as freestanding benches.
  pushGroundedFacadeStrip(solid, front, curtainAlong, 1.55, 4.65, 3.25, CONCRETE, terrain, 0.045);
  for (const side of [-1, 1]) {
    const planterAlong = curtainAlong + side * 7.0;
    pushGroundedFacadeStrip(solid, front, planterAlong, 1.7, 3.35, 5.6, BRICK, terrain, 0.42);
    pushGroundedFacadeStrip(solid, front, planterAlong, 1.66, 3.39, 5.72, CONCRETE, terrain, 0.46);
    // Re-cover the interior with evergreen massing so the thin concrete rim
    // reads as a cap rather than a second solid slab.
    pushGroundedFacadeStrip(solid, front, planterAlong, 1.94, 3.1, 4.96, GRASS_DARK, terrain, 0.6);
  }

  // Laboratory fabric beyond the curtain wall is disciplined brick with a
  // restrained plinth and sparse slit windows; avoid the prior repetitive
  // concrete fins that made the mass read as generic horizontal ribbon noise.
  const fabricAlong = entryAlong - 17.5;
  for (const along of [fabricAlong - 6.0, fabricAlong - 2.0, fabricAlong + 2.0, fabricAlong + 6.0]) {
    pushSashWindow(solid, glazing, front, along, baseY + 5.9, 0.9, 1.35, CONCRETE, GLASS);
  }
  pushFacadeBox(solid, front, entryAlong - 8.5, 0.0, 35.5, 0.18, baseY - 0.08, baseY + 0.42, BRICK_DARK);
}

export function buildEngineeringWayLandmarks(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const builders = [
    {
      id: ENGINEERING_WAY_BUILDING_IDS.thornton,
      name: "landmark-thornton-hall",
      decorate: decorateThornton,
      features: {
        dardenCourtArchedBays: 9,
        tripleArchedCourtEntrance: true,
        centralEntryHierarchy: "three-dark-recessed-round-arched-doorways-wider-center",
        continuousWhiteStringcourses: 2,
        pairedRoofChimneys: true,
        courtLowerSashBays: 6,
        deepenedMasonryOpenings: true,
        axialBrickCourtThreshold: true,
        warmBrickAxialCourtApproach: true,
        mutedOliveCourtTurf: true,
        lowPlantedEntryBeds: 2,
        layeredFoundationShrubs: 18,
        foundationPlantingEntryGaps: true,
        groundedCourtyardBenches: 2,
        recessedDarkSashGlass: true,
        fineSashMuntinAssemblies: true,
        masonryPlinthContact: true,
        consumesBuildingFootprint: false,
      },
      evidence: ENGINEERING_EVIDENCE.thornton,
    },
    {
      id: ENGINEERING_WAY_BUILDING_IDS.olsson,
      name: "landmark-olsson-hall",
      decorate: decorateOlsson,
      features: {
        engineersWayPedimentedPortico: true,
        twoColumnPedimentedEntrance: true,
        coherentClosedGableRoofVolume: true,
        dentilCornice: true,
        raisedEntranceStair: true,
        sashWindowBays: 6,
        groundedLandingAndStairRun: true,
        metalStairHandrails: true,
        detailedColumnBasesAndCapitals: true,
        consumesBuildingFootprint: false,
      },
      evidence: ENGINEERING_EVIDENCE.olsson,
    },
    {
      id: ENGINEERING_WAY_BUILDING_IDS.wilsdorf,
      name: "landmark-wilsdorf-hall",
      decorate: decorateWilsdorf,
      features: {
        twoFloorAtriumCurtainWall: true,
        subdividedMetalCurtainWallGrid: "3-columns-by-4-rows",
        brickPiersFlankingCurtainWall: true,
        tallArchitecturalPrecastStairElement: true,
        horizontalRibbonWindowBandsOnPrecastTower: 5,
        standingSeamMetalRoofSlopeOverGlassBay: true,
        precastBandCourseAtCurtainTransomLine: 2,
        broadDarkMetalHippedRoofOverhang: true,
        lowBrickPlanterRetainingEdges: 2,
        groundedEntryStepsAndMetalRails: true,
        brickAndArchitecturalPrecastBands: true,
        linkedLaboratoryMass: true,
        consumesBuildingFootprint: false,
      },
      evidence: ENGINEERING_EVIDENCE.wilsdorf,
    },
  ] as const;
  for (const spec of builders) {
    const building = world.buildings.find((candidate) => candidate.id === spec.id);
    if (!building) continue;
    const solid = createSink();
    const glazing = createSink();
    spec.decorate(building, solid, glazing, baseYFor(building, terrain), terrain);
    finishFabricLandmark(group, spec.name, [0, 0], solid, glazing, materials, spec.features, spec.evidence);
  }
}
