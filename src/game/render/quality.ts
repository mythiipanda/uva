import type { QualityLevel, QualityPreference, QualityStatus, Season } from "@/types/game";

export interface DeviceQualityInfo {
  mobile: boolean;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  devicePixelRatio: number;
}

export interface ShadowQualityProfile {
  enabled: boolean;
  mapSize: 512 | 1024 | 2048;
  extent: number;
  radius: number;
  focusStepTexels: number;
  focusHysteresisTexels: number;
}

export interface OutputToneProfile {
  mapping: "none" | "neutral";
  exposure: number;
}

export interface QualityProfile {
  level: QualityLevel;
  pixelRatioCap: number;
  minResolutionScale: number;
  vegetationDensity: number;
  groundCoverDensity: number;
  vegetationNearDistance: number;
  vegetationMidDistance: number;
  vegetationFarDistance: number;
  groundCoverDistance: number;
  shadows: ShadowQualityProfile;
  outputTone: OutputToneProfile;
  surfaceDetail: number;
  terrainDistanceScale: number;
  clouds: boolean;
  stars: boolean;
  fireflies: boolean;
}

export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  low: {
    level: "low",
    pixelRatioCap: 1,
    minResolutionScale: 0.58,
    vegetationDensity: 0.62,
    groundCoverDensity: 0.45,
    vegetationNearDistance: 250,
    vegetationMidDistance: 400,
    vegetationFarDistance: 680,
    groundCoverDistance: 520,
    shadows: { enabled: false, mapSize: 512, extent: 150, radius: 1.0, focusStepTexels: 16, focusHysteresisTexels: 4 },
    outputTone: { mapping: "none", exposure: 1 },
    surfaceDetail: 0,
    terrainDistanceScale: 0.78,
    clouds: false,
    stars: false,
    fireflies: false,
  },
  medium: {
    level: "medium",
    pixelRatioCap: 1.5,
    minResolutionScale: 0.66,
    vegetationDensity: 0.84,
    groundCoverDensity: 0.72,
    vegetationNearDistance: 320,
    vegetationMidDistance: 520,
    vegetationFarDistance: 880,
    groundCoverDistance: 660,
    shadows: { enabled: true, mapSize: 1024, extent: 170, radius: 1.3, focusStepTexels: 24, focusHysteresisTexels: 3 },
    outputTone: { mapping: "neutral", exposure: 1 },
    surfaceDetail: 0.65,
    terrainDistanceScale: 0.88,
    clouds: true,
    stars: true,
    fireflies: false,
  },
  high: {
    level: "high",
    pixelRatioCap: 2,
    minResolutionScale: 0.72,
    vegetationDensity: 1,
    groundCoverDensity: 1,
    vegetationNearDistance: 380,
    vegetationMidDistance: 640,
    vegetationFarDistance: 1100,
    groundCoverDistance: 820,
    shadows: { enabled: true, mapSize: 2048, extent: 190, radius: 1.7, focusStepTexels: 32, focusHysteresisTexels: 4 },
    outputTone: { mapping: "neutral", exposure: 1 },
    surfaceDetail: 1,
    terrainDistanceScale: 1,
    clouds: true,
    stars: true,
    fireflies: true,
  },
};

export const WINTER_HIGH_SHADOW_DENSITY_PROFILE: ShadowQualityProfile = {
  enabled: true,
  mapSize: 2048,
  extent: 60,
  radius: 1.7,
  focusStepTexels: 102,
  focusHysteresisTexels: 13,
};

/**
 * Narrow winter/high shadow-density pilot. The base quality table remains
 * season-independent; only the sun rig's seasonal lookup receives this
 * override, so medium/low and all nonwinter behavior retain their exact
 * existing profile objects and values.
 */
export function seasonalShadowProfile(level: QualityLevel, season: Season): ShadowQualityProfile {
  if (level === "high" && season === "winter") return WINTER_HIGH_SHADOW_DENSITY_PROFILE;
  return QUALITY_PROFILES[level].shadows;
}

