import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { ensureCCW, simplifyRing } from "../src/game/world/geo.ts";
import { resolveBuildingHeight } from "../src/game/world/massing.ts";
import { planFacadeOpenings } from "../src/game/world/architecture-details.ts";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r3facade1-glass-response";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK = "/tmp/uva-heavy-validation.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after", beforeDir = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-facade-glass-response.mjs <url> <out-dir> [label] [before-dir]");
  process.exit(2);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function acquireLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`);
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) throw new Error("timed out waiting for browser proof lock");
      await sleep(1000);
    }
  }
}
function releaseLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  if (readFileSync(ownerPath, "utf8").trim() !== LANE_ID) return;
  try { unlinkSync(ownerPath); rmdirSync(LOCK_DIR); } catch { /* raced release */ }
}
const git = (args, fallback = null) => {
  try { return execFileSync("git", args, { encoding: "utf8", cwd: process.cwd() }).trim(); } catch { return fallback; }
};
const yawToward = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
function exactView(id, note, x, z, targetX, targetZ, crop, targetKind, glassCrops = {}) {
  return { id, note, x, z, targetX, targetZ, pitch: 0, crop, targetKind, glassCrops };
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
const colonnadePoint = (t, l) => axisPoint(axis, t, l);
const colonnadeCamera = colonnadePoint(73.8, 31.55);
const colonnadeTarget = colonnadePoint(100, 31.35);
const views = [
  exactView(
    "facade-glass-close-encoded-target",
    "ordinary encoded terrace-range w44528648 punched glass at walking distance",
    36, 190, 36, 200,
    { x0: 0.02, y0: 0.10, x1: 0.60, y1: 0.74 },
    "target",
    {
      tightA: { x0: 0.020, y0: 0.300, x1: 0.078, y1: 0.455 },
      tightB: { x0: 0.145, y0: 0.555, x1: 0.188, y1: 0.665 },
    },
  ),
  exactView(
    "facade-glass-oblique-encoded-target",
    "oblique ordinary encoded terrace-range w44528648 punched glass",
    46, 190, 45, 199,
    { x0: 0.02, y0: 0.12, x1: 0.58, y1: 0.72 },
    "target",
    {
      grazing: { x0: 0.000, y0: 0.220, x1: 0.100, y1: 0.740 },
      central: { x0: 0.270, y0: 0.150, x1: 0.550, y1: 0.680 },
    },
  ),
  exactView("close-new-cabell-brick", "authored-geometric New Cabell punched-glass control", -135, 370, -130.9, 360.1, { x0: 0.16, y0: 0.12, x1: 0.88, y1: 0.82 }, "positive-control"),
  exactView("central-lawn-walking", "broad central Lawn walking non-target control", -66.11435545133666, 156.07282529143617, -0.03876699246457678, 0.4448510271856776, { x0: 0.08, y0: 0.24, x1: 0.92, y1: 0.96 }, "broad-control"),
  exactView("distant-central-lawn-commerce", "distant/minification control toward Commerce", -66, 156, -55, 285, { x0: 0.44, y0: 0.34, x1: 0.96, y1: 0.6 }, "distant-control"),
  exactView("east-covered-colonnade-interior", "positive-solid Lawn covered colonnade control", colonnadeCamera[0], colonnadeCamera[1], colonnadeTarget[0], colonnadeTarget[1], { x0: 0.0, y0: 0.05, x1: 0.75, y1: 0.99 }, "lawn-positive-solid-control"),
];

function productionOpeningCensus(id) {
  const building = world.buildings.find((candidate) => candidate.id === id);
  if (!building) throw new Error(`missing ${id}`);
  const ccwRing = ensureCCW(building.footprint);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ccwRing) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
  const epsilon = Math.min(0.5, Math.max(0.15, halfWidth * 0.04));
  const ring = simplifyRing(ccwRing, epsilon);
  const height = resolveBuildingHeight(building);
  const frontage = createFrontageIndex(world);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  const entrance = edgeIndex === undefined ? undefined : frontage.chooseEntranceAnchor(ring, edgeIndex);
  const plan = planFacadeOpenings({ ...building, height }, ring, height, {
    ...(edgeIndex === undefined ? {} : { frontEdgeIndex: edgeIndex }),
    ...(entrance === undefined ? {} : { entranceAlongMeters: entrance.centeredAlongMeters }),
  });
  if (!plan) throw new Error(`opening plan unavailable for ${id}`);
  const counts = { "shader-backing": 0, "applied-geometric": 0, "deep-geometric": 0, omitted: 0 };
  for (const edge of plan.edges) for (const opening of edge.openings) counts[opening.representation] += 1;
  return {
    id,
    counts,
    frontEdgeIndex: edgeIndex ?? null,
    censusHash: createHash("sha256").update(JSON.stringify(plan)).digest("hex"),
    dimensions: [plan.floorPitch, plan.bayPitch, plan.openingWidth, plan.openingHeight],
  };
}

function measurePixels(files, writeCropFiles = false) {
  const spec = JSON.stringify(files);
  const py = String.raw`
