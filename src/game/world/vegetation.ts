import * as THREE from "three";
import type { Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { BENCH_WOOD, LAMP_DARK, SEASON_TINTS, TREE_TRUNK } from "../materials/palette";
import { mergeStaticGeometries } from "../render/merge";
import { hashGrid, hashString, mulberry32 } from "./geo";

export interface VegetationSystem {
  group: THREE.Group;
  /** Re-evaluates per-cell tree LOD against a world-space view position. */
  updateView(x: number, z: number): void;
  setSeason(season: Season): void;
  setNight(night: boolean): void;
  dispose(): void;
}

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();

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
  trunks: THREE.InstancedMesh;
  canopies: THREE.InstancedMesh;
}

/** Displaces icosahedron vertices deterministically for a lumpy canopy. */
function jitterCanopy(geometry: THREE.IcosahedronGeometry, seed: number, amount: number): THREE.IcosahedronGeometry {
  const positions = geometry.getAttribute("position");
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const k = 1 + (hashGrid(i * 3 + seed, i * 7 + seed * 13) - 0.5) * 2 * amount;
    positions.setXYZ(i, x * k, y * (1 + (hashGrid(i + seed * 31, 7) - 0.5) * amount), z * k);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

export function buildVegetation(world: WorldSnapshot): VegetationSystem {
  const group = new THREE.Group();
  group.name = "vegetation";
  const disposables: { dispose(): void }[] = [];

  const trees = world.points.filter((p) => p.kind === "tree");
  const lamps = world.points.filter((p) => p.kind === "lamp");
  const benches = world.points.filter((p) => p.kind === "bench");

  const treeCells: TreeCell[] = [];
  let canopyMaterial: THREE.MeshLambertMaterial | null = null;
  let canopiesAllowed = true;

  if (trees.length > 0) {
    const byCell = new Map<string, typeof trees>();
    for (const tree of trees) {
      const key = `${Math.floor(tree.position[0] / TREE_CELL_SIZE)},${Math.floor(tree.position[1] / TREE_CELL_SIZE)}`;
      let list = byCell.get(key);
      if (!list) {
        list = [];
        byCell.set(key, list);
      }
      list.push(tree);
    }

    const trunkGeometry = new THREE.CylinderGeometry(0.16, 0.28, 3.0, 4, 1, true);
    trunkGeometry.translate(0, 1.5, 0);
    // Detail-0 icosphere with strong vertex jitter reads as a lumpy canopy
    // rather than a regular gem, at 20 triangles per visible tree.
    const canopyGeometry = jitterCanopy(new THREE.IcosahedronGeometry(2.05, 0), 11, 0.3);
    canopyGeometry.scale(1, 1.08, 1);
    canopyGeometry.translate(0, 4.05, 0);
    disposables.push(trunkGeometry, canopyGeometry);

    const trunkMaterial = new THREE.MeshLambertMaterial({ color: TREE_TRUNK });
    canopyMaterial = new THREE.MeshLambertMaterial({ color: SEASON_TINTS.summer });
    disposables.push(trunkMaterial, canopyMaterial);

    const tint = new THREE.Color();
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
        const scale = 0.75 + rng() * 0.7;
        const yaw = rng() * Math.PI * 2;
        scratchEuler.set(0, yaw, 0);
        scratchQuat.setFromEuler(scratchEuler);
        scratchPos.set(tree.position[0], 0, tree.position[1]);
        scratchScale.set(scale, scale * (0.9 + rng() * 0.35), scale);
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        trunks.setMatrixAt(i, scratchMatrix);
        canopies.setMatrixAt(i, scratchMatrix);
        tint.setHSL(0.29 + rng() * 0.06, 0.42 + rng() * 0.18, 0.32 + rng() * 0.12);
        canopies.setColorAt(i, tint);
      }
      cx /= cellTrees.length;
      cz /= cellTrees.length;
      let radius = 4;
      for (const tree of cellTrees) {
        radius = Math.max(radius, Math.hypot(tree.position[0] - cx, tree.position[1] - cz) + 4);
      }
      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
      group.add(trunks, canopies);
      treeCells.push({ x: cx, z: cz, radius, band: 0, trunks, canopies });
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
      if (next === season) return;
      season = next;
      if (canopyMaterial) {
        canopyMaterial.color.setHex(SEASON_TINTS[next]);
      }
      canopiesAllowed = next !== "winter";
      for (const cell of treeCells) applyTreeCell(cell);
    },
    setNight(night: boolean) {
      if (lampGlow) lampGlow.visible = night;
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
