import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const baseUrl = arg("base-url");
const candidateUrl = arg("candidate-url");
const outDir = arg("out");
if (!baseUrl || !candidateUrl || !outDir) {
  console.error("usage: node scripts/proof-turf-grade.mjs --base-url URL --candidate-url URL --out DIR");
  process.exit(2);
}

// Fixed before capture tuning: fractional crop boxes [x0,y0,x1,y1] in the
// 1280x800 world-canvas screenshot. The close box is foreground Lawn turf;
// axis/shaded boxes are walking-scale turf; the outer box is an off-Lawn and
// largely non-Lawn control. These boxes must not be adjusted after inspection.
const FIXED_CROPS = {
  "close-lawn-walking": [0.22, 0.58, 0.78, 0.96],
  "lawn-axis": [0.25, 0.42, 0.75, 0.84],
  "shaded-colonnade-garden-edge": [0.24, 0.44, 0.78, 0.86],
  "worn-circulation-edge": [0.20, 0.55, 0.80, 0.96],
  "glancing-light-lawn": [0.22, 0.44, 0.78, 0.88],
  "outer-route-off-lawn-control": [0.24, 0.40, 0.76, 0.84],
  "summer-close-lawn-control": [0.22, 0.58, 0.78, 0.96],
};

const VIEWS = [
  { id: "close-lawn-walking", x: -66.71, z: 88.93, yaw: -3.14159, groundY: 0.405 },
  { id: "lawn-axis", x: -66.114, z: 156.073, yaw: -0.40151, groundY: 0.089 },
  { id: "shaded-colonnade-garden-edge", x: -20, z: 205, yaw: 0.2284, groundY: -4.04 },
  { id: "worn-circulation-edge", x: -49.55, z: 96.5, yaw: 2.35, groundY: 0.34425 },
  { id: "glancing-light-lawn", x: -79.2, z: 156.2, yaw: -0.4, groundY: 0.002 },
  { id: "outer-route-off-lawn-control", x: -84, z: 613, yaw: 2.79857, groundY: -27.29 },
];
const SEASONAL_CONTROL = { id: "summer-close-lawn-control", x: -66.71, z: 88.93, yaw: -3.14159, groundY: 0.405, season: "summer" };
const turfManifest = JSON.parse(await readFile("public/assets/textures/turf/manifest.json", "utf8"));
const LOCK = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK = "/tmp/uva-heavy-validation.lock";
const OWNER = "r1turfgrade1";

