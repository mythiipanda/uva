import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "matsh1-material-response";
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
    // Another lane may legitimately acquire the lock immediately after release.
  }
}

function exactView(id, note, x, z, yaw, groundY, crop, focus) {
  return { id, note, x, z, yaw, groundY, crop, focus };
}

// Canonical positions/yaws/grounding are copied from the eng3-resgd3 canonical
// visual-proof matrix so before/after evidence is fixed-view comparable. The
// NC9 close view reuses the measured New Cabell paving-joint position/target;
// its yaw is the same yawToward result, rounded only for manifest readability.
const views = [
  exactView("11-lawn-axis", "Lawn axis shade, turf compression, colonnade cast shadows, and mid-range material grain", -66.11435545133666, 156.07282529143617, -0.4015097494779214, 0.08864879468713069, { x0: 0.08, y0: 0.16, x1: 0.92, y1: 0.94 }, "turf-axis"),
  exactView("14-east-lawn-colonnade-interior", "East Lawn colonnade interior contact gradients, ceiling sky visibility, floor/wall junctions, and brick finish", 4.920351858682444, 67.43841146563521, 2.7391849705685587, 0.9506963726688713, { x0: 0.08, y0: 0.08, x1: 0.92, y1: 0.92 }, "colonnade"),
  exactView("13-rotunda-portico-close-south", "Rotunda portico close view: column/plinth contacts, ceiling shade, trim response, and glass variation", -11.6, 45, -0.25388224686326727, 1.3580000000000003, { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.9 }, "portico"),
  exactView("10-rotunda-arrival", "Rotunda arrival facade, cast shadows, mid-range brick, trim, and glass", -17.120823969230955, 64.19595556226419, -0.21368917334264229, 1.2590202221886795, { x0: 0.06, y0: 0.08, x1: 0.94, y1: 0.9 }, "brick-facade"),
  exactView("12-pavilion-v-colonnade", "Pavilion V colonnade walking-scale shade/contact and brick/trim finish", -40.167823088404205, 101.20830722097458, 0.916297857297023, 0.3489532040336144, { x0: 0.06, y0: 0.08, x1: 0.94, y1: 0.92 }, "colonnade"),
  exactView("15-old-cabell-arrival", "Old Cabell mid-range brick facade, per-opening glass response, trim, and foreground mineral/turf finish", -115.81090023636648, 252.40455123338572, 2.863523565970128, -4.092022756166928, { x0: 0.06, y0: 0.08, x1: 0.94, y1: 0.9 }, "brick-facade"),
  exactView("17-mcintire-arrival", "McIntire arrival hardscape aggregate, turf compression, shade contrast, and mineral finish", -212, 183, 3.040563226296435, -4.960000000000001, { x0: 0.06, y0: 0.1, x1: 0.94, y1: 0.94 }, "hardscape-turf"),
  exactView("nc9-paving-brick-close", "NC9-style lower-court close view across warm paving, recessed joints, brick edges, turf slope, and glass/stair context", -128.5, 335.5, 0.8545902055984766, null, { x0: 0.08, y0: 0.16, x1: 0.94, y1: 0.96 }, "paving-close"),
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

// Correct the manifest value above from the NC9 target coordinates rather than
// trusting hand-rounded arithmetic; the positions remain exactly fixed.
views[7].yaw = yawToward(-128.5, 335.5, -151.0, 324.0);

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
    const luminance = new Float32Array(width * height);
    const materialClass = new Uint8Array(width * height);
    let meanR = 0;
    let meanG = 0;
    let meanB = 0;
    let meanLum = 0;
    let paleLowChroma = 0;
    let warmBrick = 0;
    let coolGlass = 0;
    let glassLumSum = 0;
    let glassLumSqSum = 0;
    let green = 0;
    let mineral = 0;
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
      const isBrick = r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055 && lum < 0.78;
      const isGlass = b > 0.11 && b > r + 0.018 && g > r + 0.003 && chroma > 0.018 && lum < 0.64;
      const isMineral = minimum > 0.12 && lum > 0.16 && lum < 0.72 && chroma < 0.16;
      const isGreen = g > r * 1.03 && g > b * 1.08;
      if (isPaleLowChroma) paleLowChroma += 1;
      if (isBrick) warmBrick += 1;
      if (isGlass) {
        coolGlass += 1;
        glassLumSum += lum;
        glassLumSqSum += lum * lum;
      }
      if (isGreen) green += 1;
      if (isMineral) mineral += 1;
      materialClass[pixel] = isBrick ? 1 : (isMineral ? 2 : (isGreen ? 3 : (isGlass ? 4 : 0)));
    }

    let residualSum = 0;
    let residualSamples = 0;
    let brickResidualSum = 0;
    let brickResidualSamples = 0;
    let hardscapeResidualSum = 0;
    let hardscapeResidualSamples = 0;
    let vegetationResidualSum = 0;
    let vegetationResidualSamples = 0;
    let edgeCount = 0;
    let edgeSamples = 0;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const index = y * width + x;
        const horizontal = Math.abs((luminance[index + 1] ?? 0) - (luminance[index - 1] ?? 0)) * 0.5;
        const vertical = Math.abs((luminance[index + width] ?? 0) - (luminance[index - width] ?? 0)) * 0.5;
        if (Math.max(horizontal, vertical) >= 0.075) edgeCount += 1;
        edgeSamples += 1;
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
    const glassMean = coolGlass === 0 ? 0 : glassLumSum / coolGlass;
    const glassVariance = coolGlass === 0 ? 0 : Math.max(0, glassLumSqSum / coolGlass - glassMean * glassMean);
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
      coolGlassShare: metric(coolGlass / sampleCount),
      glassLumStd: metric(Math.sqrt(glassVariance)),
      paleLowChromaShare: metric(paleLowChroma / sampleCount),
      greenShare: metric(green / sampleCount),
      mineralShare: metric(mineral / sampleCount),
      localContrastMean: metric(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
      edgeDensity: metric(edgeSamples === 0 ? 0 : edgeCount / edgeSamples),
      residualHighFrequencyMean: metric(residualSum / Math.max(1, residualSamples)),
      brickResidualHighFrequencyMean: metric(brickResidualSum / Math.max(1, brickResidualSamples)),
      hardscapeResidualHighFrequencyMean: metric(hardscapeResidualSum / Math.max(1, hardscapeResidualSamples)),
      vegetationResidualHighFrequencyMean: metric(vegetationResidualSum / Math.max(1, vegetationResidualSamples)),
    };
  }, { pngBase64: screenshot.toString("base64"), region: crop });
}

