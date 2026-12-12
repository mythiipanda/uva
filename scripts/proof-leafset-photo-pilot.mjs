import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const LANE_ID = "r1leafsetexpand1-species-safe-photo";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_VALIDATION_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [url, outDir] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: node scripts/proof-leafset-photo-pilot.mjs <url> <out-dir>");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let browserLockHeld = false;

async function waitForHeavyValidation() {
  if (!existsSync(HEAVY_VALIDATION_LOCK_DIR)) return;
  // Never deadlock the two serialization domains: heavy-validation owners may
  // themselves need the browser proof lock. Yield the browser lock while their
  // CPU/proof batch runs, then serialize again before measuring any frame.
  const reacquire = browserLockHeld;
  if (reacquire) await releaseBrowserLock();
  while (existsSync(HEAVY_VALIDATION_LOCK_DIR)) {
    await sleep(1000);
  }
  if (reacquire) await acquireBrowserLock();
}

async function acquireBrowserLock() {
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(LOCK_OWNER, `${LANE_ID}\n`, "utf8");
      browserLockHeld = true;
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    await sleep(1000);
  }
}

async function releaseBrowserLock() {
  if (!browserLockHeld) return;
  await rm(LOCK_DIR, { recursive: true, force: true });
  browserLockHeld = false;
}

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.5)] ?? 0;
}

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))] ?? 0;
}