async function acquireLock() {
  try {
    await mkdir(LOCK);
  } catch {
    let owner = "unknown";
    try { owner = (await readFile(path.join(LOCK, "owner"), "utf8")).trim(); } catch {}
    throw new Error(`browser proof lock already held by ${owner}; not removing it`);
  }
  await writeFile(path.join(LOCK, "owner"), OWNER);
  return async () => {
    try {
      const owner = await readFile(path.join(LOCK, "owner"), "utf8");
      if (owner.trim() !== OWNER) throw new Error(`lock owner changed to ${owner}; leaving lock untouched`);
      await rm(path.join(LOCK, "owner"), { force: true });
      await rmdir(LOCK);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  };
}

async function acquireHeavyLock() {
  for (;;) {
    try {
      await mkdir(HEAVY_LOCK);
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  await writeFile(path.join(HEAVY_LOCK, "owner"), OWNER);
  return async () => {
    try {
      const owner = await readFile(path.join(HEAVY_LOCK, "owner"), "utf8");
      if (owner.trim() !== OWNER) throw new Error(`heavy lock owner changed to ${owner}; leaving lock untouched`);
      await rm(path.join(HEAVY_LOCK, "owner"), { force: true });
      await rmdir(HEAVY_LOCK);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  };
}

function persistedState(season) {
  return {
    version: 2,
    state: {
      settings: {
        qualityPreference: "high",
        season,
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
      discoveredLandmarks: [],
      foundMarks: [],
    },
  };
}

async function analyzePng(page, screenshot, crop) {
  return page.evaluate(async ({ pngBase64, crop: box }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const x0 = Math.floor(image.width * box[0]);
    const y0 = Math.floor(image.height * box[1]);
    const x1 = Math.ceil(image.width * box[2]);
    const y1 = Math.ceil(image.height * box[3]);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0);
    const w = data.width;
    const h = data.height;
    const lum = new Float32Array(w * h);
    let sumLum = 0;
    let sumHue = 0;
    let sumSaturation = 0;
    let greenCount = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const o = (y * w + x) * 4;
        const r = data.data[o] / 255;
        const g = data.data[o + 1] / 255;
        const b = data.data[o + 2] / 255;
        const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
        lum[y * w + x] = l;
        if (g > r * 1.015 && g > b * 1.04) {
          const channelMax = Math.max(r, g, b);
          const channelMin = Math.min(r, g, b);
          sumLum += l;
          sumHue += g / Math.max(r + b, 0.001);
          sumSaturation += channelMax > 0.001 ? (channelMax - channelMin) / channelMax : 0;
          greenCount += 1;
        }
      }
    }
    let hpSum = 0;
    let hpSq = 0;
    let hpAbs = 0;
    let hpCount = 0;
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        const mean = (lum[i - 1] + lum[i + 1] + lum[i - w] + lum[i + w]) * 0.25;
        const hp = lum[i] - mean;
        hpSum += hp;
        hpSq += hp * hp;
        hpAbs += Math.abs(hp);
        hpCount += 1;
      }
    }
    const block = 8;
    let contrastSum = 0;
    let contrastCount = 0;
    for (let by = 0; by + block <= h; by += block) {
      for (let bx = 0; bx + block <= w; bx += block) {
        let mn = 1;
        let mx = 0;
        for (let y = 0; y < block; y += 1) {
          for (let x = 0; x < block; x += 1) {
            const v = lum[(by + y) * w + bx + x];
            mn = Math.min(mn, v);
            mx = Math.max(mx, v);
          }
        }
        contrastSum += mx - mn;
        contrastCount += 1;
      }
    }
    const hpMean = hpSum / hpCount;
    const round = (v) => Number(v.toFixed(6));
    return {
      cropPixels: [w, h],
      greenShare: round(greenCount / (w * h)),
      meanLuminance: round(greenCount ? sumLum / greenCount : 0),
      meanGreenHueRatio: round(greenCount ? sumHue / greenCount : 0),
      meanSaturation: round(greenCount ? sumSaturation / greenCount : 0),
      highPassStd: round(Math.sqrt(Math.max(hpSq / hpCount - hpMean * hpMean, 0))),
      highPassMeanAbs: round(hpAbs / hpCount),
      localContrastMean: round(contrastSum / contrastCount),
    };
  }, { pngBase64: screenshot.toString("base64"), crop });
}

async function comparePngs(page, a, b, crop) {
  return page.evaluate(async ({ a64, b64, crop: box }) => {
    const decode = async (pngBase64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const aa = await decode(a64);
    const bb = await decode(b64);
    if (aa.width !== bb.width || aa.height !== bb.height) return { comparable: false };
    const x0 = Math.floor(aa.width * box[0]);
    const y0 = Math.floor(aa.height * box[1]);
    const x1 = Math.ceil(aa.width * box[2]);
    const y1 = Math.ceil(aa.height * box[3]);
    let sum = 0;
    let changed = 0;
    let count = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const o = (y * aa.width + x) * 4;
        const d = Math.max(
          Math.abs(aa.data[o] - bb.data[o]),
          Math.abs(aa.data[o + 1] - bb.data[o + 1]),
          Math.abs(aa.data[o + 2] - bb.data[o + 2]),
        );
        sum += d;
        if (d > 2) changed += 1;
        count += 1;
      }
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / count / 255).toFixed(6)),
      changedPixelShare: Number((changed / count).toFixed(6)),
    };
  }, { a64: a.toString("base64"), b64: b.toString("base64"), crop });
}

