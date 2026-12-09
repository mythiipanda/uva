import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "matsh2-connector-raster";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const args = process.argv.slice(2);

function round(value, digits = 6) {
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
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(750);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  if (readFileSync(ownerPath, "utf8").trim() !== LANE_ID) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(LOCK_DIR);
  } catch {
    // Another lane may acquire the lock immediately after this lane releases it.
  }
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

// The Commerce view exactly reproduces the COMM4 player/target. The connector
// crop is the continuous brick strip at the left edge of COMM4's larger crop;
// the comm4 crop is retained as the rectangular-opening context crop. Material
// close/context views are fixed before/after controls against flattening.
const views = [
  {
    id: "cobb-shumway-court-eye-level",
    note: "COMM4 exact courtyard eye-level player/target; primary connector brick striping evidence",
    x: 30,
    z: 354,
    targetX: 38,
    targetZ: 361,
    crops: {
      connectorContinuousBrick: { x: 1110, y: 20, width: 95, height: 660 },
      comm4ConnectorOpeningField: { x: 1120, y: 0, width: 310, height: 650 },
    },
  },
  {
    id: "east-lawn-colonnade-close-brick",
    note: "fixed close brick/colonnade material control; close brick midtone and mortar response must survive",
    x: 4.920351858682444,
    z: 67.43841146563521,
    yaw: 2.7391849705685587,
    groundY: 0.9506963726688713,
    crops: {
      materialControl: { x0: 0.08, y0: 0.08, x1: 0.92, y1: 0.92 },
    },
  },
  {
    id: "shumway-cobb-context",
    note: "wider Commerce/Rouss context control against broad facade darkening or flattening",
    x: 58,
    z: 300,
    targetX: 35,
    targetZ: 350,
    crops: {
      commerceContext: { x0: 0.08, y0: 0.08, x1: 0.94, y1: 0.92 },
    },
  },
];

