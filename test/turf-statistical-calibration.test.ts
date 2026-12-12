import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Deterministic shader-twin statistics for the exact near-carrier calibration.
 * This is not a renderer screenshot oracle and does not claim physical
 * radiometry; it reproduces the procedural field at 1 mm samples over the
 * audit's 0.512 m reference patch so statistical regressions are machine
 * testable without a browser.
 */

const fract = (value: number) => value - Math.floor(value);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

function hash12(x: number, y: number): number {
  let px = fract(x * 0.1031);
  let py = fract(y * 0.1031);
  let pz = px;
  const dot = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += dot;
  py += dot;
  pz += dot;
  return fract((px + py) * pz);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash12(ix, iy);
  const b = hash12(ix + 1, iy);
  const c = hash12(ix, iy + 1);
  const d = hash12(ix + 1, iy + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

interface CarrierSample {
  fiber: number;
  fill: number;
  tone: number;
  dry: number;
  sparse: number;
}

function sampleCarrier(x: number, z: number, calibrated: boolean): CarrierSample {
  const layNoise = valueNoise(x * (calibrated ? 1.45 : 2.7) + 2.8, z * (calibrated ? 1.45 : 2.7) + 7.4);
  const layAngle = layNoise * Math.PI * 2;
  const layX = Math.cos(layAngle);
  const layY = Math.sin(layAngle);
  const densityNoise = valueNoise(x * 0.85 + 9.4, z * 0.85 + 3.6);
  const density = (calibrated ? 0.72 : 0.62) + smoothstep(0.18, 0.86, densityNoise) * (calibrated ? 0.28 : 0.38);
  let signed = 0;
  let coverage = 0;
  for (let layer = 0; layer < 3; layer += 1) {
    const seedOffset = layer === 0 ? [17.1, 3.7] : layer === 1 ? [5.9, 23.3] : [29.7, 11.1];
    const weight = layer === 0 ? 0.46 : layer === 1 ? 0.32 : 0.16;
    const frequency = 48 - layer * 10.5;
    const gridX = x * frequency + seedOffset[0]!;
    const gridY = z * frequency + seedOffset[1]!;
    const cellX = Math.floor(gridX);
    const cellY = Math.floor(gridY);
    const jitterX = hash12(cellX * 1.927 + seedOffset[0]! + 3.1, cellY * 1.927 + seedOffset[1]! + 8.2) - 0.5;
    const jitterY = hash12(cellX * 2.531 + seedOffset[1]! + 6.7, cellY * 2.531 + seedOffset[0]! + 1.9) - 0.5;
    const uvX = fract(gridX) - 0.5 - jitterX * 0.34;
    const uvY = fract(gridY) - 0.5 - jitterY * 0.34;
    const shapeSeed = hash12(cellX + seedOffset[0]!, cellY + seedOffset[1]!);
    const formSeed = hash12(cellX * 2.173 + seedOffset[1]! + 13.4, cellY * 2.173 + seedOffset[0]! + 5.2);
    const toneSeed = hash12(cellX * 1.618034 + seedOffset[1]! + 4.2, cellY * 1.618034 + seedOffset[0]! + 9.6);
    const angle = shapeSeed * Math.PI * 2 + layer * 1.718;
    let directionX = Math.cos(angle);
    let directionY = Math.sin(angle);
    if (directionX * layX + directionY * layY < 0) {
      directionX = -directionX;
      directionY = -directionY;
    }
    const layBlend = calibrated ? 0.3 : 0.38;
    directionX = directionX * (1 - layBlend) + layX * layBlend + 0.00001;
    directionY = directionY * (1 - layBlend) + layY * layBlend;
    const directionLength = Math.hypot(directionX, directionY);
    directionX /= directionLength;
    directionY /= directionLength;
    const acrossX = -directionY;
    const acrossY = directionX;
    const localX = uvX * directionX + uvY * directionY;
    const localY = uvX * acrossX + uvY * acrossY;
    const halfLength = 0.28 + formSeed * 0.14;
    const width = 0.075 + shapeSeed * 0.07;
    const curve = (toneSeed - 0.5) * 0.1 * localX * localX;
    const core = clamp(1 - Math.abs(localY + curve) / Math.max(width, 0.001), 0, 1);
    const end = clamp(1 - Math.abs(localX) / Math.max(halfLength, 0.001), 0, 1);
    const taper = smoothstep(0, 0.34, end);
    const shape = smoothstep(0.04, 0.58, core) * taper;
    // Neutral sun orientation, matching the audit's statistical twin rather
    // than a time-of-day lighting claim.
    const bladeTone = (toneSeed - 0.5) * 0.68;
    signed += shape * bladeTone * weight * density;
    coverage = Math.max(coverage, shape * weight * density);
  }
  const contrast = signed * (calibrated ? 0.88 : 1.05) + (coverage - (calibrated ? 0.18 : 0.15)) * (calibrated ? 0.68 : 0.52);
  const fiber = clamp(contrast, -0.68, 0.68);
  const toneBroad = valueNoise(x * 0.38 + 6.2, z * 0.38 + 2.8);
  const toneClose = valueNoise(x * 1.15 + 2.4, z * 1.15 + 8.9);
  const tone = (toneBroad - 0.5) * 0.62 + (toneClose - 0.5) * 0.3;
  const dryBroad = valueNoise(x * 0.21 + 12.7, z * 0.21 + 4.4);
  const dryClose = valueNoise(x * 1.05 + 4.8, z * 1.05 + 11.6);
  const dryScale = calibrated ? 1.9 : 2.8;
  const dryClamp = calibrated ? 0.24 : 0.38;
  const dry = clamp(((dryBroad - 0.5) * 0.55 + (dryClose - 0.5) * 0.45) * dryScale, -dryClamp, dryClamp);
  let fill = 0;
  if (calibrated) {
    const fillX = x * 0.8660254 - z * 0.5;
    const fillY = x * 0.5 + z * 0.8660254;
    const fillNoise = valueNoise(fillX * 180 + 31.7, fillY * 180 + 9.2);
    const tips = smoothstep(0.5, 0.95, fillNoise);
    const gaps = 1 - smoothstep(0.05, 0.5, fillNoise);
    fill = tips * 0.62 - gaps * 0.82 + 0.045;
  }
  return { fiber, fill, tone, dry, sparse: 0.81 - density };
}

function carrierLuminance(sample: CarrierSample, calibrated: boolean): number {
  const baseR = 0.15896;
  const baseG = 0.32314;
  const baseB = 0.06848;
  const scalar = 1 + sample.fiber * 0.72 + sample.fill * 0.42 + sample.tone * 0.16 + sample.dry * 0.14 - sample.sparse * 0.035;
  const sparseR = calibrated ? 0.06 : 0.14;
  const sparseG = calibrated ? 0.035 : 0.055;
  const sparseB = calibrated ? 0.16 : 0.21;
  const red = baseR * scalar
    * (1.08 + sample.dry * 0.28 + sample.sparse * sparseR)
    * (1 + sample.tone * 0.03 + sample.fiber * 0.038)
    * (1 + sample.fill * 0.035)
    + 0.019 * sample.fiber;
  const green = baseG * scalar
    * (0.948 - sample.dry * 0.08 - sample.sparse * sparseG)
    + 0.034 * sample.fiber;
  const blue = baseB * scalar
    * (0.91 - sample.dry * 0.38 - sample.sparse * sparseB)
    * (1 - sample.tone * 0.034 - sample.fiber * 0.046)
    * (1 - sample.fill * 0.045)
    + 0.0016 * sample.fiber;
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function sampleField(calibrated: boolean): Float64Array {
  const size = 512;
  const field = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      field[y * size + x] = carrierLuminance(sampleCarrier((x + 0.5) / 1000, (y + 0.5) / 1000, calibrated), calibrated);
    }
  }
  return field;
}

function quantile(values: Float64Array, fraction: number): number {
  const sorted = Array.from(values).sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))]!;
}

