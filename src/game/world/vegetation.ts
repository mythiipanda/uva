import * as THREE from "three";
import type { Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { AUTUMN_FOLIAGE, BENCH_WOOD, LAMP_DARK, SEASON_TINTS, TREE_TRUNK } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { mergeStaticGeometries } from "../render/merge";
import { buildGroundCover } from "./groundCover";
import { hashString, mulberry32, valueNoise2 } from "./geo";

export interface VegetationSystem {
  group: THREE.Group;
  /** Re-evaluates per-cell tree LOD against a world-space view position. */
  updateView(x: number, z: number): void;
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
const scratchHsl = { h: 0, s: 0, l: 0 };

/** Spatial cell size for chunked tree instancing; enables real frustum culling. */
const TREE_CELL_SIZE = 256;
/** Nearest-distance thresholds (m) for tree LOD bands, with hysteresis margin. */
const TREE_NEAR_DISTANCE = 380;
const TREE_MID_DISTANCE = 640;
const TREE_BAND_HYSTERESIS = 48;

interface TreeCell {
  x: number;
  z: number;
  radius: number;
  band: 0 | 1 | 2;
  trees: TreePoint[];
  trunks: THREE.InstancedMesh;
  canopies: THREE.InstancedMesh;
}

function jitterCanopy(geometry: THREE.BufferGeometry, seed: number, amount: number): THREE.BufferGeometry {
  const positions = geometry.getAttribute("position");
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const broad = valueNoise2((x + seed) * 2.17, (z - y + seed * 0.31) * 2.31);
    const verticalNoise = valueNoise2((x - z - seed) * 2.83, (y + seed * 0.17) * 2.41);
    const k = 1 + (broad - 0.5) * 2 * amount;
    const vertical = 1 + (verticalNoise - 0.5) * amount * 0.7;
    positions.setXYZ(i, x * k, y * vertical, z * k);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function paintCanopyGeometry(geometry: THREE.BufferGeometry): void {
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
    const dab = (valueNoise2(x * 3.9 + y * 1.3, z * 4.1 - y * 0.7) - 0.5) * 0.11;
    const shade = Math.max(0.46, 0.56 + t * 0.45 + dab);
    colors[i * 3] = shade * (0.9 + t * 0.1);
    colors[i * 3 + 1] = shade * (0.95 + t * 0.06);
    colors[i * 3 + 2] = shade * (0.86 + t * 0.05);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function canopyBlob(radius: number, scale: [number, number, number], center: [number, number, number], seed: number): THREE.BufferGeometry {
  const geometry = jitterCanopy(new THREE.OctahedronGeometry(radius, 0), seed, 0.25);
  geometry.scale(scale[0], scale[1], scale[2]);
  geometry.translate(center[0], center[1], center[2]);
  return geometry;
}

export function buildCanopyGeometry(): THREE.BufferGeometry {
  const blobs = [
    canopyBlob(1, [2.02, 1.2, 1.82], [0, 3.72, 0], 3.1),
    canopyBlob(1, [1.5, 1.1, 1.34], [-1.02, 4.2, 0.32], 8.7),
    canopyBlob(1, [1.42, 1.08, 1.48], [0.98, 4.3, -0.28], 14.2),
    canopyBlob(1, [1.42, 1.2, 1.34], [0.04, 5.02, 0.02], 21.9),
    canopyBlob(1, [0.9, 0.84, 0.94], [-0.4, 5.68, -0.16], 29.4),
    canopyBlob(1, [0.86, 0.72, 0.9], [1.28, 3.68, 0.54], 35.8),
  ];
  const merged = mergeStaticGeometries(blobs, true);
  for (const blob of blobs) blob.dispose();
  merged.computeVertexNormals();
  paintCanopyGeometry(merged);
  return merged;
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
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 4, 1, true);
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
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, 3.15, 5, 1, true);
  trunk.translate(0, 1.575, 0);
  const pieces = [
    trunk,
    cylinderBetween(0, 1.95, 0, 0.72, 3.34, 0.26, 0.12, 0.055),
    cylinderBetween(0, 2.2, 0.02, -0.66, 3.42, -0.22, 0.11, 0.05),
    cylinderBetween(0, 2.45, -0.02, 0.12, 3.72, -0.68, 0.09, 0.045),
  ];
  const merged = mergeStaticGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return merged;
}

function offsetHsl(color: THREE.Color, h: number, s: number, l: number): void {
  color.getHSL(scratchHsl);
  color.setHSL(
    (scratchHsl.h + h + 1) % 1,
    Math.max(0.12, Math.min(0.68, scratchHsl.s + s)),
    Math.max(0.18, Math.min(0.52, scratchHsl.l + l)),
  );
}

export function canopyColor(tree: TreePoint, season: Season, out: THREE.Color): void {
  const rng = mulberry32(hashString(tree.id) ^ 0x72f31a9d);
  const a = rng();
  const b = rng();
  const c = rng();
  if (season === "autumn") {
    const broad = valueNoise2(tree.position[0] * 0.012 + 4.3, tree.position[1] * 0.012 - 8.1);
    const local = valueNoise2(tree.position[0] * 0.043 - 2.2, tree.position[1] * 0.043 + 5.4);
    const grove = broad * 0.72 + local * 0.28;
    const species = grove + (a - 0.5) * 0.07;
    const base =
      species < 0.3
        ? AUTUMN_FOLIAGE.redMaple
        : species < 0.44
          ? AUTUMN_FOLIAGE.scarletOak
          : species < 0.54
            ? AUTUMN_FOLIAGE.russetOak
            : species < 0.68
              ? AUTUMN_FOLIAGE.amberMaple
              : species < 0.8
                ? AUTUMN_FOLIAGE.goldHickory
                : AUTUMN_FOLIAGE.lingeringGreen;
    out.setHex(base);
    offsetHsl(out, (a - 0.5) * 0.018, (b - 0.5) * 0.09, (c - 0.5) * 0.07);
    return;
  }
  out.setHex(SEASON_TINTS[season]);
  const spread = season === "spring" ? 0.04 : season === "summer" ? 0.03 : 0.022;
  offsetHsl(out, (a - 0.5) * spread, (b - 0.5) * 0.14, (c - 0.5) * 0.11);
}

function writeCanopyColors(cell: TreeCell, season: Season): void {
  for (let i = 0; i < cell.trees.length; i += 1) {
    canopyColor(cell.trees[i]!, season, scratchColor);
    cell.canopies.setColorAt(i, scratchColor);
  }
  if (cell.canopies.instanceColor) cell.canopies.instanceColor.needsUpdate = true;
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

export function buildVegetation(world: WorldSnapshot): VegetationSystem {
  const group = new THREE.Group();
  group.name = "vegetation";
  const disposables: { dispose(): void }[] = [];

  const trees = world.points.filter((p) => p.kind === "tree");
  const treeDensity = buildTreeDensity(trees);
  const lamps = world.points.filter((p) => p.kind === "lamp");
  const benches = world.points.filter((p) => p.kind === "bench");

  const treeCells: TreeCell[] = [];
  let canopiesAllowed = true;

  if (trees.length > 0) {
    const byCell = new Map<string, TreePoint[]>();
    for (const tree of trees) {
      const key = `${Math.floor(tree.position[0] / TREE_CELL_SIZE)},${Math.floor(tree.position[1] / TREE_CELL_SIZE)}`;
      let list = byCell.get(key);
      if (!list) {
        list = [];
        byCell.set(key, list);
      }
      list.push(tree);
    }

    const trunkGeometry = buildTrunkGeometry();
    const canopyGeometry = buildCanopyGeometry();
    disposables.push(trunkGeometry, canopyGeometry);

    const trunkMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const canopyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    applyStylizedLighting(trunkMaterial);
    applyStylizedLighting(canopyMaterial);
    disposables.push(trunkMaterial, canopyMaterial);

    for (const [key, cellTrees] of byCell) {
      const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, cellTrees.length);
      const canopies = new THREE.InstancedMesh(canopyGeometry, canopyMaterial, cellTrees.length);
      trunks.name = `tree-trunks-${key}`;
      canopies.name = `tree-canopies-${key}`;
      trunks.castShadow = true;
      canopies.castShadow = true;

      let cx = 0;
      let cz = 0;
      for (let i = 0; i < cellTrees.length; i += 1) {
        const tree = cellTrees[i]!;
        cx += tree.position[0];
        cz += tree.position[1];
        const rng = mulberry32(hashString(tree.id));
        const density = treeDensity.get(tree.id) ?? 0;
        const openGrown = 1 - density;
        const scale = 1.28 + rng() * 0.62 + openGrown * 0.24;
        const yaw = rng() * Math.PI * 2;
        scratchEuler.set((rng() - 0.5) * 0.07, yaw, (rng() - 0.5) * 0.07);
        scratchQuat.setFromEuler(scratchEuler);
        scratchPos.set(tree.position[0], 0, tree.position[1]);

        scratchScale.set(
          scale * (0.68 + rng() * 0.14),
          scale * (0.92 + rng() * 0.18 + density * 0.12),
          scale * (0.68 + rng() * 0.14),
        );
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        trunks.setMatrixAt(i, scratchMatrix);
        const trunkRng = mulberry32(hashString(`${tree.id}:trunk`));
        scratchColor.setHex(TREE_TRUNK).offsetHSL(
          (trunkRng() - 0.5) * 0.018,
          (trunkRng() - 0.5) * 0.07,
          (trunkRng() - 0.5) * 0.055,
        );
        trunks.setColorAt(i, scratchColor);

        scratchScale.set(
          scale * (1.0 + openGrown * 0.24 + rng() * 0.18),
          scale * (0.95 + density * 0.18 + rng() * 0.18),
          scale * (1.0 + openGrown * 0.2 + rng() * 0.18),
        );
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        canopies.setMatrixAt(i, scratchMatrix);
        canopyColor(tree, "summer", scratchColor);
        canopies.setColorAt(i, scratchColor);
      }
      cx /= cellTrees.length;
      cz /= cellTrees.length;
      let radius = 8;
      for (const tree of cellTrees) {
        radius = Math.max(radius, Math.hypot(tree.position[0] - cx, tree.position[1] - cz) + 8);
      }
      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (trunks.instanceColor) trunks.instanceColor.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
      group.add(trunks, canopies);
      treeCells.push({ x: cx, z: cz, radius, band: 0, trees: cellTrees, trunks, canopies });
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
      scratchMatrix.makeTranslation(lamp.position[0], 0, lamp.position[1]);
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
      scratchPos.set(bench.position[0], 0, bench.position[1]);
      scratchScale.set(1, 1, 1);
      scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
      mesh.setMatrixAt(i, scratchMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  const groundCover = buildGroundCover(world);
  group.add(groundCover.group);

  function applyTreeCell(cell: TreeCell): void {
    cell.trunks.visible = cell.band === 0;
    cell.canopies.visible = canopiesAllowed && cell.band < 2;
  }

  let season: Season = "summer";
  return {
    group,
    updateView(x: number, z: number) {
      for (const cell of treeCells) {
        const d = Math.max(0, Math.hypot(cell.x - x, cell.z - z) - cell.radius);
        const keep =
          cell.band === 0
            ? d < TREE_NEAR_DISTANCE + TREE_BAND_HYSTERESIS
            : cell.band === 1
              ? d >= TREE_NEAR_DISTANCE - TREE_BAND_HYSTERESIS && d < TREE_MID_DISTANCE + TREE_BAND_HYSTERESIS
              : d >= TREE_MID_DISTANCE - TREE_BAND_HYSTERESIS;
        const band: 0 | 1 | 2 = keep ? cell.band : d < TREE_NEAR_DISTANCE ? 0 : d < TREE_MID_DISTANCE ? 1 : 2;
        if (band !== cell.band) {
          cell.band = band;
          applyTreeCell(cell);
        }
      }
    },
    setSeason(next: Season) {
      if (next === season) {
        groundCover.setSeason(next);
        return;
      }
      season = next;
      for (const cell of treeCells) writeCanopyColors(cell, season);
      canopiesAllowed = next !== "winter";
      for (const cell of treeCells) applyTreeCell(cell);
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
