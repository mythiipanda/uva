import * as THREE from "three";
import type { CollisionSystem } from "@/game/core/systems";
import type { PlayerTransform } from "@/types/game";

export interface CameraKinematics {
  speed?: number;
  sprinting?: boolean;
  grounded?: boolean;
}

export interface CameraRigOptions {
  boomLength?: number;
  minBoom?: number;
  eyeHeight?: number;
  shoulderOffset?: number;
  collideWithWorld?: boolean;
  baseFov?: number;
  speedFovBoost?: number;
  reducedMotion?: boolean;
}

export interface CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly firstPerson: boolean;
  update(dt: number, target: PlayerTransform, collision?: CollisionSystem | null, kinematics?: CameraKinematics | null): void;
  setFirstPerson(firstPerson: boolean): void;
  setBoomLength(length: number): void;
  setReducedMotion(reduced: boolean): void;
  impulse(strength: number): void;
  dispose(): void;
}

const BOOM_SAMPLES = 8;
const CAMERA_RADIUS = 0.32;
const GROUND_CLEARANCE = 0.35;
const FOV_RATE = 5;
const IMPACT_SECONDS = 0.34;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function createCameraRig(camera: THREE.PerspectiveCamera, options: CameraRigOptions = {}): CameraRig {
  const boomLength = options.boomLength ?? 5.4;
  const minBoom = options.minBoom ?? 0.8;
  const eyeHeight = options.eyeHeight ?? 1.55;
  const shoulderOffset = options.shoulderOffset ?? 0;
  const collide = options.collideWithWorld ?? true;
  const baseFov = options.baseFov ?? camera.fov;
  const speedFovBoost = options.speedFovBoost ?? 4;

  let firstPerson = false;
  let reducedMotion = options.reducedMotion ?? false;
  let currentBoom = boomLength;
  let requestedBoom = boomLength;
  let smoothedEyeY: number | null = null;
  let currentFov = camera.fov;
  let impactElapsed = IMPACT_SECONDS;
  let impactStrength = 0;
  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();

  camera.rotation.order = "YXZ";

  return {
    camera,

    get firstPerson(): boolean {
      return firstPerson;
    },

    update(dt: number, target: PlayerTransform, collision: CollisionSystem | null = null, kinematics: CameraKinematics | null = null): void {
      const yaw = target.yaw;
      const pitch = target.pitch;
      const cosPitch = Math.cos(pitch);
      const lookX = -Math.sin(yaw) * cosPitch;
      const lookY = Math.sin(pitch);
      const lookZ = -Math.cos(yaw) * cosPitch;

      if (impactElapsed < IMPACT_SECONDS) {
        impactElapsed = Math.min(IMPACT_SECONDS, impactElapsed + dt);
      }
      const impactT = impactElapsed / IMPACT_SECONDS;
      const impactY = impactT < 1 ? -Math.sin(impactT * Math.PI) * impactStrength * 0.11 : 0;

      const rawEyeY = target.y + eyeHeight;
      if (smoothedEyeY === null || Math.abs(rawEyeY - smoothedEyeY) > 2.5) {
        smoothedEyeY = rawEyeY;
      } else {
        const grounded = kinematics?.grounded ?? (target.movementMode === "grounded" || target.movementMode === "riding");
        const verticalRate = grounded ? 16 : 30;
        smoothedEyeY += (rawEyeY - smoothedEyeY) * Math.min(1, dt * verticalRate);
      }

      eye.set(
        target.x + Math.cos(yaw) * shoulderOffset,
        smoothedEyeY,
        target.z - Math.sin(yaw) * shoulderOffset,
      );

      const speed = Math.max(0, kinematics?.speed ?? 0);
      const speed01 = clamp01((speed - 3.2) / 5.2);
      const motionScale = reducedMotion ? 0.3 : 1;

      let compositionFov = baseFov;
      if (camera.aspect < 0.9) compositionFov += Math.min(7, (0.9 - camera.aspect) * 8);
      else if (camera.aspect > 2) compositionFov += 1.5;
      const paceScale = kinematics?.sprinting ? 1 : 0.65;
      const targetFov = compositionFov + speedFovBoost * speed01 * paceScale * (reducedMotion ? 0.25 : 1);
      const fovBlend = Math.min(1, dt * FOV_RATE);
      const nextFov = currentFov + (targetFov - currentFov) * fovBlend;
      if (Math.abs(nextFov - camera.fov) > 0.01) {
        currentFov = nextFov;
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      } else {
        currentFov = nextFov;
      }

      if (firstPerson) {
        camera.position.set(eye.x, eye.y + impactY, eye.z);
        camera.rotation.set(pitch, yaw, 0);
        return;
      }

      const dynamicBoom = requestedBoom + speed01 * (kinematics?.sprinting ? 0.36 : 0.2) * motionScale;
      let effectiveBoom = dynamicBoom;
      if (collision !== null && collide) {
        for (let i = 1; i <= BOOM_SAMPLES; i += 1) {
          const t = (i / BOOM_SAMPLES) * dynamicBoom;
          const sampleX = eye.x - lookX * t;
          const sampleY = eye.y - lookY * t;
          const sampleZ = eye.z - lookZ * t;
          const hits = collision.resolveCircle(sampleX, sampleZ, CAMERA_RADIUS, sampleY - CAMERA_RADIUS);
          const ground = collision.raycastDown(sampleX, sampleZ, sampleY + 0.6);
          if (hits.length > 0 || (ground !== null && sampleY < ground + CAMERA_RADIUS)) {
            effectiveBoom = Math.max(minBoom, t - 0.4);
            break;
          }
        }
      }

      if (effectiveBoom < currentBoom) {
        currentBoom += (effectiveBoom - currentBoom) * Math.min(1, dt * 14);
      } else {
        currentBoom += (effectiveBoom - currentBoom) * Math.min(1, dt * 3.5);
      }

      const cameraX = eye.x - lookX * currentBoom;
      let cameraY = eye.y - lookY * currentBoom + impactY;
      const cameraZ = eye.z - lookZ * currentBoom;

      if (collision !== null && collide) {
        const ground = collision.raycastDown(cameraX, cameraZ, cameraY + 0.6);
        if (ground !== null && cameraY < ground + GROUND_CLEARANCE) {
          cameraY = ground + GROUND_CLEARANCE;
        }
      }

      camera.position.set(cameraX, cameraY, cameraZ);
      look.set(eye.x + lookX * 1.8, eye.y + lookY * 1.8 + impactY * 0.35, eye.z + lookZ * 1.8);
      camera.lookAt(look);
    },

    setFirstPerson(value: boolean): void {
      firstPerson = value;
    },

    setBoomLength(length: number): void {
      requestedBoom = Math.max(minBoom, length);
    },

    setReducedMotion(reduced: boolean): void {
      reducedMotion = reduced;
    },

    impulse(strength: number): void {
      const next = Math.min(1.5, strength);
      impactStrength = impactElapsed < IMPACT_SECONDS ? Math.max(impactStrength, next) : next;
      impactElapsed = 0;
    },

    dispose(): void {},
  };
}
