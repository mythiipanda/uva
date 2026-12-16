import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { axisPoint, lawnAxis, type LawnAxis } from "../src/game/world/lawn";
import type { WorldSnapshot } from "../src/types/world";
import { sha256Hex } from "./lib/lidar-cache";
import {
  acquireNaipRotundaSample,
  loadNaipSampleFromCache,
  NAIP_ACQUISITION_DATE,
  NAIP_ATTRIBUTION,
  NAIP_LICENSE_NAME,
  NAIP_STAC_ITEM_ID,
  NAIP_TILE_BASE_NAME,
  NAIP_TILE_IMAGE_URL,
  sampleNaipGridLocal,
  type NaipSampleGrid,
} from "./lib/naip-ortho";

export const LAWN_NAIP_RESIDUAL_WIDTH = 128;
export const LAWN_NAIP_RESIDUAL_HEIGHT = 64;
export const LAWN_NAIP_RESIDUAL_T_MIN = 112;
export const LAWN_NAIP_RESIDUAL_T_MAX = 170;
export const LAWN_NAIP_RESIDUAL_L_MIN = -12;
export const LAWN_NAIP_RESIDUAL_L_MAX = 12;
export const LAWN_NAIP_RESIDUAL_SOURCE_STEP_METERS = 0.6;
export const LAWN_NAIP_RESIDUAL_SUPPORT_RADIUS_METERS = 1.8;
export const LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS = 5;
export const LAWN_NAIP_RESIDUAL_HOLE_RADIUS_TEXELS = 6;
export const LAWN_NAIP_RESIDUAL_GENERATOR_VERSION = "uva-lawn-naip-residual/1.0.0";

const MIN_VALID_SAMPLES_PER_CELL = 4;
const MIN_VALID_SUPPORT_FRACTION = 0.2;

export interface LawnNaipResidualDomain {
  tMin: number;
  tMax: number;
  lMin: number;
  lMax: number;
}

export interface ResidualChannelStats {
  measuredCellCount: number;
  referenceMedian: number;
  interpolatedCellCount: number;
  neutralCellCount: number;
  rawQ05: number;
  rawQ50: number;
  rawQ95: number;
  rawEnvelope: number;
  preClampMean: number;
  normalizedMeanBeforeEncoding: number;
  encodedMean: number;
  encodedMin: number;
  encodedMax: number;
  encodedQ05: number;
  encodedQ95: number;
}

export interface LawnNaipResidualExtraction {
  width: number;
  height: number;
  domain: LawnNaipResidualDomain;
  bytes: Uint8Array;
  sha256: string;
  gpuBytesIncludingMipmaps: number;
  measuredMask: Uint8Array;
  acceptedMask: Uint8Array;
  channelStats: {
    greenness: ResidualChannelStats;
    vegetatedness: ResidualChannelStats;
  };
  counts: {
    panelGridSamples: number;
    insidePanelSamples: number;
    naipCoveredSamples: number;
    validMeasurementSamples: number;
    invalidSamples: number;
    invalidByReason: Record<string, number>;
    directMeasurementCells: number;
    interpolatedCells: number;
    neutralCells: number;
  };
  diagnostics: {
    supportRadiusMeters: number;
    highPassSigmaMeters: number;
    holeFillRadiusTexels: number;
    ndviLuminanceResidualSlope: number;
    greennessLuminanceResidualSlope: number;
    ndviLuminanceResidualCorrelation: number;
    greennessLuminanceResidualCorrelation: number;
  };
}

interface SourceSample {
  it: number;
  il: number;
  t: number;
  l: number;
  luminance: number;
  ndvi: number;
  greenRedRatio: number;
  greenBlueRatio: number;
  greenness: number;
  valid: boolean;
  invalidReason: string | null;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function round(value: number, digits = 6): number {
  return Number(value.toFixed(digits));
}

export function quantile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? 0;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}

function median(values: readonly number[]): number {
  return quantile(values, 0.5);
}

