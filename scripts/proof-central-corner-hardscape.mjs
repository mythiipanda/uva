import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const args = process.argv.slice(2);

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

async function decodePngInPage(page, pngBase64) {
  return page.evaluate(async (encoded) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  }, pngBase64);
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
    let max = 0;
    let changed = 0;
    let hardscapeRegionSum = 0;
    let hardscapeRegionChanged = 0;
    let hardscapeRegionCount = 0;
    const count = a.width * a.height;
    const x0 = Math.floor(a.width * 0.1);
    const x1 = Math.ceil(a.width * 0.9);
    const y0 = Math.floor(a.height * 0.28);
    const y1 = Math.ceil(a.height * 0.94);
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
      const x = pixel % a.width;
      const y = Math.floor(pixel / a.width);
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        hardscapeRegionCount += 1;
        hardscapeRegionSum += diff;
        if (diff > 2) hardscapeRegionChanged += 1;
      }
    }
    const roundMetric = (value, digits = 5) => Number(value.toFixed(digits));
    return {
      comparable: true,
      width: a.width,
      height: a.height,
      meanAbsChannelDifference: roundMetric(sum / count / 255, 6),
      maxChannelDifference: max,
      changedPixelShare: roundMetric(changed / count, 6),
      hardscapeRegion: {
        crop: { x0: 0.1, y0: 0.28, x1: 0.9, y1: 0.94 },
        meanAbsChannelDifference: roundMetric(hardscapeRegionCount === 0 ? 0 : hardscapeRegionSum / hardscapeRegionCount / 255, 6),
        changedPixelShare: roundMetric(hardscapeRegionCount === 0 ? 0 : hardscapeRegionChanged / hardscapeRegionCount, 6),
      },
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

async function compareMode(compareArgs) {
  const [baselineJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!baselineJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: tsx scripts/proof-central-corner-hardscape.mjs --compare <baseline-json> <after-json> <out-dir>");
    process.exit(2);
  }
  const baseline = JSON.parse(await readFile(baselineJsonPath, "utf8"));
  const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
  const outputIsFile = outDir.toLowerCase().endsWith(".json");
  const outputPath = outputIsFile ? path.resolve(outDir) : path.join(outDir, "central-corner-hardscape-comparison.json");
  await mkdir(outputIsFile ? path.dirname(outputPath) : outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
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
  await browser.close();
  const comparableRows = rows.filter((row) => row.pixelChange?.comparable);
  const mean = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
  const comparison = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baselineJson: path.resolve(baselineJsonPath),
    afterJson: path.resolve(afterJsonPath),
    artifactPaths: {
      baselineOutDir: baseline.outDir,
      afterOutDir: after.outDir,
      comparisonOutDir: outputIsFile ? path.dirname(outputPath) : path.resolve(outDir),
      comparisonPath: outputPath,
    },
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
  await writeFile(outputPath, `${JSON.stringify(comparison, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outputPath, totals: comparison.totals }, null, 2)}\n`);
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
    const x0 = Math.floor(width * 0.1);
    const x1 = Math.ceil(width * 0.9);
    const y0 = Math.floor(height * 0.28);
    const y1 = Math.ceil(height * 0.94);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const sampleWidth = x1 - x0;
    const sampleHeight = y1 - y0;
    const luminance = new Float32Array(sampleWidth * sampleHeight);
    let samples = 0;
    let hardscapeSamples = 0;
    let paleMineralSamples = 0;
    let asphaltSamples = 0;
    let darkJointSamples = 0;
    let paintSamples = 0;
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
    const roundMetric = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      hardscapeShare: roundMetric(samples === 0 ? 0 : hardscapeSamples / samples),
      paleMineralShare: roundMetric(samples === 0 ? 0 : paleMineralSamples / samples),
      asphaltShare: roundMetric(samples === 0 ? 0 : asphaltSamples / samples),
      darkJointShare: roundMetric(samples === 0 ? 0 : darkJointSamples / samples),
      paintShare: roundMetric(samples === 0 ? 0 : paintSamples / samples),
      greenShare: roundMetric(samples === 0 ? 0 : greenSamples / samples),
      localContrastMean: roundMetric(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
      edgeDensity: roundMetric(edgeSamples === 0 ? 0 : edgeCount / edgeSamples),
    };
  }, base64);
}

async function captureMode(captureArgs) {
  const [url, outDir, label = "after"] = captureArgs;
  if (!url || !outDir) {
    console.error("usage: tsx scripts/proof-central-corner-hardscape.mjs <url> <out-dir> [label]");
    process.exit(2);
  }
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const hardscapeModule = await import("../src/game/world/hardscape.ts");
  const admission = typeof hardscapeModule.describeCentralCornerHardscapeAdmission === "function"
    ? hardscapeModule.describeCentralCornerHardscapeAdmission(world.lines)
    : null;

  const views = [
    lineViewDefinition(
      world,
      "east-range-hospital-downhill-edge",
      "East Range/Hospital downhill institutional edge: concrete sidewalk joints, edge construction, and adjacent road edge should read as a continuous downhill public realm",
      "w931894987",
      0.72,
      -0.1,
      0.38,
      -1.0,
      -0.23,
      false,
    ),
    lineViewDefinition(
      world,
      "university-avenue-lower-slope",
      "University Avenue lower slope: sidewalk control joints and asphalt gutter/edge cues should remain legible beside the commercial streetwall approach",
      "w910901590",
      0.3,
      0.1,
      0.75,
      1.1,
      -0.2,
      false,
    ),
    lineViewDefinition(
      world,
      "university-avenue-corner-climb",
      "University Avenue/Corner climb: the sidewalk and road edge should read as one continuous climb rather than isolated grass/asphalt ribbons",
      "w934340960",
      0.82,
      0.08,
      0.2,
      1.1,
      -0.18,
      false,
    ),
    lineViewDefinition(
      world,
      "wertland-urban-threshold",
      "Wertland/14th Street urban threshold: sidewalk construction should carry the main-street public realm into the finer-grained side street",
      "w934975384",
      0.08,
      0.05,
      0.62,
      0.05,
      -0.2,
      false,
    ),
    lineViewDefinition(
      world,
      "glancing-university-hardscape-stability",
      "glancing University Avenue hardscape: repeated joints, edge bands, and gutter construction must stay stable without z-fighting or shimmering",
      "w910901590",
      0.56,
      0.05,
      0.96,
      0.35,
      -0.09,
      true,
    ),
  ];

  await mkdir(outDir, { recursive: true });
  const consoleErrors = [];
  const pageErrors = [];
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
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
      stability = {
        firstFile: filename,
        secondFile: stabilityFilename,
        separationMs: 520,
        comparison: await compareScreenshotBuffers(page, screenshot, second),
      };
    }
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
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
      proofCapture: state.proofCapture,
      pixels,
      stability,
    });
  }

  const summary = {
    schemaVersion: 1,
    lane: "central-corner-hardscape-continuity-v1-20261206a",
    label,
    generatedAt: new Date().toISOString(),
    url,
    outDir: path.resolve(outDir),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
    admission,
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
  await writeFile(path.join(outDir, `${label}-central-corner-hardscape-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  collision.dispose();
  process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir: path.resolve(outDir) }, null, 2)}\n`);
  if (!summary.ok) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  await captureMode(args);
}
