import * as THREE from "three";
import { colorRGB, mergeStaticGeometries } from "@/game/render/merge";
import type { Season } from "@/types/game";
import type { NpcState } from "./types";

const UVA_ORANGE = 0xe57200;
const UVA_BLUE = 0x232d4b;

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

interface HumanBuildOptions {
  detail: boolean;
  gaitFrame: number;
  overrideColor?: number;
}

interface NpcVisualState {
  detailMesh: THREE.Mesh | null;
  detailRoot: THREE.Group | null;
  silhouetteMesh: THREE.Mesh | null;
  visualHeading: number;
  lastElapsed: number;
  lod?: NpcVisualLod;
}

const GAIT_FRAME_COUNT = 4;
const TAU = Math.PI * 2;

export const NPC_DRESS_ROLE = {
  other: 0,
  shirt: 1,
  forearmSkin: 2,
  handSkin: 3,
  neckSkin: 4,
  headSkin: 5,
  hair: 6,
  accent: 7,
} as const;

type NpcDressRole = (typeof NPC_DRESS_ROLE)[keyof typeof NPC_DRESS_ROLE];

interface NpcDressMetadata {
  spanStarts: Uint32Array;
  spanCounts: Uint32Array;
  spanRoles: Uint8Array;
  canonicalShirt: number;
  canonicalSkin: number;
}

let npcDressSeason: Season = "spring";

function tagPartRole(geometry: THREE.BufferGeometry, role: NpcDressRole): THREE.BufferGeometry {
  geometry.userData.npcDressRole = role;
  return geometry;
}

const NPC_VERTEX_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.96,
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

type NpcValueRegion = "shirtTorso" | "collar" | "pantsCuff" | "hair" | "shoeSole";

function tagValueRegion(
  geometry: THREE.BufferGeometry,
  region: NpcValueRegion,
  axisStart?: Vec3Tuple,
  axisEnd?: Vec3Tuple,
): THREE.BufferGeometry {
  geometry.userData.npcValueRegion = region;
  if (axisStart && axisEnd) geometry.userData.npcValueAxis = { start: axisStart, end: axisEnd };
  return geometry;
}

/** Broad deterministic occlusion/underside values inside the existing vertex colors. */
function valueMultiplier(
  region: NpcValueRegion | undefined,
  x: number,
  y: number,
  z: number,
  bounds: THREE.Box3,
  axis?: { start: Vec3Tuple; end: Vec3Tuple },
): number {
  if (!region) return 1;
  const height = Math.max(1e-6, bounds.max.y - bounds.min.y);
  if (region === "shirtTorso") return y - bounds.min.y < height * 0.18 ? 0.9 : 1;
  if (region === "collar") return y - bounds.min.y < height * 0.45 ? 0.9 : 1;
  if (region === "shoeSole") return y - bounds.min.y < height * 0.3 ? 0.74 : 1;
  if (region === "hair") {
    const centerZ = (bounds.min.z + bounds.max.z) * 0.5;
    return z < centerZ || y - bounds.min.y < height * 0.35 ? 0.84 : 1;
  }
  if (region === "pantsCuff" && axis) {
    const ax = axis.end[0] - axis.start[0];
    const ay = axis.end[1] - axis.start[1];
    const az = axis.end[2] - axis.start[2];
    const lengthSq = ax * ax + ay * ay + az * az;
    if (lengthSq <= 1e-8) return 1;
    const t = ((x - axis.start[0]) * ax + (y - axis.start[1]) * ay + (z - axis.start[2]) * az) / lengthSq;
    const centerX = axis.start[0] + ax * t;
    const inwardSign = centerX >= 0 ? -1 : 1;
    const inwardness = (x - centerX) * inwardSign;
    return t > 0.82 && inwardness > 0.006 ? 0.88 : 1;
  }
  return 1;
}

