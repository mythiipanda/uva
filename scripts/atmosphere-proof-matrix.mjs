import { chromium } from "@playwright/test";
import console from "node:console";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { URL } from "node:url";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".map", "application/json; charset=utf-8"],
]);

const LANE_ID = "atmosphere-proof-matrix";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = `${LANE_ID}:${process.pid}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

async function acquireBrowserProofLock() {
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

async function acquireHeavyValidationLock() {
  for (;;) {
    try {
      mkdirSync(HEAVY_LOCK_DIR);
      writeFileSync(path.join(HEAVY_LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

function releaseOwnedLock(lockDir) {
  const ownerPath = path.join(lockDir, "owner");
  try {
    if (!existsSync(ownerPath)) return;
    const owner = readFileSync(ownerPath, "utf8").trim();
    if (owner !== LOCK_OWNER && owner !== LANE_ID) return;
    unlinkSync(ownerPath);
    rmdirSync(lockDir);
  } catch {}
}

function releaseBrowserProofLock() {
  releaseOwnedLock(LOCK_DIR);
}

function releaseHeavyValidationLock() {
  releaseOwnedLock(HEAVY_LOCK_DIR);
}

function releaseProofLocks() {
  releaseBrowserProofLock();
  releaseHeavyValidationLock();
}
process.on("exit", releaseProofLocks);

function assertProofLocksHeld() {
  for (const lockDir of [HEAVY_LOCK_DIR, LOCK_DIR]) {
    const ownerPath = path.join(lockDir, "owner");
    if (!existsSync(ownerPath) || readFileSync(ownerPath, "utf8").trim() !== LOCK_OWNER) {
      throw new Error(`proof serialization lock lost during capture: ${lockDir}`);
    }
  }
}

async function captureWorldCanvas(page, pathOrOptions) {
  const canvas = page.locator('div[aria-label="Walkable UVA Grounds canvas"] canvas').first();
  await canvas.waitFor({ state: "visible", timeout: 30000 });
  return canvas.screenshot(pathOrOptions);
}

const SCENARIOS = [
  {
    id: "first-load-default-high",
    firstLoad: true,
    role: "first-load-register",
    compareBaseline: true,
    compareCost: false,
  },
  {
    id: "autumn-day-high",
    season: "autumn",
    timeOfDay: "day",
    role: "daylight-control",
    compareBaseline: true,
    costBudget: { calls: 8, triangles: 1200, programs: 1, textures: 0 },
    costAttribution: "Constrained Lawn sitters/frisbee players and the disc are intentionally visible in this central-Lawn daylight proof. They reuse the existing low-poly NPC system, but the baseline's invalid placement often put those small meshes outside the frustum; this explicit ceiling budgets that visibility cost instead of silently raising the renderer gate.",
    inspectionViewpoints: [{ id: "rotunda-close", x: -15.7042, z: 37.2497, yaw: -0.40241 }],
  },
  { id: "autumn-sunset-high", season: "autumn", timeOfDay: "sunset", role: "evening-register", compareBaseline: false },
  { id: "winter-sunset-high", season: "winter", timeOfDay: "sunset", role: "seasonal-evening-control", compareBaseline: true, compareCost: false, inspectionViewpoints: [{ id: "rotunda-close", x: -15.7042, z: 37.2497, yaw: -0.40241 }] },
  { id: "winter-sunset-sunward-high", season: "winter", timeOfDay: "sunset", role: "raking-light-control", compareBaseline: false, viewpoint: { x: -25, z: 90, yaw: 2.11897 } },
  { id: "winter-night-lotl-high", season: "winter", timeOfDay: "night", role: "lotl-special-installation", compareBaseline: true, compareCost: false, inspectionViewpoints: [{ id: "rotunda-close", x: -15.7042, z: 37.2497, yaw: -0.40241 }] },
  { id: "summer-night-lotl-negative-high", season: "summer", timeOfDay: "night", role: "lotl-seasonal-negative-control", compareBaseline: false, inspectionViewpoints: [{ id: "rotunda-close", x: -15.7042, z: 37.2497, yaw: -0.40241 }] },
  { id: "summer-dawn-high", season: "summer", timeOfDay: "dawn", role: "seasonal-dawn-control", compareBaseline: false },
];

const CANONICAL_CONTRACT = {
  schemaVersion: 2,
  artifact: "atmosphere-proof-summary.json",
  purpose: "Fixed before/after atmosphere scenarios for lighting, seasonal honesty, LOTL gating, and first-load register review.",
  viewport: { width: 1280, height: 800 },
  qualityPreference: "high",
  defaultViewpoint: { x: -61.56, z: 144.46, yaw: -0.35009 },
  pixelRegions: {
    sky: [0.18, 0.04, 0.82, 0.28],
    horizon: [0.12, 0.3, 0.88, 0.58],
    nearField: [0.2, 0.66, 0.8, 0.94],
    architecture: [0.27, 0.08, 0.72, 0.62],
  },
  warmBrightPixel: {
    sampleStridePixels: 4,
    redMin: 80,
    redMinusGreenMin: 15,
    greenMinusBlueMin: 20,
    blueMax: 80,
  },
  scenarioRoles: Object.fromEntries(SCENARIOS.map((scenario) => [scenario.id, scenario.role])),
  invariants: [
    "zero console/page errors in candidate scenarios",
    "autumn sunset sky warmth exceeds autumn day sky warmth",
    "low-sun first-load/evening near-field mean luminance remains at or above 0.11",
    "winter night LOTL has a direct warm-bright pixel count in the horizon/colonnade band that exceeds the summer night seasonal negative control",
    "winter night Rotunda-close architecture is warmer and brighter than the summer night negative control, evidencing broad material wash rather than isolated bulb pixels only",
    "fixed Rotunda-close inspection captures accompany daylight, winter evening, and winter night scenarios",
    "candidate-vs-baseline renderer deltas remain inside the default calls/programs/textures budget or an explicit per-scenario attributed cost ceiling where cost comparison is enabled",
  ],
};

const VIEWPOINT = { x: -61.56, z: 144.46, yaw: -0.35009 };
const ENTER_TIMEOUT_MS = 90000;
const WORLD_TIMEOUT_MS = 90000;

function usage() {
  return "Usage: node scripts/atmosphere-proof-matrix.mjs <production-url-or-dist-dir> <artifact-dir> [baseline-url-or-dist-dir]";
}

function isUrl(value) {
  return /^https?:\/\//i.test(value);
}

function contentType(filePath) {
  return MIME_TYPES.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream";
}

async function serveStatic(root) {
  const resolved = path.resolve(root);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      const pathname = decodeURIComponent(url.pathname);
      const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      let filePath = path.resolve(resolved, relative);
      if (!filePath.startsWith(resolved)) {
        response.writeHead(403).end("forbidden");
        return;
      }
      if (!existsSync(filePath) || (await stat(filePath)).isDirectory()) filePath = path.join(resolved, "index.html");
      const body = await readFile(filePath);
      response.writeHead(200, { "content-type": contentType(filePath), "cache-control": "no-cache" });
      response.end(body);
    } catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("static server did not expose a port");
  return { url: `http://127.0.0.1:${address.port}/`, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function resolveTarget(value) {
  if (isUrl(value)) return { url: value, close: null, served: false };
  if (!existsSync(value)) throw new Error(`target is neither a URL nor an existing directory: ${value}`);
  const server = await serveStatic(value);
  return { url: server.url, close: server.close, served: true };
}

