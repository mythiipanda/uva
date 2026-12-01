import type { PlayerTransform } from "../../types/game";

export interface InterpolationOptions {
  delayMs: number;
  maxSamples: number;
}

export const DEFAULT_INTERPOLATION_OPTIONS: InterpolationOptions = {
  delayMs: 120,
  maxSamples: 12,
};

interface TransformSample {
  transform: PlayerTransform;
  sentAt: number;
  receivedAt: number;
}

function copyTransform(transform: PlayerTransform): PlayerTransform {
  return { ...transform };
}

function lerp(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

function lerpAngle(from: number, to: number, alpha: number): number {
  const fullTurn = Math.PI * 2;
  let delta = (to - from) % fullTurn;
  if (delta > Math.PI) delta -= fullTurn;
  if (delta < -Math.PI) delta += fullTurn;
  return from + delta * alpha;
}

export class TransformInterpolationBuffer {
  private readonly delayMs: number;
  private readonly maxSamples: number;
  private samples: TransformSample[] = [];

  constructor(options: Partial<InterpolationOptions> = {}) {
    this.delayMs = options.delayMs ?? DEFAULT_INTERPOLATION_OPTIONS.delayMs;
    this.maxSamples = Math.max(2, options.maxSamples ?? DEFAULT_INTERPOLATION_OPTIONS.maxSamples);
  }

  addSample(transform: PlayerTransform, sentAt: number, receivedAt = Date.now()): void {
    if (!Number.isFinite(sentAt) || !Number.isFinite(receivedAt)) return;

    const sample: TransformSample = { transform: copyTransform(transform), sentAt, receivedAt };
    const replaceIndex = this.samples.findIndex((item) => item.receivedAt === receivedAt);
    if (replaceIndex >= 0) {
      this.samples[replaceIndex] = sample;
    } else {
      const insertIndex = this.samples.findIndex((item) => item.receivedAt > receivedAt);
      if (insertIndex >= 0) this.samples.splice(insertIndex, 0, sample);
      else this.samples.push(sample);
    }

    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples);
    }
  }

  sample(now = Date.now()): PlayerTransform | null {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || !last) return null;

    const renderTime = now - this.delayMs;
    if (renderTime <= first.receivedAt) return copyTransform(first.transform);
    if (renderTime >= last.receivedAt) return copyTransform(last.transform);

    for (let index = 0; index < this.samples.length - 1; index += 1) {
      const from = this.samples[index];
      const to = this.samples[index + 1];
      if (!from || !to || renderTime < from.receivedAt || renderTime > to.receivedAt) continue;

      const span = to.receivedAt - from.receivedAt;
      const alpha = span <= 0 ? 1 : (renderTime - from.receivedAt) / span;
      const discreteSource = alpha < 0.5 ? from.transform : to.transform;
      return {
        x: lerp(from.transform.x, to.transform.x, alpha),
        y: lerp(from.transform.y, to.transform.y, alpha),
        z: lerp(from.transform.z, to.transform.z, alpha),
        yaw: lerpAngle(from.transform.yaw, to.transform.yaw, alpha),
        pitch: lerp(from.transform.pitch, to.transform.pitch, alpha),
        movementMode: discreteSource.movementMode,
        animation: discreteSource.animation,
      };
    }

    return copyTransform(last.transform);
  }

  clear(): void {
    this.samples = [];
  }
}
