import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "walking-surface-material-finish-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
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
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(LOCK_DIR);
  } catch {
    // A replacement owner may legitimately appear after this owner releases.
  }
}

await acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function lineFrameAt(world, lineId, fraction, lateralOffset = 0) {
  const line = world.lines.find((candidate) => candidate.id === lineId);
  if (!line) throw new Error(`missing proof line ${lineId}`);
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index];
    const b = line.points[index + 1];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  const station = Math.max(0, Math.min(length, fraction * length));
  let index = 0;
  while (index < cumulative.length - 2 && cumulative[index + 1] < station) index += 1;
  const a = line.points[index];
  const b = line.points[index + 1];
  const segmentLength = Math.max(1e-7, cumulative[index + 1] - cumulative[index]);
  const t = (station - cumulative[index]) / segmentLength;
  const dx = (b[0] - a[0]) / segmentLength;
  const dz = (b[1] - a[1]) / segmentLength;
  const nx = dz;
  const nz = -dx;
  return {
    x: a[0] + (b[0] - a[0]) * t + nx * lateralOffset,
    z: a[1] + (b[1] - a[1]) * t + nz * lateralOffset,
  };
}

function lineView(world, id, note, lineId, playerFraction, playerOffset, targetFraction, targetOffset, pitch, stabilityPair = false) {
  const player = lineFrameAt(world, lineId, playerFraction, playerOffset);
  const target = lineFrameAt(world, lineId, targetFraction, targetOffset);
  return {
    id,
    note,
    line: { lineId, playerFraction, playerOffset, targetFraction, targetOffset },
    ...player,
    targetX: target.x,
    targetZ: target.z,
    pitch,
    stabilityPair,
  };
}

function exactView(id, note, x, z, targetX, targetZ, pitch, stabilityPair = false) {
  return { id, note, x, z, targetX, targetZ, pitch, stabilityPair };
}

async function analyzeScreenshotPixels(page, screenshot) {
  return page.evaluate(async (pngBase64) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const width = image.width;
    const height = image.height;
    const x0 = Math.floor(width * 0.08);
    const x1 = Math.ceil(width * 0.92);
    const y0 = Math.floor(height * 0.34);
    const y1 = Math.ceil(height * 0.96);
    const sampleWidth = x1 - x0;
    const sampleHeight = y1 - y0;
    const data = context.getImageData(x0, y0, sampleWidth, sampleHeight).data;
    const luminance = new Float32Array(sampleWidth * sampleHeight);
    let samples = 0;
    let hardscape = 0;
    let mineral = 0;
    let asphalt = 0;
    let brick = 0;
    let green = 0;
    for (let y = 0; y < sampleHeight; y += 1) {
      for (let x = 0; x < sampleWidth; x += 1) {
        const offset = (y * sampleWidth + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        luminance[y * sampleWidth + x] = lum;
        samples += 1;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const isGreen = g > r * 1.03 && g > b * 1.08;
        const isMineral = Math.min(r, g, b) > 0.22 && lum > 0.28 && chroma < 0.17;
        const isAsphalt = lum > 0.07 && lum < 0.35 && chroma < 0.13 && b >= r * 0.78;
        const isBrick = r > 0.18 && r > g * 1.3 && g > b * 0.88 && lum > 0.12 && lum < 0.62;
        if (isGreen) green += 1;
        if (isMineral) mineral += 1;
        if (isAsphalt) asphalt += 1;
        if (isBrick) brick += 1;
        if (isMineral || isAsphalt || isBrick) hardscape += 1;
      }
    }

    const blockStats = (blockSize) => {
      const ranges = [];
      const means = [];
      for (let by = 0; by + blockSize <= sampleHeight; by += blockSize) {
        for (let bx = 0; bx + blockSize <= sampleWidth; bx += blockSize) {
          let minimum = 1;
          let maximum = 0;
          let sum = 0;
          for (let y = 0; y < blockSize; y += 1) {
            for (let x = 0; x < blockSize; x += 1) {
              const value = luminance[(by + y) * sampleWidth + bx + x] ?? 0;
              minimum = Math.min(minimum, value);
              maximum = Math.max(maximum, value);
              sum += value;
            }
          }
          ranges.push(maximum - minimum);
          means.push(sum / (blockSize * blockSize));
        }
      }
      const mean = (values) => values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
      const meanOfMeans = mean(means);
      const variance = means.length === 0 ? 0 : means.reduce((total, value) => total + (value - meanOfMeans) ** 2, 0) / means.length;
      return { rangeMean: mean(ranges), meanStd: Math.sqrt(variance) };
    };
    const blocks8 = blockStats(8);
    const blocks24 = blockStats(24);
    let gradientSum = 0;
    let gradientP95Values = [];
    let edgeCount = 0;
    for (let y = 1; y < sampleHeight - 1; y += 1) {
      for (let x = 1; x < sampleWidth - 1; x += 1) {
        const center = y * sampleWidth + x;
        const gx = ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5;
        const gy = ((luminance[center + sampleWidth] ?? 0) - (luminance[center - sampleWidth] ?? 0)) * 0.5;
        const magnitude = Math.hypot(gx, gy);
        gradientSum += magnitude;
        gradientP95Values.push(magnitude);
        if (magnitude > 0.055) edgeCount += 1;
      }
    }
    gradientP95Values.sort((a, b) => a - b);
    const gradientSamples = gradientP95Values.length;
    const p95 = gradientSamples === 0 ? 0 : gradientP95Values[Math.min(gradientSamples - 1, Math.floor((gradientSamples - 1) * 0.95))] ?? 0;
    const roundMetric = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      hardscapeShare: roundMetric(samples === 0 ? 0 : hardscape / samples),
      mineralShare: roundMetric(samples === 0 ? 0 : mineral / samples),
      asphaltShare: roundMetric(samples === 0 ? 0 : asphalt / samples),
      brickShare: roundMetric(samples === 0 ? 0 : brick / samples),
      greenShare: roundMetric(samples === 0 ? 0 : green / samples),
      localContrastMean: roundMetric(blocks8.rangeMean),
      broadPatchRangeMean24: roundMetric(blocks24.rangeMean),
      broadPatchStd24: roundMetric(blocks24.meanStd),
      gradientMean: roundMetric(gradientSamples === 0 ? 0 : gradientSum / gradientSamples),
      gradientP95: roundMetric(p95),
      edgeDensity: roundMetric(gradientSamples === 0 ? 0 : edgeCount / gradientSamples),
    };
  }, screenshot.toString("base64"));
}