function persistedState(scenario) {
  return {
    version: 2,
    state: {
      settings: {
        qualityPreference: "high",
        season: scenario.season,
        timeOfDay: scenario.timeOfDay,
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
      discoveredLandmarks: [],
      foundMarks: [],
    },
  };
}

async function analyzeScreenshot(page, screenshot) {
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
    const measure = (x0, y0, x1, y1) => {
      const data = context.getImageData(Math.floor(x0), Math.floor(y0), Math.ceil(x1 - x0), Math.ceil(y1 - y0)).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      let warmBrightCount = 0;
      let blownCount = 0;
      let crushedCount = 0;
      const luminances = [];
      for (let i = 0; i < data.length; i += 16) {
        const pr = data[i] ?? 0;
        const pg = data[i + 1] ?? 0;
        const pb = data[i + 2] ?? 0;
        r += pr;
        g += pg;
        b += pb;
        const luminance01 = (pr * 0.2126 + pg * 0.7152 + pb * 0.0722) / 255;
        luminances.push(luminance01);
        if (pr >= 80 && pr - pg >= 15 && pg - pb >= 20 && pb <= 80) warmBrightCount += 1;
        if (luminance01 >= 0.965) blownCount += 1;
        if (luminance01 <= 0.025) crushedCount += 1;
        count += 1;
      }
      r /= count;
      g /= count;
      b /= count;
      luminances.sort((a, b) => a - b);
      const percentile = (p) => luminances[Math.min(luminances.length - 1, Math.floor((luminances.length - 1) * p))] ?? 0;
      const luminance = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
      const p10 = percentile(0.1);
      const p90 = percentile(0.9);
      return {
        rgb: [Number(r.toFixed(2)), Number(g.toFixed(2)), Number(b.toFixed(2))],
        luminance: Number(luminance.toFixed(4)),
        luminanceP10: Number(p10.toFixed(4)),
        luminanceP90: Number(p90.toFixed(4)),
        luminanceContrast: Number((p90 - p10).toFixed(4)),
        warmth: Number(((r - b) / 255).toFixed(4)),
        warmBrightCount,
        warmBrightShare: Number((warmBrightCount / count).toFixed(6)),
        blownShare: Number((blownCount / count).toFixed(6)),
        crushedShare: Number((crushedCount / count).toFixed(6)),
      };
    };
    const w = image.width;
    const h = image.height;
    return {
      width: w,
      height: h,
      sky: measure(w * 0.18, h * 0.04, w * 0.82, h * 0.28),
      horizon: measure(w * 0.12, h * 0.3, w * 0.88, h * 0.58),
      nearField: measure(w * 0.2, h * 0.66, w * 0.8, h * 0.94),
      architecture: measure(w * 0.27, h * 0.08, w * 0.72, h * 0.62),
    };
  }, base64);
}

