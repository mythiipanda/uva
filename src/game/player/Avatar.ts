import * as THREE from "three";
import type { PlayerCustomization, PlayerTransform } from "@/types/game";
import { shortestAngle } from "./movement";

export type AvatarAnimation = PlayerTransform["animation"];

export interface AvatarCustomization {
  skinTone?: string;
  shirtColor?: string;
  pantsColor?: string;
  hat?: PlayerCustomization["hat"];
  accentColor?: string;
}

export interface AvatarLocomotion {
  speed?: number;
  vx?: number;
  vz?: number;
  vy?: number;
  grounded?: boolean;
  slopeGrade?: number;
  landingRecovery?: number;
}

export interface AvatarHandle {
  readonly group: THREE.Group;
  update(dt: number, transform: PlayerTransform, facingYaw?: number, locomotion?: AvatarLocomotion): void;
  setFirstPerson(firstPerson: boolean): void;
  setProofHidden(hidden: boolean): void;
  dispose(): void;
}

interface PoseChannels {
  legSwing: number;
  armSwing: number;
  legLift: number;
  armRaise: number;
  armSpread: number;
  lean: number;
  bob: number;
  sit: number;
  breathe: number;
}

const POSE_TARGETS: Record<AvatarAnimation, PoseChannels> = {
  idle: { legSwing: 0, armSwing: 0.08, legLift: 0, armRaise: 0, armSpread: 0.04, lean: 0, bob: 0, sit: 0, breathe: 1 },
  walk: { legSwing: 0.62, armSwing: 0.42, legLift: 0, armRaise: 0, armSpread: 0.06, lean: 0.06, bob: 1, sit: 0, breathe: 0 },
  run: { legSwing: 0.95, armSwing: 0.68, legLift: 0.12, armRaise: 0, armSpread: 0.1, lean: 0.18, bob: 1.35, sit: 0, breathe: 0 },
  jump: { legSwing: 0, armSwing: 0, legLift: 0.75, armRaise: 0.85, armSpread: 0.3, lean: 0.12, bob: 0, sit: 0, breathe: 0 },
  wave: { legSwing: 0, armSwing: 0.08, legLift: 0, armRaise: 0, armSpread: 0.1, lean: 0, bob: 0, sit: 0, breathe: 1 },
};

const HIP_HEIGHT = 0.86;
const BLEND_RATE = 11;

interface LoftRing {
  y: number;
  rx: number;
  rz: number;
  x?: number;
  z?: number;
  /** Optional asymmetric depth scale for the avatar's front (negative local Z)
   * and back (positive local Z). The small amount of directed asymmetry is what
   * lets calf, chest, cranium, and jaw forms read anatomically rather than as
   * repeated circular rope sections, while remaining deterministic and indexed. */
  frontScale?: number;
  backScale?: number;
}

/** Low-ring elliptical loft used for clothed body volumes. The ring counts are
 * deliberate: enough silhouette continuity to avoid block limbs, few enough
 * triangles for several local/remote avatars. */
