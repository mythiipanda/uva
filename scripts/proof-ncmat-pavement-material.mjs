import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const LANE_ID = "ncmat-pavement-material";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const args = process.argv.slice(2);

function round(value, digits = 6) {
  return Number(value.toFixed(digits));
}

function ratio(afterValue, beforeValue) {
  return beforeValue > 0 ? round((afterValue - beforeValue) / beforeValue, 6) : null;
}

function ratioWithFloor(afterValue, beforeValue, noiseFloor) {
  return round((afterValue - beforeValue) / Math.max(beforeValue, noiseFloor), 6);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

async function acquireLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(OWNER_PATH, `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(OWNER_PATH) ? readFileSync(OWNER_PATH, "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
}

function releaseLock() {
  try {
    if (existsSync(OWNER_PATH) && readFileSync(OWNER_PATH, "utf8").trim() === LANE_ID) {
      unlinkSync(OWNER_PATH);
      rmdirSync(LOCK_DIR);
    }
  } catch {
    // Never disturb replacement ownership.
  }
}

const views = [
  {
    id: "new-cabell-curved-walkway-eye-level",
    kind: "new-cabell-concrete",
    note: "fixed close walking view west along the measured curved pale cast-concrete walkway",
    x: -136.1, z: 333.1, targetX: -159.4, targetZ: 316.2,
    pitch: -0.18,
    crop: { x0: 0.25, y0: 0.66, x1: 0.48, y1: 0.97 },
  },
  {
    id: "new-cabell-inner-court",
    kind: "new-cabell-concrete",
    note: "fixed inner-court walking view across pale court concrete, physical joints, planting, and stair-bay edges",
    x: -145.7, z: 329.0, targetX: -132.5, targetZ: 337.0,
    pitch: -0.16,
    crop: { x0: 0.25, y0: 0.66, x1: 0.55, y1: 0.97 },
  },
  {
    id: "new-cabell-west-barrier-close",
    kind: "new-cabell-concrete",
    note: "fixed close west-barrier view retaining the measured barrier while foreground pale concrete carries the material response",
    x: -162.0, z: 320.0, targetX: -160.1, targetZ: 314.6,
    pitch: -0.22,
    crop: { x0: 0.75, y0: 0.55, x1: 0.99, y1: 0.97 },
  },
  {
    id: "newcomb-concrete-control",
    kind: "concrete-control",
    note: "non-New-Cabell concrete/asphalt control: ordinary pale walking pavement should remain coherent and not become grunge",
    x: -262.132, z: -111.633, targetX: -230.5, targetZ: -134.946,
    pitch: -0.36,
    crop: { x0: 0.31, y0: 0.56, x1: 0.47, y1: 0.97 },
  },
  {
    id: "mccormick-white-trim-brick-negative-control",
    kind: "negative-control",
    note: "white painted trim/columns and brick negative control: trim must not become dirty concrete and brick must retain masonry response",
    x: -697.0, z: 28.0, targetX: -677.0, targetZ: 24.0,
    pitch: 0.01,
    crop: { x0: 0.03, y0: 0.14, x1: 0.98, y1: 0.7 },
  },
];

async function analyzeScreenshotPixels(page, screenshot, crop) {
  return page.evaluate(async ({ pngBase64, region }) => {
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
    const count = width * height;
    const luminance = new Float32Array(count);
    const chromaValues = new Float32Array(count);
    const warm = new Uint8Array(count);
    const surface = new Uint8Array(count);
    const paleTrim = new Uint8Array(count);
    const brick = new Uint8Array(count);
    let meanR = 0;
    let meanG = 0;
    let meanB = 0;
    let warmCount = 0;
    let paleTrimCount = 0;
    let paleTrimLumSum = 0;
    let brickCount = 0;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const r = (data[offset] ?? 0) / 255;
      const g = (data[offset + 1] ?? 0) / 255;
      const b = (data[offset + 2] ?? 0) / 255;
      const maximum = Math.max(r, g, b);
      const minimum = Math.min(r, g, b);
      const chroma = maximum - minimum;
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      luminance[pixel] = lum;
      chromaValues[pixel] = chroma;
      meanR += r;
      meanG += g;
      meanB += b;
      const isWarmPaleConcrete = lum > 0.36 && minimum > 0.18 && r > g * 1.025 && g > b * 1.025 && r - b > 0.105 && r / Math.max(g, 0.001) < 1.28 && chroma > 0.065;
      const isPaleTrim = minimum > 0.3 && lum > 0.42 && chroma < 0.13 && r - b < 0.12;
      const isBrick = r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055 && lum < 0.78;
      if (isWarmPaleConcrete) {
        warm[pixel] = 1;
        warmCount += 1;
      }
      if (isPaleTrim) {
        paleTrim[pixel] = 1;
        paleTrimCount += 1;
        paleTrimLumSum += lum;
      }
      if (isBrick) {
        brick[pixel] = 1;
        brickCount += 1;
      }
    }

    let residualSum = 0;
    let residualSamples = 0;
    let warmResidualSum = 0;
    let warmResidualSamples = 0;
    let brickResidualSum = 0;
    let brickResidualSamples = 0;
    let edgeCount = 0;
    let edgeSamples = 0;
    const signedResidual = new Float32Array(count);
    const signedChromaResidual = new Float32Array(count);
    let surfaceSamples = 0;
    let surfaceResidualSum = 0;
    let surfaceChromaResidualSum = 0;
    let surfaceChromaSignedSum = 0;
    let surfaceChromaSignedSq = 0;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const index = y * width + x;
        let neighborSum = 0;
        let chromaNeighborSum = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx !== 0 || dy !== 0) {
              neighborSum += luminance[(y + dy) * width + x + dx] ?? 0;
              chromaNeighborSum += chromaValues[(y + dy) * width + x + dx] ?? 0;
            }
          }
        }
        const residual = (luminance[index] ?? 0) - neighborSum / 8;
        const chromaResidual = (chromaValues[index] ?? 0) - chromaNeighborSum / 8;
        signedResidual[index] = residual;
        signedChromaResidual[index] = chromaResidual;
        const magnitude = Math.abs(residual);
        residualSum += magnitude;
        residualSamples += 1;
        if (warm[index]) {
          warmResidualSum += magnitude;
          warmResidualSamples += 1;
        }
        if (brick[index]) {
          brickResidualSum += magnitude;
          brickResidualSamples += 1;
        }
        const gx = ((luminance[index + 1] ?? 0) - (luminance[index - 1] ?? 0)) * 0.5;
        const gy = ((luminance[index + width] ?? 0) - (luminance[index - width] ?? 0)) * 0.5;
        const gradientMagnitude = Math.hypot(gx, gy);
        if (gradientMagnitude > 0.055) edgeCount += 1;
        edgeSamples += 1;
        // Flat interior pixels isolate cement texture from physical joints,
        // rail silhouettes, planting edges, and facade edges. This makes the
        // periodicity and fine-residual measurements sensitive to the material
        // mechanism rather than the fixed geometry inside the ROI.
        if (magnitude <= 0.018 && gradientMagnitude <= 0.018) {
          surface[index] = 1;
          surfaceSamples += 1;
          surfaceResidualSum += magnitude;
          surfaceChromaResidualSum += Math.abs(chromaResidual);
          surfaceChromaSignedSum += chromaResidual;
          surfaceChromaSignedSq += chromaResidual * chromaResidual;
        }
      }
    }

    const blockStats = (blockSize, warmOnly) => {
      const ranges = [];
      const means = [];
      for (let by = 0; by + blockSize <= height; by += blockSize) {
        for (let bx = 0; bx + blockSize <= width; bx += blockSize) {
          let minimum = 1;
          let maximum = 0;
          let sum = 0;
          let warmInBlock = 0;
          for (let y = 0; y < blockSize; y += 1) {
            for (let x = 0; x < blockSize; x += 1) {
              const index = (by + y) * width + bx + x;
              const value = luminance[index] ?? 0;
              minimum = Math.min(minimum, value);
              maximum = Math.max(maximum, value);
              sum += value;
              if (warm[index]) warmInBlock += 1;
            }
          }
          if (!warmOnly || warmInBlock >= blockSize * blockSize * 0.42) {
            ranges.push(maximum - minimum);
            means.push(sum / (blockSize * blockSize));
          }
        }
      }
      const mean = (values) => values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
      const meanOfMeans = mean(means);
      const variance = means.length === 0 ? 0 : means.reduce((total, value) => total + (value - meanOfMeans) ** 2, 0) / means.length;
      return { rangeMean: mean(ranges), meanStd: Math.sqrt(variance), blocks: means.length };
    };

    let warmLumSum = 0;
    let warmLumSq = 0;
    let warmChromaSum = 0;
    let warmChromaSq = 0;
    for (let pixel = 0; pixel < count; pixel += 1) {
      if (!warm[pixel]) continue;
      const lum = luminance[pixel] ?? 0;
      const chroma = chromaValues[pixel] ?? 0;
      warmLumSum += lum;
      warmLumSq += lum * lum;
      warmChromaSum += chroma;
      warmChromaSq += chroma * chroma;
    }
    const std = (sum, squares, samples) => samples === 0 ? 0 : Math.sqrt(Math.max(0, squares / samples - (sum / samples) ** 2));

    let residualEnergy = 0;
    let residualEnergySamples = 0;
    for (let pixel = 0; pixel < count; pixel += 1) {
      if (!surface[pixel]) continue;
      residualEnergy += signedResidual[pixel] * signedResidual[pixel];
      residualEnergySamples += 1;
    }
    residualEnergy = residualEnergy / Math.max(1, residualEnergySamples) + 0.0000004;
    let periodicityMaxAbs = 0;
    let periodicityLag = 0;
    for (const vertical of [false, true]) {
      for (let lag = 2; lag <= 32; lag += 1) {
        let productSum = 0;
        let productSamples = 0;
        const yLimit = vertical ? height - lag : height;
        const xLimit = vertical ? width : width - lag;
        for (let y = 1; y < yLimit - 1; y += 1) {
          for (let x = 1; x < xLimit - 1; x += 1) {
            const a = y * width + x;
            const b = (y + (vertical ? lag : 0)) * width + x + (vertical ? 0 : lag);
            if (!surface[a] || !surface[b]) continue;
            productSum += signedResidual[a] * signedResidual[b];
            productSamples += 1;
          }
        }
        if (productSamples < 64) continue;
        const correlation = Math.abs(productSum / productSamples / residualEnergy);
        if (correlation > periodicityMaxAbs) {
          periodicityMaxAbs = correlation;
          periodicityLag = lag * (vertical ? -1 : 1);
        }
      }
    }

    const blocks8 = blockStats(8, false);
    const blocks24 = blockStats(24, false);
    const warmBlocks8 = blockStats(8, true);
    const metric = (value) => Number(value.toFixed(6));
    return {
      width: image.width,
      height: image.height,
      crop: region,
      sampleCount: count,
      meanR: metric(meanR / count),
      meanG: metric(meanG / count),
      meanB: metric(meanB / count),
      warmPaleConcreteShare: metric(warmCount / count),
      surfaceSampleCount: surfaceSamples,
      surfaceInteriorShare: metric(surfaceSamples / count),
      surfaceResidualHighFrequencyMean: metric(surfaceResidualSum / Math.max(1, surfaceSamples)),
      surfaceChromaResidualMean: metric(surfaceChromaResidualSum / Math.max(1, surfaceSamples)),
      surfaceChromaResidualStd: metric(std(surfaceChromaSignedSum, surfaceChromaSignedSq, surfaceSamples)),
      warmLumStd: metric(std(warmLumSum, warmLumSq, warmCount)),
      warmChromaStd: metric(std(warmChromaSum, warmChromaSq, warmCount)),
      residualHighFrequencyMean: metric(residualSum / Math.max(1, residualSamples)),
      warmResidualHighFrequencyMean: metric(warmResidualSum / Math.max(1, warmResidualSamples)),
      brickResidualHighFrequencyMean: metric(brickResidualSum / Math.max(1, brickResidualSamples)),
      warmBlock8RangeMean: metric(warmBlocks8.rangeMean),
      warmBlock8Count: warmBlocks8.blocks,
      localContrastMean: metric(blocks8.rangeMean),
      broadPatchRangeMean24: metric(blocks24.rangeMean),
      broadPatchStd24: metric(blocks24.meanStd),
      edgeDensity: metric(edgeCount / Math.max(1, edgeSamples)),
      periodicityMaxAbs: metric(periodicityMaxAbs),
      periodicityLag,
      paleTrimShare: metric(paleTrimCount / count),
      paleTrimMeanLum: metric(paleTrimCount === 0 ? 0 : paleTrimLumSum / paleTrimCount),
      brickShare: metric(brickCount / count),
    };
  }, { pngBase64: screenshot.toString("base64"), region: crop });
}

function summarizePerf(samples) {
  const values = (key) => samples.map((sample) => key === "frame" ? sample.durationMs : sample.phases?.["webgl-render"]).filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const summarize = (sorted) => {
    if (sorted.length === 0) return { samples: 0, meanMs: null, p50Ms: null, p95Ms: null };
    const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))] ?? 0;
    return {
      samples: sorted.length,
      meanMs: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length, 4),
      p50Ms: round(pick(0.5), 4),
      p95Ms: round(pick(0.95), 4),
    };
  };
  return { frame: summarize(values("frame")), webgl: summarize(values("webgl")) };
}

async function captureMode(captureArgs) {
  const [rawUrl, outDir, label = "after"] = captureArgs;
  if (!rawUrl || !outDir) {
    console.error("usage: npx tsx scripts/proof-ncmat-pavement-material.mjs <url> <out-dir> [label]\n       npx tsx scripts/proof-ncmat-pavement-material.mjs --compare <before-json> <after-json> <out-dir>");
    process.exit(2);
  }
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  await mkdir(outDir, { recursive: true });
  await acquireLock();
  process.once("exit", releaseLock);
  let browser;
  const consoleErrors = [];
  const pageErrors = [];
  const results = [];
  let webgl = null;
  try {
    browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const analysisPage = await browser.newPage();
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript((landmarkIds) => {
      // Keep the proof on the deterministic drag-to-look input path. Headless
      // Chromium pointer lock can swallow trusted mouse movement; this input-only
      // shim does not alter scene rendering or material response.
      Element.prototype.requestPointerLock = function requestPointerLockProofShim() {};
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
          customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: landmarkIds,
          foundMarks: [],
        },
      }));
      window.localStorage.setItem("uva-simulator:save", JSON.stringify({
        version: 5,
        savedAt: "2026-01-01T00:00:00.000Z",
        progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
        gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
      }));
    }, world.landmarks.map((landmark) => landmark.id));

    const proofUrl = new URL(rawUrl);
    proofUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
    proofUrl.searchParams.set("uvaPerfAttrib", "ring");
    proofUrl.searchParams.set("uvaPerfAttribCapacity", "320");
    await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
    const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
    await enter.waitFor({ state: "visible", timeout: 90000 });
    await enter.click({ timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
    await page.waitForTimeout(1800);
    webgl = await readWebGLProvenance(page);
    await page.evaluate(() => {
      window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 320, userTiming: false });
      window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    });

    let currentPitch = 0;
    async function setPitch(targetPitch) {
      const deltaPixels = (currentPitch - targetPitch) / 0.0024;
      if (Math.abs(deltaPixels) >= 1) {
        // Use trusted mouse input rather than synthetic PointerEvents. The game
        // may legitimately enter pointer lock on canvas contact; synthetic
        // events then carry zero movementX/Y and intermittently leave the proof
        // looking at the sky. Real mouse movement drives both the unlocked
        // drag-to-look path and the pointer-lock movement path.
        const startX = 640;
        const startY = 400;
        await page.mouse.move(startX, startY);
        await page.mouse.down();
        const steps = 8;
        for (let step = 1; step <= steps; step += 1) {
          await page.mouse.move(startX, startY + (deltaPixels * step) / steps);
        }
        await page.mouse.up();
        await page.waitForTimeout(160);
      }
      currentPitch = targetPitch;
    }

    for (const [index, view] of views.entries()) {
      const terrainY = terrain.sampleHeight(view.x, view.z);
      const groundY = collision.raycastDown(view.x, view.z, terrainY + 2.5) ?? terrainY;
      const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
      await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
        window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
        window.__UVA_PERF__?.resetPerfAttribution?.();
      }, { x: view.x, z: view.z, yaw, groundY });
      await setPitch(view.pitch);
      await page.waitForTimeout(280);
      const initialPlayer = await page.evaluate(() => window.__UVA_PERF__?.getPlayer?.() ?? null);
      await page.waitForTimeout(820);
      let previousGeometryCount = -1;
      let stableGeometryReads = 0;
      for (let settleRead = 0; settleRead < 10 && stableGeometryReads < 2; settleRead += 1) {
        await page.waitForTimeout(180);
        const geometryCount = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.().geometries ?? -1);
        if (geometryCount === previousGeometryCount) stableGeometryReads += 1;
        else stableGeometryReads = 0;
        previousGeometryCount = geometryCount;
      }
      const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
      const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000, fullPage: false });
      const pixels = await analyzeScreenshotPixels(analysisPage, screenshot, view.crop);
      const state = await page.evaluate(() => ({
        player: window.__UVA_PERF__?.getPlayer?.() ?? null,
        renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
        quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
        capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
        perfSamples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
      }));
      const player = state.player;
      const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
      const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
      const settleDrift = initialPlayer && player ? Math.hypot(player.x - initialPlayer.x, player.y - initialPlayer.y, player.z - initialPlayer.z) : Infinity;
      const intendedError = player ? Math.hypot(player.x - view.x, player.z - view.z, player.y - groundY) : Infinity;
      results.push({
        ...view,
        file: filename,
        groundY: round(groundY, 5),
        terrainY: round(terrainY, 5),
        yaw: round(yaw, 8),
        collisionCircleHits: circleHits,
        collisionCapsuleHits: capsuleHits,
        collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
        settleDriftMeters: round(settleDrift, 5),
        settleStable: settleDrift <= 0.05,
        intendedPositionErrorMeters: round(intendedError, 5),
        intendedPositionExact: intendedError <= 0.001,
        player,
        renderer: state.renderer,
        quality: state.quality,
        capture: state.capture,
        perf: summarizePerf(state.perfSamples),
        pixels,
      });
    }
  } finally {
    if (browser) await browser.close();
  }

  const backend = inferWebGLBackend(webgl?.renderer);
  const gpuAcceptable = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "");
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: new URL(rawUrl).toString(),
    outDir: path.resolve(outDir),
    chromiumArgs: VULKAN_ARGS,
    browserProofLock: LOCK_DIR,
    proofOnlySaveControl: "v5 save pre-seeded with every landmark id solely to suppress first-discovery particles; production progression unchanged",
    webgl: { ...webgl, inferredBackend: backend, nvidiaVulkanAccepted: gpuAcceptable },
    consoleErrors,
    pageErrors,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      settleViolations: results.filter((result) => !result.settleStable).length,
      intendedPositionViolations: results.filter((result) => !result.intendedPositionExact).length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
      rendererPrograms: results.map((result) => result.renderer?.programs ?? 0),
      rendererTextures: results.map((result) => result.renderer?.textures ?? 0),
    },
    views: results,
  };
  const summaryPath = path.join(outDir, `${label}-ncmat-pavement-material.json`);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ summaryPath, totals: summary.totals, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2)}\n`);
  if (consoleErrors.length > 0 || pageErrors.length > 0 || summary.totals.collisionViolations > 0 || summary.totals.settleViolations > 0 || summary.totals.intendedPositionViolations > 0 || !gpuAcceptable) process.exitCode = 1;
}

