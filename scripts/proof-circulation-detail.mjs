import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "circulation-intersections-v1";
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
      await sleep(1000);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) throw new Error(`refusing to release browser proof lock owned by ${owner}`);
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

function assertNoPerformanceMatrix() {
  const output = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
  const active = output.split("\n").filter((line) =>
    (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("proof-circulation-detail"),
  );
  if (active.length > 0) throw new Error(`parent performance matrix active; browser proof must wait: ${active[0].trim()}`);
}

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

function lineViewDefinition(world, id, note, lineId, playerFraction, playerOffset, targetFraction, targetOffset, pitch, stabilityPair = false) {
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
    let hardscapeRegionSum = 0;
    let hardscapeRegionChanged = 0;
    let hardscapeRegionCount = 0;
    const count = a.width * a.height;
    const x0 = Math.floor(a.width * 0.08);
    const x1 = Math.ceil(a.width * 0.92);
    const y0 = Math.floor(a.height * 0.25);
    const y1 = Math.ceil(a.height * 0.95);
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const diff = Math.max(
        Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
        Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
        Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
      );
      sum += diff;
      if (diff > 2) changed += 1;
      const x = pixel % a.width;
      const y = Math.floor(pixel / a.width);
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        hardscapeRegionCount += 1;
        hardscapeRegionSum += diff;
        if (diff > 2) hardscapeRegionChanged += 1;
      }
    }
    const metric = (value, digits = 6) => Number(value.toFixed(digits));
    return {
      comparable: true,
      width: a.width,
      height: a.height,
      meanAbsChannelDifference: metric(sum / count / 255),
      changedPixelShare: metric(changed / count),
      hardscapeRegion: {
        crop: { x0: 0.08, y0: 0.25, x1: 0.92, y1: 0.95 },
        meanAbsChannelDifference: metric(hardscapeRegionCount === 0 ? 0 : hardscapeRegionSum / hardscapeRegionCount / 255),
        changedPixelShare: metric(hardscapeRegionCount === 0 ? 0 : hardscapeRegionChanged / hardscapeRegionCount),
      },
    };
  }, [before.toString("base64"), after.toString("base64")]);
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
    const y0 = Math.floor(height * 0.25);
    const y1 = Math.ceil(height * 0.95);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const sampleWidth = x1 - x0;
    const sampleHeight = y1 - y0;
    let samples = 0;
    let hardscapeSamples = 0;
    let paleMineralSamples = 0;
    let asphaltSamples = 0;
    let darkJointSamples = 0;
    let paintSamples = 0;
    const luminance = new Float32Array(sampleWidth * sampleHeight);
    for (let y = 0; y < sampleHeight; y += 1) {
      for (let x = 0; x < sampleWidth; x += 1) {
        const offset = (y * sampleWidth + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        luminance[y * sampleWidth + x] = lum;
        samples += 1;
        const paleMineral = Math.min(r, g, b) > 0.24 && lum > 0.3 && Math.max(r, g, b) - Math.min(r, g, b) < 0.16;
        const asphalt = lum > 0.08 && lum < 0.34 && b >= r * 0.86 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        const darkJoint = lum > 0.045 && lum < 0.22 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        const paint = lum > 0.48 && Math.max(r, g, b) - Math.min(r, g, b) < 0.14;
        if (paleMineral) paleMineralSamples += 1;
        if (asphalt) asphaltSamples += 1;
        if (darkJoint) darkJointSamples += 1;
        if (paint) paintSamples += 1;
        if (paleMineral || asphalt || darkJoint || paint) hardscapeSamples += 1;
      }
    }
    let localContrastSum = 0;
    let localContrastBlocks = 0;
    const blockSize = 8;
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
    const metric = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      hardscapeShare: metric(samples === 0 ? 0 : hardscapeSamples / samples),
      paleMineralShare: metric(samples === 0 ? 0 : paleMineralSamples / samples),
      asphaltShare: metric(samples === 0 ? 0 : asphaltSamples / samples),
      darkJointShare: metric(samples === 0 ? 0 : darkJointSamples / samples),
      paintShare: metric(samples === 0 ? 0 : paintSamples / samples),
      localContrastMean: metric(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
    };
  }, screenshot.toString("base64"));
}