function colorGeometry(geometry: THREE.BufferGeometry, hex: number): void {
  const position = geometry.getAttribute("position");
  const [r, g, b] = colorRGB(hex);
  const colors = new Float32Array(position.count * 3);
  const region = geometry.userData.npcValueRegion as NpcValueRegion | undefined;
  const axis = geometry.userData.npcValueAxis as { start: Vec3Tuple; end: Vec3Tuple } | undefined;
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox ?? new THREE.Box3();
  for (let i = 0; i < position.count; i += 1) {
    const multiplier = valueMultiplier(region, position.getX(i), position.getY(i), position.getZ(i), bounds, axis);
    colors[i * 3] = r * multiplier;
    colors[i * 3 + 1] = g * multiplier;
    colors[i * 3 + 2] = b * multiplier;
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
  role: NpcDressRole = NPC_DRESS_ROLE.other,
): THREE.BufferGeometry {
  const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
  matrix.setPosition(x, y, z);
  geometry.applyMatrix4(matrix);
  colorGeometry(geometry, hex);
  return tagPartRole(geometry, role);
}

function box(width: number, height: number, depth: number): THREE.BoxGeometry {
  return new THREE.BoxGeometry(width, height, depth);
}

function scaled<T extends THREE.BufferGeometry>(geometry: T, x: number, y: number, z: number): T {
  geometry.scale(x, y, z);
  return geometry;
}

function headGeometry(detail: boolean): THREE.BufferGeometry {
  if (!detail) return scaled(new THREE.SphereGeometry(0.145, 4, 3), 0.9, 1, 0.85);
  return scaled(new THREE.SphereGeometry(0.145, 5, 4), 0.9, 1, 0.85);
}

function hairCapGeometry(detail: boolean): THREE.BufferGeometry {
  const segments = detail ? 5 : 4;
  return scaled(new THREE.SphereGeometry(0.152, segments, 2, 0, Math.PI * 2, 0, Math.PI * 0.36), 0.9, 1, 0.85);
}

function capCrownGeometry(): THREE.BufferGeometry {
  return scaled(new THREE.SphereGeometry(0.158, 4, 2, 0, Math.PI * 2, 0, Math.PI * 0.36), 0.92, 0.82, 0.88);
}

function capBrimGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const frontT = position.getZ(i) + 0.5;
    position.setX(i, position.getX(i) * (0.2 - frontT * 0.05));
    position.setY(i, position.getY(i) * 0.03);
    position.setZ(i, position.getZ(i) * 0.11);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Open low-poly prism: the same side-triangle cost as a box at six sides,
 * but without the hard rectangular silhouette that reads as a Minecraft limb. */
function taperedPrism(
  bottomWidth: number,
  topWidth: number,
  height: number,
  bottomDepth: number,
  topDepth: number,
  radialSegments = 6,
  thetaStart = 0,
): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(0.5, 0.5, height, radialSegments, 1, true, thetaStart);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const t = position.getY(i) / height + 0.5;
    position.setX(i, position.getX(i) * (bottomWidth + (topWidth - bottomWidth) * t));
    position.setZ(i, position.getZ(i) * (bottomDepth + (topDepth - bottomDepth) * t));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function shoeGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const toeT = position.getZ(i) + 0.5;
    position.setX(i, position.getX(i) * (0.13 + toeT * 0.045));
    position.setY(i, position.getY(i) * 0.08);
    position.setZ(i, position.getZ(i) * 0.29);
  }
  geometry.computeVertexNormals();
  return geometry;
}

type Vec3Tuple = readonly [number, number, number];