function summarizePerf(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return { samples: 0 };
  const durations = samples.map((sample) => sample.durationMs ?? 0).filter((value) => value > 0).sort((a, b) => a - b);
  const webgl = samples.map((sample) => sample.phases?.["webgl-render"] ?? 0).filter((value) => value > 0).sort((a, b) => a - b);
  const pick = (values, q) => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor((values.length - 1) * q))] ?? 0;
  const mean = (values) => values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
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
    console.error("usage: npx tsx scripts/proof-matsh1-materials.mjs <url> <out-dir> [label]\n       npx tsx scripts/proof-matsh1-materials.mjs --compare <before-json> <after-json> <out-dir>");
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
    // Proof-only preseed of the legitimate v5 gameplay save suppresses first-
    // discovery celebration particles; production progression is unchanged.
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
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
      vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    };
  });
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /enter the grounds/i }).first().waitFor({ state: "visible", timeout: 90000 });
  // Use a trusted click rather than DOM button.click(): the shell intentionally
  // treats only a real activation as entering the world, and fixed-view material
  // evidence must not be contaminated by the landing panel.
  await page.getByRole("button", { name: /enter the grounds/i }).first().click();
  await page.waitForTimeout(350);
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 240 });
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    // Hide DOM siblings that are not ancestors/descendants of the primary WebGL
    // canvas. This is proof-only capture hygiene: HUD, chat, map, and landing
    // chrome are interface layers, not scene material response, and their fixed
    // pixels otherwise dilute every crop metric.
    const canvas = [...globalThis.document.querySelectorAll("canvas")]
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas) throw new Error("primary WebGL canvas unavailable");
    for (const element of globalThis.document.body.querySelectorAll("*")) {
      if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) {
        element.style.visibility = "hidden";
      }
    }
  });

  const results = [];
  for (const view of views) {
    const groundY = view.groundY ?? terrain.sampleHeight(view.x, view.z);
    await page.evaluate(({ x, z, yaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, yaw, nextGroundY);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw: view.yaw, groundY });
    await page.waitForTimeout(700);
    let previousGeometryCount = -1;
    let stableGeometryReads = 0;
    for (let settleRead = 0; settleRead < 12 && stableGeometryReads < 2; settleRead += 1) {
      await page.waitForTimeout(220);
      const geometryCount = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.().geometries ?? -1);
      if (geometryCount === previousGeometryCount) stableGeometryReads += 1;
      else stableGeometryReads = 0;
      previousGeometryCount = geometryCount;
    }
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
    await page.waitForTimeout(1500);
    const perfSamples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
    const filename = `${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const fileStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(analysisPage, screenshot, view.crop);
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const raycastGroundY = collision.raycastDown(view.x, view.z, 100);
    const roofDelta = raycastGroundY === null ? null : raycastGroundY - groundY;
    const settleDrift = state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) : null;
    results.push({
      id: view.id,
      note: view.note,
      focus: view.focus,
      file: filename,
      bytes: fileStats.size,
      x: view.x,
      z: view.z,
      yaw: round(view.yaw, 10),
      groundY: round(groundY, 5),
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
      quality: state.quality,
      capture: state.capture,
      perf: summarizePerf(perfSamples),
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
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      fixedPositionViolations: results.filter((result) => result.fixedPositionViolation).length,
      proofCaptureViolations: results.filter((result) => result.proofCaptureViolation).length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
      rendererPrograms: results.map((result) => result.renderer?.programs ?? 0),
    },
    views: results,
  };
  const summaryPath = path.join(outDir, `${label}-matsh1-materials.json`);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ summaryPath, totals: summary.totals, webglBackend, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2)}\n`);
  if (consoleErrors.length > 0 || pageErrors.length > 0 || summary.totals.collisionViolations > 0 || summary.totals.fixedPositionViolations > 0 || summary.totals.proofCaptureViolations > 0) process.exitCode = 1;
}

