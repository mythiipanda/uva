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
      positions.push(
        (ring.x ?? 0) + Math.cos(angle) * ring.rx,
        ring.y,
        (ring.z ?? 0) + Math.sin(angle) * ring.rz,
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

/** Elongated wedge/prism shoe last. It keeps a flat sole, a higher heel/midfoot,
 * and a lower narrowed toe instead of reading as a uniform rectangular block. */
function createShoeGeometry(sections: readonly ShoeSection[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const section of sections) {
    positions.push(
      -section.halfWidth, section.soleY, section.z,
      section.halfWidth, section.soleY, section.z,
      section.halfWidth, section.topY, section.z,
      -section.halfWidth, section.topY, section.z,
    );
  }
  for (let sectionIndex = 0; sectionIndex < sections.length - 1; sectionIndex += 1) {
    const lower = sectionIndex * 4;
    const upper = (sectionIndex + 1) * 4;
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      const a = lower + i;
      const b = lower + next;
      const c = upper + i;
      const d = upper + next;
      indices.push(a, d, b, a, c, d);
    }
  }
  // Shoe uppers narrow relative to the sole using the same section vertices,
  // so the heel/ankle transition reads as a continuous last rather than a box.
  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex += 1) {
    const base = sectionIndex * 4;
    for (const vertexIndex of [base + 2, base + 3]) {
      positions[vertexIndex * 3] = (positions[vertexIndex * 3] ?? 0) * 0.86;
    }
  }
  // End caps are quads split on the diagonal.
  indices.push(0, 1, 2, 0, 2, 3);
  const end = (sections.length - 1) * 4;
  indices.push(end, end + 2, end + 1, end, end + 3, end + 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Twelve-triangle open hair shell over the crown, back of head, and nape.
 * Three columns and four rows are sufficient at walking scale; the shell is
 * anatomy/head ownership rather than a separate accessory mesh family. */
function createHairCapGeometry(): THREE.BufferGeometry {
  const rows = [
    [[-0.096, 0.346, 0.012], [0, 0.356, 0.044], [0.096, 0.346, 0.012]],
    [[-0.138, 0.298, 0.094], [0, 0.309, 0.139], [0.138, 0.298, 0.094]],
    [[-0.126, 0.196, 0.104], [0, 0.205, 0.148], [0.126, 0.196, 0.104]],
    [[-0.074, 0.106, 0.087], [0, 0.074, 0.124], [0.074, 0.106, 0.087]],
  ] as const;
  const positions = rows.flat().flat();
  const indices: number[] = [];
  for (let row = 0; row < rows.length - 1; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      const a = row * 3 + column;
      const b = a + 1;
      const c = a + 3;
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

  // Pants are one continuous loft per hip joint: thigh width at the hip,
  // narrowing through the calf to the ankle. The long lower ring restores a
  // human hip-to-sole proportion while the existing hip-joint animation remains
  // unchanged; ankle vertices carry a restrained darker cloth-value band.
  const legGeo = trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.74, rx: 0.056, rz: 0.046, z: 0.018 },
    { y: -0.43, rx: 0.079, rz: 0.067, z: 0.01 },
    { y: -0.02, rx: 0.096, rz: 0.085 },
  ], 5), (_x, y) => y < -0.7 ? 0.84 : y < -0.3 ? 0.96 : 1));
  const shoeGeo = trackGeometry(applyVertexShading(createShoeGeometry([
    { z: 0.108, halfWidth: 0.058, soleY: -0.055, topY: 0.055 },
    { z: -0.012, halfWidth: 0.073, soleY: -0.055, topY: 0.043 },
    { z: -0.155, halfWidth: 0.047, soleY: -0.055, topY: 0.008 },
  ]), (_x, y) => y < -0.05 ? 0.88 : y < 0.02 ? 0.95 : 1));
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

  // A four-ring shirt last: hip hem, narrower waist, broader chest, and gently
  // wider shoulders. This supplies human taper without adding a separate pelvis,
  // chest rig, or any change to the existing torso joint semantics.
  const torsoGeometry = createLoftGeometry([
    { y: -0.09, rx: 0.188, rz: 0.104, z: 0.004 },
    { y: 0.135, rx: 0.143, rz: 0.078 },
    { y: 0.35, rx: 0.181, rz: 0.098, z: -0.004 },
    { y: 0.535, rx: 0.207, rz: 0.104 },
  ], 6);
  // Contour only the existing hem-ring vertices: slightly lower at the back and
  // higher at the front. This breaks the single flat trapezoid/pelvis edge while
  // keeping the exact ring count, topology, and shirt color ownership unchanged.
  {
    const positions = torsoGeometry.attributes.position!;
    for (let i = 0; i < 6; i += 1) {
      const z = positions.getZ(i);
      const backness = THREE.MathUtils.clamp((z - 0.004) / 0.1, 0, 1);
      const frontness = THREE.MathUtils.clamp((0.004 - z) / 0.1, 0, 1);
      positions.setY(i, positions.getY(i) - backness * 0.018 + frontness * 0.006);
    }
    torsoGeometry.computeVertexNormals();
  }
  const torsoMesh = new THREE.Mesh(trackGeometry(applyVertexShading(torsoGeometry, (_x, y) => y < -0.025 ? 0.86 : y < 0.16 ? 0.94 : 1)), shirtMat);
  torsoMesh.name = "avatar-tapered-shirt-torso";
  torso.add(torsoMesh);

  const collar = new THREE.Mesh(trackGeometry(applyVertexShading(createLoftGeometry([
    { y: 0.525, rx: 0.153, rz: 0.108 },
    { y: 0.585, rx: 0.132, rz: 0.094 },
  ], 6, false), (_x, y) => y < 0.55 ? 0.84 : 0.94)), accentMat);
  collar.name = "avatar-accent-collar";
  torso.add(collar);

  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.name = "avatar-arm-left-joint";
  armR.name = "avatar-arm-right-joint";
  armL.position.set(-0.29, 0.5, 0);
  armR.position.set(0.29, 0.5, 0);
  torso.add(armL, armR);

  const sleeveGeo = trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.005, rx: 0.077, rz: 0.079 },
    { y: -0.115, rx: 0.066, rz: 0.066, z: -0.005 },
    { y: -0.235, rx: 0.055, rz: 0.045, z: -0.01 },
  ], 5), (_x, y) => y < -0.21 ? 0.86 : y < -0.12 ? 0.95 : 1));
  const handGeo = trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.225, rx: 0.053, rz: 0.042, z: -0.01 },
    { y: -0.39, rx: 0.041, rz: 0.029, z: -0.018 },
    { y: -0.49, rx: 0.058, rz: 0.024, z: -0.011 },
    { y: -0.57, rx: 0.023, rz: 0.012 },
  ], 4), (_x, y) => y < -0.52 ? 0.88 : y < -0.38 ? 0.96 : 1));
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

  // Cranium, cheek, jaw, and crown rings keep the head recognizably cranial at
  // walking scale while avoiding both the former cube and uncanny facial detail.
  const skull = new THREE.Mesh(trackGeometry(applyVertexShading(createLoftGeometry([
    { y: -0.075, rx: 0.073, rz: 0.061 },
    { y: 0.015, rx: 0.088, rz: 0.078 },
    { y: 0.075, rx: 0.132, rz: 0.114 },
    { y: 0.18, rx: 0.153, rz: 0.135 },
    { y: 0.29, rx: 0.132, rz: 0.116 },
    { y: 0.345, rx: 0.045, rz: 0.04 },
  ], 5), (_x, y) => y < -0.04 ? 0.8 : y < 0.04 ? 0.92 : 1)), skinMat);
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