function orientGeometryAlongSegment(geometry: THREE.BufferGeometry, start: Vec3Tuple, end: Vec3Tuple): void {
  const direction = new THREE.Vector3(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  const length = direction.length();
  if (length <= 1e-6) return;
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  const matrix = new THREE.Matrix4().makeRotationFromQuaternion(quaternion);
  matrix.setPosition((start[0] + end[0]) * 0.5, (start[1] + end[1]) * 0.5, (start[2] + end[2]) * 0.5);
  geometry.applyMatrix4(matrix);
}

function segmentPart(
  widthAtStart: number,
  widthAtEnd: number,
  depthAtStart: number,
  depthAtEnd: number,
  start: Vec3Tuple,
  end: Vec3Tuple,
  hex: number,
  radialSegments = 6,
  role: NpcDressRole = NPC_DRESS_ROLE.other,
  valueRegion?: NpcValueRegion,
): THREE.BufferGeometry {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  const geometry = taperedPrism(widthAtStart, widthAtEnd, length, depthAtStart, depthAtEnd, radialSegments);
  if (valueRegion) tagValueRegion(geometry, valueRegion, start, end);
  orientGeometryAlongSegment(geometry, start, end);
  colorGeometry(geometry, hex);
  return tagPartRole(geometry, role);
}

function addHeadParts(
  parts: THREE.BufferGeometry[],
  palette: HumanPalette & { variant?: number },
  options: HumanBuildOptions,
  centerY: number,
  centerZ = 0,
  ry = 0,
): void {
  const paint = (hex: number) => options.overrideColor ?? hex;
  const push = (geometry: THREE.BufferGeometry, hex: number, x: number, y: number, z: number, rx = 0, partRy = ry, rz = 0, role: NpcDressRole = NPC_DRESS_ROLE.other) => {
    parts.push(part(geometry, paint(hex), x, y, z, rx, partRy, rz, role));
  };
  const variant = palette.variant ?? 0;
  const wearsCap = variant % 4 === 1;
  push(headGeometry(options.detail), palette.skin, 0, centerY, centerZ, 0, ry, 0, NPC_DRESS_ROLE.headSkin);
  // At silhouette range the scalp/hat color separation is intentionally
  // absent; one ellipsoid cranium keeps the distant shape honest without
  // spending the detail budget on unreadable accessories.
  if (!options.detail) return;
  if (wearsCap) {
    push(capCrownGeometry(), palette.accent, 0, centerY + 0.008, centerZ - 0.003, 0, ry, 0, NPC_DRESS_ROLE.accent);
    push(capBrimGeometry(), palette.accent, 0, centerY + 0.035, centerZ + 0.095, -0.05, ry, 0, NPC_DRESS_ROLE.accent);
    push(tagValueRegion(taperedPrism(0.16, 0.19, 0.1, 0.035, 0.048, 5), "hair"), palette.hair, 0, centerY - 0.025, centerZ - 0.112, 0, ry, 0, NPC_DRESS_ROLE.hair);
  } else {
    const longHair = variant % 3 === 0;
    push(tagValueRegion(hairCapGeometry(options.detail), "hair"), palette.hair, 0, centerY, centerZ - 0.004, 0, ry, 0, NPC_DRESS_ROLE.hair);
    push(
      tagValueRegion(taperedPrism(0.16, 0.21, longHair ? 0.22 : 0.16, 0.035, 0.048, 5), "hair"),
      palette.hair,
      0,
      centerY - (longHair ? 0.05 : 0.02),
      centerZ - 0.112,
      0,
      ry,
      0,
      NPC_DRESS_ROLE.hair,
    );
  }
  push(new THREE.PlaneGeometry(0.021, 0.017), 0x1c1712, -0.045, centerY + 0.004, centerZ + 0.119);
  push(new THREE.PlaneGeometry(0.021, 0.017), 0x1c1712, 0.045, centerY + 0.004, centerZ + 0.119);
}

function humanPose(npc: NpcState): HumanPose {
  if (npc.activity === "sitting") return "sitting";
  if (npc.kind === "jogger") return "jogging";
  if (npc.kind === "walker") return "walking";
  return "standing";
}

function poseIndex(pose: HumanPose): number {
  if (pose === "walking") return 1;
  if (pose === "jogging") return 2;
  if (pose === "sitting") return 3;
  return 0;
}

function strideActive(npc: NpcState): boolean {
  const pose = humanPose(npc);
  if (pose !== "walking" && pose !== "jogging") return false;
  return npc.activity === "walking" || npc.activity === "jogging" || npc.activity === "wandering";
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
  return { ...base, variant };
}

function addStandingParts(
  parts: THREE.BufferGeometry[],
  palette: HumanPalette & { variant?: number },
  pose: HumanPose,
  options: HumanBuildOptions,
): void {
  const paint = (hex: number) => options.overrideColor ?? hex;
  const moving = pose === "walking" || pose === "jogging";
  const cycle = moving ? (((options.gaitFrame % GAIT_FRAME_COUNT) + GAIT_FRAME_COUNT) % GAIT_FRAME_COUNT) / GAIT_FRAME_COUNT : 0;
  const strideWave = moving ? Math.cos(cycle * TAU) : 0;
  const liftWave = moving ? Math.sin(cycle * TAU) : 0;
  const stride = (pose === "jogging" ? 0.15 : pose === "walking" ? 0.095 : 0) * strideWave;
  const armStride = stride * 0.85;
  const lift = pose === "jogging" ? 0.045 : pose === "walking" ? 0.025 : 0;
  const leftFootLift = Math.max(0, -liftWave) * lift;
  const rightFootLift = Math.max(0, liftWave) * lift;
  const torsoTwist = moving ? liftWave * (pose === "jogging" ? 0.055 : 0.038) : 0;
  const add = (
    geometry: THREE.BufferGeometry,
    hex: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    role: NpcDressRole = NPC_DRESS_ROLE.other,
  ) => {
    parts.push(part(geometry, paint(hex), x, y, z, rx, ry, rz, role));
  };
  const addSegment = (
    widthAtStart: number,
    widthAtEnd: number,
    start: Vec3Tuple,
    end: Vec3Tuple,
    hex: number,
    radialSegments = 6,
    role: NpcDressRole = NPC_DRESS_ROLE.other,
    depthScale = 1,
    valueRegion?: NpcValueRegion,
  ) => {
    parts.push(segmentPart(widthAtStart, widthAtEnd, widthAtStart * depthScale, widthAtEnd * depthScale, start, end, paint(hex), radialSegments, role, valueRegion));
  };

  const leg = (side: -1 | 1, footZ: number, footLift: number, segmented: boolean): void => {
    const hip: Vec3Tuple = [side * 0.105, 0.94, 0];
    const ankle: Vec3Tuple = [side * 0.112, segmented ? 0.125 + footLift : 0.045, footZ];
    if (!segmented) {
      addSegment(0.15, 0.115, hip, ankle, palette.pants, 6, NPC_DRESS_ROLE.other, 0.88);
      return;
    }
    const kneeY = 0.52 + footLift * 0.35;
    const downT = (hip[1] - kneeY) / Math.max(0.001, hip[1] - ankle[1]);
    const knee: Vec3Tuple = [
      side * 0.108,
      kneeY,
      footZ * downT + 0.032 + footLift * 0.25,
    ];
    addSegment(0.155, 0.125, hip, knee, palette.pants, 6, NPC_DRESS_ROLE.other, 0.88);
    addSegment(0.12, 0.09, knee, ankle, palette.pants, 6, NPC_DRESS_ROLE.other, 0.88, "pantsCuff");
    add(tagValueRegion(shoeGeometry(), "shoeSole"), palette.shoes, side * 0.112, 0.045 + footLift, 0.055 + footZ, footLift > 0.002 ? 0.13 : 0, side * 0.04);
  };

  if (options.detail) {
    leg(-1, stride, leftFootLift, true);
    leg(1, -stride, rightFootLift, true);
    add(taperedPrism(0.31, 0.35, 0.25, 0.18, 0.21), palette.pants, 0, 0.825, 0, 0, -torsoTwist * 0.45);
    add(tagValueRegion(taperedPrism(0.34, 0.42, 0.56, 0.231, 0.254, 6, Math.PI / 6), "shirtTorso"), palette.shirt, 0, 1.19, 0, 0, torsoTwist, 0, NPC_DRESS_ROLE.shirt);
    add(new THREE.PlaneGeometry(0.018, 0.07), palette.accent, 0, 1.39, 0.111, 0, torsoTwist);
    add(tagValueRegion(taperedPrism(0.14, 0.17, 0.04, 0.11, 0.13), "collar"), palette.accent, 0, 1.455, 0, 0, torsoTwist);
    addSegment(0.105, 0.095, [0, 1.455, 0], [0, 1.585, 0], palette.skin, 6, NPC_DRESS_ROLE.neckSkin);

    const arm = (side: -1 | 1, swing: number): void => {
      const shoulder: Vec3Tuple = [side * 0.215, 1.415, 0];
      const elbow: Vec3Tuple = [side * 0.255, 1.165, swing * 0.58 - 0.012];
      const wrist: Vec3Tuple = [side * 0.225, 0.955, swing * 1.04 - 0.018];
      const handDirection = new THREE.Vector3(-side * 0.01, -0.07, swing * 0.04 + 0.013).normalize().multiplyScalar(0.15);
      const fingertip: Vec3Tuple = [wrist[0] + handDirection.x, wrist[1] + handDirection.y, wrist[2] + handDirection.z];
      addSegment(0.11, 0.092, shoulder, elbow, palette.shirt, 6, NPC_DRESS_ROLE.shirt, 0.9);
      addSegment(0.085, 0.067, elbow, wrist, palette.skin, 6, NPC_DRESS_ROLE.forearmSkin, 0.8);
      addSegment(0.068, 0.058, wrist, fingertip, palette.skin, 5, NPC_DRESS_ROLE.handSkin, 0.5);
    };
    arm(-1, -armStride);
    arm(1, armStride);
    addHeadParts(parts, palette, options, 1.71, 0, torsoTwist * 0.35);
    return;
  }

  leg(-1, stride, 0, false);
  leg(1, -stride, 0, false);
  add(taperedPrism(0.32, 0.36, 0.24, 0.18, 0.21), palette.pants, 0, 0.82, 0);
  add(tagValueRegion(taperedPrism(0.35, 0.43, 0.58, 0.231, 0.254, 6, Math.PI / 6), "shirtTorso"), palette.shirt, 0, 1.18, 0);
  addSegment(0.12, 0.09, [-0.215, 1.4, 0], [-0.23, 0.93, -armStride], palette.shirt, 6, NPC_DRESS_ROLE.other, 0.9);
  addSegment(0.12, 0.09, [0.215, 1.4, 0], [0.23, 0.93, armStride], palette.shirt, 6, NPC_DRESS_ROLE.other, 0.9);
  addHeadParts(parts, palette, options, 1.7);
}

function addSittingParts(
  parts: THREE.BufferGeometry[],
  palette: HumanPalette & { variant?: number },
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
    role: NpcDressRole = NPC_DRESS_ROLE.other,
  ) => {
    parts.push(part(geometry, paint(hex), x, y, z, rx, ry, rz, role));
  };
  const addSegment = (
    widthAtStart: number,
    widthAtEnd: number,
    start: Vec3Tuple,
    end: Vec3Tuple,
    hex: number,
    radialSegments = 6,
    role: NpcDressRole = NPC_DRESS_ROLE.other,
    depthScale = 1,
    valueRegion?: NpcValueRegion,
  ) => {
    parts.push(segmentPart(widthAtStart, widthAtEnd, widthAtStart * depthScale, widthAtEnd * depthScale, start, end, paint(hex), radialSegments, role, valueRegion));
  };

  if (!options.detail) {
    add(box(0.15, 0.12, 0.52), palette.pants, -0.14, 0.075, 0.55);
    add(box(0.15, 0.12, 0.52), palette.pants, 0.14, 0.075, 0.55);
    add(box(0.16, 0.15, 0.44), palette.pants, -0.12, 0.16, 0.25);
    add(box(0.16, 0.15, 0.44), palette.pants, 0.12, 0.16, 0.25);
    add(box(0.42, 0.2, 0.24), palette.pants, 0, 0.22, 0);
    add(tagValueRegion(taperedPrism(0.4, 0.44, 0.56, 0.254, 0.277, 6, Math.PI / 6), "shirtTorso"), palette.shirt, 0, 0.59, 0);
    add(box(0.11, 0.42, 0.16), palette.shirt, -0.23, 0.53, 0.08, -0.12, 0, 0.04);
    add(box(0.11, 0.42, 0.16), palette.shirt, 0.23, 0.53, 0.08, -0.12, 0, -0.04);
    addHeadParts(parts, palette, options, 1.09);
    return;
  }

  // Ground sitting, not a chair pose: the pelvis is just above the terrain,
  // both legs extend forward along the grass with a small outward separation,
  // and the hands fall toward the shins instead of armrests.
  const seatedLeg = (side: -1 | 1): void => {
    const hip: Vec3Tuple = [side * 0.105, 0.22, 0.02];
    const knee: Vec3Tuple = [side * 0.14, 0.16, 0.36];
    const ankle: Vec3Tuple = [side * 0.16, 0.075, 0.68];
    addSegment(0.15, 0.125, hip, knee, palette.pants, 6, NPC_DRESS_ROLE.other, 0.88);
    addSegment(0.12, 0.09, knee, ankle, palette.pants, 6, NPC_DRESS_ROLE.other, 0.88, "pantsCuff");
    add(tagValueRegion(shoeGeometry(), "shoeSole"), palette.shoes, side * 0.16, 0.045, 0.75, 0.02, side * 0.035);
  };
  seatedLeg(-1);
  seatedLeg(1);
  add(taperedPrism(0.32, 0.36, 0.24, 0.18, 0.21), palette.pants, 0, 0.22, 0);
  add(tagValueRegion(taperedPrism(0.34, 0.42, 0.55, 0.231, 0.254, 6, Math.PI / 6), "shirtTorso"), palette.shirt, 0, 0.59, 0, 0, 0, 0, NPC_DRESS_ROLE.shirt);
  add(new THREE.PlaneGeometry(0.018, 0.07), palette.accent, 0, 0.775, 0.111);
  add(tagValueRegion(taperedPrism(0.14, 0.17, 0.04, 0.11, 0.13), "collar"), palette.accent, 0, 0.84, 0.005);
  addSegment(0.105, 0.095, [0, 0.84, 0], [0, 0.96, 0], palette.skin, 6, NPC_DRESS_ROLE.neckSkin);

  const seatedArm = (side: -1 | 1): void => {
    const shoulder: Vec3Tuple = [side * 0.215, 0.79, 0.01];
    const elbow: Vec3Tuple = [side * 0.255, 0.55, 0.1];
    const wrist: Vec3Tuple = [side * 0.205, 0.27, 0.3];
    const fingertip: Vec3Tuple = [side * 0.19, 0.2, 0.43];
    addSegment(0.11, 0.092, shoulder, elbow, palette.shirt, 6, NPC_DRESS_ROLE.shirt, 0.9);
    addSegment(0.087, 0.07, elbow, wrist, palette.skin, 6, NPC_DRESS_ROLE.forearmSkin, 0.8);
    addSegment(0.07, 0.06, wrist, fingertip, palette.skin, 5, NPC_DRESS_ROLE.handSkin, 0.5);
  };
  seatedArm(-1);
  seatedArm(1);
  addHeadParts(parts, palette, options, 1.09);
}