async function compareScreenshotBuffers(page, before, after) {
  return page.evaluate(async ([a64, b64]) => {
    const decode = async (pngBase64) => {
      const image = new globalThis.Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d canvas context");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const a = await decode(a64);
    const b = await decode(b64);
    if (a.width !== b.width || a.height !== b.height) return { comparable: false, reason: "dimension-mismatch" };
    let sum = 0;
    let changed = 0;
    const count = a.width * a.height;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const diff = Math.max(
        Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
        Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
        Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
      );
      sum += diff;
      if (diff > 2) changed += 1;
    }
    return {
      comparable: true,
      meanAbsChannelDifference: round(sum / count / 255, 6),
      changedPixelShare: round(changed / count, 6),
    };
    function round(value, digits) {
      return Number(value.toFixed(digits));
    }
  }, [before.toString("base64"), after.toString("base64")]);
}

async function compareMode(compareArgs) {
  const [baselineJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!baselineJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: tsx scripts/proof-walking-surface-materials.mjs --compare <baseline-json> <after-json> <out-dir>");
    process.exit(2);
  }
  const baseline = JSON.parse(await readFile(baselineJsonPath, "utf8"));
  const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage();
  const rows = [];
  for (const afterView of after.views) {
    const baselineView = baseline.views.find((candidate) => candidate.id === afterView.id);
    if (!baselineView) {
      rows.push({ id: afterView.id, comparable: false, reason: "missing-baseline-view" });
      continue;
    }
    const beforeBuffer = await readFile(path.resolve(baseline.outDir, baselineView.file));
    const afterBuffer = await readFile(path.resolve(after.outDir, afterView.file));
    const pixelChange = await compareScreenshotBuffers(page, beforeBuffer, afterBuffer);
    const broadBefore = baselineView.pixels?.broadPatchStd24 ?? 0;
    const broadAfter = afterView.pixels?.broadPatchStd24 ?? 0;
    const contrastBefore = baselineView.pixels?.localContrastMean ?? 0;
    const contrastAfter = afterView.pixels?.localContrastMean ?? 0;
    rows.push({
      id: afterView.id,
      beforeFile: path.resolve(baseline.outDir, baselineView.file),
      afterFile: path.resolve(after.outDir, afterView.file),
      pixelChange,
      metricDelta: Object.fromEntries(Object.entries(afterView.pixels ?? {}).filter(([, value]) => typeof value === "number").map(([key, value]) => [key, round(value - (baselineView.pixels?.[key] ?? value), 6)])),
      broadPatchReduction: broadBefore > 0 ? round((broadBefore - broadAfter) / broadBefore, 6) : null,
      broadPatchRangeReduction: (baselineView.pixels?.broadPatchRangeMean24 ?? 0) > 0 ? round(((baselineView.pixels?.broadPatchRangeMean24 ?? 0) - (afterView.pixels?.broadPatchRangeMean24 ?? 0)) / (baselineView.pixels?.broadPatchRangeMean24 ?? 1), 6) : null,
      localContrastReduction: contrastBefore > 0 ? round((contrastBefore - contrastAfter) / contrastBefore, 6) : null,
      renderer: {
        baseline: baselineView.renderer ?? null,
        after: afterView.renderer ?? null,
        delta: {
          calls: (afterView.renderer?.calls ?? 0) - (baselineView.renderer?.calls ?? 0),
          triangles: (afterView.renderer?.triangles ?? 0) - (baselineView.renderer?.triangles ?? 0),
          programs: (afterView.renderer?.programs ?? 0) - (baselineView.renderer?.programs ?? 0),
        },
      },
    });
  }
  await browser.close();
  const comparable = rows.filter((row) => row.pixelChange?.comparable);
  const reductions = comparable.map((row) => row.broadPatchReduction).filter((value) => typeof value === "number");
  const contrastReductions = comparable.map((row) => row.localContrastReduction).filter((value) => typeof value === "number");
  const mean = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
  const machinePass =
    comparable.length >= 5 &&
    (after.consoleErrors?.length ?? 0) === 0 &&
    (after.pageErrors?.length ?? 0) === 0 &&
    (after.totals?.collisionViolations ?? 1) === 0 &&
    mean(reductions) > 0.02 &&
    reductions.filter((value) => value > 0.04).length >= 2 &&
    mean(contrastReductions) > 0.03 &&
    mean(rows.map((row) => row.renderer?.delta?.calls ?? 0)) <= 1 &&
    mean(rows.map((row) => row.renderer?.delta?.triangles ?? 0)) <= 0 &&
    mean(rows.map((row) => row.renderer?.delta?.programs ?? 0)) <= 1;
  const output = {
    schemaVersion: 1,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    machinePass,
    machinePassCriteria: {
      comparableViewsAtLeast: 5,
      noConsoleOrPageErrors: true,
      noCollisionViolations: true,
      meanBroadPatchReductionAbove: 0.02,
      broadPatchReductionOverFourPercentInAtLeastViews: 2,
      meanLocalContrastReductionAbove: 0.03,
      rendererCostDelta: "mean calls <= +1, triangles <= +0, programs <= +1 (allows lazy compile variance)",
    },
    totals: {
      views: rows.length,
      comparableViews: comparable.length,
      meanBroadPatchReduction: round(mean(reductions), 6),
      viewsWithBroadPatchReductionOverFourPercent: reductions.filter((value) => value > 0.04).length,
      meanLocalContrastReduction: round(mean(contrastReductions), 6),
      meanChangedPixelShare: round(mean(comparable.map((row) => row.pixelChange.changedPixelShare)), 6),
      rendererCallDelta: round(mean(rows.map((row) => row.renderer?.delta?.calls ?? 0)), 3),
      rendererTriangleDelta: round(mean(rows.map((row) => row.renderer?.delta?.triangles ?? 0)), 3),
      rendererProgramDelta: round(mean(rows.map((row) => row.renderer?.delta?.programs ?? 0)), 3),
    },
    views: rows,
  };
  const outputPath = path.join(outDir, "walking-surface-materials-comparison.json");
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outputPath, machinePass, totals: output.totals }, null, 2)}\n`);
  if (!machinePass) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  const [rawUrl, outDir, label = "after"] = args;
  if (!rawUrl || !outDir) {
    console.error("usage: tsx scripts/proof-walking-surface-materials.mjs <url> <out-dir> [label]");
    process.exit(2);
  }
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const views = [
    lineView(
      world,
      "central-lawn-colonnade-paving",
      "central Lawn colonnade herringbone paving: close brick/mineral paving should read as scale-appropriate units and mineral surface rather than diamond noise",
      "w267801599",
      0.52,
      -0.1,
      0.54,
      1.35,
      -0.4,
      true,
    ),
    lineView(
      world,
      "central-crosswalk-brick-pavers",
      "central Lawn crosswalk: paver/mortar rhythm should carry the material read while fine aggregate remains restrained",
      "w267801642",
      0.34,
      0.36,
      0.58,
      -0.32,
      -0.42,
      true,
    ),
    lineView(
      world,
      "corner-west-main-concrete-asphalt",
      "Corner/West Main concrete sidewalk and asphalt carriageway: continuous mineral/asphalt material without mottled diamond patchwork",
      "w911087681",
      0.62,
      0,
      0.94,
      0.3,
      -0.42,
      true,
    ),
    exactView(
      "newcomb-central-plaza-concrete",
      "Newcomb/central plaza concrete and asphalt context: broad walking surfaces should be continuous cast pavement rather than procedural blotches",
      -262.132,
      -111.633,
      -230.5,
      -134.946,
      -0.3,
      true,
    ),
    lineView(
      world,
      "outer-scott-athletics-route",
      "outer Scott/athletics concrete route: outer-route sidewalk should remain coherent at walking scale beside the asphalt edge",
      "w935852720",
      0.45,
      0,
      0.78,
      0.3,
      -0.4,
      true,
    ),
    lineView(
      world,
      "close-turf-path-edge",
      "close turf/path edge: turf should meet the constructed path edge as fine grass rather than contour squiggles or angular pale patches",
      "w267801636",
      0.3,
      1.48,
      0.72,
      1.02,
      -0.34,
      true,
    ),
  ];

  await mkdir(outDir, { recursive: true });
  const consoleErrors = [];
  const pageErrors = [];
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const analysisPage = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const discoveredLandmarks = world.landmarks.map((landmark) => landmark.id);
  await page.addInitScript((landmarkIds) => {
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
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
  }, discoveredLandmarks);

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
  await page.evaluate(() => {
    const button = [...globalThis.document.querySelectorAll("button")].find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
    if (!button) throw new Error("Enter the Grounds button unavailable");
    button.click();
  });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      await page.evaluate(({ delta }) => {
        const canvas = globalThis.document.querySelector("canvas");
        if (!canvas) throw new Error("game canvas unavailable");
        const startX = 640;
        const startY = 400;
        canvas.dispatchEvent(new globalThis.PointerEvent("pointerdown", { bubbles: true, pointerId: 77, pointerType: "mouse", button: 0, clientX: startX, clientY: startY }));
        const steps = 8;
        for (let step = 1; step <= steps; step += 1) {
          globalThis.dispatchEvent(new globalThis.PointerEvent("pointermove", { bubbles: true, pointerId: 77, pointerType: "mouse", clientX: startX, clientY: startY + (delta * step) / steps }));
        }
        globalThis.dispatchEvent(new globalThis.PointerEvent("pointerup", { bubbles: true, pointerId: 77, pointerType: "mouse", button: 0, clientX: startX, clientY: startY + delta }));
      }, { delta: deltaPixels });
      await page.waitForTimeout(160);
    }
    currentPitch = targetPitch;
  }

  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(view.pitch);
    await page.waitForTimeout(900);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const fileStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(analysisPage, screenshot);
    let stability = null;
    if (view.stabilityPair) {
      await page.waitForTimeout(520);
      const stabilityFilename = filename.replace(".png", "-stability-b.png");
      const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000 });
      stability = {
        firstFile: filename,
        secondFile: stabilityFilename,
        separationMs: 520,
        comparison: await compareScreenshotBuffers(analysisPage, screenshot, second),
      };
    }
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      bytes: fileStats.size,
      x: view.x,
      z: view.z,
      targetX: view.targetX,
      targetZ: view.targetZ,
      yaw,
      pitch: view.pitch,
      groundY,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player: state.player,
      renderer: state.renderer,
      quality: state.quality,
      capture: state.capture,
      pixels,
      stability,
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
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      unstableViews: results.filter((result) => result.stability?.comparison?.comparable && result.stability.comparison.meanAbsChannelDifference > 0.012).length,
    },
    views: results,
  };
  const summaryPath = path.join(outDir, `${label}-walking-surface-materials.json`);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ summaryPath, totals: summary.totals, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2)}\n`);
  if (consoleErrors.length > 0 || pageErrors.length > 0 || summary.totals.collisionViolations > 0) process.exitCode = 1;
}