async function captureScenario(browser, targetUrl, targetLabel, scenario, outDir) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  if (!scenario.firstLoad) {
    await page.addInitScript((state) => {
      globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify(state));
    }, persistedState(scenario));
  }

  const startedAt = performance.now();
  const proofUrl = new URL(targetUrl);
  proofUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
  proofUrl.searchParams.set("uvaProofHideNpcs", "1");
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded", timeout: ENTER_TIMEOUT_MS });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: ENTER_TIMEOUT_MS });
  await enter.click({ timeout: ENTER_TIMEOUT_MS });
  await page.evaluate(() => {
    const style = globalThis.document.createElement("style");
    style.id = "uva-proof-hide-ui";
    style.textContent = "main > *:not(:first-child){display:none!important} body > canvas{display:none!important}";
    globalThis.document.head.appendChild(style);
  });
  await page.waitForFunction(() => {
    const info = globalThis.__UVA_PERF__?.getRendererInfo?.();
    return info && info.triangles > 100000 && info.calls > 0;
  }, undefined, { timeout: WORLD_TIMEOUT_MS });
  const viewpoint = scenario.viewpoint ?? VIEWPOINT;
  await page.evaluate((targetViewpoint) => {
    globalThis.__UVA_PERF__?.teleport(targetViewpoint.x, targetViewpoint.z, targetViewpoint.yaw);
  }, viewpoint);
  await page.waitForTimeout(1800);

  assertProofLocksHeld();
  const filename = `${targetLabel}-${scenario.id}.png`;
  const screenshotPath = path.join(outDir, filename);
  const screenshot = await captureWorldCanvas(page, { path: screenshotPath, timeout: 60000 });
  const renderer = await page.evaluate(() => globalThis.__UVA_PERF__?.getRendererInfo?.() ?? null);
  const quality = await page.evaluate(() => globalThis.__UVA_PERF__?.getQualityStatus?.() ?? null);
  const player = await page.evaluate(() => globalThis.__UVA_PERF__?.getPlayer?.() ?? null);
  const screenshotStats = await stat(screenshotPath);
  const pixels = await analyzeScreenshot(page, screenshot);
  const inspectionCaptures = [];
  for (const inspection of scenario.inspectionViewpoints ?? []) {
    await page.evaluate((targetViewpoint) => {
      globalThis.__UVA_PERF__?.teleport(targetViewpoint.x, targetViewpoint.z, targetViewpoint.yaw);
    }, inspection);
    await page.waitForTimeout(900);
    const inspectionFilename = `${targetLabel}-${scenario.id}-${inspection.id}.png`;
    const inspectionPath = path.join(outDir, inspectionFilename);
    const inspectionScreenshot = await captureWorldCanvas(page, { path: inspectionPath, timeout: 60000 });
    const inspectionStats = await stat(inspectionPath);
    inspectionCaptures.push({
      id: inspection.id,
      viewpoint: { x: inspection.x, z: inspection.z, yaw: inspection.yaw },
      screenshot: {
        file: inspectionFilename,
        bytes: inspectionStats.size,
        sha256: createHash("sha256").update(inspectionScreenshot).digest("hex"),
      },
      pixels: await analyzeScreenshot(page, inspectionScreenshot),
    });
  }
  await page.close();
  return {
    id: scenario.id,
    role: scenario.role,
    season: scenario.season ?? "persisted-default",
    timeOfDay: scenario.timeOfDay ?? "persisted-default",
    firstLoad: scenario.firstLoad === true,
    target: targetLabel,
    loadMs: Number((performance.now() - startedAt).toFixed(1)),
    screenshot: {
      file: filename,
      bytes: screenshotStats.size,
      sha256: createHash("sha256").update(screenshot).digest("hex"),
    },
    renderer,
    quality,
    player,
    viewpoint,
    pixels,
    inspectionCaptures,
    errors: {
      console: { count: consoleErrors.length, messages: consoleErrors },
      page: { count: pageErrors.length, messages: pageErrors },
    },
  };
}