function buildHumanGeometry(pose: HumanPose, palette: HumanPalette, options: HumanBuildOptions): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (pose === "sitting") addSittingParts(parts, palette, options);
  else addStandingParts(parts, palette, pose, options);

  const merged = mergeStaticGeometries(parts, true);
  if (options.detail) {
    const drafts: { start: number; count: number; role: NpcDressRole }[] = [];
    let cursor = 0;
    for (const piece of parts) {
      const count = piece.index ? piece.index.count : piece.getAttribute("position").count;
      const role = (piece.userData.npcDressRole ?? NPC_DRESS_ROLE.other) as NpcDressRole;
      const previous = drafts[drafts.length - 1];
      if (previous && previous.role === role && previous.start + previous.count === cursor) previous.count += count;
      else drafts.push({ start: cursor, count, role });
      cursor += count;
    }
    const spanStarts = new Uint32Array(drafts.length);
    const spanCounts = new Uint32Array(drafts.length);
    const spanRoles = new Uint8Array(drafts.length);
    drafts.forEach((span, index) => {
      spanStarts[index] = span.start;
      spanCounts[index] = span.count;
      spanRoles[index] = span.role;
    });
    merged.userData.npcDress = {
      spanStarts,
      spanCounts,
      spanRoles,
      canonicalShirt: palette.shirt,
      canonicalSkin: palette.skin,
    } satisfies NpcDressMetadata;
    applyNpcDressToGeometry(merged, npcDressSeason);
  }
  for (const piece of parts) piece.dispose();
  return merged;
}

