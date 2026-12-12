import { chromium } from "@playwright/test";
import console from "node:console";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { URL } from "node:url";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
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

const PROOF_WORLD_LANDMARK_IDS = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")).landmarks.map((landmark) => landmark.id);

const LANE_ID = process.env.UVA_PROOF_LANE_ID ?? "atmosphere-proof-matrix";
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

const CLOSE_EAST_COLONNADE_INSPECTION = {
  id: "close-east-colonnade",
  x: -20.12,
  z: 111.45,
  yaw: -1.96,
  // Radians of upward first-person pitch applied through the ordinary
  // drag-look input path. The level audit pose kept the string hidden behind
  // the rail/entablature at this walking-scale distance; pitching up keeps
  // the same outdoor collision-free position but puts the actual bulb row in
  // frame without the nearby lawn-tree trunk occluding it.
  pitch: 0.45,
  metricRegions: {
    // Fixed normalized crop centered on the frontal railing light string.
    // Locally contrastive warmBrightPixel rows are the saturated-warm-bulb
    // proxy used by the LOTL kernel regression gate. The crop is tight around
    // the visible bulb row/dark backing and intentionally fixed for exact
    // pre/post comparison rather than auto-fitted to brightness.
    closeRail: [0.02, 0.405, 0.98, 0.435],
    nearFieldControl: [0.12, 0.70, 0.88, 0.95],
  },
};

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
    inspectionViewpoints: [{
      id: "rotunda-close",
      x: -15.7042,
      z: 37.2497,
      yaw: -0.40241,
      metricRegions: {
        closeArchitecture: [0.25, 0.03, 0.75, 0.62],
        nearFieldControl: [0.05, 0.66, 0.95, 0.95],
      },
    }],
  },
  { id: "autumn-sunset-high", season: "autumn", timeOfDay: "sunset", role: "evening-register", compareBaseline: false },
  {
    id: "winter-sunset-high",
    season: "winter",
    timeOfDay: "sunset",
    role: "seasonal-evening-control",
    compareBaseline: true,
    compareCost: false,
    metricRegions: {
      distanceSurfaces: [0.34, 0.27, 0.72, 0.53],
      midDistanceLawn: [0.20, 0.50, 0.80, 0.67],
      nearFieldControl: [0.18, 0.72, 0.82, 0.95],
    },
    inspectionViewpoints: [
      { id: "rotunda-close", x: -15.7042, z: 37.2497, yaw: -0.40241 },
      CLOSE_EAST_COLONNADE_INSPECTION,
    ],
  },
  {
    id: "winter-sunset-lotl-defect-avatar-high",
    season: "winter",
    timeOfDay: "sunset",
    role: "lotl-close-overlap-defect-reproduction",
    compareBaseline: true,
    compareCost: false,
    viewpoint: { x: -70, z: 130, yaw: 2.93 },
    firstPerson: false,
    showLocalAvatar: true,
    metricRegions: {
      colonnadeBand: [0.08, 0.25, 0.92, 0.60],
      nearFieldControl: [0.18, 0.72, 0.82, 0.95],
    },
  },
  {
    id: "winter-sunset-sunward-high",
    season: "winter",
    timeOfDay: "sunset",
    role: "winter-evening-toward-sun",
    compareBaseline: true,
    viewpoint: { x: -25, z: 90, yaw: 2.11897 },
    metricRegions: {
      distanceSurfaces: [0.02, 0.35, 0.48, 0.57],
      midDistanceLawn: [0.18, 0.50, 0.82, 0.67],
      nearFieldControl: [0.18, 0.70, 0.82, 0.95],
    },
    inspectionViewpoints: [
      {
        id: "away-sun",
        x: -25,
        z: 90,
        yaw: 5.26057,
        metricRegions: {
          distanceSurfaces: [0.0, 0.27, 0.32, 0.54],
          midDistanceLawn: [0.05, 0.54, 0.75, 0.72],
          nearFieldControl: [0.18, 0.72, 0.82, 0.95],
        },
      },
      {
        id: "side-sun",
        x: -25,
        z: 90,
        yaw: 0.54807,
        metricRegions: {
          distanceSurfaces: [0.45, 0.27, 0.98, 0.52],
          midDistanceLawn: [0.16, 0.52, 0.84, 0.70],
          nearFieldControl: [0.18, 0.72, 0.82, 0.95],
        },
      },
      {
        id: "horizon-ohill-toward-sun",
        x: -1700,
        z: 355,
        yaw: 2.11897,
        groundY: 86.8,
        metricRegions: {
          farTerrainHorizon: [0.16, 0.57, 0.98, 0.69],
          nearFieldControl: [0.12, 0.73, 0.88, 0.95],
        },
      },
      {
        id: "horizon-ohill-away-sun",
        x: -1673.04,
        z: 338.48,
        yaw: 5.26057,
        groundY: 87.75,
        metricRegions: {
          farTerrainHorizon: [0.62, 0.53, 1.0, 0.67],
          nearFieldControl: [0.10, 0.73, 0.78, 0.95],
        },
      },
    ],
  },
  {
    id: "winter-night-lotl-high",
    season: "winter",
    timeOfDay: "night",
    role: "lotl-special-installation",
    compareBaseline: true,
    compareCost: false,
    metricRegions: {
      // Bare-sky control: the generic sky band intentionally remains in the
      // summary, but it contains winter branches/architecture and cannot be
      // used as a zero-delta sky-control gate for a material-fog change.
      openSky: [0.38, 0.03, 0.62, 0.23],
    },
    inspectionViewpoints: [
      { id: "rotunda-close", x: -15.7042, z: 37.2497, yaw: -0.40241 },
      CLOSE_EAST_COLONNADE_INSPECTION,
    ],
  },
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
  // Region rectangles are normalized [x0, y0, x1, y1] endpoints.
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
    "same-location winter evening toward/away/side distant-material response is directionally legible on surface-targeted crops",
    "close material control preserves near-field luminance/contrast and candidate horizon/sky blown-pixel share does not materially increase",
    "interleaved paired frame-cost evidence is emitted with static shader arithmetic and steady-state production frame deltas",
    "fixed close-east-colonnade saturated warm bulb pixels regress at winter sunset while winter-night event pixels remain materially present",
    "LOTL frame-cost regression remains inside the fixed high-quality P50/P95 envelope",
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