function sourceInvalidReason(sample: Omit<SourceSample, "valid" | "invalidReason">): string | null {
  // The fixed thresholds are evidence masks, not visual tuning. Senescent or
  // worn bare turf is a valid channel-2 measurement, so low NDVI alone is not
  // rejected; only extreme mineral/nonvegetated NDVI is. High NDVI is woody
  // canopy. The luminance band rejects deep/penumbral tree or building shadow
  // and bright path/roof pixels; chromatic ratio guards reject red canopy,
  // blue shadow transmission, and mineral outliers.
  if (sample.ndvi <= 0.08) return "nonvegetated-mineral-low-ndvi";
  if (sample.ndvi >= 0.42) return "woody-canopy-high-ndvi";
  if (sample.luminance < 124) return "tree-or-building-shadow-and-penumbra";
  if (sample.luminance > 165) return "overbright-path-roof-or-aerial-outlier";
  if (sample.greenRedRatio < 0.92 || sample.greenRedRatio > 1.3) return "green-red-chromatic-outlier";
  if (sample.greenBlueRatio < 1.08 || sample.greenBlueRatio > 1.45) return "green-blue-shadow-or-mineral-outlier";
  return null;
}

function gpuBytesWithMipmaps(width: number, height: number, bytesPerPixel: number): number {
  let total = 0;
  let w = width;
  let h = height;
  for (;;) {
    total += w * h * bytesPerPixel;
    if (w === 1 && h === 1) break;
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
  }
  return total;
}

function normalizedGaussianBlur(
  values: Float64Array,
  valid: Uint8Array,
  width: number,
  height: number,
  spacingX: number,
  spacingY: number,
  sigmaMeters: number,
): Float64Array {
  const horizontalNumerator = new Float64Array(values.length);
  const horizontalDenominator = new Float64Array(values.length);
  const radiusX = Math.max(1, Math.ceil((sigmaMeters * 3) / spacingX));
  const sigmaX = sigmaMeters / spacingX;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let numerator = 0;
      let denominator = 0;
      for (let dx = -radiusX; dx <= radiusX; dx += 1) {
        const xx = x + dx;
        if (xx < 0 || xx >= width) continue;
        const index = y * width + xx;
        if (!valid[index]) continue;
        const weight = Math.exp(-(dx * dx) / (2 * sigmaX * sigmaX));
        numerator += values[index]! * weight;
        denominator += weight;
      }
      horizontalNumerator[y * width + x] = numerator;
      horizontalDenominator[y * width + x] = denominator;
    }
  }
  const output = new Float64Array(values.length);
  const radiusY = Math.max(1, Math.ceil((sigmaMeters * 3) / spacingY));
  const sigmaY = sigmaMeters / spacingY;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let numerator = 0;
      let denominator = 0;
      for (let dy = -radiusY; dy <= radiusY; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        const index = yy * width + x;
        if (horizontalDenominator[index]! <= 0) continue;
        const weight = Math.exp(-(dy * dy) / (2 * sigmaY * sigmaY));
        numerator += (horizontalNumerator[index]! / horizontalDenominator[index]!) * weight;
        denominator += weight;
      }
      output[y * width + x] = denominator > 0 ? numerator / denominator : 0;
    }
  }
  return output;
}

function fillSmallMeasurementHoles(
  greenness: Float64Array,
  vegetatedness: Float64Array,
  luminance: Float64Array,
  measuredMask: Uint8Array,
  width: number,
  height: number,
  spacingX: number,
  spacingY: number,
  radiusTexels: number,
): { greenness: Float64Array; vegetatedness: Float64Array; luminance: Float64Array; acceptedMask: Uint8Array; interpolatedMask: Uint8Array } {
  const filledGreenness = new Float64Array(greenness);
  const filledVegetatedness = new Float64Array(vegetatedness);
  const filledLuminance = new Float64Array(luminance);
  const acceptedMask = new Uint8Array(measuredMask);
  const interpolatedMask = new Uint8Array(measuredMask.length);
  const sigmaTexels = radiusTexels * 0.48;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (measuredMask[index]) continue;
      let weightSum = 0;
      let contributors = 0;
      let greenSum = 0;
      let ndviSum = 0;
      let lumSum = 0;
      for (let dy = -radiusTexels; dy <= radiusTexels; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -radiusTexels; dx <= radiusTexels; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= width || (dx === 0 && dy === 0)) continue;
          const sourceIndex = yy * width + xx;
          if (!measuredMask[sourceIndex]) continue;
          const distanceMeters = Math.hypot(dx * spacingX, dy * spacingY);
          const distanceTexels = Math.hypot(dx, dy);
          if (distanceTexels > radiusTexels) continue;
          const weight = Math.exp(-(distanceMeters * distanceMeters) / (2 * sigmaTexels * spacingX * sigmaTexels * spacingX));
          weightSum += weight;
          contributors += 1;
          greenSum += greenness[sourceIndex]! * weight;
          ndviSum += vegetatedness[sourceIndex]! * weight;
          lumSum += luminance[sourceIndex]! * weight;
        }
      }
      // Holes are small tree-shadow/canopy/path occlusions only. Requiring a
      // ring of independent measured support prevents extrapolation across the
      // rare large unmeasured regions; those remain exactly neutral below.
      if (contributors >= 5 && weightSum >= 0.75) {
        filledGreenness[index] = greenSum / weightSum;
        filledVegetatedness[index] = ndviSum / weightSum;
        filledLuminance[index] = lumSum / weightSum;
        acceptedMask[index] = 1;
        interpolatedMask[index] = 1;
      }
    }
  }
  return { greenness: filledGreenness, vegetatedness: filledVegetatedness, luminance: filledLuminance, acceptedMask, interpolatedMask };
}