async function enterGrounds(browser, url, label, season, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") errors.console.push(`${label}: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.page.push(`${label}: ${error.message}`));
  await page.addInitScript((state) => {
    localStorage.setItem("uva-simulator:interface", JSON.stringify(state));
    HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
    window.__UVA_TURF_TEXTURE_PROBE__ = { fetches: [], decodes: [], errors: [] };
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const urlText = String(input instanceof Request ? input.url : input);
      const turf = urlText.includes("/assets/textures/turf/");
      const started = performance.now();
      if (turf) window.__UVA_TURF_TEXTURE_PROBE__.fetches.push({ url: urlText, started, completed: null, ok: null, bytes: null });
      try {
        const response = await originalFetch(input, init);
        if (turf) {
          const record = window.__UVA_TURF_TEXTURE_PROBE__.fetches.at(-1);
          record.completed = performance.now();
          record.ok = response.ok;
          const clone = response.clone();
          clone.blob().then((blob) => { record.bytes = blob.size; }, () => undefined);
        }
        return response;
      } catch (error) {
        if (turf) window.__UVA_TURF_TEXTURE_PROBE__.errors.push(`fetch ${error}`);
        throw error;
      }
    };
    const originalCreateImageBitmap = window.createImageBitmap?.bind(window);
    if (originalCreateImageBitmap) {
      window.createImageBitmap = async (...args) => {
        const started = performance.now();
        try {
          const bitmap = await originalCreateImageBitmap(...args);
          window.__UVA_TURF_TEXTURE_PROBE__.decodes.push({ started, completed: performance.now(), width: bitmap.width, height: bitmap.height, sourceBytes: args[0]?.size ?? null });
          return bitmap;
        } catch (error) {
          window.__UVA_TURF_TEXTURE_PROBE__.errors.push(`decode ${error}`);
          throw error;
        }
      };
    }
  }, persistedState(season));
  const captureUrl = new URL(url);
  captureUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
  captureUrl.searchParams.set("uvaProofHideNpcs", "1");
  captureUrl.searchParams.set("uvaTurfMicrotextureDiagnostics", "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: /enter the grounds/i }).first();
  await button.waitFor({ state: "visible", timeout: 90000 });
  await button.click({ timeout: 60000 });
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.id = "uva-proof-hide-ui";
    style.textContent = "main > *:not(:first-child){display:none!important}";
    document.head.appendChild(style);
  });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 300, userTiming: false });
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
  });
  await page.waitForTimeout(1400);
  return page;
}