import json,sys,os
from PIL import Image
import numpy as np
spec=json.loads(sys.argv[1]); out={}
for key,item in spec.items():
 im=Image.open(item['file']).convert('RGB')
 W,H=im.size; r=item['region']
 x0=max(0,int(W*r['x0'])); x1=min(W,int(W*r['x1'])); y0=max(0,int(H*r['y0'])); y1=min(H,int(H*r['y1']))
 if item.get('cropOut'):
  os.makedirs(os.path.dirname(item['cropOut']),exist_ok=True)
  im.crop((x0,y0,x1,y1)).save(item['cropOut'])
 a=np.asarray(im,dtype=np.float32)[y0:y1,x0:x1,:]
 rr,gg,bb=a[:,:,0],a[:,:,1],a[:,:,2]
 lum=.2126*rr+.7152*gg+.0722*bb
 blue=np.maximum(bb-rr,0.0)
 out[key]={'meanRgb':[round(float(rr.mean()),5),round(float(gg.mean()),5),round(float(bb.mean()),5)],'luminanceMean':round(float(lum.mean()),5),'luminanceP5':round(float(np.quantile(lum,.05)),5),'luminanceP95':round(float(np.quantile(lum,.95)),5),'blueDominanceMean':round(float(blue.mean()),5),'pixelCount':int(a.shape[0]*a.shape[1])}
