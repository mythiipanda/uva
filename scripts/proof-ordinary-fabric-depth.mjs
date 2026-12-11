import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile, unlink, rmdir } from "node:fs/promises";
import { readFileSync, unlinkSync, rmdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { ensureCCW, simplifyRing } from "../src/game/world/geo.ts";
import { resolveBuildingHeight } from "../src/game/world/massing.ts";
import * as ordinaryFabricDetails from "../src/game/world/architecture-details.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "ordinary-fabric-corrective-v3";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/ordinary-fabric-depth/proof";
const phase = process.argv[4] ?? (outDir.includes("after") ? "after" : outDir.includes("before") ? "before" : "unlabeled");
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const frontage = createFrontageIndex(world);

function productionSimpleRing(building) {
  const ring = ensureCCW(building.footprint);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]); maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]); maxZ = Math.max(maxZ, point[1]);
  }
  const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
  return simplifyRing(ring, Math.min(0.5, Math.max(0.15, halfWidth * 0.04)));
}

const fabricStats = {
  eligibleActive: 0,
  punchedMasonry: 0,
  storefront: 0,
  openings: 0,
  punchedOpenings: 0,
  entranceOpenings: 0,
  storefrontOpenings: 0,
  wallTriangles: 0,
  wallTriangleDelta: 0,
  openingSolidTriangles: 0,
  openingGlazingTriangles: 0,
  frameTriangles: 0,
  addedTriangles: 0,
  maxAddedTrianglesPerBuilding: 0,
  sampledActiveIds: [],
};
for (const building of world.buildings) {
  const ring = productionSimpleRing(building);
  const height = resolveBuildingHeight(building);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  const plan = edgeIndex === undefined ? null : ordinaryFabricDetails.planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
  if (!plan) continue;
  fabricStats.eligibleActive += 1;
  if (plan.mode === "storefront") fabricStats.storefront += 1;
  else fabricStats.punchedMasonry += 1;
  fabricStats.openings += plan.openings.length;
  fabricStats.punchedOpenings += plan.openings.filter((opening) => opening.kind === "punched").length;
  fabricStats.entranceOpenings += plan.openings.filter((opening) => opening.kind === "entrance").length;
  fabricStats.storefrontOpenings += plan.openings.filter((opening) => opening.kind === "storefront").length;
  fabricStats.wallTriangles += plan.wallTriangles;
  fabricStats.wallTriangleDelta += plan.wallTriangleDelta;
  fabricStats.openingSolidTriangles += plan.openingSolidTriangles;
  fabricStats.openingGlazingTriangles += plan.openingGlazingTriangles;
  fabricStats.frameTriangles += plan.frameTriangles;
  fabricStats.addedTriangles += plan.addedTriangles;
  fabricStats.maxAddedTrianglesPerBuilding = Math.max(fabricStats.maxAddedTrianglesPerBuilding, plan.addedTriangles);
  if (fabricStats.sampledActiveIds.length < 12) fabricStats.sampledActiveIds.push(building.id);
}

