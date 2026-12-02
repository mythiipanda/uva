import * as THREE from "three";
import type { CollisionSystem } from "@/game/core/systems";
import type { PlayerTransform } from "@/types/game";

export interface CameraRigOptions {
  boomLength?: number;
  minBoom?: number;
  eyeHeight?: number;
  shoulderOffset?: number;
  collideWithWorld?: boolean;
}

export interface CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly firstPerson: boolean;
  update(dt: number, target: PlayerTransform, collision?: CollisionSystem | null): void;
  setFirstPerson(firstPerson: boolean): void;
  setBoomLength(length: number): void;
  impulse(strength: number): void;
  dispose(): void;
}

const BOOM_SAMPLES = 8;
const CAMERA_RADIUS = 0.32;
const GROUND_CLEARANCE = 0.35;

export function createCameraRig(camera: THREE.PerspectiveCamera, options: CameraRigOptions = {}): CameraRig {
  const boomLength = options.boomLength ?? 5.4;
  const minBoom = options.minBoom ?? 0.8;
  const eyeHeight = options.eyeHeight ?? 1.55;
  const shoulderOffset = options.shoulderOffset ?? 0;
  const collide = options.collideWithWorld ?? true;

  let firstPerson = false;
  let currentBoom = boomLength;
  let requestedBoom = boomLength;
  let shake = 0;
  let shakeTime = 0;
  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();

  camera.rotation.order = "YXZ";

  return {
    camera,

    get firstPerson(): boolean {
      return firstPerson;
    },

    update(dt: number, target: PlayerTransform, collision: CollisionSystem | null = null): void {
      const yaw = target.yaw;
      const pitch = target.pitch;
      const cosPitch = Math.cos(pitch);
      const lookX = -Math.sin(yaw) * cosPitch;
      const lookY = Math.sin(pitch);
      const lookZ = -Math.cos(yaw) * cosPitch;

      shakeTime += dt;
      shake = Math.max(0, shake - dt * 4.5);
      const shakeOffset = shake * shake * 0.35;
      const shakeX = Math.sin(shakeTime * 47.3) * shakeOffset;
      const shakeY = Math.cos(shakeTime * 39.1) * shakeOffset * 0.7;

      eye.set(
        target.x + Math.cos(yaw) * shoulderOffset,
        target.y + eyeHeight,
        target.z - Math.sin(yaw) * shoulderOffset,
      );

      if (firstPerson) {
        camera.position.set(eye.x + shakeX, eye.y + shakeY, eye.z);
        camera.rotation.set(pitch, yaw, 0);
        return;
      }

      let effectiveBoom = requestedBoom;
      if (collision !== null && collide) {
        for (let i = 1; i <= BOOM_SAMPLES; i += 1) {
          const t = (i / BOOM_SAMPLES) * requestedBoom;
          const sampleX = eye.x - lookX * t;
          const sampleY = eye.y - lookY * t;
          const sampleZ = eye.z - lookZ * t;
          const hits = collision.resolveCircle(sampleX, sampleZ, CAMERA_RADIUS, sampleY - CAMERA_RADIUS);
          if (hits.length > 0) {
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

      const cameraX = eye.x - lookX * currentBoom + shakeX;
      let cameraY = eye.y - lookY * currentBoom + shakeY;
      const cameraZ = eye.z - lookZ * currentBoom;

      if (collision !== null && collide) {
        const ground = collision.raycastDown(cameraX, cameraZ, cameraY + 0.6);
        if (ground !== null && cameraY < ground + GROUND_CLEARANCE) {
          cameraY = ground + GROUND_CLEARANCE;
        }
      }

      camera.position.set(cameraX, cameraY, cameraZ);
      look.set(eye.x + lookX * 1.8, eye.y + lookY * 1.8, eye.z + lookZ * 1.8);
      camera.lookAt(look);
    },

    setFirstPerson(value: boolean): void {
      firstPerson = value;
    },

    setBoomLength(length: number): void {
      requestedBoom = Math.max(minBoom, length);
    },

    impulse(strength: number): void {
      shake = Math.max(shake, Math.min(1.5, strength));
      shakeTime = 0;
    },

    dispose(): void {},
  };
}
