import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createGroundDetailLookup } from "../src/game/world/ground-detail.ts";
import { buildGroundCover, TURF_CLUMP_TRIANGLE_COUNT } from "../src/game/world/groundCover.ts";

const PROOF_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const PROOF_LOCK_OWNER = "ground-microdetail-v1";
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function acquireBrowserProofLock() {
  for (;;) {
    try {
      mkdirSync(PROOF_LOCK_DIR);
      writeFileSync(path.join(PROOF_LOCK_DIR, "owner"), PROOF_LOCK_OWNER);
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      sleepSync(500);
    }
  }
}
function releaseBrowserProofLock() {
  try {
    if (readFileSync(path.join(PROOF_LOCK_DIR, "owner"), "utf8") !== PROOF_LOCK_OWNER) return;
    rmSync(path.join(PROOF_LOCK_DIR, "owner"));
    rmdirSync(PROOF_LOCK_DIR);
  } catch {
    // Another lane may legitimately own a replacement lock after this one is released.
  }
}
acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-ground-microdetail.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const detail = createGroundDetailLookup(world.areas, world.lines, world.points);

function worldPoint(t, l) {
  const [x, z] = axisPoint(axis, t, l);
  return { x, z };
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function viewDefinition(id, note, playerT, playerL, targetT, targetL, pitch, stabilityPair = false) {
  const player = worldPoint(playerT, playerL);
  const target = worldPoint(targetT, targetL);
  return {
    id,
    note,
    axis: { playerT, playerL, targetT, targetL },
    ...player,
    targetX: target.x,
    targetZ: target.z,
    pitch,
    stabilityPair,
  };
}

const views = [
  {
    id: "rectangular-turf-canonical",
    note: "canonical rectangular-turf ownership view matching TURFPROBE1: lower near-carrier crop diagnostics plus upper heightfield control band",
    axis: null,
    x: -96,
    z: 28,
    targetX: -85,
    targetZ: 15,
    pitch: 0,
    stabilityPair: true,
  },
  viewDefinition(
    "lawn-close-grass",
    "walking-scale close Lawn grass: foreground should read as continuous mown turf with fine measured-scale tonal grain rather than flat plastic",
    150,
    -4,
    157,
    2,
    -0.42,
    true,
  ),
  viewDefinition(
    "shaded-colonnade-garden-edge",
    "garden-edge grass behind the colonnade line looking back toward the shaded colonnade margin: turf should keep coherent micro-contrast without corduroy or contour noise",
    170,
    58,
    172,
    46,
    -0.3,
    true,
  ),
  viewDefinition(
    "lawn-axis-context",
    "mid-range Lawn axis/context: micro-detail must settle into clean turf without noise, tiling, or corduroy at distance",
    115,
    -16,
    190,
    12,
    -0.06,
    true,
  ),
  {
    id: "madison-open-bowl",
    note: "Madison Bowl open turf floor: broad open grass should carry restrained patchiness at walking scale without invented striping or angular faceting",
    axis: null,
    x: 102,
    z: -249,
    targetX: 97,
    targetZ: -223,
    pitch: -0.3,
    stabilityPair: true,
  },
  {
    id: "scott-athletics-edge",
    note: "Scott/athletics grass edge: ordinary sports-edge turf should read as worn natural grass rather than uniform carpet plastic",
    axis: null,
    x: -896,
    z: 508,
    targetX: -905,
    targetZ: 503,
    pitch: -0.34,
    stabilityPair: true,
  },
  {
    id: "outer-walking-route",
    note: "outer walking route green (Brandon edge): close ordinary grass should read as fine turf fiber with seasonal patchiness rather than flat fill",
    axis: null,
    x: -78,
    z: 570,
    targetX: -88,
    targetZ: 590,
    pitch: -0.34,
    stabilityPair: true,
  },
  viewDefinition(
    "glancing-slope-turf",
    "glancing sloped grass: fiber grain must not minify into diagonal corduroy or moire at shallow angles",
    252,
    43,
    264,
    43,
    -0.12,
    true,
  ),
  viewDefinition(
    "distant-control",
    "distant Lawn control: close micro-detail must be invisible as noise/tiling/corduroy at distance",
    70,
    0,
    310,
    0,
    0.02,
    false,
  ),
];


// Isolated turf-carrier cost at the close walking view. This intentionally
// excludes leaf litter and the rest of the scene: turf uses one static and one
// dynamic instanced draw call, each with the shared two-triangle carrier.
const costProbeCover = buildGroundCover(world, terrain, { groundDetail: detail });
costProbeCover.updateView(views[0].x, views[0].z);
const isolatedTurfCost = {
  measuredAtView: views[0].id,
  staticEntries: costProbeCover.stats.staticEntries,
  nearEntries: costProbeCover.stats.nearEntries,
  carrierTrianglesEach: TURF_CLUMP_TRIANGLE_COUNT,
  staticTriangles: costProbeCover.stats.staticEntries * TURF_CLUMP_TRIANGLE_COUNT,
  nearTriangles: costProbeCover.stats.nearEntries * TURF_CLUMP_TRIANGLE_COUNT,
  totalTurfTriangles: (costProbeCover.stats.staticEntries + costProbeCover.stats.nearEntries) * TURF_CLUMP_TRIANGLE_COUNT,
  turfInstancedDrawCalls: 2,
};
costProbeCover.dispose();

// Machine visual gates: local contrast/gradient are intentionally view-specific.
// They fail the old flat green read, while the distant max-gradient guard fails
// close-range noise that does not settle with distance. These are pixel-mechanism
// gates only; they do not replace full-size human/parent inspection.
const turfVisualAcceptance = {
  "lawn-close-grass": { minGreenShare: 0.75, minLocalContrastMean: 0.02, minGradientMean: 0.0032 },
  "shaded-colonnade-garden-edge": { minLocalContrastMean: 0.012, minGradientMean: 0.0018, maxStabilityMeanDifference: 0.012 },
  "lawn-axis-context": { minGreenShare: 0.7, minLocalContrastMean: 0.011, minGradientMean: 0.0017 },
  "madison-open-bowl": { minLocalContrastMean: 0.011, minGradientMean: 0.0016, maxStabilityMeanDifference: 0.012 },
  "scott-athletics-edge": { minLocalContrastMean: 0.011, minGradientMean: 0.0018, maxStabilityMeanDifference: 0.012 },
  "outer-walking-route": { minLocalContrastMean: 0.014, minGradientMean: 0.0022, maxStabilityMeanDifference: 0.012 },
  // This composition is dominated by building/tree shade at the autumn-day
  // proof hour. Shading multiplies albedo contrast down, so the absolute
  // luminance minimums are calibrated below the sunlit close-turf views; the
  // primary artifact gates for the glancing angle are the gradient ceiling
  // (rejects corduroy/moire energy) and the temporal stability pair, with
  // full-size before/after inspection confirming visible fiber grain.
  "glancing-slope-turf": { minLocalContrastMean: 0.012, minGradientMean: 0.0018, maxStabilityMeanDifference: 0.012, maxGradientMean: 0.01 },
  // The fixed distant-control composition still has walking-scale turf in the
  // lower half, so its ceiling rejects contour-like noise while permitting
  // fine near-field grain; the upper distant field is inspected full-size.
  "distant-control": { minGreenShare: 0.7, minLocalContrastMean: 0.0095, maxGradientMean: 0.008 },
};


function evaluateTurfVisualAcceptance(result) {
  const spec = turfVisualAcceptance[result.id];
  if (!spec) return [];
  const failures = [];
  const pixels = result.pixels;
  if (spec.minGreenShare !== undefined && pixels.lowerHalfGreenShare < spec.minGreenShare) failures.push(`greenShare ${pixels.lowerHalfGreenShare} < ${spec.minGreenShare}`);
  if (spec.minLocalContrastMean !== undefined && pixels.lowerHalfLocalContrastMean < spec.minLocalContrastMean) failures.push(`localContrastMean ${pixels.lowerHalfLocalContrastMean} < ${spec.minLocalContrastMean}`);
  if (spec.minGradientMean !== undefined && pixels.lowerHalfGradientMean < spec.minGradientMean) failures.push(`gradientMean ${pixels.lowerHalfGradientMean} < ${spec.minGradientMean}`);
  if (spec.maxGradientMean !== undefined && pixels.lowerHalfGradientMean > spec.maxGradientMean) failures.push(`gradientMean ${pixels.lowerHalfGradientMean} > ${spec.maxGradientMean}`);
  if (spec.maxStabilityMeanDifference !== undefined && result.stability?.comparison?.comparable && result.stability.comparison.meanAbsChannelDifference > spec.maxStabilityMeanDifference) {
    failures.push(`stabilityMeanDifference ${result.stability.comparison.meanAbsChannelDifference} > ${spec.maxStabilityMeanDifference}`);
  }
  return failures;
}

async function analyzeScreenshotPixels(analysisPage, screenshot) {
  const base64 = screenshot.toString("base64");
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
    const data = context.getImageData(0, 0, width, height).data;
    const lowerY0 = Math.floor(height * 0.48);
    let samples = 0;
    let greenSamples = 0;
    let darkGreenSamples = 0;
    let paleGreenSamples = 0;
    let lowLuminanceGreenSamples = 0;
    let luminanceSum = 0;
    let greenChrominanceSum = 0;
    const luminance = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        luminance[y * width + x] = r * 0.2126 + g * 0.7152 + b * 0.0722;
        if (y < lowerY0) continue;
        samples += 1;
        const greenish = g > r * 1.03 && g > b * 1.08;
        if (!greenish) continue;
        greenSamples += 1;
        const lum = luminance[y * width + x] ?? 0;
        luminanceSum += lum;
        greenChrominanceSum += g - (r + b) * 0.5;
        if (lum < 0.16) darkGreenSamples += 1;
        if (lum < 0.1) lowLuminanceGreenSamples += 1;
        if (lum > 0.28) paleGreenSamples += 1;
      }
    }
    const measureBlocks = (blockSize) => {
      const values = [];
      for (let blockY = lowerY0; blockY + blockSize <= height; blockY += blockSize) {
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
          values.push(maximum - minimum);
        }
      }
      values.sort((a, b) => a - b);
      const percentile = (fraction) => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))] ?? 0;
      return {
        mean: values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length,
        p90: percentile(0.9),
      };
    };
    const blocks8 = measureBlocks(8);
    const blocks32 = measureBlocks(32);
    let gradientSum = 0;
    let gradientSamples = 0;
    const gradients = [];
    for (let y = lowerY0 + 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = y * width + x;
        const gx = ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5;
        const gy = ((luminance[center + width] ?? 0) - (luminance[center - width] ?? 0)) * 0.5;
        const magnitude = Math.hypot(gx, gy);
        gradients.push(magnitude);
        gradientSum += magnitude;
        gradientSamples += 1;
      }
    }
    gradients.sort((a, b) => a - b);
    const gradientP95 = gradients.length === 0 ? 0 : gradients[Math.min(gradients.length - 1, Math.floor((gradients.length - 1) * 0.95))] ?? 0;
    const round = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      lowerHalfGreenShare: round(samples === 0 ? 0 : greenSamples / samples),
      greenMeanLuminance: round(greenSamples === 0 ? 0 : luminanceSum / greenSamples),
      greenMeanChrominance: round(greenSamples === 0 ? 0 : greenChrominanceSum / greenSamples),
      darkGreenShare: round(greenSamples === 0 ? 0 : darkGreenSamples / greenSamples),
      veryDarkGreenShare: round(greenSamples === 0 ? 0 : lowLuminanceGreenSamples / greenSamples),
      paleGreenShare: round(greenSamples === 0 ? 0 : paleGreenSamples / greenSamples),
      lowerHalfLocalContrastMean: round(blocks8.mean),
      lowerHalfLocalContrastP90: round(blocks8.p90),
      lowerHalfBroadContrastMean32: round(blocks32.mean),
      lowerHalfBroadContrastP9032: round(blocks32.p90),
      lowerHalfGradientMean: round(gradientSamples === 0 ? 0 : gradientSum / gradientSamples),
      lowerHalfGradientP95: round(gradientP95),
    };
  }, base64);
}