export const SHADOW_NORMAL_BIAS_TEXELS = 0.3;

export function shadowNormalBias(profile: ShadowQualityProfile): number {
  return ((profile.extent * 2) / profile.mapSize) * SHADOW_NORMAL_BIAS_TEXELS;
}

export interface RendererLightingSettings {
  shadowsEnabled: boolean;
  shadowMapSize: number;
  shadowExtent: number;
  toneMapping: "none" | "neutral";
  toneMappingExposure: number;
}

export function rendererLightingSettings(level: QualityLevel): RendererLightingSettings {
  const profile = QUALITY_PROFILES[level];
  return {
    shadowsEnabled: profile.shadows.enabled,
    shadowMapSize: profile.shadows.mapSize,
    shadowExtent: profile.shadows.extent,
    toneMapping: profile.outputTone.mapping,
    toneMappingExposure: profile.outputTone.exposure,
  };
}

const LEVEL_ORDER: Record<QualityLevel, number> = { low: 0, medium: 1, high: 2 };
const LEVELS: QualityLevel[] = ["low", "medium", "high"];
const SAMPLE_CAPACITY = 72;
const MIN_CONTROL_SAMPLES = 45;
const SLOW_FRAME_RATIO = 1.18;
const FAST_FRAME_RATIO = 0.82;
const SLOW_HOLD_MS = 1100;
const FAST_HOLD_MS = 5500;
const DOWNGRADE_DWELL_MS = 1500;
const UPGRADE_DWELL_MS = 7600;

function compareQuality(a: QualityLevel, b: QualityLevel): number {
  return LEVEL_ORDER[a] - LEVEL_ORDER[b];
}

function stepLevel(level: QualityLevel, direction: -1 | 1): QualityLevel {
  const index = Math.max(0, Math.min(LEVELS.length - 1, LEVEL_ORDER[level] + direction));
  return LEVELS[index]!;
}

export function initialAutoQuality(device: DeviceQualityInfo): QualityLevel {
  const cores = device.hardwareConcurrency ?? 8;
  const memory = device.deviceMemoryGb ?? 8;
  if (cores <= 2 || memory <= 2) return "low";
  if (device.mobile || cores <= 4 || memory <= 4) return "medium";
  return "high";
}

export function detectDeviceQualityInfo(): DeviceQualityInfo {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { mobile: false, hardwareConcurrency: null, deviceMemoryGb: null, devicePixelRatio: 1 };
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const smallScreen = Math.min(window.screen?.width ?? 1920, window.screen?.height ?? 1080) < 820;
  return {
    mobile: coarse && (smallScreen || nav.maxTouchPoints > 0),
    hardwareConcurrency: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
    deviceMemoryGb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
    devicePixelRatio: typeof window.devicePixelRatio === "number" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1,
  };
}

export interface AdaptiveQualityOptions {
  preference?: QualityPreference;
  device?: DeviceQualityInfo;
  targetFrameMs?: number;
}

export class AdaptiveQualityGovernor {
  private readonly state: QualityStatus;
  private readonly targetFrameMs: number;
  private readonly samples = new Float32Array(SAMPLE_CAPACITY);
  private sampleIndex = 0;
  private sampleCount = 0;
  private sampleSum = 0;
  private slowMs = 0;
  private fastMs = 0;
  private dwellMs = UPGRADE_DWELL_MS;

  constructor(options: AdaptiveQualityOptions = {}) {
    const device = options.device ?? detectDeviceQualityInfo();
    const deviceCeiling = initialAutoQuality(device);
    const preference = options.preference ?? "auto";
    this.targetFrameMs = options.targetFrameMs ?? 1000 / 60;
    this.state = {
      preference,
      activeLevel: preference === "auto" ? deviceCeiling : preference,
      deviceCeiling,
      resolutionScale: 1,
      averageFrameMs: this.targetFrameMs,
      reason: preference === "auto" ? "device-profile" : "manual",
    };
  }

