import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { AUTUMN_FOLIAGE, LAMP_DARK, SEASON_TINTS, TREE_TRUNK } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { QUALITY_PROFILES } from "../render/quality";
import { buildGroundCover } from "./groundCover";
import type { GroundDetailLookup } from "./ground-detail";
import {
  generateOHillWoodland,
  isOHillWoodlandTreeId,
  OHILL_WOODLAND_CELL_KEY,
  type OHillWoodlandInteriorCanopy,
} from "./districts/ohill-woodland";
import { hashString, mulberry32, valueNoise2 } from "./geo";
import { axisCoords, lawnAxis } from "./lawn";
import { MEASURED_CANOPY_PILOT_EVIDENCE } from "./measured-canopy-pilot";
import { buildLeafCardCanopyGeometry, type CanopyGeometryDetail } from "./vegetation-leaf-geometry";
import {
  applyLeafCanopyMaterial,
  configureLeafCanopyQuality,
  LEAF_CANOPY_UNIFORMS,
  createLeafCanopyDepthMaterial,
  setLeafCanopyPhotoPilotTargets,
  setLeafCanopyTime,
  syncLeafCanopyShadowView,
} from "./vegetation-leaf-material";
import {
  leafset027ClusterAtlasTexture,
  leafset027TextureActiveUniform,
} from "./vegetation-leaf-photo-texture";
import { createLeafClusterTexture } from "./vegetation-leaf-texture";
import type { TerrainSampler } from "./terrain-sampler";
import {
  isUpperLawnClearZone,
  MEASURED_CROWN_RADIUS_MAX_METERS,
  MEASURED_CROWN_RADIUS_MIN_METERS,
  MEASURED_TREE_HEIGHT_MAX_METERS,
  MEASURED_TREE_HEIGHT_MIN_METERS,
  treePlacement,
  treeTrunkWidthScale,
  type MeasuredCanopyDimensions,
  type TreePlacement,
} from "./tree-evidence";

export interface VegetationSystem {
  group: THREE.Group;
  /** Re-evaluates per-cell tree LOD against a world-space view position.
   * Returns true when visibility changed enough to require a shadow rebake. */
  updateView(x: number, z: number): boolean;
  updateTime(elapsedSeconds: number): void;
  setQuality(quality: QualityLevel): void;
  setSeason(season: Season): void;
  setNight(night: boolean): void;
  dispose(): void;
}

type TreePoint = WorldSnapshot["points"][number];

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchFarPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();
const scratchColor = new THREE.Color();
const scratchAshMetadataColor = new THREE.Color();
const scratchAutumnColor = new THREE.Color();
const scratchHsl = { h: 0, s: 0, l: 0 };

const AUTUMN_RAMP = [
  [0, AUTUMN_FOLIAGE.redMaple],
  [0.2, AUTUMN_FOLIAGE.scarletOak],
  [0.4, AUTUMN_FOLIAGE.russetOak],
  [0.58, AUTUMN_FOLIAGE.amberMaple],
  [0.74, AUTUMN_FOLIAGE.goldHickory],
  [0.9, AUTUMN_FOLIAGE.lingeringGreen],
  [1, AUTUMN_FOLIAGE.lingeringGreen],
] as const;

/** Spatial cell size for chunked tree instancing; enables real frustum culling. */
const TREE_CELL_SIZE = 512;
/** Hysteresis margin (m) shared by the three tree LOD bands. */
const TREE_BAND_HYSTERESIS = 48;
const FAR_CANOPY_REFERENCE_CROWN_RADIUS_METERS = 1.6;
/** Small cells pay a fixed batch/object cost for every archetype even when
 * only one or two trees use each shape. At this size a single consolidated
 * batch is cheaper while shader-selected shape attributes preserve the exact
 * archetype geometry and measured scale. */
const CONSOLIDATED_CANOPY_CELL_TREE_COUNT = 4;
const CONSOLIDATED_CANOPY_SLOT: CanopyArchetype = "rounded";
const CONSOLIDATED_CANOPY_SHAPE_CODES: Record<CanopyArchetype, number> = {
  spreading: 1,
  rounded: 2,
  upright: 3,
};
// Wolf Josey / UVA Lawn Tree Framework Plan species evidence aligns exactly
// these three OSM trees with the inventoried red-maple cohort in this ordered
// pilot sequence. The neighboring ash-aligned trees remain procedural rather
// than receiving an invented maple silhouette.
export const LEAFSET027_PHOTO_PILOT_TREE_IDS = ["n3465657217", "n3465657194", "n3465656975"] as const;

/** Exact Wolf Josey/OSM crosswalk-approved ash cohort for the measured bark
 * pilot. These are the only trees whose trunk instance color becomes negative-
 * red species metadata; every other tree keeps its ordinary positive albedo. */
export const ASH_BARK_GREEN_PILOT_TREE_IDS = ["n3465657226", "n3465656973"] as const;
export const ASH_BARK_WHITE_PILOT_TREE_IDS = ["n3465657225", "n3465657211", "n3465657195", "n3465656987", "n3465656980"] as const;
export const ASH_BARK_PILOT_TREE_IDS = [...ASH_BARK_GREEN_PILOT_TREE_IDS, ...ASH_BARK_WHITE_PILOT_TREE_IDS] as const;
export type AshBarkSpecies = "green" | "white";
const ASH_BARK_SPECIES_BY_TREE_ID = new Map<string, AshBarkSpecies>([
  ...ASH_BARK_GREEN_PILOT_TREE_IDS.map((id) => [id, "green"] as const),
  ...ASH_BARK_WHITE_PILOT_TREE_IDS.map((id) => [id, "white"] as const),
]);
export const ASH_BARK_METADATA_GREEN_BASE = 302000;
export const ASH_BARK_METADATA_WHITE_BASE = 302100;
export const ASH_BARK_METADATA_VARIANT_COUNT = 100;

export interface AshBarkMeasuredParameters {
  fineSpacingMeters: number;
  coarseSpacingMeters: number;
  crestWidthMeters: number;
  apertureWidthMeters: number;
  verticalPitchMeters: number;
  reliefDepthMeters: number;
  primarySlope: number;
  coarseSlopeA: number;
  coarseSlopeB: number;
}

/** Evidence-constrained pilot values from R1BARKMETRIC0 section 8.2. Fine and
 * coarse tangential scales are measured exact-species envelopes; relief is a
 * deliberately conservative shader bump envelope, not a claimed population
 * distribution. White-ash vertical pitch remains unresolved evidence, so it is
 * exposed as a sensitivity parameter rather than documented as measured. */
export const ASH_BARK_PARAMETERS: Record<AshBarkSpecies, AshBarkMeasuredParameters> = {
  green: {
    fineSpacingMeters: 0.026,
    coarseSpacingMeters: 0.046,
    crestWidthMeters: 0.018,
    apertureWidthMeters: 0.007,
    verticalPitchMeters: 0.13,
    reliefDepthMeters: 0.016,
    primarySlope: 0.32,
    coarseSlopeA: 0.36,
    coarseSlopeB: 0.31,
  },
  white: {
    fineSpacingMeters: 0.026,
    coarseSpacingMeters: 0.035,
    crestWidthMeters: 0.015,
    apertureWidthMeters: 0.002,
    verticalPitchMeters: 0.12,
    reliefDepthMeters: 0.011,
    primarySlope: 0.28,
    coarseSlopeA: 0.3,
    coarseSlopeB: 0.27,
  },
};
export const ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS = [0.09, 0.18] as const;

type TreeBand = 0 | 1 | 2 | 3;

export const CANOPY_ARCHETYPE_IDS = ["spreading", "rounded", "upright"] as const;
export type CanopyArchetype = (typeof CANOPY_ARCHETYPE_IDS)[number];

interface CanopyArchetypeSpec {
  referenceHeightMeters: number;
  referenceCrownRadiusMeters: number;
  autumnCenter: number;
  autumnSpread: number;
  autumnHueBias: number;
  lightnessBias: number;
  growingSeasonHueBias: number;
}

export const CANOPY_ARCHETYPES: Record<CanopyArchetype, CanopyArchetypeSpec> = {
  spreading: {
    referenceHeightMeters: 5.28,
    referenceCrownRadiusMeters: 2.38,
    autumnCenter: 0.1,
    autumnSpread: 0.2,
    autumnHueBias: -0.024,
    lightnessBias: -0.006,
    growingSeasonHueBias: 0.018,
  },
  rounded: {
    referenceHeightMeters: 5.57,
    referenceCrownRadiusMeters: 1.98,
    autumnCenter: 0.52,
    autumnSpread: 0.21,
    autumnHueBias: 0.004,
    lightnessBias: 0,
    growingSeasonHueBias: 0,
  },
  upright: {
    referenceHeightMeters: 6.2,
    referenceCrownRadiusMeters: 1.05,
    autumnCenter: 0.86,
    autumnSpread: 0.19,
    autumnHueBias: 0.026,
    lightnessBias: 0.022,
    growingSeasonHueBias: -0.014,
  },
};

export interface TreeRenderPlan {
  tree: TreePoint;
  x: number;
  z: number;
  measured: MeasuredCanopyDimensions | null;
  positionCorrected: boolean;
  archetype: CanopyArchetype;
  targetHeightMeters: number;
  targetCrownRadiusMeters: number;
  trunkWidthScale: number;
  trunkHeightScale: number;
  canopyXScale: number;
  canopyYScale: number;
  canopyZScale: number;
  canopyYawOffset: number;
  canopyLeanX: number;
  canopyLeanZ: number;
}

type WinterLodTier = 0 | 1 | 2;

interface WinterTreeRecord {
  ordinal: number;
  x: number;
  z: number;
  lodCellKey: string;
  matrix: Float32Array;
  color: Float32Array;
}

interface WinterLodCounts {
  near: number;
  mid: number;
  far: number;
}

interface TreeCell {
  x: number;
  z: number;
  radius: number;
  band: TreeBand;
  visibleCount: number;
  visibleCanopyCounts: Record<CanopyArchetype, number>;
  trees: TreePoint[];
  plans: TreeRenderPlan[];
  canopyIndexes: number[];
  trunks: THREE.InstancedMesh;
  branchScaffolds: THREE.InstancedMesh;
  winterNearStructuralScaffolds: THREE.InstancedMesh;
  winterNearTwigScaffolds: THREE.InstancedMesh;
  winterMidStructuralScaffolds: THREE.InstancedMesh;
  winterRecords: WinterTreeRecord[];
  winterCounts: WinterLodCounts;
  branchMatrixSnapshot: Float32Array;
  branchColorSnapshot: Float32Array | null;
  canopies: Record<CanopyArchetype, THREE.InstancedMesh>;
  farCanopies: THREE.InstancedMesh;
  consolidatedCanopies: boolean;
  consolidatedCanopySlot: CanopyArchetype;
}

interface WinterLodCellMember {
  cell: TreeCell;
  record: WinterTreeRecord;
}

interface WinterLodCellState {
  key: string;
  members: WinterLodCellMember[];
  tier: WinterLodTier | null;
  distanceMeters: number;
}

function emptyCanopyCounts(): Record<CanopyArchetype, number> {
  return { spreading: 0, rounded: 0, upright: 0 };
}

function countPlansByArchetype(plans: readonly TreeRenderPlan[], visibleCount: number): Record<CanopyArchetype, number> {
  const counts = emptyCanopyCounts();
  for (let i = 0; i < visibleCount; i += 1) counts[plans[i]!.archetype] += 1;
  return counts;
}

function countVisibleCanopyBatches(plans: readonly TreeRenderPlan[], visibleCount: number, consolidated: boolean, consolidatedSlot: CanopyArchetype): Record<CanopyArchetype, number> {
  if (!consolidated) return countPlansByArchetype(plans, visibleCount);
  const counts = emptyCanopyCounts();
  // The dominant archetype mesh is the consolidation slot and supplies the
  // base CPU-visible reference streams. The other meshes remain allocated for
  // the cell's fixed LOD object layout but stay empty and invisible. Shape
  // attributes inside the consolidated geometry preserve every per-tree
  // archetype exactly.
  counts[consolidatedSlot] = visibleCount;
  return counts;
}

function dominantConsolidatedCanopySlot(plans: readonly TreeRenderPlan[]): CanopyArchetype {
  const counts = emptyCanopyCounts();
  let best: CanopyArchetype = plans[0]?.archetype ?? CONSOLIDATED_CANOPY_SLOT;
  for (const plan of plans) {
    counts[plan.archetype] += 1;
    if (counts[plan.archetype] > counts[best]) best = plan.archetype;
  }
  return best;
}

function sameCanopyCounts(a: Record<CanopyArchetype, number>, b: Record<CanopyArchetype, number>): boolean {
  return CANOPY_ARCHETYPE_IDS.every((archetype) => a[archetype] === b[archetype]);
}

interface FarCardSpec {
  center: readonly [number, number, number];
  u: readonly [number, number, number];
  v: readonly [number, number, number];
  halfWidth: number;
  halfHeight: number;
  foldDepth: number;
}

function normalizeArray3(v: readonly [number, number, number], fallback: readonly [number, number, number] = [1, 0, 0]): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length < 0.0001) return [...fallback];
  return [v[0] / length, v[1] / length, v[2] / length];
}

