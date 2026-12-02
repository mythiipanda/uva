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
  glide: { legSwing: 0.08, armSwing: 0, legLift: 0.35, armRaise: 0.15, armSpread: 1.35, lean: 0.62, bob: 0, sit: 0, breathe: 0 },
  wave: { legSwing: 0, armSwing: 0.08, legLift: 0, armRaise: 0, armSpread: 0.1, lean: 0, bob: 0, sit: 0, breathe: 1 },
  ride: { legSwing: 0, armSwing: 0, legLift: -1.05, armRaise: 0.5, armSpread: 0.12, lean: 0.24, bob: 0.4, sit: 1, breathe: 0 },
  roll: { legSwing: 0.25, armSwing: 0.1, legLift: 1.0, armRaise: 0.55, armSpread: 0.2, lean: 0.9, bob: 0, sit: 0.6, breathe: 0 },
};

/** Matches MovementTuning.rollDuration: the tuck swings forward and back
 * once per roll so the rig reads as a somersault without clipping ground. */
const ROLL_SECONDS = 0.55;

const HIP_HEIGHT = 0.86;
const BLEND_RATE = 11;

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
  const accent = customization.accentColor ?? "#e57200";
  const hat = customization.hat ?? "none";

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeometry = <T extends THREE.BufferGeometry>(geometry: T): T => {
    geometries.push(geometry);
    return geometry;
  };
  const trackMaterial = <T extends THREE.Material>(material: T): T => {
    materials.push(material);
    return material;
  };

  const skinMat = trackMaterial(new THREE.MeshStandardMaterial({ color: skin, roughness: 0.82, flatShading: true }));
  const shirtMat = trackMaterial(new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.78, flatShading: true }));
  const pantsMat = trackMaterial(new THREE.MeshStandardMaterial({ color: pants, roughness: 0.84, flatShading: true }));
  const accentMat = trackMaterial(new THREE.MeshStandardMaterial({ color: accent, roughness: 0.7, flatShading: true }));
  const darkMat = trackMaterial(new THREE.MeshStandardMaterial({ color: "#221a14", roughness: 0.9, flatShading: true }));

  const group = new THREE.Group();
  group.name = "uva-avatar";

  const hips = new THREE.Group();
  hips.position.y = HIP_HEIGHT;
  group.add(hips);

  const legL = new THREE.Group();
  const legR = new THREE.Group();
  legL.position.set(-0.12, 0, 0);
  legR.position.set(0.12, 0, 0);
  hips.add(legL, legR);

  const legGeo = trackGeometry(new THREE.BoxGeometry(0.17, 0.46, 0.19));
  const shoeGeo = trackGeometry(new THREE.BoxGeometry(0.18, 0.1, 0.26));
  for (const leg of [legL, legR]) {
    const limb = new THREE.Mesh(legGeo, pantsMat);
    limb.position.y = -0.23;
    leg.add(limb);
    const shoe = new THREE.Mesh(shoeGeo, darkMat);
    shoe.position.set(0, -0.47, -0.03);
    leg.add(shoe);
  }

  const torso = new THREE.Group();
  torso.position.y = 0.06;
  hips.add(torso);

  const torsoMesh = new THREE.Mesh(trackGeometry(new THREE.BoxGeometry(0.46, 0.56, 0.26)), shirtMat);
  torsoMesh.position.y = 0.28;
  torso.add(torsoMesh);

  const collar = new THREE.Mesh(trackGeometry(new THREE.BoxGeometry(0.3, 0.08, 0.28)), accentMat);
  collar.position.y = 0.55;
  torso.add(collar);

  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.position.set(-0.29, 0.5, 0);
  armR.position.set(0.29, 0.5, 0);
  torso.add(armL, armR);

  const sleeveGeo = trackGeometry(new THREE.BoxGeometry(0.14, 0.3, 0.17));
  const handGeo = trackGeometry(new THREE.BoxGeometry(0.12, 0.22, 0.14));
  for (const arm of [armL, armR]) {
    const sleeve = new THREE.Mesh(sleeveGeo, shirtMat);
    sleeve.position.y = -0.15;
    arm.add(sleeve);
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.4;
    arm.add(hand);
  }

  const head = new THREE.Group();
  head.position.y = 0.62;
  torso.add(head);

  const skull = new THREE.Mesh(trackGeometry(new THREE.BoxGeometry(0.34, 0.34, 0.32)), skinMat);
  skull.position.y = 0.18;
  head.add(skull);

  const eyeGeo = trackGeometry(new THREE.BoxGeometry(0.05, 0.07, 0.02));
  const eyeL = new THREE.Mesh(eyeGeo, darkMat);
  eyeL.position.set(-0.08, 0.2, -0.17);
  const eyeR = new THREE.Mesh(eyeGeo, darkMat);
  eyeR.position.set(0.08, 0.2, -0.17);
  head.add(eyeL, eyeR);

  if (hat === "cap") {
    const dome = new THREE.Mesh(
      trackGeometry(new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)),
      accentMat,
    );
    dome.position.y = 0.34;
    head.add(dome);
    const brim = new THREE.Mesh(trackGeometry(new THREE.BoxGeometry(0.26, 0.03, 0.2)), accentMat);
    brim.position.set(0, 0.33, -0.22);
    head.add(brim);
  } else if (hat === "beanie") {
    const capMesh = new THREE.Mesh(trackGeometry(new THREE.SphereGeometry(0.21, 10, 6)), pantsMat);
    capMesh.scale.set(1, 0.72, 1);
    capMesh.position.y = 0.34;
    head.add(capMesh);
    const pom = new THREE.Mesh(trackGeometry(new THREE.SphereGeometry(0.07, 6, 5)), accentMat);
    pom.position.y = 0.48;
    head.add(pom);
  } else if (hat === "cavalier") {
    const brim = new THREE.Mesh(trackGeometry(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 12)), darkMat);
    brim.position.y = 0.33;
    head.add(brim);
    const crown = new THREE.Mesh(trackGeometry(new THREE.CylinderGeometry(0.15, 0.18, 0.17, 10)), darkMat);
    crown.position.y = 0.42;
    head.add(crown);
    const plume = new THREE.Mesh(trackGeometry(new THREE.BoxGeometry(0.05, 0.2, 0.14)), accentMat);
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
  let rollPhase = 0;
  let firstPerson = false;
  let measuredSpeed = 0;
  let lastX: number | null = null;
  let lastZ: number | null = null;
  let lastMoveX = 0;
  let lastMoveZ = -1;
  let lastFacingYaw: number | null = null;
  let turnLean = 0;
  let gaitActivity = 0;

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
      if (animation === "roll") rollPhase = Math.min(1, rollPhase + dt / ROLL_SECONDS);
      else rollPhase = 0;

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
      const grounded = locomotion?.grounded ?? (animation !== "jump" && animation !== "glide");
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

      hips.rotation.x = Math.sin(rollPhase * Math.PI) * 1.05;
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
      head.visible = !value;
    },

    dispose(): void {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      group.removeFromParent();
    },
  };
}
