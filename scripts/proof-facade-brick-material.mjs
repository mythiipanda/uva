import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r1facade2-encoded-brick";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK = "/tmp/uva-heavy-validation.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after", beforeDir = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-facade-brick-material.mjs <url> <out-dir> [label] [before-dir]");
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
const yawToward = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
function exactView(id, note, x, z, targetX, targetZ, pitch, crop, targetKind) {
  return { id, note, x, z, targetX, targetZ, pitch, crop, targetKind };
}
const views = [
  exactView("facade-brick-close-encoded-target", "ordinary encoded brick terrace-range w44528648 at walking distance", 36, 190, 36, 200, 0, { x0: 0.23, y0: 0.12, x1: 0.58, y1: 0.72 }, "target"),
  exactView("facade-brick-oblique-encoded-target", "oblique ordinary encoded brick terrace-range w44528648", 46, 190, 45, 199, 0, { x0: 0.02, y0: 0.12, x1: 0.58, y1: 0.72 }, "target"),
  exactView("mid-cobb-commerce-brick", "mixed/decorated Commerce brick control", 29, 306, 38, 328, 0, { x0: 0.36, y0: 0.14, x1: 0.94, y1: 0.62 }, "control"),
  exactView("close-new-cabell-brick", "positive-authored New Cabell brick non-target control", -135, 370, -130.9, 360.1, 0, { x0: 0.16, y0: 0.12, x1: 0.88, y1: 0.82 }, "positive-control"),
  exactView("central-lawn-walking", "broad central Lawn walking control", -66.11435545133666, 156.07282529143617, -0.03876699246457678, 0.4448510271856776, 0, { x0: 0.08, y0: 0.24, x1: 0.92, y1: 0.96 }, "broad-control"),
  exactView("commerce-engineering-context", "broad Commerce/Engineering context control", -115, 215, -55, 285, 0, { x0: 0.07, y0: 0.12, x1: 0.93, y1: 0.74 }, "broad-control"),
  exactView("mccormick-close-facade", "existing McCormick close facade context control", -697, 28, -677, 24, 0, { x0: 0.03, y0: 0.14, x1: 0.98, y1: 0.7 }, "control"),
  exactView("distant-central-lawn-commerce", "distant/minification control toward Commerce", -66, 156, -55, 285, 0, { x0: 0.44, y0: 0.34, x1: 0.96, y1: 0.6 }, "distant-control"),
];

