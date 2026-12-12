import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const LANE_ID = "r1winterboot1-winter-boot-order";
const BROWSER_LOCK = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK = "/tmp/uva-heavy-validation.lock";
const CHROMIUM_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const FIRSTSCREEN = { x: -61.56, z: 144.46, yaw: -0.35009 };
const CLOSE_TREE = { x: -66.71, z: 88.93, yaw: -3.14159, groundY: 0.405, id: "close-lawn-tree" };

const [baselineUrl, candidateUrl, outDir, baselineCensusPath, candidateCensusPath] = process.argv.slice(2);
if (!baselineUrl || !candidateUrl || !outDir) {
  console.error("usage: tsx scripts/proof-winter-boot-order.mjs <baseline-url> <candidate-url> <out-dir> [baseline-census-json] [candidate-census-json]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const landmarkIds = world.landmarks.map((landmark) => landmark.id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value, digits = 4) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const quantile = (values, q) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
};
function summarize(values) {
  return { samples: values.length, meanMs: round(mean(values)), p95Ms: round(quantile(values, 0.95)), rawMs: values.map((value) => round(value)) };
}
async function acquireLock(lockDir) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(path.join(lockDir, "owner"), LANE_ID, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) throw new Error(`${lockDir} busy for more than ten minutes`);
      await sleep(750);
    }
  }
}
function releaseLock(lockDir) {
  try {
    const ownerFile = path.join(lockDir, "owner");
    if (existsSync(ownerFile) && readFileSync(ownerFile, "utf8").includes(LANE_ID)) rmSync(lockDir, { recursive: true, force: true });
  } catch {}
}
function proofUrl(baseUrl) {
  const url = new URL(baseUrl);
  url.searchParams.set("uvaPerfAttrib", "ring");
  url.searchParams.set("uvaPerfAttribCapacity", "1200");
  url.searchParams.set("uvaProofHideLocalAvatar", "1");
  url.searchParams.set("uvaProofHideNpcs", "1");
  return url.toString();
}
async function installCleanCanvasCapture(page) {
  await page.evaluate(() => {
    const canvas = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas) throw new Error("primary WebGL canvas unavailable");
    document.documentElement.style.background = "#000";
    document.body.style.background = "#000";
    for (const element of document.body.querySelectorAll("*")) {
      if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) element.style.visibility = "hidden";
    }
  });
}
async function preparePage(browser, url, label, errors, controlled = null) {
  const context = await browser.newContext({ viewport: VIEWPORT, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("console", (msg) => { if (msg.type() === "error") errors.console.push(`[${label}] ${msg.text()}`); });
  page.on("pageerror", (error) => errors.page.push(`[${label}] ${error.message}`));
  await page.addInitScript(({ ids, settings }) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        discoveredLandmarks: ids,
        foundMarks: [],
        settings,
      },
    }));
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks: ids, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, { ids: landmarkIds, settings: controlled ?? {} });
  await page.goto(proofUrl(url), { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  const enteredAt = Date.now();
  await installCleanCanvasCapture(page);
  return { context, page, enteredAt };
}
async function pageState(page) {
  return page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer?.() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    geometry: window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null,
    camera: window.__UVA_PERF__?.getNpcProofState?.().camera ?? null,
    loading: window.__UVA_PERF__?.getWorldLoading?.() ?? null,
  }));
}
async function captureFirstscreen(browser, url, label, errors) {
  const target = await preparePage(browser, url, `${label}-firstscreen`, errors);
  const waitUntilElapsed = async (elapsedMs) => {
    const remaining = elapsedMs - (Date.now() - target.enteredAt);
    if (remaining > 0) await target.page.waitForTimeout(remaining);
  };
  const result = { label, files: {} };
  for (const seconds of [1, 5]) {
    await waitUntilElapsed(seconds * 1000);
    const file = path.join(outDir, `${label}-production-firstscreen-${seconds}s.png`);
    await target.page.screenshot({ path: file, timeout: 60000 });
    result.files[`${seconds}s`] = path.basename(file);
    result[`state${seconds}s`] = await pageState(target.page);
  }
  await target.context.close();
  return result;
}
async function captureClose(browser, url, label, errors) {
  const target = await preparePage(browser, url, `${label}-close`, errors, {
    qualityPreference: "high", season: "winter", timeOfDay: "sunset", sound: false, reducedMotion: true, firstPerson: true,
  });
  await target.page.evaluate((pose) => window.__UVA_PERF__?.teleport(pose.x, pose.z, pose.yaw, pose.groundY), CLOSE_TREE);
  await target.page.waitForTimeout(1250);
  const temporal = await target.page.evaluate(async () => {
    const reads = [];
    for (let frame = 0; frame < 12; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      reads.push(window.__UVA_PERF__?.getRendererInfo?.() ?? null);
    }
    return reads;
  });
  const file = path.join(outDir, `${label}-close-lawn-tree.png`);
  await target.page.screenshot({ path: file, timeout: 60000 });
  const state = await pageState(target.page);
  await target.context.close();
  return {
    label,
    file: path.basename(file),
    pose: CLOSE_TREE,
    state,
    temporalRendererKeys: [...new Set(temporal.map((info) => `${info?.calls}/${info?.triangles}/${info?.programs}/${info?.textures}`))],
  };
}
async function measureOnce(target, pose) {
  await target.page.bringToFront();
  await target.page.evaluate((nextPose) => {
    window.__UVA_PERF__?.teleport(nextPose.x, nextPose.z, nextPose.yaw, nextPose.groundY);
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 180, userTiming: false });
  }, pose);
  await target.page.waitForTimeout(430);
  await target.page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
  const wall = await target.page.evaluate(async () => {
    const deltas = [];
    let previous = performance.now();
    for (let frame = 0; frame < 48; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      deltas.push(now - previous);
      previous = now;
    }
    return deltas;
  });
  const samples = await target.page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
  return {
    wall: summarize(wall),
    webglCpu: summarize(samples.map((sample) => sample.phases?.["webgl-render"]).filter(Number.isFinite)),
    totalAttributed: summarize(samples.map((sample) => sample.durationMs).filter(Number.isFinite)),
  };
}
async function frameMatrix(browser, baselineUrl, candidateUrl, pose, controlledSettings) {
  const errors = { console: [], page: [] };
  const baseline = await preparePage(browser, baselineUrl, "frame-baseline", errors, controlledSettings);
  const candidate = await preparePage(browser, candidateUrl, "frame-candidate", errors, controlledSettings);
  const targets = { baseline, candidate };
  const sequence = ["baseline", "candidate", "baseline", "candidate", "candidate", "baseline", "baseline", "candidate"];
  const runs = [];
  for (const [index, label] of sequence.entries()) {
    runs.push({ index, label, ...(await measureOnce(targets[label], pose)) });
  }
  await baseline.context.close();
  await candidate.context.close();
  const adjacentPairs = [];
  for (const index of [0, 2, 4, 6]) {
    const a = runs[index];
    const b = runs[index + 1];
    if (a.label !== b.label) {
      adjacentPairs.push({
        indexes: [index, index + 1],
        order: [a.label, b.label],
        candidateMinusBaselineWebglMeanMs: round((a.label === "candidate" ? a.webglCpu.meanMs : b.webglCpu.meanMs) - (a.label === "baseline" ? a.webglCpu.meanMs : b.webglCpu.meanMs)),
        candidateMinusBaselineWallMeanMs: round((a.label === "candidate" ? a.wall.meanMs : b.wall.meanMs) - (a.label === "baseline" ? a.wall.meanMs : b.wall.meanMs)),
      });
    }
  }
  return { pose, methodology: "persistent controlled high-quality winter/sunset pages, actors proof-hidden, ABABBAAB order, only the measured page brought to front; shared-VM noise disclosed", sequence, runs, adjacentPairs, errors };
}
function rendererDelta(after, before) {
  return Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs"].map((key) => [key, (after?.[key] ?? 0) - (before?.[key] ?? 0)]));
}

