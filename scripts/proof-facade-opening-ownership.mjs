import { chromium } from "@playwright/test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "mat7-opening-ownership";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = [
  "--use-angle=vulkan",
  "--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
const args = process.argv.slice(2);

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner"))
          ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim()
          : "unknown";
        throw new Error(
          `timed out waiting for browser proof lock owned by ${owner}`,
        );
      }
      await sleep(750);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(LOCK_DIR);
  } catch {
    // Another lane may legitimately acquire the lock immediately after release.
  }
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function exactView(
  id,
  note,
  x,
  z,
  targetX,
  targetZ,
  pitch,
  crop,
  architectural = false,
) {
  return { id, note, x, z, targetX, targetZ, pitch, crop, architectural };
}

const viewFilter = process.env.UVA_PROOF_VIEWS
  ? new Set(process.env.UVA_PROOF_VIEWS.split(","))
  : null;
const allViews = [
  exactView(
    "close-new-cabell-brick",
    "close New Cabell brick: course-bounded running-bond vertical joints, restrained 82 mm bed joints, unit tone variation, trim and openings at walking distance",
    -135.0,
    370.0,
    -130.9,
    360.1,
    0,
    { x0: 0.16, y0: 0.12, x1: 0.88, y1: 0.82 },
    true,
  ),
  exactView(
    "mid-cobb-commerce-brick",
    "midrange Cobb/Commerce brick facade: vertical joints must minify into brick/mineral tone rather than continuous full-height barcode striping",
    29.0,
    306.0,
    38.0,
    328.0,
    0,
    { x0: 0.36, y0: 0.14, x1: 0.94, y1: 0.62 },
    true,
  ),
  exactView(
    "distant-central-lawn-commerce",
    "distant Central Lawn toward Commerce context: brick masses should settle into coherent mineral brick tone with no facade-scale barcode or moire",
    -66.0,
    156.0,
    -55.0,
    285.0,
    0,
    { x0: 0.44, y0: 0.34, x1: 0.96, y1: 0.6 },
    true,
  ),
];
const views = viewFilter
  ? allViews.filter((view) => viewFilter.has(view.id))
  : allViews;