async function compareMode(compareArgs) {
  const [beforeJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!beforeJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: npx tsx scripts/proof-ncmat-pavement-material.mjs --compare <before-json> <after-json> <out-dir>");
    process.exit(2);
  }
  const before = JSON.parse(await readFile(beforeJsonPath, "utf8"));
  const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
  await mkdir(outDir, { recursive: true });
  await acquireLock();
  process.once("exit", releaseLock);
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const analysisPage = await browser.newPage();
  const rows = [];
  for (const afterView of after.views) {
    const beforeView = before.views.find((candidate) => candidate.id === afterView.id);
    if (!beforeView) {
      rows.push({ id: afterView.id, comparable: false, reason: "missing-before-view" });
      continue;
    }
    const crop = afterView.pixels?.crop ?? beforeView.pixels?.crop;
    const beforeImage = await readFile(path.resolve(before.outDir, beforeView.file));
    const afterImage = await readFile(path.resolve(after.outDir, afterView.file));
    const bp = await analyzeScreenshotPixels(analysisPage, beforeImage, crop);
    const ap = await analyzeScreenshotPixels(analysisPage, afterImage, crop);
    const delta = (key) => round((ap[key] ?? 0) - (bp[key] ?? 0), 6);
    const maxRgbShift = Math.max(Math.abs(delta("meanR")), Math.abs(delta("meanG")), Math.abs(delta("meanB")));
    const beforePerf = beforeView.perf?.webgl?.p50Ms ?? 0;
    const afterPerf = afterView.perf?.webgl?.p50Ms ?? 0;
    const positionDelta = ["x", "y", "z"].map((axis) => Math.abs((afterView.player?.[axis] ?? 0) - (beforeView.player?.[axis] ?? 0)));
    rows.push({
      id: afterView.id,
      kind: afterView.kind,
      comparable: true,
      beforeFile: path.resolve(before.outDir, beforeView.file),
      afterFile: path.resolve(after.outDir, afterView.file),
      beforeMetrics: bp,
      afterMetrics: ap,
      pixelMetrics: {
        warmResidualIncrease: ratio(ap.warmResidualHighFrequencyMean ?? 0, bp.warmResidualHighFrequencyMean ?? 0),
        surfaceResidualIncrease: ratioWithFloor(ap.surfaceResidualHighFrequencyMean ?? 0, bp.surfaceResidualHighFrequencyMean ?? 0, 0.0015),
        surfaceChromaResidualIncrease: ratioWithFloor(ap.surfaceChromaResidualMean ?? 0, bp.surfaceChromaResidualMean ?? 0, 0.0007),
        surfaceChromaResidualStdIncrease: ratioWithFloor(ap.surfaceChromaResidualStd ?? 0, bp.surfaceChromaResidualStd ?? 0, 0.0007),
        warmLumStdIncrease: ratio(ap.warmLumStd ?? 0, bp.warmLumStd ?? 0),
        warmChromaStdIncrease: ratio(ap.warmChromaStd ?? 0, bp.warmChromaStd ?? 0),
        warmBlock8RangeIncrease: ratio(ap.warmBlock8RangeMean ?? 0, bp.warmBlock8RangeMean ?? 0),
        localContrastIncrease: ratio(ap.localContrastMean ?? 0, bp.localContrastMean ?? 0),
        broadPatchStdIncrease: ratio(ap.broadPatchStd24 ?? 0, bp.broadPatchStd24 ?? 0),
        edgeDensityIncrease: ratio(ap.edgeDensity ?? 0, bp.edgeDensity ?? 0),
        periodicityDelta: delta("periodicityMaxAbs"),
        maxMeanRgbShift: round(maxRgbShift, 6),
        paleTrimShareDelta: delta("paleTrimShare"),
        paleTrimMeanLumShift: delta("paleTrimMeanLum"),
        brickResidualIncrease: ratio(ap.brickResidualHighFrequencyMean ?? 0, bp.brickResidualHighFrequencyMean ?? 0),
      },
      renderer: {
        before: beforeView.renderer ?? null,
        after: afterView.renderer ?? null,
        delta: {
          calls: (afterView.renderer?.calls ?? 0) - (beforeView.renderer?.calls ?? 0),
          triangles: (afterView.renderer?.triangles ?? 0) - (beforeView.renderer?.triangles ?? 0),
          programs: (afterView.renderer?.programs ?? 0) - (beforeView.renderer?.programs ?? 0),
          geometries: (afterView.renderer?.geometries ?? 0) - (beforeView.renderer?.geometries ?? 0),
          textures: (afterView.renderer?.textures ?? 0) - (beforeView.renderer?.textures ?? 0),
        },
      },
      perf: {
        before: beforeView.perf ?? null,
        after: afterView.perf ?? null,
        webglP50DeltaMs: round(afterPerf - beforePerf, 4),
        webglP50Increase: beforePerf > 0 ? round((afterPerf - beforePerf) / beforePerf, 6) : null,
      },
      playerPositionDeltaMeters: round(Math.hypot(...positionDelta), 6),
    });
  }
  await browser.close();
  const comparable = rows.filter((row) => row.comparable);
  const mean = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
  const numeric = (rowsToUse, key) => rowsToUse.map((row) => row.pixelMetrics?.[key]).filter((value) => typeof value === "number");
  const ncRows = comparable.filter((row) => row.kind === "new-cabell-concrete");
  const negativeRows = comparable.filter((row) => row.kind === "negative-control");
  const ncWarmResidualIncreases = numeric(ncRows, "surfaceResidualIncrease");
  const ncWarmChromaIncreases = numeric(ncRows, "surfaceChromaResidualIncrease");
  const ncWarmBlockIncreases = numeric(ncRows, "localContrastIncrease");
  const broadIncreases = numeric(comparable, "broadPatchStdIncrease");
  const edgeIncreases = numeric(ncRows, "edgeDensityIncrease");
  const rgbShifts = comparable.map((row) => row.pixelMetrics.maxMeanRgbShift);
  const callDeltas = comparable.map((row) => row.renderer.delta.calls);
  const triangleDeltas = comparable.map((row) => row.renderer.delta.triangles);
  const programDeltas = comparable.map((row) => row.renderer.delta.programs);
  const textureDeltas = comparable.map((row) => row.renderer.delta.textures);
  const webglDeltas = comparable.map((row) => row.perf.webglP50DeltaMs).filter((value) => typeof value === "number");
  const webglIncreases = comparable.map((row) => row.perf.webglP50Increase).filter((value) => typeof value === "number");
  const maxPaleTrimShareLoss = negativeRows.length === 0 ? 0 : Math.max(0, ...negativeRows.map((row) => -row.pixelMetrics.paleTrimShareDelta));
  const maxPaleTrimLumLoss = negativeRows.length === 0 ? 0 : Math.max(0, ...negativeRows.map((row) => -row.pixelMetrics.paleTrimMeanLumShift));
  const maxBrickResidualChange = negativeRows.length === 0 ? 0 : Math.max(...negativeRows.map((row) => Math.abs(row.pixelMetrics.brickResidualIncrease ?? 0)));
  const maxPositionDelta = Math.max(0, ...comparable.map((row) => row.playerPositionDeltaMeters));
  const machinePass =
    comparable.length === views.length &&
    (after.consoleErrors?.length ?? 0) === 0 &&
    (after.pageErrors?.length ?? 0) === 0 &&
    (after.totals?.collisionViolations ?? 1) === 0 &&
    (after.totals?.settleViolations ?? 1) === 0 &&
    (after.totals?.intendedPositionViolations ?? 1) === 0 &&
    maxPositionDelta <= 0.001 &&
    mean(ncWarmResidualIncreases) >= 0.08 &&
    ncWarmResidualIncreases.filter((value) => value >= 0.05).length >= 2 &&
    mean(ncWarmChromaIncreases) >= 0.025 &&
    mean(ncWarmBlockIncreases) >= 0.04 &&
    ncRows.every((row) => row.afterMetrics.surfaceResidualHighFrequencyMean <= 0.03) &&
    mean(rgbShifts) < 0.012 &&
    mean(broadIncreases) < 0.05 &&
    edgeIncreases.every((value) => value > -0.03) &&
    ncRows.every((row) => row.pixelMetrics.periodicityDelta <= 0.04) &&
    maxPaleTrimShareLoss <= 0.012 &&
    maxPaleTrimLumLoss <= 0.025 &&
    maxBrickResidualChange <= 0.025 &&
    callDeltas.every((value) => Math.abs(value) <= 1) &&
    triangleDeltas.every((value) => Math.abs(value) <= 256) &&
    mean(programDeltas) <= 1 &&
    mean(textureDeltas) <= 0 &&
    (mean(webglDeltas) <= 0.35 || mean(webglIncreases) <= 0.08);
  const output = {
    schemaVersion: 1,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    machinePass,
    machinePassCriteria: {
      allFiveViewsComparable: true,
      zeroConsolePageCollisionSettleAndIntendedPositionViolations: true,
      beforeAfterPlayerPositionDeltaAtMostMeters: 0.001,
      meanNewCabellSurfaceResidualIncreaseAtLeast: 0.08,
      newCabellSurfaceResidualIncreaseAtLeastFivePercentInViews: 2,
      meanNewCabellSurfaceChromaResidualIncreaseAtLeast: 0.025,
      meanNewCabellLocalContrastIncreaseAtLeast: 0.04,
      surfaceResidualAfterAtMost: 0.03,
      meanMaxMeanRgbShiftBelow: 0.012,
      meanBroadPatchStdIncreaseBelow: 0.05,
      jointEdgeDensityLossBelow: 0.03,
      periodicityDeltaAtMost: 0.04,
      paleTrimShareLossAtMost: 0.012,
      paleTrimMeanLumLossAtMost: 0.025,
      brickResidualAbsoluteChangeAtMost: 0.025,
      rendererCost: "per-view calls <= +/-1, triangles <= +/-256, mean programs <= +1, mean textures <= +0",
      frameCost: "mean webgl P50 <= +0.35 ms or <= +8%",
    },
    totals: {
      comparableViews: comparable.length,
      meanNewCabellSurfaceResidualIncrease: round(mean(ncWarmResidualIncreases), 6),
      newCabellViewsWithSurfaceResidualIncreaseAtLeastFivePercent: ncWarmResidualIncreases.filter((value) => value >= 0.05).length,
      meanNewCabellSurfaceChromaResidualIncrease: round(mean(ncWarmChromaIncreases), 6),
      meanNewCabellLocalContrastIncrease: round(mean(ncWarmBlockIncreases), 6),
      meanMaxMeanRgbShift: round(mean(rgbShifts), 6),
      meanBroadPatchStdIncrease: round(mean(broadIncreases), 6),
      newCabellEdgeDensityIncreases: edgeIncreases,
      newCabellPeriodicityAfter: ncRows.map((row) => row.afterMetrics.periodicityMaxAbs),
      newCabellPeriodicityDelta: ncRows.map((row) => row.pixelMetrics.periodicityDelta),
      maxPaleTrimShareLoss: round(maxPaleTrimShareLoss, 6),
      maxPaleTrimMeanLumLoss: round(maxPaleTrimLumLoss, 6),
      maxBrickResidualAbsoluteChange: round(maxBrickResidualChange, 6),
      rendererCallDeltaByView: callDeltas,
      rendererTriangleDeltaByView: triangleDeltas,
      rendererProgramDeltaByView: programDeltas,
      rendererTextureDeltaByView: textureDeltas,
      meanWebglP50DeltaMs: round(mean(webglDeltas), 4),
      meanWebglP50Increase: round(mean(webglIncreases), 6),
      maxBeforeAfterPlayerPositionDeltaMeters: round(maxPositionDelta, 6),
    },
    views: rows,
  };
  const outputPath = path.join(outDir, "ncmat-pavement-material-comparison.json");
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outputPath, machinePass, totals: output.totals }, null, 2)}\n`);
  if (!machinePass) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  await captureMode(args);
}
