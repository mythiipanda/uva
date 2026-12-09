import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { collectMeasuredStairRuns, gradeTerrainForMeasuredStairs } from "../src/game/world/steps.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const OWNER = "stairgeo4-visual-construction";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [outDir, label = "after", portText = "4462"] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: tsx scripts/proof-stairgeo4-visual-construction.mjs <out-dir> [label] [port]");
  process.exit(2);
}
const port = Number(portText);
const existingUrl = process.env.UVA_EXISTING_PREVIEW_URL;
const url = existingUrl ?? `http://127.0.0.1:${port}`;

// Exact lane-required fixed proof positions: camera x/z -> target x/z.
const views = [
  { id: "east-connector-view", x: -98.9, z: 325.5, targetX: -116.4, targetZ: 332.1 },
  { id: "east-switchback-side-construction", x: -108.8, z: 336.5, targetX: -109.2, targetZ: 330.6 },
  { id: "mae-south-switchback-low", x: -676.8, z: 300.6, targetX: -667.8, targetZ: 305.6 },
  { id: "mae-south-upper-landing", x: -665.3, z: 296.8, targetX: -667.1, targetZ: 305.9 },
  { id: "mae-service-yard-switchback-west", x: -693.3, z: 360.4, targetX: -689, targetZ: 364.3 },
  { id: "mae-service-yard-east-return", x: -675.5, z: 366.2, targetX: -689, targetZ: 364.3 },
];