function percentile(sorted, q) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : null;
}
function measurePixels(files) {
  const spec = JSON.stringify(files);
  const py = String.raw`
import json,sys
from PIL import Image
import numpy as np
spec=json.loads(sys.argv[1]); out={}
for key,item in spec.items():
 im=np.asarray(Image.open(item['file']).convert('RGB'),dtype=np.float32)
 H,W=im.shape[:2]; r=item['region']
 x0=max(0,int(W*r['x0'])); x1=min(W,int(W*r['x1'])); y0=max(0,int(H*r['y0'])); y1=min(H,int(H*r['y1']))
 a=im[y0:y1,x0:x1,:]; rr,gg,bb=a[:,:,0],a[:,:,1],a[:,:,2]
 lum=.2126*rr+.7152*gg+.0722*bb
 warm=((rr>gg*1.10)&(rr>bb*1.20)&(rr>45)).mean()
 h=(a.shape[0]//5)*5; w=(a.shape[1]//5)*5; ll=lum[:h,:w]
 cells=ll.reshape(h//5,5,w//5,5).transpose(0,2,1,3).reshape(-1,5,5)
 means=cells.mean(axis=(1,2),keepdims=True); hp=float(np.mean(np.abs(cells-means)))
 adj=float((np.abs(np.diff(lum,axis=0)).mean()+np.abs(np.diff(lum,axis=1)).mean())*.5)
 out[key]={'meanRgb':[round(float(rr.mean()),4),round(float(gg.mean()),4),round(float(bb.mean()),4)],'luminanceMean':round(float(lum.mean()),4),'warmBrickShare':round(float(warm),5),'highPass5x5MeanAbs':round(hp,4),'adjacentPixelMeanAbsDiff':round(adj,4)}
print(json.dumps(out))
`;
  return JSON.parse(execFileSync("python3", ["-c", py, spec], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
}

await mkdir(outDir, { recursive: true });
while (existsSync(HEAVY_LOCK)) await sleep(1000);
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

  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  // Keep every fixed comparison view at level pitch. Teleport owns position/yaw
  // exactly; synthesizing pointer drags here would be input-implementation
  // dependent rather than a stable material proof control.


  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(2500);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
    await page.waitForTimeout(1350);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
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
        facadeBrickStatus: window.__UVA_PERF__?.getFacadeBrickProofStatus?.() ?? null,
        textureResources: performance.getEntriesByType("resource").filter((entry) => entry.name.includes("/assets/textures/facade/red-brick/")).map((entry) => ({ name: entry.name, duration: Number(entry.duration.toFixed(2)), transferSize: entry.transferSize ?? null, decodedBodySize: entry.decodedBodySize ?? null })),
        gpu,
        frame: stats(frames),
        webglRender: stats(webgl),
      };
    });
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
    const terrainSpan = Math.max(...neighborHeights, groundY) - Math.min(...neighborHeights, groundY);
    results.push({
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
      facadeBrickStatus: state.facadeBrickStatus,
      textureResources: state.textureResources,
      frame: state.frame,
      webglRender: state.webglRender,
    });
  }

  const metricSpec = {};
  for (const result of results) metricSpec[result.id] = { file: path.join(outDir, result.file), region: result.crop };
  const metrics = measurePixels(metricSpec);
  let comparison = null;
  let beforeSummary = null;
  if (beforeDir) {
    const beforeSpec = {};
    for (const result of results) {
      const beforeFile = path.join(beforeDir, result.file.replace(`-${label}-`, "-before-"));
      if (existsSync(beforeFile)) beforeSpec[result.id] = { file: beforeFile, region: result.crop };
    }
    const beforeMetrics = measurePixels(beforeSpec);
    comparison = Object.fromEntries(Object.entries(metrics).map(([key, after]) => {
      const before = beforeMetrics[key];
      if (!before) return [key, { after }];
      const meanShift = Math.max(...after.meanRgb.map((value, channel) => Math.abs(value - before.meanRgb[channel]) / 255));
      return [key, { before, after, meanRgbShift01: Number(meanShift.toFixed(6)), luminanceMeanDelta: Number((after.luminanceMean - before.luminanceMean).toFixed(4)), highPassDelta: Number((after.highPass5x5MeanAbs - before.highPass5x5MeanAbs).toFixed(4)) }];
    }));
    const summaryPath = path.join(beforeDir, "facade-brick-proof.json");
    if (existsSync(summaryPath)) beforeSummary = JSON.parse(readFileSync(summaryPath, "utf8"));
  }

  const firstStatus = results.find((result) => result.facadeBrickStatus)?.facadeBrickStatus ?? null;
  const gpuRenderers = [...new Set(results.map((result) => result.gpu).filter(Boolean))];
  const maxCalls = Math.max(...results.map((result) => result.renderer?.calls ?? 0));
  const maxTriangles = Math.max(...results.map((result) => result.renderer?.triangles ?? 0));
  const maxTextures = Math.max(...results.map((result) => result.renderer?.textures ?? 0));
  const maxPrograms = Math.max(...results.map((result) => result.renderer?.programs ?? 0));
  const resourceEntries = results[0]?.textureResources ?? [];
  const targetKeys = results.filter((result) => result.targetKind === "target").map((result) => result.id);
  const controlKeys = results.filter((result) => result.targetKind !== "target").map((result) => result.id);
  const resourceDeltas = beforeSummary ? {
    drawCalls: maxCalls - beforeSummary.totals.maxRendererCalls,
    triangles: maxTriangles - beforeSummary.totals.maxRendererTriangles,
    textures: maxTextures - beforeSummary.totals.maxRendererTextures,
    programs: maxPrograms - beforeSummary.totals.maxRendererPrograms,
  } : null;
  const frameComparison = beforeSummary ? {
    afterMeanWebglP50: Number((results.map((r) => r.webglRender.p50).filter((v) => v !== null).reduce((a, b) => a + b, 0) / Math.max(1, results.filter((r) => r.webglRender.p50 !== null).length)).toFixed(4)),
    beforeMeanWebglP50: beforeSummary.frameEvidence.meanWebglP50,
    afterMeanWebglP95: Number((results.map((r) => r.webglRender.p95).filter((v) => v !== null).reduce((a, b) => a + b, 0) / Math.max(1, results.filter((r) => r.webglRender.p95 !== null).length)).toFixed(4)),
    beforeMeanWebglP95: beforeSummary.frameEvidence.meanWebglP95,
  } : null;
  if (frameComparison) {
    frameComparison.p50DeltaMs = Number((frameComparison.afterMeanWebglP50 - frameComparison.beforeMeanWebglP50).toFixed(4));
    frameComparison.p50DeltaPct = Number(((frameComparison.p50DeltaMs / Math.max(0.001, frameComparison.beforeMeanWebglP50)) * 100).toFixed(2));
    frameComparison.p95DeltaMs = Number((frameComparison.afterMeanWebglP95 - frameComparison.beforeMeanWebglP95).toFixed(4));
    frameComparison.p95DeltaPct = Number(((frameComparison.p95DeltaMs / Math.max(0.001, frameComparison.beforeMeanWebglP95)) * 100).toFixed(2));
  }
  const gates = {
    zeroErrors: consoleErrors.length === 0 && pageErrors.length === 0,
    realGpu: gpuRenderers.length > 0 && gpuRenderers.every((renderer) => !/swiftshader|llvmpipe|software/i.test(renderer)),
    collisionSafeExactPositions: results.every((result) => !result.collisionViolation && result.terrainStable && result.positionExact),
    atlasActiveBeforeCapture: Boolean(firstStatus && firstStatus.status === "active" && firstStatus.texture?.width === 1024 && firstStatus.texture?.height === 256 && firstStatus.texture?.complete !== false && firstStatus.texture?.generateMipmaps === true && firstStatus.texture?.colorSpace === ""),
    oneFetchDecodeNoPop: Boolean(firstStatus && firstStatus.fetchStarts === 1 && firstStatus.decodeCompletions === 1 && firstStatus.timedOut === false && resourceEntries.length === 1),
    textureMemoryBudget: Boolean(firstStatus && firstStatus.gpuBytesIncludingMipmaps <= 1_500_000),
    resourceDeltas: resourceDeltas ? {
      ...resourceDeltas,
      pass: resourceDeltas.drawCalls === 0 && resourceDeltas.triangles === 0 && resourceDeltas.textures === 1 && resourceDeltas.programs <= 1,
    } : null,
    targetHueShift: comparison ? Object.fromEntries(targetKeys.map((key) => [key, { shift01: comparison[key]?.meanRgbShift01 ?? null, pass: (comparison[key]?.meanRgbShift01 ?? 1) < 0.018 }])) : null,
    nonTargetStable: comparison ? Object.fromEntries(controlKeys.map((key) => [key, { shift01: comparison[key]?.meanRgbShift01 ?? null, luminanceDelta: comparison[key]?.luminanceMeanDelta ?? null, pass: (comparison[key]?.meanRgbShift01 ?? 1) < 0.008 }])) : null,
    targetMicrocontrastIncreased: comparison ? Object.fromEntries(targetKeys.map((key) => [key, { highPassDelta: comparison[key]?.highPassDelta ?? null, pass: (comparison[key]?.highPassDelta ?? 0) > 0.05 }])) : null,
    frameCost: frameComparison ? {
      ...frameComparison,
      pass: frameComparison.p50DeltaMs <= 0.35 && frameComparison.p50DeltaPct <= 8 && frameComparison.p95DeltaMs <= 0.6 && frameComparison.p95DeltaPct <= 12,
    } : null,
  };
  gates.overall = gates.zeroErrors && gates.realGpu && gates.collisionSafeExactPositions && gates.atlasActiveBeforeCapture && gates.oneFetchDecodeNoPop && gates.textureMemoryBudget
    && (gates.resourceDeltas?.pass ?? false)
    && Object.values(gates.targetHueShift ?? {}).every((gate) => gate.pass)
    && Object.values(gates.nonTargetStable ?? {}).every((gate) => gate.pass)
    && Object.values(gates.targetMicrocontrastIncreased ?? {}).every((gate) => gate.pass)
    && (gates.frameCost?.pass ?? false);

  const meanP50 = Number((results.map((r) => r.webglRender.p50).filter((v) => v !== null).reduce((a, b) => a + b, 0) / Math.max(1, results.filter((r) => r.webglRender.p50 !== null).length)).toFixed(4));
  const meanP95 = Number((results.map((r) => r.webglRender.p95).filter((v) => v !== null).reduce((a, b) => a + b, 0) / Math.max(1, results.filter((r) => r.webglRender.p95 !== null).length)).toFixed(4));
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    ok: beforeSummary ? gates.overall : gates.zeroErrors && gates.realGpu && gates.collisionSafeExactPositions && gates.atlasActiveBeforeCapture && gates.oneFetchDecodeNoPop,
    gates,
    totals: {
      views: results.length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      inexactPositions: results.filter((result) => !result.positionExact).length,
      maxRendererCalls: maxCalls,
      maxRendererTriangles: maxTriangles,
      maxRendererTextures: maxTextures,
      maxRendererPrograms: maxPrograms,
    },
    frameEvidence: { meanWebglP50: meanP50, meanWebglP95: meanP95, note: "strict high quality fixed views; samples are drained after post-teleport settle; browser noise is disclosed rather than hidden" },
    facadeBrickStatus: firstStatus,
    textureResources: resourceEntries,
    metrics,
    comparison,
    consoleErrors,
    pageErrors,
    results,
  };
  await writeFile(path.join(outDir, "facade-brick-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, gates, totals: summary.totals, frameEvidence: summary.frameEvidence, facadeBrickStatus: firstStatus }, null, 2));
} finally {
  if (browser) await browser.close();
  releaseLock();
}