async function analyzeScreenshot(page, screenshot, crops) {
  return page.evaluate(async ({ pngBase64, cropSpecs }) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const sourceCanvas = globalThis.document.createElement("canvas");
    sourceCanvas.width = image.width;
    sourceCanvas.height = image.height;
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) throw new Error("no source canvas context");
    sourceContext.drawImage(image, 0, 0);

    const analyzeRect = (rect) => {
      const data = sourceContext.getImageData(rect.x, rect.y, rect.width, rect.height).data;
      const width = rect.width;
      const height = rect.height;
      const luminance = new Float32Array(width * height);
      let meanR = 0;
      let meanG = 0;
      let meanB = 0;
      let meanLum = 0;
      let warmBrick = 0;
      let paleLowChroma = 0;
      let coolGlass = 0;
      let brightLinePixels = 0;
      let brightLineExcess = 0;
      let horizontalGradient = 0;
      let horizontalGradientSamples = 0;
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
        if (r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055 && lum < 0.78) warmBrick += 1;
        if (minimum > 0.16 && lum > 0.27 && chroma < 0.18) paleLowChroma += 1;
        if (b > 0.11 && b > r + 0.018 && g > r + 0.003 && chroma > 0.018 && lum < 0.64) coolGlass += 1;
      }
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const index = y * width + x;
          const center = luminance[index] ?? 0;
          const left = luminance[index - 1] ?? 0;
          const right = luminance[index + 1] ?? 0;
          const horizontal = Math.abs(right - left) * 0.5;
          horizontalGradient += horizontal;
          horizontalGradientSamples += 1;
          const excess = center - Math.max(left, right);
          if (excess > 0.018 && center > 0.12) {
            brightLinePixels += 1;
            brightLineExcess += excess;
          }
        }
      }
      const columnMeans = new Float32Array(width);
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let y = 0; y < height; y += 1) sum += luminance[y * width + x] ?? 0;
        columnMeans[x] = sum / height;
      }
      let columnStripeEnergy = 0;
      let columnStripePeakCount = 0;
      let columnStripeSamples = 0;
      for (let x = 1; x < width - 1; x += 1) {
        const center = columnMeans[x] ?? 0;
        columnStripeEnergy += Math.abs(((columnMeans[x + 1] ?? 0) - (columnMeans[x - 1] ?? 0)) * 0.5);
        columnStripeSamples += 1;
        if (center - Math.max(columnMeans[x - 1] ?? 0, columnMeans[x + 1] ?? 0) > 0.006) columnStripePeakCount += 1;
      }
      let residualSum = 0;
      let residualSamples = 0;
      let brickResidualSum = 0;
      let brickResidualSamples = 0;
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const index = y * width + x;
          let neighborSum = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx !== 0 || dy !== 0) neighborSum += luminance[(y + dy) * width + x + dx] ?? 0;
            }
          }
          const residual = Math.abs((luminance[index] ?? 0) - neighborSum / 8);
          residualSum += residual;
          residualSamples += 1;
          const offset = index * 4;
          const r = (data[offset] ?? 0) / 255;
          const g = (data[offset + 1] ?? 0) / 255;
          const b = (data[offset + 2] ?? 0) / 255;
          if (r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055) {
            brickResidualSum += residual;
            brickResidualSamples += 1;
          }
        }
      }
      let localContrastSum = 0;
      let localContrastBlocks = 0;
      const blockSize = 8;
      for (let blockY = 0; blockY + blockSize <= height; blockY += blockSize) {
        for (let blockX = 0; blockX + blockSize <= width; blockX += blockSize) {
          let minimum = 1;
          let maximum = 0;
          for (let y = 0; y < blockSize; y += 1) {
            for (let x = 0; x < blockSize; x += 1) {
              const value = luminance[(blockY + y) * width + blockX + x] ?? 0;
              minimum = Math.min(minimum, value);
              maximum = Math.max(maximum, value);
            }
          }
          localContrastSum += maximum - minimum;
          localContrastBlocks += 1;
        }
      }
      const sampleCount = width * height;
      const metric = (value) => Number(value.toFixed(6));
      return {
        rect,
        sampleCount,
        meanR: metric(meanR / sampleCount),
        meanG: metric(meanG / sampleCount),
        meanB: metric(meanB / sampleCount),
        meanLum: metric(meanLum / sampleCount),
        warmBrickShare: metric(warmBrick / sampleCount),
        paleLowChromaShare: metric(paleLowChroma / sampleCount),
        coolGlassShare: metric(coolGlass / sampleCount),
        horizontalGradientMean: metric(horizontalGradient / Math.max(1, horizontalGradientSamples)),
        brightVerticalLineShare: metric(brightLinePixels / Math.max(1, horizontalGradientSamples)),
        brightVerticalLineExcessMean: metric(brightLineExcess / Math.max(1, horizontalGradientSamples)),
        columnStripeEnergy: metric(columnStripeEnergy / Math.max(1, columnStripeSamples)),
        columnStripePeakShare: metric(columnStripePeakCount / Math.max(1, columnStripeSamples)),
        residualHighFrequencyMean: metric(residualSum / Math.max(1, residualSamples)),
        brickResidualHighFrequencyMean: metric(brickResidualSum / Math.max(1, brickResidualSamples)),
        localContrastMean: metric(localContrastSum / Math.max(1, localContrastBlocks)),
      };
    };

    const results = {};
    for (const [name, spec] of Object.entries(cropSpecs)) {
      const rect = typeof spec.x === "number"
        ? {
          x: Math.max(0, Math.floor(spec.x)),
          y: Math.max(0, Math.floor(spec.y)),
          width: Math.min(image.width, Math.ceil(spec.x + spec.width)) - Math.max(0, Math.floor(spec.x)),
          height: Math.min(image.height, Math.ceil(spec.y + spec.height)) - Math.max(0, Math.floor(spec.y)),
        }
        : {
          x: Math.max(0, Math.floor(image.width * spec.x0)),
          y: Math.max(0, Math.floor(image.height * spec.y0)),
          width: Math.min(image.width, Math.ceil(image.width * spec.x1)) - Math.max(0, Math.floor(image.width * spec.x0)),
          height: Math.min(image.height, Math.ceil(image.height * spec.y1)) - Math.max(0, Math.floor(image.height * spec.y0)),
        };
      const metrics = analyzeRect(rect);
      const cropCanvas = globalThis.document.createElement("canvas");
      cropCanvas.width = rect.width;
      cropCanvas.height = rect.height;
      const cropContext = cropCanvas.getContext("2d");
      if (!cropContext) throw new Error("no crop canvas context");
      cropContext.drawImage(sourceCanvas, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
      results[name] = {
        metrics,
        pngBase64: cropCanvas.toDataURL("image/png").split(",")[1],
      };
    }
    return { imageWidth: image.width, imageHeight: image.height, crops: results };
  }, { pngBase64: screenshot.toString("base64"), cropSpecs: crops });
}