async function captureMode(captureArgs) {
  const [url, outDir, label = "after"] = captureArgs;
  if (!url || !outDir) {
    console.error("usage: tsx scripts/proof-circulation-detail.mjs <url> <out-dir> [label]");
    process.exit(2);
  }
  assertNoPerformanceMatrix();
  await acquireBrowserProofLock();
  let lockAcquired = true;
  let browser;
  let collision;
  try {
    const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
    collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const hardscapeModule = await import("../src/game/world/hardscape.ts");
    const admission = typeof hardscapeModule.describeOuterRouteHardscapeAdmission === "function"
      ? hardscapeModule.describeOuterRouteHardscapeAdmission(world.lines)
      : null;

    const views = [
      lineViewDefinition(world, "corner-west-main-crossing", "Corner/West Main crossing: the existing OSM crossing centerline, plate edges, and adjoining sidewalk endpoints should read as one physically continuous walking route", "w934338500", 0.02, 0.35, 0.98, -0.25, -0.38, true),
      lineViewDefinition(world, "central-lawn-crossing-pavers", "central Lawn crossing: brick/stone paver mortar and edge construction should sit close to the walking surface rather than reading as raised cords", "w267801642", 0.34, 0.36, 0.58, -0.32, -0.42, true),
      lineViewDefinition(world, "mccormick-alderman-crossing", "McCormick/Alderman crossing: measured sidewalk endpoints and the existing asphalt crossing should meet without a floating plate, hard seam, or invented intersection widening", "w929314302", 0.02, 0.35, 0.98, -0.2, -0.34, true),
      lineViewDefinition(world, "newcomb-lowered-curb-ramp", "Newcomb measured cross-section control: only the OSM-supported lowered-kerb endpoint should show ramp-edge articulation; the unsupported raised endpoint must remain unchanged", "w932009532", 0.08, 0.45, 0.92, -0.25, -0.24),
      lineViewDefinition(world, "madison-preston-crossing", "Madison/Preston crossing: the bounded existing crossing chain should carry aligned plate edges and restrained definition without network-wide clutter", "w1053956315", 0.02, 0.25, 0.92, 0.15, -0.3, true),
      lineViewDefinition(world, "scott-athletics-grade-sidewalk", "Scott/athletics grade-change sidewalk: the measured concrete walkway descending beside Alderman Road should read as jointed walkable construction rather than a terraced or floating strip", "w935852720", 0.45, 0, 0.78, 0.3, -0.4, true),
    ];

    await mkdir(outDir, { recursive: true });
    const consoleErrors = [];
    const pageErrors = [];
    browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
          customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: [],
          foundMarks: [],
        },
      }));
    });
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
        const startX = 640;
        const startY = 400;
        await page.mouse.move(startX, startY);
        await page.mouse.down();
        const steps = 8;
        for (let step = 1; step <= steps; step += 1) {
          await page.mouse.move(startX, startY + (deltaPixels * step) / steps);
        }
        await page.mouse.up();
        await page.waitForTimeout(240);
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
      await page.waitForTimeout(1000);
      const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
      const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
      const screenshotStats = await stat(path.join(outDir, filename));
      const pixels = await analyzeScreenshotPixels(page, screenshot);
      let stability = null;
      if (view.stabilityPair) {
        await page.waitForTimeout(520);
        const stabilityFilename = filename.replace(".png", "-stability-b.png");
        const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000 });
        stability = { firstFile: filename, secondFile: stabilityFilename, separationMs: 520, comparison: await compareScreenshotBuffers(page, screenshot, second) };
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
        artifactPath: path.resolve(outDir, filename),
        bytes: screenshotStats.size,
        line: view.line,
        x: round(view.x, 6),
        z: round(view.z, 6),
        terrainY: round(terrainY, 6),
        groundY: round(groundY, 6),
        terrainToGroundDeltaMeters: round(groundY - terrainY, 6),
        yaw: round(yaw, 8),
        pitch: view.pitch,
        targetX: round(view.targetX, 6),
        targetZ: round(view.targetZ, 6),
        collisionCircleHits: circleHits,
        collisionCapsuleHits: capsuleHits,
        collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
        player: state.player,
        renderer: state.renderer,
        quality: state.quality,
        pixels,
        stability,
      });
    }

    const summary = {
      schemaVersion: 1,
      lane: LANE_ID,
      label,
      generatedAt: new Date().toISOString(),
      url,
      outDir: path.resolve(outDir),
      ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
      admission,
      evidenceSeparation: {
        measured: "existing OSM way centerlines/tags, compiled crossing endpoints with lowered-kerb observations, measured stair counts/incline where present, terrain endpoints, and compiled cross-section stations; no geography is re-authored",
        published: "no new external dimensional publication or copied asset is introduced by this lane",
        derived: "sub-centimetre nosing relief, control-joint spacing/lifts plus shallow derived arrises, measured-cross-section gutter-flowline seams, ramp-edge accent placement, flush adjacent crossing paint/plate lanes sampled along existing centerlines for terrain-conforming grade continuity, and anti-z-fighting clearances derived from the existing admitted construction templates",
        inferred: "untagged Madison/Preston and JPJ sidewalk material remains the pre-existing concrete fallback rather than a measured material claim; unsupported/unknown kerb endpoints receive no ramp accent, generic crossings claim no measured longitudinal profile, and no measured corner radius or transverse end-bar marking is claimed",
      },
      totals: {
        views: results.length,
        collisionViolations: results.filter((result) => result.collisionViolation).length,
        consoleErrors: consoleErrors.length,
        pageErrors: pageErrors.length,
      },
      views: results,
      consoleErrors,
      pageErrors,
    };
    await writeFile(path.join(outDir, `${label}-circulation-detail-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir: path.resolve(outDir) }, null, 2)}\n`);
    if (!summary.ok) process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (collision) collision.dispose();
    if (lockAcquired) releaseBrowserProofLock();
  }
}

