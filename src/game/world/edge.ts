import * as THREE from "three";
import type { WorldSnapshot } from "@/types/world";
import { FOREST_EDGE, RIDGE_FAR, RIDGE_NEAR } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { hashGrid, mulberry32, valueNoise2 } from "./geo";

type Vec3Tuple = [number, number, number];

interface RidgeSide {
  axis: "x" | "z";
  fixed: number;
  from: number;
  to: number;
  outward: number;
}

function pushVertex(target: number[], p: Vec3Tuple): void {
  target.push(p[0], p[1], p[2]);
}

function pushColor(target: number[], color: THREE.Color, shade: number): void {
  target.push(color.r * shade, color.g * shade, color.b * shade);
}

function pushTri(
  positions: number[],
  colors: number[],
  a: Vec3Tuple,
  b: Vec3Tuple,
  c: Vec3Tuple,
  color: THREE.Color,
  shadeA: number,
  shadeB: number,
  shadeC: number,
): void {
  pushVertex(positions, a);
  pushVertex(positions, b);
  pushVertex(positions, c);
  pushColor(colors, color, shadeA);
  pushColor(colors, color, shadeB);
  pushColor(colors, color, shadeC);
}

function sidePoint(side: RidgeSide, along: number, offset: number): [number, number] {
  if (side.axis === "x") return [along, side.fixed + side.outward * offset];
  return [side.fixed + side.outward * offset, along];
}

function ridgeSides(world: WorldSnapshot): RidgeSide[] {
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const pad = 520;
  return [
    { axis: "x", fixed: maxZ, from: minX - pad, to: maxX + pad, outward: 1 },
    { axis: "x", fixed: minZ, from: maxX + pad, to: minX - pad, outward: -1 },
    { axis: "z", fixed: maxX, from: maxZ + pad, to: minZ - pad, outward: 1 },
    { axis: "z", fixed: minX, from: minZ - pad, to: maxZ + pad, outward: -1 },
  ];
}

function appendRidgeLayer(
  positions: number[],
  colors: number[],
  side: RidgeSide,
  distance: number,
  thickness: number,
  baseHeight: number,
  variance: number,
  hex: number,
  seed: number,
): void {
  const length = Math.abs(side.to - side.from);
  const segments = Math.max(8, Math.ceil(length / 115));
  const color = new THREE.Color(hex);
  const inner0 = distance - thickness * 0.48;
  const outer0 = distance + thickness * 0.62;
  for (let i = 0; i < segments; i += 1) {
    const a0 = side.from + ((side.to - side.from) * i) / segments;
    const a1 = side.from + ((side.to - side.from) * (i + 1)) / segments;
    const n0 = valueNoise2(a0 * 0.012 + seed, seed * 0.37);
    const n1 = valueNoise2(a1 * 0.012 + seed, seed * 0.37);
    const h0 = baseHeight + n0 * variance;
    const h1 = baseHeight + n1 * variance;
    const pI0 = sidePoint(side, a0, inner0);
    const pI1 = sidePoint(side, a1, inner0);
    const pC0 = sidePoint(side, a0, distance);
    const pC1 = sidePoint(side, a1, distance);
    const pO0 = sidePoint(side, a0, outer0);
    const pO1 = sidePoint(side, a1, outer0);
    const i0: Vec3Tuple = [pI0[0], -0.2, pI0[1]];
    const i1: Vec3Tuple = [pI1[0], -0.2, pI1[1]];
    const c0: Vec3Tuple = [pC0[0], h0, pC0[1]];
    const c1: Vec3Tuple = [pC1[0], h1, pC1[1]];
    const o0: Vec3Tuple = [pO0[0], -0.2, pO0[1]];
    const o1: Vec3Tuple = [pO1[0], -0.2, pO1[1]];
    pushTri(positions, colors, i0, i1, c1, color, 0.78, 0.78, 1.05);
    pushTri(positions, colors, i0, c1, c0, color, 0.78, 1.05, 1.0);
    pushTri(positions, colors, c0, c1, o1, color, 1.0, 1.05, 0.82);
    pushTri(positions, colors, c0, o1, o0, color, 1.0, 0.82, 0.82);
  }
}

