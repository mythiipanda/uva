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
import { buildLeafCardCanopyGeometry, CANOPY_CARD_COUNTS, type CanopyGeometryDetail } from "./vegetation-leaf-geometry";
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
// Wolf Josey / UVA Lawn Tree Framework Plan species evidence aligns only
// n3465657217 with the red-maple circle in this ordered pilot sequence.  The
// neighboring ash-aligned trees remain procedural rather than receiving an
// invented maple silhouette.
export const LEAFSET027_PHOTO_PILOT_TREE_IDS = ["n3465657217"] as const;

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
  canopies: Record<CanopyArchetype, THREE.InstancedMesh>;
  farCanopies: THREE.InstancedMesh;
  consolidatedCanopies: boolean;
  consolidatedCanopySlot: CanopyArchetype;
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
    cardCount: CANOPY_CARD_COUNTS[detail],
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
    cardCount: 20,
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

export const TRUNK_CLOSE_FADE_START_METERS = 1.2;
export const TRUNK_CLOSE_FADE_END_METERS = 5.2;

function applyWoodBarkDetailMaterial(material: THREE.MeshLambertMaterial, simplifiedBranchDetail = false): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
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
{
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
`;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#define LAMBERT", "#define LAMBERT\nvarying vec3 vUvaWoodLocal;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vUvaWoodLocal = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#define LAMBERT", "#define LAMBERT\nvarying vec3 vUvaWoodLocal;")
      .replace("#include <color_fragment>", `#include <color_fragment>${barkDetail}`);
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
  material.customProgramCacheKey = () => `${baseCacheKey()}-wood-bark-detail-v2${simplifiedBranchDetail ? "-branch" : ""}`;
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
      side: THREE.DoubleSide,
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
      farCanopies.name = `tree-far-canopies-${key}`;
      trunks.castShadow = true;
      trunks.receiveShadow = true;
      branchScaffolds.castShadow = true;
      branchScaffolds.receiveShadow = true;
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
        trunks.setColorAt(i, scratchColor);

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
      farCanopies.boundingSphere = bounds;
      trunks.frustumCulled = true;
      branchScaffolds.frustumCulled = true;
      farCanopies.frustumCulled = true;
      for (const mesh of Object.values(canopies)) {
        mesh.boundingSphere = bounds.clone();
        mesh.frustumCulled = true;
      }
      group.add(trunks, branchScaffolds, ...Object.values(canopies), farCanopies);
      treeCells.push({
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
        canopies,
        farCanopies,
        consolidatedCanopies,
        consolidatedCanopySlot,
      });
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

  function applyTreeCell(cell: TreeCell): void {
    const density = distances().vegetationDensity;
    const visibleCount = density >= 1 ? cell.trees.length : Math.max(1, Math.ceil(cell.trees.length * density));
    const canopyCounts = countVisibleCanopyBatches(cell.plans, visibleCount, cell.consolidatedCanopies, cell.consolidatedCanopySlot);
    if (cell.visibleCount !== visibleCount || !sameCanopyCounts(cell.visibleCanopyCounts, canopyCounts)) {
      cell.visibleCount = visibleCount;
      cell.visibleCanopyCounts = canopyCounts;
      cell.trunks.count = visibleCount;
      cell.branchScaffolds.count = visibleCount;
      cell.farCanopies.count = visibleCount;
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        cell.canopies[archetype].count = canopyCounts[archetype];
      }
    }
    cell.trunks.visible = cell.band < 2;
    cell.branchScaffolds.visible = cell.band < 2 && quality !== "low";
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

  function updateAllTreeCells(): boolean {
    let changed = false;
    for (const cell of treeCells) {
      const trunksVisible = cell.trunks.visible;
      const canopiesVisible = Object.values(cell.canopies).some((mesh) => mesh.visible);
      const farVisible = cell.farCanopies.visible;
      const count = cell.visibleCount;
      applyTreeCell(cell);
      changed ||= trunksVisible !== cell.trunks.visible || canopiesVisible !== Object.values(cell.canopies).some((mesh) => mesh.visible) || farVisible !== cell.farCanopies.visible || count !== cell.visibleCount;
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
      applyWoodlandInterior();
      groundCover.setQuality(next);
    },
    setSeason(next: Season) {
      if (next === season) {
        groundCover.setSeason(next);
        return;
      }
      season = next;
      for (const cell of treeCells) writeCanopyColors(cell, season);
      writeWoodlandInteriorColors(season);
      canopiesAllowed = next !== "winter";
      updateAllTreeCells();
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
