import * as THREE from "three";
import { colorRGB, mergeStaticGeometries } from "@/game/render/merge";
import type { NpcState } from "./types";

const UVA_ORANGE = 0xe57200;
const UVA_BLUE = 0x232d4b;
const HOKIE_MAROON = 0x861f41;
const HOKIE_ORANGE = 0xe87722;

const NPC_DETAIL_DISTANCE = 45;
const NPC_DETAIL_LOD_HYSTERESIS = 2;
const NPC_HIDE_DISTANCE = 135;

export type NpcVisualLod = "detail" | "silhouette" | "hidden";

export function npcVisualLod(kind: NpcState["kind"], cameraDistance: number, previousLod?: NpcVisualLod): NpcVisualLod {
  if (kind === "shuttle") return "detail";
  if (cameraDistance >= NPC_HIDE_DISTANCE) return "hidden";
  if (previousLod === "detail" && cameraDistance < NPC_DETAIL_DISTANCE + NPC_DETAIL_LOD_HYSTERESIS) return "detail";
  if (previousLod === "silhouette" && cameraDistance >= NPC_DETAIL_DISTANCE - NPC_DETAIL_LOD_HYSTERESIS) return "silhouette";
  if (cameraDistance >= NPC_DETAIL_DISTANCE) return "silhouette";
  return "detail";
}

interface HumanPalette {
  shirt: number;
  pants: number;
  skin: number;
  hair: number;
  accent: number;
  shoes: number;
}

const HUMAN_VARIANTS: readonly HumanPalette[] = [
  { shirt: 0x4f7fb0, pants: 0x232d4b, skin: 0xd9b48a, hair: 0x2a1d16, accent: 0xf4efe1, shoes: 0x24201d },
  { shirt: 0xb0563f, pants: 0x6b6254, skin: 0x9b6849, hair: 0x3a2418, accent: UVA_ORANGE, shoes: 0x2b2724 },
  { shirt: 0x6b9e5a, pants: 0x30445f, skin: 0x5f3f2e, hair: 0x17120f, accent: 0xf4efe1, shoes: 0x24201d },
  { shirt: 0x8a7fb8, pants: 0x252a33, skin: 0xe8c3a0, hair: 0x9a6a38, accent: UVA_BLUE, shoes: 0x2b2724 },
  { shirt: 0xc9a24b, pants: 0x232d4b, skin: 0x8f5f43, hair: 0x4a2d1d, accent: 0xf4efe1, shoes: 0x24201d },
  { shirt: 0x7a8b99, pants: 0x6b6254, skin: 0x6e4935, hair: 0x211812, accent: UVA_ORANGE, shoes: 0x2b2724 },
  { shirt: 0x4f7fb0, pants: 0x1f232a, skin: 0x8f5f43, hair: 0x5a3a24, accent: UVA_ORANGE, shoes: 0x24201d },
  { shirt: 0xb0563f, pants: 0x30445f, skin: 0xe8c3a0, hair: 0x2a1d16, accent: 0xf4efe1, shoes: 0x2b2724 },
  { shirt: 0x6b9e5a, pants: 0x232d4b, skin: 0xd9b48a, hair: 0x3f4350, accent: UVA_BLUE, shoes: 0x24201d },
  { shirt: 0x8a7fb8, pants: 0x6b6254, skin: 0x5f3f2e, hair: 0x17120f, accent: 0xf4efe1, shoes: 0x2b2724 },
  { shirt: 0xc9a24b, pants: 0x252a33, skin: 0x9b6849, hair: 0x2a1d16, accent: UVA_ORANGE, shoes: 0x24201d },
  { shirt: 0x7a8b99, pants: 0x30445f, skin: 0xd9b48a, hair: 0x9a6a38, accent: 0xf4efe1, shoes: 0x2b2724 },
];

type HumanPose = "standing" | "walking" | "jogging" | "sitting";
type HumanAccessory = "none" | "mascot" | "heckler";

interface HumanBuildOptions {
  detail: boolean;
  gaitFrame: number;
  overrideColor?: number;
}

interface NpcVisualState {
  detailMesh: THREE.Mesh | null;
  visualHeading: number;
  lastElapsed: number;
  lod?: NpcVisualLod;
}

