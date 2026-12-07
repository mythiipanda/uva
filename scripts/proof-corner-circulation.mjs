import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-corner-circulation.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function lineFrameAt(lineId, fraction, lateralOffset = 0) {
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

function lineViewDefinition(id, note, lineId, playerFraction, playerOffset, targetFraction, targetOffset, pitch, stabilityPair = false) {
  const player = lineFrameAt(lineId, playerFraction, playerOffset);
  const target = lineFrameAt(lineId, targetFraction, targetOffset);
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

const views = [
  lineViewDefinition(
    "corner-arrival-circulation",
    "Corner arrival: concrete sidewalk joints, road/gutter edge construction, and the University Avenue walking corridor should read as one continuous public realm",
    "w934340960",
    0.84,
    0.08,
    0.2,
    0.95,
    -0.18,
    true,
  ),
  lineViewDefinition(
    "central-brick-path-close",
    "walking-scale central cross-Lawn brick/stone path: paver rhythm, restrained joints, edge bands, and surface value variation should be legible without glitter",
    "w267801642",
    0.34,
    0.36,
    0.58,
    -0.32,
    -0.5,
    true,
  ),
  lineViewDefinition(
    "mccormick-stair-ramp-transition",
    "measured McCormick stair with integrated ramp: stepped treads, smooth ramp chord, closed side seam, and terrain contact should remain coherent at walking scale",
    "w338428758",
    0.08,
    -0.2,
    0.72,
    -0.2,
    -0.16,
    false,
  ),
  lineViewDefinition(
    "mccormick-crossing-gutter-conformance",
    "measured McCormick crossing: crosswalk plate and paint should follow the depressed gutter/carriageway rather than floating or shimmering at glancing angle",
    "w609634824",
    0.16,
    0,
    0.86,
    0,
    -0.24,
    true,
  ),
  lineViewDefinition(
    "lawn-scott-route-corridor",
    "Lawn-to-Scott/O-Hill route corridor: measured road, curb, sidewalk, and crossing continuity should compose as an outdoor walking-scale corridor",
    "w135994164",
    0.68,
    0,
    0.49,
    0,
    -0.12,
    true,
  ),
];

// View-specific machine gates for walking-scale hardscape finish. They make the
// prior flat-red-path regression fail while preserving a distant-control ceiling
// against high-frequency shimmer; full-size image inspection remains required.
const hardscapeVisualAcceptance = {
  "corner-arrival-circulation": { minHardscapeShare: 0.24, minLocalContrastMean: 0.012, minEdgeDensity: 0.0022, maxStabilityMeanDifference: 0.006 },
  "central-brick-path-close": { minHardscapeShare: 0.42, minLocalContrastMean: 0.019, minEdgeDensity: 0.0038, maxStabilityMeanDifference: 0.006 },
  "mccormick-stair-ramp-transition": { minHardscapeShare: 0.28, minLocalContrastMean: 0.014, minEdgeDensity: 0.0025 },
  "mccormick-crossing-gutter-conformance": { minHardscapeShare: 0.34, minLocalContrastMean: 0.012, minEdgeDensity: 0.002, maxStabilityMeanDifference: 0.006 },
  "lawn-scott-route-corridor": { minHardscapeShare: 0.24, minLocalContrastMean: 0.01, minEdgeDensity: 0.0018, maxStabilityMeanDifference: 0.006 },
};

function evaluateHardscapeVisualAcceptance(result) {
  const spec = hardscapeVisualAcceptance[result.id];
  if (!spec) return [];
  const failures = [];
  const pixels = result.pixels;
  if (spec.minHardscapeShare !== undefined && pixels.hardscapeShare < spec.minHardscapeShare) failures.push(`hardscapeShare ${pixels.hardscapeShare} < ${spec.minHardscapeShare}`);
  if (spec.minGreenShare !== undefined && pixels.greenShare < spec.minGreenShare) failures.push(`greenShare ${pixels.greenShare} < ${spec.minGreenShare}`);
  // Contrast/edge gates are meaningful only where the fixed view actually
  // contains hardscape. The Lawn-axis distant control is intentionally almost
  // entirely turf (hardscapeShare is zero), so applying a hardscape contrast
  // ceiling there would incorrectly grade turf shader grain as path shimmer.
  const hardscapeVisible = pixels.hardscapeShare >= 0.05;
  if (spec.minLocalContrastMean !== undefined && pixels.localContrastMean < spec.minLocalContrastMean) failures.push(`localContrastMean ${pixels.localContrastMean} < ${spec.minLocalContrastMean}`);
  if (spec.maxLocalContrastMean !== undefined && hardscapeVisible && pixels.localContrastMean > spec.maxLocalContrastMean) failures.push(`localContrastMean ${pixels.localContrastMean} > ${spec.maxLocalContrastMean}`);
  if (spec.minEdgeDensity !== undefined && pixels.edgeDensity < spec.minEdgeDensity) failures.push(`edgeDensity ${pixels.edgeDensity} < ${spec.minEdgeDensity}`);
  if (spec.maxEdgeDensity !== undefined && hardscapeVisible && pixels.edgeDensity > spec.maxEdgeDensity) failures.push(`edgeDensity ${pixels.edgeDensity} > ${spec.maxEdgeDensity}`);
  if (spec.maxStabilityMeanDifference !== undefined && result.stability?.comparison?.comparable && result.stability.comparison.meanAbsChannelDifference > spec.maxStabilityMeanDifference) {
    failures.push(`stabilityMeanDifference ${result.stability.comparison.meanAbsChannelDifference} > ${spec.maxStabilityMeanDifference}`);
  }
  return failures;
}

async function analyzeScreenshotPixels(page, screenshot) {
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
    const x0 = Math.floor(width * 0.12);
    const x1 = Math.ceil(width * 0.88);
    const y0 = Math.floor(height * 0.34);
    const y1 = Math.ceil(height * 0.94);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const sampleWidth = x1 - x0;
    const sampleHeight = y1 - y0;
    const luminance = new Float32Array(sampleWidth * sampleHeight);
    let samples = 0;
    let hardscapeSamples = 0;
    let warmBrickSamples = 0;
    let paleMineralSamples = 0;
    let darkJointSamples = 0;
    let greenSamples = 0;
    for (let y = 0; y < sampleHeight; y += 1) {
      for (let x = 0; x < sampleWidth; x += 1) {
        const offset = (y * sampleWidth + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        luminance[y * sampleWidth + x] = lum;
        samples += 1;
        const greenish = g > r * 1.03 && g > b * 1.08;
        if (greenish) {
          greenSamples += 1;
          continue;
        }
        const warmBrick = r > 0.22 && r > g * 1.08 && g > b * 0.9 && lum > 0.14 && lum < 0.62;
        const paleMineral = Math.min(r, g, b) > 0.24 && lum > 0.3 && Math.max(r, g, b) - Math.min(r, g, b) < 0.16;
        const darkJoint = lum > 0.06 && lum < 0.24 && Math.max(r, g, b) - Math.min(r, g, b) < 0.13;
        if (warmBrick) warmBrickSamples += 1;
        if (paleMineral) paleMineralSamples += 1;
        if (darkJoint) darkJointSamples += 1;
        if (warmBrick || paleMineral || darkJoint) hardscapeSamples += 1;
      }
    }
    const blockSize = 8;
    let localContrastSum = 0;
    let localContrastBlocks = 0;
    for (let blockY = 0; blockY + blockSize <= sampleHeight; blockY += blockSize) {
      for (let blockX = 0; blockX + blockSize <= sampleWidth; blockX += blockSize) {
        let minimum = 1;
        let maximum = 0;
        for (let y = 0; y < blockSize; y += 1) {
          for (let x = 0; x < blockSize; x += 1) {
            const value = luminance[(blockY + y) * sampleWidth + blockX + x] ?? 0;
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        }
        localContrastSum += maximum - minimum;
        localContrastBlocks += 1;
      }
    }
    let edgeCount = 0;
    let edgeSamples = 0;
    for (let y = 0; y < sampleHeight - 1; y += 1) {
      for (let x = 0; x < sampleWidth - 1; x += 1) {
        const index = y * sampleWidth + x;
        const horizontal = Math.abs((luminance[index + 1] ?? 0) - (luminance[index] ?? 0));
        const vertical = Math.abs((luminance[index + sampleWidth] ?? 0) - (luminance[index] ?? 0));
        if (Math.max(horizontal, vertical) >= 0.055) edgeCount += 1;
        edgeSamples += 1;
      }
    }
    const round = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      hardscapeShare: round(samples === 0 ? 0 : hardscapeSamples / samples),
      warmBrickShare: round(samples === 0 ? 0 : warmBrickSamples / samples),
      paleMineralShare: round(samples === 0 ? 0 : paleMineralSamples / samples),
      darkJointShare: round(samples === 0 ? 0 : darkJointSamples / samples),
      greenShare: round(samples === 0 ? 0 : greenSamples / samples),
      localContrastMean: round(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
      edgeDensity: round(edgeSamples === 0 ? 0 : edgeCount / edgeSamples),
    };
  }, base64);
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
    // Stability is a world/rendering gate, not a HUD-notification gate. Use the
    // same outdoor lower-frame region as the hardscape pixel metrics so a
    // transient landmark-arrival toast cannot masquerade as surface shimmer.
    const x0 = Math.floor(a.width * 0.12);
    const x1 = Math.ceil(a.width * 0.88);
    const y0 = Math.floor(a.height * 0.34);
    const y1 = Math.ceil(a.height * 0.94);
    const count = (x1 - x0) * (y1 - y0);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const offset = (y * a.width + x) * 4;
        const diff = Math.max(
          Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
          Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
          Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
        );
        sum += diff;
        max = Math.max(max, diff);
        if (diff > 2) changed += 1;
      }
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
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
  // Circulation proof is surface/stability evidence, not first-discovery
  // progression evidence. Pre-seed the legitimate v5 gameplay save so landmark
  // celebration toasts/particles cannot contaminate comparable frames.
  window.localStorage.setItem("uva-simulator:save", JSON.stringify({
    version: 5,
    savedAt: "2026-01-01T00:00:00.000Z",
    progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
    gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
  }));
}, proofDiscoveredLandmarkIds);