function rotateByQuaternion(v, q) {
  const { x, y, z } = v;
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

function groundIntersection(camera, view, pixelX, pixelY) {
  const width = camera.viewportWidth || 1280;
  const height = camera.viewportHeight || 800;
  const ndcX = (pixelX / width) * 2 - 1;
  const ndcY = 1 - (pixelY / height) * 2;
  const tanY = Math.tan((camera.fov * Math.PI / 180) * 0.5);
  const local = { x: ndcX * tanY * camera.aspect, y: ndcY * tanY, z: -1 };
  const length = Math.hypot(local.x, local.y, local.z);
  const direction = rotateByQuaternion({ x: local.x / length, y: local.y / length, z: local.z / length }, camera.quaternion);
  if (Math.abs(direction.y) < 1e-6) return null;
  const distance = (view.groundY - camera.position.y) / direction.y;
  if (!Number.isFinite(distance) || distance <= 0) return null;
  return {
    x: camera.position.x + direction.x * distance,
    y: camera.position.y + direction.y * distance,
    z: camera.position.z + direction.z * distance,
    distance,
  };
}

function smoothstep(edge0, edge1, value) {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function estimateTurfPhotoInstrumentation(camera, view, activeUniformValue) {
  if (!camera) return null;
  const width = camera.viewportWidth || 1280;
  const height = camera.viewportHeight || 800;
  const estimateAt = (fx, fy) => {
    const px = fx * width;
    const py = fy * height;
    const center = groundIntersection(camera, view, px, py);
    const right = groundIntersection(camera, view, px + 1, py);
    const down = groundIntersection(camera, view, px, py + 1);
    if (!center || !right || !down) return { valid: false, screenFraction: [fx, fy] };
    const pitchX = Math.hypot(right.x - center.x, right.z - center.z);
    const pitchY = Math.hypot(down.x - center.x, down.z - center.z);
    const pitch = Math.sqrt(Math.max(pitchX * pitchY, 1e-7));
    const axisOrigin = { x: -0.03877, z: 0.44485 };
    const axisDirection = { x: -0.391635, z: 0.920121 };
    const rx = center.x - axisOrigin.x;
    const rz = center.z - axisOrigin.z;
    const lawnT = rx * axisDirection.x + rz * axisDirection.z;
    const lawnL = rx * axisDirection.z - rz * axisDirection.x;
    const lawnLongitudinal = smoothstep(22, 30, lawnT) * (1 - smoothstep(304, 312, lawnT));
    const lawnCorridor = lawnLongitudinal * (1 - smoothstep(43, 52, Math.abs(lawnL)));
    const owner = lawnCorridor * activeUniformValue;
    const microMask = owner * (1 - smoothstep(10, 28, center.distance)) * (1 - smoothstep(0.024, 0.07, pitch));
    const mesoMask = owner * (1 - smoothstep(18, 58, center.distance)) * (1 - smoothstep(0.05, 0.16, pitch));
    const broadMesoMask = owner * (1 - smoothstep(24, 85, center.distance)) * (1 - smoothstep(0.08, 0.28, pitch));
    const lodBias = Math.max(0, Math.min(0.55, Math.log2(Math.max(pitch / 0.002734375, 1)) * 0.08));
    const round = (v) => Number(v.toFixed(6));
    return {
      valid: true,
      screenFraction: [fx, fy],
      world: { x: round(center.x), y: round(center.y), z: round(center.z) },
      distanceM: round(center.distance),
      lawnT: round(lawnT),
      lawnL: round(lawnL),
      lawnCorridor: round(lawnCorridor),
      pitchX: round(pitchX),
      pitchY: round(pitchY),
      geometricPixelPitch: round(pitch),
      lodBias: round(lodBias),
      microMask: round(microMask),
      mesoMask: round(mesoMask),
      broadMesoMask: round(broadMesoMask),
    };
  };
  return {
    note: "Analytic fragment-region estimate from the presented camera matrix and flat local ground plane; ground-facing vegetation ownership is treated as one after the exact Lawn corridor test.",
    cropCenter: estimateAt(0.5, 0.74),
    lowerForeground: estimateAt(0.5, 0.9),
  };
}

async function captureView(page, outPrefix, view, label) {
  await page.evaluate(({ x, z, yaw, groundY }) => {
    window.__UVA_PERF__?.teleport(x, z, yaw, groundY);
  }, view);
  await page.waitForTimeout(850);
  const canvas = page.locator('div[aria-label="Walkable UVA Grounds canvas"] canvas').first();
  await canvas.waitFor({ state: "visible", timeout: 30000 });
  const file = `${outPrefix}-${view.id}.png`;
  const screenshot = await canvas.screenshot({ path: file, timeout: 60000 });
  const metrics = await analyzePng(page, screenshot, FIXED_CROPS[view.id]);
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer?.() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    textureProbe: window.__UVA_TURF_TEXTURE_PROBE__ ?? null,
    turfDiagnostics: window.__UVA_TURF_MICROTEXTURE_DIAGNOSTICS__?.() ?? null,
    npcProof: window.__UVA_PERF__?.getNpcProofState?.() ?? null,
  }));
  const fragmentInstrumentation = estimateTurfPhotoInstrumentation(state.npcProof?.camera, view, state.turfDiagnostics?.activeUniformValue ?? 0);
  return { view, label, file, screenshot, metrics, state, fragmentInstrumentation };
}

function summarizeSamples(samples) {
  const values = (samples ?? []).map((sample) => sample.durationMs).filter(Number.isFinite).sort((a, b) => a - b);
  const webgl = (samples ?? []).map((sample) => sample.phases?.["webgl-render"]).filter(Number.isFinite).sort((a, b) => a - b);
  const stat = (arr) => arr.length ? {
    count: arr.length,
    meanMs: Number((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(4)),
    p95Ms: Number((arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.95))]).toFixed(4)),
  } : null;
  return { frame: stat(values), webglRender: stat(webgl) };
}

async function measurePerf(page) {
  await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
  await page.waitForTimeout(1450);
  const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
  return summarizeSamples(samples);
}