function normalizeChannel(
  rawValues: Float64Array,
  acceptedMask: Uint8Array,
): { encoded: Uint8Array; normalized: Float64Array; stats: Omit<ResidualChannelStats, "measuredCellCount" | "interpolatedCellCount" | "neutralCellCount" | "referenceMedian"> } {
  const acceptedIndices: number[] = [];
  for (let index = 0; index < acceptedMask.length; index += 1) if (acceptedMask[index]) acceptedIndices.push(index);
  const residuals = acceptedIndices.map((index) => rawValues[index]!);
  const q05 = quantile(residuals, 0.05);
  const q50 = quantile(residuals, 0.5);
  const q95 = quantile(residuals, 0.95);
  const envelope = Math.max(Math.abs(q05), Math.abs(q95), 1e-9);
  const preClampMean = mean(residuals);
  const normalized = new Float64Array(rawValues.length);
  const normalizedAccepted: number[] = [];
  for (const index of acceptedIndices) {
    const value = clamp(rawValues[index]! / envelope, -1, 1);
    normalized[index] = value;
    normalizedAccepted.push(value);
  }
  const normalizedMean = mean(normalizedAccepted);
  for (const index of acceptedIndices) normalized[index] = clamp(normalized[index]! - normalizedMean, -1, 1);
  const centeredAccepted = acceptedIndices.map((index) => normalized[index]!);
  const recenteringMean = mean(centeredAccepted);
  // Remove the tiny second-pass mean exactly in floating point before byte
  // quantization. This is not amplitude tuning; it preserves the measured
  // quantile envelope while making the Lawn composition term zero-mean.
  for (const index of acceptedIndices) normalized[index] = clamp(normalized[index]! - recenteringMean, -1, 1);
  const finalNormalized = acceptedIndices.map((index) => normalized[index]!);
  const encoded = new Uint8Array(rawValues.length);
  encoded.fill(128);
  for (const index of acceptedIndices) {
    encoded[index] = Math.round(128 + clamp(normalized[index]!, -1, 1) * 127);
  }
  const encodedAccepted = acceptedIndices.map((index) => (encoded[index]! - 128) / 127);
  return {
    encoded,
    normalized,
    stats: {
      rawQ05: round(q05, 8),
      rawQ50: round(q50, 8),
      rawQ95: round(q95, 8),
      rawEnvelope: round(envelope, 8),
      preClampMean: round(preClampMean, 8),
      normalizedMeanBeforeEncoding: round(mean(finalNormalized), 10),
      encodedMean: round(mean(encodedAccepted), 8),
      encodedMin: Math.min(...encodedAccepted),
      encodedMax: Math.max(...encodedAccepted),
      encodedQ05: round(quantile(encodedAccepted, 0.05), 5),
      encodedQ95: round(quantile(encodedAccepted, 0.95), 5),
    },
  };
}

