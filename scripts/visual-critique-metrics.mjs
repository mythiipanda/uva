/**
 * Deterministic visual-critique metrics. These functions are deliberately
 * dependency-free so the same implementation is testable in Node and usable on
 * normalized RGBA pixels decoded by the proof browser.
 */

export const CRITIQUE_METRICS_SCHEMA_VERSION = 1;
export const NORMALIZED_WIDTH = 320;
export const NORMALIZED_HEIGHT = 200;

function round5(value) {
  return Number((Number.isFinite(value) ? value : 0).toFixed(5));
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function histogramIntersection(a, b) {
  const count = Math.min(a.length, b.length);
  let sum = 0;
  for (let index = 0; index < count; index += 1) sum += Math.min(a[index] ?? 0, b[index] ?? 0);
  return clamp01(sum);
}

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values, center = mean(values)) {
  if (values.length === 0) return 0;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / values.length);
}

function pushBin(histogram, value, bins) {
  const index = Math.min(bins - 1, Math.max(0, Math.floor(clamp01(value) * bins)));
  histogram[index] += 1;
}

function normalizeHistogram(histogram, total) {
  return histogram.map((value) => round5(total === 0 ? 0 : value / total));
}

/**
 * Analyze normalized RGBA pixels. All classifiers are intentionally simple,
 * deterministic color/spatial heuristics rather than semantic AI labels.
 *
 * @param {{data: Uint8Array|Uint8ClampedArray, width: number, height: number}} image
 */