const views = [
  { id: "w44528648-close-selective-reveal", purpose: "close oblique manual terrace-range selective-depth exemplar: the deep entrance reveal should read as continuous recessed masonry construction rather than a flat dark hole", x: 23, z: 222, targetX: 25.84, targetZ: 229.43 },
  { id: "w377820721-close-punched-reveal", purpose: "close oblique exact-owner small-house ground-floor punched window: the shallow masonry reveal should read as a continuous recessed surface at walking scale without a painted outline", x: -572.5, z: 1057.5, targetX: -571.7, targetZ: 1064.63 },
  { id: "central-academic-backdrop", purpose: "central academic backdrop: ordinary classical masonry should retain the punched-window rhythm while gaining recessed sash depth, headers/sills, floor courses, and roofline construction", x: 49.4, z: 118, targetX: 66.6, targetZ: 133.7 },
  { id: "madison-perimeter-residential", purpose: "Madison Bowl/perimeter residential context: background brick fabric should retain measured massing and opening rhythm while reading as constructed masonry at walking scale", x: 42, z: -121.4, targetX: 57.7, targetZ: -138.6 },
  { id: "corner-wertland-fabric", purpose: "Corner/Wertland fabric: domestic punched openings, entry thresholds/steps, narrow-lot rhythm, and masonry reveals rather than flat wall decals", x: 331.6, z: 92.9, targetX: 345.7, targetZ: 74.1 },
  { id: "mccormick-ohill-edge", purpose: "McCormick/O-Hill edge: connected residential streetwall with true sash depth, entries, water tables, roof edges, and preserved punched-window cadence", x: -677.1, z: 42.5, targetX: -693, targetZ: 59.6 },
  { id: "scott-athletics-backdrop", purpose: "Scott/athletics backdrop: perimeter ordinary fabric remains rhythmic masonry construction with restrained depth rather than blank colored boxes", x: -782.8, z: -822.6, targetX: -803, targetZ: -810.7 },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function acquireBrowserLock() {
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(LOCK_OWNER, LANE_ID, "utf8");
      if (await readFile(LOCK_OWNER, "utf8") === LANE_ID) return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    await sleep(1200);
  }
}
async function releaseBrowserLock() {
  if (await readFile(LOCK_OWNER, "utf8").catch(() => null) !== LANE_ID) return;
  await unlink(LOCK_OWNER).catch(() => {});
  await rmdir(LOCK_DIR).catch(() => {});
}
function releaseBrowserLockSync() {
  try {
    if (readFileSync(LOCK_OWNER, "utf8") !== LANE_ID) return;
    unlinkSync(LOCK_OWNER);
    rmdirSync(LOCK_DIR);
  } catch {}
}
process.on("exit", releaseBrowserLockSync);

const yawToward = (fromX, fromZ, toX, toZ) => Math.atan2(-(toX - fromX), -(toZ - fromZ));
const round = (value, digits = 5) => Number(value.toFixed(digits));
const consoleErrors = [];
const pageErrors = [];
await acquireBrowserLock();
let browser;
const results = [];
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const discoveredLandmarks = world.landmarks.map((landmark) => landmark.id);
  await page.addInitScript((landmarkIds) => {
    globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
  }, discoveredLandmarks);
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  captureUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /enter the grounds/i }).first().click({ timeout: 60000 });
  await page.waitForFunction(() => typeof globalThis.__UVA_PERF__?.teleport === "function", undefined, { timeout: 90000 });
  await page.getByRole("button", { name: /^pause$/i }).first().click({ timeout: 60000 });
  await page.evaluate(() => {
    const gameCanvas = document.querySelector("main canvas");
    if (gameCanvas instanceof HTMLCanvasElement) gameCanvas.dataset.proofGameCanvas = "true";
    const style = document.createElement("style");
    style.id = "proof-clean-canvas";
    style.textContent = "body *{visibility:hidden!important} [data-proof-game-canvas='true']{visibility:visible!important}";
    document.head.appendChild(style);
    globalThis.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    globalThis.__UVA_PERF__?.resetPerfAttribution?.();
  });
  await page.waitForTimeout(2200);

  for (const [index, view] of views.entries()) {
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const raycastGroundY = collision.raycastDown(view.x, view.z, terrainY + 80);
    const groundY = raycastGroundY ?? terrainY;
    const roofDelta = raycastGroundY === null ? null : raycastGroundY - terrainY;
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
    const collisionViolation = raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits > 0 || capsuleHits > 0;
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      globalThis.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      globalThis.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1450);
    const screenshotName = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, screenshotName), timeout: 60000 });
    const state = await page.evaluate(() => {
      const samples = globalThis.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
      const stats = (values) => values.length ? {
        count: values.length,
        mean: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)),
        p50: Number(values[Math.min(values.length - 1, Math.floor(values.length * 0.5))].toFixed(4)),
        p95: Number(values[Math.min(values.length - 1, Math.floor(values.length * 0.95))].toFixed(4)),
      } : { count: 0, mean: null, p50: null, p95: null };
      const frames = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
      const webgl = samples.map((sample) => sample.phases?.["webgl-render"] ?? 0).filter((value) => value > 0).sort((a, b) => a - b);
      let gpu = null;
      try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
        const debug = gl?.getExtension("WEBGL_debug_renderer_info");
        gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) ?? null;
      } catch { gpu = null; }
      return {
        player: globalThis.__UVA_PERF__?.getPlayer() ?? null,
        renderer: globalThis.__UVA_PERF__?.getRendererInfo() ?? null,
        frame: stats(frames),
        webglRender: stats(webgl),
        gpu,
      };
    });
    const viewConsoleErrors = consoleErrors.slice(consoleStart);
    const viewPageErrors = pageErrors.slice(pageStart);
    results.push({
      id: view.id,
      purpose: view.purpose,
      ok: !collisionViolation && viewConsoleErrors.length === 0 && viewPageErrors.length === 0,
      screenshot: screenshotName,
      view: { x: view.x, z: view.z, yaw: round(yaw, 8), targetX: view.targetX, targetZ: view.targetZ, terrainY: round(terrainY), groundY: round(groundY) },
      collision: { violation: collisionViolation, roofDelta: roofDelta === null ? null : round(roofDelta), circleHits, capsuleHits },
      player: state.player,
      renderer: state.renderer,
      frame: state.frame,
      webglRender: state.webglRender,
      gpu: state.gpu,
      errors: { console: viewConsoleErrors, page: viewPageErrors },
    });
  }
  await browser.close();
} finally {
  await releaseBrowserLock();
}