function rendererDelta(candidate, baseline) {
  if (!candidate?.renderer || !baseline?.renderer) return null;
  const delta = {};
  for (const key of ["calls", "triangles", "geometries", "textures", "programs"]) {
    delta[key] = (candidate.renderer[key] ?? 0) - (baseline.renderer[key] ?? 0);
  }
  return delta;
}

function pixelDelta(candidate, baseline) {
  if (!candidate?.pixels || !baseline?.pixels) return null;
  const delta = {};
  for (const region of ["sky", "horizon", "nearField"]) {
    delta[region] = {};
    for (const key of ["luminance", "luminanceP10", "luminanceP90", "luminanceContrast", "warmth"]) {
      delta[region][key] = Number(((candidate.pixels[region]?.[key] ?? 0) - (baseline.pixels[region]?.[key] ?? 0)).toFixed(4));
    }
  }
  return delta;
}

function evaluateCanonicalAtmosphere(candidateResults) {
  const failures = [];
  const byId = new Map(candidateResults.map((result) => [result.id, result]));
  const day = byId.get("autumn-day-high");
  const sunset = byId.get("autumn-sunset-high");
  const firstLoad = byId.get("first-load-default-high");
  const summerNight = byId.get("summer-night-lotl-negative-high");
  const winterNight = byId.get("winter-night-lotl-high");

  if (day && sunset && sunset.pixels.sky.warmth <= day.pixels.sky.warmth) {
    failures.push(`autumn sunset sky warmth ${sunset.pixels.sky.warmth} does not exceed day ${day.pixels.sky.warmth}`);
  }
  for (const result of [firstLoad, sunset]) {
    if (result && result.pixels.nearField.luminance < 0.11) {
      failures.push(`${result.id}: low-sun near-field luminance ${result.pixels.nearField.luminance} is below 0.11`);
    }
  }
  if (summerNight && winterNight) {
    // Renderer memory/triangles are confounded by GPU retention and seasonal
    // foliage. This direct pixel control tests the visible event-specific
    // warm installation in the same canonical horizon/colonnade band instead.
    const winterWarm = winterNight.pixels.horizon.warmBrightCount ?? 0;
    const summerWarm = summerNight.pixels.horizon.warmBrightCount ?? 0;
    if (winterWarm < 12 || winterWarm < summerWarm + 8) {
      failures.push(`winter-vs-summer night LOTL warm-bright horizon pixel control failed: winter ${winterWarm}, summer ${summerWarm}`);
    }

    // Material-response invariant: the fixed Rotunda-close crop must show a
    // broad architectural wash, not merely a few additional saturated bulb
    // pixels. Warmth is mean red-minus-blue over the architecture region;
    // luminance is relative because summer foliage/sky tone is not identical.
    const winterClose = winterNight.inspectionCaptures?.find((capture) => capture.id === "rotunda-close");
    const summerClose = summerNight.inspectionCaptures?.find((capture) => capture.id === "rotunda-close");
    if (!winterClose || !summerClose) {
      failures.push("missing winter/summer rotunda-close material-response comparison capture");
    } else {
      const winterArch = winterClose.pixels.architecture;
      const summerArch = summerClose.pixels.architecture;
      if (winterArch.warmth < summerArch.warmth + 0.01) {
        failures.push(`winter-vs-summer rotunda-close architecture warmth control failed: winter ${winterArch.warmth}, summer ${summerArch.warmth}`);
      }
      if (winterArch.luminance < summerArch.luminance * 1.08) {
        failures.push(`winter-vs-summer rotunda-close architecture luminance control failed: winter ${winterArch.luminance}, summer ${summerArch.luminance}`);
      }
    }
  }
  for (const id of ["autumn-day-high", "winter-sunset-high", "winter-night-lotl-high"]) {
    const result = byId.get(id);
    if (result && !result.inspectionCaptures?.some((capture) => capture.id === "rotunda-close")) {
      failures.push(`${id}: missing rotunda-close inspection capture`);
    }
  }
  return failures;
}