function applyNpcDressToGeometry(geometry: THREE.BufferGeometry, season: Season): void {
  const metadata = geometry.userData.npcDress as NpcDressMetadata | undefined;
  const color = geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
  if (!metadata || !color) return;
  const hex = season === "winter" ? metadata.canonicalShirt : metadata.canonicalSkin;
  const [r, g, b] = colorRGB(hex);
  for (let span = 0; span < metadata.spanRoles.length; span += 1) {
    if (metadata.spanRoles[span] !== NPC_DRESS_ROLE.forearmSkin) continue;
    const start = metadata.spanStarts[span]!;
    const end = start + metadata.spanCounts[span]!;
    for (let vertex = start; vertex < end; vertex += 1) color.setXYZ(vertex, r, g, b);
  }
  color.needsUpdate = true;
}

/** Rare event-driven seasonal dress update for all cached detailed NPC humans.
 * Warm seasons are the canonical construction colors; winter recolors only the
 * semantically tagged forearm pieces to the existing shirt color in place. */
export function setNpcDressSeason(season: Season): void {
  if (season === npcDressSeason) return;
  npcDressSeason = season;
  for (const geometry of npcDetailGeometryCache.values()) applyNpcDressToGeometry(geometry, season);
}

function detailGeometry(npc: NpcState, frame: number): THREE.BufferGeometry {
  const pose = humanPose(npc);
  const variant = hashForId(npc.id) % HUMAN_VARIANTS.length;
  const moving = pose === "walking" || pose === "jogging";
  const resolvedFrame = moving ? frame : 0;
  const key =
    (poseIndex(pose) * HUMAN_VARIANTS.length + variant) * GAIT_FRAME_COUNT +
    resolvedFrame;
  const existing = npcDetailGeometryCache.get(key);
  if (existing) return existing;
  const palette = humanPalette(npc);
  const geometry = buildHumanGeometry(pose, palette, { detail: true, gaitFrame: resolvedFrame });
  geometry.userData.sharedNpcAsset = true;
  npcDetailGeometryCache.set(key, geometry);
  return geometry;
}