const GAIT_FRAME_COUNT = 4;
const TAU = Math.PI * 2;

const NPC_VERTEX_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.82,
  flatShading: true,
});
NPC_VERTEX_MATERIAL.userData.sharedNpcAsset = true;

const npcSilhouetteGeometryCache = new Map<string, THREE.BufferGeometry>();
const npcDetailGeometryCache = new Map<number, THREE.BufferGeometry>();
const npcVisualStates = new WeakMap<THREE.Group, NpcVisualState>();

function hashForId(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

function mutedSilhouetteColor(color: number): number {
  const result = new THREE.Color(color);
  result.lerp(new THREE.Color(0x3b414d), 0.48);
  return result.getHex();
}

function cachedGeometry(key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const existing = npcSilhouetteGeometryCache.get(key);
  if (existing) return existing;
  const geometry = build();
  geometry.userData.sharedNpcAsset = true;
  npcSilhouetteGeometryCache.set(key, geometry);
  return geometry;
}

function colorGeometry(geometry: THREE.BufferGeometry, hex: number): void {
  const position = geometry.getAttribute("position");
  const [r, g, b] = colorRGB(hex);
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function part(
  geometry: THREE.BufferGeometry,
  hex: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
  matrix.setPosition(x, y, z);
  geometry.applyMatrix4(matrix);
  colorGeometry(geometry, hex);
  return geometry;
}

function box(width: number, height: number, depth: number): THREE.BoxGeometry {
  return new THREE.BoxGeometry(width, height, depth);
}

function scaled<T extends THREE.BufferGeometry>(geometry: T, x: number, y: number, z: number): T {
  geometry.scale(x, y, z);
  return geometry;
}

function headGeometry(detail: boolean): THREE.BufferGeometry {
  if (!detail) return box(0.32, 0.34, 0.3);
  return scaled(new THREE.SphereGeometry(0.18, 8, 5), 0.9, 1, 0.85);
}

function hairCapGeometry(detail: boolean): THREE.BufferGeometry {
  if (!detail) return box(0.34, 0.11, 0.32);
  return scaled(new THREE.SphereGeometry(0.19, 8, 2, 0, Math.PI * 2, 0, Math.PI * 0.36), 0.9, 1, 0.85);
}

function taperedBox(
  bottomWidth: number,
  topWidth: number,
  height: number,
  bottomDepth: number,
  topDepth: number,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i);
    const t = y + 0.5;
    position.setX(i, position.getX(i) * (bottomWidth + (topWidth - bottomWidth) * t));
    position.setY(i, y * height);
    position.setZ(i, position.getZ(i) * (bottomDepth + (topDepth - bottomDepth) * t));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function humanPose(npc: NpcState): HumanPose {
  if (npc.activity === "sitting") return "sitting";
  if (npc.kind === "jogger") return "jogging";
  if (npc.kind === "walker" || npc.kind === "mascot") return "walking";
  return "standing";
}

function humanAccessory(npc: NpcState): HumanAccessory {
  if (npc.kind === "mascot") return "mascot";
  if (npc.kind === "heckler") return "heckler";
  return "none";
}

function poseIndex(pose: HumanPose): number {
  if (pose === "walking") return 1;
  if (pose === "jogging") return 2;
  if (pose === "sitting") return 3;
  return 0;
}

function accessoryIndex(accessory: HumanAccessory): number {
  if (accessory === "mascot") return 1;
  if (accessory === "heckler") return 2;
  return 0;
}

function strideActive(npc: NpcState): boolean {
  const pose = humanPose(npc);
  if (pose !== "walking" && pose !== "jogging") return false;
  return npc.activity === "walking" || npc.activity === "jogging" || npc.activity === "wandering" || npc.activity === "fleeing";
}

function gaitRateScale(npc: NpcState): number {
  return 0.8 + npc.speed * 0.45;
}

function gaitCycle(npc: NpcState): number {
  const cycles = (npc.phase * gaitRateScale(npc)) / TAU;
  return cycles - Math.floor(cycles);
}

function gaitFrame(cycle: number): number {
  return Math.min(GAIT_FRAME_COUNT - 1, Math.floor(cycle * GAIT_FRAME_COUNT));
}

function gaitFrameForNpc(npc: NpcState): number {
  return strideActive(npc) ? gaitFrame(gaitCycle(npc)) : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function shortestAngleDelta(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function humanPalette(npc: NpcState): HumanPalette & { variant: number } {
  const variant = hashForId(npc.id) % HUMAN_VARIANTS.length;
  const base = HUMAN_VARIANTS[variant] ?? HUMAN_VARIANTS[0]!;
  if (npc.kind === "mascot") {
    return {
      variant,
      shirt: HOKIE_MAROON,
      pants: HOKIE_MAROON,
      skin: HOKIE_MAROON,
      hair: HOKIE_ORANGE,
      accent: HOKIE_ORANGE,
      shoes: HOKIE_MAROON,
    };
  }
  if (npc.kind === "heckler") {
    return { ...base, variant, shirt: HOKIE_MAROON, pants: 0x2f2430, accent: HOKIE_ORANGE };
  }
  return { ...base, variant };
}

function addStandingParts(
  parts: THREE.BufferGeometry[],
  palette: HumanPalette,
  pose: HumanPose,
  options: HumanBuildOptions,
): void {
  const paint = (hex: number) => options.overrideColor ?? hex;
  const moving = pose === "walking" || pose === "jogging";
  const cycle = moving ? (((options.gaitFrame % GAIT_FRAME_COUNT) + GAIT_FRAME_COUNT) % GAIT_FRAME_COUNT) / GAIT_FRAME_COUNT : 0;
  const strideWave = moving ? Math.cos(cycle * TAU) : 0;
  const liftWave = moving ? Math.sin(cycle * TAU) : 0;
  const stride = (pose === "jogging" ? 0.15 : pose === "walking" ? 0.095 : 0) * strideWave;
  const legSwing = (pose === "jogging" ? 0.3 : pose === "walking" ? 0.2 : 0) * strideWave;
  const armStride = stride * 0.85;
  const lift = pose === "jogging" ? 0.045 : pose === "walking" ? 0.025 : 0;
  const leftFootLift = Math.max(0, -liftWave) * lift;
  const rightFootLift = Math.max(0, liftWave) * lift;
  const add = (
    geometry: THREE.BufferGeometry,
    hex: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    parts.push(part(geometry, paint(hex), x, y, z, rx, ry, rz));
  };

  if (options.detail) {
    add(box(0.18, 0.09, 0.29), palette.shoes, -0.11, 0.045 + leftFootLift, 0.04 + stride);
    add(box(0.18, 0.09, 0.29), palette.shoes, 0.11, 0.045 + rightFootLift, 0.04 - stride);
    add(taperedBox(0.14, 0.17, 0.66, 0.15, 0.18), palette.pants, -0.11, 0.42 + leftFootLift * 0.45, stride, -legSwing);
    add(taperedBox(0.14, 0.17, 0.66, 0.15, 0.18), palette.pants, 0.11, 0.42 + rightFootLift * 0.45, -stride, legSwing);
    add(box(0.42, 0.2, 0.24), palette.pants, 0, 0.8, 0);
    add(taperedBox(0.42, 0.5, 0.58, 0.23, 0.27), palette.shirt, 0, 1.16, 0);
    add(box(0.28, 0.07, 0.27), palette.accent, 0, 1.47, 0.005);
    add(box(0.13, 0.12, 0.13), palette.skin, 0, 1.51, 0);
    add(taperedBox(0.12, 0.15, 0.34, 0.14, 0.17), palette.shirt, -0.315, 1.24, -armStride, legSwing * 0.7, 0, 0.05);
    add(taperedBox(0.12, 0.15, 0.34, 0.14, 0.17), palette.shirt, 0.315, 1.24, armStride, -legSwing * 0.7, 0, -0.05);
    add(taperedBox(0.1, 0.12, 0.3, 0.11, 0.13), palette.skin, -0.325, 0.94, -armStride * 1.2, legSwing * 0.5, 0, 0.03);
    add(taperedBox(0.1, 0.12, 0.3, 0.11, 0.13), palette.skin, 0.325, 0.94, armStride * 1.2, -legSwing * 0.5, 0, -0.03);
    add(headGeometry(true), palette.skin, 0, 1.7, 0);
    add(hairCapGeometry(true), palette.hair, 0, 1.7, -0.005);
    add(box(0.34, 0.24, 0.05), palette.hair, 0, 1.72, -0.15);
    add(new THREE.PlaneGeometry(0.04, 0.05), 0x1c1712, -0.07, 1.71, 0.157);
    add(new THREE.PlaneGeometry(0.04, 0.05), 0x1c1712, 0.07, 1.71, 0.157);
    return;
  }

  add(taperedBox(0.15, 0.18, 0.72, 0.16, 0.19), palette.pants, -0.11, 0.37, stride, -legSwing);
  add(taperedBox(0.15, 0.18, 0.72, 0.16, 0.19), palette.pants, 0.11, 0.37, -stride, legSwing);
  add(box(0.42, 0.2, 0.24), palette.pants, 0, 0.82, 0);
  add(taperedBox(0.42, 0.5, 0.6, 0.23, 0.27), palette.shirt, 0, 1.17, 0);
  add(box(0.15, 0.58, 0.17), palette.shirt, -0.315, 1.12, -armStride, legSwing * 0.5, 0, 0.04);
  add(box(0.15, 0.58, 0.17), palette.shirt, 0.315, 1.12, armStride, -legSwing * 0.5, 0, -0.04);
  add(box(0.32, 0.34, 0.3), palette.skin, 0, 1.7, 0);
  add(box(0.34, 0.11, 0.32), palette.hair, 0, 1.83, -0.01);
}

function addSittingParts(
  parts: THREE.BufferGeometry[],
  palette: HumanPalette,
  options: HumanBuildOptions,
): void {
  const paint = (hex: number) => options.overrideColor ?? hex;
  const add = (
    geometry: THREE.BufferGeometry,
    hex: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    parts.push(part(geometry, paint(hex), x, y, z, rx, ry, rz));
  };

  add(box(0.15, 0.38, 0.16), palette.pants, -0.11, 0.19, 0.43);
  add(box(0.15, 0.38, 0.16), palette.pants, 0.11, 0.19, 0.43);
  add(box(0.16, 0.16, 0.48), palette.pants, -0.11, 0.43, 0.2);
  add(box(0.16, 0.16, 0.48), palette.pants, 0.11, 0.43, 0.2);
  add(box(0.42, 0.18, 0.24), palette.pants, 0, 0.49, 0);
  add(taperedBox(0.42, 0.5, 0.56, 0.23, 0.27), palette.shirt, 0, 0.84, 0);
  add(box(0.15, 0.42, 0.17), palette.shirt, -0.315, 0.78, 0.04, -0.12, 0, 0.04);
  add(box(0.15, 0.42, 0.17), palette.shirt, 0.315, 0.78, 0.04, -0.12, 0, -0.04);
  add(headGeometry(options.detail), palette.skin, 0, 1.34, 0);
  add(hairCapGeometry(options.detail), palette.hair, 0, options.detail ? 1.34 : 1.48, -0.01);

  if (!options.detail) return;
  add(box(0.18, 0.09, 0.28), palette.shoes, -0.11, 0.045, 0.53);
  add(box(0.18, 0.09, 0.28), palette.shoes, 0.11, 0.045, 0.53);
  add(box(0.28, 0.07, 0.27), palette.accent, 0, 1.1, 0.005);
  add(box(0.13, 0.12, 0.13), palette.skin, 0, 1.15, 0);
  add(box(0.12, 0.24, 0.13), palette.skin, -0.325, 0.57, 0.15, -0.35);
  add(box(0.12, 0.24, 0.13), palette.skin, 0.325, 0.57, 0.15, -0.35);
  add(box(0.34, 0.2, 0.05), palette.hair, 0, 1.34, -0.15);
  add(new THREE.PlaneGeometry(0.04, 0.05), 0x1c1712, -0.07, 1.35, 0.157);
  add(new THREE.PlaneGeometry(0.04, 0.05), 0x1c1712, 0.07, 1.35, 0.157);
}

function buildHumanGeometry(pose: HumanPose, palette: HumanPalette, accessory: HumanAccessory, options: HumanBuildOptions): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (pose === "sitting") addSittingParts(parts, palette, options);
  else addStandingParts(parts, palette, pose, options);

  if (options.detail && accessory === "mascot") {
    parts.push(part(new THREE.ConeGeometry(0.11, 0.28, 8), HOKIE_ORANGE, 0, 1.7, 0.28, Math.PI / 2));
  } else if (options.detail && accessory === "heckler") {
    parts.push(part(box(0.15, 0.5, 0.09), HOKIE_ORANGE, 0.42, 1.32, 0.02, 0, 0, -0.22));
    parts.push(part(new THREE.CylinderGeometry(0.23, 0.23, 0.1, 8), HOKIE_ORANGE, 0, 1.89, 0));
  }

  const merged = mergeStaticGeometries(parts, true);
  for (const piece of parts) piece.dispose();
  return merged;
}

function detailGeometry(npc: NpcState, frame: number): THREE.BufferGeometry {
  const pose = humanPose(npc);
  const accessory = humanAccessory(npc);
  const variant = hashForId(npc.id) % HUMAN_VARIANTS.length;
  const moving = pose === "walking" || pose === "jogging";
  const resolvedFrame = moving ? frame : 0;
  const key =
    ((poseIndex(pose) * 3 + accessoryIndex(accessory)) * HUMAN_VARIANTS.length + variant) * GAIT_FRAME_COUNT +
    resolvedFrame;
  const existing = npcDetailGeometryCache.get(key);
  if (existing) return existing;
  const palette = humanPalette(npc);
  const geometry = buildHumanGeometry(pose, palette, accessory, { detail: true, gaitFrame: resolvedFrame });
  geometry.userData.sharedNpcAsset = true;
  npcDetailGeometryCache.set(key, geometry);
  return geometry;
}

function silhouetteGeometry(npc: NpcState): THREE.BufferGeometry {
  const palette = humanPalette(npc);
  const pose = humanPose(npc);
  const color = mutedSilhouetteColor(palette.shirt);
  return cachedGeometry(`human-silhouette:${pose}:${color}`, () =>
    buildHumanGeometry(pose, palette, "none", { detail: false, gaitFrame: 0, overrideColor: color }),
  );
}

function humanMesh(npc: NpcState): THREE.Mesh {
  const frame = gaitFrameForNpc(npc);
  const mesh = new THREE.Mesh(detailGeometry(npc, frame), NPC_VERTEX_MATERIAL);
  mesh.name = "npc-human-detail";
  mesh.userData.gaitFrame = frame;
  mesh.castShadow = true;
  return mesh;
}

function silhouette(npc: NpcState): THREE.Mesh {
  const mesh = new THREE.Mesh(silhouetteGeometry(npc), NPC_VERTEX_MATERIAL);
  mesh.name = "npc-silhouette";
  mesh.visible = false;
  return mesh;
}

function attachSilhouette(group: THREE.Group, npc: NpcState): void {
  group.add(silhouette(npc));
}

export interface NpcVisualAssetStats {
  detailGeometries: number;
  silhouetteGeometries: number;
  strideFrames: number;
  estimatedAttributeBytes: number;
}

function estimatedGeometryAttributeBytes(geometry: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const name of ["position", "normal", "color"]) {
    const attribute = geometry.getAttribute(name);
    if (attribute) bytes += attribute.count * attribute.itemSize * 4;
  }
  return bytes;
}

export function npcVisualAssetStats(): NpcVisualAssetStats {
  let estimatedAttributeBytes = 0;
  for (const geometry of npcDetailGeometryCache.values()) estimatedAttributeBytes += estimatedGeometryAttributeBytes(geometry);
  for (const geometry of npcSilhouetteGeometryCache.values()) estimatedAttributeBytes += estimatedGeometryAttributeBytes(geometry);
  return {
    detailGeometries: npcDetailGeometryCache.size,
    silhouetteGeometries: npcSilhouetteGeometryCache.size,
    strideFrames: GAIT_FRAME_COUNT,
    estimatedAttributeBytes,
  };
}

/** Low-poly stand-in for an NPC; kind picks the silhouette and palette. */
export function createNpcObject(npc: NpcState): THREE.Group {
  const group = new THREE.Group();
  group.name = npc.id;
  const detail = new THREE.Group();
  detail.name = "npc-detail";
  group.add(detail);
  let detailMesh: THREE.Mesh | null = null;

  if (npc.kind === "shuttle") {
    const bus = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: UVA_ORANGE, roughness: 0.6 }),
    );
    bus.position.y = 1.4;
    bus.castShadow = true;
    detail.add(bus);
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.24, 0.35, 6.02),
      new THREE.MeshStandardMaterial({ color: UVA_BLUE, roughness: 0.6 }),
    );
    stripe.position.y = 1.6;
    detail.add(stripe);
  } else {
    detailMesh = humanMesh(npc);
    detail.add(detailMesh);
    attachSilhouette(group, npc);
  }
  npcVisualStates.set(group, { detailMesh, visualHeading: Number.NaN, lastElapsed: Number.NaN });
  return group;
}