const [targetArgument, outDirArgument, baselineArgument] = process.argv.slice(2);
if (!targetArgument || !outDirArgument) {
  console.error(usage());
  process.exit(2);
}

const outDir = path.resolve(outDirArgument);
await mkdir(outDir, { recursive: true });
const target = await resolveTarget(targetArgument);
const baseline = baselineArgument ? await resolveTarget(baselineArgument) : null;
await acquireHeavyValidationLock();
await acquireBrowserProofLock();
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
const generatedAt = new Date().toISOString();
const candidateResults = [];
const baselineResults = [];
const failures = [];

try {
  for (const scenario of SCENARIOS) {
    const result = await captureScenario(browser, target.url, "candidate", scenario, outDir);
    candidateResults.push(result);
    if (scenario.compareBaseline && baseline) {
      baselineResults.push(await captureScenario(browser, baseline.url, "baseline", scenario, outDir));
    }
  }
} finally {
  await browser.close();
  releaseBrowserProofLock();
  releaseHeavyValidationLock();
  if (target.close) await target.close();
  if (baseline?.close) await baseline.close();
}

for (const result of [...candidateResults, ...baselineResults]) {
  if (result.errors.console.count > 0) failures.push(`${result.target}/${result.id}: ${result.errors.console.count} console errors`);
  if (result.errors.page.count > 0) failures.push(`${result.target}/${result.id}: ${result.errors.page.count} page errors`);
}
failures.push(...evaluateCanonicalAtmosphere(candidateResults));