async function analyzeScreenshotPixels(page, screenshot, crop) {
  return page.evaluate(
    async ({ pngBase64, region }) => {
      const image = new globalThis.Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d canvas context");
      context.drawImage(image, 0, 0);
      const x0 = Math.max(0, Math.floor(image.width * region.x0));
      const x1 = Math.min(image.width, Math.ceil(image.width * region.x1));
      const y0 = Math.max(0, Math.floor(image.height * region.y0));
      const y1 = Math.min(image.height, Math.ceil(image.height * region.y1));
      const width = x1 - x0;
      const height = y1 - y0;
      const data = context.getImageData(x0, y0, width, height).data;
      const luminance = new Float32Array(width * height);
      const materialClass = new Uint8Array(width * height);
      let meanR = 0;
      let meanG = 0;
      let meanB = 0;
      let meanLum = 0;
      let paleLowChroma = 0;
      let paleTrim = 0;
      let paleTrimLum = 0;
      let warmBrick = 0;
      let mineral = 0;
      let green = 0;
      for (let pixel = 0; pixel < width * height; pixel += 1) {
        const offset = pixel * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const chroma = maximum - minimum;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        luminance[pixel] = lum;
        meanR += r;
        meanG += g;
        meanB += b;
        meanLum += lum;
        const isPaleLowChroma = minimum > 0.16 && lum > 0.27 && chroma < 0.18;
        const isPaleTrim = minimum > 0.3 && lum > 0.4 && chroma < 0.13;
        const isBrick =
          r > 0.15 &&
          r > g * 1.14 &&
          g > b * 0.98 &&
          r - b > 0.055 &&
          lum < 0.78;
        const isMineral =
          minimum > 0.18 && lum > 0.2 && lum < 0.7 && chroma < 0.16;
        // Dark asphalt remains a mineral hardscape even in tree shadow. Keep a
        // narrow neutral/blue-edge classifier so soil, brick, and green shade do
        // not leak into the material-detail residual measurement.
        const isShadowedAsphalt =
          minimum > 0.035 &&
          lum > 0.055 &&
          lum < 0.36 &&
          chroma < 0.09 &&
          b >= r * 0.96 &&
          g >= r * 0.9;
        const isGreen = g > r * 1.03 && g > b * 1.08;
        if (isPaleLowChroma) paleLowChroma += 1;
        if (isPaleTrim) {
          paleTrim += 1;
          paleTrimLum += lum;
        }
        if (isBrick) warmBrick += 1;
        if (isMineral || isShadowedAsphalt) mineral += 1;
        if (isGreen) green += 1;
        materialClass[pixel] = isBrick
          ? 1
          : isMineral || isShadowedAsphalt
            ? 2
            : isGreen
              ? 3
              : 0;
      }

      let highFrequencySum = 0;
      let highFrequencySamples = 0;
      let residualSum = 0;
      let residualSamples = 0;
      let materialResidualSum = 0;
      let materialResidualSamples = 0;
      let brickResidualSum = 0;
      let brickResidualSamples = 0;
      let hardscapeResidualSum = 0;
      let hardscapeResidualSamples = 0;
      let vegetationResidualSum = 0;
      let vegetationResidualSamples = 0;
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const index = y * width + x;
          const horizontal =
            Math.abs(
              (luminance[index + 1] ?? 0) - (luminance[index - 1] ?? 0),
            ) * 0.5;
          const vertical =
            Math.abs(
              (luminance[index + width] ?? 0) - (luminance[index - width] ?? 0),
            ) * 0.5;
          highFrequencySum += (horizontal + vertical) * 0.5;
          highFrequencySamples += 1;
          let neighborSum = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx === 0 && dy === 0) continue;
              neighborSum += luminance[(y + dy) * width + x + dx] ?? 0;
            }
          }
          const residual = Math.abs((luminance[index] ?? 0) - neighborSum / 8);
          residualSum += residual;
          residualSamples += 1;
          if (materialClass[index] !== 0) {
            materialResidualSum += residual;
            materialResidualSamples += 1;
          }
          if (materialClass[index] === 1) {
            brickResidualSum += residual;
            brickResidualSamples += 1;
          } else if (materialClass[index] === 2) {
            hardscapeResidualSum += residual;
            hardscapeResidualSamples += 1;
          } else if (materialClass[index] === 3) {
            vegetationResidualSum += residual;
            vegetationResidualSamples += 1;
          }
        }
      }

      // Explicit barcode mechanism probe: collapse luminance vertically, remove
      // the broad 9-column architectural trend, then measure adjacent-column
      // energy and narrowband periodic energy at 4-32 px periods. Full-height
      // vertical mortar lines are coherent down the facade and therefore raise
      // these metrics; course-bounded running bond interrupts that coherence.
      const columnMean = new Float32Array(width);
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let y = 0; y < height; y += 1)
          sum += luminance[y * width + x] ?? 0;
        columnMean[x] = sum / height;
      }
      const detrendedColumn = new Float32Array(width);
      for (let x = 0; x < width; x += 1) {
        let trend = 0;
        let count = 0;
        for (let dx = -4; dx <= 4; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          trend += columnMean[xx];
          count += 1;
        }
        detrendedColumn[x] = columnMean[x] - trend / Math.max(1, count);
      }
      let verticalColumnDeltaSum = 0;
      for (let x = 1; x < width; x += 1)
        verticalColumnDeltaSum += Math.abs(
          detrendedColumn[x] - detrendedColumn[x - 1],
        );

      // Mechanism-specific vertical mortar continuity probe. A narrow vertical
      // joint is darker than both horizontal neighbors; horizontal bed joints do
      // not pass that test because their horizontal neighbors are dark too. For
      // each column, measure the longest consecutive run of that signal. Full-
      // height barcode joints produce facade-scale runs, while running-bond
      // segments are bounded to the projected 82 mm course height.
      const verticalJointRunMaxByColumn = [];
      const verticalJointSignal = new Float32Array(width * height);
      let verticalJointSignalSum = 0;
      let verticalJointSignalSamples = 0;
      for (let x = 1; x < width - 1; x += 1) {
        let run = 0;
        let maxRun = 0;
        for (let y = 1; y < height - 1; y += 1) {
          const index = y * width + x;
          const center = luminance[index] ?? 0;
          const sideMinimum = Math.min(
            luminance[index - 1] ?? 0,
            luminance[index + 1] ?? 0,
          );
          const jointSignal = Math.max(0, sideMinimum - center);
          verticalJointSignal[index] = jointSignal;
          verticalJointSignalSum += jointSignal;
          verticalJointSignalSamples += 1;
          if (jointSignal > 0.0015) {
            run += 1;
            maxRun = Math.max(maxRun, run);
          } else {
            run = 0;
          }
        }
        verticalJointRunMaxByColumn.push(maxRun);
      }
      const sortedVerticalJointRuns = [...verticalJointRunMaxByColumn].sort(
        (a, b) => a - b,
      );
      const verticalJointRunP80 =
        sortedVerticalJointRuns.length === 0
          ? 0
          : (sortedVerticalJointRuns[
              Math.min(
                sortedVerticalJointRuns.length - 1,
                Math.floor((sortedVerticalJointRuns.length - 1) * 0.8),
              )
            ] ?? 0);
      const verticalJointRunMean =
        verticalJointRunMaxByColumn.length === 0
          ? 0
          : verticalJointRunMaxByColumn.reduce((sum, value) => sum + value, 0) /
            verticalJointRunMaxByColumn.length;

      // Aperture/mortar pinstripes are narrow dark-center vertical line signals.
      // Broad real architecture (window masses, trim, downspouts, columns) must
      // remain visible, so the legacy luminance spectrum is corroborating rather
      // than diagnostic. Collapse only the narrow-line signal vertically and
      // measure its 4-32 px periodic energy; this isolates compressed barcode
      // striping from legitimate large-scale facade rhythm.
      const verticalLineColumn = new Float32Array(width);
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let y = 0; y < height; y += 1)
          sum += verticalJointSignal[y * width + x] ?? 0;
        verticalLineColumn[x] = sum / height;
      }
      let verticalLineMean = 0;
      for (let x = 0; x < width; x += 1)
        verticalLineMean += verticalLineColumn[x];
      verticalLineMean /= Math.max(1, width);
      for (let x = 0; x < width; x += 1)
        verticalLineColumn[x] -= verticalLineMean;
      let verticalLineStripeAmplitudeSum = 0;
      let verticalLineStripeAmplitudeMax = 0;
      let verticalLineStripePeriods = 0;
      for (let period = 4; period <= 32; period += 1) {
        let cosine = 0;
        let sine = 0;
        const omega = (Math.PI * 2) / period;
        for (let x = 0; x < width; x += 1) {
          cosine += verticalLineColumn[x] * Math.cos(omega * x);
          sine += verticalLineColumn[x] * Math.sin(omega * x);
        }
        const amplitude =
          (2 * Math.sqrt(cosine * cosine + sine * sine)) /
          width /
          Math.max(0.03, meanLum / Math.max(1, width * height));
        verticalLineStripeAmplitudeSum += amplitude;
        verticalLineStripeAmplitudeMax = Math.max(
          verticalLineStripeAmplitudeMax,
          amplitude,
        );
        verticalLineStripePeriods += 1;
      }

      let periodicStripeAmplitudeSum = 0;
      let periodicStripeAmplitudeMax = 0;
      let periodicStripePeriods = 0;
      for (let period = 4; period <= 32; period += 1) {
        let cosine = 0;
        let sine = 0;
        const omega = (Math.PI * 2) / period;
        for (let x = 0; x < width; x += 1) {
          cosine += detrendedColumn[x] * Math.cos(omega * x);
          sine += detrendedColumn[x] * Math.sin(omega * x);
        }
        const amplitude =
          (2 * Math.sqrt(cosine * cosine + sine * sine)) /
          width /
          Math.max(0.03, meanLum / Math.max(1, width * height));
        periodicStripeAmplitudeSum += amplitude;
        periodicStripeAmplitudeMax = Math.max(
          periodicStripeAmplitudeMax,
          amplitude,
        );
        periodicStripePeriods += 1;
      }

      const blockStats = (blockSize) => {
        const ranges = [];
        const means = [];
        for (let by = 0; by + blockSize <= height; by += blockSize) {
          for (let bx = 0; bx + blockSize <= width; bx += blockSize) {
            let minimum = 1;
            let maximum = 0;
            let sum = 0;
            for (let y = 0; y < blockSize; y += 1) {
              for (let x = 0; x < blockSize; x += 1) {
                const value = luminance[(by + y) * width + bx + x] ?? 0;
                minimum = Math.min(minimum, value);
                maximum = Math.max(maximum, value);
                sum += value;
              }
            }
            ranges.push(maximum - minimum);
            means.push(sum / (blockSize * blockSize));
          }
        }
        const mean = (values) =>
          values.length === 0
            ? 0
            : values.reduce((total, value) => total + value, 0) / values.length;
        const meanOfMeans = mean(means);
        const variance =
          means.length === 0
            ? 0
            : means.reduce(
                (total, value) => total + (value - meanOfMeans) ** 2,
                0,
              ) / means.length;
        return { rangeMean: mean(ranges), meanStd: Math.sqrt(variance) };
      };
      const blocks8 = blockStats(8);
      const blocks24 = blockStats(24);
      const sampleCount = width * height;
      const metric = (value) => Number(value.toFixed(6));
      return {
        width: image.width,
        height: image.height,
        crop: region,
        sampleCount,
        meanR: metric(meanR / sampleCount),
        meanG: metric(meanG / sampleCount),
        meanB: metric(meanB / sampleCount),
        meanLum: metric(meanLum / sampleCount),
        warmBrickShare: metric(warmBrick / sampleCount),
        mineralShare: metric(mineral / sampleCount),
        greenShare: metric(green / sampleCount),
        paleLowChromaShare: metric(paleLowChroma / sampleCount),
        paleTrimShare: metric(paleTrim / sampleCount),
        paleTrimMeanLum: metric(paleTrim === 0 ? 0 : paleTrimLum / paleTrim),
        highFrequencyMean: metric(
          highFrequencySum / Math.max(1, highFrequencySamples),
        ),
        residualHighFrequencyMean: metric(
          residualSum / Math.max(1, residualSamples),
        ),
        materialResidualHighFrequencyMean: metric(
          materialResidualSum / Math.max(1, materialResidualSamples),
        ),
        brickResidualHighFrequencyMean: metric(
          brickResidualSum / Math.max(1, brickResidualSamples),
        ),
        hardscapeResidualHighFrequencyMean: metric(
          hardscapeResidualSum / Math.max(1, hardscapeResidualSamples),
        ),
        vegetationResidualHighFrequencyMean: metric(
          vegetationResidualSum / Math.max(1, vegetationResidualSamples),
        ),
        verticalColumnDeltaMean: metric(
          verticalColumnDeltaSum / Math.max(1, width - 1),
        ),
        verticalJointSignalMean: metric(
          verticalJointSignalSum / Math.max(1, verticalJointSignalSamples),
        ),
        verticalJointRunMeanPx: metric(verticalJointRunMean),
        verticalJointRunP80Px: metric(verticalJointRunP80),
        periodicVerticalStripeEnergyMean: metric(
          periodicStripeAmplitudeSum / Math.max(1, periodicStripePeriods),
        ),
        periodicVerticalStripeEnergyMax: metric(periodicStripeAmplitudeMax),
        verticalLineStripeEnergyMean: metric(
          verticalLineStripeAmplitudeSum /
            Math.max(1, verticalLineStripePeriods),
        ),
        verticalLineStripeEnergyMax: metric(verticalLineStripeAmplitudeMax),
        localContrastMean: metric(blocks8.rangeMean),
        broadPatchRangeMean24: metric(blocks24.rangeMean),
        broadPatchStd24: metric(blocks24.meanStd),
      };
    },
    { pngBase64: screenshot.toString("base64"), region: crop },
  );
}

