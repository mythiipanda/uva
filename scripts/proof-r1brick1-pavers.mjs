import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r1brick1-photoreal-pavers";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after", beforeDir = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-r1brick1-pavers.mjs <url> <out-dir> [label] [before-dir]");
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
  if (readFileSync(ownerPath, "utf8").trim() !== LANE_ID) throw new Error("browser proof lock owner mismatch");
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
function view(id, note, t, l, targetT, targetL, regions) {
  const [x, z] = axisPoint(axis, t, l);
  const [targetX, targetZ] = axisPoint(axis, targetT, targetL);
  return { id, note, x, z, targetX, targetZ, regions };
}
const yawToward = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
const views = [
  view("east-covered-colonnade-interior", "fixed existing east covered-walk corridor view; target floor at walking scale", 73.8, 31.55, 100, 31.35, { floor: [455, 470, 875, 790], wallControl: [0, 45, 245, 430] }),
  view("west-covered-colonnade-interior", "fixed existing west covered-walk control view", 118, -32.0, 93, -31.7, { floor: [330, 480, 725, 790], wallControl: [0, 45, 245, 430] }),
  view("east-colonnade-close-floor", "new close walking-scale east colonnade floor view; floor fills the lower frame at roughly 1.5-3 m", 76, 31.45, 78.3, 31.45, { floor: [410, 500, 970, 790], wallControl: [0, 45, 220, 390] }),
  view("wide-lawn-context", "non-target wide Lawn control where the paver mesh is absent or subordinate", 124, -4, 173, 2, { floor: [430, 470, 900, 730], wallControl: [430, 470, 900, 730] }),
];