const captureUrl = new URL(url);
captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
await menuButton.click({ timeout: 60000 });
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
      const fire = (type, clientY, movementY, target = globalThis) => {
        const event = new globalThis.PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 77,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: startX,
          clientY,
        });
        // Synthetic PointerEvents do not reliably populate movementX/Y. Drag
        // mode primarily uses client deltas, but explicit movement values keep
        // the proof correct if pointer lock engages in headless Chromium.
        Object.defineProperties(event, {
          movementX: { value: 0 },
          movementY: { value: movementY },
        });
        target.dispatchEvent(event);
      };
      fire("pointerdown", startY, 0, canvas);
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        fire("pointermove", startY + (delta * step) / steps, delta / steps);
      }
      fire("pointerup", startY + delta, 0);
    }, { delta: deltaPixels });
    await page.waitForTimeout(160);
  }
  currentPitch = targetPitch;
}

const results = [];
for (const [index, view] of views.entries()) {
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const groundY = collision.raycastDown(view.x, view.z, terrainY + 3) ?? terrainY;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await setPitch(view.pitch);
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const screenshotStats = await stat(path.join(outDir, filename));
  const pixels = await analyzeScreenshotPixels(page, screenshot);
  let stability = null;
  if (view.stabilityPair) {
    await page.waitForTimeout(520);
    const stabilityFilename = filename.replace(".png", "-stability-b.png");
    const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000 });
    stability = {
      firstFile: filename,
      secondFile: stabilityFilename,
      separationMs: 520,
      comparison: await compareScreenshots(page, screenshot, second),
    };
  }
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  results.push({
    id: view.id,
    note: view.note,
    file: filename,
    bytes: screenshotStats.size,
    axis: view.axis,
    x: view.x,
    z: view.z,
    terrainY,
    groundY,
    yaw,
    pitch: view.pitch,
    targetX: view.targetX,
    targetZ: view.targetZ,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
    pixels,
    stability,
  });
  results[results.length - 1].visualFailures = evaluateHardscapeVisualAcceptance(results[results.length - 1]);
}

const summary = {
  schemaVersion: 2,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.visualFailures.length === 0),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    visualFailures: results.reduce((sum, result) => sum + result.visualFailures.length, 0),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  visualAcceptance: hardscapeVisualAcceptance,
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-corner-circulation-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir }, null, 2)}\n`);
if (!summary.ok) process.exitCode = 1;
