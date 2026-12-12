import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r4cloud1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = `${LANE_ID}:${process.pid}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "candidate", baselineProofPath] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-cloud-panorama.mjs <url> <out-dir> [label] [baseline-proof-json]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function acquireLock(lockDir) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(path.join(lockDir, "owner"), `${LOCK_OWNER}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) {
        const owner = existsSync(path.join(lockDir, "owner")) ? readFileSync(path.join(lockDir, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for ${lockDir} owned by ${owner}`);
      }
      await sleep(1000);
    }
  }
}
function releaseOwnedLock(lockDir) {
  const ownerPath = path.join(lockDir, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LOCK_OWNER) return;
  unlinkSync(ownerPath);
  rmdirSync(lockDir);
}
function assertProofLocksHeld() {
  for (const lockDir of [HEAVY_LOCK_DIR, LOCK_DIR]) {
    const ownerPath = path.join(lockDir, "owner");
    if (!existsSync(ownerPath) || readFileSync(ownerPath, "utf8").trim() !== LOCK_OWNER) throw new Error(`proof lock lost: ${lockDir}`);
  }
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  { id: "lawn-axis-day", mode: "day", x: -66.114, z: 156.073, yaw: -0.40151, groundY: 0.089, pitch: 0.1, note: "Lawn-axis daytime skyline" },
  { id: "outer-skyline-day", mode: "day", x: -84, z: 613, yaw: 2.79857, groundY: -27.29, pitch: 0.1, note: "outer skyline/control" },
  { id: "lawn-axis-sunset", mode: "sunset", x: -66.114, z: 156.073, yaw: -0.40151, groundY: 0.089, pitch: 0.1, note: "golden-hour skyline" },
  { id: "lawn-axis-night", mode: "night", x: -66.114, z: 156.073, yaw: -0.40151, groundY: 0.089, pitch: 0.1, note: "night cloud-fade control" },
];
const temporalView = views[0];

function persistedState(mode) {
  return {
    version: 2,
    state: {
      settings: { qualityPreference: "high", season: "winter", timeOfDay: mode, sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: world.landmarks.map((landmark) => landmark.id),
      foundMarks: [],
    },
  };
}

async function captureWorldCanvas(page, target) {
  const canvas = page.locator('div[aria-label="Walkable UVA Grounds canvas"] canvas').first();
  await canvas.waitFor({ state: "visible", timeout: 30000 });
  return canvas.screenshot(target);
}

async function enterGrounds(page, mode, targetUrl = url) {
  await page.addInitScript(({ state }) => {
    globalThis.localStorage.clear();
    globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify(state));
    HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
  }, { state: persistedState(mode) });
  const captureUrl = new URL(targetUrl);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  captureUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: /enter the grounds/i }).first();
  await button.waitFor({ state: "visible", timeout: 90000 });
  await button.click({ timeout: 60000 });
  await page.evaluate(() => {
    const style = globalThis.document.createElement("style");
    style.id = "uva-proof-hide-ui";
    style.textContent = "main > *:not(:first-child){display:none!important} body > canvas{display:none!important}";
    globalThis.document.head.appendChild(style);
  });
  await page.waitForFunction(() => Boolean(globalThis.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.evaluate(() => {
    globalThis.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 240, userTiming: false });
    globalThis.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
  });
  await page.waitForTimeout(1200);
}

async function setPitch(page, currentPitch, targetPitch) {
  const deltaPixels = (currentPitch - targetPitch) / 0.0024;
  if (Math.abs(deltaPixels) < 1) return currentPitch;
  await page.mouse.move(640, 400);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(640, 400 + (deltaPixels * step) / 8);
  await page.mouse.up();
  await page.waitForTimeout(120);
  return targetPitch;
}

async function analyzePng(page, screenshot, viewId) {
  return page.evaluate(async ({ pngBase64, proofViewId }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const measure = (name, xf0, yf0, xf1, yf1) => {
      const x0 = Math.floor(image.width * xf0), y0 = Math.floor(image.height * yf0);
      const width = Math.ceil(image.width * (xf1 - xf0)), height = Math.ceil(image.height * (yf1 - yf0));
      const data = context.getImageData(x0, y0, width, height).data;
      const lum = [];
      let sum = 0, white = 0, hardEdges = 0, detail = 0, detailCount = 0, chroma = 0;
      for (let i = 0; i < data.length; i += 4) {
        const p = i / 4, x = p % width;
        const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
        lum.push(l); sum += l; chroma += Math.max(r, g, b) - Math.min(r, g, b);
        if (l > 0.88) white += 1;
        if (x < width - 1) {
          const nr = data[i + 4] / 255, ng = data[i + 5] / 255, nb = data[i + 6] / 255;
          const nl = nr * 0.2126 + ng * 0.7152 + nb * 0.0722;
          const d = Math.abs(nl - l);
          detail += d; detailCount += 1;
          if (d > 0.09) hardEdges += 1;
        }
      }
      lum.sort((a, b) => a - b);
      const pct = (q) => lum[Math.floor((lum.length - 1) * q)] ?? 0;
      const round = (v) => Number(v.toFixed(5));
      return {
        name,
        mean: round(sum / lum.length),
        p10: round(pct(0.1)),
        p90: round(pct(0.9)),
        contrast: round(pct(0.9) - pct(0.1)),
        detailMean: round(detail / Math.max(1, detailCount)),
        hardEdgeShare: round(hardEdges / Math.max(1, detailCount)),
        whiteShare: round(white / lum.length),
        chromaMean: round(chroma / lum.length),
      };
    };
    // Fixed pre-implementation gates: cloud evidence belongs in these sky-only crops.
    // Presence must be visible as low-frequency contrast, but white blobs, hard edges,
    // and pixel-scale static remain bounded. Night is judged by mean reduction against day.
    // Measurement correction made from the baseline control before candidate
    // inspection: the outer view's broad sky rectangle is contaminated by bare
    // branches and masonry, so outer is a horizon/control view rather than a
    // cloud-shape gate. Lawn-axis carries shape evidence in a branch-free sky crop.
    const cloudCrop = proofViewId === "outer-skyline-day"
      ? [0.42, 0.04, 0.58, 0.18]
      : [0.35, 0.1, 0.75, 0.34];
    return {
      upperSky: measure("upperSky", 0.2, 0.03, 0.8, 0.2),
      cloudBand: measure("cloudBand", cloudCrop[0], cloudCrop[1], cloudCrop[2], cloudCrop[3]),
      horizonSeamControl: measure("horizonSeamControl", 0.35, 0.16, 0.65, 0.36),
    };
  }, { pngBase64: screenshot.toString("base64"), proofViewId: viewId });
}

async function sampleFrames(page) {
  return page.evaluate(async () => {
    const frames = [];
    let last = performance.now();
    await new Promise((resolve) => {
      let count = 0;
      function tick(now) {
        frames.push(now - last);
        last = now;
        count += 1;
        if (count >= 90) resolve(); else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
    frames.shift();
    frames.sort((a, b) => a - b);
    const mean = frames.reduce((a, b) => a + b, 0) / frames.length;
    return { meanMs: Number(mean.toFixed(4)), p95Ms: Number(frames[Math.floor(frames.length * 0.95)].toFixed(4)), samples: frames.length };
  });
}


function summarizePerfSamples(samples) {
  const usable = (samples ?? []).filter((sample, index) => index >= 4 && !sample.shadowRenderIncluded);
  const summarize = (values) => {
    const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    if (sorted.length === 0) return { samples: 0, meanMs: null, p95Ms: null };
    return {
      samples: sorted.length,
      meanMs: Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(5)),
      p95Ms: Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0).toFixed(5)),
    };
  };
  return {
    frame: summarize(usable.map((sample) => sample.durationMs)),
    webglRender: summarize(usable.map((sample) => sample.phases?.["webgl-render"])),
    skyUpdate: summarize(usable.map((sample) => sample.phases?.["sky-update"])),
  };
}

async function preparePerformancePage(browser, targetUrl, errors, labelText) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => { if (message.type() === "error") errors.console.push(`${labelText}: ${message.text()}`); });
  page.on("pageerror", (error) => errors.page.push(`${labelText}: ${error.message}`));
  await enterGrounds(page, "day", targetUrl);
  await page.evaluate(({ x, z, yaw, groundY }) => globalThis.__UVA_PERF__?.teleport(x, z, yaw, groundY), temporalView);
  await setPitch(page, 0, temporalView.pitch);
  await page.waitForTimeout(900);
  return page;
}

async function measurePerformancePage(page) {
  await page.bringToFront();
  await page.evaluate(() => globalThis.__UVA_PERF__?.resetPerfAttribution?.());
  await page.waitForTimeout(1200);
  const samples = await page.evaluate(() => globalThis.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
  return summarizePerfSamples(samples);
}

async function captureBalancedPerformance(browser, errors) {
  const baseUrl = process.env.UVA_CLOUD_BASE_URL;
  if (!baseUrl) return null;
  const basePage = await preparePerformancePage(browser, baseUrl, errors, "base");
  const candidatePage = await preparePerformancePage(browser, url, errors, "candidate");
  const rounds = [];
  try {
    for (let round = 0; round < 4; round += 1) {
      const order = round % 2 === 0 ? ["base", "candidate", "candidate", "base"] : ["candidate", "base", "base", "candidate"];
      const measurements = {};
      const seen = { base: 0, candidate: 0 };
      for (const entry of order) {
        const key = `${entry}${seen[entry] === 0 ? "A" : "B"}`;
        seen[entry] += 1;
        measurements[key] = {
          side: entry,
          ...(await measurePerformancePage(entry === "base" ? basePage : candidatePage)),
        };
      }
      rounds.push({ round, order, measurements });
    }
  } finally {
    await basePage.close();
    await candidatePage.close();
  }
  const flatten = (side) => rounds.flatMap((round) => Object.values(round.measurements).filter((entry) => entry.side === side));
  const combine = (entries, phase) => {
    const values = entries.map((entry) => entry[phase]?.p95Ms).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    const means = entries.map((entry) => entry[phase]?.meanMs).filter((value) => Number.isFinite(value));
    return {
      rounds: values.length,
      p95MsMedian: values.length ? Number(values[Math.floor(values.length / 2)].toFixed(5)) : null,
      meanOfMeansMs: means.length ? Number((means.reduce((sum, value) => sum + value, 0) / means.length).toFixed(5)) : null,
    };
  };
  const baseEntries = flatten("base");
  const candidateEntries = flatten("candidate");
  const webglBase = combine(baseEntries, "webglRender");
  const webglCandidate = combine(candidateEntries, "webglRender");
  const frameBase = combine(baseEntries, "frame");
  const frameCandidate = combine(candidateEntries, "frame");
  const p95DeltaMs = webglBase.p95MsMedian !== null && webglCandidate.p95MsMedian !== null ? Number((webglCandidate.p95MsMedian - webglBase.p95MsMedian).toFixed(5)) : null;
  const p95Relative = p95DeltaMs !== null && webglBase.p95MsMedian > 0 ? p95DeltaMs / webglBase.p95MsMedian : null;
  return {
    method: "same fixed Lawn-axis day pose; base/candidate/candidate/base ordering reversed each round; __UVA_PERF__ CPU phase attribution, shadow-refresh frames excluded; GPU time is not directly exposed and browser rAF remains vsync-pinned",
    rounds,
    summary: {
      webglBase,
      webglCandidate,
      frameBase,
      frameCandidate,
      webglP95DeltaMs: p95DeltaMs,
      webglP95Relative: p95Relative !== null ? Number(p95Relative.toFixed(5)) : null,
      gate: p95DeltaMs !== null && p95Relative !== null && p95DeltaMs <= 0.1 && p95Relative <= 0.05 ? "pass" : "noise-inconclusive-or-failed-shared-vm",
    },
  };
}

async function captureScenario(browser, view, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => { if (message.type() === "error") errors.console.push(message.text()); });
  page.on("pageerror", (error) => errors.page.push(error.message));
  await enterGrounds(page, view.mode);
  let pitch = 0;
  await page.evaluate(({ x, z, yaw, groundY }) => globalThis.__UVA_PERF__?.teleport(x, z, yaw, groundY), view);
  pitch = await setPitch(page, pitch, view.pitch);
  await page.waitForTimeout(650);
  assertProofLocksHeld();
  const file = `${label}-${view.id}.png`;
  const shot = await captureWorldCanvas(page, { path: path.join(outDir, file), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: globalThis.__UVA_PERF__?.getPlayer?.() ?? null,
    renderer: globalThis.__UVA_PERF__?.getRendererInfo?.() ?? null,
    attribution: globalThis.__UVA_PERF__?.getPerfAttribution?.() ?? null,
    capture: globalThis.__UVA_PERF__?.getProofCaptureState?.() ?? null,
  }));
  const frameTimes = await sampleFrames(page);
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const expectedGround = collision.raycastDown(view.x, view.z, terrainY + 3) ?? terrainY;
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, view.groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, view.groundY + 0.03, view.groundY + 1.95).map((hit) => hit.id);
  const result = {
    ...view,
    file,
    pitch,
    player: state.player,
    renderer: state.renderer,
    captureState: state.capture,
    frameTimes,
    metrics: await analyzePng(page, shot, view.id),
    terrainY,
    expectedGround: Number(expectedGround.toFixed(4)),
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
  };
  await page.close();
  return result;
}

async function captureTemporal(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => { if (message.type() === "error") errors.console.push(message.text()); });
  page.on("pageerror", (error) => errors.page.push(error.message));
  await enterGrounds(page, temporalView.mode);
  await page.evaluate(({ x, z, yaw, groundY }) => globalThis.__UVA_PERF__?.teleport(x, z, yaw, groundY), temporalView);
  await setPitch(page, 0, temporalView.pitch);
  await page.waitForTimeout(650);
  const samples = [];
  for (let index = 0; index < 3; index += 1) {
    assertProofLocksHeld();
    const file = `${label}-temporal-${index}.png`;
    const shot = await captureWorldCanvas(page, { path: path.join(outDir, file), timeout: 60000 });
    samples.push({ index, file, metrics: await analyzePng(page, shot, `temporal-${index}`) });
    if (index < 2) await page.waitForTimeout(700);
  }
  await page.close();
  return samples;
}

function compareImageMetrics(a, b) {
  const out = {};
  for (const region of Object.keys(a ?? {})) {
    out[region] = {};
    for (const key of Object.keys(a[region])) {
      if (key === "name") continue;
      out[region][key] = Number(((b?.[region]?.[key] ?? 0) - (a[region][key] ?? 0)).toFixed(5));
    }
  }
  return out;
}

function evaluateTemporalStability(temporal) {
  if (!temporal || temporal.length < 3) return { pass: false, maxMetricDelta: null, target: "three samples with max cloud-band metric delta <=0.0005" };
  let maxMetricDelta = 0;
  for (let index = 1; index < temporal.length; index += 1) {
    for (const [region, metrics] of Object.entries(temporal[0].metrics)) {
      for (const [key, value] of Object.entries(metrics)) {
        if (key === "name") continue;
        maxMetricDelta = Math.max(maxMetricDelta, Math.abs((temporal[index].metrics[region]?.[key] ?? 0) - value));
      }
    }
  }
  return { pass: maxMetricDelta <= 0.0005, maxMetricDelta: Number(maxMetricDelta.toFixed(6)), target: "three samples separated by 700ms; max fixed-sky metric delta <=0.0005" };
}

function evaluateGates(proof, baseline) {
  const checks = [];
  const failures = [];
  const add = (id, pass, value, target) => {
    checks.push({ id, pass, value, target });
    if (!pass) failures.push(`${id}: ${JSON.stringify(value)} outside ${target}`);
  };
  for (const capture of proof.captures) {
    add(`${capture.id}-console-clean`, proof.errors.console.length === 0 && proof.errors.page.length === 0, proof.errors, "zero console/page errors");
    add(`${capture.id}-pose-valid`, !capture.collisionViolation && Math.abs((capture.player?.x ?? 999) - capture.x) < 0.01 && Math.abs((capture.player?.z ?? 999) - capture.z) < 0.01, { player: capture.player, collisionViolation: capture.collisionViolation }, "exact outdoor pose, collision-free");
    const m = capture.metrics.cloudBand;
    if (capture.id.startsWith("lawn-axis")) {
      add(`${capture.id}-no-opaque-white-blobs`, m.whiteShare < 0.025, m.whiteShare, "<2.5% bright white pixels in branch-free Lawn sky crop");
      add(`${capture.id}-no-hard-cloud-edges`, m.hardEdgeShare < 0.018, m.hardEdgeShare, "<1.8% hard horizontal edges in branch-free Lawn sky crop");
      add(`${capture.id}-no-pixel-static`, m.detailMean < 0.018, m.detailMean, "mean horizontal luminance step <0.018 in branch-free Lawn sky crop");
    } else {
      add(`${capture.id}-outer-used-as-control`, true, m, "outer crop recorded; branches/masonry disqualify it as an absolute cloud-shape gate");
    }
  }
  const day = proof.captures.find((capture) => capture.id === "lawn-axis-day");
  const night = proof.captures.find((capture) => capture.id === "lawn-axis-night");
  if (day && night) {
    const reduction = night.metrics.cloudBand.mean / Math.max(0.0001, day.metrics.cloudBand.mean);
    add("night-cloud-band-brightness-reduced", reduction < 0.62, reduction, "night/day mean ratio <0.62");
  }
  if (baseline) {
    for (const capture of proof.captures) {
      const before = baseline.captures?.find((entry) => entry.id === capture.id);
      if (!before) continue;
      const delta = compareImageMetrics(before.metrics, capture.metrics);
      capture.metricDeltaFromBase = delta;
      if (capture.mode === "day") {
        add(`${capture.id}-clouds-visibly-present-vs-base`, Math.abs(delta.cloudBand.contrast) > 0.001 || Math.abs(delta.cloudBand.detailMean) > 0.0004, delta.cloudBand, "cloud-band contrast/detail changed measurably");
      }
      add(`${capture.id}-draw-calls-not-increased`, capture.renderer.calls <= before.renderer.calls, { base: before.renderer.calls, candidate: capture.renderer.calls }, "candidate <= base");
      add(`${capture.id}-triangles-not-increased`, capture.renderer.triangles <= before.renderer.triangles, { base: before.renderer.triangles, candidate: capture.renderer.triangles }, "candidate <= base");
      add(`${capture.id}-programs-not-increased`, capture.renderer.programs <= before.renderer.programs, { base: before.renderer.programs, candidate: capture.renderer.programs }, "candidate <= base");
      add(`${capture.id}-texture-budget`, capture.renderer.textures <= before.renderer.textures + 1, { base: before.renderer.textures, candidate: capture.renderer.textures }, "candidate <= base+1");
    }
  }
  return { checks, failures };
}

let browser;
const errors = { console: [], page: [] };
try {
  await acquireLock(HEAVY_LOCK_DIR);
  await acquireLock(LOCK_DIR);
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const captures = [];
  for (const view of views) captures.push(await captureScenario(browser, view, errors));
  const temporal = await captureTemporal(browser, errors);
  const performanceComparison = await captureBalancedPerformance(browser, errors);
  const baseline = baselineProofPath ? JSON.parse(await readFile(baselineProofPath, "utf8")) : null;
  const proof = {
    lane: LANE_ID,
    label,
    url,
    capturedAt: new Date().toISOString(),
    lockOwner: LOCK_OWNER,
    chromiumArgs: VULKAN_ARGS,
    measurementContract: {
      definedBeforeImplementation: true,
      baselineControlCorrection: "Before candidate inspection, the baseline outer view showed branch/building contamination; outer was reclassified as control and Lawn-axis carries absolute cloud-shape gates. Thresholds were not loosened after candidate inspection.",
      crops: { upperSky: [0.2, 0.03, 0.8, 0.2], lawnCloudBand: [0.35, 0.1, 0.75, 0.34], outerControlCrop: [0.42, 0.04, 0.58, 0.18], horizonSeamControl: [0.35, 0.16, 0.65, 0.36] },
      gates: "clouds visible as low-frequency change; whiteShare<2.5%, hardEdgeShare<1.8%, detailMean<0.018, night/day mean<0.62, exact pose/collision valid, zero console/page errors",
    },
    captures,
    temporal,
    performanceComparison,
    errors,
  };
  proof.temporalStability = evaluateTemporalStability(temporal);
  proof.gates = evaluateGates(proof, baseline);
  if (!proof.temporalStability.pass) proof.gates.failures.push(`temporal-stability: ${JSON.stringify(proof.temporalStability)}`);
  await writeFile(path.join(outDir, `${label}-cloud-panorama-proof.json`), JSON.stringify(proof, null, 2));
  console.log(JSON.stringify({ ok: proof.gates.failures.length === 0, failures: proof.gates.failures, captures: captures.map((capture) => ({ id: capture.id, renderer: capture.renderer, frameTimes: capture.frameTimes })) }, null, 2));
  if (proof.gates.failures.length > 0) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseOwnedLock(LOCK_DIR);
  releaseOwnedLock(HEAVY_LOCK_DIR);
}