let lockHeld = false;
let browser;
let preview;
function acquireLock() {
  try {
    mkdirSync(LOCK_DIR);
    writeFileSync(OWNER_PATH, `${OWNER}\n`);
    lockHeld = true;
  } catch {
    let owner = "unknown";
    try { owner = readFileSync(OWNER_PATH, "utf8").trim(); } catch { }
    throw new Error(`browser proof lock is held by ${owner}; refusing overlapping browser/GPU proof`);
  }
}
function releaseLock() {
  if (!lockHeld) return;
  try {
    if (readFileSync(OWNER_PATH, "utf8").trim() === OWNER) {
      unlinkSync(OWNER_PATH);
      rmdirSync(LOCK_DIR);
    }
  } catch { }
  lockHeld = false;
}
function stopPreview() {
  if (preview && !preview.killed) preview.kill("SIGTERM");
}
process.once("exit", () => {
  stopPreview();
  releaseLock();
});
function assertBuild() {
  if (!existsSync(path.join(process.cwd(), "dist/index.html")) || !existsSync(path.join(process.cwd(), "dist/assets"))) {
    throw new Error("dist production build is missing; run npm run build before browser proof");
  }
}
async function startPreview() {
  const viteBin = path.join(process.cwd(), "node_modules/vite/bin/vite.js");
  preview = spawn(process.execPath, [viteBin, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  preview.stdout.on("data", (chunk) => { output += chunk.toString(); });
  preview.stderr.on("data", (chunk) => { output += chunk.toString(); });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (preview.exitCode !== null) throw new Error(`strict preview exited before readiness: ${output}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return { port, strictPort: true, output: output.trim() };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`strict preview did not become ready on port ${port}: ${output}`);
}
function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}
function timingSummary(values) {
  if (values.length === 0) return { samples: 0, meanMs: null, p95Ms: null, maxMs: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: values.length,
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)),
    p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)].toFixed(4)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(4)),
  };
}

const sourceWorld = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const world = gradeTerrainForMeasuredStairs(sourceWorld);
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const measuredStairs = collectMeasuredStairRuns(world, terrain);
await mkdir(outDir, { recursive: true });
assertBuild();
acquireLock();
const previewInfo = existingUrl ? { port, strictPort: true, existingUrl, output: "using caller-provided strict-port production preview" } : await startPreview();

const consoleErrors = [];
const pageErrors = [];
const results = [];
let webgl = null;
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  // Browser-proof-only camera hook adaptation: rewrite the served production
  // chunk in memory solely to expose existing kinematic camera pitch through
  // the fixed-view teleport hook. Production source and dist artifacts are
  // unchanged; pedestrians are controlled by the production uvaProofHideNpcs
  // query flag rather than an ad-hoc NPC patch.
  await page.route("**/assets/GameEngine-*.js", async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    // Players can already pitch the production camera; this proof-only chunk
    // patch merely exposes that existing kinematic pitch through the fixed-view
    // teleport hook so evidence does not depend on nondeterministic mouse input.
    const controllerTeleport = "function g(e,i,a=n.yaw,o){n.x=e,n.z=i,n.yaw=a,";
    const engineTeleport = "teleport(e,t,n,r){r===void 0?this.controller?.teleport(e,t,n):this.controller?.teleport(e,t,n,r)}";
    const perfTeleport = "teleport:(e,t,n,r)=>(this.teleport(e,t,n,r),!0)";
    if (!body.includes(controllerTeleport) || !body.includes(engineTeleport) || !body.includes(perfTeleport)) {
      throw new Error("production chunk teleport/pitch proof pattern was not found");
    }
    body = body.replace(controllerTeleport, "function g(e,i,a=n.yaw,o,u){n.x=e,n.z=i,n.yaw=a,n.pitch=u??n.pitch,");
    body = body.replace(engineTeleport, "teleport(e,t,n,r,i){r===void 0?this.controller?.teleport(e,t,n):this.controller?.teleport(e,t,n,r,i)}");
    body = body.replace(perfTeleport, "teleport:(e,t,n,r,i)=>(this.teleport(e,t,n,r,i),!0)");
    await route.fulfill({ response, body });
  });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((landmarkIds) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, world.landmarks.map((landmark) => landmark.id));

  await page.goto(`${url}/?uvaProofHideLocalAvatar=1&uvaProofHideNpcs=1`, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  webgl = await readWebGLProvenance(page);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 900, userTiming: false });
  });

  // The fixed proof views specify camera/target XY truth but do not encode a
  // pitch. Aim honestly at the target's actual walking support instead of
  // leaving the camera horizontal and letting a foreground wall decide the
  // evidence. The proof-only served chunk exposes the same kinematic pitch the player
  // camera already owns; coordinates/targets themselves are never moved.
  let currentPitch = 0;
  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = collision.raycastDown(view.x, view.z, Math.max(0, terrainY + 2.5)) ?? terrainY;
    const targetTerrainY = terrain.sampleHeight(view.targetX, view.targetZ);
    const targetGroundY = collision.raycastDown(view.targetX, view.targetZ, targetTerrainY + 2.5) ?? targetTerrainY;
    const horizontalDistance = Math.max(0.001, Math.hypot(view.targetX - view.x, view.targetZ - view.z));
    const desiredPitch = Math.max(-1.1, Math.min(1.1, Math.atan2((targetGroundY + 0.72) - (groundY + 1.55), horizontalDistance)));
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY, pitch }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY, pitch);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw, groundY, pitch: desiredPitch });
    currentPitch = desiredPitch;
    await page.waitForTimeout(1100);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000, fullPage: false });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      perfSamples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.36, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.36, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const player = state.player;
    const settleDrift = player ? Math.hypot(player.x - view.x, player.z - view.z, player.y - groundY) : Infinity;
    results.push({
      ...view,
      file: filename,
      groundY,
      terrainY,
      yaw,
      pitch: currentPitch,
      targetGroundY,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      settleDriftMeters: Number(settleDrift.toFixed(5)),
      settleStable: settleDrift <= 0.05,
      player,
      renderer: state.renderer,
      proofCapture: state.proofCapture,
      frameTiming: timingSummary(state.perfSamples.map((sample) => sample.durationMs).filter((value) => Number.isFinite(value))),
      webglRenderTiming: timingSummary(state.perfSamples.map((sample) => sample.phases?.["webgl-render"]).filter((value) => Number.isFinite(value))),
    });
  }
} finally {
  if (browser) await browser.close();
  stopPreview();
}

function interiorCellSamples(cell) {
  // Deterministic positive-barycentric samples over the canonical convex quad:
  // every sample is strictly inside a tread/landing cell rather than merely on
  // its centerline probe or shared ownership edge.
  const samples = [];
  for (let triangle = 0; triangle < cell.points.length - 2; triangle += 1) {
    const a = cell.points[0];
    const b = cell.points[triangle + 1];
    const c = cell.points[triangle + 2];
    for (let i = 1; i <= 3; i += 1) {
      for (let j = 1; j <= 4 - i - 1; j += 1) {
        const k = 4 - i - j;
        if (k < 1) continue;
        samples.push([
          (a[0] * i + b[0] * j + c[0] * k) / 4,
          (a[1] * i + b[1] * j + c[1] * k) / 4,
        ]);
      }
    }
  }
  samples.push([cell.centerX, cell.centerZ]);
  return samples;
}

const stairProbes = [];
for (const lineId of ["w879956820", "w338430575", "w338428762"]) {
  const run = measuredStairs.byLineId.get(lineId);
  let maxError = 0;
  let terrainViolations = 0;
  let conformingHardscapeUpperBoundViolations = 0;
  let sampledPoints = 0;
  for (const cell of run?.supportCells ?? []) {
    for (const [sampleX, sampleZ] of interiorCellSamples(cell)) {
      sampledPoints += 1;
      const supportY = collision.raycastDown(sampleX, sampleZ, cell.topY + 0.75);
      if (supportY === null) maxError = Infinity;
      else maxError = Math.max(maxError, Math.abs(supportY - cell.topY));
      const terrainY = terrain.sampleHeight(sampleX, sampleZ);
      if (terrainY > cell.topY + 0.002) terrainViolations += 1;
      // The tallest terrain-conforming hardscape detail lift in the runtime is
      // PATH_SURFACE_JOINT_Y (0.09m); ordinary caps/ribbons are lower. This is
      // therefore a conservative full-cell protrusion bound, not a visual paint-
      // over assumption: even a worst-case conforming joint at this XY must stay
      // below the canonical walking plate.
      if (terrainY + 0.09 > cell.topY + 0.002) conformingHardscapeUpperBoundViolations += 1;
    }
  }
  stairProbes.push({
    lineId,
    present: Boolean(run),
    landingCount: run?.landings.length ?? 0,
    riserCounts: run?.partition?.riserCounts ?? null,
    supportCells: run?.supportCells.length ?? 0,
    sampledCellPoints: sampledPoints,
    maxSampledSupportErrorMeters: maxError,
    terrainSampledViolations: terrainViolations,
    conformingHardscapeUpperBoundViolations,
  });
}
const machineSupport = {
  stairProbes,
  supportEquality: stairProbes.every((probe) => probe.present && probe.maxSampledSupportErrorMeters <= 0.03),
  terrainClearance: stairProbes.every((probe) => probe.terrainSampledViolations === 0),
  conformingHardscapeClearance: stairProbes.every((probe) => probe.conformingHardscapeUpperBoundViolations === 0),
  exactLandingCounts: stairProbes.map((probe) => probe.landingCount).join(",") === "5,1,2",
  exactAllocations: JSON.stringify(stairProbes.map((probe) => probe.riserCounts)) === JSON.stringify([[1, 2, 1, 0, 12, 20], [0, 13], [1, 1, 1]]),
};

const backend = inferWebGLBackend(webgl?.renderer);
const gpuAcceptable = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "");
const summary = {
  schemaVersion: 1,
  lane: OWNER,
  label,
  generatedAt: new Date().toISOString(),
  url,
  preview: previewInfo,
  chromiumArgs: VULKAN_ARGS,
  browserProofLock: LOCK_DIR,
  deterministicContaminationControl: {
    avatar: "first-person reduced-motion proof save plus uvaProofHideLocalAvatar=1, with runtime proof capture state recorded",
    discoveryParticles: "proof-only v5 save pre-seeds every landmark id solely to suppress first-discovery particles; production progression unchanged",
    pedestrians: "production uvaProofHideNpcs=1 query flag; no ad-hoc NPC patch",
  },
  webgl: { ...webgl, inferredBackend: backend, nvidiaVulkanAccepted: gpuAcceptable },
  machineSupport,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && gpuAcceptable && machineSupport.supportEquality && machineSupport.terrainClearance && machineSupport.conformingHardscapeClearance && machineSupport.exactLandingCounts && machineSupport.exactAllocations && results.every((result) => !result.collisionViolation && result.settleStable && result.proofCapture?.proofHideLocalAvatar === true && result.proofCapture?.localAvatarGroupVisible === false && result.proofCapture?.proofHideNpcs === true && result.proofCapture?.npcGroupVisible === false),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settleViolations: results.filter((result) => !result.settleStable).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    proofCaptureViolations: results.filter((result) => result.proofCapture?.proofHideLocalAvatar !== true || result.proofCapture?.localAvatarGroupVisible !== false || result.proofCapture?.proofHideNpcs !== true || result.proofCapture?.npcGroupVisible !== false).length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-stairgeo4-visual-construction-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
releaseLock();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