async function captureMode(captureArgs) {
  const [rawUrl, outDir, label = "after"] = captureArgs;
  if (!rawUrl || !outDir) {
    console.error("usage: npx tsx scripts/proof-matsh2-connector-raster.mjs <url> <out-dir> [label]\n       npx tsx scripts/proof-matsh2-connector-raster.mjs --compare <before-json> <after-json> <out-dir>");
    process.exit(2);
  }
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  await mkdir(outDir, { recursive: true });
  await acquireBrowserProofLock();
  process.once("exit", releaseBrowserProofLock);
  const consoleErrors = [];
  const pageErrors = [];
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const analysisPage = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const landmarkIds = world.landmarks.map((landmark) => landmark.id);
  await page.addInitScript((discoveredLandmarks) => {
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
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, landmarkIds);

  const proofUrl = new URL(rawUrl);
  proofUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  const webglBackend = await page.evaluate(() => {
    const canvas = globalThis.document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) return { available: false };
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      available: true,
      vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    };
  });
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /enter the grounds/i }).first().waitFor({ state: "visible", timeout: 90000 });
  await page.getByRole("button", { name: /enter the grounds/i }).first().click();
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    const canvas = [...globalThis.document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas) throw new Error("primary WebGL canvas unavailable");
    for (const element of globalThis.document.body.querySelectorAll("*")) {
      if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) element.style.visibility = "hidden";
    }
  });

  const results = [];
  for (const view of views) {
    const groundY = view.groundY ?? terrain.sampleHeight(view.x, view.z);
    const yaw = view.yaw ?? yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1250);
    const filename = `${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const analysis = await analyzeScreenshot(analysisPage, screenshot, view.crops);
    for (const [cropName, cropResult] of Object.entries(analysis.crops)) {
      await writeFile(path.join(outDir, `${label}-${view.id}-${cropName}-crop.png`), Buffer.from(cropResult.pngBase64, "base64"));
    }
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const raycastGroundY = collision.raycastDown(view.x, view.z, 100);
    const roofDelta = raycastGroundY === null ? null : raycastGroundY - groundY;
    const settleDrift = state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) : null;
    const pixels = Object.fromEntries(Object.entries(analysis.crops).map(([name, crop]) => [name, crop.metrics]));
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      bytes: (await stat(path.join(outDir, filename))).size,
      x: view.x,
      z: view.z,
      yaw: round(yaw, 10),
      groundY: round(groundY, 5),
      targetX: view.targetX ?? null,
      targetZ: view.targetZ ?? null,
      raycastGroundY: raycastGroundY === null ? null : round(raycastGroundY, 5),
      roofDelta: roofDelta === null ? null : round(roofDelta, 5),
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits.length > 0 || capsuleHits.length > 0,
      settleDriftMeters: settleDrift === null ? null : round(settleDrift, 6),
      fixedPositionViolation: settleDrift === null || settleDrift > 0.001,
      proofCaptureViolation: state.capture?.proofHideLocalAvatar !== true || state.capture?.localAvatarGroupVisible !== false,
      player: state.player,
      renderer: state.renderer,
      capture: state.capture,
      pixels,
    });
  }
  await browser.close();
  collision.dispose();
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
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      fixedPositionViolations: results.filter((result) => result.fixedPositionViolation).length,
      proofCaptureViolations: results.filter((result) => result.proofCaptureViolation).length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
      rendererPrograms: results.map((result) => result.renderer?.programs ?? 0),
    },
    views: results,
  };
  const summaryPath = path.join(outDir, `${label}-matsh2-connector-raster.json`);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ summaryPath, totals: summary.totals, webglBackend, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2)}\n`);
  if (consoleErrors.length > 0 || pageErrors.length > 0 || summary.totals.collisionViolations > 0 || summary.totals.fixedPositionViolations > 0 || summary.totals.proofCaptureViolations > 0) process.exitCode = 1;
}