export function composeLawnNaipResidualTexture(input: {
  width: number;
  height: number;
  domain: LawnNaipResidualDomain;
  greenness: Float64Array;
  vegetatedness: Float64Array;
  luminance: Float64Array;
  measuredMask: Uint8Array;
}): Omit<LawnNaipResidualExtraction, "counts" | "diagnostics"> {
  const { width, height, domain } = input;
  const spacingX = (domain.tMax - domain.tMin) / width;
  const spacingY = (domain.lMax - domain.lMin) / height;
  const filled = fillSmallMeasurementHoles(
    input.greenness,
    input.vegetatedness,
    input.luminance,
    input.measuredMask,
    width,
    height,
    spacingX,
    spacingY,
    LAWN_NAIP_RESIDUAL_HOLE_RADIUS_TEXELS,
  );
  const greenBackground = normalizedGaussianBlur(filled.greenness, filled.acceptedMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS);
  const ndviBackground = normalizedGaussianBlur(filled.vegetatedness, filled.acceptedMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS);
  const lumBackground = normalizedGaussianBlur(filled.luminance, filled.acceptedMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS);
  const greenResidual = new Float64Array(input.greenness.length);
  const ndviResidual = new Float64Array(input.greenness.length);
  const lumResidual = new Float64Array(input.greenness.length);
  for (let index = 0; index < input.greenness.length; index += 1) {
    if (!filled.acceptedMask[index]) continue;
    greenResidual[index] = filled.greenness[index]! - greenBackground[index]!;
    ndviResidual[index] = filled.vegetatedness[index]! - ndviBackground[index]!;
    lumResidual[index] = filled.luminance[index]! - lumBackground[index]!;
  }
  const measuredGreennessValues: number[] = [];
  const measuredVegetatednessValues: number[] = [];
  for (let index = 0; index < input.measuredMask.length; index += 1) {
    if (!input.measuredMask[index]) continue;
    measuredGreennessValues.push(input.greenness[index]!);
    measuredVegetatednessValues.push(input.vegetatedness[index]!);
  }
  const greennessReferenceMedian = median(measuredGreennessValues);
  const vegetatednessReferenceMedian = median(measuredVegetatednessValues);
  const green = normalizeChannel(greenResidual, filled.acceptedMask);
  const ndvi = normalizeChannel(ndviResidual, filled.acceptedMask);
  const bytes = new Uint8Array(width * height * 2);
  for (let index = 0; index < width * height; index += 1) {
    bytes[index * 2] = green.encoded[index]!;
    bytes[index * 2 + 1] = ndvi.encoded[index]!;
  }
  const measuredCount = input.measuredMask.reduce((sum, value) => sum + value, 0);
  const interpolatedCount = filled.interpolatedMask.reduce((sum, value) => sum + value, 0);
  const acceptedCount = filled.acceptedMask.reduce((sum, value) => sum + value, 0);
  const cellCount = width * height;
  return {
    width,
    height,
    domain,
    bytes,
    sha256: sha256Hex(bytes),
    gpuBytesIncludingMipmaps: gpuBytesWithMipmaps(width, height, 2),
    measuredMask: input.measuredMask,
    acceptedMask: filled.acceptedMask,
    channelStats: {
      greenness: {
        measuredCellCount: measuredCount,
        referenceMedian: round(greennessReferenceMedian, 8),
        interpolatedCellCount: interpolatedCount,
        neutralCellCount: cellCount - acceptedCount,
        ...green.stats,
      },
      vegetatedness: {
        measuredCellCount: measuredCount,
        referenceMedian: round(vegetatednessReferenceMedian, 8),
        interpolatedCellCount: interpolatedCount,
        neutralCellCount: cellCount - acceptedCount,
        ...ndvi.stats,
      },
    },
  };
}