export function createDiscObject(): THREE.Mesh {
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.05, 12),
    new THREE.MeshStandardMaterial({ color: 0xf4efe1, roughness: 0.4 }),
  );
  disc.castShadow = true;
  return disc;
}

/** Copy simulation state into the mesh each frame. */
export function syncNpcObject(group: THREE.Group, npc: NpcState, elapsedSeconds: number, groundY = 0, cameraDistance = 0): void {
  let visual = npcVisualStates.get(group);
  if (!visual) {
    visual = { detailMesh: null, visualHeading: Number.NaN, lastElapsed: Number.NaN };
    npcVisualStates.set(group, visual);
  }

  group.position.set(npc.x, groundY, npc.z);
  const lod = npcVisualLod(npc.kind, cameraDistance, visual.lod);
  visual.lod = lod;
  group.visible = lod !== "hidden";
  const detail = group.getObjectByName("npc-detail");
  const far = group.getObjectByName("npc-silhouette");
  if (detail) detail.visible = lod === "detail";
  if (far) far.visible = lod === "silhouette";

  const rawDt = Number.isFinite(visual.lastElapsed) ? elapsedSeconds - visual.lastElapsed : 0;
  const dt = clamp(rawDt, 0, 0.08);
  visual.lastElapsed = elapsedSeconds;
  let turnResidual = 0;
  if (npc.kind === "shuttle" || npc.activity === "surrendering") {
    visual.visualHeading = npc.heading;
  } else if (!Number.isFinite(visual.visualHeading)) {
    visual.visualHeading = npc.heading;
  } else {
    const delta = shortestAngleDelta(visual.visualHeading, npc.heading);
    if (dt > 0) {
      const appliedTurn = delta * (1 - Math.exp(-dt * 10));
      visual.visualHeading += appliedTurn;
      turnResidual = delta - appliedTurn;
    }
  }

  let bob = 0;
  let lean = 0;
  let sway = 0;
  if (strideActive(npc)) {
    const cycle = gaitCycle(npc);
    const contactWave = Math.sin(cycle * TAU);
    const jogging = humanPose(npc) === "jogging";
    const speedCue = clamp((npc.speed - 1.2) / 2, 0, 1);
    const bobAmount = jogging ? 0.032 + speedCue * 0.012 : 0.018 + speedCue * 0.008;
    const swayAmount = jogging ? 0.018 + speedCue * 0.008 : 0.012 + speedCue * 0.006;
    bob = bobAmount * contactWave * contactWave;
    sway = Math.cos(cycle * TAU) * swayAmount;
    lean = jogging ? 0.05 + speedCue * 0.018 : 0.022 + speedCue * 0.014;

    const mesh = visual.detailMesh;
    if (lod === "detail" && mesh) {
      const frame = gaitFrame(cycle);
      if (mesh.userData.gaitFrame !== frame) {
        mesh.geometry = detailGeometry(npc, frame);
        mesh.userData.gaitFrame = frame;
      }
    }
  }
  group.position.y = groundY + bob;
  group.rotation.y = visual.visualHeading;

  if (npc.activity === "tagged") {
    group.rotation.x = 0;
    group.rotation.z = 0.55;
  } else if (npc.activity === "surrendering") {
    group.rotation.x = 0;
    group.rotation.y = npc.heading + npc.phase;
    group.rotation.z = Math.sin(npc.phase * 1.5) * 0.18;
  } else {
    group.scale.y = 1;
    group.rotation.x = lean;
    group.rotation.z = clamp(turnResidual * 0.08, -0.04, 0.04) + sway;
  }
}