print(json.dumps(out))
`;
  return JSON.parse(execFileSync("python3", ["-c", py, spec], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
}
function metricSpecFor(results, cropOut = false) {
  const spec = {};
  for (const result of results) {
    const file = path.join(outDir, result.file);
    spec[`${result.id}:frame`] = { file, region: result.crop };
    // New Cabell is an authored punched-glass positive control, so its whole
    // frame intentionally contains owned opaque window panes. The strict
    // non-target stability gate must use a masonry-only lower band; the whole
    // frame remains recorded as visual/positive-control evidence.
    if (result.id === "close-new-cabell-brick") {
      spec[`${result.id}:masonryOnly`] = { file, region: { x0: 0.05, y0: 0.67, x1: 0.75, y1: 0.88 } };
      if (cropOut) spec[`${result.id}:masonryOnly`].cropOut = path.join(outDir, "crops", `${result.file.replace(".png", "-masonry-only.png")}`);
    }
    if (cropOut) spec[`${result.id}:frame`].cropOut = path.join(outDir, "crops", `${result.file.replace(".png", "-frame.png")}`);
    for (const [cropName, region] of Object.entries(result.glassCrops ?? {})) {
      spec[`${result.id}:${cropName}`] = { file, region };
      if (cropOut) spec[`${result.id}:${cropName}`].cropOut = path.join(outDir, "crops", `${result.file.replace(".png", `-${cropName}.png`)}`);
    }
  }
  return spec;
}
function compareMetrics(before, after) {
  const out = {};
  for (const [key, afterMetric] of Object.entries(after)) {
    const beforeMetric = before[key];
    if (!beforeMetric) { out[key] = { after: afterMetric }; continue; }
    const meanRgbShift01 = Math.max(...afterMetric.meanRgb.map((value, channel) => Math.abs(value - beforeMetric.meanRgb[channel]) / 255));
    out[key] = {
      before: beforeMetric,
      after: afterMetric,
      meanRgbShift01: Number(meanRgbShift01.toFixed(6)),
      luminanceMeanDelta: Number((afterMetric.luminanceMean - beforeMetric.luminanceMean).toFixed(5)),
      luminanceMeanRatio: Number((afterMetric.luminanceMean / Math.max(0.001, beforeMetric.luminanceMean)).toFixed(5)),
      blueDominanceRatio: Number((afterMetric.blueDominanceMean / Math.max(0.001, beforeMetric.blueDominanceMean)).toFixed(5)),
      blueDominanceDelta: Number((afterMetric.blueDominanceMean - beforeMetric.blueDominanceMean).toFixed(5)),
    };
  }
  return out;
}

await mkdir(outDir, { recursive: true });
while (existsSync(HEAVY_LOCK)) await sleep(1000);
await acquireLock();
let browser;
try {
  const consoleErrors = [];
  const pageErrors = [];
  const failedTextureLoads = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => {
    if (request.url().includes("/assets/textures/")) failedTextureLoads.push({ url: request.url(), failure: request.failure()?.errorText ?? "unknown" });
  });
  const installSettings = (timeOfDay) => {
    if (window.localStorage.getItem("uva-simulator:interface")) return;
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay, sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: ["rotunda", "the-lawn"], foundMarks: [],
      },
    }));
  };
  await page.addInitScript(installSettings, "day");
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  captureUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  const enterGrounds = async () => {
    await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
    const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
    await menuButton.waitFor({ state: "visible", timeout: 90000 });
    await menuButton.click({ timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    });
  };
  await enterGrounds();

  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const results = [];
  const captureOne = async (view, index, filenameOverride = null) => {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(2500);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
    await page.waitForTimeout(1350);
    const filename = filenameOverride ?? `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => {
      const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
      const frames = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
      const webgl = samples.map((sample) => sample.phases?.["webgl-render"] ?? 0).filter((v) => v > 0).sort((a, b) => a - b);
      const stats = (values) => values.length ? {
        count: values.length,
        mean: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(4)),
        p50: Number(values[Math.min(values.length - 1, Math.floor(values.length * 0.5))].toFixed(4)),
        p95: Number(values[Math.min(values.length - 1, Math.floor(values.length * 0.95))].toFixed(4)),
      } : { count: 0, mean: null, p50: null, p95: null };
      let gpu = null;
      try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
        const debug = gl?.getExtension("WEBGL_debug_renderer_info");
        gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) ?? null;
      } catch { gpu = null; }
      return {
        player: window.__UVA_PERF__?.getPlayer() ?? null,
        renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
        textureResources: performance.getEntriesByType("resource").filter((entry) => entry.name.includes("/assets/textures/")).map((entry) => ({ name: entry.name, transferSize: entry.transferSize ?? null, decodedBodySize: entry.decodedBodySize ?? null })),
        heapBytes: performance.memory?.usedJSHeapSize ?? null,
        gpu,
        frame: stats(frames),
        webglRender: stats(webgl),
      };
    });
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
    const terrainSpan = Math.max(...neighborHeights, groundY) - Math.min(...neighborHeights, groundY);
    const result = {
      ...view,
      file: filename,
      groundY,
      yaw,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)),
      terrainStable: terrainSpan < 0.35,
      positionExact: state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) <= 0.05 : false,
      player: state.player,
      renderer: state.renderer,
      gpu: state.gpu,
      heapBytes: state.heapBytes,
      textureResources: state.textureResources,
      frame: state.frame,
      webglRender: state.webglRender,
    };
    results.push(result);
    return result;
  };

  for (const [index, view] of views.entries()) await captureOne(view, index);

  const duskView = { ...views[0], id: "facade-glass-close-encoded-target-dusk", targetKind: "dusk-smoke", glassCrops: views[0].glassCrops };
  await page.evaluate(() => {
    const key = "uva-simulator:interface";
    const stored = JSON.parse(window.localStorage.getItem(key));
    stored.state.settings.timeOfDay = "sunset";
    window.localStorage.setItem(key, JSON.stringify(stored));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const duskButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await duskButton.waitFor({ state: "visible", timeout: 90000 });
  await duskButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  await captureOne(duskView, views.length, `${String(views.length + 1).padStart(2, "0")}-${label}-${duskView.id}.png`);

  const metrics = measurePixels(metricSpecFor(results, true), true);
  let comparison = null;
  let beforeSummary = null;
  if (beforeDir) {
    const summaryPath = path.join(beforeDir, "status.json");
    if (existsSync(summaryPath)) beforeSummary = JSON.parse(readFileSync(summaryPath, "utf8"));
    const beforeSpec = {};
    for (const [key, item] of Object.entries(metricSpecFor(results, false))) {
      const beforeFile = path.join(beforeDir, path.basename(item.file).replace(`-${label}-`, "-before-"));
      if (existsSync(beforeFile)) beforeSpec[key] = { file: beforeFile, region: item.region };
    }
    comparison = compareMetrics(measurePixels(beforeSpec), metrics);
  }

  const rendererTotals = {
    calls: Math.max(...results.map((result) => result.renderer?.calls ?? 0)),
    triangles: Math.max(...results.map((result) => result.renderer?.triangles ?? 0)),
    geometries: Math.max(...results.map((result) => result.renderer?.geometries ?? 0)),
    textures: Math.max(...results.map((result) => result.renderer?.textures ?? 0)),
    programs: Math.max(...results.map((result) => result.renderer?.programs ?? 0)),
    heapBytes: Math.max(...results.map((result) => result.heapBytes ?? 0)),
  };
  const meanStat = (field) => Number((results.filter((r) => r.targetKind !== "dusk-smoke").map((r) => r.webglRender[field]).filter((v) => v !== null).reduce((a, b) => a + b, 0) / Math.max(1, results.filter((r) => r.targetKind !== "dusk-smoke" && r.webglRender[field] !== null).length)).toFixed(4));
  const frameEvidence = { meanWebglP50: meanStat("p50"), meanWebglP95: meanStat("p95") };
  const beforeRendererTotals = beforeSummary ? {
    calls: beforeSummary.totals.renderer.calls ?? Math.max(...(beforeSummary.results ?? []).map((result) => result.renderer?.calls ?? 0)),
    triangles: beforeSummary.totals.renderer.triangles ?? Math.max(...(beforeSummary.results ?? []).map((result) => result.renderer?.triangles ?? 0)),
    geometries: beforeSummary.totals.renderer.geometries ?? Math.max(...(beforeSummary.results ?? []).map((result) => result.renderer?.geometries ?? 0)),
    textures: beforeSummary.totals.renderer.textures ?? Math.max(...(beforeSummary.results ?? []).map((result) => result.renderer?.textures ?? 0)),
    programs: beforeSummary.totals.renderer.programs ?? Math.max(...(beforeSummary.results ?? []).map((result) => result.renderer?.programs ?? 0)),
    heapBytes: beforeSummary.totals.renderer.heapBytes ?? Math.max(...(beforeSummary.results ?? []).map((result) => result.heapBytes ?? 0)),
  } : null;
  const rendererDeltas = beforeSummary ? {
    calls: rendererTotals.calls - beforeRendererTotals.calls,
    triangles: rendererTotals.triangles - beforeRendererTotals.triangles,
    geometries: rendererTotals.geometries - beforeRendererTotals.geometries,
    textures: rendererTotals.textures - beforeRendererTotals.textures,
    programs: rendererTotals.programs - beforeRendererTotals.programs,
    materials: null,
    lights: null,
    unsupported: ["materials", "lights"],
    unsupportedReason: "the production __UVA_PERF__ renderer hook exposes calls/triangles/geometries/textures/programs but no scene material or light census; this lane may not edit GameEngine, so these are explicitly unmeasured rather than fake-zeroed",
  } : null;
  const memoryDeltas = beforeSummary ? {
    heapBytes: rendererTotals.heapBytes - beforeRendererTotals.heapBytes,
    gpuTextureBytes: null,
    unsupported: ["gpuTextureBytes"],
    unsupportedReason: "renderer.info exposes texture object count but not driver GPU byte residency; no fake byte delta is reported",
    textureResourceCount: (results[0]?.textureResources.length ?? 0) - (beforeSummary.totals.textureResourceCount ?? 0),
  } : null;
  const frameDeltas = beforeSummary ? {
    p50DeltaMs: Number((frameEvidence.meanWebglP50 - beforeSummary.frameEvidence.meanWebglP50).toFixed(4)),
    p50DeltaPct: Number(((frameEvidence.meanWebglP50 - beforeSummary.frameEvidence.meanWebglP50) / Math.max(0.001, beforeSummary.frameEvidence.meanWebglP50) * 100).toFixed(3)),
    p95DeltaMs: Number((frameEvidence.meanWebglP95 - beforeSummary.frameEvidence.meanWebglP95).toFixed(4)),
    p95DeltaPct: Number(((frameEvidence.meanWebglP95 - beforeSummary.frameEvidence.meanWebglP95) / Math.max(0.001, beforeSummary.frameEvidence.meanWebglP95) * 100).toFixed(3)),
    byView: Object.fromEntries(results.filter((result) => result.targetKind !== "dusk-smoke").map((result) => {
      const beforeResult = beforeSummary.results?.find((candidate) => candidate.id === result.id);
      if (!beforeResult?.webglRender) return [result.id, null];
      const p50DeltaMs = Number((result.webglRender.p50 - beforeResult.webglRender.p50).toFixed(4));
      const p95DeltaMs = Number((result.webglRender.p95 - beforeResult.webglRender.p95).toFixed(4));
      const p50DeltaPct = Number((p50DeltaMs / Math.max(0.001, beforeResult.webglRender.p50) * 100).toFixed(3));
      const p95DeltaPct = Number((p95DeltaMs / Math.max(0.001, beforeResult.webglRender.p95) * 100).toFixed(3));
      return [result.id, {
        beforeP50: beforeResult.webglRender.p50,
        afterP50: result.webglRender.p50,
        beforeP95: beforeResult.webglRender.p95,
        afterP95: result.webglRender.p95,
        p50DeltaMs,
        p50DeltaPct,
        p95DeltaMs,
        p95DeltaPct,
        strictOneRunPass: p50DeltaMs <= 0.15 && p50DeltaPct <= 6 && p95DeltaMs <= 0.25 && p95DeltaPct <= 8,
      }];
    })),
    decision: "undecidable-single-sequential-before-after-order; values are evidence only, not a balanced repeated frame-cost proof",
  } : null;

  const targetCropKeys = Object.keys(metrics).filter((key) => key.includes("facade-glass-") && !key.endsWith(":frame") && !key.includes("dusk"));
  const glassPixelGates = comparison ? Object.fromEntries(targetCropKeys.map((key) => {
    const metric = comparison[key];
    const close = key.startsWith("facade-glass-close");
    const requiredBlueFall = close ? 0.18 : 0.12;
    return [key, {
      blueDominanceBefore: metric?.before?.blueDominanceMean ?? null,
      blueDominanceAfter: metric?.after?.blueDominanceMean ?? null,
      blueDominanceFallRatio: metric ? Number((1 - metric.blueDominanceRatio).toFixed(5)) : null,
      luminanceP5After: metric?.after?.luminanceP5 ?? null,
      luminanceP95After: metric?.after?.luminanceP95 ?? null,
      luminanceMeanRatio: metric?.luminanceMeanRatio ?? null,
      pass: Boolean(metric)
        && (1 - metric.blueDominanceRatio) >= requiredBlueFall
        && metric.after.luminanceP95 < 175
        && metric.luminanceMeanRatio <= 1.25
        && metric.after.luminanceP5 >= 8,
    }];
  })) : null;
  const controlKeys = Object.keys(metrics).filter((key) => key.endsWith(":frame") && !key.includes("encoded-target") && !key.includes("dusk"));
  const strictControlKeys = controlKeys.map((key) => key === "close-new-cabell-brick:frame" ? "close-new-cabell-brick:masonryOnly" : key);
  const controlGates = comparison ? Object.fromEntries(strictControlKeys.map((key) => {
    const limit = key.startsWith("east-covered-colonnade") ? 0.004 : 0.008;
    const frameKey = key.replace(":masonryOnly", ":frame");
    return [key, {
      shift01: comparison[key]?.meanRgbShift01 ?? null,
      limit,
      pass: (comparison[key]?.meanRgbShift01 ?? 1) <= limit,
      ...(key.endsWith(":masonryOnly") ? { positiveControlWholeFrameShift01: comparison[frameKey]?.meanRgbShift01 ?? null, note: "strict gate excludes intentionally owned authored window panes" } : {}),
    }];
  })) : null;
  const census = productionOpeningCensus("w44528648");
  const expectedCensus = { "shader-backing": 35, "applied-geometric": 7, "deep-geometric": 1, omitted: 2 };
  const gpuRenderers = [...new Set(results.map((result) => result.gpu).filter(Boolean))];
  const gates = {
    zeroErrors: consoleErrors.length === 0 && pageErrors.length === 0 && failedTextureLoads.length === 0,
    realGpu: gpuRenderers.length > 0 && gpuRenderers.every((renderer) => !/swiftshader|llvmpipe|software/i.test(renderer)),
    collisionTerrainPreflight: results.every((result) => !result.collisionViolation && result.terrainStable && result.positionExact),
    census: { counts: census.counts, expected: expectedCensus, hash: census.censusHash, pass: JSON.stringify(census.counts) === JSON.stringify(expectedCensus) && (!beforeSummary || census.censusHash === beforeSummary.census.censusHash) },
    rendererDeltas: rendererDeltas ? {
      ...rendererDeltas,
      measuredPass: rendererDeltas.calls === 0 && rendererDeltas.triangles === 0 && rendererDeltas.geometries === 0 && rendererDeltas.textures === 0 && rendererDeltas.programs === 0,
      pass: null,
    } : null,
    memoryDeltas: memoryDeltas ? {
      ...memoryDeltas,
      measuredPass: memoryDeltas.textureResourceCount === 0 && memoryDeltas.heapBytes < 65536,
      pass: null,
    } : null,
    frameCost: frameDeltas ? { ...frameDeltas, pass: null } : null,
    glassPixels: glassPixelGates,
    controls: controlGates,
  };
  gates.overall = gates.zeroErrors && gates.realGpu && gates.collisionTerrainPreflight && gates.census.pass
    && (gates.rendererDeltas?.pass ?? false) && (gates.memoryDeltas?.pass ?? false) && (gates.frameCost?.pass ?? false)
    && Object.values(gates.glassPixels ?? {}).every((gate) => gate.pass)
    && Object.values(gates.controls ?? {}).every((gate) => gate.pass);

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    commit: git(["rev-parse", "HEAD"], "unknown"),
    baseCommit: beforeSummary?.commit ?? git(["rev-parse", "origin/main"], "unknown"),
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    ok: beforeSummary ? gates.overall : gates.zeroErrors && gates.realGpu && gates.collisionTerrainPreflight && gates.census.pass,
    gates,
    totals: {
      views: results.length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      failedTextureLoads: failedTextureLoads.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      inexactPositions: results.filter((result) => !result.positionExact).length,
      renderer: rendererTotals,
      textureResourceCount: results[0]?.textureResources.length ?? 0,
    },
    frameEvidence,
    rendererDeltas,
    memoryDeltas,
    frameDeltas,
    census,
    viewList: views.map((view) => ({ id: view.id, camera: [view.x, view.z], target: [view.targetX, view.targetZ], crop: view.crop, glassCrops: view.glassCrops })),
    metrics,
    comparison,
    consoleErrors,
    pageErrors,
    failedTextureLoads,
    results,
  };
  await writeFile(path.join(outDir, "status.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, gates, totals: summary.totals, frameEvidence, rendererDeltas, memoryDeltas, frameDeltas, census }, null, 2));
} finally {
  if (browser) await browser.close();
  releaseLock();
}