export function analyzeRgbaPixels(image) {
  const { data, width, height } = image;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error("analyzeRgbaPixels requires positive integer dimensions");
  }
  if (data.length !== width * height * 4) throw new Error(`RGBA length mismatch: expected ${width * height * 4}, got ${data.length}`);

  const pixelCount = width * height;
  const luminance = new Float32Array(pixelCount);
  const chroma = new Float32Array(pixelCount);
  const rgbHistogram = new Array(64).fill(0);
  const luminanceHistogram = new Array(16).fill(0);
  const chromaHistogram = new Array(16).fill(0);
  const luminanceValues = [];
  const chromaValues = [];
  let sky = 0;
  let vegetation = 0;
  let warmBuilding = 0;
  let paleBuilding = 0;
  let ground = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      const r = data[offset] / 255;
      const g = data[offset + 1] / 255;
      const b = data[offset + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const delta = max - min;
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      let hue = 0;
      if (delta > 0) {
        if (max === r) hue = 60 * (((g - b) / delta) % 6);
        else if (max === g) hue = 60 * ((b - r) / delta + 2);
        else hue = 60 * ((r - g) / delta + 4);
        if (hue < 0) hue += 360;
      }
      const saturation = max === 0 ? 0 : delta / max;
      luminance[pixel] = lum;
      chroma[pixel] = delta;
      luminanceValues.push(lum);
      chromaValues.push(delta);
      const ri = Math.min(3, Math.floor(r * 4));
      const gi = Math.min(3, Math.floor(g * 4));
      const bi = Math.min(3, Math.floor(b * 4));
      rgbHistogram[ri * 16 + gi * 4 + bi] += 1;
      pushBin(luminanceHistogram, lum, 16);
      pushBin(chromaHistogram, delta, 16);

      const inSkyBand = y < height * 0.68;
      const isSky = inSkyBand && hue >= 185 && hue <= 255 && saturation >= 0.1 && max >= 0.32;
      const isVegetation = !isSky && hue >= 65 && hue <= 175 && saturation >= 0.14 && max <= 0.9;
      const isWarmBuilding = !isSky && !isVegetation && (hue < 58 || hue >= 345) && saturation >= 0.11 && max >= 0.14;
      const isPaleBuilding = !isSky && !isVegetation && !isWarmBuilding && saturation < 0.18 && lum > 0.42;
      if (isSky) sky += 1;
      if (isVegetation) vegetation += 1;
      if (isWarmBuilding) warmBuilding += 1;
      if (isPaleBuilding) paleBuilding += 1;
      const inGroundBand = y >= height * 0.45;
      const groundTone = (hue >= 18 && hue <= 115 && saturation >= 0.06) || (saturation < 0.16 && lum < 0.72);
      if (inGroundBand && !isSky && groundTone) ground += 1;
    }
  }

  // Sobel edge magnitude/orientation plus high-frequency Laplacian energy.
  let edgeCount = 0;
  let edgeSamples = 0;
  let horizontalEdges = 0;
  let verticalEdges = 0;
  let diagonalEdges = 0;
  let gradientSum = 0;
  let laplacianSum = 0;
  let laplacianSquareSum = 0;
  let interiorSamples = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const gx =
        -luminance[index - width - 1] - 2 * luminance[index - 1] - luminance[index + width - 1]
        + luminance[index - width + 1] + 2 * luminance[index + 1] + luminance[index + width + 1];
      const gy =
        -luminance[index - width - 1] - 2 * luminance[index - width] - luminance[index - width + 1]
        + luminance[index + width - 1] + 2 * luminance[index + width] + luminance[index + width + 1];
      const magnitude = Math.sqrt(gx * gx + gy * gy) / 8;
      gradientSum += magnitude;
      edgeSamples += 1;
      if (magnitude >= 0.09) {
        edgeCount += 1;
        const absX = Math.abs(gx);
        const absY = Math.abs(gy);
        if (absX > absY * 1.6) verticalEdges += 1; // vertical image edge produced by horizontal gradient
        else if (absY > absX * 1.6) horizontalEdges += 1;
        else diagonalEdges += 1;
      }
      const laplacian = Math.abs(4 * luminance[index] - luminance[index - 1] - luminance[index + 1] - luminance[index - width] - luminance[index + width]);
      laplacianSum += laplacian;
      laplacianSquareSum += laplacian * laplacian;
      interiorSamples += 1;
    }
  }

  // Flat-region share uses non-overlapping 16x16 blocks. A block is blank-flat
  // only when both luminance and chroma are almost invariant.
  const blockSize = 16;
  let flatBlocks = 0;
  let blocks = 0;
  for (let blockY = 0; blockY + blockSize <= height; blockY += blockSize) {
    for (let blockX = 0; blockX + blockSize <= width; blockX += blockSize) {
      let minLum = 1;
      let maxLum = 0;
      let minChroma = 1;
      let maxChroma = 0;
      for (let y = 0; y < blockSize; y += 1) {
        for (let x = 0; x < blockSize; x += 1) {
          const index = (blockY + y) * width + blockX + x;
          minLum = Math.min(minLum, luminance[index]);
          maxLum = Math.max(maxLum, luminance[index]);
          minChroma = Math.min(minChroma, chroma[index]);
          maxChroma = Math.max(maxChroma, chroma[index]);
        }
      }
      if (maxLum - minLum < 0.025 && maxChroma - minChroma < 0.025) flatBlocks += 1;
      blocks += 1;
    }
  }

  const lumMean = mean(luminanceValues);
  const chromaMean = mean(chromaValues);
  const building = warmBuilding + paleBuilding;
  return {
    schemaVersion: CRITIQUE_METRICS_SCHEMA_VERSION,
    width,
    height,
    colorHistogram: normalizeHistogram(rgbHistogram, pixelCount),
    luminance: {
      mean: round5(lumMean),
      standardDeviation: round5(standardDeviation(luminanceValues, lumMean)),
      histogram: normalizeHistogram(luminanceHistogram, pixelCount),
    },
    chroma: {
      mean: round5(chromaMean),
      standardDeviation: round5(standardDeviation(chromaValues, chromaMean)),
      histogram: normalizeHistogram(chromaHistogram, pixelCount),
    },
    edges: {
      density: round5(edgeSamples === 0 ? 0 : edgeCount / edgeSamples),
      gradientMean: round5(edgeSamples === 0 ? 0 : gradientSum / edgeSamples),
      orientation: {
        horizontalShare: round5(edgeCount === 0 ? 0 : horizontalEdges / edgeCount),
        verticalShare: round5(edgeCount === 0 ? 0 : verticalEdges / edgeCount),
        diagonalShare: round5(edgeCount === 0 ? 0 : diagonalEdges / edgeCount),
      },
    },
    texture: {
      highFrequencyMean: round5(interiorSamples === 0 ? 0 : laplacianSum / interiorSamples),
      highFrequencyRms: round5(interiorSamples === 0 ? 0 : Math.sqrt(laplacianSquareSum / interiorSamples)),
    },
    proportions: {
      skyShare: round5(sky / pixelCount),
      vegetationShare: round5(vegetation / pixelCount),
      groundShare: round5(ground / pixelCount),
      buildingShare: round5(building / pixelCount),
      warmBuildingShare: round5(warmBuilding / pixelCount),
      paleBuildingShare: round5(paleBuilding / pixelCount),
    },
    blankFlatRegionShare: round5(blocks === 0 ? 0 : flatBlocks / blocks),
    classifierDefinitions: {
      sky: "upper 68% band, hue 185-255, saturation >= .10, value >= .32",
      vegetation: "hue 65-175, saturation >= .14, value <= .90 after sky exclusion",
      building: "warm hue <58 or >=345 with saturation >= .11, plus pale low-saturation luminance > .42; heuristic material share, not semantic segmentation",
      ground: "lower 55% band with green/brown/gray ground tones after sky exclusion",
      blankFlatRegion: "16x16 blocks with luminance and chroma ranges both below .025",
    },
  };
}