async function compareMode(compareArgs) {
  const [beforeJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!beforeJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: npx tsx scripts/proof-matsh2-connector-raster.mjs --compare <before-json> <after-json> <out-dir>");
    process.exit(2);
  }
  const before = JSON.parse(await readFile(beforeJsonPath, "utf8"));
  const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
  await mkdir(outDir, { recursive: true });
  const rows = [];
  for (const afterView of after.views) {
    const beforeView = before.views.find((candidate) => candidate.id === afterView.id);
    if (!beforeView) {
      rows.push({ id: afterView.id, comparable: false, reason: "missing-before-view" });
      continue;
    }
    const cropRows = {};
    for (const [cropName, afterPixels] of Object.entries(afterView.pixels ?? {})) {
      const beforePixels = beforeView.pixels?.[cropName] ?? {};
      const reduction = (key) => (beforePixels[key] ?? 0) > 0 ? round(((beforePixels[key] ?? 0) - (afterPixels[key] ?? 0)) / beforePixels[key], 6) : null;
      const delta = (key) => round((afterPixels[key] ?? 0) - (beforePixels[key] ?? 0), 6);
      cropRows[cropName] = {
        before: beforePixels,
        after: afterPixels,
        brightVerticalLineShareReduction: reduction("brightVerticalLineShare"),
        brightVerticalLineExcessReduction: reduction("brightVerticalLineExcessMean"),
        columnStripeEnergyReduction: reduction("columnStripeEnergy"),
        columnStripePeakShareReduction: reduction("columnStripePeakShare"),
        horizontalGradientReduction: reduction("horizontalGradientMean"),
        brickResidualHighFrequencyReduction: reduction("brickResidualHighFrequencyMean"),
        residualHighFrequencyReduction: reduction("residualHighFrequencyMean"),
        maxMeanRgbShift: Math.max(Math.abs(delta("meanR")), Math.abs(delta("meanG")), Math.abs(delta("meanB"))),
        meanLumShift: delta("meanLum"),
        warmBrickShareDelta: delta("warmBrickShare"),
        paleLowChromaShareDelta: delta("paleLowChromaShare"),
      };
    }
    rows.push({
      id: afterView.id,
      comparable: true,
      beforeFile: path.resolve(before.outDir, beforeView.file),
      afterFile: path.resolve(after.outDir, afterView.file),
      crops: cropRows,
      rendererDelta: {
        calls: (afterView.renderer?.calls ?? 0) - (beforeView.renderer?.calls ?? 0),
        triangles: (afterView.renderer?.triangles ?? 0) - (beforeView.renderer?.triangles ?? 0),
        programs: (afterView.renderer?.programs ?? 0) - (beforeView.renderer?.programs ?? 0),
      },
    });
  }
  const comparable = rows.filter((row) => row.comparable);
  const connector = comparable.find((row) => row.id === "cobb-shumway-court-eye-level")?.crops?.connectorContinuousBrick;
  const openingField = comparable.find((row) => row.id === "cobb-shumway-court-eye-level")?.crops?.comm4ConnectorOpeningField;
  const closeBrick = comparable.find((row) => row.id === "east-lawn-colonnade-close-brick")?.crops?.materialControl;
  const context = comparable.find((row) => row.id === "shumway-cobb-context")?.crops?.commerceContext;
  const callDeltas = comparable.map((row) => row.rendererDelta.calls);
  const triangleDeltas = comparable.map((row) => row.rendererDelta.triangles);
  const programDeltas = comparable.map((row) => row.rendererDelta.programs);
  const backendRenderer = String(after.webglBackend?.renderer ?? "");
  const realNvidia = /nvidia/i.test(backendRenderer) && !/swiftshader|llvmpipe/i.test(backendRenderer);
  const machinePass =
    comparable.length === views.length &&
    realNvidia &&
    (after.consoleErrors?.length ?? 0) === 0 &&
    (after.pageErrors?.length ?? 0) === 0 &&
    (after.totals?.collisionViolations ?? 1) === 0 &&
    (after.totals?.fixedPositionViolations ?? 1) === 0 &&
    (after.totals?.proofCaptureViolations ?? 1) === 0 &&
    (connector?.brightVerticalLineShareReduction ?? 0) >= 0.35 &&
    (connector?.columnStripeEnergyReduction ?? 0) >= 0.25 &&
    (openingField?.brightVerticalLineShareReduction ?? 0) >= 0.3 &&
    (closeBrick?.brickResidualHighFrequencyReduction ?? 1) <= 0.35 &&
    (closeBrick?.warmBrickShareDelta ?? -1) >= -0.025 &&
    Math.abs(context?.meanLumShift ?? 1) <= 0.035 &&
    callDeltas.every((value) => value <= 0) &&
    triangleDeltas.every((value) => value <= 0) &&
    programDeltas.every((value) => value <= 0);
  const output = {
    schemaVersion: 1,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    machinePass,
    machinePassCriteria: {
      realNvidiaVulkanRenderer: true,
      connectorBrightVerticalLineShareReductionAtLeast: 0.35,
      connectorColumnStripeEnergyReductionAtLeast: 0.25,
      openingFieldBrightVerticalLineShareReductionAtLeast: 0.3,
      closeBrickResidualLossAtMost: 0.35,
      closeBrickWarmBrickShareLossAtMost: 0.025,
      contextMeanLumShiftAbsoluteAtMost: 0.035,
      rendererCost: "zero positive per-view draw-call, triangle, or program delta",
      zeroConsolePageCollisionSettleAndProofCaptureViolations: true,
    },
    totals: {
      comparableViews: comparable.length,
      backendRenderer,
      connectorBrightVerticalLineShareReduction: connector?.brightVerticalLineShareReduction ?? null,
      connectorColumnStripeEnergyReduction: connector?.columnStripeEnergyReduction ?? null,
      openingFieldBrightVerticalLineShareReduction: openingField?.brightVerticalLineShareReduction ?? null,
      closeBrickResidualHighFrequencyReduction: closeBrick?.brickResidualHighFrequencyReduction ?? null,
      closeBrickWarmBrickShareDelta: closeBrick?.warmBrickShareDelta ?? null,
      contextMeanLumShift: context?.meanLumShift ?? null,
      rendererCallDeltaByView: callDeltas,
      rendererTriangleDeltaByView: triangleDeltas,
      rendererProgramDeltaByView: programDeltas,
    },
    views: rows,
  };
  const outputPath = path.join(outDir, "matsh2-connector-raster-comparison.json");
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outputPath, machinePass, totals: output.totals }, null, 2)}\n`);
  if (!machinePass) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  await captureMode(args);
}