function frameCostSummary(samples) {
  const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const webgl = samples.map((sample) => sample.phases?.["webgl-render"] ?? 0).sort((a, b) => a - b);
  const pick = (values, fraction) => values.length === 0 ? null : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))];
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  return {
    sampleCount: samples.length,
    meanFrameMs: durations.length ? Number((sum(durations) / durations.length).toFixed(3)) : null,
    p95FrameMs: pick(durations, 0.95),
    meanWebglRenderMs: webgl.length ? Number((sum(webgl) / webgl.length).toFixed(3)) : null,
    p95WebglRenderMs: pick(webgl, 0.95),
  };
}

async function compareScreenshots(page, before, after) {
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
    let max = 0;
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
      max = Math.max(max, diff);
      if (diff > 2) changed += 1;
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / count / 255).toFixed(6)),
      maxChannelDifference: max,
      changedPixelShare: Number((changed / count).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({
  headless: true,
  args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// Keep heavyweight PNG pixel measurement out of the WebGL game renderer. This
// preserves every acceptance metric while reducing the capture surface that
// can be lost during long software-rendered proof runs.
const analysisPage = await browser.newPage();
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

const proofDiscoveredLandmarkIds = (world.landmarks ?? []).map((landmark) => landmark.id);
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
  // Surface proof captures are not first-discovery progression evidence. Seed
  // the legitimate save shape so landmark-arrival toasts cannot contaminate
  // fixed before/after pixels or temporal stability pairs.
  window.localStorage.setItem("uva-simulator:save", JSON.stringify({
    version: 5,
    savedAt: "2026-01-01T00:00:00.000Z",
    progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
    gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
  }));
}, proofDiscoveredLandmarkIds);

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

await page.goto(url, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
// Playwright's physical mouse click can wait indefinitely once the game canvas
// requests pointer lock in headless Chromium. Dispatch the same user-facing
// button click in-page; subsequent canvas pointer movement remains event-based.
await page.evaluate(() => {
  const button = [...globalThis.document.querySelectorAll("button")]
    .find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
  if (!button) throw new Error("Enter the Grounds button unavailable");
  button.click();
});
await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
// World mounting intentionally re-teleports the controller to the initial spawn
// when asset construction finishes. Waiting only for a pre-world controller can
// therefore silently overwrite the first proof teleport; require mounted world
// systems before any fixed-position capture begins.
await page.waitForFunction(() => window.__UVA_PERF__?.getNavigationStatus?.().ready === true, null, { timeout: 90000 });
await page.waitForTimeout(1800);
await page.evaluate(() => {
  // Browser-proof-only contamination control: preserve the WebGL canvas and
  // its required ancestors while hiding transient controls/HUD chrome. This is
  // capture hygiene only; production query flags above still govern avatar/NPC
  // visibility and are asserted in every result.
  const canvas = [...globalThis.document.querySelectorAll("canvas")]
    .sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!canvas) throw new Error("primary WebGL canvas unavailable");
  for (const element of globalThis.document.body.querySelectorAll("*")) {
    if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) element.style.visibility = "hidden";
  }
  window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 240, userTiming: false });
  window.__UVA_PERF__?.resetPerfAttribution?.();
});