async function bundleProvenance(input) {
  if (isUrl(input)) return { kind: "url", input };
  const root = path.resolve(input);
  const provenance = { kind: "directory", input, root };
  const indexPath = path.join(root, "index.html");
  if (!existsSync(indexPath)) return { ...provenance, error: "missing index.html" };
  const indexBody = await readFile(indexPath);
  provenance.index = {
    file: "index.html",
    bytes: indexBody.length,
    sha256: createHash("sha256").update(indexBody).digest("hex"),
  };
  const assetsDir = path.join(root, "assets");
  if (!existsSync(assetsDir)) return provenance;
  const assetNames = (await readdir(assetsDir)).filter((name) => !name.startsWith(".")).sort();
  provenance.assetCount = assetNames.length;
  provenance.gameEngineBundles = [];
  let assetBytes = 0;
  for (const name of assetNames) {
    const filePath = path.join(assetsDir, name);
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) continue;
    assetBytes += fileStat.size;
    if (!/^GameEngine-.*\.js$/.test(name)) continue;
    const body = await readFile(filePath);
    const text = body.toString("utf8");
    provenance.gameEngineBundles.push({
      file: `assets/${name}`,
      bytes: body.length,
      sha256: createHash("sha256").update(body).digest("hex"),
      lotlHaloRadiusSquared036: text.includes("smoothstep(0.03, 0.36, radius2)"),
      lotlLegacyHaloRadiusSquared1: text.includes("smoothstep(0.03, 1.0, radius2)"),
      lotlHaloCoefficient024: text.includes("halo * 0.24"),
      lotlLegacyHaloCoefficient034: text.includes("halo * 0.34"),
    });
  }
  provenance.assetBytes = assetBytes;
  return provenance;
}

async function resolveTarget(value) {
  const provenance = await bundleProvenance(value);
  if (isUrl(value)) return { url: value, close: null, served: false, provenance };
  if (!existsSync(value)) throw new Error(`target is neither a URL nor an existing directory: ${value}`);
  const server = await serveStatic(value);
  return { url: server.url, close: server.close, served: true, provenance };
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
        firstPerson: scenario.firstPerson ?? true,
      },
      customization: {
        displayName: "Proof",
        skinTone: "#C68642",
        shirtColor: "#E57200",
        pantsColor: "#232D4B",
        hat: "cap",
      },
      // Seed discovery state for fixed scenario captures so teleport-induced
      // landmark toast overlays never contaminate atmosphere pixels. The
      // first-load scenario intentionally bypasses this persisted state.
      discoveredLandmarks: PROOF_WORLD_LANDMARK_IDS,
      foundMarks: [],
    },
  };
}

async function analyzeScreenshot(page, screenshot, metricRegions = {}) {
  const base64 = screenshot.toString("base64");
  return page.evaluate(async ({ pngBase64, regions }) => {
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
      const regionX = Math.floor(x0);
      const regionY = Math.floor(y0);
      const regionWidth = Math.ceil(x1 - x0);
      const regionHeight = Math.ceil(y1 - y0);
      const data = context.getImageData(regionX, regionY, regionWidth, regionHeight).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      let warmBrightCount = 0;
      let warmBandCount = 0;
      let warmBlobCount = 0;
      let warmBandContrastSum = 0;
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
      // High-frequency warm-pixel isolation for the close LOTL rail crop.
      // Broad sunset-lit brick/wood is warm across large areas, while the
      // bulb string is a thin horizontal luminous structure. The saturated
      // bulb/event hue intentionally admits bright core blue values that the
      // broader legacy warmBrightPixel control rejects; a pixel is counted as
      // part of the bulb band only when it is locally brighter than pixels
      // five pixels above/below it. Horizontal local contrast is reported
      // separately as a dotted-blob structure cue. These are proof metrics,
      // not a claim that every counted pixel is literally a bulb.
      const lumAt = (x, y) => {
        const index = (y * regionWidth + x) * 4;
        return ((data[index] ?? 0) * 0.2126 + (data[index + 1] ?? 0) * 0.7152 + (data[index + 2] ?? 0) * 0.0722) / 255;
      };
      const warmAt = (x, y) => {
        const index = (y * regionWidth + x) * 4;
        const pr = data[index] ?? 0;
        const pg = data[index + 1] ?? 0;
        const pb = data[index + 2] ?? 0;
        return pr >= 120 && pr - pg >= 10 && pg - pb >= 5 && pb <= 190;
      };
      const localOffset = 5;
      for (let y = localOffset; y < regionHeight - localOffset; y += 1) {
        for (let x = localOffset; x < regionWidth - localOffset; x += 1) {
          if (!warmAt(x, y)) continue;
          const luminance01 = lumAt(x, y);
          const verticalBackground = (lumAt(x, y - localOffset) + lumAt(x, y + localOffset)) * 0.5;
          const verticalExcess = luminance01 - verticalBackground;
          if (verticalExcess < 0.005) continue;
          warmBandCount += 1;
          warmBandContrastSum += verticalExcess;
          const horizontalBackground = (lumAt(x - localOffset, y) + lumAt(x + localOffset, y)) * 0.5;
          if (luminance01 - horizontalBackground >= 0.018) warmBlobCount += 1;
        }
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
        warmBandCount,
        warmBandShare: Number((warmBandCount / count).toFixed(6)),
        warmBlobCount,
        meanWarmBandContrast: warmBandCount > 0 ? Number((warmBandContrastSum / warmBandCount).toFixed(4)) : 0,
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
      ...Object.fromEntries(Object.entries(regions).map(([id, region]) => [
        id,
        measure(w * region[0], h * region[1], w * region[2], h * region[3]),
      ])),
    };
  }, { pngBase64: base64, regions: metricRegions });
}