function buildRidges(world: WorldSnapshot): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const side of ridgeSides(world)) {
    appendRidgeLayer(positions, colors, side, 88, 58, 4.2, 4.8, FOREST_EDGE, 5.7);
    appendRidgeLayer(positions, colors, side, 205, 105, 6, 9, RIDGE_NEAR, 3.1);
    appendRidgeLayer(positions, colors, side, 350, 145, 14, 18, RIDGE_NEAR, 9.4);
    appendRidgeLayer(positions, colors, side, 510, 185, 28, 30, RIDGE_FAR, 17.8);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  applyStylizedLighting(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "blue-ridge-edge";
  mesh.receiveShadow = false;
  return mesh;
}

function paintForestGeometry(geometry: THREE.BufferGeometry): void {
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
    const t = (positions.getY(i) - minY) / range;
    const shade = 0.62 + t * 0.36;
    colors[i * 3] = shade * 0.9;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade * 0.92;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function buildForestClumpGeometry(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, 0);
  const positions = base.getAttribute("position");
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const k = 0.88 + valueNoise2((x + 2.1) * 2.4, (z - y) * 2.2) * 0.28;
    positions.setXYZ(i, x * k, y * (0.9 + valueNoise2(x * 2.1, z * 2.1) * 0.18), z * k);
  }
  positions.needsUpdate = true;
  base.scale(2.2, 2.15, 2.2);
  base.translate(0, 2.0, 0);
  base.computeVertexNormals();
  paintForestGeometry(base);
  return base;
}

function buildForestBelt(world: WorldSnapshot): THREE.Group {
  const group = new THREE.Group();
  group.name = "edge-forest-belt";
  const geometry = buildForestClumpGeometry();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  applyStylizedLighting(material);
  const color = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler();

  for (const side of ridgeSides(world)) {
    const length = Math.abs(side.to - side.from) - 620;
    const rowCount = Math.max(8, Math.floor(length / 38));
    const mesh = new THREE.InstancedMesh(geometry, material, rowCount * 2);
    mesh.name = `edge-forest-${side.axis}-${side.fixed.toFixed(0)}`;
    for (let row = 0; row < 2; row += 1) {
      for (let i = 0; i < rowCount; i += 1) {
        const f = (i + 0.5) / rowCount;
        const along = side.from + (side.to - side.from) * f;
        const seed = Math.floor(hashGrid(Math.floor(along * 3), Math.floor(side.fixed + row * 71)) * 0xffffffff);
        const rng = mulberry32(seed);
        const offset = row === 0 ? 36 + rng() * 72 : 118 + rng() * 96;
        const jitter = (rng() - 0.5) * (row === 0 ? 20 : 30);
        const [x, z] = sidePoint(side, along + jitter, offset);
        euler.set(0, rng() * Math.PI * 2, 0);
        quat.setFromEuler(euler);
        pos.set(x, -0.15, z);
        const s = (row === 0 ? 1.02 : 0.9) + rng() * 0.82;
        scale.set(s * (1.12 + rng() * 0.34), s * (1.28 + rng() * 0.48), s * (1.12 + rng() * 0.34));
        matrix.compose(pos, quat, scale);
        const index = row * rowCount + i;
        mesh.setMatrixAt(index, matrix);
        color.setHex(FOREST_EDGE).offsetHSL((rng() - 0.5) * 0.045, rng() * 0.08, 0.015 + rng() * 0.075);
        mesh.setColorAt(index, color);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

export function buildWorldEdge(world: WorldSnapshot): THREE.Group {
  const group = new THREE.Group();
  group.name = "world-edge";
  group.add(buildRidges(world));
  group.add(buildForestBelt(world));
  return group;
}