async function compareMode(compareArgs) {
  const [baselineJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!baselineJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: tsx scripts/proof-circulation-detail.mjs --compare <baseline-json> <after-json> <out-dir>");
    process.exit(2);
  }
  assertNoPerformanceMatrix();
  await acquireBrowserProofLock();
  let lockAcquired = true;
  let browser;
  try {
    const baseline = JSON.parse(await readFile(baselineJsonPath, "utf8"));
    const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
    await mkdir(outDir, { recursive: true });
    browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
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
      rows.push({
        id: afterView.id,
        baselineFile: path.resolve(baseline.outDir, baselineView.file),
        afterFile: path.resolve(after.outDir, afterView.file),
        pixelChange,
        pixelMetricDelta: Object.fromEntries(Object.entries(afterView.pixels ?? {}).filter(([, value]) => typeof value === "number").map(([key, value]) => [key, round(value - (baselineView.pixels?.[key] ?? value), 6)])),
        renderer: {
          baseline: baselineView.renderer ?? null,
          after: afterView.renderer ?? null,
          delta: {
            calls: (afterView.renderer?.calls ?? 0) - (baselineView.renderer?.calls ?? 0),
            triangles: (afterView.renderer?.triangles ?? 0) - (baselineView.renderer?.triangles ?? 0),
            geometries: (afterView.renderer?.geometries ?? 0) - (baselineView.renderer?.geometries ?? 0),
            textures: (afterView.renderer?.textures ?? 0) - (baselineView.renderer?.textures ?? 0),
            programs: (afterView.renderer?.programs ?? 0) - (baselineView.renderer?.programs ?? 0),
          },
        },
        stability: afterView.stability ?? null,
      });
    }
    const comparableRows = rows.filter((row) => row.pixelChange?.comparable);
    const mean = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
    const comparison = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      baselineJson: path.resolve(baselineJsonPath),
      afterJson: path.resolve(afterJsonPath),
      artifactPaths: { baselineOutDir: baseline.outDir, afterOutDir: after.outDir, comparisonOutDir: path.resolve(outDir) },
      admission: after.admission ?? null,
      totals: {
        views: rows.length,
        comparableViews: comparableRows.length,
        baselineConsoleErrors: baseline.consoleErrors?.length ?? 0,
        afterConsoleErrors: after.consoleErrors?.length ?? 0,
        baselinePageErrors: baseline.pageErrors?.length ?? 0,
        afterPageErrors: after.pageErrors?.length ?? 0,
        collisionViolationsBaseline: baseline.totals?.collisionViolations ?? null,
        collisionViolationsAfter: after.totals?.collisionViolations ?? null,
        meanChangedPixelShare: round(mean(comparableRows.map((row) => row.pixelChange.changedPixelShare)), 6),
        meanHardscapeRegionChangedPixelShare: round(mean(comparableRows.map((row) => row.pixelChange.hardscapeRegion.changedPixelShare)), 6),
        meanRendererCallDelta: round(mean(rows.map((row) => row.renderer?.delta.calls ?? 0)), 3),
        meanRendererTriangleDelta: round(mean(rows.map((row) => row.renderer?.delta.triangles ?? 0)), 3),
        maxRendererCallDelta: Math.max(0, ...rows.map((row) => row.renderer?.delta.calls ?? 0)),
        maxRendererTriangleDelta: Math.max(0, ...rows.map((row) => row.renderer?.delta.triangles ?? 0)),
      },
      views: rows,
    };
    const outputPath = path.join(outDir, "circulation-detail-comparison.json");
    await writeFile(outputPath, `${JSON.stringify(comparison, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify({ outputPath, totals: comparison.totals }, null, 2)}\n`);
  } finally {
    if (browser) await browser.close();
    if (lockAcquired) releaseBrowserProofLock();
  }
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  await captureMode(args);
}
