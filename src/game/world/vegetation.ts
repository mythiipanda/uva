import * as THREE from "three";
import type { Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { BENCH_WOOD, LAMP_DARK, SEASON_TINTS, TREE_TRUNK } from "../materials/palette";
import { hashString, mulberry32 } from "./geo";

export interface VegetationSystem {
  group: THREE.Group;
  setSeason(season: Season): void;
  setNight(night: boolean): void;
  dispose(): void;
}

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();

export function buildVegetation(world: WorldSnapshot): VegetationSystem {
  const group = new THREE.Group();
  group.name = "vegetation";
  const disposables: { dispose(): void }[] = [];

  const trees = world.points.filter((p) => p.kind === "tree");
  const lamps = world.points.filter((p) => p.kind === "lamp");
  const benches = world.points.filter((p) => p.kind === "bench");

  let canopyMesh: THREE.InstancedMesh | null = null;
  let canopyMaterial: THREE.MeshLambertMaterial | null = null;

  if (trees.length > 0) {
    const trunkGeometry = new THREE.CylinderGeometry(0.16, 0.26, 2.6, 6);
    trunkGeometry.translate(0, 1.3, 0);
    const canopyGeometry = new THREE.IcosahedronGeometry(1.9, 1);
    canopyGeometry.scale(1, 1.15, 1);
    canopyGeometry.translate(0, 3.9, 0);
    disposables.push(trunkGeometry, canopyGeometry);

    const trunkMaterial = new THREE.MeshLambertMaterial({ color: TREE_TRUNK });
    canopyMaterial = new THREE.MeshLambertMaterial({ color: SEASON_TINTS.summer });
    disposables.push(trunkMaterial, canopyMaterial);

    const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, trees.length);
    const canopies = new THREE.InstancedMesh(canopyGeometry, canopyMaterial, trees.length);
    trunks.name = "tree-trunks";
    canopies.name = "tree-canopies";
    trunks.castShadow = true;
    canopies.castShadow = true;

    const tint = new THREE.Color();
    for (let i = 0; i < trees.length; i += 1) {
      const tree = trees[i]!;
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
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    group.add(trunks, canopies);
    canopyMesh = canopies;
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
    const geometry = mergeSimple([seat, back, legA, legB]);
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

  let season: Season = "summer";
  return {
    group,
    setSeason(next: Season) {
      if (next === season) return;
      season = next;
      if (canopyMaterial) {
        canopyMaterial.color.setHex(SEASON_TINTS[next]);
      }
      if (canopyMesh) {
        canopyMesh.visible = next !== "winter";
      }
    },
    setNight(night: boolean) {
      if (lampGlow) lampGlow.visible = night;
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

function mergeSimple(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  for (const geometry of geometries) {
    const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
    const pos = nonIndexed.getAttribute("position");
    const nrm = nonIndexed.getAttribute("normal");
    for (let i = 0; i < pos.count; i += 1) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nrm ? nrm.getX(i) : 0, nrm ? nrm.getY(i) : 1, nrm ? nrm.getZ(i) : 0);
    }
    if (nonIndexed !== geometry) nonIndexed.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}