function measureField(field: Float64Array) {
  const size = 512;
  const q10 = quantile(field, 0.1);
  const q50 = quantile(field, 0.5);
  const q90 = quantile(field, 0.9);
  // Fixed 9 mm box detrending through a summed-area table.
  const integralWidth = size + 1;
  const integral = new Float64Array(integralWidth * integralWidth);
  for (let y = 0; y < size; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < size; x += 1) {
      rowSum += field[y * size + x]!;
      integral[(y + 1) * integralWidth + x + 1] = integral[y * integralWidth + x + 1]! + rowSum;
    }
  }
  const detrended = new Float64Array(size * size);
  let squareSum = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.max(0, x - 4);
      const x1 = Math.min(size - 1, x + 4);
      const y0 = Math.max(0, y - 4);
      const y1 = Math.min(size - 1, y + 4);
      const sum = integral[(y1 + 1) * integralWidth + x1 + 1]!
        - integral[y0 * integralWidth + x1 + 1]!
        - integral[(y1 + 1) * integralWidth + x0]!
        + integral[y0 * integralWidth + x0]!;
      const residual = field[y * size + x]! - sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
      detrended[y * size + x] = residual;
      squareSum += residual * residual;
    }
  }
  const cropStart = 64;
  const cropEnd = size - 64;
  // Correlation length is measured on the luminance field itself, not the
  // deliberately high-passed residual; the fixed detrending kernel introduces
  // an artificial negative lobe that would shorten the apparent correlation.
  let mean = 0;
  let count = 0;
  for (let y = cropStart; y < cropEnd; y += 1) {
    for (let x = cropStart; x < cropEnd; x += 1) {
      mean += field[y * size + x]!;
      count += 1;
    }
  }
  mean /= count;
  let variance = 0;
  for (let y = cropStart; y < cropEnd; y += 1) {
    for (let x = cropStart; x < cropEnd; x += 1) {
      const centered = field[y * size + x]! - mean;
      variance += centered * centered;
    }
  }
  variance /= count;
  const correlationAtLag = (lag: number) => {
    let sum = 0;
    let lagCount = 0;
    for (let y = cropStart; y < cropEnd; y += 1) {
      for (let x = cropStart; x + lag < cropEnd; x += 1) {
        sum += (field[y * size + x]! - mean) * (field[y * size + x + lag]! - mean);
        lagCount += 1;
      }
    }
    return sum / lagCount / variance;
  };
  const crossing = (threshold: number) => {
    for (let lag = 1; lag <= 30; lag += 1) {
      if (correlationAtLag(lag) < threshold) return lag;
    }
    return 30;
  };
  return {
    q10,
    q50,
    q90,
    p50OverP10: q50 / q10,
    p90OverP50: q90 / q50,
    highPassRms: Math.sqrt(squareSum / field.length) / q50,
    corr50Mm: crossing(0.5),
    corr20Mm: crossing(0.2),
  };
}