const report = {
  schemaVersion: 3,
  lane: LANE_ID,
  phase,
  url,
  artifactDir: outDir,
  generatedAt: new Date().toISOString(),
  evidenceSeparation: {
    measured: "OSM building footprints/heights/frontage positions and existing curated cohort evidence are unchanged",
    derived: "selective-depth bay placement derives from architecture typology, bay pitch, floor pitch, and deterministic frontage selection",
    inference: "mullion pattern, shallow applied-reveal depth on secondary facades, and restrained masonry tonal response are authored visual inference, not new measured evidence",
  },
  fabricStats,
  frameEvidence: {
    gpuRenderers: [...new Set(results.map((view) => view.gpu).filter(Boolean))],
    meanFrameP50Ms: results.length ? Number((results.reduce((sum, view) => sum + (view.frame?.p50 ?? 0), 0) / results.length).toFixed(4)) : null,
    meanFrameP95Ms: results.length ? Number((results.reduce((sum, view) => sum + (view.frame?.p95 ?? 0), 0) / results.length).toFixed(4)) : null,
    meanWebglP50Ms: results.length ? Number((results.reduce((sum, view) => sum + (view.webglRender?.p50 ?? 0), 0) / results.length).toFixed(4)) : null,
    meanWebglP95Ms: results.length ? Number((results.reduce((sum, view) => sum + (view.webglRender?.p95 ?? 0), 0) / results.length).toFixed(4)) : null,
  },
  zeroConsoleErrors: consoleErrors.length === 0,
  zeroPageErrors: pageErrors.length === 0,
  zeroCollisionViolations: results.every((view) => !view.collision.violation),
  totals: {
    views: results.length,
    passedViews: results.filter((view) => view.ok).length,
    failedViews: results.filter((view) => !view.ok).length,
    collisionViolations: results.filter((view) => view.collision.violation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const reportPath = path.join(outDir, "ordinary-fabric-depth-proof.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  reportPath,
  zeroConsoleErrors: report.zeroConsoleErrors,
  zeroPageErrors: report.zeroPageErrors,
  zeroCollisionViolations: report.zeroCollisionViolations,
  totals: report.totals,
  frameEvidence: report.frameEvidence,
  fabricStats,
  views: results.map((view) => ({ id: view.id, screenshot: view.screenshot, calls: view.renderer?.calls, triangles: view.renderer?.triangles, collisionViolation: view.collision.violation })),
}, null, 2));
if (!report.zeroConsoleErrors || !report.zeroPageErrors || !report.zeroCollisionViolations) process.exitCode = 1;