function proofUrl(base, photoEnabled) {
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}uvaProofHideLocalAvatar=1&uvaProofHideNpcs=1${photoEnabled ? "" : "&uvaLeafsetPhoto=0"}`;
}

const VIEWS = [
  {
    id: "upper-lawn-pilot-close24",
    camera: [-10.90, 39.20],
    groundY: 1.3845,
    yaw: 1.5707963268,
    target: [-34.90, 39.20],
    pilot: true,
    note: "24m close pilot crown view toward measured n3465657217",
  },
  {
    id: "upper-lawn-pilot-reverse28",
    camera: [-54.70, 59.00],
    groundY: 1.4085,
    yaw: -0.7853981634,
    target: [-34.90, 39.20],
    pilot: true,
    note: "28m reverse pilot crown view toward measured n3465657217",
  },
  {
    id: "west-lawn-redmaple-7194-close21",
    camera: [-66.00, 80.50],
    groundY: 1.235,
    yaw: -3.1029645348,
    target: [-65.20, 101.20],
    pilot: true,
    note: "21m outdoor collision-free walking-scale close crown view centered on red-maple-evidenced n3465657194 along the open west Lawn axis",
  },
  {
    id: "south-lawn-redmaple-6975-close18",
    camera: [-60.00, 145.00],
    groundY: 0.095,
    yaw: -2.3482581489,
    target: [-47.30, 157.50],
    pilot: true,
    note: "18m outdoor walking-scale close crown view centered on red-maple-evidenced n3465656975 from the open west walk",
  },
  {
    id: "upper-lawn-ash-control",
    camera: [-4.00, 28.00],
    groundY: 1.41,
    yaw: 1.3962634022,
    target: [-32.35, 26.80],
    pilot: false,
    note: "upper-Lawn ash control containing procedural n3465657225 and n3465657226",
  },
  {
    id: "lawn-axis",
    camera: [-66.1143554513, 156.0728252914],
    groundY: 0.0886487947,
    yaw: -0.4015097495,
    target: [-0.0387669925, 0.4448510272],
    pilot: false,
    note: "canonical Lawn-axis ensemble including distant pilot trees",
  },
  {
    id: "canonical-vegetation-control",
    camera: [-66.71, 88.93],
    groundY: 0.40465,
    yaw: -Math.PI,
    target: [-66.71, 116.93],
    pilot: false,
    note: "inherited west-Lawn fixed view retained for provenance; now includes activated n3465657194 and is not a non-pilot control",
  },
];

async function sampleFrameCost(page, frames = 96) {
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 180 });
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  const wall = await page.evaluate(async (frameCount) => {
    const deltas = [];
    let previous = performance.now();
    for (let frame = 0; frame < frameCount; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      deltas.push(now - previous);
      previous = now;
    }
    return deltas;
  }, frames);
  const attributed = await page.evaluate(() => {
    const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
    const result = {
      frames: samples.length,
      totalMs: samples.map((sample) => sample.durationMs ?? 0),
      webglMs: samples.map((sample) => sample.phases?.["webgl-render"] ?? 0),
      shadowedFrames: samples.filter((sample) => sample.shadowRenderIncluded).length,
    };
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
    return result;
  });
  const stats = (values) => ({
    samples: values.length,
    meanMs: round(values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length), 4),
    p50Ms: round(median(values), 4),
    p95Ms: round(quantile(values, 0.95), 4),
    maxMs: round(Math.max(...values, 0), 4),
  });
  return {
    wall: stats(wall),
    attributionFrames: attributed.frames,
    shadowedFrames: attributed.shadowedFrames,
    totalFrameCpu: stats(attributed.totalMs),
    webglRenderCpu: stats(attributed.webglMs),
  };
}

async function analyzeImagePairs(analysisPage, pairs) {
  return analysisPage.evaluate(async (inputPairs) => {
    function decode(pngBase64) {
      const image = new Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      return image.decode().then(() => image);
    }
    function metricsFor(image, region) {
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const x0 = Math.floor(image.width * region[0]);
      const y0 = Math.floor(image.height * region[1]);
      const x1 = Math.ceil(image.width * region[2]);
      const y1 = Math.ceil(image.height * region[3]);
      const width = x1 - x0;
      const height = y1 - y0;
      const data = context.getImageData(x0, y0, width, height).data;
      const lum = new Float32Array(width * height);
      const foliage = new Uint8Array(width * height);
      let mean = 0;
      let chromaMean = 0;
      for (let i = 0; i < width * height; i += 1) {
        const o = i * 4;
        const r = data[o] / 255;
        const g = data[o + 1] / 255;
        const b = data[o + 2] / 255;
        const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
        lum[i] = l;
        mean += l;
        chromaMean += Math.max(r, g, b) - Math.min(r, g, b);
        // Autumn foliage ownership mask used only by the detail proof metric.
        // It excludes blue sky and pale architecture while including red maple
        // through russet/gold broadleaf tones. It is a proof classifier, not a
        // species or material claim.
        if (r > g * 1.02 && g > b * 1.02 && r < 0.78 && r > 0.1 && r - b > 0.07) foliage[i] = 1;
      }
      mean /= width * height;
      chromaMean /= width * height;
      let variance = 0;
      for (let i = 0; i < lum.length; i += 1) variance += (lum[i] - mean) ** 2;
      variance /= lum.length;
      let gradient = 0;
      let edges = 0;
      let samples = 0;
      let axisEdges = 0;
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const i = y * width + x;
          const dx = Math.abs(lum[i + 1] - lum[i - 1]);
          const dy = Math.abs(lum[i + width] - lum[i - width]);
          const diagonalA = Math.abs(lum[i + width + 1] - lum[i - width - 1]);
          const diagonalB = Math.abs(lum[i + width - 1] - lum[i - width + 1]);
          gradient += dx + dy;
          const edge = Math.max(dx, dy, diagonalA, diagonalB);
          if (edge >= 0.075) edges += 1;
          if (Math.max(dx, dy) >= Math.max(diagonalA, diagonalB) * 1.55 && Math.max(dx, dy) >= 0.12) axisEdges += 1;
          samples += 1;
        }
      }
      const block = 8;
      let contrast = 0;
      let blocks = 0;
      let flatBlocks = 0;
      for (let by = 0; by + block <= height; by += block) {
        for (let bx = 0; bx + block <= width; bx += block) {
          let min = 1;
          let max = 0;
          let blockMean = 0;
          for (let y = 0; y < block; y += 1) {
            for (let x = 0; x < block; x += 1) {
              const value = lum[(by + y) * width + bx + x];
              min = Math.min(min, value);
              max = Math.max(max, value);
              blockMean += value;
            }
          }
          blockMean /= block * block;
          let blockVariance = 0;
          for (let y = 0; y < block; y += 1) {
            for (let x = 0; x < block; x += 1) {
              const value = lum[(by + y) * width + bx + x];
              blockVariance += (value - blockMean) ** 2;
            }
          }
          blockVariance /= block * block;
          contrast += max - min;
          if (blockVariance < 0.00008 && blockMean > 0.035) flatBlocks += 1;
          blocks += 1;
        }
      }
      let foliageArea = 0;
      let foliageTransitions = 0;
      let foliageInteriorGradient = 0;
      let foliageInteriorSamples = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = y * width + x;
          if (!foliage[i]) continue;
          foliageArea += 1;
          if (x + 1 < width) {
            if (foliage[i + 1]) {
              foliageInteriorGradient += Math.abs(lum[i + 1] - lum[i]);
              foliageInteriorSamples += 1;
            } else {
              foliageTransitions += 1;
            }
          }
          if (y + 1 < height) {
            const below = i + width;
            if (foliage[below]) {
              foliageInteriorGradient += Math.abs(lum[below] - lum[i]);
              foliageInteriorSamples += 1;
            } else {
              foliageTransitions += 1;
            }
          }
        }
      }
      return {
        meanLuminance: mean,
        luminanceVariance: variance,
        meanChroma: chromaMean,
        edgeDensity: edges / samples,
        highFrequencyEnergy: gradient / samples,
        axisAlignedEdgeShare: axisEdges / Math.max(1, edges),
        localContrastMean: contrast / Math.max(1, blocks),
        flatPlateBlockShare: flatBlocks / Math.max(1, blocks),
        foliageAreaShare: foliageArea / (width * height),
        foliageEdgePerArea: foliageTransitions / Math.max(1, foliageArea),
        foliageInteriorGradient: foliageInteriorGradient / Math.max(1, foliageInteriorSamples),
      };
    }
    function diffFor(baseImage, laneImage, region) {
      const canvas = document.createElement("canvas");
      canvas.width = baseImage.width;
      canvas.height = baseImage.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(baseImage, 0, 0);
      const a = context.getImageData(0, 0, baseImage.width, baseImage.height).data;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(laneImage, 0, 0);
      const b = context.getImageData(0, 0, laneImage.width, laneImage.height).data;
      const x0 = Math.floor(baseImage.width * region[0]);
      const y0 = Math.floor(baseImage.height * region[1]);
      const x1 = Math.ceil(baseImage.width * region[2]);
      const y1 = Math.ceil(baseImage.height * region[3]);
      let sum = 0;
      let changed = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const o = (y * baseImage.width + x) * 4;
          const delta = (Math.abs(a[o] - b[o]) + Math.abs(a[o + 1] - b[o + 1]) + Math.abs(a[o + 2] - b[o + 2])) / (3 * 255);
          sum += delta;
          if (delta > 0.035) changed += 1;
          count += 1;
        }
      }
      return { meanAbsDiff: sum / count, changedPixelShare: changed / count };
    }
    const center = [0.18, 0.05, 0.82, 0.72];
    const full = [0, 0, 1, 1];
    const output = {};
    for (const pair of inputPairs) {
      const [base, lane] = await Promise.all([decode(pair.base), decode(pair.lane)]);
      const crown = [0.3, 0, 0.9, 0.42];
      const baseCenter = metricsFor(base, center);
      const laneCenter = metricsFor(lane, center);
      const baseCrown = metricsFor(base, crown);
      const laneCrown = metricsFor(lane, crown);
      const baseFull = metricsFor(base, full);
      const laneFull = metricsFor(lane, full);
      output[pair.id] = {
        crown: {
          base: baseCrown,
          lane: laneCrown,
          foliageEdgeIncrease: laneCrown.foliageEdgePerArea / Math.max(baseCrown.foliageEdgePerArea, 0.00001) - 1,
          foliageInteriorGradientIncrease: laneCrown.foliageInteriorGradient / Math.max(baseCrown.foliageInteriorGradient, 0.00001) - 1,
          highFrequencyIncrease: laneCrown.highFrequencyEnergy / Math.max(baseCrown.highFrequencyEnergy, 0.00001) - 1,
        },
        center: {
          base: baseCenter,
          lane: laneCenter,
          edgeDensityIncrease: laneCenter.edgeDensity / Math.max(baseCenter.edgeDensity, 0.00001) - 1,
          highFrequencyIncrease: laneCenter.highFrequencyEnergy / Math.max(baseCenter.highFrequencyEnergy, 0.00001) - 1,
          localContrastIncrease: laneCenter.localContrastMean / Math.max(baseCenter.localContrastMean, 0.00001) - 1,
        },
        full: { base: baseFull, lane: laneFull },
        centerDiff: diffFor(base, lane, center),
        fullDiff: diffFor(base, lane, full),
      };
    }
    return output;
  }, pairs);
}

const worldData = JSON.parse(await readFile(new URL("../public/data/world.json", import.meta.url), "utf8"));
const proofDiscoveredLandmarks = worldData.landmarks.map((landmark) => landmark.id);
if (proofDiscoveredLandmarks.length !== 29) throw new Error(`expected 29 proof landmarks, got ${proofDiscoveredLandmarks.length}`);

await mkdir(outDir, { recursive: true });
await waitForHeavyValidation();
await acquireBrowserLock();
let summary = null;
try {
  async function closeBrowserQuietly(instance) {
    if (!instance) return;
    try {
      await instance.close();
    } catch {
      // Browser-crash cleanup is diagnostic-only; the proof must continue or
      // fail through explicit machine evidence rather than an unhandled close.
    }
  }

  async function runVariant(browser, label, photoEnabled, captureViews = true, measureFrameCost = true) {
    await waitForHeavyValidation();
    const consoleErrors = [];
    const pageErrors = [];
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(({ discoveredLandmarks }) => {
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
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
      }));
      window.localStorage.setItem("uva-simulator:save", JSON.stringify({
        version: 4,
        savedAt: new Date(0).toISOString(),
        progress: {
          discoveredLandmarks,
          foundSevenMarks: [],
          unlockedGlide: false,
          unlockedFoamSaber: false,
          bestTimesMs: {},
          betaBridgePaintIndex: 0,
        },
        gameplay: {
          sevenAwakened: false,
          bucketCompleted: [],
          paintsApplied: 0,
          saberTags: 0,
          saberComboBest: 0,
          emotesUsed: [],
          runsCompleted: [],
          eventsAttended: [],
          echoesFound: [],
          traditionsHonored: [],
          hecklersRepelled: 0,
        },
      }));
    }, { discoveredLandmarks: proofDiscoveredLandmarks });
    await page.goto(proofUrl(url, photoEnabled), { waitUntil: "domcontentloaded" });
    // Proof-only UI decontamination. Place banners are place-specific and can
    // retrigger inside the exact crown crop; hiding ARIA status overlays does
    // not alter renderer, world, material, or simulation state.
    await page.addStyleTag({ content: '[role="status"] { visibility: hidden !important; }' });
    const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
    await menuButton.waitFor({ state: "visible", timeout: 90000 });
    await menuButton.click({ timeout: 60000 });
    await page.waitForTimeout(2500);
    const uiDecontamination = await page.evaluate(() => {
      // Browser-proof-only capture hygiene: preserve the primary WebGL canvas
      // and its required ancestors while hiding transient controls, HUD,
      // minimap, chat, pause, and status chrome. Production query flags still
      // govern avatar/NPC visibility and are asserted separately.
      const canvas = [...globalThis.document.querySelectorAll("canvas")]
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!canvas) throw new Error("primary WebGL canvas unavailable");
      canvas.dataset.proofGameCanvas = "true";
      let hiddenElements = 0;
      for (const element of globalThis.document.body.querySelectorAll("*")) {
        if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) {
          element.style.visibility = "hidden";
          hiddenElements += 1;
        }
      }
      const computed = globalThis.getComputedStyle(canvas);
      return {
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        canvasVisibility: computed.visibility,
        hiddenElements,
        visibleButtons: [...globalThis.document.querySelectorAll("button")]
          .filter((element) => globalThis.getComputedStyle(element).visibility !== "hidden").length,
        visibleCanvases: [...globalThis.document.querySelectorAll("canvas")]
          .filter((element) => globalThis.getComputedStyle(element).visibility !== "hidden").length,
      };
    });
    if (uiDecontamination.canvasVisibility !== "visible" || uiDecontamination.visibleButtons !== 0 || uiDecontamination.visibleCanvases !== 1) {
      throw new Error(`proof UI decontamination failed: ${JSON.stringify(uiDecontamination)}`);
    }
    const views = [];
    if (captureViews) for (const [viewIndex, view] of VIEWS.entries()) {
      const consoleStart = consoleErrors.length;
      const pageStart = pageErrors.length;
      await page.evaluate(({ camera, groundY, yaw }) => {
        window.__UVA_PERF__?.teleport(camera[0], camera[1], yaw, groundY);
      }, view);
      await page.waitForTimeout(1300);
      const captureHygiene = await page.evaluate(() => {
        const canvas = globalThis.document.querySelector("[data-proof-game-canvas='true']");
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error("tagged proof WebGL canvas unavailable");
        let hiddenElements = 0;
        for (const element of globalThis.document.body.querySelectorAll("*")) {
          if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) {
            element.style.visibility = "hidden";
            hiddenElements += 1;
          }
        }
        return {
          hiddenElements,
          visibleButtons: [...globalThis.document.querySelectorAll("button")]
            .filter((element) => globalThis.getComputedStyle(element).visibility !== "hidden").length,
          visibleCanvases: [...globalThis.document.querySelectorAll("canvas")]
            .filter((element) => globalThis.getComputedStyle(element).visibility !== "hidden").length,
          canvasVisibility: globalThis.getComputedStyle(canvas).visibility,
        };
      });
      const file = `${label}-${view.id}.png`;
      const screenshotPath = path.join(outDir, file);
      await page.screenshot({ path: screenshotPath, timeout: 60000 });
      const state = await page.evaluate(() => ({
        player: window.__UVA_PERF__?.getPlayer() ?? null,
        renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
        leafset: window.__UVA_PERF__?.getLeafsetPhotoProofStatus?.() ?? null,
        proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      }));
      const viewResult = {
        ...view,
        file,
        player: state.player,
        renderer: state.renderer,
        leafset: state.leafset,
        proofCapture: state.proofCapture,
        captureHygiene,
        consoleErrors: consoleErrors.slice(consoleStart),
        pageErrors: pageErrors.slice(pageStart),
      };
      views.push(viewResult);
      // Per-view machine evidence is incremental by design: even a later
      // browser/GPU crash leaves each completed fixed view's state beside its PNG.
      await writeFile(path.join(outDir, `capture-${label}-${view.id}.json`), `${JSON.stringify(viewResult, null, 2)}\n`);
    }
    // Symmetric frame-cost sample at the close pilot crown: same camera, same
    // frame count, same order in each freshly loaded variant.
    const close = VIEWS[0];
    await page.evaluate(({ camera, groundY, yaw }) => {
      window.__UVA_PERF__?.teleport(camera[0], camera[1], yaw, groundY);
    }, close);
    await page.waitForTimeout(captureViews ? 400 : 1800);
    await waitForHeavyValidation();
    const frameCost = measureFrameCost ? await sampleFrameCost(page) : null;
    const gpu = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
      if (!gl) return { renderer: null, vendor: null, webglAvailable: false };
      const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        webglAvailable: true,
        renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        version: gl.getParameter(gl.VERSION),
        shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
      };
    });
    const result = { label, photoEnabled, consoleErrors, pageErrors, views, frameCost, gpu, uiDecontamination };
    await page.close();
    return result;
  }

  // Visual capture is deliberately completed and persisted before any frame
  // measurement. A GPU/browser failure in the cost matrix therefore cannot
  // destroy the fixed-view evidence or leave provenance ambiguous.
  let base;
  let lane;
  let visualBrowser = null;
  try {
    visualBrowser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
    base = await runVariant(visualBrowser, "base", false, true, false);
    await writeFile(path.join(outDir, "base-visual-result.json"), `${JSON.stringify(base, null, 2)}\n`);
    lane = await runVariant(visualBrowser, "lane", true, true, false);
    await writeFile(path.join(outDir, "lane-visual-result.json"), `${JSON.stringify(lane, null, 2)}\n`);
  } finally {
    await closeBrowserQuietly(visualBrowser);
  }

  const pairInputs = [];
  for (const view of VIEWS) {
    pairInputs.push({
      id: view.id,
      base: (await readFile(path.join(outDir, `base-${view.id}.png`))).toString("base64"),
      lane: (await readFile(path.join(outDir, `lane-${view.id}.png`))).toString("base64"),
    });
  }
  let pixels;
  let analysisBrowser = null;
  try {
    analysisBrowser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
    const analysisPage = await analysisBrowser.newPage({ viewport: { width: 320, height: 200 } });
    pixels = await analyzeImagePairs(analysisPage, pairInputs);
    await analysisPage.close();
  } finally {
    await closeBrowserQuietly(analysisBrowser);
  }

  const rendererDeltas = VIEWS.map((view, index) => {
    const before = base.views[index].renderer ?? {};
    const after = lane.views[index].renderer ?? {};
    return {
      id: view.id,
      calls: (after.calls ?? 0) - (before.calls ?? 0),
      triangles: (after.triangles ?? 0) - (before.triangles ?? 0),
      geometries: (after.geometries ?? 0) - (before.geometries ?? 0),
      programs: (after.programs ?? 0) - (before.programs ?? 0),
      textures: (after.textures ?? 0) - (before.textures ?? 0),
      lights: (after.leafset?.sceneLightCount ?? 0) - (before.leafset?.sceneLightCount ?? 0),
      base: before,
      lane: after,
    };
  });
  const closePixels = pixels["upper-lawn-pilot-close24"];
  const reversePixels = pixels["upper-lawn-pilot-reverse28"];
  const maple194Pixels = pixels["west-lawn-redmaple-7194-close21"];
  const maple975Pixels = pixels["south-lawn-redmaple-6975-close18"];
  const canonicalPixels = pixels["canonical-vegetation-control"];
  const controlPixels = pixels["upper-lawn-ash-control"];
  // Whole-image edge density is physically misleading here: larger coherent
  // holes can lower raw pixel energy while improving the crown.  The gate
  // therefore uses foliage-mask transition density and intra-foliage luminance
  // gradients in the crown crop; these measure leaf-scale silhouette/vein
  // structure rather than rewarding either sky noise or giant flat plates.
  const crownDetailIncrease = (viewPixels) => Math.max(
    viewPixels.crown.foliageEdgeIncrease,
    viewPixels.crown.foliageInteriorGradientIncrease,
  );
  const detailIncrease = crownDetailIncrease(closePixels);
  const reverseDetailIncrease = crownDetailIncrease(reversePixels);
  const maple194DetailIncrease = crownDetailIncrease(maple194Pixels);
  const maple975DetailIncrease = crownDetailIncrease(maple975Pixels);
  const rendererPass = rendererDeltas.every((delta) => delta.calls === 0 && delta.triangles === 0 && delta.geometries === 0 && delta.programs === 0 && delta.lights === 0 && delta.textures <= 1);

  // Machine-consumable visual results are durable before frame sampling starts.
  // The final proof JSON later supersedes this file with the frame matrix; this
  // pre-frame artifact is the crash/recovery provenance required for visual acceptance.
  await writeFile(path.join(outDir, "visual-machine-results.json"), `${JSON.stringify({
    schemaVersion: 1,
    phase: "visual-machine-complete-frame-pending",
    generatedAt: new Date().toISOString(),
    rendererPass,
    rendererDeltas,
    pixelGates: {
      pilotCloseDetailIncrease: round(detailIncrease, 5),
      pilotReverseDetailIncrease: round(reverseDetailIncrease, 5),
      redmaple194CloseDetailIncrease: round(maple194DetailIncrease, 5),
      redmaple975CloseDetailIncrease: round(maple975DetailIncrease, 5),
      upperLawnAshControlCenterMeanAbsDiff: round(controlPixels.centerDiff.meanAbsDiff, 5),
      upperLawnAshControlCenterChangedPixelShare: round(controlPixels.centerDiff.changedPixelShare, 5),
    },
    captureHygiene: {
      base: base.uiDecontamination,
      lane: lane.uiDecontamination,
      laneViews: lane.views.map((view) => ({ id: view.id, ...view.captureHygiene })),
    },
    gpu: { base: base.gpu, lane: lane.gpu },
    pixels,
  }, null, 2)}\n`);

  async function runFrameSession(label, photoEnabled) {
    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let sessionBrowser = null;
      try {
        sessionBrowser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
        let timeout = null;
        const run = await Promise.race([
          runVariant(sessionBrowser, label, photoEnabled, false, true),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error(`frame browser session timed out after 45s for ${label}`)), 45_000);
          }),
        ]).finally(() => clearTimeout(timeout));
        await closeBrowserQuietly(sessionBrowser);
        sessionBrowser = null;
        return {
          ...run,
          frameSession: {
            mode: "fresh-short-browser-session",
            attempt,
            restartedAfterBrowserFailure: attempt > 1,
            priorFailure: attempt > 1 ? String(lastError) : null,
            finalFailure: null,
          },
        };
      } catch (error) {
        lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        await closeBrowserQuietly(sessionBrowser);
      }
    }
    return {
      label,
      photoEnabled,
      consoleErrors: [],
      pageErrors: [],
      views: [],
      frameCost: null,
      gpu: null,
      uiDecontamination: null,
      frameSession: {
        mode: "fresh-short-browser-session",
        attempt: 2,
        restartedAfterBrowserFailure: true,
        priorFailure: null,
        finalFailure: String(lastError),
      },
    };
  }

  // Warmed ABABBAAB frame-cost matrix. Every sample uses a fresh short browser
  // session so a real-GPU/Vulkan browser crash is isolated, retried once, and
  // recorded instead of destroying completed visual evidence. The sequence is
  // still symmetric and interleaved: ABAB followed by reversed BAAB.
  const frameRuns = [];
  const matrixVariants = [false, true, false, true, true, false, false, true];
  const occurrence = { base: 0, lane: 0 };
  for (const photoEnabled of matrixVariants) {
    const variant = photoEnabled ? "lane" : "base";
    occurrence[variant] += 1;
    const run = await runFrameSession(`matrix-${variant}-${occurrence[variant]}`, photoEnabled);
    frameRuns.push({
      sequence: frameRuns.length + 1,
      variant,
      photoEnabled,
      frameCost: run.frameCost,
      consoleErrors: run.consoleErrors,
      pageErrors: run.pageErrors,
      gpu: run.gpu,
      frameSession: run.frameSession,
    });
    await writeFile(path.join(outDir, "frame-matrix-progress.json"), `${JSON.stringify({ generatedAt: new Date().toISOString(), frameRuns }, null, 2)}\n`);
  }

  const validFrameRuns = frameRuns.filter((run) => run.frameCost);
  const baseFrameRuns = validFrameRuns.filter((run) => run.variant === "base");
  const laneFrameRuns = validFrameRuns.filter((run) => run.variant === "lane");
  const runP50s = (runs) => runs.filter((run) => run.frameCost).map((run) => run.frameCost.webglRenderCpu.p50Ms);
  const runWallP50s = (runs) => runs.filter((run) => run.frameCost).map((run) => run.frameCost.wall.p50Ms);
  const halfDelta = (runs) => {
    const bases = runP50s(runs.filter((run) => run.variant === "base"));
    const lanes = runP50s(runs.filter((run) => run.variant === "lane"));
    return median(lanes) - median(bases);
  };
  const frameMatrix = {
    order: frameRuns.map((run) => run.variant === "base" ? "A" : "B").join(""),
    orderNote: "A=same-build donor-off procedural control, B=LeafSet027 lane; ABAB followed by reversed BAAB; donor-off is not the expansion baseline",
    validSamples: validFrameRuns.length,
    attemptedSamples: frameRuns.length,
    browserRestartedSamples: frameRuns.filter((run) => run.frameSession?.restartedAfterBrowserFailure).length,
    runs: frameRuns.map((run) => ({
      sequence: run.sequence,
      variant: run.variant,
      webglMeanMs: run.frameCost?.webglRenderCpu.meanMs ?? null,
      webglP50Ms: run.frameCost?.webglRenderCpu.p50Ms ?? null,
      webglP95Ms: run.frameCost?.webglRenderCpu.p95Ms ?? null,
      wallP50Ms: run.frameCost?.wall.p50Ms ?? null,
      wallP95Ms: run.frameCost?.wall.p95Ms ?? null,
      frameSession: run.frameSession,
    })),
    base: {
      samples: baseFrameRuns.length,
      webglRunP50s: runP50s(baseFrameRuns),
      medianRunP50Ms: round(median(runP50s(baseFrameRuns)), 4),
      wallRunP50s: runWallP50s(baseFrameRuns),
      medianWallP50Ms: round(median(runWallP50s(baseFrameRuns)), 4),
    },
    lane: {
      samples: laneFrameRuns.length,
      webglRunP50s: runP50s(laneFrameRuns),
      medianRunP50Ms: round(median(runP50s(laneFrameRuns)), 4),
      wallRunP50s: runWallP50s(laneFrameRuns),
      medianWallP50Ms: round(median(runWallP50s(laneFrameRuns)), 4),
    },
    firstHalfDeltaMs: round(halfDelta(frameRuns.filter((run) => run.sequence <= 4)), 4),
    secondHalfDeltaMs: round(halfDelta(frameRuns.filter((run) => run.sequence > 4)), 4),
  };
  const frameMedianDelta = frameMatrix.lane.medianRunP50Ms - frameMatrix.base.medianRunP50Ms;
  const frameMedianRelative = frameMedianDelta / Math.max(0.001, frameMatrix.base.medianRunP50Ms);
  const frameWallMedianDelta = frameMatrix.lane.medianWallP50Ms - frameMatrix.base.medianWallP50Ms;
  const strictBudgetMs = Math.min(1, frameMatrix.base.medianRunP50Ms * 0.05);
  const frameCostPass = validFrameRuns.length === frameRuns.length && frameRuns.length === matrixVariants.length && frameMedianDelta <= strictBudgetMs;
  const frameInfrastructureFailureCount = frameRuns.length - validFrameRuns.length;
  const matrixErrorCount = frameRuns.reduce((sum, run) => sum + run.consoleErrors.length + run.pageErrors.length, 0) + frameInfrastructureFailureCount;
  const visualErrorCount = base.consoleErrors.length + base.pageErrors.length + lane.consoleErrors.length + lane.pageErrors.length;
  const machineGates = {
    // In the donor-off control the atlas is deliberately never fetched, so a
    // +1 texture entry is a control artifact rather than expansion cost. Exact
    // expansion renderer deltas are accepted only against the literal
    // pre-expansion lane-on build comparison required by comparisonProvenance.
    rendererDeltasExactExceptControlAtlasTexture: rendererPass,
    zeroConsoleAndPageErrors: matrixErrorCount === 0 && visualErrorCount === 0,
    realNvidiaVulkanGpu: Boolean(lane.gpu?.renderer?.includes("NVIDIA") && lane.gpu?.renderer?.includes("Vulkan") && !lane.gpu?.renderer?.includes("SwiftShader")),
    pilotHighFrequencyDetailIncrease: detailIncrease > 0.035 || reverseDetailIncrease > 0.035,
    expandedRedMapleHighFrequencyDetailIncrease: maple194DetailIncrease > 0.035 && maple975DetailIncrease > 0.035,
    noMeasuredRectangularGridArtifactIncrease:
      closePixels.center.lane.axisAlignedEdgeShare <= closePixels.center.base.axisAlignedEdgeShare * 1.18 + 0.015
      && closePixels.center.lane.flatPlateBlockShare <= closePixels.center.base.flatPlateBlockShare + 0.015,
    upperLawnAshControlEffectivelyUnchanged: controlPixels.centerDiff.meanAbsDiff < 0.018 && controlPixels.centerDiff.changedPixelShare < 0.12,
    frameCostWithinStrictSymmetricBudget: frameCostPass,
    leafsetTextureActiveInLane: lane.views[0].leafset?.status === "active" && lane.views[0].leafset?.texture?.width === 512 && lane.views[0].leafset?.texture?.height === 512,
    proofStateHidden: lane.views.every((view) => view.proofCapture?.proofHideLocalAvatar === true
      && view.proofCapture?.proofHideNpcs === true
      && view.captureHygiene?.visibleButtons === 0
      && view.captureHygiene?.visibleCanvases === 1
      && view.captureHygiene?.canvasVisibility === "visible")
      && lane.uiDecontamination?.visibleButtons === 0
      && lane.uiDecontamination?.visibleCanvases === 1
      && lane.uiDecontamination?.canvasVisibility === "visible",
  };
  const failedGates = Object.entries(machineGates).filter(([, pass]) => pass !== true).map(([gate]) => gate);
  summary = {
    schemaVersion: 1,
    artifact: "leafset027-coherent-photo-pilot-proof",
    laneId: LANE_ID,
    generatedAt: new Date().toISOString(),
    url,
    ok: failedGates.length === 0,
    environment: {
      viewport: { width: 1280, height: 800 },
      qualityPreference: "high",
      season: "autumn",
      timeOfDay: "day",
      proofState: "preseeded all-landmarks no-NPC/no-local-avatar; ARIA status overlays hidden for material proof",
      chromiumArgs: VULKAN_ARGS,
      browserLock: LOCK_DIR,
      controlGpu: base.gpu,
      laneGpu: lane.gpu,
    },
    donor: {
      file: "LeafSet027_1K-JPG.zip",
      bytes: 4685585,
      sha256: "d11ec35227d921e422b69279a12b94dfbe65d2f168511d472fc97e530d961f0e",
      license: "ambientCG CC0; credit retained in generated LICENSE file",
    },
    comparisonProvenance: {
      donorOffDonorOn: "Same-build uvaLeafsetPhoto=0/1 comparison isolates photographic-donor activation. For n3465657194 and n3465656975 it is semantically equivalent to the pre-expansion procedural appearance only because the candidate source delta is confined to pilot ID ownership; it is not a literal pre-expansion build capture.",
      expansionBaselineRequirement: "A literal before/after expansion comparison must pair this candidate lane-on capture with a lane-on capture from the pre-expansion build using this same proof-view version. That comparison is also required for exact zero texture/network/renderer deltas because the donor-off control intentionally omits the already-baselined atlas fetch.",
      canonicalWestLawnNote: "The inherited canonical-vegetation-control fixed camera is retained for provenance, but it looks toward the newly activated n3465657194 area and is therefore no longer treated as a non-pilot control.",
    },
    machineGates,
    failedGates,
    rendererDeltas,
    frameCost: {
      discipline: "warmed ABABBAAB symmetric matrix; each sample uses a fresh short Chromium session with one recorded restart retry so browser/GPU crashes cannot destroy completed visual evidence; host drift is reported by half and sequence rather than hidden",
      strictBudgetMs: round(strictBudgetMs, 4),
      webglMedianDeltaMs: round(frameMedianDelta, 4),
      webglMedianRelativeDelta: round(frameMedianRelative, 5),
      wallMedianDeltaMs: round(frameWallMedianDelta, 4),
      matrix: frameMatrix,
      visualDonorOff: base.frameCost,
      visualLane: lane.frameCost,
    },
    pixelGates: {
      pilotCloseDetailIncrease: round(detailIncrease, 5),
      pilotReverseDetailIncrease: round(reverseDetailIncrease, 5),
      redmaple194CloseDetailIncrease: round(maple194DetailIncrease, 5),
      redmaple975CloseDetailIncrease: round(maple975DetailIncrease, 5),
      upperLawnAshControlCenterMeanAbsDiff: round(controlPixels.centerDiff.meanAbsDiff, 5),
      upperLawnAshControlCenterChangedPixelShare: round(controlPixels.centerDiff.changedPixelShare, 5),
      canonicalWestLawnCenterMeanAbsDiff: round(canonicalPixels.centerDiff.meanAbsDiff, 5),
      canonicalWestLawnCenterChangedPixelShare: round(canonicalPixels.centerDiff.changedPixelShare, 5),
      rectangularArtifactMetricNote: "axisAlignedEdgeShare and flatPlateBlockShare are machine screening metrics only; full-size human visual inspection remains authoritative",
    },
    pixels,
    variants: { base, lane },
  };
  await writeFile(path.join(outDir, "leafset-photo-pilot-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({
    ok: summary.ok,
    failedGates,
    rendererDeltas: rendererDeltas.map(({ id, calls, triangles, geometries, programs, textures, lights }) => ({ id, calls, triangles, geometries, programs, textures, lights })),
    detailIncrease: summary.pixelGates.pilotCloseDetailIncrease,
    reverseDetailIncrease: summary.pixelGates.pilotReverseDetailIncrease,
    redmaple194DetailIncrease: summary.pixelGates.redmaple194CloseDetailIncrease,
    redmaple975DetailIncrease: summary.pixelGates.redmaple975CloseDetailIncrease,
    ashControlDiff: {
      meanAbsDiff: summary.pixelGates.upperLawnAshControlCenterMeanAbsDiff,
      changedPixelShare: summary.pixelGates.upperLawnAshControlCenterChangedPixelShare,
    },
    frameCost: {
      baseP50: frameMatrix.base.medianRunP50Ms,
      laneP50: frameMatrix.lane.medianRunP50Ms,
      deltaMs: summary.frameCost.webglMedianDeltaMs,
      strictBudgetMs: summary.frameCost.strictBudgetMs,
      wallBaseP50: frameMatrix.base.medianWallP50Ms,
      wallLaneP50: frameMatrix.lane.medianWallP50Ms,
      runOrder: frameMatrix.order,
      firstHalfDeltaMs: frameMatrix.firstHalfDeltaMs,
      secondHalfDeltaMs: frameMatrix.secondHalfDeltaMs,
    },
    leafsetLane: lane.views[0].leafset,
    consoleErrors: base.consoleErrors.length + lane.consoleErrors.length,
    pageErrors: base.pageErrors.length + lane.pageErrors.length,
  }, null, 2));
} finally {
  await releaseBrowserLock();
}
process.exit(summary?.ok ? 0 : 1);