  get status(): Readonly<QualityStatus> {
    return this.state;
  }

  get activeLevel(): QualityLevel {
    return this.state.activeLevel;
  }

  setPreference(preference: QualityPreference): boolean {
    const previousPreference = this.state.preference;
    const previousLevel = this.state.activeLevel;
    const previousScale = this.state.resolutionScale;
    this.state.preference = preference;
    this.state.activeLevel = preference === "auto" ? this.state.deviceCeiling : preference;
    this.state.resolutionScale = 1;
    this.state.reason = preference === "auto" ? "device-profile" : "manual";
    this.slowMs = 0;
    this.fastMs = 0;
    this.dwellMs = 0;
    return previousPreference !== preference || previousLevel !== this.state.activeLevel || previousScale !== 1;
  }

  update(frameMs: number, dtMs: number): boolean {
    if (this.state.preference !== "auto" || !Number.isFinite(frameMs) || frameMs <= 0 || !Number.isFinite(dtMs) || dtMs <= 0) {
      return false;
    }

    if (this.sampleCount === SAMPLE_CAPACITY) this.sampleSum -= this.samples[this.sampleIndex]!;
    else this.sampleCount += 1;
    this.samples[this.sampleIndex] = frameMs;
    this.sampleSum += frameMs;
    this.sampleIndex = (this.sampleIndex + 1) % SAMPLE_CAPACITY;
    this.state.averageFrameMs = this.sampleSum / this.sampleCount;
    this.dwellMs += dtMs;

    if (this.sampleCount < MIN_CONTROL_SAMPLES) return false;

    const slowFrameMs = this.targetFrameMs * SLOW_FRAME_RATIO;
    const fastFrameMs = this.targetFrameMs * FAST_FRAME_RATIO;
    if (this.state.averageFrameMs > slowFrameMs) {
      this.slowMs += dtMs;
      this.fastMs = 0;
    } else if (this.state.averageFrameMs < fastFrameMs) {
      this.fastMs += dtMs;
      this.slowMs = 0;
    } else {
      this.slowMs = Math.max(0, this.slowMs - dtMs * 0.5);
      this.fastMs = Math.max(0, this.fastMs - dtMs * 0.5);
    }

    if (this.slowMs >= SLOW_HOLD_MS && this.dwellMs >= DOWNGRADE_DWELL_MS) {
      const profile = QUALITY_PROFILES[this.state.activeLevel];
      if (this.state.resolutionScale > profile.minResolutionScale + 0.015) {
        this.state.resolutionScale = Math.max(profile.minResolutionScale, this.state.resolutionScale * 0.84);
      } else if (this.state.activeLevel !== "low") {
        this.state.activeLevel = stepLevel(this.state.activeLevel, -1);
        this.state.resolutionScale = 0.92;
      } else {
        this.slowMs = 0;
        return false;
      }
      this.state.reason = "performance-pressure";
      this.slowMs = 0;
      this.fastMs = 0;
      this.dwellMs = 0;
      return true;
    }

    if (
      this.fastMs >= FAST_HOLD_MS &&
      this.dwellMs >= UPGRADE_DWELL_MS &&
      (this.state.resolutionScale < 0.995 || compareQuality(this.state.activeLevel, this.state.deviceCeiling) < 0)
    ) {
      if (this.state.resolutionScale < 0.995) {
        this.state.resolutionScale = Math.min(1, this.state.resolutionScale + 0.08);
      } else {
        this.state.activeLevel = stepLevel(this.state.activeLevel, 1);
        this.state.resolutionScale = 0.92;
      }
      this.state.reason = "headroom-recovered";
      this.slowMs = 0;
      this.fastMs = 0;
      this.dwellMs = 0;
      return true;
    }

    return false;
  }
}

export function createAdaptiveQualityGovernor(options: AdaptiveQualityOptions = {}): AdaptiveQualityGovernor {
  return new AdaptiveQualityGovernor(options);
}