function silhouetteGeometry(npc: NpcState): THREE.BufferGeometry {
  const palette = humanPalette(npc);
  const pose = humanPose(npc);
  const color = mutedSilhouetteColor(palette.shirt);
  return cachedGeometry(`human-silhouette:${pose}:${color}`, () =>
    buildHumanGeometry(pose, palette, { detail: false, gaitFrame: 0, overrideColor: color }),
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

function attachSilhouette(group: THREE.Group, npc: NpcState): THREE.Mesh {
  const mesh = silhouette(npc);
  group.add(mesh);
  return mesh;
}

export interface NpcVisualAssetStats {
  detailGeometries: number;
  silhouetteGeometries: number;
  strideFrames: number;
  estimatedAttributeBytes: number;
  dressMetadataBytes: number;
}

function estimatedGeometryAttributeBytes(geometry: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const name of ["position", "normal", "color"]) {
    const attribute = geometry.getAttribute(name);
    if (attribute) bytes += attribute.count * attribute.itemSize * 4;
  }
  return bytes;
}

function estimatedDressMetadataBytes(geometry: THREE.BufferGeometry): number {
  const metadata = geometry.userData.npcDress as NpcDressMetadata | undefined;
  if (!metadata) return 0;
  // Backing stores plus a conservative small-object allowance for the three
  // typed-array views and metadata record. This is CPU-side metadata only; it
  // is not a GPU vertex attribute and is not included in estimatedAttributeBytes.
  return metadata.spanStarts.byteLength + metadata.spanCounts.byteLength + metadata.spanRoles.byteLength + 256;
}

export function npcVisualAssetStats(): NpcVisualAssetStats {
  let estimatedAttributeBytes = 0;
  let dressMetadataBytes = 0;
  for (const geometry of npcDetailGeometryCache.values()) {
    estimatedAttributeBytes += estimatedGeometryAttributeBytes(geometry);
    dressMetadataBytes += estimatedDressMetadataBytes(geometry);
  }
  for (const geometry of npcSilhouetteGeometryCache.values()) estimatedAttributeBytes += estimatedGeometryAttributeBytes(geometry);
  return {
    detailGeometries: npcDetailGeometryCache.size,
    silhouetteGeometries: npcSilhouetteGeometryCache.size,
    strideFrames: GAIT_FRAME_COUNT,
    estimatedAttributeBytes,
    dressMetadataBytes,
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
  }
  let silhouetteMesh: THREE.Mesh | null = null;
  if (npc.kind !== "shuttle") {
    detailMesh = humanMesh(npc);
    detail.add(detailMesh);
    silhouetteMesh = attachSilhouette(group, npc);
  }
  npcVisualStates.set(group, {
    detailMesh,
    detailRoot: detail,
    silhouetteMesh,
    visualHeading: Number.NaN,
    lastElapsed: Number.NaN,
  });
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
    visual = { detailMesh: null, detailRoot: null, silhouetteMesh: null, visualHeading: Number.NaN, lastElapsed: Number.NaN };
    npcVisualStates.set(group, visual);
  }

  group.position.set(npc.x, groundY, npc.z);
  const lod = npcVisualLod(npc.kind, cameraDistance, visual.lod);
  visual.lod = lod;
  group.visible = lod !== "hidden";
  const detail = visual.detailRoot;
  const far = visual.silhouetteMesh;
  if (detail) detail.visible = lod === "detail";
  if (far) far.visible = lod === "silhouette";

  if (lod === "hidden") {
    // Hidden pedestrians have no visible gait or turning continuity to solve.
    // Keep the object transform coherent and skip the pose work entirely; when
    // the LOD becomes visible again the ordinary smoothed pose resumes.
    visual.visualHeading = npc.heading;
    visual.lastElapsed = elapsedSeconds;
    group.rotation.y = npc.heading;
    return;
  }

  const rawDt = Number.isFinite(visual.lastElapsed) ? elapsedSeconds - visual.lastElapsed : 0;
  const dt = clamp(rawDt, 0, 0.08);
  visual.lastElapsed = elapsedSeconds;
  let turnResidual = 0;
  if (npc.kind === "shuttle") {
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

  group.scale.y = 1;
  group.rotation.x = lean;
  group.rotation.z = clamp(turnResidual * 0.08, -0.04, 0.04) + sway;
}