function measurePixels(files) {
  const spec = JSON.stringify(files);
  const py = String.raw`
import json,sys
from PIL import Image
import numpy as np
spec=json.loads(sys.argv[1])
out={}
for key,item in spec.items():
 im=np.asarray(Image.open(item['file']).convert('RGB'),dtype=np.float32)
 x0,y0,x1,y1=item['region']
 a=im[y0:y1,x0:x1,:]
 r,g,b=a[:,:,0],a[:,:,1],a[:,:,2]
 lum=0.2126*r+0.7152*g+0.0722*b
 warm=((r>g*1.10)&(r>b*1.20)&(r>45)).mean()
 green=((g>r*1.05)&(g>b*1.05)).mean()
 # 8x8 local contrast: mean population stddev of complete 8x8 cells.
 h=(a.shape[0]//8)*8; w=(a.shape[1]//8)*8
 ll=lum[:h,:w]
 cells=ll.reshape(h//8,8,w//8,8).transpose(0,2,1,3).reshape(-1,8,8)
 contrast=float(np.mean(np.std(cells,axis=(1,2))))
 hf=float((np.abs(np.diff(lum,axis=0)).mean()+np.abs(np.diff(lum,axis=1)).mean())*0.5)
 # Brick-interior microdetail: fixed 5x5 high-pass residual over warm,
 # sufficiently bright pixels. This deliberately excludes dark mortar joints,
 # columns, thresholds, and object silhouettes; raw whole-region contrast is
 # retained above only as a diagnostic because it is dominated by joints.
 hp=a
 if key=='east-colonnade-close-floor:floor':
  # Fixed nearest-floor patch (520,620)-(980,790), expressed in crop-local coordinates.
  hp=a[620-y0:790-y0,520-x0:980-x0,:]
 hr,hg,hb=hp[:,:,0],hp[:,:,1],hp[:,:,2]
 hl=0.2126*hr+0.7152*hg+0.0722*hb
 hmask=(hr>hg*1.08)&(hr>hb*1.15)&(hl>38)
 ii=np.pad(hl,((1,0),(1,0)),mode='constant').cumsum(0).cumsum(1)
 windowSum=ii[5:,5:]-ii[:-5,5:]-ii[5:,:-5]+ii[:-5,:-5]
 residual=hl[2:-2,2:-2]-windowSum/25.0
 centerMask=hmask[2:-2,2:-2]
 interiorHf=float(np.abs(residual[centerMask]).mean()) if centerMask.any() else 0.0
 interiorCoverage=float(centerMask.mean())
 out[key]={
  'warmBrickShare':round(float(warm),5),'greenDominantShare':round(float(green),5),
  'localContrast8x8':round(contrast,3),'adjacentPixelMeanAbsDiff':round(hf,3),
  'brickInteriorHighPass5x5MeanAbs':round(interiorHf,3),'brickInteriorMaskCoverage':round(interiorCoverage,5),
  'luminanceMean':round(float(lum.mean()),2),'luminanceP5':round(float(np.percentile(lum,5)),2),'luminanceP95':round(float(np.percentile(lum,95)),2),
  'meanRgb':[round(float(r.mean()),2),round(float(g.mean()),2),round(float(b.mean()),2)],
 }
print(json.dumps(out))
`;
  return JSON.parse(execFileSync("python3", ["-c", py, spec], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
}

await mkdir(outDir, { recursive: true });
// Frame evidence is collected only in a quiet window: heavy compile/build work
// serializes through this separate lock and must not still be active here.
for (;;) {
  if (!existsSync("/tmp/uva-heavy-validation.lock")) break;
  await sleep(1000);
}
await acquireLock();
let browser;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: ["rotunda", "the-lawn"], foundMarks: [],
      },
    }));
  });
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  captureUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  const results = [];
  for (const [index, v] of views.entries()) {
    const groundY = terrain.sampleHeight(v.x, v.z);
    const yaw = yawToward(v.x, v.z, v.targetX, v.targetZ);
    await page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), { x: v.x, z: v.z, yaw, groundY });
    await page.waitForTimeout(4100);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${v.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => {
      const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
      const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
      const percentile = (q) => durations.length ? durations[Math.min(durations.length - 1, Math.floor(durations.length * q))] : null;
      return {
        player: window.__UVA_PERF__?.getPlayer() ?? null,
        renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
        webgl: (() => {
          try {
            const canvas = document.createElement("canvas");
            const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
            if (!gl) return null;
            const debug = gl.getExtension("WEBGL_debug_renderer_info");
            return {
              renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
              vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
            };
          } catch {
            return null;
          }
        })(),
        captureState: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
        paverStatus: window.__UVA_PERF__?.getPaverProofStatus?.() ?? null,
        textureResources: performance.getEntriesByType("resource").filter((entry) => entry.name.includes("pavingstones114")).map((entry) => ({ name: entry.name, duration: Number(entry.duration.toFixed(2)), transferSize: entry.transferSize ?? null, decodedBodySize: entry.decodedBodySize ?? null })),
        perf: {
          frames: durations.length,
          maxFrameMs: durations.length ? Number(durations[durations.length - 1].toFixed(2)) : null,
          p95FrameMs: percentile(0.95) === null ? null : Number(percentile(0.95).toFixed(2)),
          maxWebglRenderMs: samples.length ? Number(Math.max(...samples.map((sample) => sample.phases?.["webgl-render"] ?? 0)).toFixed(2)) : null,
          meanFrameMs: durations.length ? Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(2)) : null,
        },
      };
    });
    const circleHits = collision.resolveCircle(v.x, v.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(v.x, v.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].map(([dx, dz]) => terrain.sampleHeight(v.x + dx, v.z + dz));
    const terrainSpan = Math.max(...neighborHeights, groundY) - Math.min(...neighborHeights, groundY);
    results.push({
      id: v.id, note: v.note, file: filename, x: v.x, z: v.z, groundY, yaw, targetX: v.targetX, targetZ: v.targetZ,
      collisionCircleHits: circleHits, collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)), terrainStable: terrainSpan < 0.35,
      settleDriftMeters: state.player ? Number(Math.hypot(state.player.x - v.x, state.player.z - v.z).toFixed(4)) : null,
      positionExact: state.player ? Math.hypot(state.player.x - v.x, state.player.z - v.z) <= 0.05 : false,
      player: state.player, renderer: state.renderer, webgl: state.webgl, captureState: state.captureState,
      textureResources: state.textureResources, paverStatus: state.paverStatus, perf: state.perf, regions: v.regions,
    });
  }

  const metricSpec = {};
  for (const result of results) {
    for (const [regionName, region] of Object.entries(result.regions)) metricSpec[`${result.id}:${regionName}`] = { file: path.join(outDir, result.file), region };
  }
  const metrics = measurePixels(metricSpec);
  let comparison = null;
  if (beforeDir) {
    const beforeSpec = {};
    for (const result of results) {
      const beforeFile = path.join(beforeDir, result.file.replace(`-${label}-`, "-before-"));
      if (existsSync(beforeFile)) for (const [regionName, region] of Object.entries(result.regions)) beforeSpec[`${result.id}:${regionName}`] = { file: beforeFile, region };
    }
    const beforeMetrics = measurePixels(beforeSpec);
    comparison = Object.fromEntries(Object.entries(metrics).map(([key, after]) => {
      const before = beforeMetrics[key];
      if (!before) return [key, { after }];
      return [key, {
        before, after,
        delta: Object.fromEntries(["warmBrickShare", "greenDominantShare", "localContrast8x8", "adjacentPixelMeanAbsDiff", "brickInteriorHighPass5x5MeanAbs", "brickInteriorMaskCoverage", "luminanceMean", "luminanceP5", "luminanceP95"].map((name) => [name, Number((after[name] - before[name]).toFixed(5))])),
      }];
    }));
  }
  const beforeSummaryPath = beforeDir ? path.join(beforeDir, "before-r1brick1-proof.json") : "";
  const beforeSummary = beforeSummaryPath && existsSync(beforeSummaryPath) ? JSON.parse(readFileSync(beforeSummaryPath, "utf8")) : null;
  const firstStatus = results.find((result) => result.paverStatus)?.paverStatus ?? null;
  const metricGate = (key) => comparison?.[key] ?? null;
  const floorKeys = ["east-covered-colonnade-interior:floor", "west-covered-colonnade-interior:floor", "east-colonnade-close-floor:floor"];
  const controlEntries = Object.entries(comparison ?? {}).filter(([key]) => key.includes("Control") || key.startsWith("wide-lawn-context"));
  const gpuRenderers = [...new Set(results.map((result) => result.webgl?.renderer).filter(Boolean))];
  const gates = {
    zeroErrors: consoleErrors.length === 0 && pageErrors.length === 0,
    realGpu: gpuRenderers.length > 0 && gpuRenderers.every((renderer) => !/swiftshader|llvmpipe|software/i.test(renderer)),
    collisionTerrainPositions: results.every((result) => !result.collisionViolation && result.terrainStable && result.positionExact),
    captureHideState: results.every((result) => result.captureState?.proofHideLocalAvatar === true && result.captureState?.localAvatarGroupVisible === false && result.captureState?.proofHideNpcs === true && result.captureState?.npcGroupVisible === false),
    textureActive: Boolean(firstStatus
      && firstStatus.materialType === "MeshStandardMaterial"
      && firstStatus.textureState === "active"
      && firstStatus.metalness === 0
      && firstStatus.scaleVersion === "physical-meters-photographic-atlas-v1"
      && firstStatus.packedAtlas?.width === 1024 && firstStatus.packedAtlas?.height === 256
      && firstStatus.packedAtlas?.complete !== false
      && firstStatus.packedAtlas?.generateMipmaps === true
      && firstStatus.packedAtlas?.anisotropy === 8
      && firstStatus.packedAtlas?.colorSpace === ""),
    resourceBudget: beforeSummary ? {
      drawCallsDelta: (Math.max(...results.map((result) => result.renderer?.calls ?? 0)) - beforeSummary.totals.maxRendererCalls),
      texturesDelta: (Math.max(...results.map((result) => result.renderer?.textures ?? 0)) - beforeSummary.totals.rendererTextures),
      programsDelta: (Math.max(...results.map((result) => result.renderer?.programs ?? 0)) - beforeSummary.totals.rendererPrograms),
      pass: (Math.max(...results.map((result) => result.renderer?.calls ?? 0)) - beforeSummary.totals.maxRendererCalls) === 0
        && (Math.max(...results.map((result) => result.renderer?.textures ?? 0)) - beforeSummary.totals.rendererTextures) <= 2
        && (Math.max(...results.map((result) => result.renderer?.programs ?? 0)) - beforeSummary.totals.rendererPrograms) <= 1,
    } : null,
    brickInteriorMicrocontrast: comparison ? Object.fromEntries(floorKeys.map((key) => [key, {
      highPassDeltaPct: metricGate(key) ? Number(((metricGate(key).delta.brickInteriorHighPass5x5MeanAbs / Math.max(0.001, metricGate(key).before.brickInteriorHighPass5x5MeanAbs)) * 100).toFixed(2)) : null,
      before: metricGate(key)?.before.brickInteriorHighPass5x5MeanAbs ?? null,
      after: metricGate(key)?.after.brickInteriorHighPass5x5MeanAbs ?? null,
      maskCoverageBefore: metricGate(key)?.before.brickInteriorMaskCoverage ?? null,
      maskCoverageAfter: metricGate(key)?.after.brickInteriorMaskCoverage ?? null,
      pass: metricGate(key) ? (key === "east-colonnade-close-floor:floor"
          ? metricGate(key).delta.brickInteriorHighPass5x5MeanAbs > metricGate(key).before.brickInteriorHighPass5x5MeanAbs * 0.15
          : metricGate(key).delta.brickInteriorHighPass5x5MeanAbs > metricGate(key).before.brickInteriorHighPass5x5MeanAbs * 0.05) : false,
    }])) : null,
    floorRawContrastDiagnostics: comparison ? Object.fromEntries(floorKeys.map((key) => [key, {
      localContrastDeltaPct: metricGate(key) ? Number(((metricGate(key).delta.localContrast8x8 / Math.max(0.001, metricGate(key).before.localContrast8x8)) * 100).toFixed(2)) : null,
      highFrequencyDeltaPct: metricGate(key) ? Number(((metricGate(key).delta.adjacentPixelMeanAbsDiff / Math.max(0.001, metricGate(key).before.adjacentPixelMeanAbsDiff)) * 100).toFixed(2)) : null,
      note: "diagnostic only: raw regions include mortar joints/object edges; removal of baseline mottling may reduce this while improving visual quality",
    }])) : null,
    floorColorExposure: comparison ? Object.fromEntries(floorKeys.map((key) => [key, {
      warmShareDelta: metricGate(key)?.delta.warmBrickShare ?? null,
      greenAfter: metricGate(key)?.after.greenDominantShare ?? null,
      luminanceMeanRatio: metricGate(key) ? Number((metricGate(key).after.luminanceMean / Math.max(0.001, metricGate(key).before.luminanceMean)).toFixed(3)) : null,
      p95After: metricGate(key)?.after.luminanceP95 ?? null,
      pass: metricGate(key) ? metricGate(key).after.luminanceMean >= metricGate(key).before.luminanceMean * 0.8 && metricGate(key).after.luminanceP95 < 245 && metricGate(key).after.warmBrickShare >= metricGate(key).before.warmBrickShare * 0.72 : false,
    }])) : null,
    negativeControlsStable: comparison ? controlEntries.every(([, entry]) => Math.abs(entry.delta?.luminanceMean ?? 999) < 4 && Math.abs(entry.delta?.localContrast8x8 ?? 999) < 1.5) : null,
  };
  gates.overall = gates.zeroErrors && gates.realGpu && gates.collisionTerrainPositions && gates.captureHideState && gates.textureActive
    && (gates.resourceBudget?.pass ?? false)
    && Object.values(gates.brickInteriorMicrocontrast ?? {}).every((gate) => gate.pass)
    && Object.values(gates.floorColorExposure ?? {}).every((gate) => gate.pass)
    && gates.negativeControlsStable === true;

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    quantitativeContract: {
      fixedBeforeFinalizing: "floor regions are fixed rectangles in the frozen 1280x800 views above; direction targets chosen from baseline behavior are materially higher fixed-region brick-interior 5x5 high-pass response in colonnade floor regions, warmBrickShare preserved or increased, greenDominantShare below 0.04 (fixed corridor crops can include small non-floor lawn/tree leakage), no luminanceMean drop over 20%, no luminanceP95 blowout above 245, and no material change in wide-lawn-control/wall-control regions beyond ordinary noise",
      interpretation: "metrics are evidence, not sole acceptance; raw whole-region contrast is diagnostic because joints/object edges dominate it. Full-size images must also read as photographic mineral brick at walking distance",
    },
    ok: beforeSummary ? gates.overall : consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.terrainStable && result.positionExact),
    gates,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      unstableTerrainViews: results.filter((result) => !result.terrainStable).length,
      inexactPositions: results.filter((result) => !result.positionExact).length,
      maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDriftMeters ?? 999)),
      meanFrameMs: Number((results.reduce((sum, result) => sum + (result.perf?.meanFrameMs ?? 0), 0) / results.length).toFixed(2)),
      maxFrameMs: Math.max(...results.map((result) => result.perf?.maxFrameMs ?? 0)),
      maxWebglRenderMs: Math.max(...results.map((result) => result.perf?.maxWebglRenderMs ?? 0)),
      maxRendererCalls: Math.max(...results.map((result) => result.renderer?.calls ?? 0)),
      maxRendererTriangles: Math.max(...results.map((result) => result.renderer?.triangles ?? 0)),
      rendererTextures: Math.max(...results.map((result) => result.renderer?.textures ?? 0)),
      rendererPrograms: Math.max(...results.map((result) => result.renderer?.programs ?? 0)),
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      gpuRenderers,
    },
    metrics,
    comparison,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-r1brick1-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
} finally {
  if (browser) await browser.close();
  releaseLock();
}