function relativeDifference(a, b) {
  const denominator = Math.max(Math.abs(a), Math.abs(b), 0.00001);
  return Math.abs(a - b) / denominator;
}

/**
 * Compare two metric objects. Similarities are in [0,1]; differences are positive.
 */
export function compareMetrics(reference, capture) {
  const colorHistogramSimilarity = histogramIntersection(reference.colorHistogram, capture.colorHistogram);
  const luminanceHistogramSimilarity = histogramIntersection(reference.luminance.histogram, capture.luminance.histogram);
  const chromaHistogramSimilarity = histogramIntersection(reference.chroma.histogram, capture.chroma.histogram);
  const proportions = {};
  for (const key of ["skyShare", "vegetationShare", "groundShare", "buildingShare", "warmBuildingShare", "paleBuildingShare"]) {
    proportions[key] = {
      reference: reference.proportions[key],
      capture: capture.proportions[key],
      absoluteDifference: round5(Math.abs(reference.proportions[key] - capture.proportions[key])),
    };
  }
  const comparison = {
    colorHistogramSimilarity: round5(colorHistogramSimilarity),
    luminanceHistogramSimilarity: round5(luminanceHistogramSimilarity),
    chromaHistogramSimilarity: round5(chromaHistogramSimilarity),
    luminanceMeanDifference: round5(Math.abs(reference.luminance.mean - capture.luminance.mean)),
    luminanceStdDifference: round5(Math.abs(reference.luminance.standardDeviation - capture.luminance.standardDeviation)),
    chromaMeanDifference: round5(Math.abs(reference.chroma.mean - capture.chroma.mean)),
    edgeDensityRelativeDifference: round5(relativeDifference(reference.edges.density, capture.edges.density)),
    edgeGradientRelativeDifference: round5(relativeDifference(reference.edges.gradientMean, capture.edges.gradientMean)),
    highFrequencyRelativeDifference: round5(relativeDifference(reference.texture.highFrequencyMean, capture.texture.highFrequencyMean)),
    blankFlatRegionAbsoluteDifference: round5(Math.abs(reference.blankFlatRegionShare - capture.blankFlatRegionShare)),
    orientationDifferences: {
      horizontal: round5(Math.abs(reference.edges.orientation.horizontalShare - capture.edges.orientation.horizontalShare)),
      vertical: round5(Math.abs(reference.edges.orientation.verticalShare - capture.edges.orientation.verticalShare)),
      diagonal: round5(Math.abs(reference.edges.orientation.diagonalShare - capture.edges.orientation.diagonalShare)),
    },
    proportions,
  };

  // Advisory semantic/material fidelity score. It is deliberately not a hard
  // release gate in v1 because the reference viewpoints are approximate and
  // the classifiers are color/spatial heuristics rather than semantic vision.
  const proportionPenalty = mean(Object.values(proportions).map((item) => item.absoluteDifference)) * 100;
  const penalty =
    (1 - colorHistogramSimilarity) * 18
    + (1 - luminanceHistogramSimilarity) * 12
    + (1 - chromaHistogramSimilarity) * 10
    + Math.min(1, comparison.edgeDensityRelativeDifference) * 16
    + Math.min(1, comparison.highFrequencyRelativeDifference) * 14
    + proportionPenalty * 0.2
    + Math.min(1, comparison.blankFlatRegionAbsoluteDifference * 2) * 10;
  comparison.advisorySimilarityScore = round5(Math.max(0, 100 - penalty));
  comparison.gaps = critiqueGaps(reference, capture, comparison);
  return comparison;
}