async function compareMode(compareArgs) {
  const [beforeJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!beforeJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: npx tsx scripts/proof-matsh1-materials.mjs --compare <before-json> <after-json> <out-dir>");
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
    const bp = beforeView.pixels ?? {};
    const ap = afterView.pixels ?? {};
    const ratio = (afterValue, beforeValue) => beforeValue > 0 ? round((afterValue - beforeValue) / beforeValue, 6) : null;
    const delta = (key) => round((ap[key] ?? 0) - (bp[key] ?? 0), 6);
    const maxRgbShift = Math.max(Math.abs(delta("meanR")), Math.abs(delta("meanG")), Math.abs(delta("meanB")));
    rows.push({
      id: afterView.id,
      comparable: true,
      focus: afterView.focus,
      beforeFile: path.resolve(before.outDir, beforeView.file),
      afterFile: path.resolve(after.outDir, afterView.file),
      pixelMetrics: {
        localContrastIncrease: ratio(ap.localContrastMean ?? 0, bp.localContrastMean ?? 0),
        edgeDensityIncrease: ratio(ap.edgeDensity ?? 0, bp.edgeDensity ?? 0),
        residualHighFrequencyIncrease: ratio(ap.residualHighFrequencyMean ?? 0, bp.residualHighFrequencyMean ?? 0),
        brickResidualHighFrequencyIncrease: ratio(ap.brickResidualHighFrequencyMean ?? 0, bp.brickResidualHighFrequencyMean ?? 0),
        hardscapeResidualHighFrequencyIncrease: ratio(ap.hardscapeResidualHighFrequencyMean ?? 0, bp.hardscapeResidualHighFrequencyMean ?? 0),
        vegetationResidualHighFrequencyIncrease: ratio(ap.vegetationResidualHighFrequencyMean ?? 0, bp.vegetationResidualHighFrequencyMean ?? 0),
        glassLumStdIncrease: ratio(ap.glassLumStd ?? 0, bp.glassLumStd ?? 0),
        maxMeanRgbShift: round(maxRgbShift, 6),
        meanLumShift: delta("meanLum"),
        warmBrickShareDelta: delta("warmBrickShare"),
        paleLowChromaShareDelta: delta("paleLowChromaShare"),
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
        webglP50DeltaMs: round((afterView.perf?.webglP50Ms ?? 0) - (beforeView.perf?.webglP50Ms ?? 0), 4),
        webglP50Increase: (beforeView.perf?.webglP50Ms ?? 0) > 0 ? round(((afterView.perf?.webglP50Ms ?? 0) - beforeView.perf.webglP50Ms) / beforeView.perf.webglP50Ms, 6) : null,
      },
    });
  }
  const comparable = rows.filter((row) => row.comparable);
  const mean = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
  const positive = (key) => comparable.map((row) => row.pixelMetrics[key]).filter((value) => typeof value === "number" && value > 0).length;
  const colonnade = comparable.find((row) => row.id === "14-east-lawn-colonnade-interior");
  const rgbShifts = comparable.map((row) => row.pixelMetrics.maxMeanRgbShift);
  const callDeltas = comparable.map((row) => row.renderer.delta.calls);
  const triangleDeltas = comparable.map((row) => row.renderer.delta.triangles);
  const programDeltas = comparable.map((row) => row.renderer.delta.programs);
  const webglDeltas = comparable.map((row) => row.perf.webglP50DeltaMs).filter((value) => typeof value === "number");
  const webglIncreases = comparable.map((row) => row.perf.webglP50Increase).filter((value) => typeof value === "number");
  const maxWarmBrickShareLoss = Math.max(0, ...comparable.map((row) => -row.pixelMetrics.warmBrickShareDelta));
  const maxPaleLowChromaShareLoss = Math.max(0, ...comparable.map((row) => -row.pixelMetrics.paleLowChromaShareDelta));
  const machinePass =
    comparable.length === views.length &&
    (after.consoleErrors?.length ?? 0) === 0 &&
    (after.pageErrors?.length ?? 0) === 0 &&
    (after.totals?.collisionViolations ?? 1) === 0 &&
    (after.totals?.fixedPositionViolations ?? 1) === 0 &&
    (after.totals?.proofCaptureViolations ?? 1) === 0 &&
    (colonnade?.pixelMetrics.localContrastIncrease ?? 0) > 0.005 &&
    (colonnade?.pixelMetrics.edgeDensityIncrease ?? 0) > 0 &&
    positive("brickResidualHighFrequencyIncrease") >= 3 &&
    positive("residualHighFrequencyIncrease") >= 4 &&
    mean(rgbShifts) < 0.035 &&
    maxWarmBrickShareLoss <= 0.025 &&
    maxPaleLowChromaShareLoss <= 0.025 &&
    callDeltas.every((value) => value <= 0) &&
    triangleDeltas.every((value) => value <= 0) &&
    programDeltas.every((value) => value <= 0) &&
    (mean(webglDeltas) <= 0.35 || mean(webglIncreases) <= 0.08);
  const output = {
    schemaVersion: 1,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    machinePass,
    machinePassCriteria: {
      allEightViewsComparable: true,
      zeroConsolePageErrorsCollisionPositionAndProofCaptureViolations: true,
      colonnadeLocalContrastIncreaseAbove: 0.005,
      colonnadeEdgeDensityIncreaseAbove: 0,
      viewsWithBrickResidualIncreaseAtLeast: 3,
      viewsWithResidualIncreaseAtLeast: 4,
      meanMaxMeanRgbShiftBelow: 0.035,
      warmBrickShareLossAtMost: 0.025,
      paleLowChromaShareLossAtMost: 0.025,
      rendererCost: "zero positive per-view draw-call, triangle, or program delta; exact deltas recorded",
      frameCost: "mean webgl P50 <= +0.35 ms or <= +8%",
    },
    totals: {
      comparableViews: comparable.length,
      colonnadeLocalContrastIncrease: colonnade?.pixelMetrics.localContrastIncrease ?? null,
      colonnadeEdgeDensityIncrease: colonnade?.pixelMetrics.edgeDensityIncrease ?? null,
      viewsWithBrickResidualIncrease: positive("brickResidualHighFrequencyIncrease"),
      viewsWithResidualIncrease: positive("residualHighFrequencyIncrease"),
      meanMaxMeanRgbShift: round(mean(rgbShifts), 6),
      maxWarmBrickShareLoss: round(maxWarmBrickShareLoss, 6),
      maxPaleLowChromaShareLoss: round(maxPaleLowChromaShareLoss, 6),
      rendererCallDeltaByView: callDeltas,
      rendererTriangleDeltaByView: triangleDeltas,
      rendererProgramDeltaByView: programDeltas,
      meanWebglP50DeltaMs: round(mean(webglDeltas), 4),
      meanWebglP50Increase: round(mean(webglIncreases), 6),
    },
    views: rows,
  };
  const outputPath = path.join(outDir, "matsh1-materials-comparison.json");
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outputPath, machinePass, totals: output.totals }, null, 2)}\n`);
  if (!machinePass) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else {
  await captureMode(args);
}