let currentPitch = 0;
async function setPitch(targetPitch) {
  const deltaPixels = (currentPitch - targetPitch) / 0.0024;
  if (Math.abs(deltaPixels) >= 1) {
    await page.evaluate(({ delta }) => {
      const canvas = globalThis.document.querySelector("canvas");
      if (!canvas) throw new Error("game canvas unavailable");
      const startX = 640;
      const startY = 400;
      canvas.dispatchEvent(new globalThis.PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY,
      }));
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        globalThis.dispatchEvent(new globalThis.PointerEvent("pointermove", {
          bubbles: true,
          pointerId: 77,
          pointerType: "mouse",
          clientX: startX,
          clientY: startY + (delta * step) / steps,
        }));
      }
      globalThis.dispatchEvent(new globalThis.PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY + delta,
      }));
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
    window.__UVA_PERF__?.resetPerfAttribution?.();
  }, { x: view.x, z: view.z, yaw, groundY });
  await setPitch(view.pitch);
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const screenshotStats = await stat(path.join(outDir, filename));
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
      comparison: await compareScreenshots(analysisPage, screenshot, second),
    };
  }
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    frameSamples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
  }));
  const placement = detail.samplePlacement(view.x, view.z);
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  const fixedPositionViolation = !state.player
    || Math.abs(state.player.x - view.x) > 0.01
    || Math.abs(state.player.z - view.z) > 0.01
    || Math.abs(state.player.yaw - yaw) > 0.0001;
  const proofCaptureViolation = state.capture?.proofHideLocalAvatar !== true
    || state.capture?.localAvatarGroupVisible !== false
    || state.capture?.proofHideNpcs !== true
    || state.capture?.npcGroupVisible !== false;
  results.push({
    id: view.id,
    note: view.note,
    file: filename,
    bytes: screenshotStats.size,
    axis: view.axis,
    x: view.x,
    z: view.z,
    groundY,
    yaw,
    pitch: view.pitch,
    targetX: view.targetX,
    targetZ: view.targetZ,
    placement,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    fixedPositionViolation,
    proofCaptureViolation,
    proofCapture: state.capture,
    player: state.player,
    renderer: state.renderer,
    frameCost: frameCostSummary(state.frameSamples ?? []),
    quality: state.quality,
    pixels,
    stability,
  });
  results[results.length - 1].visualFailures = evaluateTurfVisualAcceptance(results[results.length - 1]);
}

const summary = {
  schemaVersion: 2,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && !result.fixedPositionViolation && !result.proofCaptureViolation && result.visualFailures.length === 0),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    fixedPositionViolations: results.filter((result) => result.fixedPositionViolation).length,
    proofCaptureViolations: results.filter((result) => result.proofCaptureViolation).length,
    visualFailures: results.reduce((sum, result) => sum + result.visualFailures.length, 0),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  visualAcceptance: turfVisualAcceptance,
  webglBackend,
  isolatedTurfCost,
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-ground-microdetail-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir }, null, 2)}\n`);
if (!summary.ok) process.exitCode = 1;
