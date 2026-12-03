import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { AUTUMN_FOLIAGE, BENCH_WOOD, LAMP_DARK, SEASON_TINTS, TREE_TRUNK } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { QUALITY_PROFILES } from "../render/quality";
import { mergeStaticGeometries } from "../render/merge";
import { buildGroundCover } from "./groundCover";
import { hashString, mulberry32, valueNoise2 } from "./geo";
import { axisCoords, lawnAxis } from "./lawn";
import type { MeasuredCanopyEvidence } from "./measured-canopy-evidence";
import type { TerrainSampler } from "./terrain-sampler";
import { isUpperLawnClearZone, treePlacement, type TreePlacement } from "./tree-evidence";

export interface VegetationSystem {
  group: THREE.Group;
  /** Re-evaluates per-cell tree LOD against a world-space view position.
   * Returns true when visibility changed enough to require a shadow rebake. */
  updateView(x: number, z: number): boolean;
  setQuality(quality: QualityLevel): void;
  setSeason(season: Season): void;
  setNight(night: boolean): void;
  dispose(): void;
}

type TreePoint = WorldSnapshot["points"][number];

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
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

type TreeBand = 0 | 1 | 2 | 3;

export const CANOPY_ARCHETYPE_IDS = ["spreading", "rounded", "upright"] as const;
export type CanopyArchetype = (typeof CANOPY_ARCHETYPE_IDS)[number];

interface CanopyArchetypeSpec {
  referenceHeightMeters: number;
  referenceCrownRadiusMeters: number;
  autumnCenter: number;
  autumnSpread: number;
  lightnessBias: number;
}

export const CANOPY_ARCHETYPES: Record<CanopyArchetype, CanopyArchetypeSpec> = {
  spreading: {
    referenceHeightMeters: 5.28,
    referenceCrownRadiusMeters: 2.38,
    autumnCenter: 0.28,
    autumnSpread: 0.16,
    lightnessBias: -0.012,
  },
  rounded: {
    referenceHeightMeters: 5.57,
    referenceCrownRadiusMeters: 1.98,
    autumnCenter: 0.48,
    autumnSpread: 0.18,
    lightnessBias: 0,
  },
  upright: {
    referenceHeightMeters: 6.2,
    referenceCrownRadiusMeters: 1.05,
    autumnCenter: 0.68,
    autumnSpread: 0.16,
    lightnessBias: 0.018,
  },
};

export interface TreeRenderPlan {
  tree: TreePoint;
  x: number;
  z: number;
  measured: MeasuredCanopyEvidence | null;
  positionCorrected: boolean;
  archetype: CanopyArchetype;
  targetHeightMeters: number;
  targetCrownRadiusMeters: number;
  trunkWidthScale: number;
  trunkHeightScale: number;
  canopyXScale: number;
  canopyYScale: number;
  canopyZScale: number;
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
  canopies: Record<CanopyArchetype, THREE.InstancedMesh>;
  farCanopies: THREE.InstancedMesh;
}

function emptyCanopyCounts(): Record<CanopyArchetype, number> {
  return { spreading: 0, rounded: 0, upright: 0 };
}

function countPlansByArchetype(plans: readonly TreeRenderPlan[], visibleCount: number): Record<CanopyArchetype, number> {
  const counts = emptyCanopyCounts();
  for (let i = 0; i < visibleCount; i += 1) counts[plans[i]!.archetype] += 1;
  return counts;
}

function sameCanopyCounts(a: Record<CanopyArchetype, number>, b: Record<CanopyArchetype, number>): boolean {
  return CANOPY_ARCHETYPE_IDS.every((archetype) => a[archetype] === b[archetype]);
}

function weldCanopyGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const positions = geometry.getAttribute("position");
  const vertices: number[] = [];
  const indices: number[] = [];
  const lookup = new Map<string, number>();
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const key = `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
    let index = lookup.get(key);
    if (index === undefined) {
      index = vertices.length / 3;
      lookup.set(key, index);
      vertices.push(x, y, z);
    }
    indices.push(index);
  }
  const welded = new THREE.BufferGeometry();
  welded.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  welded.setIndex(indices);
  return welded;
}

function jitterCanopy(geometry: THREE.BufferGeometry, seed: number, amount: number): THREE.BufferGeometry {
  const positions = geometry.getAttribute("position");
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const broad = valueNoise2((x + seed) * 2.17, (z - y + seed * 0.31) * 2.31);
    const tuftNoise = valueNoise2((x - z - seed) * 3.13, (y + z + seed * 0.17) * 2.71);
    const verticalNoise = valueNoise2((x + z - seed) * 2.41, (y - seed * 0.23) * 2.83);
    const radial = 1 + (broad - 0.5) * 2 * amount + (tuftNoise - 0.5) * amount * 0.72;
    const shear = (tuftNoise - 0.5) * 0.18;
    const underside = y < 0 ? 0.76 + verticalNoise * 0.14 : 0.94 + (verticalNoise - 0.5) * amount * 0.6;
    positions.setXYZ(i, x * radial + z * shear, y * underside, z * radial - x * shear);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

export function paintCanopyGeometry(geometry: THREE.BufferGeometry): void {
  const positions = geometry.getAttribute("position");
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
    const dab = (valueNoise2(x * 3.9 + y * 1.3, z * 4.1 - y * 0.7) - 0.5) * 0.11;
    const shade = Math.max(0.56, Math.min(1, 0.66 + t * 0.34 + dab - heart));
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function canopyBlob(
  radius: number,
  scale: [number, number, number],
  center: [number, number, number],
  seed: number,
): THREE.BufferGeometry {
  const primitive = new THREE.IcosahedronGeometry(radius, 0);
  const welded = weldCanopyGeometry(primitive);
  primitive.dispose();
  const geometry = jitterCanopy(welded, seed, 0.24);
  const rng = mulberry32(Math.floor(seed * 10037));
  geometry.scale(scale[0], scale[1], scale[2]);
  geometry.rotateX((rng() - 0.5) * 0.42);
  geometry.rotateY(rng() * Math.PI * 2);
  geometry.rotateZ((rng() - 0.5) * 0.42);
  geometry.translate(center[0], center[1], center[2]);
  return geometry;
}

const CANOPY_BLOBS: Record<CanopyArchetype, readonly [number, [number, number, number], [number, number, number], number][]> = {
  spreading: [
    [1, [1.58, 0.82, 1.38], [-1.08, 3.88, 0.14], 3.1],
    [1, [1.48, 0.86, 1.34], [1.02, 3.96, -0.24], 8.7],
    [1, [1.18, 0.9, 1.14], [-0.08, 4.56, 0.22], 29.4],
  ],
  rounded: [
    [1, [1.38, 0.94, 1.16], [-0.72, 4.02, 0.1], 5.2],
    [1, [1.24, 1.02, 1.08], [0.72, 4.16, -0.2], 11.8],
    [1, [1.16, 0.98, 1.0], [-0.02, 4.78, 0.02], 31.4],
  ],
  upright: [
    [1, [1.02, 1.02, 0.9], [-0.34, 3.76, 0.08], 4.6],
    [1, [1.08, 1.16, 0.94], [0.34, 4.48, -0.16], 13.9],
    [1, [0.94, 1.22, 0.86], [-0.08, 5.24, 0.06], 37.2],
  ],
};

export function buildCanopyGeometry(archetype: CanopyArchetype = "rounded"): THREE.BufferGeometry {
  const blobs = CANOPY_BLOBS[archetype].map(([radius, scale, center, seed]) => canopyBlob(radius, scale, center, seed));
  const merged = mergeStaticGeometries(blobs, true);
  for (const blob of blobs) blob.dispose();
  paintCanopyGeometry(merged);
  return merged;
}

/** Single broad crown mass for distant trees. It intentionally shares the
 * detailed canopy material and instance colors so the LOD handoff preserves
 * the autumn palette and light direction instead of turning into billboard
 * noise. */
export function buildFarCanopyGeometry(): THREE.BufferGeometry {
  const primitive = new THREE.IcosahedronGeometry(1, 0);
  const welded = weldCanopyGeometry(primitive);
  primitive.dispose();
  const geometry = jitterCanopy(welded, 17.3, 0.13);
  geometry.scale(1.72, 0.92, 1.28);
  geometry.translate(0.02, 4.28, -0.03);
  paintCanopyGeometry(geometry);
  return geometry;
}

function cylinderBetween(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radiusBottom: number,
  radiusTop: number,
): THREE.CylinderGeometry {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length = Math.hypot(dx, dy, dz);
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 3, 1, true);
  const direction = new THREE.Vector3(dx / length, dy / length, dz / length);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2),
    quaternion,
    new THREE.Vector3(1, 1, 1),
  );
  geometry.applyMatrix4(matrix);
  return geometry;
}

function buildTrunkGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.15, 0.32, 3.25, 5, 1, true);
  trunk.translate(0, 1.625, 0);
  const pieces = [
    trunk,
    cylinderBetween(0, 1.85, 0, -0.56, 2.9, 0.16, 0.13, 0.07),
    cylinderBetween(-0.56, 2.9, 0.16, -1.18, 3.82, -0.28, 0.07, 0.032),
    cylinderBetween(0, 2.05, 0, 1.2, 3.92, 0.42, 0.12, 0.034),
    cylinderBetween(0, 2.28, 0.02, 0.08, 4.32, -0.1, 0.1, 0.04),
  ];
  const merged = mergeStaticGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return merged;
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
  measured?: MeasuredCanopyEvidence | null;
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
      Math.min(1, region * 0.36 + groveNoise * 0.28 + spec.autumnCenter * 0.34 + (a - 0.5) * spec.autumnSpread),
    );
    let upper = 1;
    while (upper < AUTUMN_RAMP.length - 1 && species > AUTUMN_RAMP[upper]![0]) upper += 1;
    const lowerStop = AUTUMN_RAMP[upper - 1]!;
    const upperStop = AUTUMN_RAMP[upper]!;
    const blend = (species - lowerStop[0]) / Math.max(0.0001, upperStop[0] - lowerStop[0]);
    out.setHex(lowerStop[1]).lerp(scratchAutumnColor.setHex(upperStop[1]), Math.max(0, Math.min(1, blend)));
    offsetHsl(out, (a - 0.5) * 0.012, (b - 0.5) * 0.09, (c - 0.5) * 0.07 + spec.lightnessBias);
    return;
  }
  out.setHex(SEASON_TINTS[season]);
  const spread = season === "spring" ? 0.04 : season === "summer" ? 0.03 : 0.022;
  offsetHsl(out, (a - 0.5) * spread, (b - 0.5) * 0.14, (c - 0.5) * 0.11 + spec.lightnessBias * 0.55);
}

function writeCanopyColors(cell: TreeCell, season: Season): void {
  for (let i = 0; i < cell.trees.length; i += 1) {
    const plan = cell.plans[i]!;
    canopyColor(plan.tree, season, scratchColor, { archetype: plan.archetype, measured: plan.measured });
    cell.canopies[plan.archetype].setColorAt(cell.canopyIndexes[i]!, scratchColor);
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

export function canopyArchetypeForTree(tree: TreePoint, measured: MeasuredCanopyEvidence | null = null): CanopyArchetype {
  if (measured) {
    const crownToHeight = measured.crownRadiusMeters / measured.heightMeters;
    if (crownToHeight >= 0.3) return "spreading";
    if (crownToHeight <= 0.24) return "upright";
    return "rounded";
  }
  const rng = mulberry32(hashString(`${tree.id}:habit`));
  const regional = valueNoise2(tree.position[0] * 0.006 + 8.4, tree.position[1] * 0.006 - 3.7);
  const grove = valueNoise2(tree.position[0] * 0.017 - 5.1, tree.position[1] * 0.017 + 2.8);
  const mixture = regional * 0.54 + grove * 0.34 + (rng() - 0.5) * 0.12 + 0.06;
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
  const openGrown = 1 - density;
  let targetHeightMeters: number;
  let targetCrownRadiusMeters: number;
  if (placement.measured) {
    targetHeightMeters = clamp(placement.measured.heightMeters, 7, 24);
    targetCrownRadiusMeters = clamp(placement.measured.crownRadiusMeters, 2.2, 9.5);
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

  const canopyYScale = clamp(targetHeightMeters / spec.referenceHeightMeters, 0.9, 3.9);
  const crownScale = clamp(targetCrownRadiusMeters / spec.referenceCrownRadiusMeters, 0.72, 4.25);
  return {
    tree,
    x: placement.x,
    z: placement.z,
    measured: placement.measured,
    positionCorrected: placement.positionCorrected,
    archetype,
    targetHeightMeters,
    targetCrownRadiusMeters,
    trunkWidthScale: clamp(0.72 + targetCrownRadiusMeters * 0.085 + targetHeightMeters * 0.012, 0.86, 1.72),
    trunkHeightScale: canopyYScale * (0.9 + d * 0.12),
    canopyXScale: crownScale * (0.91 + a * 0.18),
    canopyYScale,
    canopyZScale: crownScale * (0.91 + (1 - a) * 0.18),
  };
}

export function buildVegetation(world: WorldSnapshot, terrain?: TerrainSampler): VegetationSystem {
  const group = new THREE.Group();
  group.name = "vegetation";
  const disposables: { dispose(): void }[] = [];

  const sourceTrees = world.points.filter((p) => p.kind === "tree");
  const axis = lawnAxis(world);
  const placements = new Map(sourceTrees.map((tree) => [tree.id, treePlacement(tree)]));
  const trees = sourceTrees.filter((tree) => {
    const placement = placements.get(tree.id)!;
    return !isUpperLawnClearZone(axis, placement.x, placement.z);
  });
  const treeDensity = buildTreeDensity(trees);
  const lamps = world.points.filter((p) => p.kind === "lamp");
  const benches = world.points.filter((p) => p.kind === "bench");

  const treeCells: TreeCell[] = [];
  let canopiesAllowed = true;

  if (trees.length > 0) {
    const byCell = new Map<string, TreePoint[]>();
    for (const tree of trees) {
      const placement = placements.get(tree.id)!;
      const key = `${Math.floor(placement.x / TREE_CELL_SIZE)},${Math.floor(placement.z / TREE_CELL_SIZE)}`;
      let list = byCell.get(key);
      if (!list) {
        list = [];
        byCell.set(key, list);
      }
      list.push(tree);
    }

    const trunkGeometry = buildTrunkGeometry();
    const canopyGeometries: Record<CanopyArchetype, THREE.BufferGeometry> = {
      spreading: buildCanopyGeometry("spreading"),
      rounded: buildCanopyGeometry("rounded"),
      upright: buildCanopyGeometry("upright"),
    };
    const farCanopyGeometry = buildFarCanopyGeometry();
    disposables.push(trunkGeometry, ...Object.values(canopyGeometries), farCanopyGeometry);

    const trunkMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const canopyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    applyStylizedLighting(trunkMaterial);
    applyStylizedLighting(canopyMaterial);
    disposables.push(trunkMaterial, canopyMaterial);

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
      const fullCanopyCounts = countPlansByArchetype(cellPlans, cellPlans.length);
      const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, cellTrees.length);
      const canopies = {
        spreading: new THREE.InstancedMesh(canopyGeometries.spreading, canopyMaterial, Math.max(1, fullCanopyCounts.spreading)),
        rounded: new THREE.InstancedMesh(canopyGeometries.rounded, canopyMaterial, Math.max(1, fullCanopyCounts.rounded)),
        upright: new THREE.InstancedMesh(canopyGeometries.upright, canopyMaterial, Math.max(1, fullCanopyCounts.upright)),
      };
      const farCanopies = new THREE.InstancedMesh(farCanopyGeometry, canopyMaterial, cellTrees.length);
      trunks.name = `tree-trunks-${key}`;
      farCanopies.name = `tree-far-canopies-${key}`;
      trunks.castShadow = true;
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        canopies[archetype].name = `tree-canopies-${key}-${archetype}`;
        canopies[archetype].castShadow = true;
        canopies[archetype].count = fullCanopyCounts[archetype];
      }

      let cx = 0;
      let cz = 0;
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

        scratchScale.set(plan.trunkWidthScale, plan.trunkHeightScale, plan.trunkWidthScale);
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        trunks.setMatrixAt(i, scratchMatrix);
        const trunkRng = mulberry32(hashString(`${tree.id}:trunk`));
        scratchColor.setHex(TREE_TRUNK).offsetHSL(
          (trunkRng() - 0.5) * 0.018,
          (trunkRng() - 0.5) * 0.07,
          (trunkRng() - 0.5) * 0.055,
        );
        trunks.setColorAt(i, scratchColor);

        scratchScale.set(plan.canopyXScale, plan.canopyYScale, plan.canopyZScale);
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        const canopyIndex = canopyWriteCounts[plan.archetype];
        canopyWriteCounts[plan.archetype] += 1;
        canopyIndexes.push(canopyIndex);
        canopies[plan.archetype].setMatrixAt(canopyIndex, scratchMatrix);
        farCanopies.setMatrixAt(i, scratchMatrix);
        canopyColor(tree, "summer", scratchColor, { archetype: plan.archetype, measured: plan.measured });
        canopies[plan.archetype].setColorAt(canopyIndex, scratchColor);
        farCanopies.setColorAt(i, scratchColor);
      }
      cx /= cellTrees.length;
      cz /= cellTrees.length;
      let radius = 8;
      for (const plan of cellPlans) {
        radius = Math.max(radius, Math.hypot(plan.x - cx, plan.z - cz) + 8);
      }
      trunks.instanceMatrix.needsUpdate = true;
      farCanopies.instanceMatrix.needsUpdate = true;
      if (trunks.instanceColor) trunks.instanceColor.needsUpdate = true;
      if (farCanopies.instanceColor) farCanopies.instanceColor.needsUpdate = true;
      for (const mesh of Object.values(canopies)) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      // Instances use world-space matrices, so assign explicit cell bounds for
      // useful frustum culling of each independent batch.
      const bounds = new THREE.Sphere(new THREE.Vector3(cx, 5, cz), radius + 13);
      trunks.boundingSphere = bounds.clone();
      farCanopies.boundingSphere = bounds;
      trunks.frustumCulled = true;
      farCanopies.frustumCulled = true;
      for (const mesh of Object.values(canopies)) {
        mesh.boundingSphere = bounds.clone();
        mesh.frustumCulled = true;
      }
      group.add(trunks, ...Object.values(canopies), farCanopies);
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
        canopies,
        farCanopies,
      });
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

  if (benches.length > 0) {
    const seat = new THREE.BoxGeometry(1.8, 0.09, 0.5);
    seat.translate(0, 0.45, 0);
    const back = new THREE.BoxGeometry(1.8, 0.5, 0.08);
    back.translate(0, 0.72, -0.24);
    const legA = new THREE.BoxGeometry(0.08, 0.45, 0.45);
    legA.translate(-0.7, 0.22, 0);
    const legB = new THREE.BoxGeometry(0.08, 0.45, 0.45);
    legB.translate(0.7, 0.22, 0);
    const geometry = mergeStaticGeometries([seat, back, legA, legB]);
    seat.dispose();
    back.dispose();
    legA.dispose();
    legB.dispose();
    disposables.push(geometry);
    const material = new THREE.MeshLambertMaterial({ color: BENCH_WOOD });
    applyStylizedLighting(material);
    disposables.push(material);
    const mesh = new THREE.InstancedMesh(geometry, material, benches.length);
    mesh.name = "benches";
    mesh.castShadow = true;
    for (let i = 0; i < benches.length; i += 1) {
      const bench = benches[i]!;
      const rng = mulberry32(hashString(bench.id));
      scratchEuler.set(0, rng() * Math.PI * 2, 0);
      scratchQuat.setFromEuler(scratchEuler);
      scratchPos.set(bench.position[0], terrain?.sampleHeight(bench.position[0], bench.position[1]) ?? 0, bench.position[1]);
      scratchScale.set(1, 1, 1);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      mesh.setMatrixAt(i, scratchMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  const groundCover = buildGroundCover(world, terrain);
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

  function applyTreeCell(cell: TreeCell): void {
    const density = distances().vegetationDensity;
    const visibleCount = density >= 1 ? cell.trees.length : Math.max(1, Math.ceil(cell.trees.length * density));
    const canopyCounts = countPlansByArchetype(cell.plans, visibleCount);
    if (cell.visibleCount !== visibleCount || !sameCanopyCounts(cell.visibleCanopyCounts, canopyCounts)) {
      cell.visibleCount = visibleCount;
      cell.visibleCanopyCounts = canopyCounts;
      cell.trunks.count = visibleCount;
      cell.farCanopies.count = visibleCount;
      for (const archetype of CANOPY_ARCHETYPE_IDS) {
        cell.canopies[archetype].count = canopyCounts[archetype];
      }
    }
    cell.trunks.visible = cell.band === 0;
    const detailedVisible = canopiesAllowed && cell.band < 2;
    for (const mesh of Object.values(cell.canopies)) mesh.visible = detailedVisible;
    // Winter strips leaves from the mid tier, but a sparse distant winter mass
    // still gives the eye terrain-scale cover without imitating green foliage.
    cell.farCanopies.visible = cell.band === 2;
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
    setQuality(next: QualityLevel) {
      if (next === quality) return;
      quality = next;
      if (viewX !== null && viewZ !== null) {
        for (const cell of treeCells) {
          cell.band = desiredBand(Math.max(0, Math.hypot(cell.x - viewX, cell.z - viewZ) - cell.radius));
        }
      }
      updateAllTreeCells();
      groundCover.setQuality(next);
    },
    setSeason(next: Season) {
      if (next === season) {
        groundCover.setSeason(next);
        return;
      }
      season = next;
      for (const cell of treeCells) writeCanopyColors(cell, season);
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