export function extractLawnNaipResidual(world: WorldSnapshot, grid: NaipSampleGrid): LawnNaipResidualExtraction {
  const axis = lawnAxis(world);
  if (!axis) throw new Error("Lawn axis unavailable");
  const width = LAWN_NAIP_RESIDUAL_WIDTH;
  const height = LAWN_NAIP_RESIDUAL_HEIGHT;
  const domain = {
    tMin: LAWN_NAIP_RESIDUAL_T_MIN,
    tMax: LAWN_NAIP_RESIDUAL_T_MAX,
    lMin: LAWN_NAIP_RESIDUAL_L_MIN,
    lMax: LAWN_NAIP_RESIDUAL_L_MAX,
  };
  const step = LAWN_NAIP_RESIDUAL_SOURCE_STEP_METERS;
  const tCount = Math.ceil((domain.tMax - domain.tMin) / step);
  const lCount = Math.floor((domain.lMax - domain.lMin) / step) + 1;
  const sourceSamples: SourceSample[] = [];
  const invalidByReason: Record<string, number> = {};
  let insidePanelSamples = 0;
  let naipCoveredSamples = 0;
  let validMeasurementSamples = 0;
  for (let it = 0; it < tCount; it += 1) {
    for (let il = 0; il < lCount; il += 1) {
      const t = domain.tMin + it * step;
      const l = domain.lMin + il * step;
      insidePanelSamples += 1;
      const [x, z] = axisPoint(axis as LawnAxis, t, l);
      const r = sampleNaipGridLocal(grid, x, z, 0, world.origin);
      const g = sampleNaipGridLocal(grid, x, z, 1, world.origin);
      const b = sampleNaipGridLocal(grid, x, z, 2, world.origin);
      const nir = sampleNaipGridLocal(grid, x, z, 3, world.origin);
      if (r === undefined || g === undefined || b === undefined || nir === undefined) {
        invalidByReason["outside-naip-window"] = (invalidByReason["outside-naip-window"] ?? 0) + 1;
        continue;
      }
      naipCoveredSamples += 1;
      const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
      const ndvi = (nir - r) / Math.max(1, nir + r);
      const greenRedRatio = g / Math.max(1, r);
      const greenBlueRatio = g / Math.max(1, b);
      const base = {
        it,
        il,
        t,
        l,
        luminance,
        ndvi,
        greenRedRatio,
        greenBlueRatio,
        greenness: 0.5 * (Math.log(greenRedRatio) + Math.log(greenBlueRatio)),
      };
      const invalidReason = sourceInvalidReason(base);
      if (invalidReason) invalidByReason[invalidReason] = (invalidByReason[invalidReason] ?? 0) + 1;
      else validMeasurementSamples += 1;
      sourceSamples.push({ ...base, valid: invalidReason === null, invalidReason });
    }
  }
  const greenness = new Float64Array(width * height);
  const vegetatedness = new Float64Array(width * height);
  const luminance = new Float64Array(width * height);
  const measuredMask = new Uint8Array(width * height);
  const radius = LAWN_NAIP_RESIDUAL_SUPPORT_RADIUS_METERS;
  const supportRadiusSteps = Math.ceil(radius / step);
  const byT = new Map<number, SourceSample[]>();
  for (const sample of sourceSamples) {
    const list = byT.get(sample.it);
    if (list) list.push(sample);
    else byT.set(sample.it, [sample]);
  }
  for (let iy = 0; iy < height; iy += 1) {
    for (let ix = 0; ix < width; ix += 1) {
      const centerT = domain.tMin + ((ix + 0.5) / width) * (domain.tMax - domain.tMin);
      const centerL = domain.lMin + ((iy + 0.5) / height) * (domain.lMax - domain.lMin);
      const centerIt = Math.floor((centerT - domain.tMin) / step);
      const valid: SourceSample[] = [];
      let supportCount = 0;
      for (let it = Math.max(0, centerIt - supportRadiusSteps); it <= Math.min(tCount - 1, centerIt + supportRadiusSteps); it += 1) {
        for (const sample of byT.get(it) ?? []) {
          const dt = sample.t - centerT;
          if (Math.abs(dt) > radius + step * 0.51) continue;
          const dl = sample.l - centerL;
          if (Math.abs(dl) > radius + step * 0.51) continue;
          if (dt * dt + dl * dl > radius * radius) continue;
          supportCount += 1;
          if (sample.valid) valid.push(sample);
        }
      }
      if (valid.length >= MIN_VALID_SAMPLES_PER_CELL && valid.length / Math.max(1, supportCount) >= MIN_VALID_SUPPORT_FRACTION) {
        const index = iy * width + ix;
        greenness[index] = median(valid.map((sample) => sample.greenness));
        vegetatedness[index] = median(valid.map((sample) => sample.ndvi));
        luminance[index] = median(valid.map((sample) => sample.luminance));
        measuredMask[index] = 1;
      }
    }
  }
  const composed = composeLawnNaipResidualTexture({ width, height, domain, greenness, vegetatedness, luminance, measuredMask });
  const greennessResiduals: number[] = [];
  const ndviResiduals: number[] = [];
  const lumResiduals: number[] = [];
  // Diagnostic only: recompute high-passed luminance covariance against the
  // already encoded NDVI residual. The runtime does not copy luminance pixels.
  const spacingX = (domain.tMax - domain.tMin) / width;
  const spacingY = (domain.lMax - domain.lMin) / height;
  const filled = fillSmallMeasurementHoles(greenness, vegetatedness, luminance, measuredMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HOLE_RADIUS_TEXELS);
  const greenBackgroundDiagnostic = normalizedGaussianBlur(filled.greenness, filled.acceptedMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS);
  const ndviBackground = normalizedGaussianBlur(filled.vegetatedness, filled.acceptedMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS);
  const lumBackground = normalizedGaussianBlur(filled.luminance, filled.acceptedMask, width, height, spacingX, spacingY, LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS);
  for (let index = 0; index < width * height; index += 1) {
    if (!filled.acceptedMask[index]) continue;
    greennessResiduals.push(filled.greenness[index]! - greenBackgroundDiagnostic[index]!);
    ndviResiduals.push(filled.vegetatedness[index]! - ndviBackground[index]!);
    lumResiduals.push(filled.luminance[index]! - lumBackground[index]!);
  }
  const regression = (xValues: readonly number[], yValues: readonly number[]) => {
    const xMean = mean(xValues);
    const yMean = mean(yValues);
    let covariance = 0;
    let xVariance = 0;
    let yVariance = 0;
    for (let index = 0; index < xValues.length; index += 1) {
      covariance += (xValues[index]! - xMean) * (yValues[index]! - yMean);
      xVariance += (xValues[index]! - xMean) ** 2;
      yVariance += (yValues[index]! - yMean) ** 2;
    }
    return {
      slope: xVariance > 0 ? covariance / xVariance : 0,
      correlation: xVariance > 0 && yVariance > 0 ? covariance / Math.sqrt(xVariance * yVariance) : 0,
    };
  };
  const ndviLuminance = regression(ndviResiduals, lumResiduals);
  const greennessLuminance = regression(greennessResiduals, lumResiduals);
  return {
    ...composed,
    counts: {
      panelGridSamples: tCount * lCount,
      insidePanelSamples,
      naipCoveredSamples,
      validMeasurementSamples,
      invalidSamples: insidePanelSamples - validMeasurementSamples,
      invalidByReason,
      directMeasurementCells: measuredMask.reduce((sum, value) => sum + value, 0),
      interpolatedCells: composed.channelStats.greenness.interpolatedCellCount,
      neutralCells: composed.channelStats.greenness.neutralCellCount,
    },
    diagnostics: {
      supportRadiusMeters: radius,
      highPassSigmaMeters: LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS,
      holeFillRadiusTexels: LAWN_NAIP_RESIDUAL_HOLE_RADIUS_TEXELS,
      ndviLuminanceResidualSlope: round(ndviLuminance.slope, 4),
      greennessLuminanceResidualSlope: round(greennessLuminance.slope, 4),
      ndviLuminanceResidualCorrelation: round(ndviLuminance.correlation, 5),
      greennessLuminanceResidualCorrelation: round(greennessLuminance.correlation, 5),
    },
  };
}