await acquireLock(BROWSER_LOCK);
await acquireLock(HEAVY_LOCK);
let browser = null;
let summary = null;
try {
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
  const errors = { console: [], page: [] };
  const baselineFirst = await captureFirstscreen(browser, baselineUrl, "baseline", errors);
  const candidateFirst = await captureFirstscreen(browser, candidateUrl, "candidate", errors);
  const baselineClose = await captureClose(browser, baselineUrl, "baseline", errors);
  const candidateClose = await captureClose(browser, candidateUrl, "candidate", errors);
  const firstscreenFrames = await frameMatrix(browser, baselineUrl, candidateUrl, { ...FIRSTSCREEN, groundY: undefined, id: "production-firstscreen" }, {
    qualityPreference: "high", season: "winter", timeOfDay: "sunset", sound: false, reducedMotion: true, firstPerson: false,
  });
  const closeFrames = await frameMatrix(browser, baselineUrl, candidateUrl, CLOSE_TREE, {
    qualityPreference: "high", season: "winter", timeOfDay: "sunset", sound: false, reducedMotion: true, firstPerson: true,
  });
  const censusBaseline = baselineCensusPath ? JSON.parse(await readFile(baselineCensusPath, "utf8")) : null;
  const censusCandidate = candidateCensusPath ? JSON.parse(await readFile(candidateCensusPath, "utf8")) : null;
  const comparisons = {
    firstscreen1sRendererDelta: rendererDelta(candidateFirst.state1s.renderer, baselineFirst.state1s.renderer),
    firstscreen5sRendererDelta: rendererDelta(candidateFirst.state5s.renderer, baselineFirst.state5s.renderer),
    closeRendererDelta: rendererDelta(candidateClose.state.renderer, baselineClose.state.renderer),
    deterministicCensus: censusBaseline && censusCandidate ? {
      baselineActivationBeforeView: censusBaseline.activationBeforeView,
      candidateActivationBeforeView: censusCandidate.activationBeforeView,
      candidateMinusBaselineOwnedWinterTriangleEstimate: censusCandidate.activationBeforeView.ownedWinterTriangleEstimate - censusBaseline.activationBeforeView.ownedWinterTriangleEstimate,
      bootOrderInvariant: censusCandidate.bootOrderInvariant,
      targetTrees: { baseline: censusBaseline.targetTrees, candidate: censusCandidate.targetTrees },
    } : null,
  };
  const nonTriangleResourceIncreases = ["calls", "geometries", "textures", "programs"].filter((key) =>
    comparisons.firstscreen1sRendererDelta[key] > 0 || comparisons.firstscreen5sRendererDelta[key] > 0 || comparisons.closeRendererDelta[key] > 0);
  summary = {
    schemaVersion: 1,
    artifact: "r1winterboot1-winter-boot-order-proof",
    generatedAt: new Date().toISOString(),
    baselineUrl,
    candidateUrl,
    chromiumArgs: CHROMIUM_ARGS,
    lockDiscipline: "browser and heavy-validation mkdir owner locks held only for this serialized browser/frame measurement process",
    captureHygiene: "fixed overlay/canvases hidden after game entry; landmarks preseeded to avoid celebration overlays; local avatar/NPCs proof-hidden for deterministic renderer census; production default firstscreen settings otherwise untouched",
    baselineFirstscreen: baselineFirst,
    candidateFirstscreen: candidateFirst,
    baselineClose,
    candidateClose,
    comparisons,
    frameEvidence: { firstscreen: firstscreenFrames, closeLawnTree: closeFrames },
    consoleErrors: errors.console,
    pageErrors: errors.page,
    nonTriangleResourceIncreases,
    ok: errors.console.length === 0 && errors.page.length === 0 && nonTriangleResourceIncreases.length === 0
      && baselineClose.temporalRendererKeys.length === 1 && candidateClose.temporalRendererKeys.length === 1,
  };
  await writeFile(path.join(outDir, "winter-boot-order-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, outDir, comparisons, nonTriangleResourceIncreases, closeFramePairs: closeFrames.adjacentPairs, firstscreenFramePairs: firstscreenFrames.adjacentPairs }, null, 2));
} finally {
  if (browser) await browser.close();
  releaseLock(HEAVY_LOCK);
  releaseLock(BROWSER_LOCK);
}
process.exit(summary?.ok ? 0 : 1);