function summarizePerf(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return { samples: 0 };
  const durations = samples
    .map((sample) => sample.durationMs ?? 0)
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  const webgl = samples
    .map((sample) => sample.phases?.["webgl-render"] ?? 0)
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  const pick = (values, q) =>
    values.length === 0
      ? 0
      : (values[
          Math.min(values.length - 1, Math.floor((values.length - 1) * q))
        ] ?? 0);
  const mean = (values) =>
    values.length === 0
      ? 0
      : values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    samples: samples.length,
    frameMeanMs: round(mean(durations), 4),
    frameP50Ms: round(pick(durations, 0.5), 4),
    frameP95Ms: round(pick(durations, 0.95), 4),
    webglMeanMs: round(mean(webgl), 4),
    webglP50Ms: round(pick(webgl, 0.5), 4),
    webglP95Ms: round(pick(webgl, 0.95), 4),
  };
}

async function captureMode(captureArgs) {
  const [rawUrl, outDir, label = "after"] = captureArgs;
  if (!rawUrl || !outDir) {
    console.error(
      "usage: npx tsx scripts/proof-facade-opening-ownership.mjs <url> <out-dir> [label]\n       npx tsx scripts/proof-facade-opening-ownership.mjs --compare <before-json> <after-json> <out-dir>",
    );
    process.exit(2);
  }
  const world = JSON.parse(
    await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"),
  );
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  await mkdir(outDir, { recursive: true });
  await acquireBrowserProofLock();
  process.once("exit", releaseBrowserProofLock);
  const consoleErrors = [];
  const pageErrors = [];
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const analysisPage = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const landmarkIds = world.landmarks.map((landmark) => landmark.id);
  await page.addInitScript((discoveredLandmarks) => {
    window.localStorage.setItem(
      "uva-simulator:interface",
      JSON.stringify({
        version: 2,
        state: {
          settings: {
            qualityPreference: "high",
            season: "autumn",
            timeOfDay: "day",
            sound: false,
            reducedMotion: true,
            firstPerson: true,
          },
          customization: {
            displayName: "Proof",
            skinTone: "#C68642",
            shirtColor: "#E57200",
            pantsColor: "#232D4B",
            hat: "cap",
          },
          discoveredLandmarks,
          foundMarks: [],
        },
      }),
    );
  }, landmarkIds);

  const proofUrl = new URL(rawUrl);
  proofUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  proofUrl.searchParams.set("uvaPerfAttrib", "ring");
  proofUrl.searchParams.set("uvaPerfAttribCapacity", "240");
  const webglBackend = await page.evaluate(() => {
    const canvas = globalThis.document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) return { available: false };
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      available: true,
      vendor: debugInfo
        ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL)
        : gl.getParameter(gl.VENDOR),
      renderer: debugInfo
        ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER),
    };
  });
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /enter the grounds/i })
    .first()
    .waitFor({ state: "visible", timeout: 90000 });
  await page.evaluate(() => {
    const button = [...globalThis.document.querySelectorAll("button")].find(
      (candidate) => /enter the grounds/i.test(candidate.textContent ?? ""),
    );
    if (!button) throw new Error("Enter the Grounds button unavailable");
    button.click();
  });
  await page.waitForFunction(
    () => Boolean(window.__UVA_PERF__?.getPlayer?.()),
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({
      enabled: true,
      capacity: 240,
    });
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
  });

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      await page.evaluate(
        ({ delta }) => {
          const canvas = globalThis.document.querySelector("canvas");
          if (!canvas) throw new Error("game canvas unavailable");
          const startX = 640;
          const startY = 400;
          canvas.dispatchEvent(
            new globalThis.PointerEvent("pointerdown", {
              bubbles: true,
              pointerId: 77,
              pointerType: "mouse",
              button: 0,
              clientX: startX,
              clientY: startY,
            }),
          );
          const steps = 8;
          for (let step = 1; step <= steps; step += 1) {
            globalThis.dispatchEvent(
              new globalThis.PointerEvent("pointermove", {
                bubbles: true,
                pointerId: 77,
                pointerType: "mouse",
                clientX: startX,
                clientY: startY + (delta * step) / steps,
              }),
            );
          }
          globalThis.dispatchEvent(
            new globalThis.PointerEvent("pointerup", {
              bubbles: true,
              pointerId: 77,
              pointerType: "mouse",
              button: 0,
              clientX: startX,
              clientY: startY + delta,
            }),
          );
        },
        { delta: deltaPixels },
      );
      await page.waitForTimeout(160);
    }
    currentPitch = targetPitch;
  }

  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(
      ({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
        window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
        window.__UVA_PERF__?.resetPerfAttribution?.();
      },
      { x: view.x, z: view.z, yaw, groundY },
    );
    await setPitch(view.pitch);
    // Lazy terrain tiles and baked shadow refreshes settle asynchronously after
    // a teleport. Geometry count alone is insufficient: the one-frame shadow
    // re-render adds draw calls/triangles to renderer.info even when the visible
    // scene is unchanged. Wait for geometry residency to stabilize and for the
    // recent attribution frames to be free of shadow passes and tile rebuilds
    // before measuring renderer cost.
    await page.waitForTimeout(700);
    let previousGeometryCount = -1;
    let stableGeometryReads = 0;
    for (
      let settleRead = 0;
      settleRead < 18 && stableGeometryReads < 3;
      settleRead += 1
    ) {
      await page.waitForTimeout(180);
      const settleState = await page.evaluate(() => ({
        geometryCount:
          window.__UVA_PERF__?.getRendererInfo?.().geometries ?? -1,
        recentFrames: (
          window.__UVA_PERF__?.getPerfAttribution?.().samples ?? []
        )
          .slice(-4)
          .map((sample) => ({
            shadowRenderIncluded: sample.shadowRenderIncluded === true,
            terrainTileRebuilds: sample.counters?.terrainTileRebuilds ?? 0,
          })),
      }));
      const framesStable =
        settleState.recentFrames.length >= 3 &&
        settleState.recentFrames.every(
          (sample) =>
            !sample.shadowRenderIncluded && sample.terrainTileRebuilds === 0,
        );
      if (settleState.geometryCount === previousGeometryCount && framesStable)
        stableGeometryReads += 1;
      else stableGeometryReads = 0;
      previousGeometryCount = settleState.geometryCount;
    }
    // Read renderer cost immediately once the settled state is reached. The
    // screenshot encode can take long enough for an unrelated baked-shadow or
    // LOD refresh to land in a later frame; those asynchronous passes are not
    // material cost and must not contaminate the shader-only renderer delta.
    const state = await page.evaluate(
      () =>
        new Promise((resolve) => {
          window.__UVA_PERF__?.resetPerfAttribution?.();
          const rendererSamples = [];
          let settledFrames = 0;
          const finish = () => {
            const modeValue = (values) => {
              const counts = new Map();
              for (const value of values)
                counts.set(value, (counts.get(value) ?? 0) + 1);
              const winners = [...counts.entries()]
                .filter(([, count]) => count === Math.max(...counts.values()))
                .map(([value]) => value)
                .sort((a, b) => a - b);
              return winners[0] ?? 0;
            };
            const renderer = {
              calls: modeValue(
                rendererSamples.map((sample) => sample.calls ?? 0),
              ),
              triangles: modeValue(
                rendererSamples.map((sample) => sample.triangles ?? 0),
              ),
              geometries: modeValue(
                rendererSamples.map((sample) => sample.geometries ?? 0),
              ),
              textures: modeValue(
                rendererSamples.map((sample) => sample.textures ?? 0),
              ),
              programs: modeValue(
                rendererSamples.map((sample) => sample.programs ?? 0),
              ),
            };
            resolve({
              player: window.__UVA_PERF__?.getPlayer() ?? null,
              renderer,
              rendererSamples,
              quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
              capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
              perfSamples:
                window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
            });
          };
          const readFrame = () => {
            if (settledFrames < 7)
              rendererSamples.push(
                window.__UVA_PERF__?.getRendererInfo() ?? {},
              );
            settledFrames += 1;
            if (settledFrames >= 24) finish();
            else globalThis.requestAnimationFrame(readFrame);
          };
          globalThis.requestAnimationFrame(readFrame);
        }),
    );
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({
      path: path.join(outDir, filename),
      timeout: 60000,
    });
    const fileStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(
      analysisPage,
      screenshot,
      view.crop,
    );
    const circleHits = collision
      .resolveCircle(view.x, view.z, 0.62, groundY)
      .map((hit) => hit.id);
    const capsuleHits = collision
      .resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95)
      .map((hit) => hit.id);
    const raycastGroundY = collision.raycastDown(view.x, view.z, 100);
    const roofDelta = raycastGroundY === null ? null : raycastGroundY - groundY;
    results.push({
      id: view.id,
      note: view.note,
      architectural: view.architectural,
      file: filename,
      bytes: fileStats.size,
      x: view.x,
      z: view.z,
      targetX: view.targetX,
      targetZ: view.targetZ,
      yaw: round(yaw, 8),
      pitch: view.pitch,
      groundY: round(groundY, 5),
      raycastGroundY: raycastGroundY === null ? null : round(raycastGroundY, 5),
      roofDelta: roofDelta === null ? null : round(roofDelta, 5),
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation:
        raycastGroundY === null ||
        Math.abs(roofDelta) > 0.03 ||
        circleHits.length > 0 ||
        capsuleHits.length > 0,
      player: state.player,
      renderer: state.renderer,
      rendererSamples: state.rendererSamples,
      quality: state.quality,
      capture: state.capture,
      perf: summarizePerf(state.perfSamples),
      pixels,
    });
  }
  await browser.close();
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    url: proofUrl.toString(),
    outDir: path.resolve(outDir),
    label,
    webglBackend,
    consoleErrors,
    pageErrors,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation)
        .length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map(
        (result) => result.renderer?.triangles ?? 0,
      ),
      rendererPrograms: results.map((result) => result.renderer?.programs ?? 0),
    },
    views: results,
  };
  const summaryPath = path.join(outDir, `${label}-facade-minification.json`);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify({ summaryPath, totals: summary.totals, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2)}\n`,
  );
  if (
    consoleErrors.length > 0 ||
    pageErrors.length > 0 ||
    summary.totals.collisionViolations > 0
  )
    process.exitCode = 1;
}

async function compareMode(compareArgs) {
  const [beforeJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!beforeJsonPath || !afterJsonPath || !outDir) {
    console.error(
      "usage: npx tsx scripts/proof-facade-opening-ownership.mjs --compare <before-json> <after-json> <out-dir>",
    );
    process.exit(2);
  }
  const before = JSON.parse(await readFile(beforeJsonPath, "utf8"));
  const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
  await mkdir(outDir, { recursive: true });
  // Pixel acceptance must compare the same full-size PNG evidence rather than
  // trusting potentially stale embedded summaries. Recomputing here also keeps
  // before captures comparable when the material-class definition is tightened
  // (notably shadowed asphalt, which is still mineral hardscape).
  const analysisBrowser = await chromium.launch({
    headless: true,
    args: VULKAN_ARGS,
  });
  const analysisPage = await analysisBrowser.newPage({
    viewport: { width: 320, height: 200 },
  });
  const rows = [];
  for (const afterView of after.views) {
    const beforeView = before.views.find(
      (candidate) => candidate.id === afterView.id,
    );
    if (!beforeView) {
      rows.push({
        id: afterView.id,
        comparable: false,
        reason: "missing-before-view",
      });
      continue;
    }
    const crop =
      views.find((candidate) => candidate.id === afterView.id)?.crop ??
      afterView.pixels?.crop ??
      beforeView.pixels?.crop;
    const beforeImage = await readFile(
      path.resolve(before.outDir, beforeView.file),
    );
    const afterImage = await readFile(
      path.resolve(after.outDir, afterView.file),
    );
    const bp = crop
      ? await analyzeScreenshotPixels(analysisPage, beforeImage, crop)
      : (beforeView.pixels ?? {});
    const ap = crop
      ? await analyzeScreenshotPixels(analysisPage, afterImage, crop)
      : (afterView.pixels ?? {});
    const ratio = (afterValue, beforeValue) =>
      beforeValue > 0
        ? round((afterValue - beforeValue) / beforeValue, 6)
        : null;
    const delta = (key) => round((ap[key] ?? 0) - (bp[key] ?? 0), 6);
    const maxRgbShift = Math.max(
      Math.abs(delta("meanR")),
      Math.abs(delta("meanG")),
      Math.abs(delta("meanB")),
    );
    const perfBefore = beforeView.perf?.webglP50Ms ?? 0;
    const perfAfter = afterView.perf?.webglP50Ms ?? 0;
    rows.push({
      id: afterView.id,
      comparable: true,
      architectural: afterView.architectural === true,
      beforeFile: path.resolve(before.outDir, beforeView.file),
      afterFile: path.resolve(after.outDir, afterView.file),
      pixelMetrics: {
        residualHighFrequencyIncrease: ratio(
          ap.residualHighFrequencyMean ?? 0,
          bp.residualHighFrequencyMean ?? 0,
        ),
        materialResidualHighFrequencyIncrease: ratio(
          ap.materialResidualHighFrequencyMean ?? 0,
          bp.materialResidualHighFrequencyMean ?? 0,
        ),
        hardscapeResidualHighFrequencyIncrease: ratio(
          ap.hardscapeResidualHighFrequencyMean ?? 0,
          bp.hardscapeResidualHighFrequencyMean ?? 0,
        ),
        vegetationResidualHighFrequencyIncrease: ratio(
          ap.vegetationResidualHighFrequencyMean ?? 0,
          bp.vegetationResidualHighFrequencyMean ?? 0,
        ),
        brickResidualHighFrequencyIncrease: ratio(
          ap.brickResidualHighFrequencyMean ?? 0,
          bp.brickResidualHighFrequencyMean ?? 0,
        ),
        highFrequencyIncrease: ratio(
          ap.highFrequencyMean ?? 0,
          bp.highFrequencyMean ?? 0,
        ),
        localContrastIncrease: ratio(
          ap.localContrastMean ?? 0,
          bp.localContrastMean ?? 0,
        ),
        broadPatchStdIncrease: ratio(
          ap.broadPatchStd24 ?? 0,
          bp.broadPatchStd24 ?? 0,
        ),
        broadPatchRangeIncrease: ratio(
          ap.broadPatchRangeMean24 ?? 0,
          bp.broadPatchRangeMean24 ?? 0,
        ),
        verticalColumnDeltaIncrease: ratio(
          ap.verticalColumnDeltaMean ?? 0,
          bp.verticalColumnDeltaMean ?? 0,
        ),
        verticalJointSignalIncrease: ratio(
          ap.verticalJointSignalMean ?? 0,
          bp.verticalJointSignalMean ?? 0,
        ),
        verticalJointRunMeanIncrease: ratio(
          ap.verticalJointRunMeanPx ?? 0,
          bp.verticalJointRunMeanPx ?? 0,
        ),
        verticalJointRunP80Increase: ratio(
          ap.verticalJointRunP80Px ?? 0,
          bp.verticalJointRunP80Px ?? 0,
        ),
        periodicVerticalStripeEnergyMeanIncrease: ratio(
          ap.periodicVerticalStripeEnergyMean ?? 0,
          bp.periodicVerticalStripeEnergyMean ?? 0,
        ),
        periodicVerticalStripeEnergyMaxIncrease: ratio(
          ap.periodicVerticalStripeEnergyMax ?? 0,
          bp.periodicVerticalStripeEnergyMax ?? 0,
        ),
        verticalLineStripeEnergyMeanIncrease: ratio(
          ap.verticalLineStripeEnergyMean ?? 0,
          bp.verticalLineStripeEnergyMean ?? 0,
        ),
        verticalLineStripeEnergyMaxIncrease: ratio(
          ap.verticalLineStripeEnergyMax ?? 0,
          bp.verticalLineStripeEnergyMax ?? 0,
        ),
        brickDetailRetentionRatio:
          (bp.brickResidualHighFrequencyMean ?? 0) > 0
            ? round(
                (ap.brickResidualHighFrequencyMean ?? 0) /
                  (bp.brickResidualHighFrequencyMean ?? 1),
                6,
              )
            : null,
        afterBrickResidualHighFrequencyMean:
          ap.brickResidualHighFrequencyMean ?? 0,
        afterVerticalJointSignalMean: ap.verticalJointSignalMean ?? 0,
        afterVerticalJointRunMeanPx: ap.verticalJointRunMeanPx ?? 0,
        afterVerticalJointRunP80Px: ap.verticalJointRunP80Px ?? 0,
        afterPeriodicVerticalStripeEnergyMean:
          ap.periodicVerticalStripeEnergyMean ?? 0,
        afterPeriodicVerticalStripeEnergyMax:
          ap.periodicVerticalStripeEnergyMax ?? 0,
        afterVerticalLineStripeEnergyMean: ap.verticalLineStripeEnergyMean ?? 0,
        afterVerticalLineStripeEnergyMax: ap.verticalLineStripeEnergyMax ?? 0,
        maxMeanRgbShift: round(maxRgbShift, 6),
        meanLumShift: delta("meanLum"),
        paleTrimShareDelta: delta("paleTrimShare"),
        paleTrimMeanLumShift: delta("paleTrimMeanLum"),
      },
      renderer: {
        before: beforeView.renderer ?? null,
        after: afterView.renderer ?? null,
        delta: {
          calls:
            (afterView.renderer?.calls ?? 0) -
            (beforeView.renderer?.calls ?? 0),
          triangles:
            (afterView.renderer?.triangles ?? 0) -
            (beforeView.renderer?.triangles ?? 0),
          programs:
            (afterView.renderer?.programs ?? 0) -
            (beforeView.renderer?.programs ?? 0),
          geometries:
            (afterView.renderer?.geometries ?? 0) -
            (beforeView.renderer?.geometries ?? 0),
          textures:
            (afterView.renderer?.textures ?? 0) -
            (beforeView.renderer?.textures ?? 0),
        },
      },
      perf: {
        before: beforeView.perf ?? null,
        after: afterView.perf ?? null,
        webglP50DeltaMs: round(perfAfter - perfBefore, 4),
        webglP50Increase:
          perfBefore > 0
            ? round((perfAfter - perfBefore) / perfBefore, 6)
            : null,
      },
    });
  }
  await analysisBrowser.close();
  const comparable = rows.filter((row) => row.comparable);
  const mean = (values) =>
    values.length === 0
      ? 0
      : values.reduce((sum, value) => sum + value, 0) / values.length;
  const numbers = (key) =>
    comparable
      .map((row) => row.pixelMetrics[key])
      .filter((value) => typeof value === "number");
  const materialIncreases = numbers("materialResidualHighFrequencyIncrease");
  const residualIncreases = numbers("residualHighFrequencyIncrease");
  const rgbShifts = comparable.map((row) => row.pixelMetrics.maxMeanRgbShift);
  const broadIncreases = numbers("broadPatchStdIncrease");
  const architecturalRows = comparable.filter((row) => row.architectural);
  const maxPaleTrimShareLoss =
    architecturalRows.length === 0
      ? 0
      : Math.max(
          0,
          ...architecturalRows.map(
            (row) => -row.pixelMetrics.paleTrimShareDelta,
          ),
        );
  const maxPaleTrimLumLoss =
    architecturalRows.length === 0
      ? 0
      : Math.max(
          0,
          ...architecturalRows.map(
            (row) => -row.pixelMetrics.paleTrimMeanLumShift,
          ),
        );
  const callDeltas = comparable.map((row) => row.renderer.delta.calls);
  const triangleDeltas = comparable.map((row) => row.renderer.delta.triangles);
  const programDeltas = comparable.map((row) => row.renderer.delta.programs);
  const webglDeltas = comparable
    .map((row) => row.perf.webglP50DeltaMs)
    .filter((value) => typeof value === "number");
  const webglIncreases = comparable
    .map((row) => row.perf.webglP50Increase)
    .filter((value) => typeof value === "number");
  const closeRow = comparable.find(
    (row) => row.id === "close-new-cabell-brick",
  );
  const stripeRows = comparable.filter(
    (row) =>
      row.id === "mid-cobb-commerce-brick" ||
      row.id === "distant-central-lawn-commerce",
  );
  const stripeMeanReductions = stripeRows.map(
    (row) => -(row.pixelMetrics.periodicVerticalStripeEnergyMeanIncrease ?? 0),
  );
  const stripeMaxReductions = stripeRows.map(
    (row) => -(row.pixelMetrics.periodicVerticalStripeEnergyMaxIncrease ?? 0),
  );
  const closeJointRunMeanIncrease =
    closeRow?.pixelMetrics.verticalJointRunMeanIncrease ?? 1;
  const closeJointRunP80Increase =
    closeRow?.pixelMetrics.verticalJointRunP80Increase ?? 1;
  const midRow = comparable.find((row) => row.id === "mid-cobb-commerce-brick");
  const distantRow = comparable.find(
    (row) => row.id === "distant-central-lawn-commerce",
  );
  const midJointRunMeanReduction = -(
    midRow?.pixelMetrics.verticalJointRunMeanIncrease ?? 0
  );
  const midJointRunP80Reduction = -(
    midRow?.pixelMetrics.verticalJointRunP80Increase ?? 0
  );
  const midJointSignalReduction = -(
    midRow?.pixelMetrics.verticalJointSignalIncrease ?? 0
  );
  const midLineStripeMeanReduction = -(
    midRow?.pixelMetrics.verticalLineStripeEnergyMeanIncrease ?? 0
  );
  const midLineStripeMaxReduction = -(
    midRow?.pixelMetrics.verticalLineStripeEnergyMaxIncrease ?? 0
  );
  const distantJointRunMeanIncrease =
    distantRow?.pixelMetrics.verticalJointRunMeanIncrease ?? 1;
  const distantJointRunP80Increase =
    distantRow?.pixelMetrics.verticalJointRunP80Increase ?? 1;
  const distantLineStripeMeanIncrease =
    distantRow?.pixelMetrics.verticalLineStripeEnergyMeanIncrease ?? 1;
  const frameP95After = comparable
    .map((row) => row.perf.after?.frameP95Ms ?? 0)
    .filter((value) => value > 0);
  const machinePass =
    comparable.length === views.length &&
    (after.consoleErrors?.length ?? 0) === 0 &&
    (after.pageErrors?.length ?? 0) === 0 &&
    (after.totals?.collisionViolations ?? 1) === 0 &&
    stripeRows.length === 2 &&
    closeJointRunMeanIncrease <= 0.12 &&
    closeJointRunP80Increase <= 0.12 &&
    midJointRunMeanReduction >= 0.35 &&
    midJointRunP80Reduction >= 0.2 &&
    midJointSignalReduction >= 0.35 &&
    midLineStripeMeanReduction >= 0.45 &&
    midLineStripeMaxReduction >= 0.35 &&
    distantJointRunMeanIncrease <= 0.08 &&
    distantJointRunP80Increase <= 0.08 &&
    distantLineStripeMeanIncrease <= 0.08 &&
    (closeRow?.pixelMetrics.brickDetailRetentionRatio ?? 0) >= 0.72 &&
    mean(rgbShifts) < 0.012 &&
    mean(broadIncreases) < 0.05 &&
    maxPaleTrimShareLoss <= 0.012 &&
    maxPaleTrimLumLoss <= 0.025 &&
    callDeltas.every((value) => value === 0) &&
    triangleDeltas.every((value, index) => value <= Math.max(1, Math.ceil((comparable[index]?.renderer?.before?.triangles ?? 0) * 0.02))) &&
    programDeltas.every((value) => value === 0) &&
    (mean(webglDeltas) <= 0.35 || mean(webglIncreases) <= 0.08) &&
    (frameP95After.length === 0 || mean(frameP95After) <= 33.4);
  const output = {
    schemaVersion: 1,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    machinePass,
    machinePassCriteria: {
      allThreeViewsComparable: true,
      zeroConsolePageErrorsAndCollisionViolations: true,
      closeVerticalJointRunMeanIncreaseAtMost: 0.12,
      closeVerticalJointRunP80IncreaseAtMost: 0.12,
      midVerticalJointRunMeanReductionAtLeast: 0.35,
      midVerticalJointRunP80ReductionAtLeast: 0.2,
      midVerticalJointSignalReductionAtLeast: 0.35,
      midVerticalLineStripeMeanReductionAtLeast: 0.45,
      midVerticalLineStripeMaxReductionAtLeast: 0.35,
      distantVerticalJointRunMeanIncreaseAtMost: 0.08,
      distantVerticalJointRunP80IncreaseAtMost: 0.08,
      distantVerticalLineStripeMeanIncreaseAtMost: 0.08,
      periodicVerticalStripeEnergy:
        "legacy broad-luminance spectrum reported as corroborating evidence; narrow vertical-line stripe energy is the barcode-specific spectral gate",
      closeBrickDetailRetentionRatioAtLeast: 0.72,
      meanMaxMeanRgbShiftBelow: 0.012,
      meanBroadPatchStdIncreaseBelow: 0.05,
      paleTrimShareLossAtMost: 0.012,
      paleTrimMeanLumLossAtMost: 0.025,
      rendererCost:
        "draw calls/programs exactly unchanged; per-view triangle increase at most 2% with exact deltas disclosed",
      frameCost:
        "mean webgl P50 <= +0.35 ms or <= +8%; mean after frame P95 <= 33.4 ms",
    },
    totals: {
      comparableViews: comparable.length,
      meanMaterialResidualHighFrequencyIncrease: round(
        mean(materialIncreases),
        6,
      ),
      viewsWithMaterialResidualIncreaseOverOnePointFivePercent:
        materialIncreases.filter((value) => value > 0.015).length,
      viewsWithRelevantMaterialResidualIncreaseOverOnePointFivePercent:
        comparable.filter(
          (row) =>
            (row.pixelMetrics.materialResidualHighFrequencyIncrease ?? 0) >
              0.015 ||
            (row.architectural !== true &&
              (row.pixelMetrics.hardscapeResidualHighFrequencyIncrease ?? 0) >
                0.015),
        ).length,
      meanResidualHighFrequencyIncrease: round(mean(residualIncreases), 6),
      meanMaxMeanRgbShift: round(mean(rgbShifts), 6),
      meanBroadPatchStdIncrease: round(mean(broadIncreases), 6),
      midDistantPeriodicVerticalStripeMeanReductions: stripeMeanReductions.map(
        (value) => round(value, 6),
      ),
      midDistantPeriodicVerticalStripeMaxReductions: stripeMaxReductions.map(
        (value) => round(value, 6),
      ),
      closeVerticalJointRunMeanIncrease: round(closeJointRunMeanIncrease, 6),
      closeVerticalJointRunP80Increase: round(closeJointRunP80Increase, 6),
      midVerticalJointSignalReduction: round(midJointSignalReduction, 6),
      midVerticalLineStripeMeanReduction: round(midLineStripeMeanReduction, 6),
      midVerticalLineStripeMaxReduction: round(midLineStripeMaxReduction, 6),
      midVerticalJointRunMeanReduction: round(midJointRunMeanReduction, 6),
      midVerticalJointRunP80Reduction: round(midJointRunP80Reduction, 6),
      distantVerticalJointRunMeanIncrease: round(
        distantJointRunMeanIncrease,
        6,
      ),
      distantVerticalJointRunP80Increase: round(distantJointRunP80Increase, 6),
      distantVerticalLineStripeMeanIncrease: round(
        distantLineStripeMeanIncrease,
        6,
      ),
      closeBrickDetailRetentionRatio:
        closeRow?.pixelMetrics.brickDetailRetentionRatio ?? null,
      meanAfterFrameP95Ms: round(mean(frameP95After), 4),
      maxPaleTrimShareLoss: round(maxPaleTrimShareLoss, 6),
      maxPaleTrimMeanLumLoss: round(maxPaleTrimLumLoss, 6),
      rendererCallDeltaByView: callDeltas,
      rendererTriangleDeltaByView: triangleDeltas,
      rendererProgramDeltaByView: programDeltas,
      meanWebglP50DeltaMs: round(mean(webglDeltas), 4),
      meanWebglP50Increase: round(mean(webglIncreases), 6),
    },
    views: rows,
  };
  const outputPath = path.join(outDir, "facade-opening-ownership-comparison.json");
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify({ outputPath, machinePass, totals: output.totals }, null, 2)}\n`,
  );
  if (!machinePass) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  await captureMode(args);
}