const comparisons = [];
for (const baselineResult of baselineResults) {
  const candidate = candidateResults.find((result) => result.id === baselineResult.id);
  if (!candidate) continue;
  const delta = rendererDelta(candidate, baselineResult);
  const scenario = SCENARIOS.find((entry) => entry.id === candidate.id);
  const compareCost = scenario?.compareCost !== false;
  const costBudget = scenario?.costBudget ?? { calls: 2, programs: 1, textures: 0 };
  const costPass = compareCost
    ? delta !== null
      && delta.calls <= costBudget.calls
      && delta.programs <= costBudget.programs
      && delta.textures <= costBudget.textures
      && (costBudget.triangles === undefined || delta.triangles <= costBudget.triangles)
    : null;
  if (costPass === false) failures.push(`${candidate.id}: renderer delta exceeds atmosphere budget ${JSON.stringify(delta)} against ${JSON.stringify(costBudget)}`);
  comparisons.push({
    id: candidate.id,
    candidate: candidate.renderer,
    baseline: baselineResult.renderer,
    delta,
    pixelDelta: pixelDelta(candidate, baselineResult),
    costComparison: compareCost,
    costBudget: compareCost ? costBudget : null,
    costAttribution: compareCost ? scenario?.costAttribution ?? null : null,
    costPass,
  });
}

const winterNightCandidate = candidateResults.find((result) => result.id === "winter-night-lotl-high");
const winterNightBaseline = baselineResults.find((result) => result.id === "winter-night-lotl-high");
let winterNightControl = null;
if (winterNightCandidate && winterNightBaseline) {
  const candidateWarm = winterNightCandidate.pixels.horizon.warmBrightCount ?? 0;
  const baselineWarm = winterNightBaseline.pixels.horizon.warmBrightCount ?? 0;
  const warmRetention = baselineWarm > 0 ? candidateWarm / baselineWarm : null;
  const blownDelta = (winterNightCandidate.pixels.sky.blownShare ?? 0) - (winterNightBaseline.pixels.sky.blownShare ?? 0);
  const crushedDelta = (winterNightCandidate.pixels.sky.crushedShare ?? 0) - (winterNightBaseline.pixels.sky.crushedShare ?? 0);
  winterNightControl = {
    candidateWarmBrightCount: candidateWarm,
    baselineWarmBrightCount: baselineWarm,
    warmBrightRetention: warmRetention === null ? null : Number(warmRetention.toFixed(5)),
    skyBlownShareDelta: Number(blownDelta.toFixed(6)),
    skyCrushedShareDelta: Number(crushedDelta.toFixed(6)),
  };
  if (warmRetention === null || warmRetention < 0.95) {
    failures.push(`winter-night LOTL warm-bright pixel retention failed: candidate ${candidateWarm}, baseline ${baselineWarm}`);
  }
  if (blownDelta > 0 || crushedDelta > 0) {
    failures.push(`winter-night sky blown/crushed shares regressed: blown delta ${blownDelta}, crushed delta ${crushedDelta}`);
  }
} else if (baselineArgument) {
  failures.push("missing paired winter-night LOTL baseline/candidate control");
}

const summary = {
  schemaVersion: 2,
  generatedAt,
  canonicalContract: CANONICAL_CONTRACT,
  target: target.url,
  baseline: baseline?.url ?? null,
  environment: {
    viewport: { width: 1280, height: 800 },
    chromiumArgs: VULKAN_ARGS,
    controlledScenarios: {
      qualityPreference: "high",
      firstPerson: true,
      sound: false,
      reducedMotion: true,
    },
    firstLoadScenario: "fresh profile using DEFAULT_GAME_SETTINGS, including auto quality and third-person camera",
    viewpoint: VIEWPOINT,
  },
  scenarios: candidateResults,
  baselineScenarios: baselineResults,
  comparisons,
  winterNightControl,
  totals: {
    scenarios: candidateResults.length,
    baselineScenarios: baselineResults.length,
    consoleErrors: [...candidateResults, ...baselineResults].reduce((sum, result) => sum + result.errors.console.count, 0),
    pageErrors: [...candidateResults, ...baselineResults].reduce((sum, result) => sum + result.errors.page.count, 0),
  },
  ok: failures.length === 0,
  failures,
};

await writeFile(path.join(outDir, "atmosphere-proof-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ ok: summary.ok, outDir, scenarios: candidateResults.length, comparisons: comparisons.length, failures }, null, 2));
if (!summary.ok) process.exit(1);