const releaseHeavyLock = await acquireHeavyLock();
const releaseLock = await acquireLock();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
  });
  const errors = { console: [], page: [] };
  const basePage = await enterGrounds(browser, baseUrl, "base", "autumn", errors);
  const candidatePage = await enterGrounds(browser, candidateUrl, "candidate", "autumn", errors);

  const captures = { base: [], candidate: [], seasonal: [] };
  for (const view of VIEWS) {
    captures.base.push(await captureView(basePage, path.join(outDir, "base"), view, "base"));
    captures.candidate.push(await captureView(candidatePage, path.join(outDir, "candidate"), view, "candidate"));
  }

  // Temporal/glancing sequence at close and Lawn-axis poses. Static pose,
  // repeated canvas captures over time; differences inside fixed turf crops are
  // shimmer/pop-in evidence rather than camera noise.
  const temporal = [];
  for (const [page, label] of [[basePage, "base"], [candidatePage, "candidate"]]) {
    for (const view of [VIEWS[0], VIEWS[1]]) {
      await page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), view);
      await page.waitForTimeout(700);
      const canvas = page.locator('div[aria-label="Walkable UVA Grounds canvas"] canvas').first();
      const shots = [];
      for (let index = 0; index < 3; index += 1) {
        const file = path.join(outDir, `${label}-${view.id}-temporal-${index}.png`);
        shots.push(await canvas.screenshot({ path: file, timeout: 60000 }));
        if (index < 2) await page.waitForTimeout(420);
      }
      temporal.push({
        label,
        view: view.id,
        comparison01: await comparePngs(page, shots[0], shots[1], FIXED_CROPS[view.id]),
        comparison12: await comparePngs(page, shots[1], shots[2], FIXED_CROPS[view.id]),
      });
    }
  }

  // Balanced repeated warm measurement ordering. Adjacent base/candidate pairs
  // give four non-independent but noise-visible estimates; cache/program state is
  // warm, so this is not initial compile noise. The report must disclose spread
  // rather than treating a lucky negative sub-millisecond mean as proof.
  const perfRuns = [];
  for (const [label, page] of [["base", basePage], ["candidate", candidatePage], ["candidate", candidatePage], ["base", basePage], ["base", basePage], ["candidate", candidatePage], ["candidate", candidatePage], ["base", basePage]]) {
    await page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), VIEWS[0]);
    await page.waitForTimeout(450);
    perfRuns.push({ label, ...(await measurePerf(page)) });
  }

  // Matched non-winter seasonal control. A fresh boot is used because season is
  // an environment input at world construction in this harness.
  for (const [url, label] of [[baseUrl, "base"], [candidateUrl, "candidate"]]) {
    const page = await enterGrounds(browser, url, `${label}-summer`, SEASONAL_CONTROL.season, errors);
    captures.seasonal.push(await captureView(page, path.join(outDir, `${label}-summer`), SEASONAL_CONTROL, `${label}-summer`));
    await page.close();
  }

  const comparisons = [];
  for (let index = 0; index < VIEWS.length; index += 1) {
    const a = captures.base[index];
    const b = captures.candidate[index];
    comparisons.push({
      view: a.view.id,
      baseMetrics: a.metrics,
      candidateMetrics: b.metrics,
      highPassStdRatio: Number((b.metrics.highPassStd / Math.max(a.metrics.highPassStd, 0.000001)).toFixed(5)),
      localContrastRatio: Number((b.metrics.localContrastMean / Math.max(a.metrics.localContrastMean, 0.000001)).toFixed(5)),
      meanLuminanceDeltaRatio: Number(((b.metrics.meanLuminance - a.metrics.meanLuminance) / Math.max(a.metrics.meanLuminance, 0.000001)).toFixed(5)),
      meanHueDeltaRatio: Number(((b.metrics.meanGreenHueRatio - a.metrics.meanGreenHueRatio) / Math.max(a.metrics.meanGreenHueRatio, 0.000001)).toFixed(5)),
      meanSaturationDeltaRatio: Number(((b.metrics.meanSaturation - a.metrics.meanSaturation) / Math.max(a.metrics.meanSaturation, 0.000001)).toFixed(5)),
      cropDifference: await comparePngs(candidatePage, a.screenshot, b.screenshot, FIXED_CROPS[a.view.id]),
    });
  }
  const summerA = captures.seasonal[0];
  const summerB = captures.seasonal[1];
  comparisons.push({
    view: SEASONAL_CONTROL.id,
    baseMetrics: summerA.metrics,
    candidateMetrics: summerB.metrics,
    highPassStdRatio: Number((summerB.metrics.highPassStd / Math.max(summerA.metrics.highPassStd, 0.000001)).toFixed(5)),
    localContrastRatio: Number((summerB.metrics.localContrastMean / Math.max(summerA.metrics.localContrastMean, 0.000001)).toFixed(5)),
    meanLuminanceDeltaRatio: Number(((summerB.metrics.meanLuminance - summerA.metrics.meanLuminance) / Math.max(summerA.metrics.meanLuminance, 0.000001)).toFixed(5)),
    meanHueDeltaRatio: Number(((summerB.metrics.meanGreenHueRatio - summerA.metrics.meanGreenHueRatio) / Math.max(summerA.metrics.meanGreenHueRatio, 0.000001)).toFixed(5)),
    meanSaturationDeltaRatio: Number(((summerB.metrics.meanSaturation - summerA.metrics.meanSaturation) / Math.max(summerA.metrics.meanSaturation, 0.000001)).toFixed(5)),
    cropDifference: await comparePngs(candidatePage, summerA.screenshot, summerB.screenshot, FIXED_CROPS[SEASONAL_CONTROL.id]),
  });

  const textureProbe = {
    base: captures.base[0]?.state.textureProbe ?? null,
    candidate: captures.candidate[0]?.state.textureProbe ?? null,
    resourceNames: await candidatePage.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => name.includes("/assets/textures/turf/"))),
  };
  const rendererComparison = {
    base: captures.base[0]?.state.renderer ?? null,
    candidate: captures.candidate[0]?.state.renderer ?? null,
    deltas: Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs"].map((key) => [key, (captures.candidate[0]?.state.renderer?.[key] ?? 0) - (captures.base[0]?.state.renderer?.[key] ?? 0)])),
  };

  const close = comparisons.find((entry) => entry.view === "close-lawn-walking");
  const axis = comparisons.find((entry) => entry.view === "lawn-axis");
  const outer = comparisons.find((entry) => entry.view === "outer-route-off-lawn-control");
  const summer = comparisons.find((entry) => entry.view === "summer-close-lawn-control");
  const basePerf = perfRuns.filter((run) => run.label === "base");
  const candidatePerf = perfRuns.filter((run) => run.label === "candidate");
  const meanOf = (runs, phase) => runs.reduce((sum, run) => sum + (run[phase]?.p95Ms ?? 0), 0) / Math.max(runs.length, 1);
  const perfPairRuns = [
    [perfRuns[1], perfRuns[0]],
    [perfRuns[2], perfRuns[3]],
    [perfRuns[5], perfRuns[4]],
    [perfRuns[6], perfRuns[7]],
  ].filter(([candidate, base]) => candidate && base);
  const pairedFrameDeltas = perfPairRuns.map(([candidate, base]) => Number(((candidate.frame?.p95Ms ?? 0) - (base.frame?.p95Ms ?? 0)).toFixed(4)));
  const pairedWebglDeltas = perfPairRuns.map(([candidate, base]) => Number(((candidate.webglRender?.p95Ms ?? 0) - (base.webglRender?.p95Ms ?? 0)).toFixed(4)));
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
  };
  const pairedFrameSpreadMs = pairedFrameDeltas.length ? Number((Math.max(...pairedFrameDeltas) - Math.min(...pairedFrameDeltas)).toFixed(4)) : 0;
  const pairedWebglSpreadMs = pairedWebglDeltas.length ? Number((Math.max(...pairedWebglDeltas) - Math.min(...pairedWebglDeltas)).toFixed(4)) : 0;
  const perfDelta = {
    frameP95Ms: Number((meanOf(candidatePerf, "frame") - meanOf(basePerf, "frame")).toFixed(4)),
    webglP95Ms: Number((meanOf(candidatePerf, "webglRender") - meanOf(basePerf, "webglRender")).toFixed(4)),
    relativeFrameP95: Number(((meanOf(candidatePerf, "frame") - meanOf(basePerf, "frame")) / Math.max(meanOf(basePerf, "frame"), 0.001)).toFixed(5)),
    pairedFrameP95DeltasMs: pairedFrameDeltas,
    pairedWebglP95DeltasMs: pairedWebglDeltas,
    medianPairedFrameP95DeltaMs: Number(median(pairedFrameDeltas).toFixed(4)),
    medianPairedWebglP95DeltaMs: Number(median(pairedWebglDeltas).toFixed(4)),
    pairedFrameSpreadMs,
    pairedWebglSpreadMs,
    noiseAssessment: pairedFrameSpreadMs > 0.15 || pairedWebglSpreadMs > 0.15
      ? "noise-inconclusive: paired sub-millisecond spread exceeds the 0.15 ms acceptance budget"
      : "paired spread is inside the 0.15 ms acceptance budget",
  };
  const gradeViews = [close, axis, comparisons.find((entry) => entry.view === "worn-circulation-edge"), comparisons.find((entry) => entry.view === "glancing-light-lawn")].filter(Boolean);
  const maxAbs = (values) => Math.max(...values.map((value) => Math.abs(value)));
  const machineGates = {
    closeSaturationReduced: close.meanSaturationDeltaRatio <= -0.035 && close.meanHueDeltaRatio <= -0.025,
    ensembleSaturationReduced: gradeViews.every((entry) => entry.meanSaturationDeltaRatio <= -0.025 && entry.meanHueDeltaRatio <= -0.018),
    summerSaturationReduced: summer.meanSaturationDeltaRatio <= -0.025 && summer.meanHueDeltaRatio <= -0.018,
    meanValueMostlyStable: maxAbs(gradeViews.map((entry) => entry.meanLuminanceDeltaRatio)) <= 0.09 && Math.abs(summer.meanLuminanceDeltaRatio) <= 0.09,
    closeDetailNotErased: close.highPassStdRatio >= 0.78 && close.localContrastRatio >= 0.78,
    axisDetailAndMowingNotErased: axis.highPassStdRatio >= 0.82 && axis.localContrastRatio >= 0.82,
    wornEdgeDetailNotErased: comparisons.find((entry) => entry.view === "worn-circulation-edge").localContrastRatio >= 0.78,
    outerControlStructureMostlyStable: outer.highPassStdRatio >= 0.82 && outer.highPassStdRatio <= 1.18 && outer.localContrastRatio >= 0.82 && outer.localContrastRatio <= 1.18,
    outerControlMeanColorStable: Math.abs(outer.meanSaturationDeltaRatio) <= 0.025 && Math.abs(outer.meanHueDeltaRatio) <= 0.025 && Math.abs(outer.meanLuminanceDeltaRatio) <= 0.025,
    temporalStable: temporal.every((entry) => entry.comparison01.meanAbsChannelDifference <= 0.002 && entry.comparison12.meanAbsChannelDifference <= 0.002),
    noConsoleOrPageErrors: errors.console.length === 0 && errors.page.length === 0,
    exactlyOneTurfFetchPerBoot: (textureProbe.base?.fetches ?? []).length === 1 && (textureProbe.candidate?.fetches ?? []).length === 1,
    exactlyOneTurfDecodeCandidate: (textureProbe.candidate?.decodes ?? []).filter((entry) => entry.width === 512 && entry.height === 512 && entry.sourceBytes === turfManifest.atlas.bytes).length === 1,
    noProbeErrors: (textureProbe.candidate?.errors ?? []).length === 0 && (textureProbe.base?.errors ?? []).length === 0,
    zeroRendererResourceDelta: rendererComparison.deltas.calls === 0 && rendererComparison.deltas.triangles === 0 && rendererComparison.deltas.programs === 0 && rendererComparison.deltas.geometries === 0 && rendererComparison.deltas.textures === 0,
    frameRegressionWithinGate: perfDelta.medianPairedFrameP95DeltaMs <= 0.15 && perfDelta.relativeFrameP95 <= 0.05 && perfDelta.noiseAssessment.startsWith("paired spread"),
    playerGroundingExact: captures.base.concat(captures.candidate).every((entry) => Math.abs((entry.state.player?.y ?? NaN) - entry.view.groundY) < 0.002),
  };
  const frameCostNoiseConclusive = perfDelta.noiseAssessment.startsWith("paired spread");
  const summary = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseUrl,
    candidateUrl,
    fixedCrops: FIXED_CROPS,
    views: VIEWS,
    captures: {
      base: captures.base.map(({ screenshot, ...entry }) => entry),
      candidate: captures.candidate.map(({ screenshot, ...entry }) => entry),
      seasonal: captures.seasonal.map(({ screenshot, ...entry }) => entry),
    },
    comparisons,
    temporal,
    perfRuns,
    perfDelta,
    rendererComparison,
    textureProbe,
    machineGates,
    frameCostNoiseConclusive,
    errors,
    ok: Object.values(machineGates).every(Boolean),
  };
  await writeFile(path.join(outDir, "turf-grade-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, machineGates, perfDelta, rendererComparison, outDir }, null, 2));
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  try {
    await releaseLock();
  } finally {
    await releaseHeavyLock();
  }
}