describe("procedural turf statistical calibration", () => {
  it("locks the audit-specified exact shader constants in source", () => {
    const groundCover = readFileSync("src/game/world/groundCover.ts", "utf8");
    const materials = readFileSync("src/game/render/materials.ts", "utf8");
    for (const expected of [
      "uvaTurfP * 1.45 + vec2(2.8, 7.4)",
      "mix(uvaTurfAlignedDirection, uvaTurfLayDirection, 0.30)",
      "0.72 + smoothstep(0.18, 0.86, uvaTurfDensityNoise) * 0.28",
      "uvaTurfFiberSigned * 0.88 + (uvaTurfFiberCoverage - 0.18) * 0.68",
      ") * 1.55, -0.18, 0.18)",
      "uvaTurfMowingParams",
      "vUvaTurfWear",
      "uvaTurfMowingCentered",
      "uvaTurfSparseCentered * 0.06",
      "uvaTurfSparseCentered * 0.035",
      "uvaTurfSparseCentered * 0.16",
      "uvaTurfFillUv * 180.0 + vec2(31.7, 9.2)",
      "uvaTurfFillTips * 0.62 - uvaTurfFillGaps * 0.82 + 0.045",
    ]) {
      expect(groundCover).toContain(expected);
    }
    for (const expected of [
      "uvaTurfFiberDash(uvaTurfP, 27.0, vec2(4.1, 9.3))",
      "uvaTurfFiberDash(uvaTurfP, 37.5, vec2(11.7, 3.4))",
      "uvaTurfFillUv * 48.0 + vec2(9.4, 2.2)",
      "uvaLawnMowing * 0.046, 1.0 + uvaLawnMowing * 0.04, 1.0 + uvaLawnMowing * 0.027",
    ]) {
      expect(materials).toContain(expected);
    }
  });

  it("meets the audit close-reference distribution, high-pass, and correlation gates", () => {
    const before = measureField(sampleField(false));
    const after = measureField(sampleField(true));
    expect(before.highPassRms).toBeGreaterThan(0.03);
    expect(before.highPassRms).toBeLessThan(0.07);
    expect(after.highPassRms).toBeGreaterThanOrEqual(0.08);
    expect(after.highPassRms).toBeLessThanOrEqual(0.22);
    expect(after.highPassRms / before.highPassRms).toBeGreaterThanOrEqual(1.6);
    expect(after.highPassRms / before.highPassRms).toBeLessThanOrEqual(3.2);
    expect(after.p50OverP10).toBeGreaterThanOrEqual(1.15);
    expect(after.p90OverP50).toBeGreaterThanOrEqual(1.12);
    expect(after.corr50Mm).toBeGreaterThanOrEqual(3);
    expect(after.corr50Mm).toBeLessThanOrEqual(6);
    expect(after.corr20Mm).toBeGreaterThanOrEqual(5);
    expect(after.corr20Mm).toBeLessThanOrEqual(9);
  });
});