function crossArray3(a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Cost-neutral far crown impostor: six intersecting folded leaf-cluster
 * cards use exactly the twelve triangles formerly spent on a hexagonal
 * double-cone blob. The shared leaf texture erodes only the card rims, while
 * negative structural leaf metadata keeps every far card stable through the
 * LOD/fade shader. Horizontal extents are normalized to the same reference
 * crown radius as before; instance matrices continue to preserve measured
 * crown dimensions through the detailed-to-far handoff. */
export function buildFarCanopyGeometry(): THREE.BufferGeometry {
  const specs: FarCardSpec[] = [
    { center: [0, 3.4, 0.18], u: [0.95, 0.04, 0.31], v: [-0.03, 0.98, -0.12], halfWidth: 1.05, halfHeight: 0.72, foldDepth: 0.2 },
    { center: [-0.05, 3.52, -0.22], u: [0.88, -0.02, -0.47], v: [0.06, 0.96, 0.14], halfWidth: 1.0, halfHeight: 0.76, foldDepth: -0.18 },
    { center: [0.48, 4.02, 0], u: [0.55, 0.08, 0.83], v: [-0.05, 0.96, 0.18], halfWidth: 0.9, halfHeight: 0.82, foldDepth: 0.24 },
    { center: [-0.5, 4.05, 0.02], u: [0.58, -0.02, -0.81], v: [0.02, 0.95, -0.16], halfWidth: 0.9, halfHeight: 0.82, foldDepth: -0.22 },
    { center: [0.12, 4.52, 0.28], u: [0.93, 0.03, -0.35], v: [-0.1, 0.9, 0.28], halfWidth: 0.82, halfHeight: 0.67, foldDepth: 0.18 },
    { center: [-0.12, 4.62, -0.2], u: [0.87, -0.02, 0.49], v: [0.12, 0.9, -0.24], halfWidth: 0.78, halfHeight: 0.68, foldDepth: -0.17 },
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const leafMeta: number[] = [];
  const leafCenters: number[] = [];
  const leafNormals: number[] = [];
  const centerY = 4.02;
  const radiusX = 1.6;
  const radiusZ = 1.34;
  const radiusY = 1.22;
  const surfaceNormal = (point: readonly [number, number, number]): [number, number, number] => normalizeArray3([
    point[0] / (radiusX * radiusX),
    (point[1] - centerY) / (radiusY * radiusY) + 0.07,
    point[2] / (radiusZ * radiusZ),
  ], [0, 1, 0]);

  specs.forEach((spec, cardIndex) => {
    const u = normalizeArray3(spec.u);
    const rawV = normalizeArray3(spec.v, [0, 1, 0]);
    const dot = rawV[0] * u[0] + rawV[1] * u[1] + rawV[2] * u[2];
    const v = normalizeArray3([rawV[0] - u[0] * dot, rawV[1] - u[1] * dot, rawV[2] - u[2] * dot], [0, 1, 0]);
    const foldNormal = normalizeArray3(crossArray3(u, v), [0, 0, 1]);
    const cornerPoint = (uSign: number, vSign: number): [number, number, number] => [
      spec.center[0] + u[0] * uSign * spec.halfWidth + v[0] * vSign * spec.halfHeight + foldNormal[0] * uSign * vSign * spec.foldDepth,
      spec.center[1] + u[1] * uSign * spec.halfWidth + v[1] * vSign * spec.halfHeight + foldNormal[1] * uSign * vSign * spec.foldDepth,
      spec.center[2] + u[2] * uSign * spec.halfWidth + v[2] * vSign * spec.halfHeight + foldNormal[2] * uSign * vSign * spec.foldDepth,
    ];
    const corners = [
      { point: cornerPoint(-1, -1), u: 0, v: 0 },
      { point: cornerPoint(1, -1), u: 1, v: 0 },
      { point: cornerPoint(1, 1), u: 1, v: 1 },
      { point: cornerPoint(-1, 1), u: 0, v: 1 },
    ];
    const order = [0, 1, 2, 0, 2, 3];
    const radial = Math.min(1, Math.hypot(spec.center[0], spec.center[2]) / radiusX);
    for (const cornerIndex of order) {
      const corner = corners[cornerIndex]!;
      positions.push(...corner.point);
      normals.push(...surfaceNormal(corner.point));
      colors.push(1, 1, 1);
      uvs.push(corner.u, corner.v);
      leafMeta.push(-0.72 - cardIndex * 0.025, 0.22, radial, 0);
      leafCenters.push(
        spec.center[0],
        spec.center[1],
        spec.center[2],
        Math.hypot(spec.halfWidth, spec.halfHeight, spec.foldDepth),
      );
      leafNormals.push(...foldNormal);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aLeaf", new THREE.Float32BufferAttribute(leafMeta, 4));
  geometry.setAttribute("aLeafCenter", new THREE.Float32BufferAttribute(leafCenters, 4));
  geometry.setAttribute("aLeafNormal", new THREE.Float32BufferAttribute(leafNormals, 3));
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const horizontalRadius = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
  if (horizontalRadius > 0.001) {
    const horizontalScale = FAR_CANOPY_REFERENCE_CROWN_RADIUS_METERS / horizontalRadius;
    const position = geometry.getAttribute("position") as THREE.BufferAttribute;
    const leafCenter = geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i += 1) {
      position.setX(i, position.getX(i) * horizontalScale);
      position.setZ(i, position.getZ(i) * horizontalScale);
      leafCenter.setX(i, leafCenter.getX(i) * horizontalScale);
      leafCenter.setZ(i, leafCenter.getZ(i) * horizontalScale);
      leafCenter.setW(i, leafCenter.getW(i) * horizontalScale);
    }
    position.needsUpdate = true;
    leafCenter.needsUpdate = true;
  }
  paintCanopyGeometry(geometry);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function paintCanopyGeometry(geometry: THREE.BufferGeometry): void {
  const positions = geometry.getAttribute("position");
  const baseColors = geometry.getAttribute("color");
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < positions.count; i += 1) {
    minY = Math.min(minY, positions.getY(i));
    maxY = Math.max(maxY, positions.getY(i));
  }
  const range = Math.max(0.001, maxY - minY);
  const colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const t = (y - minY) / range;
    const radial = Math.min(1, Math.hypot(x, z) / 2.35);
    const heart = (1 - radial) * (1 - t) * 0.07;
    const dab = (valueNoise2(x * 3.9 + y * 1.3, z * 4.1 - y * 0.7) - 0.5) * 0.1;
    const clump = (valueNoise2(x * 1.45 - y * 0.72, z * 1.52 + y * 0.48) - 0.5) * 0.075;
    const shade = Math.max(0.54, Math.min(1, 0.64 + t * 0.34 + dab + clump - heart));
    colors[i * 3] = shade * (baseColors?.getX(i) ?? 1);
    colors[i * 3 + 1] = shade * (baseColors?.getY(i) ?? 1);
    colors[i * 3 + 2] = shade * (baseColors?.getZ(i) ?? 1);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

const CANOPY_DETAIL_BY_QUALITY: Record<QualityLevel, CanopyGeometryDetail> = {
  low: "medium",
  medium: "medium",
  high: "high",
};

export function canopyGeometryDetailForQuality(quality: QualityLevel): CanopyGeometryDetail {
  return CANOPY_DETAIL_BY_QUALITY[quality];
}

const CANOPY_CROWN_BASE_RATIOS: Record<CanopyArchetype, number> = {
  spreading: 0.34,
  rounded: 0.42,
  upright: 0.44,
};

export function buildCanopyGeometry(archetype: CanopyArchetype = "rounded", detail: CanopyGeometryDetail = "high"): THREE.BufferGeometry {
  const spec = CANOPY_ARCHETYPES[archetype];
  return buildLeafCardCanopyGeometry({
    seed: hashString(`leaf-card-canopy:${archetype}:${detail}`),
    referenceHeightMeters: spec.referenceHeightMeters,
    referenceCrownRadiusMeters: spec.referenceCrownRadiusMeters,
    crownBaseRatio: CANOPY_CROWN_BASE_RATIOS[archetype],
    silhouette: archetype,
    detail,
  });
}

function canopyAtlasNumber(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, index: number, component: number): number {
  return attribute ? attribute.getComponent(index, component) : 0;
}

function writeCanopyAtlasTexel(data: Float32Array, width: number, row: number, column: number, values: readonly number[]): void {
  const offset = (row * width + column) * 4;
  for (let component = 0; component < 4; component += 1) data[offset + component] = values[component] ?? 0;
}

/** Packs exact archetype vertex streams into a vertex texture. Attribute
 * locations are too scarce for three complete parallel geometry streams, so
 * merged batches fetch the selected shape instead of approximating it. Rows:
 * six vec4 texels per shape; high detail rows 0-17, medium rows 18-35. */
function buildCanopyShapeAtlas(
  canopyGeometries: Record<CanopyGeometryDetail, Record<CanopyArchetype, THREE.BufferGeometry>>,
): THREE.DataTexture {
  const width = canopyGeometries.high.rounded.getAttribute("position").count;
  const data = new Float32Array(width * 36 * 4);
  const details: readonly CanopyGeometryDetail[] = ["high", "medium"];
  const archetypes: readonly CanopyArchetype[] = ["spreading", "rounded", "upright"];
  for (let detailIndex = 0; detailIndex < details.length; detailIndex += 1) {
    for (let shapeIndex = 0; shapeIndex < archetypes.length; shapeIndex += 1) {
      const geometry = canopyGeometries[details[detailIndex]!][archetypes[shapeIndex]!];
      const attributes = ["position", "normal", "color", "uv", "aLeaf", "aLeafCenter", "aLeafNormal"].map((name) => geometry.getAttribute(name));
      const [position, normal, color, uv, leaf, leafCenter, leafNormal] = attributes;
      if (!position) throw new Error("canopy geometry is missing position");
      const rowBase = (detailIndex * archetypes.length + shapeIndex) * 6;
      for (let vertexIndex = 0; vertexIndex < position.count; vertexIndex += 1) {
        writeCanopyAtlasTexel(data, width, rowBase, vertexIndex, [
          canopyAtlasNumber(position, vertexIndex, 0), canopyAtlasNumber(position, vertexIndex, 1),
          canopyAtlasNumber(position, vertexIndex, 2), canopyAtlasNumber(normal, vertexIndex, 0)]);
        writeCanopyAtlasTexel(data, width, rowBase + 1, vertexIndex, [
          canopyAtlasNumber(normal, vertexIndex, 1), canopyAtlasNumber(normal, vertexIndex, 2),
          canopyAtlasNumber(color, vertexIndex, 0), canopyAtlasNumber(color, vertexIndex, 1)]);
        writeCanopyAtlasTexel(data, width, rowBase + 2, vertexIndex, [
          canopyAtlasNumber(color, vertexIndex, 2), canopyAtlasNumber(uv, vertexIndex, 0),
          canopyAtlasNumber(uv, vertexIndex, 1), canopyAtlasNumber(leaf, vertexIndex, 0)]);
        writeCanopyAtlasTexel(data, width, rowBase + 3, vertexIndex, [
          canopyAtlasNumber(leaf, vertexIndex, 1), canopyAtlasNumber(leaf, vertexIndex, 2),
          canopyAtlasNumber(leaf, vertexIndex, 3), canopyAtlasNumber(leafCenter, vertexIndex, 0)]);
        writeCanopyAtlasTexel(data, width, rowBase + 4, vertexIndex, [
          canopyAtlasNumber(leafCenter, vertexIndex, 1), canopyAtlasNumber(leafCenter, vertexIndex, 2),
          canopyAtlasNumber(leafCenter, vertexIndex, 3), canopyAtlasNumber(leafNormal, vertexIndex, 0)]);
        writeCanopyAtlasTexel(data, width, rowBase + 5, vertexIndex, [
          canopyAtlasNumber(leafNormal, vertexIndex, 1), canopyAtlasNumber(leafNormal, vertexIndex, 2), 0, 0]);
      }
    }
  }
  const texture = new THREE.DataTexture(data, width, 36, THREE.RGBAFormat, THREE.FloatType);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** One dominant-archetype base mesh plus instanced shape codes for sparse-cell
 * consolidation. Bounding volume and triangle accounting stay truthful while
 * the shader selects exact archetype streams from the shared vertex atlas. */
function buildConsolidatedCanopyGeometry(
  geometries: Record<CanopyArchetype, THREE.BufferGeometry>,
  shapeCodes: readonly number[],
  baseArchetype: CanopyArchetype,
): THREE.BufferGeometry {
  const geometry = geometries[baseArchetype].clone();
  const vertexCount = geometry.getAttribute("position").count;
  const vertexIndexes = new Float32Array(vertexCount);
  for (let index = 0; index < vertexCount; index += 1) vertexIndexes[index] = index;
  geometry.setAttribute("aCanopyVertexIndex", new THREE.BufferAttribute(vertexIndexes, 1));
  geometry.setAttribute("aCanopyShape", new THREE.InstancedBufferAttribute(new Float32Array(shapeCodes), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildWoodlandInteriorCanopyGeometry(archetype: CanopyArchetype): THREE.BufferGeometry {
  const spec = CANOPY_ARCHETYPES[archetype];
  return buildLeafCardCanopyGeometry({
    seed: hashString(`ohill-woodland-interior-canopy:${archetype}`),
    referenceHeightMeters: spec.referenceHeightMeters,
    referenceCrownRadiusMeters: spec.referenceCrownRadiusMeters,
    crownBaseRatio: CANOPY_CROWN_BASE_RATIOS[archetype],
    silhouette: archetype,
    detail: "medium",
  });
}


function verticalExtentOf(geometry: THREE.BufferGeometry): { min: number; max: number } {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return { min: box.min.y, max: box.max.y };
}

function paintWoodGeometry(geometry: THREE.BufferGeometry, maxY: number): THREE.BufferGeometry {
  const positions = geometry.getAttribute("position");
  const colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const heightT = clamp(y / maxY, 0, 1);
    const barkNoise = valueNoise2(x * 8.1 + y * 1.7, z * 8.3 - y * 0.9) - 0.5;
    // Vertex tones stay inside the instance albedo range; the older >1 values
    // clipped to pale bark patches under direct sun. Fine dark/light bark
    // separation is supplied procedurally in the material shader instead.
    const tone = clamp(0.9 + heightT * 0.13 + barkNoise * 0.1, 0.8, 1.08);
    colors[i * 3] = tone * 1.05;
    colors[i * 3 + 1] = tone;
    colors[i * 3 + 2] = tone * 0.88;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function buildTrunkGeometry(): THREE.BufferGeometry {
  // Sixteen triangles remain the hard per-tree trunk budget. The indexed ring
  // vertices stay shared so vertex and fragment cost is unchanged; phase-shifted
  // radius harmonics make the surface read as bark arrises rather than a
  // perfectly smooth lathed cone. Radius variation is stronger low in
  // the shaft, giving a slightly fluted, asymmetric broadleaf trunk while
  // preserving the same measured instance width scale and collision interpretation.
  const radialSegments = 8;
  const positions: number[] = [];
  const bottomCenter = { x: 0, y: 0, z: 0 };
  const topCenter = { x: 0.065, y: 2.3, z: -0.038 };
  for (let ring = 0; ring < 2; ring += 1) {
    for (let segment = 0; segment < radialSegments; segment += 1) {
      const baseAngle = (segment / radialSegments) * Math.PI * 2 + 0.11;
      const angle = baseAngle + (ring === 1 ? 0.085 : 0);
      const bottomRadius = 0.345 * (1 + Math.sin(angle * 3 + 0.4) * 0.075 + Math.cos(angle * 5 - 0.7) * 0.035);
      const topRadius = 0.14 * (1 + Math.sin(angle * 2 + 1.1) * 0.042 + Math.cos(angle * 3 - 0.3) * 0.018);
      const center = ring === 0 ? bottomCenter : topCenter;
      const radius = ring === 0 ? bottomRadius : topRadius;
      positions.push(center.x + Math.cos(angle) * radius, center.y, center.z + Math.sin(angle) * radius);
    }
  }
  const indices: number[] = [];
  for (let segment = 0; segment < radialSegments; segment += 1) {
    const next = (segment + 1) % radialSegments;
    const bottom = segment;
    const bottomNext = next;
    const top = radialSegments + segment;
    const topNext = radialSegments + next;
    indices.push(bottom, top, bottomNext, bottomNext, top, topNext);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return paintWoodGeometry(geometry, 2.3);
}

type BranchVec3 = readonly [number, number, number];

function branchSubtract(a: BranchVec3, b: BranchVec3): BranchVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function branchNormalize(v: BranchVec3, fallback: BranchVec3 = [1, 0, 0]): BranchVec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length < 0.0001) return fallback;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function branchCross(a: BranchVec3, b: BranchVec3): BranchVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function branchMix(a: BranchVec3, b: BranchVec3, t: number): BranchVec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function pushTaperedBranchQuad(
  positions: number[],
  normals: number[],
  start: BranchVec3,
  end: BranchVec3,
  widthStart: number,
  widthEnd: number,
  side: BranchVec3,
): void {
  const direction = branchNormalize(branchSubtract(end, start), [0, 1, 0]);
  const sideLength = Math.hypot(side[0], side[1], side[2]);
  const flatSide = sideLength < 0.0001 ? [1, 0, 0] as BranchVec3 : branchNormalize(side);
  const startOffset: BranchVec3 = [flatSide[0] * widthStart * 0.5, flatSide[1] * widthStart * 0.5, flatSide[2] * widthStart * 0.5];
  const endOffset: BranchVec3 = [flatSide[0] * widthEnd * 0.5, flatSide[1] * widthEnd * 0.5, flatSide[2] * widthEnd * 0.5];
  const a: BranchVec3 = [start[0] - startOffset[0], start[1] - startOffset[1], start[2] - startOffset[2]];
  const b: BranchVec3 = [start[0] + startOffset[0], start[1] + startOffset[1], start[2] + startOffset[2]];
  const c: BranchVec3 = [end[0] + endOffset[0], end[1] + endOffset[1], end[2] + endOffset[2]];
  const d: BranchVec3 = [end[0] - endOffset[0], end[1] - endOffset[1], end[2] - endOffset[2]];
  const geometricNormal = branchCross(direction, flatSide);
  // Crossed ribbon quads otherwise turn edge-on to the sky and become black
  // wires under the crown. Bias their authored normals slightly upward; the
  // geometry itself still tapers and occludes correctly, but the Lambert response
  // reads as cylindrical woody bark rather than an unlit planar silhouette.
  const normal = branchNormalize([
    geometricNormal[0],
    geometricNormal[1] + Math.hypot(geometricNormal[0], geometricNormal[1], geometricNormal[2]) * 0.34,
    geometricNormal[2],
  ], [0, 1, 0]);
  positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < 6; i += 1) normals.push(...normal);
}

/** Builds an eighteen-triangle hierarchical branch scaffold. Three primary
 * limbs use crossed tapered quads (twelve triangles) so they remain readable
 * from walking-scale orbit angles, while three secondary twigs (six triangles)
 * continue the fork hierarchy into the crown. This is a cost-neutral redesign
 * of the previous three bare cylindrical spokes: the triangle count is exactly
 * unchanged, but the silhouette now has trunk-to-limb-to-twig succession rather
 * than three identical straight sticks. Measured crown scaling is still applied
 * only at the instance matrix, preserving the evidence-backed dimensions. */
function buildBranchScaffoldGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const primaries = [
    {
      start: [0.015, 0.82, -0.01] as BranchVec3,
      elbow: [0.4, 2.5, -0.18] as BranchVec3,
      end: [1.12, 3.68, -0.58] as BranchVec3,
    },
    {
      start: [-0.012, 0.94, 0.012] as BranchVec3,
      elbow: [-0.38, 2.58, 0.18] as BranchVec3,
      end: [-1.12, 3.62, 0.58] as BranchVec3,
    },
  ];
  const pushSegment = (start: BranchVec3, end: BranchVec3, rootWidth: number, tipWidth: number, crossed = false): void => {
    const direction = branchNormalize(branchSubtract(end, start), [0, 1, 0]);
    let sideA = branchCross([0, 1, 0], direction);
    if (Math.hypot(sideA[0], sideA[1], sideA[2]) < 0.1) sideA = [1, 0, 0];
    sideA = branchNormalize(sideA);
    pushTaperedBranchQuad(positions, normals, start, end, rootWidth, tipWidth, sideA);
    if (crossed) {
      const sideB = branchNormalize(branchCross(direction, sideA), sideA);
      pushTaperedBranchQuad(positions, normals, start, end, rootWidth * 0.86, tipWidth * 0.82, sideB);
    }
  };
  for (const limb of primaries) {
    pushSegment(limb.start, limb.elbow, 0.115, 0.058, true);
    pushSegment(limb.elbow, limb.end, 0.056, 0.028);
  }
  const secondaries = [
    {
      start: branchMix(primaries[0]!.elbow, primaries[0]!.end, 0.52),
      end: [1.42, 4.38, -0.08] as BranchVec3,
      side: [0.32, 0.08, 0.94] as BranchVec3,
    },
    {
      start: branchMix(primaries[1]!.elbow, primaries[1]!.end, 0.5),
      end: [-1.38, 4.26, 0.12] as BranchVec3,
      side: [0.9, 0.06, -0.42] as BranchVec3,
    },
    {
      start: [0.01, 2.34, -0.005] as BranchVec3,
      end: [0.34, 3.86, 0.3] as BranchVec3,
      side: [0.76, 0.1, 0.64] as BranchVec3,
    },
  ];
  for (const twig of secondaries) {
    pushTaperedBranchQuad(positions, normals, twig.start, twig.end, 0.048, 0.016, twig.side);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingSphere();
  return paintWoodGeometry(geometry, 4.45);
}

/** Deterministic winter LOD dimensions. The 32 m atomic cells are small
 * enough that the close Lawn view puts only the immediate tree group in the
 * near tier; measured production-tree counts put roughly one to two dozen
 * trees inside 54 m and about one hundred inside 150 m at the acceptance
 * poses. Twelve meters of hysteresis is wider than normal walking frame-to-frame
 * error but narrow enough that a threshold crossing remains a real LOD saving. */
export const WINTER_LOD_CELL_SIZE_METERS = 32;
export const WINTER_LOD_NEAR_DISTANCE_METERS = 42;
export const WINTER_LOD_MID_DISTANCE_METERS = 150;
export const WINTER_LOD_HYSTERESIS_METERS = 12;

export const WINTER_PRIMARY_EMERGENCE_AZIMUTHS_DEGREES = [-22, 52, 126, 198, 292, 88, 254] as const;
export const WINTER_DOMINANT_PRIMARY_COUNT = 5;

type WinterBranchOrder = 1 | 2 | 3 | 4;
type WinterBranchComponent = "structural" | "twig";
type WinterChainRole = "transition" | "scaffold" | "secondary" | "interior" | "twig" | "twigTip";

interface WinterBranchSegmentSpec {
  start: BranchVec3;
  end: BranchVec3;
  radiusStart: number;
  radiusEnd: number;
  radialSides: 3 | 4;
  order: WinterBranchOrder;
  primaryIndex: number;
  component: WinterBranchComponent;
  phase: number;
  chainId: string;
  spanIndex: number;
  parentChainId: string | null;
  parentT: number | null;
  parentRadiusAtAttachment: number | null;
}

export interface WinterChainSpec {
  id: string;
  role: WinterChainRole;
  order: WinterBranchOrder;
  primaryIndex: number;
  component: WinterBranchComponent;
  parentId: string | null;
  parentT: number | null;
  parentRadiusAtAttachment: number | null;
  dominant: boolean;
  points: BranchVec3[];
  radii: number[];
}

export interface WinterBranchSkeleton {
  segments: WinterBranchSegmentSpec[];
  chains: WinterChainSpec[];
  terminalTips: BranchVec3[];
  primaryAzimuthsDegrees: readonly number[];
  maximumAzimuthGapDegrees: number;
  dominantPrimaryCount: number;
  subordinateLeaderCount: number;
  branchingOrders: 3 | 4;
}

function branchAdd(a: BranchVec3, b: BranchVec3): BranchVec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function branchScale(v: BranchVec3, scale: number): BranchVec3 {
  return [v[0] * scale, v[1] * scale, v[2] * scale];
}

function branchDistance(a: BranchVec3, b: BranchVec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function winterPolar(radius: number, azimuthDegrees: number, y: number): BranchVec3 {
  const azimuth = (azimuthDegrees * Math.PI) / 180;
  return [Math.cos(azimuth) * radius, y, Math.sin(azimuth) * radius];
}

function winterRadial(azimuthDegrees: number): BranchVec3 {
  const azimuth = (azimuthDegrees * Math.PI) / 180;
  return [Math.cos(azimuth), 0, Math.sin(azimuth)];
}

function winterTangent(azimuthDegrees: number): BranchVec3 {
  const azimuth = (azimuthDegrees * Math.PI) / 180;
  return [-Math.sin(azimuth), 0, Math.cos(azimuth)];
}

function winterClampCrown(point: BranchVec3): BranchVec3 {
  // Compress tall control points into the upper envelope instead of clipping
  // them onto one horizontal plane. The small deterministic positional
  // variation keeps the crown apex uneven rather than a flat clipped rim.
  let y = point[1];
  if (y > 5.08) {
    const compression = 0.23 + (0.5 + 0.5 * Math.sin(point[0] * 7.13 + point[2] * 11.17 + point[1] * 1.91)) * 0.08;
    y = 5.08 + (y - 5.08) * compression;
  }
  y = clamp(y, 0.72, 5.48);
  const horizontal = Math.hypot(point[0], point[2]);
  let radiusScale = horizontal > 1.86 ? 1.86 / horizontal : 1;
  // The measured-crown proxy is a broad-shouldered crown volume occupying
  // the upper tree rather than a cylinder: source radius 1.9 maps to measured
  // crown radius and source height 5.6 maps to measured tree height at
  // instance time. Rather than clipping outward control points onto that
  // surface, compress only their excess inward with deterministic positional
  // variation. This preserves a natural irregular outer rim instead of the
  // former perfectly circular clamp boundary.
  const crownCenterY = 3.08;
  const crownVerticalRadius = 2.72;
  const vertical01 = clamp((y - crownCenterY) / crownVerticalRadius, -1, 1);
  const crownRadiusAtHeight = 1.9 * Math.pow(Math.max(0.08, 1 - vertical01 ** 4), 0.25);
  const unrestrainedRadius = crownRadiusAtHeight * 0.84;
  if (horizontal > unrestrainedRadius) {
    const compression = 0.34 + (0.5 + 0.5 * Math.sin(point[0] * 5.71 + point[2] * 9.37 + y * 2.17)) * 0.14;
    const compressedRadius = unrestrainedRadius + (horizontal - unrestrainedRadius) * compression;
    radiusScale = Math.min(radiusScale, compressedRadius / horizontal);
  }
  return [point[0] * radiusScale, y, point[2] * radiusScale];
}

function winterOffsetPoint(origin: BranchVec3, azimuthDegrees: number, outward: number, sideways: number, upward: number): BranchVec3 {
  const radial = winterRadial(azimuthDegrees);
  const tangent = winterTangent(azimuthDegrees);
  return winterClampCrown([
    origin[0] + radial[0] * outward + tangent[0] * sideways,
    origin[1] + upward,
    origin[2] + radial[2] * outward + tangent[2] * sideways,
  ]);
}

function winterCubicPoint(a: BranchVec3, b: BranchVec3, c: BranchVec3, d: BranchVec3, t: number): BranchVec3 {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  const wa = u2 * u;
  const wb = 3 * u2 * t;
  const wc = 3 * u * t2;
  const wd = t2 * t;
  return [
    a[0] * wa + b[0] * wb + c[0] * wc + d[0] * wd,
    a[1] * wa + b[1] * wb + c[1] * wc + d[1] * wd,
    a[2] * wa + b[2] * wb + c[2] * wc + d[2] * wd,
  ];
}

interface WinterChainSample {
  point: BranchVec3;
  radius: number;
  tangent: BranchVec3;
  spanIndex: number;
  spanT: number;
}

function winterChainSample(chain: WinterChainSpec, t: number): WinterChainSample {
  const spanCount = chain.points.length - 1;
  const clampedT = clamp(t, 0, 1);
  const scaled = clampedT * spanCount;
  const spanIndex = Math.min(spanCount - 1, Math.floor(scaled));
  const spanT = clampedT === 1 ? 1 : scaled - spanIndex;
  const a = chain.points[spanIndex]!;
  const b = chain.points[spanIndex + 1]!;
  const radiusA = chain.radii[spanIndex]!;
  const radiusB = chain.radii[spanIndex + 1]!;
  return {
    point: branchMix(a, b, spanT),
    radius: radiusA + (radiusB - radiusA) * spanT,
    tangent: branchNormalize(branchSubtract(b, a), [0, 1, 0]),
    spanIndex,
    spanT,
  };
}

function winterMakeChain(options: {
  id: string;
  role: WinterChainRole;
  order: WinterBranchOrder;
  primaryIndex: number;
  component: WinterBranchComponent;
  parent: WinterChainSpec | null;
  parentT: number | null;
  dominant: boolean;
  controls: readonly [BranchVec3, BranchVec3, BranchVec3, BranchVec3];
  radiusStart: number;
  radiusEnd: number;
  spanCount: number;
}): WinterChainSpec {
  const points: BranchVec3[] = [];
  const radii: number[] = [];
  for (let index = 0; index <= options.spanCount; index += 1) {
    const t = index / options.spanCount;
    const curved = winterCubicPoint(options.controls[0], options.controls[1], options.controls[2], options.controls[3], t);
    // The first point is the exact parent attachment sample. Do not requantize
    // it through the crown envelope: order>=2 connectivity is bit-for-bit
    // auditable against the parent polyline at 1e-6 normalized units.
    points.push(index === 0 ? options.controls[0] : winterClampCrown(curved));
    radii.push(options.radiusStart + (options.radiusEnd - options.radiusStart) * t);
  }
  const attachment = options.parent && options.parentT !== null ? winterChainSample(options.parent, options.parentT) : null;
  return {
    id: options.id,
    role: options.role,
    order: options.order,
    primaryIndex: options.primaryIndex,
    component: options.component,
    parentId: options.parent?.id ?? null,
    parentT: options.parentT,
    parentRadiusAtAttachment: attachment?.radius ?? null,
    dominant: options.dominant,
    points,
    radii,
  };
}

function winterScaffoldControls(
  start: BranchVec3,
  end: BranchVec3,
  azimuthDegrees: number,
  spec: {
    initialRise: number;
    initialOutward: number;
    initialSide: number;
    terminalDrop: number;
    terminalBack: number;
    terminalSide: number;
    driftDegrees: number;
  },
): [BranchVec3, BranchVec3, BranchVec3, BranchVec3] {
  // Author the load-bearing limb as a true outward arc in normalized crown
  // units. The root control leaves the bole steeply but already outward; the
  // distal control is far inside the terminal radius and almost level with the
  // terminal, so the final span continues outward nearly horizontally instead
  // of merely subdividing a vertical vector. Tangential terms are small,
  // asymmetric shape terms rather than noise or amplitude jitter.
  const baseRadial = winterRadial(azimuthDegrees);
  const baseTangent = winterTangent(azimuthDegrees);
  const distalAzimuth = azimuthDegrees + spec.driftDegrees;
  const distalRadial = winterRadial(distalAzimuth);
  const distalTangent = winterTangent(distalAzimuth);
  const c1: BranchVec3 = [
    start[0] + baseRadial[0] * spec.initialOutward + baseTangent[0] * spec.initialSide,
    start[1] + spec.initialRise,
    start[2] + baseRadial[2] * spec.initialOutward + baseTangent[2] * spec.initialSide,
  ];
  const c2: BranchVec3 = [
    end[0] - distalRadial[0] * spec.terminalBack + distalTangent[0] * spec.terminalSide,
    end[1] - spec.terminalDrop,
    end[2] - distalRadial[2] * spec.terminalBack + distalTangent[2] * spec.terminalSide,
  ];
  return [start, c1, c2, end];
}

function winterLateralControls(
  start: BranchVec3,
  end: BranchVec3,
  azimuthDegrees: number,
  seed: number,
  initialBias: BranchVec3,
  interior: boolean,
): [BranchVec3, BranchVec3, BranchVec3, BranchVec3] {
  const chord = branchSubtract(end, start);
  const radial = winterRadial(azimuthDegrees);
  const tangent = winterTangent(azimuthDegrees);
  const sign = seed % 2 === 0 ? 1 : -1;
  const v1 = (interior ? 0.13 : 0.025) + (seed % 5) * 0.013;
  const v2 = (interior ? 0.004 : 0.018) + ((seed + 2) % 5) * 0.009;
  const side1 = sign * (0.045 + ((seed + 1) % 6) * 0.012);
  const side2 = sign * (interior ? 0.018 + ((seed + 4) % 6) * 0.008 : -(0.065 + ((seed + 4) % 6) * 0.014));
  const out1 = (interior ? 0.0 : 0.028) + ((seed + 3) % 4) * 0.008;
  const out2 = (interior ? 0.016 : 0.018) + ((seed + 5) % 4) * 0.007;
  const c1 = winterClampCrown([
    start[0] + chord[0] * 0.22 + initialBias[0] * 0.24 + radial[0] * out1 + tangent[0] * side1,
    start[1] + chord[1] * 0.22 + initialBias[1] * 0.24 + v1,
    start[2] + chord[2] * 0.22 + initialBias[2] * 0.24 + radial[2] * out1 + tangent[2] * side1,
  ]);
  const c2 = winterClampCrown([
    start[0] + chord[0] * 0.76 + radial[0] * out2 + tangent[0] * side2,
    start[1] + chord[1] * 0.76 + v2,
    start[2] + chord[2] * 0.76 + radial[2] * out2 + tangent[2] * side2,
  ]);
  return [start, c1, c2, end];
}

function pushWinterSegment(
  segments: WinterBranchSegmentSpec[],
  start: BranchVec3,
  end: BranchVec3,
  radiusStart: number,
  radiusEnd: number,
  radialSides: 3 | 4,
  order: WinterBranchOrder,
  primaryIndex: number,
  component: WinterBranchComponent,
  phase: number,
  chain: WinterChainSpec,
  spanIndex: number,
): void {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  if (length < 0.015) return;
  segments.push({
    start,
    end,
    radiusStart,
    radiusEnd,
    radialSides,
    order,
    primaryIndex,
    component,
    phase,
    chainId: chain.id,
    spanIndex,
    parentChainId: chain.parentId,
    parentT: chain.parentT,
    parentRadiusAtAttachment: chain.parentRadiusAtAttachment,
  });
}

function winterSegmentRadialSides(chain: WinterChainSpec, spanIndex: number, tier: "near" | "mid"): 3 | 4 {
  if (tier === "mid") return 3;
  if (chain.role === "transition" && spanIndex < 2) return 4;
  if (chain.role === "scaffold" && ((chain.dominant && spanIndex < 2) || (!chain.dominant && spanIndex === 0))) return 4;
  // Exactly five heavy lower-secondary bases keep four-sided close-range
  // sections. Together with transition and scaffold sections this is nineteen
  // four-sided spans: 137 structural spans therefore cost exactly 860 triangles.
  if (chain.role === "secondary" && chain.dominant && spanIndex === 0 && chain.id.endsWith("-0")) return 4;
  return 3;
}

/** Species-neutral winter wood is organized as a continuous asymmetric
 * scaffold, not as eight equal radial spokes. Five dominant curved limbs and
 * two subordinate leaders emerge at uneven heights from a winter-only central
 * bole transition. Every order>=2 chain starts at an exact sampled point on
 * its parent polyline and derives its base radius from the parent's local
 * radius there. Cubic control polygons are sampled into short closed-prism
 * spans; the controls themselves are curved, so curvature is intrinsic rather
 * than a collinear subdivision. Near tier reallocates PR133's fine-hairline
 * budget into 137 structural spans (860 triangles) and 82 order-three twig
 * spans (492 triangles), eliminating order-four hairlines. Mid keeps the
 * same scaffold and lower-interior architecture in the exact legacy 32
 * triangular-prism spans. Instancing, mirroring, LOD cell
 * ownership, and measured envelope scaling remain outside this topology. */
export function buildWinterBranchSkeleton(tier: "near" | "mid" = "near"): WinterBranchSkeleton {
  const chains: WinterChainSpec[] = [];
  const transitionControls: [BranchVec3, BranchVec3, BranchVec3, BranchVec3] = [
    [0, 0.34, 0],
    [0.024, 0.62, -0.018],
    [-0.034, 1.02, 0.024],
    [0.012, 1.42, -0.006],
  ];
  const transition = winterMakeChain({
    id: "central-transition",
    role: "transition",
    order: 1,
    primaryIndex: -1,
    component: "structural",
    parent: null,
    parentT: null,
    dominant: true,
    controls: transitionControls,
    radiusStart: 0.067,
    radiusEnd: 0.041,
    spanCount: tier === "near" ? 4 : 1,
  });
  chains.push(transition);

  const scaffoldSpecs = [
    { azimuth: -22, attachT: 0.38, endRadius: 1.48, endY: 3.4, driftDegrees: 18, initialRise: 0.32, initialOutward: 0.48, initialSide: 0.055, terminalDrop: -0.1, terminalBack: 1.03, terminalSide: 0.075, radiusRatio: 0.57, tipRatio: 0.34, midTipRatio: 0.5, dominant: true },
    { azimuth: 52, attachT: 0.5, endRadius: 1.62, endY: 3.38, driftDegrees: -16, initialRise: 0.34, initialOutward: 0.44, initialSide: -0.065, terminalDrop: -0.1, terminalBack: 1.05, terminalSide: -0.085, radiusRatio: 0.52, tipRatio: 0.38, midTipRatio: 0.54, dominant: true },
    { azimuth: 126, attachT: 0.61, endRadius: 1.62, endY: 5.1, driftDegrees: 14, initialRise: 1.4, initialOutward: 0.5, initialSide: 0.06, terminalDrop: 0.65, terminalBack: 1.35, terminalSide: 0.08, radiusRatio: 0.62, tipRatio: 0.32, midTipRatio: 0.48, dominant: true },
    { azimuth: 198, attachT: 0.72, endRadius: 1.56, endY: 3.28, driftDegrees: 24, initialRise: 0.5, initialOutward: 0.42, initialSide: -0.05, terminalDrop: -0.1, terminalBack: 0.87, terminalSide: -0.07, radiusRatio: 0.48, tipRatio: 0.4, midTipRatio: 0.6, dominant: true },
    { azimuth: 292, attachT: 0.84, endRadius: 1.5, endY: 3.5, driftDegrees: -22, initialRise: 0.58, initialOutward: 0.44, initialSide: 0.06, terminalDrop: -0.1, terminalBack: 0.99, terminalSide: -0.08, radiusRatio: 0.55, tipRatio: 0.35, midTipRatio: 0.52, dominant: true },
    { azimuth: 88, attachT: 0.3, endRadius: 0.75, endY: 2.02, driftDegrees: 20, initialRise: 0.4, initialOutward: 0.34, initialSide: -0.045, terminalDrop: -0.08, terminalBack: 0.73, terminalSide: 0.06, radiusRatio: 0.42, tipRatio: 0.45, midTipRatio: 0.58, dominant: false },
    { azimuth: 254, attachT: 1, endRadius: 1.04, endY: 2.45, driftDegrees: -18, initialRise: 0.45, initialOutward: 0.36, initialSide: 0.05, terminalDrop: -0.08, terminalBack: 0.77, terminalSide: -0.055, radiusRatio: 0.46, tipRatio: 0.42, midTipRatio: 0.57, dominant: false },
  ] as const;

  const scaffoldChains: WinterChainSpec[] = [];
  for (const [primaryIndex, spec] of scaffoldSpecs.entries()) {
    const attachment = winterChainSample(transition, spec.attachT);
    const end = winterClampCrown(winterPolar(spec.endRadius, spec.azimuth + spec.driftDegrees, spec.endY));
    const chain = winterMakeChain({
      id: `scaffold-${primaryIndex}`,
      role: "scaffold",
      order: 1,
      primaryIndex,
      component: "structural",
      parent: transition,
      parentT: spec.attachT,
      dominant: spec.dominant,
      controls: winterScaffoldControls(attachment.point, end, spec.azimuth, spec),
      radiusStart: attachment.radius * spec.radiusRatio,
      radiusEnd: attachment.radius * spec.radiusRatio * (tier === "mid" ? spec.midTipRatio : spec.tipRatio),
      spanCount: tier === "near" ? (spec.dominant ? 5 : 4) : (primaryIndex === 2 ? 4 : primaryIndex === 0 ? 3 : spec.dominant ? 2 : 1),
    });
    scaffoldChains.push(chain);
    chains.push(chain);
  }

  const secondaryCounts = tier === "near" ? [5, 3, 5, 3, 4, 1, 1] : [0, 0, 0, 0, 0, 0, 0];
  const secondaryChains: WinterChainSpec[] = [];
  for (const [primaryIndex, parent] of scaffoldChains.entries()) {
    const count = secondaryCounts[primaryIndex]!;
    const scaffoldAzimuth = scaffoldSpecs[primaryIndex]!.azimuth;
    for (let secondaryIndex = 0; secondaryIndex < count; secondaryIndex += 1) {
      const variation = (primaryIndex * 11 + secondaryIndex * 7) % 9;
      const sign = (primaryIndex + secondaryIndex) % 2 === 0 ? 1 : -1;
      const interior = secondaryIndex === 0;
      const attachT = tier === "mid"
        ? clamp((interior ? 0.26 : 0.52) + secondaryIndex * (interior ? 0 : 0.11) + ((primaryIndex * 5 + secondaryIndex * 3) % 4) * 0.032, 0.22, 0.78)
        : clamp(0.34 + secondaryIndex * 0.13 + ((primaryIndex * 5 + secondaryIndex * 3) % 4) * 0.035, 0.32, 0.88);
      const attachment = winterChainSample(parent, attachT);
      const forkAzimuth = scaffoldAzimuth + sign * (38 + ((primaryIndex * 13 + secondaryIndex * 17) % 53)) + (secondaryIndex - 1) * 4;
      const outward = tier === "mid"
        ? (interior ? 0.15 + variation * 0.03 : 0.54 + variation * 0.045 + (secondaryIndex === count - 1 ? 0.08 : 0))
        : interior
          ? 0.1 + variation * 0.03
          : 0.765 + variation * 0.04 + (secondaryIndex === count - 1 ? 0.12 : 0);
      const sideways = sign * ((interior ? 0.28 : 0.24) + ((primaryIndex * 3 + secondaryIndex * 5) % 6) * 0.04);
      const upward = tier === "mid"
        ? (interior
          ? 0.95 + ((primaryIndex * 2 + secondaryIndex) % 5) * 0.08
          : 1.2 + ((primaryIndex * 2 + secondaryIndex * 3) % 6) * 0.1 + secondaryIndex * 0.05)
        : interior
          ? 0.9 + ((primaryIndex * 2 + secondaryIndex) % 5) * 0.08
          : 0.37 + ((primaryIndex * 2 + secondaryIndex * 3) % 6) * 0.09 + secondaryIndex * 0.045;
      const end = winterOffsetPoint(attachment.point, forkAzimuth, outward, sideways, upward);
      const radiusRatio = tier === "mid"
        ? (interior ? 0.71 : 0.45) + ((primaryIndex + secondaryIndex * 2) % 5) * (interior ? 0.01 : 0.016)
        : (interior ? 0.62 : 0.66) + ((primaryIndex + secondaryIndex * 2) % 5) * 0.015;
      const tipRatio = tier === "mid"
        ? (interior ? 0.72 : 0.68) + ((primaryIndex * 3 + secondaryIndex) % 5) * 0.017
        : 0.43 + ((primaryIndex * 3 + secondaryIndex) % 5) * 0.021;
      const chain = winterMakeChain({
        id: `secondary-${primaryIndex}-${secondaryIndex}`,
        role: "secondary",
        order: 2,
        primaryIndex,
        component: "structural",
        parent,
        parentT: attachT,
        dominant: parent.dominant,
        controls: winterLateralControls(attachment.point, end, forkAzimuth, primaryIndex * 17 + secondaryIndex * 5, attachment.tangent, interior),
        radiusStart: attachment.radius * radiusRatio,
        radiusEnd: attachment.radius * radiusRatio * tipRatio,
        spanCount: tier === "near" ? 3 : 2,
      });
      secondaryChains.push(chain);
      chains.push(chain);
    }
  }

  const interiorChains: WinterChainSpec[] = [];
  // Curved interior leaders redistribute mass from the old outer hairline
  // shell into the lower and middle crown. Near uses uneven ownership
  // ([3,2,4,1,3,1,3]); mid gives every scaffold one direct interior leader
  // inside its fixed span budget. Both avoid a repeating radial fan.
  const interiorCounts = tier === "near" ? [3, 2, 4, 1, 3, 1, 3] : [0, 0, 0, 0, 0, 0, 0];
  for (const [primaryIndex, count] of interiorCounts.entries()) {
    const ownedSecondaries = secondaryChains.filter((chain) => chain.primaryIndex === primaryIndex);
    for (let interiorIndex = 0; interiorIndex < count; interiorIndex += 1) {
      const directScaffoldLateral = tier === "mid" ? true : interiorIndex < 2 || interiorIndex === 3;
      const parent = directScaffoldLateral || ownedSecondaries.length === 0
        ? scaffoldChains[primaryIndex]!
        : ownedSecondaries[(interiorIndex * 2 + primaryIndex) % ownedSecondaries.length]!;
      const attachT = directScaffoldLateral
        ? (tier === "mid"
          ? clamp(0.58 + ((primaryIndex + interiorIndex * 3) % 4) * 0.05, 0.56, 0.76)
          : clamp(0.42 + interiorIndex * 0.13 + ((primaryIndex + interiorIndex * 3) % 4) * 0.04, 0.38, 0.82))
        : clamp(0.46 + interiorIndex * 0.19 + ((primaryIndex + interiorIndex * 3) % 4) * 0.045, 0.42, 0.9);
      const attachment = winterChainSample(parent, attachT);
      const sign = (primaryIndex + interiorIndex) % 2 === 0 ? 1 : -1;
      const branchAzimuth = directScaffoldLateral
        ? scaffoldSpecs[primaryIndex]!.azimuth + sign * (64 + ((primaryIndex * 9 + interiorIndex * 13) % 39))
        : scaffoldSpecs[primaryIndex]!.azimuth + 180 + sign * (18 + ((primaryIndex * 7 + interiorIndex * 11) % 29));
      const end = directScaffoldLateral
        ? winterOffsetPoint(
          attachment.point,
          branchAzimuth,
          (tier === "mid" ? 0.25 : 0.66) + ((primaryIndex * 5 + interiorIndex * 3) % 6) * 0.052,
          sign * ((tier === "mid" ? 0.16 : 0.335) + ((primaryIndex + interiorIndex * 5) % 5) * 0.046),
          (tier === "mid" ? 1.55 : 0.67) + ((primaryIndex * 2 + interiorIndex * 3) % 5) * (tier === "mid" ? 0.1 : 0.105),
        )
        : winterOffsetPoint(
          attachment.point,
          branchAzimuth,
          0.32 + ((primaryIndex * 5 + interiorIndex * 3) % 6) * 0.045,
          sign * (0.18 + ((primaryIndex + interiorIndex * 5) % 5) * 0.038),
          0.34 + ((primaryIndex * 2 + interiorIndex * 3) % 5) * 0.072,
        );
      const radiusRatio = directScaffoldLateral
        ? (tier === "mid" ? 0.43 : 0.5) + ((primaryIndex + interiorIndex) % 4) * 0.022
        : 0.6 + ((primaryIndex + interiorIndex) % 4) * 0.02;
      const chain = winterMakeChain({
        id: `interior-${primaryIndex}-${interiorIndex}`,
        role: "interior",
        order: directScaffoldLateral ? 2 : 3,
        primaryIndex,
        component: "structural",
        parent,
        parentT: attachT,
        dominant: parent.dominant,
        controls: winterLateralControls(attachment.point, end, branchAzimuth, 71 + primaryIndex * 13 + interiorIndex * 7, attachment.tangent, true),
        radiusStart: attachment.radius * radiusRatio,
        radiusEnd: attachment.radius * radiusRatio * (tier === "mid" ? 0.7 + ((primaryIndex + interiorIndex * 2) % 4) * 0.0125 : 0.48 + ((primaryIndex + interiorIndex * 2) % 4) * 0.023),
        spanCount: tier === "mid" ? 1 : 2,
      });
      interiorChains.push(chain);
      chains.push(chain);
    }
  }

  if (tier === "mid") {
    // Mid winter wood uses sixteen consolidated two-span lateral chains:
    // eight scaffold-rooted order-two carriers and exactly one coarse
    // order-three fork from each carrier.  The carrier continuation remains
    // the dominant arm of each asymmetric Y; no order-three chain is a
    // parent, so there is no chained radius attenuation or re-parented
    // interior recursion.  Attachment heights, directions, lengths, and
    // radius allocations are deliberately uneven rather than a repeated
    // pitchfork motif.
    const carrierSpecs = [
      { primaryIndex: 0, attachT: 0.45, azimuthOffset: 28, outward: 0.25, sideways: 0.75, upward: 1.40, radiusRatio: 0.74, tipRatio: 0.82, forkT: 0.64, forkAzimuthOffset: 64, forkOutward: -0.05, forkSideways: -0.85, forkUpward: 0.85, forkRadiusRatio: 0.60, forkTipRatio: 0.88 },
      { primaryIndex: 1, attachT: 0.30, azimuthOffset: -35, outward: 1.05, sideways: -0.60, upward: 1.50, radiusRatio: 0.75, tipRatio: 0.82, forkT: 0.70, forkAzimuthOffset: -69, forkOutward: 0.45, forkSideways: 0.52, forkUpward: 0.75, forkRadiusRatio: 0.61, forkTipRatio: 0.91 },
      { primaryIndex: 2, attachT: 0.45, azimuthOffset: 42, outward: 0.45, sideways: 1.05, upward: 1.65, radiusRatio: 0.75, tipRatio: 0.82, forkT: 0.58, forkAzimuthOffset: 57, forkOutward: -0.20, forkSideways: -0.65, forkUpward: 0.50, forkRadiusRatio: 0.62, forkTipRatio: 0.88 },
      { primaryIndex: 2, attachT: 0.56, azimuthOffset: -38, outward: 0.30, sideways: -0.95, upward: 1.35, radiusRatio: 0.75, tipRatio: 0.82, forkT: 0.77, forkAzimuthOffset: -62, forkOutward: 0.50, forkSideways: 0.42, forkUpward: 0.45, forkRadiusRatio: 0.61, forkTipRatio: 0.90 },
      { primaryIndex: 3, attachT: 0.34, azimuthOffset: -40, outward: 0.15, sideways: 0.65, upward: 1.50, radiusRatio: 0.75, tipRatio: 0.88, forkT: 0.66, forkAzimuthOffset: 52, forkOutward: 0.05, forkSideways: -0.80, forkUpward: 0.85, forkRadiusRatio: 0.62, forkTipRatio: 0.89 },
      { primaryIndex: 4, attachT: 0.34, azimuthOffset: 38, outward: 1.00, sideways: -0.55, upward: 1.45, radiusRatio: 0.74, tipRatio: 0.86, forkT: 0.73, forkAzimuthOffset: -55, forkOutward: 0.40, forkSideways: 0.54, forkUpward: 0.90, forkRadiusRatio: 0.62, forkTipRatio: 0.92 },
      { primaryIndex: 5, attachT: 0.24, azimuthOffset: 55, outward: 0.90, sideways: 0.55, upward: 1.25, radiusRatio: 0.75, tipRatio: 0.88, forkT: 0.61, forkAzimuthOffset: -49, forkOutward: 0.20, forkSideways: -0.60, forkUpward: 0.55, forkRadiusRatio: 0.62, forkTipRatio: 0.92 },
      { primaryIndex: 6, attachT: 0.16, azimuthOffset: -45, outward: 0.10, sideways: -1.05, upward: 1.35, radiusRatio: 0.75, tipRatio: 0.95, forkT: 0.59, forkAzimuthOffset: 61, forkOutward: -0.10, forkSideways: 0.65, forkUpward: 1.00, forkRadiusRatio: 0.62, forkTipRatio: 0.95 },
    ] as const;

    for (const [carrierIndex, spec] of carrierSpecs.entries()) {
      const parent = scaffoldChains[spec.primaryIndex]!;
      const scaffoldAzimuth = scaffoldSpecs[spec.primaryIndex]!.azimuth;
      const attachment = winterChainSample(parent, spec.attachT);
      const carrierAzimuth = scaffoldAzimuth + spec.azimuthOffset;
      const end = winterOffsetPoint(attachment.point, carrierAzimuth, spec.outward, spec.sideways, spec.upward);
      const carrier = winterMakeChain({
        id: `carrier-${carrierIndex}`,
        role: "secondary",
        order: 2,
        primaryIndex: spec.primaryIndex,
        component: "structural",
        parent,
        parentT: spec.attachT,
        dominant: parent.dominant,
        controls: winterLateralControls(attachment.point, end, carrierAzimuth, 131 + carrierIndex * 19, attachment.tangent, spec.upward > 1.38),
        radiusStart: attachment.radius * spec.radiusRatio,
        radiusEnd: attachment.radius * spec.radiusRatio * spec.tipRatio,
        spanCount: 2,
      });
      chains.push(carrier);

      const forkAttachment = winterChainSample(carrier, spec.forkT);
      const forkAzimuth = carrierAzimuth + spec.forkAzimuthOffset;
      const forkEnd = winterOffsetPoint(forkAttachment.point, forkAzimuth, spec.forkOutward, spec.forkSideways, spec.forkUpward);
      const fork = winterMakeChain({
        id: `fork-${carrierIndex}`,
        role: "interior",
        order: 3,
        primaryIndex: spec.primaryIndex,
        component: "structural",
        parent: carrier,
        parentT: spec.forkT,
        dominant: parent.dominant,
        controls: winterLateralControls(forkAttachment.point, forkEnd, forkAzimuth, 211 + carrierIndex * 23, forkAttachment.tangent, true),
        radiusStart: forkAttachment.radius * spec.forkRadiusRatio,
        radiusEnd: forkAttachment.radius * spec.forkRadiusRatio * spec.forkTipRatio,
        spanCount: 2,
      });
      chains.push(fork);
    }
  }

  if (tier === "near") {
    // Twenty-two secondary terminals and seventeen interior leaders each
    // receive one continuous two-span order-three branchlet chain; two dominant
    // scaffold tips do likewise, for exactly forty-one twig chains. The former
    // order-four hairline tier is removed rather than merely thinned.
    const twigParents: Array<{ parent: WinterChainSpec; attachT: number; seed: number }> = [];
    for (const [index, parent] of secondaryChains.entries()) {
      twigParents.push({ parent, attachT: 0.82 + (index % 4) * 0.045, seed: index * 3 + 1 });
    }
    for (const [index, parent] of interiorChains.entries()) {
      twigParents.push({ parent, attachT: 0.84 + (index % 3) * 0.05, seed: 101 + index * 5 });
    }
    // Only two dominant scaffold tips need fine order-three continuation; the
    // remaining structural ends are already readable coarse terminals. This
    // chooses forty-one continuous two-span twig chains (82 triangular
    // prisms) and eliminates the visually insignificant order-four hairline
    // tier rather than merely thinning it.
    for (let index = 0; index < 2; index += 1) {
      twigParents.push({ parent: scaffoldChains[index]!, attachT: 0.9 + (index % 2) * 0.055, seed: 211 + index * 7 });
    }

    for (const [twigIndex, spec] of twigParents.entries()) {
      const attachment = winterChainSample(spec.parent, clamp(spec.attachT, 0, 0.98));
      const parentAzimuth = (Math.atan2(attachment.point[2], attachment.point[0]) * 180) / Math.PI;
      const sign = twigIndex % 2 === 0 ? 1 : -1;
      const twigAzimuth = parentAzimuth + sign * (16 + ((spec.seed * 7) % 37));
      const attachmentHorizontalRatio = Math.hypot(attachment.point[0], attachment.point[2]) / 1.86;
      const thirdOutward = (attachmentHorizontalRatio > 0.68 ? -1 : 1) * (0.145 + (spec.seed % 7) * 0.022);
      const thirdEnd = winterOffsetPoint(
        attachment.point,
        twigAzimuth,
        thirdOutward,
        sign * (0.045 + ((spec.seed + 3) % 6) * 0.014),
        0.12 + ((spec.seed + 1) % 6) * 0.034,
      );
      const radiusRatio = 0.32 + (spec.seed % 5) * 0.02;
      const thirdOrder = winterMakeChain({
        id: `twig-${twigIndex}`,
        role: "twig",
        order: 3,
        primaryIndex: spec.parent.primaryIndex,
        component: "twig",
        parent: spec.parent,
        parentT: clamp(spec.attachT, 0, 0.98),
        dominant: spec.parent.dominant,
        controls: winterLateralControls(attachment.point, thirdEnd, twigAzimuth, spec.seed, attachment.tangent, false),
        radiusStart: attachment.radius * radiusRatio,
        radiusEnd: attachment.radius * radiusRatio * 0.42,
        spanCount: 2,
      });
      chains.push(thirdOrder);
    }
  }

  const terminalTips: BranchVec3[] = [];
  const hasChildAtEnd = new Set<string>();
  for (const chain of chains) {
    if (chain.parentId !== null && chain.parentT !== null && chain.parentT >= 0.999) hasChildAtEnd.add(chain.parentId);
  }
  for (const chain of chains) {
    if (chain.role === "transition" || hasChildAtEnd.has(chain.id)) continue;
    terminalTips.push(chain.points[chain.points.length - 1]!);
  }

  const segments: WinterBranchSegmentSpec[] = [];
  for (const chain of chains) {
    for (let spanIndex = 0; spanIndex < chain.points.length - 1; spanIndex += 1) {
      pushWinterSegment(
        segments,
        chain.points[spanIndex]!,
        chain.points[spanIndex + 1]!,
        chain.radii[spanIndex]!,
        chain.radii[spanIndex + 1]!,
        winterSegmentRadialSides(chain, spanIndex, tier),
        chain.order,
        chain.primaryIndex,
        chain.component,
        chain.primaryIndex * 0.37 + spanIndex * 0.19 + chain.order * 0.11,
        chain,
        spanIndex,
      );
    }
  }

  const sortedAzimuths = [...WINTER_PRIMARY_EMERGENCE_AZIMUTHS_DEGREES].sort((a, b) => a - b);
  let maximumAzimuthGapDegrees = 360 - sortedAzimuths[sortedAzimuths.length - 1]! + sortedAzimuths[0]!;
  for (let i = 1; i < sortedAzimuths.length; i += 1) {
    maximumAzimuthGapDegrees = Math.max(maximumAzimuthGapDegrees, sortedAzimuths[i]! - sortedAzimuths[i - 1]!);
  }
  return {
    segments,
    chains,
    terminalTips,
    primaryAzimuthsDegrees: WINTER_PRIMARY_EMERGENCE_AZIMUTHS_DEGREES,
    maximumAzimuthGapDegrees,
    dominantPrimaryCount: WINTER_DOMINANT_PRIMARY_COUNT,
    subordinateLeaderCount: WINTER_PRIMARY_EMERGENCE_AZIMUTHS_DEGREES.length - WINTER_DOMINANT_PRIMARY_COUNT,
    branchingOrders: 3,
  };
}

function quantizeWinterWoodAttributes(geometry: THREE.BufferGeometry): void {
  const normal = geometry.getAttribute("normal");
  if (normal) {
    const quantizedNormals = new Int8Array(normal.count * 3);
    for (let i = 0; i < normal.count; i += 1) {
      quantizedNormals[i * 3] = Math.round(clamp(normal.getX(i), -1, 1) * 127);
      quantizedNormals[i * 3 + 1] = Math.round(clamp(normal.getY(i), -1, 1) * 127);
      quantizedNormals[i * 3 + 2] = Math.round(clamp(normal.getZ(i), -1, 1) * 127);
    }
    geometry.setAttribute("normal", new THREE.BufferAttribute(quantizedNormals, 3, true));
  }
  const color = geometry.getAttribute("color");
  if (color) {
    const quantizedColors = new Uint8Array(color.count * 3);
    for (let i = 0; i < color.count; i += 1) {
      quantizedColors[i * 3] = Math.round(clamp(color.getX(i), 0, 1) * 255);
      quantizedColors[i * 3 + 1] = Math.round(clamp(color.getY(i), 0, 1) * 255);
      quantizedColors[i * 3 + 2] = Math.round(clamp(color.getZ(i), 0, 1) * 255);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(quantizedColors, 3, true));
  }
}

function pushFacetedTaperedPrism(
  positions: number[],
  normals: number[],
  indices: number[],
  segment: WinterBranchSegmentSpec,
): void {
  const direction = branchNormalize(branchSubtract(segment.end, segment.start), [0, 1, 0]);
  const reference: BranchVec3 = Math.abs(direction[1]) < 0.86 ? [0, 1, 0] : [1, 0, 0];
  let u = branchCross(reference, direction);
  u = branchNormalize(u, [1, 0, 0]);
  const v = branchNormalize(branchCross(direction, u), [0, 0, 1]);
  const length = Math.max(0.001, Math.hypot(segment.end[0] - segment.start[0], segment.end[1] - segment.start[1], segment.end[2] - segment.start[2]));
  const axialSlope = (segment.radiusStart - segment.radiusEnd) / length;
  const ringPoint = (center: BranchVec3, radius: number, side: number): BranchVec3 => {
    const angle = segment.phase + (side / segment.radialSides) * Math.PI * 2;
    const ca = Math.cos(angle) * radius;
    const sa = Math.sin(angle) * radius;
    return [center[0] + u[0] * ca + v[0] * sa, center[1] + u[1] * ca + v[1] * sa, center[2] + u[2] * ca + v[2] * sa];
  };

  for (let side = 0; side < segment.radialSides; side += 1) {
    const next = (side + 1) % segment.radialSides;
    const base = positions.length / 3;
    const start0 = ringPoint(segment.start, segment.radiusStart, side);
    const end0 = ringPoint(segment.end, segment.radiusEnd, side);
    const end1 = ringPoint(segment.end, segment.radiusEnd, next);
    const start1 = ringPoint(segment.start, segment.radiusStart, next);
    positions.push(...start0, ...end0, ...end1, ...start1);
    const midAngle = segment.phase + ((side + 0.5) / segment.radialSides) * Math.PI * 2;
    const radial: BranchVec3 = [
      u[0] * Math.cos(midAngle) + v[0] * Math.sin(midAngle),
      u[1] * Math.cos(midAngle) + v[1] * Math.sin(midAngle),
      u[2] * Math.cos(midAngle) + v[2] * Math.sin(midAngle),
    ];
    const normal = branchNormalize([
      radial[0] + direction[0] * axialSlope,
      radial[1] + direction[1] * axialSlope,
      radial[2] + direction[2] * axialSlope,
    ], radial);
    for (let vertex = 0; vertex < 4; vertex += 1) normals.push(...normal);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/** Builds one shared closed-cross-section winter wood geometry. Structural
 * wood uses four-sided sections where thick lower limbs would otherwise read
 * triangular at close range and three-sided sections for lighter members; all
 * fine twigs are triangular prisms. No planar ribbons, crossed cards, camera
 * billboards, line primitives, or texture geometry are used. */
export function buildWinterWoodGeometry(tier: "near" | "mid", component: "structural" | "twig"): THREE.BufferGeometry {
  const skeleton = buildWinterBranchSkeleton(tier);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const segment of skeleton.segments) {
    if (segment.component !== component) continue;
    pushFacetedTaperedPrism(positions, normals, indices, segment);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  geometry.userData.winterLod = {
    tier,
    component,
    construction: "closed faceted tapered triangular/four-sided prism segments",
    triangles: indices.length / 3,
    segments: skeleton.segments.filter((segment) => segment.component === component).length,
    primaryCount: skeleton.primaryAzimuthsDegrees.length,
    maximumAzimuthGapDegrees: skeleton.maximumAzimuthGapDegrees,
    branchingOrders: skeleton.branchingOrders,
    terminalTipCount: skeleton.terminalTips.length,
    terminalTips: skeleton.terminalTips,
    terminalOwnership: component === "twig" ? "fine twig prisms" : "coarse structural terminal prisms",
  };
  const painted = paintWoodGeometry(geometry, 5.48);
  quantizeWinterWoodAttributes(painted);
  return painted;
}

export const TRUNK_CLOSE_FADE_START_METERS = 1.2;
export const TRUNK_CLOSE_FADE_END_METERS = 5.2;

function ashFract(value: number): number {
  return value - Math.floor(value);
}

function ashHash12(x: number, y: number): number {
  return ashFract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453123);
}

function ashSmooth01(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

/** Seam-continuous value noise on the periodic cylindrical angular coordinate.
 * `cellsAround` is an integer lattice count per turn; the x lattice indices wrap
 * explicitly, so noise and its smooth interpolation join exactly at +/-pi. */
function ashPeriodicValueNoise(angularTurns: number, verticalCoordinate: number, cellsAround: number, seed: number): number {
  const x = angularTurns * cellsAround + seed;
  const y = verticalCoordinate - seed * 0.37;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = ashSmooth01(x - ix);
  const fy = ashSmooth01(y - iy);
  const wrap = (index: number) => ((index % cellsAround) + cellsAround) % cellsAround;
  const x0 = wrap(ix);
  const x1 = wrap(ix + 1);
  const a = ashHash12(x0, iy);
  const b = ashHash12(x1, iy);
  const c = ashHash12(x0, iy + 1);
  const d = ashHash12(x1, iy + 1);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

function ashSmoothstep(edge0: number, edge1: number, value: number): number {
  return ashSmooth01((value - edge0) / (edge1 - edge0));
}

/** Periodic ridge profile in physical metres. The plateau widths are explicit
 * evidence parameters: broad crest, narrow flat-bottomed surface aperture, and
 * a short rounded transition rather than a sinusoidal broad albedo wave. */
export function ashBarkRidgeProfile(cycles: number, spacingMeters: number, crestWidthMeters: number, apertureWidthMeters: number): number {
  const distance = Math.abs(ashFract(cycles + 0.5) - 0.5) * spacingMeters;
  const crestEdge = crestWidthMeters * 0.5;
  const apertureEdge = spacingMeters * 0.5 - apertureWidthMeters * 0.5;
  if (distance <= crestEdge) return 1;
  if (distance >= apertureEdge) return 0;
  return 1 - ashSmooth01((distance - crestEdge) / Math.max(apertureEdge - crestEdge, 0.000001));
}

/** TypeScript twin of the exact-owner GLSL heightfield. Coordinates are
 * physical cylindrical metres: tangential arc length `s` and vertical bole
 * height `y`. The two scales interact multiplicatively: narrow primary
 * fissures own the deepest recesses, while warped diagonal coarse families
 * group and modulate them into imperfect interlace. */
export function ashBarkHeight01(species: AshBarkSpecies, tangentialMeters: number, verticalMeters: number, variantUnit: number, referenceRadiusMeters = species === "green" ? 0.5 : 0.42): number {
  const p = ASH_BARK_PARAMETERS[species];
  const seed = variantUnit * 19.73 + (species === "green" ? 4.17 : 11.31);
  const yPitch = verticalMeters / p.verticalPitchMeters;
  const radius = Math.max(referenceRadiusMeters, 0.05);
  const circumference = Math.PI * 2 * radius;
  // Angular frequencies are integers per cylindrical turn. That makes every
  // carrier exactly seam-continuous at +/-pi while rounding keeps the physical
  // spacing at the pilot reference radius inside the measured envelopes.
  const fineFrequency = Math.max(8, Math.round(circumference / p.fineSpacingMeters));
  const coarseFrequency = Math.max(3, Math.round(circumference / p.coarseSpacingMeters));
  const fineSpacing = circumference / fineFrequency;
  const coarseSpacing = circumference / coarseFrequency;
  const angularTurns = tangentialMeters / circumference;

  const fineWarpA = (ashPeriodicValueNoise(angularTurns, verticalMeters * 0.53, 9, seed) - 0.5) * 0.26;
  // Reuse the already evaluated warped carrier with an offset for the sparse
  // secondary/branching crest. Branch localization comes from independent
  // split noise below; this avoids another full noise octave in the fragment.
  const fineWarpB = fineWarpA * 0.87 - 0.09;
  const primaryCycles = angularTurns * fineFrequency + (verticalMeters * p.primarySlope) / fineSpacing + fineWarpA;
  const secondaryCycles = angularTurns * fineFrequency + (verticalMeters * p.primarySlope * 0.86) / fineSpacing + 0.47 + fineWarpB;
  const primary = ashBarkRidgeProfile(primaryCycles, fineSpacing, p.crestWidthMeters, p.apertureWidthMeters);
  const secondary = ashBarkRidgeProfile(secondaryCycles, fineSpacing, p.crestWidthMeters * 0.82, p.apertureWidthMeters);
  // A localized secondary crest appears/disappears over vertical pitch-scale
  // domains. Because the primary remains present, this forms branching and
  // merging ridges rather than a second globally repeating lattice.
  const splitNoise = ashPeriodicValueNoise(angularTurns, yPitch * 0.69, coarseFrequency, seed * 1.73);
  const splitWeight = ashSmoothstep(0.68, 0.92, splitNoise);
  const branchWeight = ashSmoothstep(0.3, 0.78, splitWeight);
  const fine = Math.max(primary, secondary * branchWeight);

  const coarseWarpA = (ashPeriodicValueNoise(angularTurns, verticalMeters * 0.29, 7, seed * 0.31) - 0.5) * 0.56;
  const coarseWarpB = (ashPeriodicValueNoise(angularTurns, verticalMeters * 0.33, 5, seed * 0.23) - 0.5) * 0.58;
  const coarseCyclesA = angularTurns * coarseFrequency + (verticalMeters * p.coarseSlopeA) / coarseSpacing + coarseWarpA;
  const coarseCyclesB = angularTurns * coarseFrequency - (verticalMeters * p.coarseSlopeB) / coarseSpacing + 0.31 + coarseWarpB;
  const coarseA = ashBarkRidgeProfile(coarseCyclesA, coarseSpacing, p.crestWidthMeters, p.apertureWidthMeters * 1.35);
  const coarseB = ashBarkRidgeProfile(coarseCyclesB, coarseSpacing, p.crestWidthMeters * 0.9, p.apertureWidthMeters * 1.35);
  const familyNoise = ashPeriodicValueNoise(angularTurns, yPitch * 0.41, Math.max(3, Math.round(coarseFrequency * 0.39)), seed * 2.11);
  const familyA = ashSmoothstep(0.5, 0.78, familyNoise);
  const familyB = 1 - ashSmoothstep(0.22, 0.5, familyNoise);
  const coarseNetwork = Math.max(coarseA * (0.08 + familyA * 0.92), coarseB * (0.08 + familyB * 0.92));
  const coarse = coarseNetwork;

  const fineWithinPlates = fine * (0.38 + coarse * 0.62);
  return Math.min(1, Math.max(0, fineWithinPlates));
}

/** Physical conservative bump depth in metres. No geometry is displaced; this
 * is the measured heightfield represented by the normal/albedo hybrid. */
export function ashBarkHeightMeters(species: AshBarkSpecies, tangentialMeters: number, verticalMeters: number, variantUnit: number, referenceRadiusMeters?: number): number {
  return ashBarkHeight01(species, tangentialMeters, verticalMeters, variantUnit, referenceRadiusMeters) * ASH_BARK_PARAMETERS[species].reliefDepthMeters;
}

function applyWoodBarkDetailMaterial(material: THREE.MeshLambertMaterial, simplifiedBranchDetail = false): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
  const green = ASH_BARK_PARAMETERS.green;
  const white = ASH_BARK_PARAMETERS.white;
  const greenBase = new THREE.Color(TREE_TRUNK).offsetHSL(-0.006, 0.005, 0.026);
  const whiteBase = new THREE.Color(TREE_TRUNK).offsetHSL(0.004, -0.055, 0.045);
  const colorGlsl = (color: THREE.Color) => `vec3(${color.r.toFixed(6)}, ${color.g.toFixed(6)}, ${color.b.toFixed(6)})`;
  const f = (value: number) => value.toFixed(7);
  const ashFunctions = simplifiedBranchDetail ? "" : /* glsl */ `
float uvaAshHash12(vec2 p) {
  return fract(sin(p.x * 127.1 + p.y * 311.7) * 43758.5453123);
}
float uvaAshRidgeProfile(float cycles, float spacingMeters, float crestWidthMeters, float apertureWidthMeters) {
  float ridgeDistance = abs(fract(cycles + 0.5) - 0.5) * spacingMeters;
  float crestEdge = crestWidthMeters * 0.5;
  float apertureEdge = spacingMeters * 0.5 - apertureWidthMeters * 0.5;
  return 1.0 - smoothstep(crestEdge, apertureEdge, ridgeDistance);
}
float uvaAshPeriodicValueNoise(float angularTurns, float verticalCoordinate, float cellsAround, float seed) {
  float x = angularTurns * cellsAround + seed;
  float y = verticalCoordinate - seed * 0.37;
  vec2 i = floor(vec2(x, y));
  vec2 fp = fract(vec2(x, y));
  vec2 u = fp * fp * (3.0 - 2.0 * fp);
  float x0 = mod(i.x, cellsAround);
  float x1 = mod(i.x + 1.0, cellsAround);
  float a = uvaAshHash12(vec2(x0, i.y));
  float b = uvaAshHash12(vec2(x1, i.y));
  float c = uvaAshHash12(vec2(x0, i.y + 1.0));
  float d = uvaAshHash12(vec2(x1, i.y + 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float uvaAshHeight01(float species, float tangentialMeters, float verticalMeters, float variantUnit, float referenceRadiusMeters) {
  float fineSpacingMeasured = species < 1.5 ? ${f(green.fineSpacingMeters)} : ${f(white.fineSpacingMeters)};
  float coarseSpacingMeasured = species < 1.5 ? ${f(green.coarseSpacingMeters)} : ${f(white.coarseSpacingMeters)};
  float crestWidth = species < 1.5 ? ${f(green.crestWidthMeters)} : ${f(white.crestWidthMeters)};
  float apertureWidth = species < 1.5 ? ${f(green.apertureWidthMeters)} : ${f(white.apertureWidthMeters)};
  float verticalPitch = species < 1.5 ? ${f(green.verticalPitchMeters)} : ${f(white.verticalPitchMeters)};
  float primarySlope = species < 1.5 ? ${f(green.primarySlope)} : ${f(white.primarySlope)};
  float coarseSlopeA = species < 1.5 ? ${f(green.coarseSlopeA)} : ${f(white.coarseSlopeA)};
  float coarseSlopeB = species < 1.5 ? ${f(green.coarseSlopeB)} : ${f(white.coarseSlopeB)};
  float seed = variantUnit * 19.73 + (species < 1.5 ? 4.17 : 11.31);
  float yPitch = verticalMeters / verticalPitch;
  float radius = max(referenceRadiusMeters, 0.05);
  float circumference = 6.2831853 * radius;
  float fineFrequency = max(8.0, floor(circumference / fineSpacingMeasured + 0.5));
  float coarseFrequency = max(3.0, floor(circumference / coarseSpacingMeasured + 0.5));
  float fineSpacing = circumference / fineFrequency;
  float coarseSpacing = circumference / coarseFrequency;
  float angularTurns = tangentialMeters / circumference;

  float fineWarpA = (uvaAshPeriodicValueNoise(angularTurns, verticalMeters * 0.53, 9.0, seed) - 0.5) * 0.26;
  float fineWarpB = fineWarpA * 0.87 - 0.09;
  float primaryCycles = angularTurns * fineFrequency + (verticalMeters * primarySlope) / fineSpacing + fineWarpA;
  float secondaryCycles = angularTurns * fineFrequency + (verticalMeters * primarySlope * 0.86) / fineSpacing + 0.47 + fineWarpB;
  float primary = uvaAshRidgeProfile(primaryCycles, fineSpacing, crestWidth, apertureWidth);
  float secondary = uvaAshRidgeProfile(secondaryCycles, fineSpacing, crestWidth * 0.82, apertureWidth);
  float splitNoise = uvaAshPeriodicValueNoise(angularTurns, yPitch * 0.69, coarseFrequency, seed * 1.73);
  float splitWeight = smoothstep(0.68, 0.92, splitNoise);
  float branchWeight = smoothstep(0.3, 0.78, splitWeight);
  float fine = max(primary, secondary * branchWeight);

  float coarseWarpA = (uvaAshPeriodicValueNoise(angularTurns, verticalMeters * 0.29, 7.0, seed * 0.31) - 0.5) * 0.56;
  float coarseWarpB = (uvaAshPeriodicValueNoise(angularTurns, verticalMeters * 0.33, 5.0, seed * 0.23) - 0.5) * 0.58;
  float coarseCyclesA = angularTurns * coarseFrequency + (verticalMeters * coarseSlopeA) / coarseSpacing + coarseWarpA;
  float coarseCyclesB = angularTurns * coarseFrequency - (verticalMeters * coarseSlopeB) / coarseSpacing + 0.31 + coarseWarpB;
  float coarseA = uvaAshRidgeProfile(coarseCyclesA, coarseSpacing, crestWidth, apertureWidth * 1.35);
  float coarseB = uvaAshRidgeProfile(coarseCyclesB, coarseSpacing, crestWidth * 0.9, apertureWidth * 1.35);
  float familyNoise = uvaAshPeriodicValueNoise(angularTurns, yPitch * 0.41, max(3.0, floor(coarseFrequency * 0.39 + 0.5)), seed * 2.11);
  float familyA = smoothstep(0.5, 0.78, familyNoise);
  float familyB = 1.0 - smoothstep(0.22, 0.5, familyNoise);
  float coarseNetwork = max(coarseA * (0.08 + familyA * 0.92), coarseB * (0.08 + familyB * 0.92));
  float coarse = coarseNetwork;
  float fineWithinPlates = fine * (0.38 + coarse * 0.62);
  return clamp(fineWithinPlates, 0.0, 1.0);
}
`;
  const barkDetail = simplifiedBranchDetail
    ? /* glsl */ `
{
  float uvaWoodY = vUvaWoodLocal.y;
  float uvaWoodLongWave = sin(uvaWoodY * 7.4 + (vUvaWoodLocal.x + vUvaWoodLocal.z) * 5.2);
  float uvaWoodFineWave = sin(uvaWoodY * 17.0 - vUvaWoodLocal.x * 3.1);
  float uvaBarkTone = 0.945 + (uvaWoodLongWave * 0.5 + 0.5) * 0.075 + uvaWoodFineWave * 0.018;
  float uvaBarkHeightLift = smoothstep(0.0, 2.2, uvaWoodY) * 0.035;
  vec3 uvaBarkMultiplier = vec3(uvaBarkTone + uvaBarkHeightLift, uvaBarkTone * 0.985 + uvaBarkHeightLift, uvaBarkTone * 0.94 + uvaBarkHeightLift);
  float uvaBarkDetailDistance = length(vUvaWorldPosition - cameraPosition);
  float uvaBarkDetailWeight = 1.0 - smoothstep(18.0, 70.0, uvaBarkDetailDistance);
  diffuseColor.rgb *= mix(vec3(1.0), uvaBarkMultiplier, uvaBarkDetailWeight);
}
`
    : /* glsl */ `
float uvaAshBarkHeightMeters = 0.0;
float uvaAshBarkNormalWeight = 0.0;
{
  float uvaAshSpecies = 0.0;
  float uvaAshVariant = 0.0;
  float uvaAshMetadataKey = floor(-vUvaTrunkInstanceColor.r + 0.5);
  if (uvaAshMetadataKey >= ${ASH_BARK_METADATA_GREEN_BASE}.0 && uvaAshMetadataKey < ${ASH_BARK_METADATA_WHITE_BASE}.0) {
    uvaAshSpecies = 1.0;
    uvaAshVariant = uvaAshMetadataKey - ${ASH_BARK_METADATA_GREEN_BASE}.0;
  } else if (uvaAshMetadataKey >= ${ASH_BARK_METADATA_WHITE_BASE}.0 && uvaAshMetadataKey < ${ASH_BARK_METADATA_WHITE_BASE + ASH_BARK_METADATA_VARIANT_COUNT}.0) {
    uvaAshSpecies = 2.0;
    uvaAshVariant = uvaAshMetadataKey - ${ASH_BARK_METADATA_WHITE_BASE}.0;
  }
  if (uvaAshSpecies > 0.5) {
    float uvaAshWidthScale = clamp(vUvaTrunkInstanceColor.g, 0.7, 1.9);
    float uvaAshHeightScale = clamp(vUvaTrunkInstanceColor.b, 0.9, 2.3);
    float uvaAshLocalRadius = max(length(vUvaWoodLocal.xz), 0.001);
    float uvaAshAngle = atan(vUvaWoodLocal.z, vUvaWoodLocal.x);
    // Physical cylindrical coordinates in metres: tangential arc length and
    // vertical height after the exact instance scales, never texture repeats.
    float uvaAshS = uvaAshAngle * uvaAshLocalRadius * uvaAshWidthScale;
    float uvaAshY = vUvaWoodLocal.y * uvaAshHeightScale;
    float uvaAshVariantUnit = clamp(uvaAshVariant / ${(ASH_BARK_METADATA_VARIANT_COUNT - 1).toFixed(1)}, 0.0, 1.0);
    float uvaAshReferenceRadius = max(0.31 * uvaAshWidthScale, 0.05);
    float uvaAshReferenceS = uvaAshAngle * uvaAshReferenceRadius;
    float uvaAshHeightValue = uvaAshHeight01(uvaAshSpecies, uvaAshReferenceS, uvaAshY, uvaAshVariantUnit, uvaAshReferenceRadius);
    float uvaAshReliefDepth = uvaAshSpecies < 1.5 ? ${f(green.reliefDepthMeters)} : ${f(white.reliefDepthMeters)};
    float uvaAshDetailDistance = length(vUvaWorldPosition - cameraPosition);
    float uvaAshPixelPitch = max(fwidth(uvaAshS), fwidth(uvaAshY));
    float uvaAshDetailWeight = (1.0 - smoothstep(18.0, 70.0, uvaAshDetailDistance))
      * (1.0 - smoothstep(0.018, 0.055, uvaAshPixelPitch));
    uvaAshBarkHeightMeters = uvaAshHeightValue * uvaAshReliefDepth;
    uvaAshBarkNormalWeight = uvaAshDetailWeight;
    vec3 uvaAshBase = uvaAshSpecies < 1.5 ? ${colorGlsl(greenBase)} : ${colorGlsl(whiteBase)};
    float uvaAshInstanceTone = 0.965 + uvaAshVariantUnit * 0.055;
    // Nonlinear recess occlusion: narrow fissure bottoms receive most of the
    // darkening; broad coarse modulation changes relief grouping but not base
    // hue in wide waves. Crest lift remains deliberately subordinate.
    float uvaAshRecess = pow(1.0 - uvaAshHeightValue, 2.35);
    float uvaAshCrest = smoothstep(0.72, 0.98, uvaAshHeightValue);
    float uvaAshRecessStrength = uvaAshSpecies < 1.5 ? 0.34 : 0.28;
    vec3 uvaAshColor = uvaAshBase * uvaAshInstanceTone;
    uvaAshColor *= 1.0 - uvaAshRecess * uvaAshRecessStrength;
    uvaAshColor *= 1.0 + uvaAshCrest * 0.052;
    diffuseColor.rgb = mix(uvaAshBase * uvaAshInstanceTone, uvaAshColor, uvaAshDetailWeight);
  } else {
    float uvaWoodAngle = atan(vUvaWoodLocal.z, vUvaWoodLocal.x);
    float uvaWoodY = vUvaWoodLocal.y;
    float uvaBarkLongWave = sin(uvaWoodAngle * 9.0 + sin(uvaWoodY * 2.7) * 0.9 + sin(uvaWoodY * 11.3 + uvaWoodAngle * 2.0) * 0.32);
    float uvaBarkFineWave = sin(uvaWoodY * 21.0 + uvaWoodAngle * 4.0) * sin(uvaWoodAngle * 3.0 - uvaWoodY * 5.2);
    float uvaBarkGroove = smoothstep(0.15, 0.95, uvaBarkLongWave * 0.5 + 0.5);
    float uvaBarkTone = 0.93 + uvaBarkGroove * 0.1 + uvaBarkFineWave * 0.025;
    float uvaBarkHeightLift = smoothstep(0.0, 2.2, uvaWoodY) * 0.035;
    vec3 uvaBarkMultiplier = vec3(uvaBarkTone + uvaBarkHeightLift, uvaBarkTone * 0.985 + uvaBarkHeightLift, uvaBarkTone * 0.94 + uvaBarkHeightLift);
    float uvaBarkDetailDistance = length(vUvaWorldPosition - cameraPosition);
    float uvaBarkDetailWeight = 1.0 - smoothstep(18.0, 70.0, uvaBarkDetailDistance);
    diffuseColor.rgb *= mix(vec3(1.0), uvaBarkMultiplier, uvaBarkDetailWeight);
  }
}
`;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#define LAMBERT", "#define LAMBERT\nvarying vec3 vUvaWoodLocal;\nvarying vec3 vUvaTrunkInstanceColor;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vUvaWoodLocal = position;
        #ifdef USE_INSTANCING_COLOR
          vUvaTrunkInstanceColor = instanceColor;
        #else
          vUvaTrunkInstanceColor = vec3(1.0);
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#define LAMBERT", `#define LAMBERT
varying vec3 vUvaWoodLocal;
varying vec3 vUvaTrunkInstanceColor;
${ashFunctions}`)
      // This material instance is trunk/branch wood only, so a negative raw
      // instance red can never be facade/paver/bluestone ownership here. Keep
      // the shared monolithic metadata cascade from claiming exact ash keys:
      // sanitize only the cascade input while the bark branch continues to
      // decode raw per-instance ownership from vUvaTrunkInstanceColor.
      .replace(
        "vec3 uvaInputColor = vColor.rgb;",
        `vec3 uvaInputColor = vColor.rgb;
if (vUvaTrunkInstanceColor.r < -0.5) uvaInputColor = vec3(0.24, 0.17, 0.11);`,
      )
      .replace("#include <color_fragment>", `#include <color_fragment>${barkDetail}`);
    if (!simplifiedBranchDetail) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "normal = uvaPerturbNormalArb(-vViewPosition, normal, uvaProceduralBumpDerivative, faceDirection);",
        `normal = uvaPerturbNormalArb(-vViewPosition, normal, uvaProceduralBumpDerivative, faceDirection);
        if (uvaAshBarkNormalWeight > 0.0001) {
          vec2 uvaAshBumpDerivative = vec2(dFdx(uvaAshBarkHeightMeters), dFdy(uvaAshBarkHeightMeters)) * (2.35 * uvaAshBarkNormalWeight);
          uvaAshBumpDerivative = clamp(uvaAshBumpDerivative, vec2(-0.065), vec2(0.065));
          normal = uvaPerturbNormalArb(-vViewPosition, normal, uvaAshBumpDerivative, faceDirection);
        }`,
      );
    }
    // Bark under a crown should remain a shaded brown surface rather than a
    // black silhouette. Reuse the shared shader's shadedness/night terms and
    // modulate the tiny fill by albedo, so this is restrained woody ambient
    // separation rather than an emissive decal or an added light source.
    shader.fragmentShader = shader.fragmentShader.replace(
      "vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;",
      /* glsl */ `
vec3 uvaWoodAlbedo = max(diffuseColor.rgb, vec3(0.0));
vec3 uvaWoodLift = sqrt(uvaWoodAlbedo) * vec3(0.96, 0.78, 0.6);
float uvaWoodFill = (${simplifiedBranchDetail ? "0.04" : "0.026"} + uvaFullyShaded * 0.018) * (1.0 - uvaNightAmount * 0.65);
vec3 outgoingLight = uvaStylized + uvaWoodLift * uvaWoodFill + totalEmissiveRadiance;`,
    );
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-wood-bark-detail-v3${simplifiedBranchDetail ? "-branch" : "-measured-ash"}`;
}

function applyTrunkCloseFadeMaterial(material: THREE.MeshLambertMaterial): void {
  material.transparent = true;
  material.depthWrite = false;
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    const closeFade = /* glsl */ `
{
  float uvaTrunkDistance = length(vUvaWorldPosition - cameraPosition);
  float uvaTrunkFade = smoothstep(${TRUNK_CLOSE_FADE_START_METERS.toFixed(2)}, ${TRUNK_CLOSE_FADE_END_METERS.toFixed(2)}, uvaTrunkDistance);
  diffuseColor.a *= uvaTrunkFade;
}
`;
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>${closeFade}`);
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-trunk-close-alpha-fade-v1`;
}

function offsetHsl(color: THREE.Color, h: number, s: number, l: number): void {
  color.getHSL(scratchHsl);
  color.setHSL(
    (scratchHsl.h + h + 1) % 1,
    Math.max(0.12, Math.min(0.72, scratchHsl.s + s)),
    Math.max(0.18, Math.min(0.52, scratchHsl.l + l)),
  );
}

export interface CanopyColorContext {
  archetype?: CanopyArchetype;
  measured?: MeasuredCanopyDimensions | null;
}

export function canopyColor(tree: TreePoint, season: Season, out: THREE.Color, context: CanopyColorContext = {}): void {
  const rng = mulberry32(hashString(tree.id) ^ 0x72f31a9d);
  const a = rng();
  const b = rng();
  const c = rng();
  const archetype = context.archetype ?? canopyArchetypeForTree(tree, context.measured ?? null);
  const spec = CANOPY_ARCHETYPES[archetype];
  if (season === "autumn") {
    const region = valueNoise2(tree.position[0] * 0.007 + 4.3, tree.position[1] * 0.007 - 8.1);
    const groveNoise = valueNoise2(tree.position[0] * 0.018 - 2.2, tree.position[1] * 0.018 + 5.4);
    const species = Math.max(
      0,
      Math.min(1, region * 0.25 + groveNoise * 0.2 + spec.autumnCenter * 0.48 + (a - 0.5) * spec.autumnSpread * 0.55),
    );
    let upper = 1;
    while (upper < AUTUMN_RAMP.length - 1 && species > AUTUMN_RAMP[upper]![0]) upper += 1;
    const lowerStop = AUTUMN_RAMP[upper - 1]!;
    const upperStop = AUTUMN_RAMP[upper]!;
    const blend = (species - lowerStop[0]) / Math.max(0.0001, upperStop[0] - lowerStop[0]);
    out.setHex(lowerStop[1]).lerp(scratchAutumnColor.setHex(upperStop[1]), Math.max(0, Math.min(1, blend)));
    offsetHsl(out, spec.autumnHueBias + (a - 0.5) * 0.018, (b - 0.5) * 0.12, 0.02 + (c - 0.5) * 0.105 + spec.lightnessBias);
    return;
  }
  out.setHex(SEASON_TINTS[season]);
  const spread = season === "spring" ? 0.04 : season === "summer" ? 0.03 : 0.022;
  const seasonalHueBias = season === "winter" ? 0 : spec.growingSeasonHueBias * (season === "spring" ? 1.25 : 1);
  offsetHsl(out, (a - 0.5) * spread + seasonalHueBias, (b - 0.5) * 0.14, (c - 0.5) * 0.11 + spec.lightnessBias * 0.55);
}

function writeCanopyColors(cell: TreeCell, season: Season): void {
  for (let i = 0; i < cell.trees.length; i += 1) {
    const plan = cell.plans[i]!;
    canopyColor(plan.tree, season, scratchColor, { archetype: plan.archetype, measured: plan.measured });
    const canopyMesh = cell.consolidatedCanopies ? cell.canopies[cell.consolidatedCanopySlot] : cell.canopies[plan.archetype];
    canopyMesh.setColorAt(cell.canopyIndexes[i]!, scratchColor);
    cell.farCanopies.setColorAt(i, scratchColor);
  }
  for (const mesh of Object.values(cell.canopies)) {
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  if (cell.farCanopies.instanceColor) cell.farCanopies.instanceColor.needsUpdate = true;
}

function buildTreeDensity(trees: TreePoint[]): Map<string, number> {
  const cellSize = 32;
  const counts = new Map<string, number>();
  for (const tree of trees) {
    const key = `${Math.floor(tree.position[0] / cellSize)},${Math.floor(tree.position[1] / cellSize)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const density = new Map<string, number>();
  for (const tree of trees) {
    const cx = Math.floor(tree.position[0] / cellSize);
    const cz = Math.floor(tree.position[1] / cellSize);
    let neighbors = 0;
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        neighbors += counts.get(`${cx + dx},${cz + dz}`) ?? 0;
      }
    }
    density.set(tree.id, Math.max(0, Math.min(1, (neighbors - 1) / 9)));
  }
  return density;
}

function centralGroundsPriority(x: number, z: number, axis: ReturnType<typeof lawnAxis>): number {
  if (!axis) return Math.hypot(x, z) < 520 ? 1 : 0;
  const c = axisCoords(axis, x, z);
  return c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142 ? 1 : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function canopyArchetypeForTree(tree: TreePoint, measured: MeasuredCanopyDimensions | null = null): CanopyArchetype {
  if (measured) {
    const crownToHeight = measured.crownRadiusMeters / measured.heightMeters;
    if (crownToHeight >= 0.3) return "spreading";
    if (crownToHeight <= 0.24) return "upright";
    return "rounded";
  }
  const rng = mulberry32(hashString(`${tree.id}:habit`));
  const regional = valueNoise2(tree.position[0] * 0.006 + 8.4, tree.position[1] * 0.006 - 3.7);
  const grove = valueNoise2(tree.position[0] * 0.017 - 5.1, tree.position[1] * 0.017 + 2.8);
  const mixture = regional * 0.54 + grove * 0.34 + (rng() - 0.5) * 0.025 + 0.06;
  if (mixture < 0.42) return "spreading";
  if (mixture > 0.68) return "upright";
  return "rounded";
}

export function planTreeRender(tree: TreePoint, density: number, placement: TreePlacement = treePlacement(tree)): TreeRenderPlan {
  const archetype = canopyArchetypeForTree(tree, placement.measured);
  const spec = CANOPY_ARCHETYPES[archetype];
  const rng = mulberry32(hashString(tree.id));
  const a = rng();
  const b = rng();
  const c = rng();
  const d = rng();
  const e = rng();
  const f = rng();
  const g = rng();
  const openGrown = 1 - density;
  let targetHeightMeters: number;
  let targetCrownRadiusMeters: number;
  if (placement.measured) {
    targetHeightMeters = clamp(placement.measured.heightMeters, MEASURED_TREE_HEIGHT_MIN_METERS, MEASURED_TREE_HEIGHT_MAX_METERS);
    targetCrownRadiusMeters = clamp(placement.measured.crownRadiusMeters, MEASURED_CROWN_RADIUS_MIN_METERS, MEASURED_CROWN_RADIUS_MAX_METERS);
  } else if (archetype === "spreading") {
    targetHeightMeters = 8.8 + b * 7.2 + openGrown * 2.2;
    targetCrownRadiusMeters = 3.35 + c * 2.35 + openGrown * 0.9;
  } else if (archetype === "upright") {
    targetHeightMeters = 10.8 + b * 9.2 + density * 1.4;
    targetCrownRadiusMeters = 2.25 + c * 1.45 + openGrown * 0.34;
  } else {
    targetHeightMeters = 9.4 + b * 7.6 + openGrown * 1.35;
    targetCrownRadiusMeters = 2.8 + c * 1.85 + openGrown * 0.56;
  }

  const canopyYScale = clamp(
    targetHeightMeters / spec.referenceHeightMeters,
    MEASURED_TREE_HEIGHT_MIN_METERS / spec.referenceHeightMeters,
    MEASURED_TREE_HEIGHT_MAX_METERS / spec.referenceHeightMeters,
  );
  const crownScale = clamp(
    targetCrownRadiusMeters / spec.referenceCrownRadiusMeters,
    0.72,
    MEASURED_CROWN_RADIUS_MAX_METERS / spec.referenceCrownRadiusMeters,
  );
  return {
    tree,
    x: placement.x,
    z: placement.z,
    measured: placement.measured,
    positionCorrected: placement.positionCorrected,
    archetype,
    targetHeightMeters,
    targetCrownRadiusMeters,
    trunkWidthScale: treeTrunkWidthScale(targetCrownRadiusMeters, targetHeightMeters),
    // Measured height belongs to the crown envelope; it should not stretch the
    // unbranched bole into a telephone pole. Open-grown broadleaf trees hand
    // off to scaffold limbs after a few walking-scale meters, while the branch
    // scaffold continues upward into the measured crown volume.
    trunkHeightScale: clamp(1.12 + (canopyYScale - 1) * 0.28 + (d - 0.5) * 0.1, 1.05, 2.15),
    canopyXScale: crownScale * (0.88 + a * 0.24),
    canopyYScale,
    canopyZScale: crownScale * (0.88 + (1 - a) * 0.24),
    canopyYawOffset: (e - 0.5) * 0.46,
    canopyLeanX: (f - 0.5) * 0.05,
    canopyLeanZ: (g - 0.5) * 0.05,
  };
}

export interface VegetationOptions {
  measuredCanopyPilot?: boolean;
  groundDetail?: GroundDetailLookup | null;
}

export function buildVegetation(world: WorldSnapshot, terrain?: TerrainSampler, options: VegetationOptions = {}): VegetationSystem {
  const group = new THREE.Group();
  group.name = "vegetation";
  const disposables: { dispose(): void }[] = [];

  const osmTrees = world.points.filter((p) => p.kind === "tree");
  const pilotTrees: TreePoint[] = options.measuredCanopyPilot
    ? MEASURED_CANOPY_PILOT_EVIDENCE.map((entry) => ({ id: entry.treeId, position: entry.position, kind: "tree" }))
    : [];
  const ohillWoodland = generateOHillWoodland(world);
  const woodlandTrees: TreePoint[] = ohillWoodland.detailedTrees.map((tree) => ({
    id: tree.id,
    position: tree.position,
    kind: "tree",
  }));
  const sourceTrees = [...osmTrees, ...pilotTrees, ...woodlandTrees];
  const axis = lawnAxis(world);
  const placements = new Map(sourceTrees.map((tree) => [tree.id, treePlacement(tree)]));
  const trees = sourceTrees.filter((tree) => {
    const placement = placements.get(tree.id)!;
    return !isUpperLawnClearZone(axis, placement.x, placement.z);
  });
  const osmTreeIds = new Set(osmTrees.map((tree) => tree.id));
  const treeDensity = buildTreeDensity(trees.filter((tree) => osmTreeIds.has(tree.id)));
  // Resolve photographic-pilot ownership from live placements and render
  // plans.  Only the stable tree ids are fixed; no world position or measured
  // radius is compiled into the shader as a constant.
  setLeafCanopyPhotoPilotTargets(LEAFSET027_PHOTO_PILOT_TREE_IDS.flatMap((treeId) => {
    const tree = trees.find((candidate) => candidate.id === treeId);
    if (!tree) return [];
    const plan = planTreeRender(tree, treeDensity.get(tree.id) ?? 0, placements.get(tree.id));
    return [{ x: plan.x, z: plan.z, crownRadiusMeters: plan.targetCrownRadiusMeters }];
  }));
  const lamps = world.points.filter((p) => p.kind === "lamp");

  const treeCells: TreeCell[] = [];
  const winterLodCells = new Map<string, WinterLodCellState>();
  let woodlandInterior: Record<CanopyArchetype, {
    mesh: THREE.InstancedMesh;
    canopies: OHillWoodlandInteriorCanopy[];
  }> | null = null;
  let canopiesAllowed = true;
  let canopyGeometrySets: Record<CanopyGeometryDetail, Record<CanopyArchetype, THREE.BufferGeometry>> | null = null;
  let consolidatedCanopyGeometryFor: ((detail: CanopyGeometryDetail, plans: readonly TreeRenderPlan[]) => THREE.BufferGeometry) | null = null;

  if (trees.length > 0) {
    const byCell = new Map<string, TreePoint[]>();
    for (const tree of trees) {
      const placement = placements.get(tree.id)!;
      const key = isOHillWoodlandTreeId(tree.id)
        ? OHILL_WOODLAND_CELL_KEY
        : `${Math.floor(placement.x / TREE_CELL_SIZE)},${Math.floor(placement.z / TREE_CELL_SIZE)}`;
      let list = byCell.get(key);
      if (!list) {
        list = [];
        byCell.set(key, list);
      }
      list.push(tree);
    }

    const trunkGeometry = buildTrunkGeometry();
    const branchScaffoldGeometry = buildBranchScaffoldGeometry();
    const winterNearStructuralGeometry = buildWinterWoodGeometry("near", "structural");
    const winterNearTwigGeometry = buildWinterWoodGeometry("near", "twig");
    const winterMidStructuralGeometry = buildWinterWoodGeometry("mid", "structural");
    const canopyGeometries: Record<CanopyGeometryDetail, Record<CanopyArchetype, THREE.BufferGeometry>> = {
      high: {
        spreading: buildCanopyGeometry("spreading", "high"),
        rounded: buildCanopyGeometry("rounded", "high"),
        upright: buildCanopyGeometry("upright", "high"),
      },
      medium: {
        spreading: buildCanopyGeometry("spreading", "medium"),
        rounded: buildCanopyGeometry("rounded", "medium"),
        upright: buildCanopyGeometry("upright", "medium"),
      },
    };
    canopyGeometrySets = canopyGeometries;
    const canopyShapeAtlas = buildCanopyShapeAtlas(canopyGeometries);
    LEAF_CANOPY_UNIFORMS.shapeAtlas.value = canopyShapeAtlas;
    const consolidatedCanopyGeometryCache = new Map<string, THREE.BufferGeometry>();
    consolidatedCanopyGeometryFor = (detail, plans) => {
      const shapeCodes = plans.map((plan) => CONSOLIDATED_CANOPY_SHAPE_CODES[plan.archetype]);
      const cacheKey = `${detail}:${shapeCodes.join("-")}`;
      let geometry = consolidatedCanopyGeometryCache.get(cacheKey);
      if (!geometry) {
        geometry = buildConsolidatedCanopyGeometry(canopyGeometries[detail], shapeCodes, dominantConsolidatedCanopySlot(plans));
        consolidatedCanopyGeometryCache.set(cacheKey, geometry);
        disposables.push(geometry);
      }
      return geometry;
    };
    const canopyVerticalExtents = {} as Record<CanopyArchetype, { min: number; max: number }>;
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      canopyVerticalExtents[archetype] = verticalExtentOf(canopyGeometries.high[archetype]);
    }
    const farCanopyGeometry = buildFarCanopyGeometry();
    const farVerticalExtent = verticalExtentOf(farCanopyGeometry);
    disposables.push(
      trunkGeometry,
      branchScaffoldGeometry,
      winterNearStructuralGeometry,
      winterNearTwigGeometry,
      winterMidStructuralGeometry,
      ...Object.values(canopyGeometries.high),
      ...Object.values(canopyGeometries.medium),
      farCanopyGeometry,
      canopyShapeAtlas,
    );

    const leafClusterTexture = createLeafClusterTexture();
    LEAF_CANOPY_UNIFORMS.photoAtlas.value = leafset027ClusterAtlasTexture();
    LEAF_CANOPY_UNIFORMS.photoActive = leafset027TextureActiveUniform();
    const trunkMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
    const branchMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide });
    const canopyMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true,
      map: leafClusterTexture,
      alphaTest: 0.24,
      // Do not add a constant warm emissive floor: at UVA's measured crown
      // sizes that floor dominates the dark green/russet albedo and turns
      // shaded leaf masses brown. Canopy-specific indirect fill is supplied by
      // the leaf shader instead, so seasonal hue remains intact.
      emissive: 0x000000,
      emissiveIntensity: 0,
      side: THREE.FrontSide,
    });
    canopyMaterial.alphaToCoverage = true;
    applyStylizedLighting(trunkMaterial);
    applyWoodBarkDetailMaterial(trunkMaterial);
    applyTrunkCloseFadeMaterial(trunkMaterial);
    applyStylizedLighting(branchMaterial);
    applyWoodBarkDetailMaterial(branchMaterial, true);
    applyStylizedLighting(canopyMaterial);
    applyLeafCanopyMaterial(canopyMaterial);
    const canopyDepthMaterial = createLeafCanopyDepthMaterial(leafClusterTexture, canopyMaterial.alphaTest);
    const applyLeafShadowConsistency = (mesh: THREE.InstancedMesh): void => {
      mesh.customDepthMaterial = canopyDepthMaterial;
      mesh.onBeforeShadow = (_renderer, _object, camera) => {
        syncLeafCanopyShadowView(camera);
      };
    };
    configureLeafCanopyQuality("high", QUALITY_PROFILES.high.vegetationNearDistance);
    disposables.push(trunkMaterial, branchMaterial, canopyMaterial, canopyDepthMaterial, leafClusterTexture);

    for (const [key, unorderedTrees] of byCell) {
      // Stable priority order: Central Grounds trees first, deterministic
      // hashes elsewhere. Low quality therefore feathers peripheral woodland
      // rather than deleting the Lawn's designed autumn composition.
      const indexedTrees = unorderedTrees.map((tree, index) => ({ tree, index }));
      indexedTrees.sort((a, b) => {
        const placementA = placements.get(a.tree.id)!;
        const placementB = placements.get(b.tree.id)!;
        const coreA = centralGroundsPriority(placementA.x, placementA.z, axis);
        const coreB = centralGroundsPriority(placementB.x, placementB.z, axis);
        if (coreA !== coreB) return coreB - coreA;
        if (coreA) return a.index - b.index;
        return hashString(a.tree.id) - hashString(b.tree.id);
      });
      const cellTrees = indexedTrees.map((entry) => entry.tree);
      const cellPlans = cellTrees.map((tree) => planTreeRender(tree, treeDensity.get(tree.id) ?? 0, placements.get(tree.id)!));
      const consolidatedCanopies = cellTrees.length <= CONSOLIDATED_CANOPY_CELL_TREE_COUNT;
      const consolidatedCanopySlot = dominantConsolidatedCanopySlot(cellPlans);
      const fullCanopyCounts = countVisibleCanopyBatches(cellPlans, cellPlans.length, consolidatedCanopies, consolidatedCanopySlot);
      const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, cellTrees.length);
      const branchScaffolds = new THREE.InstancedMesh(branchScaffoldGeometry, branchMaterial, cellTrees.length);
      const winterNearStructuralScaffolds = new THREE.InstancedMesh(winterNearStructuralGeometry, branchMaterial, cellTrees.length);
      const winterNearTwigScaffolds = new THREE.InstancedMesh(winterNearTwigGeometry, branchMaterial, cellTrees.length);
      const winterMidStructuralScaffolds = new THREE.InstancedMesh(winterMidStructuralGeometry, branchMaterial, cellTrees.length);
      const makeCanopyMesh = (archetype: CanopyArchetype): THREE.InstancedMesh => new THREE.InstancedMesh(
        consolidatedCanopies && archetype === consolidatedCanopySlot ? consolidatedCanopyGeometryFor!("high", cellPlans) : canopyGeometries.high[archetype],
        canopyMaterial,
        Math.max(1, fullCanopyCounts[archetype]),
      );
      const canopies = {
        spreading: makeCanopyMesh("spreading"),
        rounded: makeCanopyMesh("rounded"),
        upright: makeCanopyMesh("upright"),
      };
      const farCanopies = new THREE.InstancedMesh(farCanopyGeometry, canopyMaterial, cellTrees.length);
      trunks.name = `tree-trunks-${key}`;
      branchScaffolds.name = `tree-branch-scaffolds-${key}`;
      winterNearStructuralScaffolds.name = `tree-winter-near-structural-scaffolds-${key}`;
      winterNearTwigScaffolds.name = `tree-winter-near-twig-scaffolds-${key}`;
      winterMidStructuralScaffolds.name = `tree-winter-mid-structural-scaffolds-${key}`;
      farCanopies.name = `tree-far-canopies-${key}`;
      trunks.castShadow = true;
      trunks.receiveShadow = true;
      branchScaffolds.castShadow = true;
      branchScaffolds.receiveShadow = true;
      winterNearStructuralScaffolds.castShadow = true;
      winterNearStructuralScaffolds.receiveShadow = true;
      winterNearTwigScaffolds.castShadow = false;
      winterNearTwigScaffolds.receiveShadow = true;
      winterMidStructuralScaffolds.castShadow = true;
      winterMidStructuralScaffolds.receiveShadow = true;
      winterNearStructuralScaffolds.count = 0;
      winterNearTwigScaffolds.count = 0;
      winterMidStructuralScaffolds.count = 0;
      winterNearStructuralScaffolds.visible = false;
      winterNearTwigScaffolds.visible = false;
      winterMidStructuralScaffolds.visible = false;
      farCanopies.castShadow = true;
      farCanopies.receiveShadow = true;
      applyLeafShadowConsistency(farCanopies);
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        canopies[archetype].name = `tree-canopies-${key}-${archetype}`;
        canopies[archetype].castShadow = true;
        canopies[archetype].receiveShadow = true;
        canopies[archetype].count = fullCanopyCounts[archetype];
        applyLeafShadowConsistency(canopies[archetype]);
      }

      let cx = 0;
      let cz = 0;
      let minBaseY = Infinity;
      let maxCanopyY = -Infinity;
      const canopyIndexes: number[] = [];
      const canopyWriteCounts = emptyCanopyCounts();
      const cellWinterRecords: WinterTreeRecord[] = [];
      for (let i = 0; i < cellTrees.length; i += 1) {
        const tree = cellTrees[i]!;
        const plan = cellPlans[i]!;
        cx += plan.x;
        cz += plan.z;
        const yawRng = mulberry32(hashString(`${tree.id}:yaw`));
        const yaw = yawRng() * Math.PI * 2;
        scratchEuler.set((yawRng() - 0.5) * 0.07, yaw, (yawRng() - 0.5) * 0.07);
        scratchQuat.setFromEuler(scratchEuler);
        scratchPos.set(plan.x, terrain?.sampleHeight(plan.x, plan.z) ?? 0, plan.z);
        minBaseY = Math.min(minBaseY, scratchPos.y);
        maxCanopyY = Math.max(maxCanopyY, scratchPos.y + plan.targetHeightMeters);

        scratchScale.set(plan.trunkWidthScale, plan.trunkHeightScale, plan.trunkWidthScale);
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        trunks.setMatrixAt(i, scratchMatrix);
        const trunkRng = mulberry32(hashString(`${tree.id}:trunk`));
        scratchColor.setHex(TREE_TRUNK).offsetHSL(
          (trunkRng() - 0.5) * 0.018,
          (trunkRng() - 0.5) * 0.07,
          0.035 + (trunkRng() - 0.5) * 0.055,
        );
        const ashSpecies = ASH_BARK_SPECIES_BY_TREE_ID.get(tree.id) ?? null;
        if (ashSpecies) {
          // Negative-red metadata is exact instance ownership, not albedo. The
          // trunk-only shader reconstructs species base color and decodes the
          // physical instance scales from green/blue; branches/winter wood keep
          // the ordinary positive scratchColor below and therefore cannot opt in.
          const metadataBase = ashSpecies === "green" ? ASH_BARK_METADATA_GREEN_BASE : ASH_BARK_METADATA_WHITE_BASE;
          const variant = hashString(`${tree.id}:ash-bark-variant`) % ASH_BARK_METADATA_VARIANT_COUNT;
          scratchAshMetadataColor.setRGB(-(metadataBase + variant), plan.trunkWidthScale, plan.trunkHeightScale);
          trunks.setColorAt(i, scratchAshMetadataColor);
        } else {
          trunks.setColorAt(i, scratchColor);
        }

        const crownRng = mulberry32(hashString(`${tree.id}:crown-pose`));
        scratchEuler.set(
          (crownRng() - 0.5) * 0.025 + plan.canopyLeanX,
          yaw + plan.canopyYawOffset,
          (crownRng() - 0.5) * 0.025 + plan.canopyLeanZ,
        );
        scratchQuat.setFromEuler(scratchEuler);
        scratchScale.set(plan.canopyXScale, plan.canopyYScale, plan.canopyZScale);
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        const canopyMesh = consolidatedCanopies ? canopies[consolidatedCanopySlot] : canopies[plan.archetype];
        const canopyIndex = consolidatedCanopies ? canopyWriteCounts[consolidatedCanopySlot] : canopyWriteCounts[plan.archetype];
        canopyWriteCounts[consolidatedCanopies ? consolidatedCanopySlot : plan.archetype] += 1;
        canopyIndexes.push(canopyIndex);
        canopyMesh.setMatrixAt(canopyIndex, scratchMatrix);
        const archetypeSpec = CANOPY_ARCHETYPES[plan.archetype];
        const crownScaleBase = plan.targetCrownRadiusMeters / archetypeSpec.referenceCrownRadiusMeters;
        scratchScale.set(
          (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyXScale / crownScaleBase),
          plan.targetHeightMeters / 5.6,
          (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyZScale / crownScaleBase),
        );
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        branchScaffolds.setMatrixAt(i, scratchMatrix);
        branchScaffolds.setColorAt(i, scratchColor);
        const winterMatrix = new Float32Array(scratchMatrix.elements);
        // A negative local X scale is a true mirror, not another yaw: half the
        // winter instances reverse the shared asymmetric skeleton handedness.
        // The existing positive matrix remains byte-for-byte unchanged in the
        // growing-season scaffold mesh above; only this copied winter pose is
        // mirrored. Double-sided wood material ownership is unchanged.
        if ((hashString(`${tree.id}:winter-mirror`) & 1) !== 0) {
          winterMatrix[0] = -winterMatrix[0]!;
          winterMatrix[1] = -winterMatrix[1]!;
          winterMatrix[2] = -winterMatrix[2]!;
        }
        const winterInstanceColor = new Float32Array([scratchColor.r, scratchColor.g, scratchColor.b]);
        const colorMean = (winterInstanceColor[0]! + winterInstanceColor[1]! + winterInstanceColor[2]!) / 3;
        for (let channel = 0; channel < 3; channel += 1) {
          // Winter wood is deliberately a little darker and less saturated than
          // the sunlit trunk instance. This stays inside the existing
          // vertex/instance color ownership; no new material or program exists.
          winterInstanceColor[channel] = (winterInstanceColor[channel]! * 0.8 + colorMean * 0.2) * 0.68;
        }
        cellWinterRecords.push({
          ordinal: i,
          x: plan.x,
          z: plan.z,
          lodCellKey: `${Math.floor(plan.x / WINTER_LOD_CELL_SIZE_METERS)},${Math.floor(plan.z / WINTER_LOD_CELL_SIZE_METERS)}`,
          matrix: winterMatrix,
          color: winterInstanceColor,
        });
        const detailedVerticalExtent = canopyVerticalExtents[plan.archetype];
        const farHorizontalCorrection = archetypeSpec.referenceCrownRadiusMeters / FAR_CANOPY_REFERENCE_CROWN_RADIUS_METERS;
        const farYScale =
          plan.canopyYScale *
          ((detailedVerticalExtent.max - detailedVerticalExtent.min) / (farVerticalExtent.max - farVerticalExtent.min));
        const farYOffset = plan.canopyYScale * detailedVerticalExtent.min - farYScale * farVerticalExtent.min;
        scratchScale.set(plan.canopyXScale * farHorizontalCorrection, farYScale, plan.canopyZScale * farHorizontalCorrection);
        scratchFarPos.copy(scratchPos);
        scratchFarPos.y += farYOffset;
        scratchMatrix.compose(scratchFarPos, scratchQuat, scratchScale);
        farCanopies.setMatrixAt(i, scratchMatrix);
        canopyColor(tree, "summer", scratchColor, { archetype: plan.archetype, measured: plan.measured });
        canopyMesh.setColorAt(canopyIndex, scratchColor);
        farCanopies.setColorAt(i, scratchColor);
      }
      cx /= cellTrees.length;
      cz /= cellTrees.length;
      let radius = 8;
      for (const plan of cellPlans) {
        radius = Math.max(radius, Math.hypot(plan.x - cx, plan.z - cz) + 8);
      }
      trunks.instanceMatrix.needsUpdate = true;
      branchScaffolds.instanceMatrix.needsUpdate = true;
      winterNearStructuralScaffolds.instanceMatrix.needsUpdate = true;
      winterNearTwigScaffolds.instanceMatrix.needsUpdate = true;
      winterMidStructuralScaffolds.instanceMatrix.needsUpdate = true;
      farCanopies.instanceMatrix.needsUpdate = true;
      if (trunks.instanceColor) trunks.instanceColor.needsUpdate = true;
      if (branchScaffolds.instanceColor) branchScaffolds.instanceColor.needsUpdate = true;
      if (farCanopies.instanceColor) farCanopies.instanceColor.needsUpdate = true;
      for (const mesh of Object.values(canopies)) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      // Instances use world-space matrices, so assign explicit cell bounds for
      // useful frustum culling of each independent batch.
      const boundsCenterY = (minBaseY + maxCanopyY) / 2;
      const boundsRadius = Math.max(radius + 13, (maxCanopyY - minBaseY) / 2 + 13);
      const bounds = new THREE.Sphere(new THREE.Vector3(cx, boundsCenterY, cz), boundsRadius);
      trunks.boundingSphere = bounds.clone();
      branchScaffolds.boundingSphere = bounds.clone();
      winterNearStructuralScaffolds.boundingSphere = bounds.clone();
      winterNearTwigScaffolds.boundingSphere = bounds.clone();
      winterMidStructuralScaffolds.boundingSphere = bounds.clone();
      farCanopies.boundingSphere = bounds;
      trunks.frustumCulled = true;
      branchScaffolds.frustumCulled = true;
      winterNearStructuralScaffolds.frustumCulled = true;
      winterNearTwigScaffolds.frustumCulled = true;
      winterMidStructuralScaffolds.frustumCulled = true;
      farCanopies.frustumCulled = true;
      for (const mesh of Object.values(canopies)) {
        mesh.boundingSphere = bounds.clone();
        mesh.frustumCulled = true;
      }
      group.add(trunks, branchScaffolds, winterNearStructuralScaffolds, winterNearTwigScaffolds, winterMidStructuralScaffolds, ...Object.values(canopies), farCanopies);
      const treeCell: TreeCell = {
        x: cx,
        z: cz,
        radius,
        band: 0,
        visibleCount: cellTrees.length,
        visibleCanopyCounts: fullCanopyCounts,
        trees: cellTrees,
        plans: cellPlans,
        canopyIndexes,
        trunks,
        branchScaffolds,
        winterNearStructuralScaffolds,
        winterNearTwigScaffolds,
        winterMidStructuralScaffolds,
        winterRecords: cellWinterRecords,
        winterCounts: { near: 0, mid: 0, far: 0 },
        branchMatrixSnapshot: new Float32Array(branchScaffolds.instanceMatrix.array),
        branchColorSnapshot: branchScaffolds.instanceColor ? new Float32Array(branchScaffolds.instanceColor.array) : null,
        canopies,
        farCanopies,
        consolidatedCanopies,
        consolidatedCanopySlot,
      };
      treeCells.push(treeCell);
      for (const record of cellWinterRecords) {
        let lodCell = winterLodCells.get(record.lodCellKey);
        if (!lodCell) {
          lodCell = { key: record.lodCellKey, members: [], tier: null, distanceMeters: Infinity };
          winterLodCells.set(record.lodCellKey, lodCell);
        }
        lodCell.members.push({ cell: treeCell, record });
      }
    }

    if (ohillWoodland.interiorCanopies.length > 0) {
      const interiorCanopies = ohillWoodland.interiorCanopies;
      const canopiesByArchetype = {} as Record<CanopyArchetype, OHillWoodlandInteriorCanopy[]>;
      for (const archetype of CANOPY_ARCHETYPE_IDS) canopiesByArchetype[archetype] = [];
      let centerX = 0;
      let centerZ = 0;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const canopy of interiorCanopies) {
        const [x, z] = canopy.position;
        const groundY = terrain?.sampleHeight(x, z) ?? 0;
        canopiesByArchetype[canopy.archetype].push(canopy);
        centerX += x;
        centerZ += z;
        minY = Math.min(minY, groundY + canopy.crownBaseHeightMeters);
        maxY = Math.max(maxY, groundY + canopy.crownTopHeightMeters);
      }
      centerX /= interiorCanopies.length;
      centerZ /= interiorCanopies.length;
      let horizontalRadius = 12;
      for (const canopy of interiorCanopies) {
        horizontalRadius = Math.max(
          horizontalRadius,
          Math.hypot(canopy.position[0] - centerX, canopy.position[1] - centerZ) + canopy.crownRadiusMeters + 2,
        );
      }
      const centerY = (minY + maxY) / 2;
      const boundsRadius = Math.max(horizontalRadius, (maxY - minY) / 2 + 2);
      woodlandInterior = {} as Record<CanopyArchetype, { mesh: THREE.InstancedMesh; canopies: OHillWoodlandInteriorCanopy[] }>;
      const interiorCanopyGeometries: Record<CanopyArchetype, THREE.BufferGeometry> = {
        spreading: buildWoodlandInteriorCanopyGeometry("spreading"),
        rounded: buildWoodlandInteriorCanopyGeometry("rounded"),
        upright: buildWoodlandInteriorCanopyGeometry("upright"),
      };
      disposables.push(...Object.values(interiorCanopyGeometries));
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        const batch = canopiesByArchetype[archetype];
        const geometry = interiorCanopyGeometries[archetype];
        const verticalExtent = verticalExtentOf(geometry);
        const mesh = new THREE.InstancedMesh(geometry, canopyMaterial, Math.max(1, batch.length));
        mesh.name = `ohill-woodland-interior-canopies-${archetype}`;
        mesh.count = batch.length;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        applyLeafShadowConsistency(mesh);
        const verticalHeight = Math.max(0.001, verticalExtent.max - verticalExtent.min);
        for (let i = 0; i < batch.length; i += 1) {
          const canopy = batch[i]!;
          const [x, z] = canopy.position;
          const groundY = terrain?.sampleHeight(x, z) ?? 0;
          const poseRng = mulberry32(hashString(`${canopy.id}:pose`));
          scratchEuler.set((poseRng() - 0.5) * 0.035, poseRng() * Math.PI * 2, (poseRng() - 0.5) * 0.035);
          scratchQuat.setFromEuler(scratchEuler);
          const horizontalScale = canopy.crownRadiusMeters / CANOPY_ARCHETYPES[archetype].referenceCrownRadiusMeters;
          const verticalScale = (canopy.crownTopHeightMeters - canopy.crownBaseHeightMeters) / verticalHeight;
          const verticalOffset = canopy.crownBaseHeightMeters - verticalScale * verticalExtent.min;
          scratchPos.set(x, groundY + verticalOffset, z);
          scratchScale.set(horizontalScale, verticalScale, horizontalScale);
          scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
          mesh.setMatrixAt(i, scratchMatrix);
          canopyColor(
            { id: canopy.id, position: canopy.position, kind: "tree" },
            "summer",
            scratchColor,
            { archetype: canopy.archetype, measured: null },
          );
          mesh.setColorAt(i, scratchColor);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(centerX, centerY, centerZ), boundsRadius);
        mesh.frustumCulled = true;
        group.add(mesh);
        woodlandInterior[archetype] = { mesh, canopies: batch };
      }
    }
  }

  let lampGlow: THREE.InstancedMesh | null = null;
  if (lamps.length > 0) {
    const poleGeometry = new THREE.CylinderGeometry(0.06, 0.1, 4.2, 6);
    poleGeometry.translate(0, 2.1, 0);
    const bulbGeometry = new THREE.SphereGeometry(0.22, 8, 6);
    bulbGeometry.translate(0, 4.25, 0);
    disposables.push(poleGeometry, bulbGeometry);

    const poleMaterial = new THREE.MeshLambertMaterial({ color: LAMP_DARK });
    const bulbMaterial = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
    applyStylizedLighting(poleMaterial);
    disposables.push(poleMaterial, bulbMaterial);

    const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, lamps.length);
    const bulbs = new THREE.InstancedMesh(bulbGeometry, bulbMaterial, lamps.length);
    poles.name = "lamp-poles";
    bulbs.name = "lamp-glow";
    poles.castShadow = true;
    poles.receiveShadow = true;
    for (let i = 0; i < lamps.length; i += 1) {
      const lamp = lamps[i]!;
      scratchMatrix.makeTranslation(lamp.position[0], terrain?.sampleHeight(lamp.position[0], lamp.position[1]) ?? 0, lamp.position[1]);
      poles.setMatrixAt(i, scratchMatrix);
      bulbs.setMatrixAt(i, scratchMatrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    bulbs.visible = false;
    group.add(poles, bulbs);
    lampGlow = bulbs;
  }

  const groundCover = buildGroundCover(world, terrain, { groundDetail: options.groundDetail ?? null });
  group.add(groundCover.group);

  let viewX: number | null = null;
  let viewZ: number | null = null;
  let quality: QualityLevel = "high";
  function distances() {
    return QUALITY_PROFILES[quality];
  }

  function desiredBand(d: number): TreeBand {
    const profile = distances();
    return d < profile.vegetationNearDistance ? 0 : d < profile.vegetationMidDistance ? 1 : d < profile.vegetationFarDistance ? 2 : 3;
  }

  function applyCanopyGeometryQuality(): void {
    if (!canopyGeometrySets) return;
    const detail = canopyGeometryDetailForQuality(quality);
    for (const cell of treeCells) {
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        const geometry = cell.consolidatedCanopies && archetype === cell.consolidatedCanopySlot
          ? consolidatedCanopyGeometryFor?.(detail, cell.plans)
          : canopyGeometrySets[detail][archetype];
        if (geometry && cell.canopies[archetype].geometry !== geometry) cell.canopies[archetype].geometry = geometry;
      }
    }
  }

  function writeWoodlandInteriorColors(nextSeason: Season): void {
    if (!woodlandInterior) return;
    for (const batch of Object.values(woodlandInterior)) {
      for (let i = 0; i < batch.canopies.length; i += 1) {
        const canopy = batch.canopies[i]!;
        canopyColor(
          { id: canopy.id, position: canopy.position, kind: "tree" },
          nextSeason,
          scratchColor,
          { archetype: canopy.archetype, measured: null },
        );
        batch.mesh.setColorAt(i, scratchColor);
      }
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
    }
  }

  function applyWoodlandInterior(): void {
    if (!woodlandInterior) return;
    const density = distances().vegetationDensity;
    for (const batch of Object.values(woodlandInterior)) {
      batch.mesh.count = density >= 1 || batch.canopies.length === 0
        ? batch.canopies.length
        : Math.max(1, Math.ceil(batch.canopies.length * density));
    }
  }

  function desiredWinterTier(distanceMeters: number): WinterLodTier {
    if (distanceMeters < WINTER_LOD_NEAR_DISTANCE_METERS) return 0;
    if (distanceMeters < WINTER_LOD_MID_DISTANCE_METERS) return 1;
    return 2;
  }

  function keepWinterTier(tier: WinterLodTier, distanceMeters: number): boolean {
    if (tier === 0) return distanceMeters < WINTER_LOD_NEAR_DISTANCE_METERS + WINTER_LOD_HYSTERESIS_METERS;
    if (tier === 1) {
      return distanceMeters >= WINTER_LOD_NEAR_DISTANCE_METERS - WINTER_LOD_HYSTERESIS_METERS
        && distanceMeters < WINTER_LOD_MID_DISTANCE_METERS + WINTER_LOD_HYSTERESIS_METERS;
    }
    return distanceMeters >= WINTER_LOD_MID_DISTANCE_METERS - WINTER_LOD_HYSTERESIS_METERS;
  }

  function writeWinterInstance(mesh: THREE.InstancedMesh, record: WinterTreeRecord, index: number): void {
    scratchMatrix.fromArray(record.matrix);
    mesh.setMatrixAt(index, scratchMatrix);
    scratchColor.setRGB(record.color[0]!, record.color[1]!, record.color[2]!);
    mesh.setColorAt(index, scratchColor);
  }

  /** Repacks the fixed per-render-cell instance arrays after any 32 m winter
   * LOD cell crosses a tier threshold. Every member of a winter LOD cell is
   * written in the same synchronous pass, so a cell swaps atomically; no tree
   * can straddle near/mid/far geometry for a frame. Far wood reuses the exact
   * legacy scaffold geometry and the pre-existing branch mesh, while only the
   * near/mid tiers pay for volumetric wood. */
  function refreshWinterWoodLod(force = false): boolean {
    if (treeCells.length === 0 || winterLodCells.size === 0 || canopiesAllowed) return false;
    // Do not invent a view at the world origin during cold boot. The first
    // legitimate camera evaluation must own the initial tier classification;
    // otherwise origin-seeded mid/far cells would incorrectly survive inside
    // the near distance through hysteresis and require a second repack.
    if (viewX === null || viewZ === null) return false;
    const x = viewX;
    const z = viewZ;
    let tierChanged = false;
    for (const lodCell of winterLodCells.values()) {
      let nearest = Infinity;
      for (const member of lodCell.members) {
        nearest = Math.min(nearest, Math.hypot(member.record.x - x, member.record.z - z));
      }
      lodCell.distanceMeters = nearest;
      const nextTier = lodCell.tier === null || !keepWinterTier(lodCell.tier, nearest)
        ? desiredWinterTier(nearest)
        : lodCell.tier;
      if (nextTier !== lodCell.tier) {
        lodCell.tier = nextTier;
        tierChanged = true;
      }
    }
    if (!force && !tierChanged) return false;

    for (const cell of treeCells) {
      let nearWrite = 0;
      let midWrite = 0;
      let farWrite = 0;
      for (const record of cell.winterRecords) {
        // Tree density priority order is inherited from the parent render
        // cell. Low/medium quality therefore removes exactly the same trees
        // from winter wood that it removes from trunks and legacy scaffolds.
        if (record.ordinal >= cell.visibleCount) continue;
        const tier = winterLodCells.get(record.lodCellKey)?.tier ?? 2;
        if (tier === 0) {
          writeWinterInstance(cell.winterNearStructuralScaffolds, record, nearWrite);
          writeWinterInstance(cell.winterNearTwigScaffolds, record, nearWrite);
          nearWrite += 1;
        } else if (tier === 1) {
          writeWinterInstance(cell.winterMidStructuralScaffolds, record, midWrite);
          midWrite += 1;
        } else {
          writeWinterInstance(cell.branchScaffolds, record, farWrite);
          farWrite += 1;
        }
      }
      cell.winterCounts.near = nearWrite;
      cell.winterCounts.mid = midWrite;
      cell.winterCounts.far = farWrite;
      cell.winterNearStructuralScaffolds.count = nearWrite;
      cell.winterNearTwigScaffolds.count = nearWrite;
      cell.winterMidStructuralScaffolds.count = midWrite;
      cell.branchScaffolds.count = farWrite;
      cell.winterNearStructuralScaffolds.instanceMatrix.needsUpdate = true;
      cell.winterNearTwigScaffolds.instanceMatrix.needsUpdate = true;
      cell.winterMidStructuralScaffolds.instanceMatrix.needsUpdate = true;
      cell.branchScaffolds.instanceMatrix.needsUpdate = true;
      if (cell.winterNearStructuralScaffolds.instanceColor) cell.winterNearStructuralScaffolds.instanceColor.needsUpdate = true;
      if (cell.winterNearTwigScaffolds.instanceColor) cell.winterNearTwigScaffolds.instanceColor.needsUpdate = true;
      if (cell.winterMidStructuralScaffolds.instanceColor) cell.winterMidStructuralScaffolds.instanceColor.needsUpdate = true;
      if (cell.branchScaffolds.instanceColor) cell.branchScaffolds.instanceColor.needsUpdate = true;
      applyTreeCell(cell);
    }
    return true;
  }

  function restoreGrowingSeasonBranchScaffolds(): void {
    for (const cell of treeCells) {
      cell.branchScaffolds.instanceMatrix.array.set(cell.branchMatrixSnapshot);
      cell.branchScaffolds.instanceMatrix.needsUpdate = true;
      if (cell.branchScaffolds.instanceColor && cell.branchColorSnapshot) {
        cell.branchScaffolds.instanceColor.array.set(cell.branchColorSnapshot);
        cell.branchScaffolds.instanceColor.needsUpdate = true;
      }
      cell.branchScaffolds.count = cell.visibleCount;
      cell.winterCounts.near = 0;
      cell.winterCounts.mid = 0;
      cell.winterCounts.far = 0;
      cell.winterNearStructuralScaffolds.count = 0;
      cell.winterNearTwigScaffolds.count = 0;
      cell.winterMidStructuralScaffolds.count = 0;
      cell.winterNearStructuralScaffolds.visible = false;
      cell.winterNearTwigScaffolds.visible = false;
      cell.winterMidStructuralScaffolds.visible = false;
      applyTreeCell(cell);
    }
  }

  function applyTreeCell(cell: TreeCell): void {
    const density = distances().vegetationDensity;
    const visibleCount = density >= 1 ? cell.trees.length : Math.max(1, Math.ceil(cell.trees.length * density));
    const canopyCounts = countVisibleCanopyBatches(cell.plans, visibleCount, cell.consolidatedCanopies, cell.consolidatedCanopySlot);
    if (cell.visibleCount !== visibleCount || !sameCanopyCounts(cell.visibleCanopyCounts, canopyCounts)) {
      cell.visibleCount = visibleCount;
      cell.visibleCanopyCounts = canopyCounts;
      cell.trunks.count = visibleCount;
      cell.branchScaffolds.count = canopiesAllowed ? visibleCount : cell.winterCounts.far;
      cell.farCanopies.count = visibleCount;
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        cell.canopies[archetype].count = canopyCounts[archetype];
      }
    }
    cell.trunks.visible = cell.band < 2;
    const woodVisible = cell.band < 2 && quality !== "low";
    const winterWood = !canopiesAllowed;
    cell.branchScaffolds.visible = woodVisible && (!winterWood || cell.winterCounts.far > 0);
    cell.winterNearStructuralScaffolds.visible = woodVisible && winterWood && cell.winterCounts.near > 0;
    cell.winterNearTwigScaffolds.visible = woodVisible && winterWood && cell.winterCounts.near > 0;
    cell.winterMidStructuralScaffolds.visible = woodVisible && winterWood && cell.winterCounts.mid > 0;
    const detailedVisible = canopiesAllowed && quality !== "low" && cell.band < 2;
    for (const mesh of Object.values(cell.canopies)) mesh.visible = detailedVisible && mesh.count > 0;
    // Winter strips leaves from the mid tier, but a sparse distant winter mass
    // still gives the eye terrain-scale cover without imitating green foliage.
    // Low quality uses that same cheap mass in the near and mid bands instead
    // of paying for alpha-cut cards. The detailed-to-far handoff itself stays
    // coherent through matched measured dimensions and shell-preserving card
    // thinning, without paying for a second crown surface in the mid band.
    cell.farCanopies.visible = cell.band === 2 || (quality === "low" && canopiesAllowed && cell.band < 3);
  }

  function winterWoodVisible(cell: TreeCell): boolean {
    return cell.winterNearStructuralScaffolds.visible || cell.winterNearTwigScaffolds.visible || cell.winterMidStructuralScaffolds.visible;
  }

  function updateAllTreeCells(): boolean {
    let changed = false;
    for (const cell of treeCells) {
      const trunksVisible = cell.trunks.visible;
      const canopiesVisible = Object.values(cell.canopies).some((mesh) => mesh.visible);
      const farVisible = cell.farCanopies.visible;
      const winterVisible = winterWoodVisible(cell);
      const count = cell.visibleCount;
      applyTreeCell(cell);
      changed ||= trunksVisible !== cell.trunks.visible
        || canopiesVisible !== Object.values(cell.canopies).some((mesh) => mesh.visible)
        || winterVisible !== winterWoodVisible(cell)
        || farVisible !== cell.farCanopies.visible
        || count !== cell.visibleCount;
    }
    return changed;
  }

  for (const cell of treeCells) applyTreeCell(cell);
  applyWoodlandInterior();

  let season: Season = "summer";
  return {
    group,
    updateView(x: number, z: number) {
      viewX = x;
      viewZ = z;
      groundCover.updateView(x, z);
      let changed = false;
      for (const cell of treeCells) {
        const d = Math.max(0, Math.hypot(cell.x - x, cell.z - z) - cell.radius);
        const keep =
          cell.band === 0
            ? d < distances().vegetationNearDistance + TREE_BAND_HYSTERESIS
            : cell.band === 1
              ? d >= distances().vegetationNearDistance - TREE_BAND_HYSTERESIS && d < distances().vegetationMidDistance + TREE_BAND_HYSTERESIS
              : cell.band === 2
                ? d >= distances().vegetationMidDistance - TREE_BAND_HYSTERESIS && d < distances().vegetationFarDistance + TREE_BAND_HYSTERESIS
                : d >= distances().vegetationFarDistance - TREE_BAND_HYSTERESIS;
        const band: TreeBand = keep ? cell.band : desiredBand(d);
        if (band !== cell.band) {
          cell.band = band;
          applyTreeCell(cell);
          changed = true;
        }
      }
      changed = refreshWinterWoodLod() || changed;
      return changed;
    },
    updateTime(elapsedSeconds: number) {
      setLeafCanopyTime(elapsedSeconds);
    },
    setQuality(next: QualityLevel) {
      if (next === quality) return;
      quality = next;
      configureLeafCanopyQuality(next, distances().vegetationNearDistance);
      applyCanopyGeometryQuality();
      if (viewX !== null && viewZ !== null) {
        for (const cell of treeCells) {
          cell.band = desiredBand(Math.max(0, Math.hypot(cell.x - viewX, cell.z - viewZ) - cell.radius));
        }
      }
      updateAllTreeCells();
      refreshWinterWoodLod(true);
      applyWoodlandInterior();
      groundCover.setQuality(next);
    },
    setSeason(next: Season) {
      if (next === season) {
        groundCover.setSeason(next);
        return;
      }
      const wasWinter = season === "winter";
      season = next;
      for (const cell of treeCells) writeCanopyColors(cell, season);
      writeWoodlandInteriorColors(season);
      canopiesAllowed = next !== "winter";
      updateAllTreeCells();
      if (next === "winter") refreshWinterWoodLod(true);
      else if (wasWinter) restoreGrowingSeasonBranchScaffolds();
      groundCover.setSeason(next);
    },
    setNight(night: boolean) {
      if (lampGlow) lampGlow.visible = night;
    },
    dispose() {
      groundCover.dispose();
      for (const item of disposables) item.dispose();
    },
  };
}