async function applyProofPitch(page, pitch) {
  if (!pitch) return;
  await page.evaluate((targetPitch) => {
    const canvas = globalThis.document.querySelector('div[aria-label="Walkable UVA Grounds canvas"] canvas');
    if (!canvas) throw new Error("missing world canvas for proof pitch control");
    // PlayerController uses 0.0024 radians per drag pixel. Synthetic pointer
    // events intentionally use the same drag-look path as an ordinary user;
    // untrusted events do not enter pointer lock, so drag state remains
    // deterministic in headless proof captures.
    const dragPixels = targetPitch / 0.0024;
    const base = { pointerId: 77, pointerType: "mouse", button: 0, buttons: 1, clientX: 640, clientY: 400, bubbles: true, cancelable: true };
    // Prevent even a synthetic-click pointer-lock request in headless Chromium;
    // otherwise the input reader uses movementX/Y instead of drag client
    // coordinates and small viewport differences can contaminate yaw/pitch.
    const originalRequestPointerLock = canvas.requestPointerLock;
    canvas.requestPointerLock = () => Promise.resolve();
    canvas.dispatchEvent(new PointerEvent("pointerdown", base));
    globalThis.window.dispatchEvent(new PointerEvent("pointermove", { ...base, clientY: 400 - dragPixels, movementX: 0, movementY: -dragPixels }));
    globalThis.window.dispatchEvent(new PointerEvent("pointerup", { ...base, clientY: 400 - dragPixels, buttons: 0, movementX: 0, movementY: 0 }));
    canvas.requestPointerLock = originalRequestPointerLock;
  }, pitch);
  await page.waitForTimeout(120);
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
  if (!scenario.showLocalAvatar) proofUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
  proofUrl.searchParams.set("uvaProofHideNpcs", "1");
  proofUrl.searchParams.set("uvaPerfAttrib", "ring");
  proofUrl.searchParams.set("uvaPerfAttribCapacity", "240");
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
    globalThis.__UVA_PERF__?.teleport(targetViewpoint.x, targetViewpoint.z, targetViewpoint.yaw, targetViewpoint.groundY);
    globalThis.__UVA_PERF__?.resetPerfAttribution?.();
  }, viewpoint);
  await page.waitForTimeout(1800);

  assertProofLocksHeld();
  const perfAttribution = await page.evaluate(() => globalThis.__UVA_PERF__?.getPerfAttribution?.() ?? null);
  const filename = `${targetLabel}-${scenario.id}.png`;
  const screenshotPath = path.join(outDir, filename);
  const screenshot = await captureWorldCanvas(page, { path: screenshotPath, timeout: 60000 });
  const renderer = await page.evaluate(() => globalThis.__UVA_PERF__?.getRendererInfo?.() ?? null);
  const quality = await page.evaluate(() => globalThis.__UVA_PERF__?.getQualityStatus?.() ?? null);
  const player = await page.evaluate(() => globalThis.__UVA_PERF__?.getPlayer?.() ?? null);
  const screenshotStats = await stat(screenshotPath);
  const pixels = await analyzeScreenshot(page, screenshot, scenario.metricRegions ?? {});
  const inspectionCaptures = [];
  for (const inspection of scenario.inspectionViewpoints ?? []) {
    await page.evaluate((targetViewpoint) => {
      globalThis.__UVA_PERF__?.teleport(targetViewpoint.x, targetViewpoint.z, targetViewpoint.yaw, targetViewpoint.groundY);
    }, inspection);
    await applyProofPitch(page, inspection.pitch ?? 0);
    await page.waitForTimeout(900);
    const inspectionFilename = `${targetLabel}-${scenario.id}-${inspection.id}.png`;
    const inspectionPath = path.join(outDir, inspectionFilename);
    const inspectionScreenshot = await captureWorldCanvas(page, { path: inspectionPath, timeout: 60000 });
    const inspectionStats = await stat(inspectionPath);
    inspectionCaptures.push({
      id: inspection.id,
      viewpoint: { x: inspection.x, z: inspection.z, yaw: inspection.yaw, pitch: inspection.pitch ?? 0, groundY: inspection.groundY ?? null },
      player: await page.evaluate(() => globalThis.__UVA_PERF__?.getPlayer?.() ?? null),
      screenshot: {
        file: inspectionFilename,
        bytes: inspectionStats.size,
        sha256: createHash("sha256").update(inspectionScreenshot).digest("hex"),
      },
      pixels: await analyzeScreenshot(page, inspectionScreenshot, inspection.metricRegions ?? {}),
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
    frameCost: summarizeFrameCost(perfAttribution),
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

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function distributionStats(values) {
  const finite = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length;
  return {
    count: finite.length,
    mean: Number(mean.toFixed(4)),
    median: Number(percentile(finite, 0.5).toFixed(4)),
    p90: Number(percentile(finite, 0.9).toFixed(4)),
    p95: Number(percentile(finite, 0.95).toFixed(4)),
    max: Number(finite[finite.length - 1].toFixed(4)),
  };
}

/** Steady-state production frame-cost summary. The first frames after the
 * teleport and frames containing shadow-map or terrain rebuild work are
 * excluded so the candidate/baseline matrix measures the static shader/view
 * cost rather than one-time streaming noise. Frame intervals remain visible
 * alongside CPU/main-thread duration because GPU timer queries are not exposed
 * by this WebGL runtime. */
function summarizeFrameCost(snapshot) {
  const samples = snapshot?.samples ?? [];
  const sliced = samples.slice(12);
  const steady = sliced.filter((sample) => !sample.shadowRenderIncluded && (sample.counters?.terrainTileRebuilds ?? 0) === 0);
  const intervals = [];
  for (let index = 1; index < steady.length; index += 1) {
    intervals.push(steady[index].rafTimestampMs - steady[index - 1].rafTimestampMs);
  }
  return {
    enabled: snapshot?.enabled === true,
    rawSamples: samples.length,
    steadySamples: steady.length,
    excludedSamples: sliced.length - steady.length,
    durationMs: distributionStats(steady.map((sample) => sample.durationMs)),
    webglRenderMs: distributionStats(steady.map((sample) => sample.phases?.["webgl-render"]).filter((value) => value !== undefined)),
    frameIntervalMs: distributionStats(intervals),
    shadowRenderIncludedSamples: sliced.filter((sample) => sample.shadowRenderIncluded).length,
    terrainRebuildSamples: sliced.filter((sample) => (sample.counters?.terrainTileRebuilds ?? 0) > 0).length,
  };
}

function frameCostDelta(candidate, baseline) {
  if (!candidate?.frameCost || !baseline?.frameCost) return null;
  const delta = {};
  for (const key of ["durationMs", "webglRenderMs", "frameIntervalMs"]) {
    delta[key] = {};
    for (const stat of ["mean", "median", "p90", "p95", "max"]) {
      const candidateValue = candidate.frameCost[key]?.[stat];
      const baselineValue = baseline.frameCost[key]?.[stat];
      delta[key][stat] = candidateValue === null || candidateValue === undefined || baselineValue === null || baselineValue === undefined
        ? null
        : Number((candidateValue - baselineValue).toFixed(4));
    }
  }
  return {
    candidateSteadySamples: candidate.frameCost.steadySamples,
    baselineSteadySamples: baseline.frameCost.steadySamples,
    ...delta,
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
  const regions = new Set([...Object.keys(candidate.pixels), ...Object.keys(baseline.pixels)]);
  regions.delete("width");
  regions.delete("height");
  for (const region of regions) {
    delta[region] = {};
    for (const key of ["luminance", "luminanceP10", "luminanceP90", "luminanceContrast", "warmth", "blownShare", "crushedShare", "warmBrightShare"]) {
      delta[region][key] = Number(((candidate.pixels[region]?.[key] ?? 0) - (baseline.pixels[region]?.[key] ?? 0)).toFixed(4));
    }
  }
  return delta;
}

function median(values) {
  const finite = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return finite.length === 0 ? null : percentile(finite, 0.5);
}

function frameCostMatrixSummary(comparisons) {
  const paired = comparisons
    .map((comparison) => ({ id: comparison.id, delta: comparison.frameCostDelta }))
    .filter((comparison) => comparison.delta?.webglRenderMs?.median !== null && comparison.delta?.webglRenderMs?.median !== undefined);
  const webglMedianDeltas = paired.map((comparison) => comparison.delta.webglRenderMs.median);
  const webglP90Deltas = paired.map((comparison) => comparison.delta.webglRenderMs.p90).filter((value) => value !== null);
  const durationMedianDeltas = paired.map((comparison) => comparison.delta.durationMs.median).filter((value) => value !== null);
  const intervalMedianDeltas = paired.map((comparison) => comparison.delta.frameIntervalMs.median).filter((value) => value !== null);
  return {
    method: "immediate candidate/baseline pairing for every fixed scenario, alternating target order at scenario granularity; per-view steady samples exclude post-teleport startup, shadow-refresh frames, and terrain rebuild frames",
    pairedScenarioCount: paired.length,
    pairIds: paired.map((comparison) => comparison.id),
    medianScenarioWebglRenderMedianDeltaMs: median(webglMedianDeltas),
    medianScenarioWebglRenderP90DeltaMs: median(webglP90Deltas),
    medianScenarioDurationMedianDeltaMs: median(durationMedianDeltas),
    medianScenarioFrameIntervalMedianDeltaMs: median(intervalMedianDeltas),
    maxScenarioWebglRenderMedianDeltaMs: webglMedianDeltas.length ? Number(Math.max(...webglMedianDeltas).toFixed(4)) : null,
    staticShaderArithmeticEstimate: {
      sceneLinearAddedScalarInstructionSlotsPerFoggedFragmentEstimate: 29,
      postOutputAdapterAdditionalScalarInstructionSlotsVersusSceneLinearEstimate: 48,
      postOutputAdapterIncrementalDecodeSlotsVersusBaselineEstimate: 24,
      sceneLinearPowerOperations: 0,
      postOutputAdapterDecodePowerOperations: 3,
      postOutputAdapterEncodePowerOperations: 3,
      scalarExponentialLanesIncludedInEstimate: 3,
      squareRoots: 1,
      divisions: 2,
      addedTextures: 0,
      addedDrawCalls: 0,
      addedGeometry: 0,
      dominantSurfaceAdapter: "scene-linear before tone mapping/output encoding for the owned Lambert world materials",
      compatibilityAdapter: "post-output decode/encode only where the externally owned photographic paver already invokes the shared chunk at fog_fragment",
      basis: "static instruction-slot count of additive directional/inscatter and spectral arithmetic in createAtmosphericFogChunk by source inspection; vectorized exp/pow lane counts are broken out because implementation cost is backend-dependent; scene-linear integration also removes the baseline's separate horizon tone-map/output-encode evaluation",
    },
  };
}

function inspectionPixelComparisons(candidate, baselineResult) {
  const output = [];
  for (const candidateCapture of candidate.inspectionCaptures ?? []) {
    const baselineCapture = baselineResult.inspectionCaptures?.find((capture) => capture.id === candidateCapture.id);
    if (!baselineCapture) continue;
    output.push({
      id: candidateCapture.id,
      viewpoint: candidateCapture.viewpoint,
      pixelDelta: pixelDelta({ pixels: candidateCapture.pixels }, { pixels: baselineCapture.pixels }),
      candidate: candidateCapture.pixels,
      baseline: baselineCapture.pixels,
      candidatePlayer: candidateCapture.player ?? null,
      baselinePlayer: baselineCapture.player ?? null,
    });
  }
  return output;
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

function evaluateDirectionalAtmosphere(comparisons) {
  const failures = [];
  const byId = new Map(comparisons.map((comparison) => [comparison.id, comparison]));
  const comparison = (id) => byId.get(id);
  const inspectionComparison = (id, inspectionId) => comparison(id)?.inspectionComparisons?.find((entry) => entry.id === inspectionId) ?? null;
  const inspectionDelta = (id, inspectionId) => inspectionComparison(id, inspectionId)?.pixelDelta ?? null;
  const metric = (delta, region, key) => delta?.[region]?.[key] ?? null;

  const sunward = comparison("winter-sunset-sunward-high")?.pixelDelta ?? null;
  const toward = metric(sunward, "distanceSurfaces", "luminance");
  const towardWarmth = metric(sunward, "distanceSurfaces", "warmth");
  const towardMidLawn = metric(sunward, "midDistanceLawn", "luminance");
  const away = metric(inspectionDelta("winter-sunset-sunward-high", "away-sun"), "distanceSurfaces", "luminance");
  const awayWarmth = metric(inspectionDelta("winter-sunset-sunward-high", "away-sun"), "distanceSurfaces", "warmth");
  const side = metric(inspectionDelta("winter-sunset-sunward-high", "side-sun"), "distanceSurfaces", "luminance");
  const sideWarmth = metric(inspectionDelta("winter-sunset-sunward-high", "side-sun"), "distanceSurfaces", "warmth");
  const ohillToward = metric(inspectionDelta("winter-sunset-sunward-high", "horizon-ohill-toward-sun"), "farTerrainHorizon", "luminance");
  const ohillAway = metric(inspectionDelta("winter-sunset-sunward-high", "horizon-ohill-away-sun"), "farTerrainHorizon", "luminance");
  const ohillTowardWarmth = metric(inspectionDelta("winter-sunset-sunward-high", "horizon-ohill-toward-sun"), "farTerrainHorizon", "warmth");
  const ohillAwayWarmth = metric(inspectionDelta("winter-sunset-sunward-high", "horizon-ohill-away-sun"), "farTerrainHorizon", "warmth");
  const lawnDistance = metric(comparison("winter-sunset-high")?.pixelDelta, "distanceSurfaces", "luminance");
  const lawnDistanceWarmth = metric(comparison("winter-sunset-high")?.pixelDelta, "distanceSurfaces", "warmth");
  const lawnMidDistance = metric(comparison("winter-sunset-high")?.pixelDelta, "midDistanceLawn", "luminance");

  const directionalDifferential = toward !== null && away !== null ? Number((toward - away).toFixed(4)) : null;
  const warmthDifferential = towardWarmth !== null && awayWarmth !== null ? Number((towardWarmth - awayWarmth).toFixed(4)) : null;
  const ohillDifferential = ohillToward !== null && ohillAway !== null ? Number((ohillToward - ohillAway).toFixed(4)) : null;
  const ohillWarmthDifferential = ohillTowardWarmth !== null && ohillAwayWarmth !== null ? Number((ohillTowardWarmth - ohillAwayWarmth).toFixed(4)) : null;

  if (toward === null || away === null || side === null || ohillToward === null || ohillAway === null) {
    failures.push("missing fixed toward/away/side or OHill directional acceptance captures");
  }
  if (toward !== null && toward < 0.004) {
    failures.push(`toward-sun distant-surface luminance response ${toward} is below 0.004`);
  }
  if (directionalDifferential !== null && directionalDifferential < 0.003) {
    failures.push(`toward-minus-away distant-surface luminance differential ${directionalDifferential} is below 0.003`);
  }
  if (warmthDifferential !== null && warmthDifferential < 0.0005) {
    failures.push(`toward-minus-away distant-surface warmth differential ${warmthDifferential} is below 0.0005`);
  }
  if (ohillToward !== null && ohillToward < 0.003) {
    failures.push(`OHill toward-sun far-terrain horizon response ${ohillToward} is below 0.003`);
  }
  if (ohillDifferential !== null && ohillDifferential < 0.002) {
    failures.push(`OHill toward-minus-away far-terrain horizon differential ${ohillDifferential} is below 0.002`);
  }
  if (towardMidLawn !== null && towardMidLawn < 0.004) {
    failures.push(`toward-sun mid-distance Lawn aerial-depth response ${towardMidLawn} is below 0.004`);
  }
  if (lawnDistance !== null && lawnDistance < 0) {
    failures.push(`canonical side/away mid-distance Lawn architecture regressed by ${lawnDistance}`);
  }

  const close = inspectionComparison("autumn-day-high", "rotunda-close");
  const closeNearLuminanceDelta = close?.pixelDelta?.nearFieldControl?.luminance ?? null;
  const closeNearContrastDelta = close?.pixelDelta?.nearFieldControl?.luminanceContrast ?? null;
  const closeNearContrastRatio = close?.candidate?.nearFieldControl?.luminanceContrast && close?.baseline?.nearFieldControl?.luminanceContrast
    ? Number((close.candidate.nearFieldControl.luminanceContrast / close.baseline.nearFieldControl.luminanceContrast).toFixed(4))
    : null;
  const closeArchitectureLuminanceDelta = close?.pixelDelta?.closeArchitecture?.luminance ?? null;
  if (!close) {
    failures.push("missing fixed close material control comparison");
  }
  if (closeNearLuminanceDelta !== null && Math.abs(closeNearLuminanceDelta) > 0.01) {
    failures.push(`close material near-field luminance shift ${closeNearLuminanceDelta} exceeds ±0.01`);
  }
  if (closeArchitectureLuminanceDelta !== null && Math.abs(closeArchitectureLuminanceDelta) > 0.01) {
    failures.push(`close architecture luminance shift ${closeArchitectureLuminanceDelta} exceeds ±0.01`);
  }
  if (closeNearContrastRatio !== null && closeNearContrastRatio < 0.95) {
    failures.push(`close material near-field contrast ratio ${closeNearContrastRatio} is below 0.95`);
  }

  for (const entry of comparisons) {
    for (const capture of entry.inspectionComparisons ?? []) {
      if (!capture.id.startsWith("horizon-ohill-") || capture.viewpoint?.groundY === null || capture.viewpoint?.groundY === undefined) continue;
      for (const [label, player] of [["candidate", capture.candidatePlayer], ["baseline", capture.baselinePlayer]]) {
        if (!player) {
          failures.push(`${entry.id}/${capture.id}: missing ${label} player grounding state`);
          continue;
        }
        const planarError = Math.hypot((player.x ?? 0) - capture.viewpoint.x, (player.z ?? 0) - capture.viewpoint.z);
        const groundError = Math.abs((player.y ?? 0) - capture.viewpoint.groundY);
        if (planarError > 0.05 || groundError > 0.35) {
          failures.push(`${entry.id}/${capture.id}: ${label} grounding failed planar ${planarError.toFixed(4)}m vertical ${groundError.toFixed(4)}m`);
        }
      }
    }
  }

  let maxBlownDelta = null;
  for (const entry of comparisons) {
    for (const region of ["sky", "horizon"]) {
      const delta = entry.pixelDelta?.[region]?.blownShare;
      if (typeof delta === "number") maxBlownDelta = maxBlownDelta === null ? delta : Math.max(maxBlownDelta, delta);
    }
  }
  if (maxBlownDelta !== null && maxBlownDelta > 0.001) {
    failures.push(`maximum sky/horizon blown-pixel share delta ${maxBlownDelta} exceeds 0.001`);
  }

  return {
    metrics: {
      winterEveningTowardDistanceLuminanceDelta: toward,
      winterEveningAwayDistanceLuminanceDelta: away,
      winterEveningSideDistanceLuminanceDelta: side,
      winterEveningTowardMinusAwayDistanceLuminanceDelta: directionalDifferential,
      winterEveningTowardDistanceWarmthDelta: towardWarmth,
      winterEveningAwayDistanceWarmthDelta: awayWarmth,
      winterEveningSideDistanceWarmthDelta: sideWarmth,
      winterEveningTowardMinusAwayDistanceWarmthDelta: warmthDifferential,
      winterEveningTowardMidDistanceLawnLuminanceDelta: towardMidLawn,
      winterEveningOHillTowardFarTerrainLuminanceDelta: ohillToward,
      winterEveningOHillAwayFarTerrainLuminanceDelta: ohillAway,
      winterEveningOHillTowardMinusAwayFarTerrainLuminanceDelta: ohillDifferential,
      winterEveningOHillTowardFarTerrainWarmthDelta: ohillTowardWarmth,
      winterEveningOHillAwayFarTerrainWarmthDelta: ohillAwayWarmth,
      winterEveningOHillTowardMinusAwayFarTerrainWarmthDelta: ohillWarmthDifferential,
      midLawnDistanceArchitectureLuminanceDelta: lawnDistance,
      midLawnDistanceArchitectureWarmthDelta: lawnDistanceWarmth,
      midLawnLawnLuminanceDelta: lawnMidDistance,
      closeMaterialNearFieldLuminanceDelta: closeNearLuminanceDelta,
      closeMaterialNearFieldContrastDelta: closeNearContrastDelta,
      closeMaterialNearFieldContrastRatio: closeNearContrastRatio,
      closeArchitectureLuminanceDelta,
      maxSkyHorizonBlownShareDelta: maxBlownDelta,
    },
    failures,
  };
}


function closeColonnadeComparison(comparison) {
  return comparison?.inspectionComparisons?.find((capture) => capture.id === "close-east-colonnade") ?? null;
}

function playerMatchesViewpoint(player, viewpoint) {
  if (!player || !viewpoint) return { ok: false, planarError: null };
  const planarError = Math.hypot((player.x ?? 0) - viewpoint.x, (player.z ?? 0) - viewpoint.z);
  return { ok: planarError <= 0.05, planarError: Number(planarError.toFixed(5)) };
}

function evaluateLotlKernelRegression(comparisons) {
  const failures = [];
  const metrics = {};
  const specs = [
    {
      scenarioId: "winter-sunset-high",
      key: "winterSunsetCloseRail",
      maximumRatio: 0.70,
      minimumRatio: null,
      label: "sunset saturated warm bulb regression",
    },
    {
      scenarioId: "winter-night-lotl-high",
      key: "winterNightCloseRail",
      maximumRatio: null,
      minimumRatio: 0.60,
      label: "night warm event retention",
    },
  ];

  for (const spec of specs) {
    const comparison = comparisons.find((entry) => entry.id === spec.scenarioId);
    const close = closeColonnadeComparison(comparison);
    if (!close) {
      failures.push(`${spec.scenarioId}: missing fixed close-east-colonnade regression comparison`);
      continue;
    }
    const candidateCount = close.candidate?.closeRail?.warmBandCount ?? 0;
    const baselineCount = close.baseline?.closeRail?.warmBandCount ?? 0;
    const ratio = baselineCount > 0 ? candidateCount / baselineCount : null;
    const candidateGrounding = playerMatchesViewpoint(close.candidatePlayer, close.viewpoint);
    const baselineGrounding = playerMatchesViewpoint(close.baselinePlayer, close.viewpoint);
    metrics[spec.key] = {
      crop: "closeRail",
      saturatedWarmPixelProxy: "locally vertical-contrasting warmBrightPixel band in a tight bulb-string crop",
      candidateCount,
      baselineCount,
      candidateBlobCount: close.candidate?.closeRail?.warmBlobCount ?? 0,
      baselineBlobCount: close.baseline?.closeRail?.warmBlobCount ?? 0,
      candidateBroadWarmCount: close.candidate?.closeRail?.warmBrightCount ?? 0,
      baselineBroadWarmCount: close.baseline?.closeRail?.warmBrightCount ?? 0,
      ratio: ratio === null ? null : Number(ratio.toFixed(5)),
      candidatePose: close.candidatePlayer,
      baselinePose: close.baselinePlayer,
      requestedPose: close.viewpoint,
      candidateCollisionFreeEvidence: candidateGrounding,
      baselineCollisionFreeEvidence: baselineGrounding,
    };
    if (!candidateGrounding.ok || !baselineGrounding.ok) {
      failures.push(`${spec.scenarioId}: close-east-colonnade teleport did not remain at the requested collision-free planar pose`);
    }
    if (baselineCount <= 0 || ratio === null) {
      failures.push(`${spec.scenarioId}: close-east-colonnade baseline has no measurable saturated warm bulb pixels`);
      continue;
    }
    if (spec.maximumRatio !== null && ratio > spec.maximumRatio) {
      failures.push(`${spec.scenarioId}: ${spec.label} failed, candidate/baseline warm pixel ratio ${ratio.toFixed(3)} exceeds ${spec.maximumRatio}`);
    }
    if (spec.minimumRatio !== null && ratio < spec.minimumRatio) {
      failures.push(`${spec.scenarioId}: ${spec.label} failed, candidate/baseline warm pixel ratio ${ratio.toFixed(3)} is below ${spec.minimumRatio}`);
    }
    if (spec.scenarioId === "winter-sunset-high" && candidateCount < 8) {
      failures.push(`${spec.scenarioId}: close-east-colonnade sunset bulbs are not clearly present after recalibration (${candidateCount} sampled warm pixels)`);
    }
  }
  return { metrics, failures };
}

function frameDeltaWithin(candidateValue, baselineValue, absoluteMs, relativeFraction) {
  if (!Number.isFinite(candidateValue) || !Number.isFinite(baselineValue)) return { delta: null, allowed: null, pass: false };
  const delta = candidateValue - baselineValue;
  const allowed = Math.max(absoluteMs, baselineValue * relativeFraction);
  return { delta: Number(delta.toFixed(4)), allowed: Number(allowed.toFixed(4)), pass: delta <= allowed };
}

function evaluateLotlFrameGates(comparisons) {
  const failures = [];
  const focusedIds = [
    "winter-sunset-high",
    "winter-sunset-lotl-defect-avatar-high",
    "winter-night-lotl-high",
  ];
  const scenarios = {};
  let worstCandidateWallP95 = null;
  let worstCandidateWallMax = null;

  for (const id of focusedIds) {
    const comparison = comparisons.find((entry) => entry.id === id);
    const candidateCost = comparison?.candidateFrameCost;
    const baselineCost = comparison?.baselineFrameCost;
    if (!candidateCost || !baselineCost) {
      failures.push(`${id}: missing paired LOTL frame-cost evidence`);
      continue;
    }
    const frameP50 = frameDeltaWithin(candidateCost.durationMs?.median, baselineCost.durationMs?.median, 0.35, 0.08);
    const webglP50 = frameDeltaWithin(candidateCost.webglRenderMs?.median, baselineCost.webglRenderMs?.median, 0.35, 0.08);
    const wallP95 = frameDeltaWithin(candidateCost.frameIntervalMs?.p95, baselineCost.frameIntervalMs?.p95, 0.6, 0.05);
    scenarios[id] = {
      frameP50,
      webglP50,
      wallP95,
      candidateFrameIntervalP95Ms: candidateCost.frameIntervalMs?.p95 ?? null,
      candidateFrameIntervalMaxMs: candidateCost.frameIntervalMs?.max ?? null,
      candidateSteadySamples: candidateCost.steadySamples,
      baselineSteadySamples: baselineCost.steadySamples,
    };
    if (!frameP50.pass) failures.push(`${id}: frame duration P50 regression ${frameP50.delta}ms exceeds ${frameP50.allowed}ms`);
    if (!webglP50.pass) failures.push(`${id}: WebGL render P50 regression ${webglP50.delta}ms exceeds ${webglP50.allowed}ms`);
    if (!wallP95.pass) failures.push(`${id}: wall frame P95 regression ${wallP95.delta}ms exceeds ${wallP95.allowed}ms`);
    const candidateP95 = candidateCost.frameIntervalMs?.p95;
    const candidateMax = candidateCost.frameIntervalMs?.max;
    if (Number.isFinite(candidateP95)) worstCandidateWallP95 = worstCandidateWallP95 === null ? candidateP95 : Math.max(worstCandidateWallP95, candidateP95);
    if (Number.isFinite(candidateMax)) worstCandidateWallMax = worstCandidateWallMax === null ? candidateMax : Math.max(worstCandidateWallMax, candidateMax);
  }

  const fixedHigh = {
    worstCandidateWallP95Ms: worstCandidateWallP95,
    worstCandidateWallMaxMs: worstCandidateWallMax,
    within17ms: worstCandidateWallP95 !== null && worstCandidateWallP95 <= 17,
    zeroSteadyFramesOver33ms: worstCandidateWallMax !== null && worstCandidateWallMax <= 33,
    scope: "steady-state paired frame intervals in the three focused LOTL proof scenarios; post-teleport startup, shadow-refresh, and terrain-rebuild frames are excluded by the existing matrix methodology",
  };
  if (!fixedHigh.within17ms) failures.push(`fixed-high LOTL wall frame P95 ${worstCandidateWallP95}ms exceeds 17ms`);
  if (!fixedHigh.zeroSteadyFramesOver33ms) failures.push(`fixed-high LOTL proof has a steady frame interval over 33ms (max ${worstCandidateWallMax}ms)`);
  return { metrics: { scenarios, fixedHigh }, failures };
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
  for (const [scenarioIndex, scenario] of SCENARIOS.entries()) {
    const captureCandidate = async () => {
      const result = await captureScenario(browser, target.url, "candidate", scenario, outDir);
      candidateResults.push(result);
    };
    const captureBaseline = async () => {
      if (scenario.compareBaseline && baseline) {
        baselineResults.push(await captureScenario(browser, baseline.url, "baseline", scenario, outDir));
      }
    };
    if (scenarioIndex % 2 === 0) {
      await captureCandidate();
      await captureBaseline();
    } else {
      await captureBaseline();
      await captureCandidate();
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
    frameCostDelta: frameCostDelta(candidate, baselineResult),
    candidateFrameCost: candidate.frameCost,
    baselineFrameCost: baselineResult.frameCost,
    inspectionComparisons: inspectionPixelComparisons(candidate, baselineResult),
    costComparison: compareCost,
    costBudget: compareCost ? costBudget : null,
    costAttribution: compareCost ? scenario?.costAttribution ?? null : null,
    costPass,
  });
}

const directionalAtmosphere = evaluateDirectionalAtmosphere(comparisons);
failures.push(...directionalAtmosphere.failures);
const lotlKernelRegression = evaluateLotlKernelRegression(comparisons);
failures.push(...lotlKernelRegression.failures);
const lotlFrameGates = evaluateLotlFrameGates(comparisons);
failures.push(...lotlFrameGates.failures);
const frameCostMatrix = frameCostMatrixSummary(comparisons);

const winterNightCandidate = candidateResults.find((result) => result.id === "winter-night-lotl-high");
const winterNightBaseline = baselineResults.find((result) => result.id === "winter-night-lotl-high");
let winterNightControl = null;
if (winterNightCandidate && winterNightBaseline) {
  const candidateWarm = winterNightCandidate.pixels.horizon.warmBrightCount ?? 0;
  const baselineWarm = winterNightBaseline.pixels.horizon.warmBrightCount ?? 0;
  const warmRetention = baselineWarm > 0 ? candidateWarm / baselineWarm : null;
  const blownDelta = (winterNightCandidate.pixels.sky.blownShare ?? 0) - (winterNightBaseline.pixels.sky.blownShare ?? 0);
  const crushedDelta = (winterNightCandidate.pixels.sky.crushedShare ?? 0) - (winterNightBaseline.pixels.sky.crushedShare ?? 0);
  const openSkyBlownDelta = (winterNightCandidate.pixels.openSky?.blownShare ?? 0) - (winterNightBaseline.pixels.openSky?.blownShare ?? 0);
  const openSkyCrushedDelta = (winterNightCandidate.pixels.openSky?.crushedShare ?? 0) - (winterNightBaseline.pixels.openSky?.crushedShare ?? 0);
  winterNightControl = {
    candidateWarmBrightCount: candidateWarm,
    baselineWarmBrightCount: baselineWarm,
    warmBrightRetention: warmRetention === null ? null : Number(warmRetention.toFixed(5)),
    // Raw broad-band deltas are retained for transparency even though that
    // band is foreground-occluder-contaminated; the zero-delta gate uses the
    // bare open-sky rectangle instead.
    skyBlownShareDelta: Number(blownDelta.toFixed(6)),
    skyCrushedShareDelta: Number(crushedDelta.toFixed(6)),
    openSkyBlownShareDelta: Number(openSkyBlownDelta.toFixed(6)),
    openSkyCrushedShareDelta: Number(openSkyCrushedDelta.toFixed(6)),
  };
  if (warmRetention === null || warmRetention < 0.95) {
    failures.push(`winter-night LOTL warm-bright pixel retention failed: candidate ${candidateWarm}, baseline ${baselineWarm}`);
  }
  if (openSkyBlownDelta > 0 || openSkyCrushedDelta > 0) {
    failures.push(`winter-night open-sky blown/crushed shares regressed: blown delta ${openSkyBlownDelta}, crushed delta ${openSkyCrushedDelta}`);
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
  targetProvenance: target.provenance ?? null,
  baselineProvenance: baseline?.provenance ?? null,
  environment: {
    viewport: { width: 1280, height: 800 },
    chromiumArgs: VULKAN_ARGS,
    proofLaneId: LANE_ID,
    proofSerialization: "heavy-validation and browser-proof locks held",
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
  directionalAtmosphere,
  lotlKernelRegression,
  lotlFrameGates,
  frameCostMatrix,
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