function createLoftGeometry(rings: readonly LoftRing[], radialSegments: number, capEnds = true): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const ring of rings) {
    for (let i = 0; i < radialSegments; i += 1) {
      const angle = (i / radialSegments) * Math.PI * 2;
      const depthDirection = Math.sin(angle);
      const depthScale = depthDirection < 0 ? ring.frontScale ?? 1 : ring.backScale ?? 1;
      positions.push(
        (ring.x ?? 0) + Math.cos(angle) * ring.rx,
        ring.y,
        (ring.z ?? 0) + depthDirection * ring.rz * depthScale,
      );
    }
  }
  for (let ringIndex = 0; ringIndex < rings.length - 1; ringIndex += 1) {
    const lower = ringIndex * radialSegments;
    const upper = (ringIndex + 1) * radialSegments;
    for (let i = 0; i < radialSegments; i += 1) {
      const next = (i + 1) % radialSegments;
      const a = lower + i;
      const b = lower + next;
      const c = upper + i;
      const d = upper + next;
      indices.push(a, d, b, a, c, d);
    }
  }
  if (capEnds) {
    const bottomCenter = positions.length / 3;
    const bottom = rings[0]!;
    positions.push(bottom.x ?? 0, bottom.y, bottom.z ?? 0);
    const topCenter = positions.length / 3;
    const top = rings[rings.length - 1]!;
    positions.push(top.x ?? 0, top.y, top.z ?? 0);
    const topStart = (rings.length - 1) * radialSegments;
    for (let i = 0; i < radialSegments; i += 1) {
      const next = (i + 1) % radialSegments;
      indices.push(bottomCenter, i, next);
      indices.push(topCenter, topStart + next, topStart + i);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Deterministic broad value shading encoded as normalized grayscale vertex
 * colors. This deliberately uses byte colors rather than floats: the whole
 * avatar's added vertex-color memory stays far below the construction budget. */
function softRamp(value: number, start: number, end: number): number {
  const t = THREE.MathUtils.clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

function applyVertexShading<T extends THREE.BufferGeometry>(
  geometry: T,
  shadeAt: number | ((x: number, y: number, z: number) => number) = 1,
): T {
  const positions = geometry.attributes.position!;
  const colors = new Uint8Array(positions.count * 3);
  for (let i = 0; i < positions.count; i += 1) {
    const shade = typeof shadeAt === "number"
      ? shadeAt
      : shadeAt(positions.getX(i), positions.getY(i), positions.getZ(i));
    const value = Math.round(THREE.MathUtils.clamp(shade, 0, 1) * 255);
    colors[i * 3] = value;
    colors[i * 3 + 1] = value;
    colors[i * 3 + 2] = value;
  }
  geometry.setAttribute("color", new THREE.Uint8BufferAttribute(colors, 3, true));
  return geometry;
}

interface ShoeSection {
  z: number;
  halfWidth: number;
  soleY: number;
  topY: number;
}

/** Closed shoe last lofted along the foot. Each section is a six-point rounded
 * last cross-section: a flat sole, softly broken sidewalls, and a narrower
 * instep/top. Multiple lengthwise sections give heel, ankle, instep, ball, and
 * toe taper instead of a rectangular shoe box. */
function createShoeGeometry(sections: readonly ShoeSection[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const perimeter = 6;
  for (const section of sections) {
    const height = section.topY - section.soleY;
    const w = section.halfWidth;
    const sole = section.soleY;
    positions.push(
      -w, sole, section.z,
      w, sole, section.z,
      w * 0.96, sole + height * 0.28, section.z,
      w * 0.68, sole + height * 0.82, section.z,
      -w * 0.68, sole + height * 0.82, section.z,
      -w * 0.96, sole + height * 0.28, section.z,
    );
  }
  for (let sectionIndex = 0; sectionIndex < sections.length - 1; sectionIndex += 1) {
    const lower = sectionIndex * perimeter;
    const upper = (sectionIndex + 1) * perimeter;
    for (let i = 0; i < perimeter; i += 1) {
      const next = (i + 1) % perimeter;
      const a = lower + i;
      const b = lower + next;
      const c = upper + i;
      const d = upper + next;
      indices.push(a, d, b, a, c, d);
    }
  }
  const addCap = (sectionIndex: number, reverse: boolean) => {
    const centerIndex = positions.length / 3;
    const section = sections[sectionIndex]!;
    positions.push(0, (section.soleY + section.topY) * 0.5, section.z);
    const base = sectionIndex * perimeter;
    for (let i = 0; i < perimeter; i += 1) {
      const next = (i + 1) % perimeter;
      if (reverse) indices.push(centerIndex, base + next, base + i);
      else indices.push(centerIndex, base + i, base + next);
    }
  };
  addCap(0, false);
  addCap(sections.length - 1, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Five-by-five scalp-following hair sheet. The front row is a shallow curved
 * hairline, the middle rows wrap over the cranium, and the last row narrows to
 * a soft nape point. It remains one deterministic mesh family and avoids the
 * separate helmet/block silhouette while adding no facial detail. */
function createHairCapGeometry(): THREE.BufferGeometry {
  const rows = [
    [[-0.096, 0.315, 0.0], [-0.052, 0.34, -0.025], [0, 0.355, -0.035], [0.052, 0.34, -0.025], [0.096, 0.315, 0.0]],
    [[-0.132, 0.285, 0.055], [-0.085, 0.31, 0.085], [0, 0.318, 0.105], [0.085, 0.31, 0.085], [0.132, 0.285, 0.055]],
    [[-0.14, 0.22, 0.105], [-0.09, 0.235, 0.14], [0, 0.24, 0.155], [0.09, 0.235, 0.14], [0.14, 0.22, 0.105]],
    [[-0.12, 0.12, 0.1], [-0.07, 0.13, 0.135], [0, 0.135, 0.15], [0.07, 0.13, 0.135], [0.12, 0.12, 0.1]],
    [[-0.055, 0.035, 0.075], [-0.025, 0.018, 0.105], [0, 0.0, 0.12], [0.025, 0.018, 0.105], [0.055, 0.035, 0.075]],
  ] as const;
  const positions = rows.flat().flat();
  const indices: number[] = [];
  for (let row = 0; row < rows.length - 1; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const a = row * 5 + column;
      const b = a + 1;
      const c = a + 5;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function strideCycleLength(speed: number): number {
  return Math.min(3.1, Math.max(1.55, 1.55 + Math.max(0, speed) * 0.18));
}

export function strideAngularRate(speed: number): number {
  if (speed <= 0.2) return 0;
  return (speed / strideCycleLength(speed)) * Math.PI * 2;
}

export function createAvatar(customization: AvatarCustomization = {}): AvatarHandle {
  const skin = customization.skinTone ?? "#e0a884";
  const shirt = customization.shirtColor ?? "#e57200";
  const pants = customization.pantsColor ?? "#232d4b";
  const accent = customization.accentColor ?? "#232d4b";
  const hat = customization.hat ?? "none";

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeometry = <T extends THREE.BufferGeometry>(geometry: T): T => {
    if (!geometry.attributes.color) applyVertexShading(geometry, 1);
    geometries.push(geometry);
    return geometry;
  };
  const trackMaterial = <T extends THREE.Material>(material: T): T => {
    materials.push(material);
    return material;
  };

  const skinMat = trackMaterial(new THREE.MeshLambertMaterial({ color: skin, vertexColors: true }));
  const shirtMat = trackMaterial(new THREE.MeshLambertMaterial({ color: shirt, vertexColors: true }));
  const pantsMat = trackMaterial(new THREE.MeshLambertMaterial({ color: pants, vertexColors: true }));
  const accentMat = trackMaterial(new THREE.MeshLambertMaterial({ color: accent, vertexColors: true }));
  const darkMat = trackMaterial(new THREE.MeshLambertMaterial({ color: "#221a14", vertexColors: true }));

  const group = new THREE.Group();
  group.name = "uva-avatar";

  const hips = new THREE.Group();
  hips.name = "avatar-hips";
  hips.position.y = HIP_HEIGHT;
  group.add(hips);

  const legL = new THREE.Group();
  const legR = new THREE.Group();
  legL.name = "avatar-leg-left-joint";
  legR.name = "avatar-leg-right-joint";
  legL.position.set(-0.12, 0, 0);
  legR.position.set(0.12, 0, 0);
  hips.add(legL, legR);

  // Pants are one continuous anatomical leg loft per hip joint. The rings are
  // thigh, mid-thigh, knee, calf belly, ankle, and lower ankle; positive-Z calf
  // mass and negative-Z knee/front asymmetry keep the silhouette human rather
  // than rope-like while the hip-joint animation contract remains unchanged.
  const legGeo = trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.77, rx: 0.043, rz: 0.035, z: 0.006, backScale: 1.04 },
    { y: -0.69, rx: 0.052, rz: 0.043, z: 0.008, backScale: 1.08 },
    { y: -0.53, rx: 0.078, rz: 0.066, z: 0.018, backScale: 1.18, frontScale: 0.9 },
    { y: -0.38, rx: 0.066, rz: 0.057, z: -0.002, backScale: 0.94, frontScale: 1.04 },
    { y: -0.18, rx: 0.089, rz: 0.078, z: -0.004, backScale: 0.98 },
    { y: -0.015, rx: 0.101, rz: 0.087, z: 0, backScale: 1.02 },
  ], 8), (_x, y, z) => 0.9 + 0.1 * softRamp(y, -0.76, -0.03) - 0.035 * softRamp(z, 0.02, 0.09)));
  const shoeGeo = trackGeometry(applyVertexShading(createShoeGeometry([
    { z: 0.112, halfWidth: 0.056, soleY: -0.055, topY: 0.058 },
    { z: 0.045, halfWidth: 0.069, soleY: -0.055, topY: 0.048 },
    { z: -0.035, halfWidth: 0.066, soleY: -0.055, topY: 0.022 },
    { z: -0.105, halfWidth: 0.061, soleY: -0.055, topY: 0.005 },
    { z: -0.166, halfWidth: 0.04, soleY: -0.055, topY: -0.018 },
  ]), (_x, y) => 0.88 + 0.12 * softRamp(y, -0.055, 0.05)));
  for (const [leg, side] of [[legL, "left"], [legR, "right"]] as const) {
    const limb = new THREE.Mesh(legGeo, pantsMat);
    limb.name = `avatar-${side}-pants-leg`;
    leg.add(limb);
    const shoe = new THREE.Mesh(shoeGeo, darkMat);
    shoe.name = `avatar-${side}-shoe`;
    shoe.position.set(0, -0.78, 0);
    leg.add(shoe);
  }

  const torso = new THREE.Group();
  torso.name = "avatar-torso-joint";
  torso.position.y = 0.06;
  hips.add(torso);

  // A seven-ring shirt last: shaped hip hem, pelvis, waist, lower chest, chest,
  // shoulder line, and trapezius/neck transition. The added rings are spent on
  // anatomical continuity rather than accessories; depth scaling differentiates
  // chest/front and upper-back mass without changing joint semantics.
  const torsoGeometry = createLoftGeometry([
    { y: -0.115, rx: 0.183, rz: 0.101, z: 0.005, backScale: 1.04 },
    { y: -0.045, rx: 0.19, rz: 0.106, z: 0.002, backScale: 1.02 },
    { y: 0.085, rx: 0.145, rz: 0.079, z: 0.002, frontScale: 0.96, backScale: 0.98 },
    { y: 0.21, rx: 0.162, rz: 0.086, z: -0.002, frontScale: 1.04, backScale: 0.96 },
    { y: 0.355, rx: 0.185, rz: 0.098, z: -0.005, frontScale: 1.08, backScale: 0.96 },
    { y: 0.49, rx: 0.2, rz: 0.1, z: 0, frontScale: 1.02, backScale: 1.04 },
    { y: 0.565, rx: 0.106, rz: 0.084, z: 0.003, backScale: 1.08 },
  ], 8);
  // Contour only the existing hem-ring vertices: slightly lower at the back and
  // higher at the front. This breaks the single flat trapezoid/pelvis edge while
  // keeping the exact ring count, topology, and shirt color ownership unchanged.
  {
    const positions = torsoGeometry.attributes.position!;
    for (let i = 0; i < 8; i += 1) {
      const z = positions.getZ(i);
      const backness = THREE.MathUtils.clamp((z - 0.004) / 0.1, 0, 1);
      const frontness = THREE.MathUtils.clamp((0.004 - z) / 0.1, 0, 1);
      positions.setY(i, positions.getY(i) - backness * 0.012 + frontness * 0.004);
    }
    torsoGeometry.computeVertexNormals();
  }
  const torsoMesh = new THREE.Mesh(trackGeometry(applyVertexShading(torsoGeometry, (x, y) => 0.91 + 0.09 * softRamp(y, -0.09, 0.52) - 0.025 * softRamp(Math.abs(x), 0.13, 0.22))), shirtMat);
  torsoMesh.name = "avatar-tapered-shirt-torso";
  torso.add(torsoMesh);

  const collar = new THREE.Mesh(trackGeometry(applyVertexShading(createLoftGeometry([
    { y: 0.53, rx: 0.145, rz: 0.098 },
    { y: 0.557, rx: 0.126, rz: 0.087 },
    { y: 0.585, rx: 0.102, rz: 0.076 },
  ], 8, false), (_x, y) => 0.84 + 0.1 * softRamp(y, 0.53, 0.585))), accentMat);
  collar.name = "avatar-accent-collar";
  torso.add(collar);

  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.name = "avatar-arm-left-joint";
  armR.name = "avatar-arm-right-joint";
  armL.position.set(-0.255, 0.5, 0);
  armR.position.set(0.255, 0.5, 0);
  torso.add(armL, armR);

  const sleeveGeo = trackGeometry(applyVertexShading(createLoftGeometry([
    { y: 0.038, rx: 0.024, rz: 0.023, z: 0.002, backScale: 1.02 },
    { y: 0.016, rx: 0.05, rz: 0.049, z: 0.002, backScale: 1.03 },
    { y: -0.035, rx: 0.064, rz: 0.064, z: 0, backScale: 1.04 },
    { y: -0.11, rx: 0.058, rz: 0.056, z: -0.003 },
    { y: -0.18, rx: 0.052, rz: 0.048, z: -0.007, frontScale: 1.03 },
    { y: -0.238, rx: 0.05, rz: 0.042, z: -0.01, backScale: 0.95 },
  ], 8), (_x, y) => 0.9 + 0.1 * softRamp(y, -0.235, 0.035)));
  const handGeo = trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.225, rx: 0.053, rz: 0.043, z: -0.01, backScale: 0.95 },
    { y: -0.305, rx: 0.052, rz: 0.04, z: -0.012, backScale: 1.08 },
    { y: -0.41, rx: 0.039, rz: 0.028, z: -0.018, backScale: 0.92 },
    { y: -0.475, rx: 0.056, rz: 0.022, z: -0.014, frontScale: 0.82, backScale: 0.9 },
    { y: -0.545, rx: 0.043, rz: 0.017, z: -0.006, frontScale: 0.76, backScale: 0.88 },
    { y: -0.59, rx: 0.012, rz: 0.007, z: 0, frontScale: 0.8, backScale: 0.8 },
  ], 8), (_x, y, z) => 0.91 + 0.09 * softRamp(y, -0.58, -0.24) - 0.025 * softRamp(z, 0.0, 0.04)));
  for (const [arm, side] of [[armL, "left"], [armR, "right"]] as const) {
    const sleeve = new THREE.Mesh(sleeveGeo, shirtMat);
    sleeve.name = `avatar-${side}-shirt-sleeve`;
    arm.add(sleeve);
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.name = `avatar-${side}-forearm-hand`;
    arm.add(hand);
  }

  const head = new THREE.Group();
  head.name = "avatar-head-joint";
  head.position.y = 0.62;
  torso.add(head);

  // Cranium, cheek, jaw, neck, and crown rings keep the head recognizably
  // cranial at walking scale. Front depth is mildly compressed while the rear
  // cranium stays round; this is anatomical shaping, not facial feature detail.
  const skull = new THREE.Mesh(trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.085, rx: 0.064, rz: 0.052, z: 0.005, frontScale: 0.86, backScale: 0.95 },
    { y: -0.035, rx: 0.083, rz: 0.069, z: -0.005, frontScale: 0.88, backScale: 0.98 },
    { y: 0.045, rx: 0.104, rz: 0.092, z: -0.012, frontScale: 0.86, backScale: 1.0 },
    { y: 0.13, rx: 0.135, rz: 0.121, z: 0.002, frontScale: 0.9, backScale: 1.06 },
    { y: 0.225, rx: 0.143, rz: 0.128, z: 0.008, frontScale: 0.88, backScale: 1.08 },
    { y: 0.305, rx: 0.115, rz: 0.105, z: 0.01, frontScale: 0.86, backScale: 1.02 },
    { y: 0.36, rx: 0.035, rz: 0.032, z: 0.008, frontScale: 0.9, backScale: 0.95 },
  ], 8), (_x, y, z) => 0.88 + 0.12 * softRamp(y, -0.08, 0.16) - 0.025 * softRamp(z, 0.05, 0.14))), skinMat);
  skull.name = "avatar-ellipsoid-skull";
  head.add(skull);

  const hair = new THREE.Mesh(
    trackGeometry(applyVertexShading(createHairCapGeometry(), (_x, y) => y < 0.13 ? 0.86 : 0.98)),
    darkMat,
  );
  hair.name = "avatar-hair-cap-back";
  head.add(hair);

  const eyeGeo = trackGeometry(new THREE.CircleGeometry(0.018, 4));
  const eyeL = new THREE.Mesh(eyeGeo, darkMat);
  eyeL.name = "avatar-left-eye";
  eyeL.position.set(-0.055, 0.2, -0.126);
  eyeL.rotation.y = Math.PI;
  eyeL.scale.y = 1.3;
  const eyeR = new THREE.Mesh(eyeGeo, darkMat);
  eyeR.name = "avatar-right-eye";
  eyeR.position.set(0.055, 0.2, -0.126);
  eyeR.rotation.y = Math.PI;
  eyeR.scale.y = 1.3;
  head.add(eyeL, eyeR);

  if (hat === "cap") {
    const dome = new THREE.Mesh(
      trackGeometry(applyVertexShading(new THREE.SphereGeometry(0.2, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2), (_x, y) => y < 0.035 ? 0.82 : 1)),
      accentMat,
    );
    dome.name = "avatar-cap-dome";
    dome.scale.set(0.9, 0.74, 0.86);
    dome.position.y = 0.326;
    head.add(dome);
    const brimGeo = trackGeometry(applyVertexShading(new THREE.BoxGeometry(0.27, 0.025, 0.22), (_x, y) => y < 0 ? 0.8 : 1));
    const brimPositions = brimGeo.attributes.position!;
    for (let i = 0; i < brimPositions.count; i += 1) {
      if (brimPositions.getZ(i) < 0) {
        brimPositions.setX(i, brimPositions.getX(i) * 0.72);
        brimPositions.setY(i, brimPositions.getY(i) - 0.006);
      }
    }
    brimGeo.computeVertexNormals();
    const brim = new THREE.Mesh(brimGeo, accentMat);
    brim.name = "avatar-cap-tapered-brim";
    brim.position.set(0, 0.325, -0.22);
    head.add(brim);
  } else if (hat === "beanie") {
    const capMesh = new THREE.Mesh(trackGeometry(applyVertexShading(new THREE.SphereGeometry(0.21, 6, 4), (_x, y) => y < -0.12 ? 0.9 : 1)), pantsMat);
    capMesh.name = "avatar-beanie-crown";
    capMesh.scale.set(1, 0.65, 1);
    capMesh.position.y = 0.32;
    head.add(capMesh);
    const pom = new THREE.Mesh(trackGeometry(new THREE.SphereGeometry(0.07, 4, 3)), accentMat);
    pom.name = "avatar-beanie-pom";
    pom.position.y = 0.46;
    head.add(pom);
  } else if (hat === "cavalier") {
    const brim = new THREE.Mesh(trackGeometry(applyVertexShading(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 6), (_x, y) => y < 0 ? 0.84 : 1)), darkMat);
    brim.name = "avatar-cavalier-brim";
    brim.position.y = 0.33;
    head.add(brim);
    const crown = new THREE.Mesh(trackGeometry(new THREE.CylinderGeometry(0.15, 0.18, 0.17, 5)), darkMat);
    crown.name = "avatar-cavalier-crown";
    crown.position.y = 0.42;
    head.add(crown);
    const plume = new THREE.Mesh(trackGeometry(new THREE.BoxGeometry(0.05, 0.2, 0.14)), accentMat);
    plume.name = "avatar-cavalier-plume";
    plume.position.set(0.14, 0.48, 0.06);
    plume.rotation.z = -0.35;
    head.add(plume);
  }

  group.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = true;
  });

  const goal: PoseChannels = { ...POSE_TARGETS.idle };
  const current: PoseChannels = { ...POSE_TARGETS.idle };
  let stridePhase = 0;
  let clockSeconds = 0;
  let firstPerson = false;
  let proofHidden = false;
  let measuredSpeed = 0;
  let lastX: number | null = null;
  let lastZ: number | null = null;
  let lastMoveX = 0;
  let lastMoveZ = -1;
  let lastFacingYaw: number | null = null;
  let turnLean = 0;
  let gaitActivity = 0;

  const updateVisibility = (): void => {
    group.visible = !proofHidden && !firstPerson;
    head.visible = !firstPerson;
  };

  const applyChannels = (animation: AvatarAnimation): void => {
    const next = POSE_TARGETS[animation] ?? POSE_TARGETS.idle;
    goal.legSwing = next.legSwing;
    goal.armSwing = next.armSwing;
    goal.legLift = next.legLift;
    goal.armRaise = next.armRaise;
    goal.armSpread = next.armSpread;
    goal.lean = next.lean;
    goal.bob = next.bob;
    goal.sit = next.sit;
    goal.breathe = next.breathe;
  };

  return {
    group,

    update(dt: number, transform: PlayerTransform, facingYaw?: number, locomotion?: AvatarLocomotion): void {
      clockSeconds += dt;
      const animation = transform.animation;
      const bodyYaw = facingYaw ?? transform.yaw;
      applyChannels(animation);

      if (dt > 0) {
        if (lastX !== null && lastZ !== null) {
          const dx = transform.x - lastX;
          const dz = transform.z - lastZ;
          const distance = Math.hypot(dx, dz);
          const instantaneous = distance / dt;
          if (instantaneous > 25) {
            measuredSpeed = 0;
          } else {
            measuredSpeed += (instantaneous - measuredSpeed) * Math.min(1, dt * 10);
            if (distance > 1e-5) {
              lastMoveX = dx / distance;
              lastMoveZ = dz / distance;
            }
          }
        }
        lastX = transform.x;
        lastZ = transform.z;
      }

      const speed = Math.max(0, locomotion?.speed ?? measuredSpeed);
      const grounded = locomotion?.grounded ?? animation !== "jump";
      if ((animation === "walk" || animation === "run") && locomotion) {
        const speedScale = 0.62 + 0.38 * Math.min(1, speed / 4.6);
        goal.legSwing *= speedScale;
        goal.armSwing *= speedScale;
        goal.lean += Math.max(-0.06, Math.min(0.1, (locomotion.slopeGrade ?? 0) * 0.12));
      }
      if (animation === "jump" && locomotion) {
        const vertical = locomotion.vy ?? 0;
        const falling = Math.min(1, Math.max(0, -vertical / 10));
        const rising = Math.min(1, Math.max(0, vertical / 8));
        goal.armRaise = 0.35 + falling * 0.45 + rising * 0.1;
        goal.armSpread = 0.18 + falling * 0.5;
        goal.legLift = 0.3 + falling * 0.38 + rising * 0.12;
        goal.lean = 0.08 + falling * 0.03;
      }
      const recovery01 = Math.min(1, Math.max(0, (locomotion?.landingRecovery ?? 0) / 0.34));
      if ((animation === "idle" || animation === "walk" || animation === "run") && recovery01 > 0) {
        goal.sit += recovery01 * 0.38;
        goal.lean += recovery01 * 0.14;
        goal.bob *= 1 - recovery01;
      }

      if (lastFacingYaw === null || dt <= 0) {
        lastFacingYaw = bodyYaw;
      } else {
        const yawRate = shortestAngle(bodyYaw - lastFacingYaw) / dt;
        lastFacingYaw = bodyYaw;
        const targetLean = Math.max(-0.15, Math.min(0.15, yawRate * speed * 0.0035));
        turnLean += (targetLean - turnLean) * Math.min(1, dt * 8);
      }

      const gaiting = (animation === "walk" || animation === "run") && grounded && speed > 0.25;
      gaitActivity += ((gaiting ? 1 : 0) - gaitActivity) * Math.min(1, dt * 10);
      if (gaiting) {
        const forwardX = -Math.sin(bodyYaw);
        const forwardZ = -Math.cos(bodyYaw);
        const moveX = locomotion ? (locomotion.vx ?? 0) : lastMoveX;
        const moveZ = locomotion ? (locomotion.vz ?? 0) : lastMoveZ;
        const forwardness = moveX * forwardX + moveZ * forwardZ;
        const direction = forwardness < -0.15 ? -1 : 1;
        stridePhase += direction * strideAngularRate(speed) * dt;
      }

      const blend = Math.min(1, BLEND_RATE * dt);
      current.legSwing += (goal.legSwing - current.legSwing) * blend;
      current.armSwing += (goal.armSwing - current.armSwing) * blend;
      current.legLift += (goal.legLift - current.legLift) * blend;
      current.armRaise += (goal.armRaise - current.armRaise) * blend;
      current.armSpread += (goal.armSpread - current.armSpread) * blend;
      current.lean += (goal.lean - current.lean) * blend;
      current.bob += (goal.bob - current.bob) * blend;
      current.sit += (goal.sit - current.sit) * blend;
      current.breathe += (goal.breathe - current.breathe) * blend;

      group.position.set(transform.x, transform.y, transform.z);
      group.rotation.y = bodyYaw;

      const stride = Math.sin(stridePhase) * gaitActivity;
      const counterStride = Math.sin(stridePhase + Math.PI) * gaitActivity;
      const wave = Math.sin(clockSeconds * 7);
      const breathe = Math.sin(clockSeconds * 1.6);

      legL.rotation.x = stride * current.legSwing - current.legLift;
      legR.rotation.x = counterStride * current.legSwing - current.legLift * 0.8;
      armL.rotation.x = counterStride * current.armSwing - current.armRaise * 2.4;
      armL.rotation.z = -current.armSpread;
      armR.rotation.x = stride * current.armSwing - (animation === "wave" ? 2.5 : current.armRaise * 2.4);
      armR.rotation.z = animation === "wave" ? -0.5 + wave * 0.45 : current.armSpread;

      hips.rotation.x = 0;
      hips.rotation.z = turnLean * 0.45;
      torso.rotation.x = current.lean;
      torso.rotation.z = turnLean;
      torso.position.y = 0.06 - current.sit * 0.16;
      torso.scale.y = 1 + breathe * 0.015 * current.breathe;
      hips.position.y =
        HIP_HEIGHT +
        Math.abs(Math.cos(stridePhase)) * 0.05 * current.bob * (0.35 + gaitActivity * 0.65) +
        breathe * 0.012 * current.breathe -
        current.sit * 0.08;
      head.rotation.x = -current.lean * 0.7;

      head.visible = !firstPerson;
    },

    setFirstPerson(value: boolean): void {
      firstPerson = value;
      updateVisibility();
    },

    setProofHidden(hidden: boolean): void {
      proofHidden = hidden;
      updateVisibility();
    },

    dispose(): void {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      group.removeFromParent();
    },
  };
}