export function critiqueGaps(reference, capture, comparison = compareMetrics(reference, capture)) {
  const gaps = [];
  const add = (id, severity, message) => gaps.push({ id, severity, message });
  if (comparison.colorHistogramSimilarity < 0.45) add("color-palette", "advisory", `color histogram intersection is low (${comparison.colorHistogramSimilarity}); material palette differs from reference`);
  if (comparison.luminanceHistogramSimilarity < 0.55) add("luminance-distribution", "advisory", `luminance distribution similarity is low (${comparison.luminanceHistogramSimilarity}); lighting/value structure differs`);
  if (comparison.chromaHistogramSimilarity < 0.55) add("chroma-distribution", "advisory", `chroma distribution similarity is low (${comparison.chromaHistogramSimilarity}); saturation/material color richness differs`);
  if (comparison.edgeDensityRelativeDifference > 0.55) add("edge-density", "advisory", `edge density differs by ${comparison.edgeDensityRelativeDifference}; facade/vegetation detail frequency is not aligned`);
  if (comparison.highFrequencyRelativeDifference > 0.55) add("texture-energy", "advisory", `high-frequency texture energy differs by ${comparison.highFrequencyRelativeDifference}; microtexture is missing or excessive`);
  if (comparison.proportions.skyShare.absoluteDifference > 0.18) add("sky-proportion", "advisory", `sky share differs by ${comparison.proportions.skyShare.absoluteDifference}`);
  if (comparison.proportions.groundShare.absoluteDifference > 0.18) add("ground-proportion", "advisory", `ground share differs by ${comparison.proportions.groundShare.absoluteDifference}`);
  if (comparison.proportions.buildingShare.absoluteDifference > 0.2) add("building-proportion", "advisory", `building share differs by ${comparison.proportions.buildingShare.absoluteDifference}`);
  if (capture.blankFlatRegionShare > 0.35) add("capture-flatness", "advisory", `${capture.blankFlatRegionShare} of capture is blank-flat 16x16 area; large untextured regions remain`);
  return gaps;
}

/** Hard capture-quality failures. Semantic mismatch remains advisory in v1. */
export function hardCaptureFailures({ captureMetrics, screenshotBytes, collisionCircleHits, collisionCapsuleHits, consoleErrorCount, pageErrorCount, referenceReady, groundErrorMeters = null, terrainMaxLocalDeltaMeters = null }) {
  const failures = [];
  if (referenceReady !== true) failures.push("reference-unavailable");
  if (!captureMetrics) failures.push("capture-metrics-unavailable");
  if (!(screenshotBytes > 20000)) failures.push("screenshot-too-small-or-blank");
  if ((collisionCircleHits ?? 1) > 0 || (collisionCapsuleHits ?? 1) > 0) failures.push("collision-at-capture-position");
  if ((consoleErrorCount ?? 1) > 0) failures.push("console-errors");
  if ((pageErrorCount ?? 1) > 0) failures.push("page-errors");
  if (groundErrorMeters == null || groundErrorMeters > 0.15) failures.push("grounding-mismatch");
  if (terrainMaxLocalDeltaMeters == null || terrainMaxLocalDeltaMeters > 0.75) failures.push("terrain-unstable-at-capture-position");
  if (captureMetrics) {
    if (captureMetrics.blankFlatRegionShare > 0.68) failures.push("capture-mostly-blank-flat");
    if (captureMetrics.edges.density < 0.002) failures.push("capture-has-no-detectable-edges");
  }
  return failures;
}