function base64Encode(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

function generatedModuleSource(extraction: LawnNaipResidualExtraction): string {
  const base64 = base64Encode(extraction.bytes);
  return `import * as THREE from "three";

// Generated by scripts/build-lawn-naip-residual.ts. Do not hand-edit.
// Measured USDA NAIP public-domain residual evidence; source imagery is not
// embedded here, only quantile-normalized zero-mean Lawn composition residuals.
export const LAWN_NAIP_RESIDUAL_WIDTH = ${extraction.width};
export const LAWN_NAIP_RESIDUAL_HEIGHT = ${extraction.height};
export const LAWN_NAIP_RESIDUAL_T_MIN = ${extraction.domain.tMin};
export const LAWN_NAIP_RESIDUAL_T_MAX = ${extraction.domain.tMax};
export const LAWN_NAIP_RESIDUAL_L_MIN = ${extraction.domain.lMin};
export const LAWN_NAIP_RESIDUAL_L_MAX = ${extraction.domain.lMax};
export const LAWN_NAIP_RESIDUAL_GREENNESS_ENVELOPE = ${extraction.channelStats.greenness.rawEnvelope};
export const LAWN_NAIP_RESIDUAL_VEGETATEDNESS_ENVELOPE = ${extraction.channelStats.vegetatedness.rawEnvelope};
export const LAWN_NAIP_RESIDUAL_VEGETATEDNESS_REFERENCE_MEDIAN = ${extraction.channelStats.vegetatedness.referenceMedian};
export const LAWN_NAIP_RESIDUAL_SHA256 = "${extraction.sha256}";
export const LAWN_NAIP_RESIDUAL_GPU_BYTES_WITH_MIPS = ${extraction.gpuBytesIncludingMipmaps};
export const LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS = ${LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS};
export const LAWN_NAIP_RESIDUAL_GENERATOR_VERSION = "${LAWN_NAIP_RESIDUAL_GENERATOR_VERSION}";
export const LAWN_NAIP_RESIDUAL_TILE = "${NAIP_TILE_BASE_NAME}";
export const LAWN_NAIP_RESIDUAL_ACQUISITION_DATE = "${NAIP_ACQUISITION_DATE}";

const encoded = "${base64}";
const byteText = globalThis.atob(encoded);
export const LAWN_NAIP_RESIDUAL_BYTES = Uint8Array.from(byteText, (character) => character.charCodeAt(0));

let sharedTexture: THREE.DataTexture | null = null;

/** Synchronously embedded two-channel residual field. It is available at module
 * initialization, so there is no fetch/decode activation edge or post-reveal
 * pop-in. R is the zero-mean green/chromatic-ratio residual; G is the zero-mean
 * NDVI vegetatedness residual, both quantized against their measured q05/q95
 * envelopes. Invalid occluded/unmeasured cells are encoded exactly neutral. */
export function lawnNaipResidualTexture(): THREE.DataTexture {
  if (!sharedTexture) {
    sharedTexture = new THREE.DataTexture(
      LAWN_NAIP_RESIDUAL_BYTES,
      LAWN_NAIP_RESIDUAL_WIDTH,
      LAWN_NAIP_RESIDUAL_HEIGHT,
      THREE.RGFormat,
      THREE.UnsignedByteType,
    );
    sharedTexture.name = "uva-lawn-naip-measured-composition-residual-v1";
    sharedTexture.colorSpace = THREE.NoColorSpace;
    sharedTexture.wrapS = THREE.ClampToEdgeWrapping;
    sharedTexture.wrapT = THREE.ClampToEdgeWrapping;
    sharedTexture.magFilter = THREE.LinearFilter;
    sharedTexture.minFilter = THREE.LinearMipmapLinearFilter;
    sharedTexture.generateMipmaps = true;
    sharedTexture.anisotropy = 1;
    sharedTexture.needsUpdate = true;
  }
  return sharedTexture;
}
`;
}

function manifestFor(extraction: LawnNaipResidualExtraction, cacheManifest: unknown, outputPath: string) {
  const sourceManifest = cacheManifest as {
    sample?: { sha256?: string; width?: number; height?: number; pixelSizeMeters?: number };
    tile?: { stacItemId?: string; acquisitionDate?: string; imageUrl?: string; license?: string };
  };
  return {
    schemaVersion: 1,
    generator: LAWN_NAIP_RESIDUAL_GENERATOR_VERSION,
    deterministic: true,
    source: {
      license: NAIP_LICENSE_NAME,
      attribution: NAIP_ATTRIBUTION,
      tile: NAIP_TILE_BASE_NAME,
      stacItemId: NAIP_STAC_ITEM_ID,
      acquisitionDate: NAIP_ACQUISITION_DATE,
      imageUrl: NAIP_TILE_IMAGE_URL,
      cacheSample: sourceManifest.sample ?? null,
      note: "Only residual green-ratio and NDVI composition bytes are embedded. Raw aerial luminance, photographic blade detail, paths, roofs, tree shadows, and building shadows are not copied.",
    },
    lawnAxisBounds: {
      ...extraction.domain,
      basis: "measured OSM Lawn axis already used by world generation; x axis texture coordinate is chainage t, y axis texture coordinate is lateral l",
    },
    sampleSpacing: {
      sourceStepMeters: LAWN_NAIP_RESIDUAL_SOURCE_STEP_METERS,
      supportRadiusMeters: LAWN_NAIP_RESIDUAL_SUPPORT_RADIUS_METERS,
      highPassSigmaMeters: LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS,
      intendedSpatialBandMeters: "approximately 2-20 m after source-support integration and broad-background subtraction",
    },
    masks: {
      vegetated: "0.08 < NDVI < 0.42; the lower bound rejects only extreme mineral/nonvegetated pixels while deliberately retaining senescent/worn bare-turf measurements, and the upper bound rejects woody canopy",
      shadowAndExposure: "124 <= sRGB luminance <= 165 rejects deep/penumbral tree/building shadow and bright path/roof/aerial outliers; luminance is a mask only, never an output channel",
      chromatic: "0.92 <= green/red <= 1.30 and 1.08 <= green/blue <= 1.45 reject red canopy, nonvegetated mineral, blue-shadow, and chromatic outliers while retaining warm worn turf",
      cellSupport: `at least ${MIN_VALID_SAMPLES_PER_CELL} valid 0.6 m samples and at least ${MIN_VALID_SUPPORT_FRACTION} valid support fraction inside a ${LAWN_NAIP_RESIDUAL_SUPPORT_RADIUS_METERS} m radius`,
      holeFill: `${LAWN_NAIP_RESIDUAL_HOLE_RADIUS_TEXELS}-texel maximum small-occlusion interpolation using only measured neighboring cells; unsupported holes encode exactly neutral`,
      reasonPrecedence: "invalidByReason is a deterministic first-match census in sourceInvalidReason order; thresholds are mask criteria, not visual amplitude inputs",
    },
    registrationControl: {
      method: "unshifted local-world -> world projection -> EPSG:26917 -> source pixel sample, exactly the zero-shift path established by data/reports/naip-ortho-evidence.v1.json",
      sourcePixelSizeMeters: 0.6,
      zeroShiftWithinOneSourcePixel: true,
      priorEvidence: "coarse RGB contrast peak exactly at zero shift and tiepoint residual 0 m in naip-ortho-evidence.v1.json",
    },
    counts: extraction.counts,
    quantilesAndZeroMean: extraction.channelStats,
    shaderUnitConversion: "greenness residuals are reapplied in their native log-ratio units; NDVI residuals are divided by the measured maintained-turf referenceMedian only to express relative vegetatedness departure before chroma application",
    shaderBoundaryFadeMeters: LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS,
    diagnostics: extraction.diagnostics,
    output: {
      path: outputPath,
      dimensions: [extraction.width, extraction.height],
      format: "RG8 unsigned byte DataTexture",
      rawBytes: extraction.bytes.byteLength,
      embeddedBase64Bytes: Math.ceil(extraction.bytes.byteLength / 3) * 4,
      gpuBytesIncludingMipmaps: extraction.gpuBytesIncludingMipmaps,
      sha256: extraction.sha256,
      networkPublicTextureBytesAdded: 0,
      textureObjectsAdded: 1,
    },
  };
}

async function main(): Promise<void> {
  const outArg = process.argv.find((arg) => arg.startsWith("--out="));
  const manifestArg = process.argv.find((arg) => arg.startsWith("--manifest="));
  const outputPath = outArg ? path.resolve(outArg.slice("--out=".length)) : path.resolve("src/game/render/lawn-naip-residual.ts");
  const manifestPath = manifestArg ? path.resolve(manifestArg.slice("--manifest=".length)) : null;
  const world = JSON.parse(await readFile("public/data/world.json", "utf8")) as WorldSnapshot;
  const cacheDir = path.join(process.cwd(), ".artifacts", "cache", "naip");
  await acquireNaipRotundaSample({ cacheDir, worldOrigin: world.origin });
  const { sample, manifest } = await loadNaipSampleFromCache(cacheDir, world.origin);
  const extraction = extractLawnNaipResidual(world, sample);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, generatedModuleSource(extraction));
  if (manifestPath) {
    await mkdir(path.dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(manifestFor(extraction, manifest, path.relative(process.cwd(), outputPath)), null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify({
    outputPath,
    manifestPath,
    sha256: extraction.sha256,
    gpuBytesIncludingMipmaps: extraction.gpuBytesIncludingMipmaps,
    counts: extraction.counts,
    channelStats: extraction.channelStats,
    diagnostics: extraction.diagnostics,
  }, null, 2)}\n`);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
