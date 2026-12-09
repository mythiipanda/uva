import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { collectMeasuredStairRuns } from "../src/game/world/steps.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const OWNER = `nc9-cabell-close-architecture`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [outDir, label = "after", portText = "4454"] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: tsx scripts/proof-nc9-cabell-close-architecture.mjs <out-dir> [label] [port]");
  process.exit(2);
}
const port = Number(portText);
const existingUrl = process.env.UVA_EXISTING_PREVIEW_URL;
const url = existingUrl ?? `http://127.0.0.1:${port}`;

const views = [
  {
    id: "courtyard-walkway-overview",
    note: "fixed overview from the collision-free measured curved concrete walkway looking across the narrow court path, west stair, and U-shaped building contact",
    x: -128.0, z: 334.5, targetX: -155.0, targetZ: 317.0,
  },
  {
    id: "curved-walkway-eye-level",
    note: "walking-scale view west along the measured curved footway; finish must read as narrow pale concrete with restrained sawcuts rather than dark asphalt or a plaza plate",
    x: -136.1, z: 333.1, targetX: -159.4, targetZ: 316.2,
  },
  {
    id: "west-stair-close",
    note: "close fixed view from the measured lower stair contact looking up the open switchback flight toward the measured west open industrial stair, continuous stringers, and rails",
    x: -148.0, z: 326.0, targetX: -156.0, targetZ: 313.0,
  },
  {
    id: "west-barrier-construction-close",
    note: "additional close proof of the measured west barrier as thin dark segmented guardrail posts and rails attached to grade rather than a stone slab",
    x: -162.0, z: 320.0, targetX: -160.1, targetZ: 314.6,
  },
  {
    id: "east-connector-view",
    note: "fixed walking-scale view toward the measured east switchback stair connector and its lower walking-surface contact from the measured lower stair contact looking up the open switchback flight",
    x: -98.9, z: 325.5, targetX: -116.4, targetZ: 332.1,
  },
  {
    id: "north-connector-probe",
    note: "fixed probe on measured footway w879956818 covering the short upper connector, retained edge closure, and looking along the measured walking surface into the curved walkway junction",
    x: -141.5, z: 333.7, targetX: -136.1, targetZ: 333.1,
  },
  {
    id: "inner-court-built-composition",
    note: "collision-safe walking-scale composition on the measured curved path showing the continuous pale curve, layered planting, low stone edge, and glass stair-bay entrance together inside the lower court",
    x: -145.7, z: 329.0, targetX: -132.5, targetZ: 337.0,
  },
  {
    id: "planting-bed-mulch-close",
    note: "close walking-scale view from the measured curved walkway into the restrained mulch margin and continuous rounded evergreen mass; no triangular shrub sheets, isolated spikes, tents, or broad dark paper polygons are acceptable",
    x: -150.0, z: 326.1, targetX: -143.3, targetZ: 326.4,
  },
  {
    id: "paving-joint-close",
    note: "close walking-scale cast-concrete panel and recessed control-joint view across the lower court, checking warm mineral tone separation, restrained joints, edge hierarchy, and absence of coplanar striping or z-fighting",
    x: -128.5, z: 335.5, targetX: -151.0, targetZ: 324.0,
  },
  {
    id: "outer-south-slope-control",
    note: "outer south slope control showing the intervention remains inside the U-shaped court and does not spill onto the natural outer lawn slope",
    x: -143.0, z: 385.0, targetX: -143.0, targetZ: 348.0,
  },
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
    try { owner = readFileSync(OWNER_PATH, "utf8").trim(); } catch { /* diagnostics only */ }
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
  } catch { /* never disturb replacement ownership */ }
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

function candidateAssetProof() {
  const assetDir = path.join(process.cwd(), "dist/assets");
  const engineAsset = readdirSync(assetDir).find((name) => /^GameEngine-[^.]+\.js$/.test(name));
  if (!engineAsset) throw new Error("dist production build is missing its hashed GameEngine asset");
  const bytes = readFileSync(path.join(assetDir, engineAsset));
  return {
    engineAsset,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  };
}

async function verifyPreviewServesCandidate() {
  const proof = candidateAssetProof();
  const response = await fetch(`${url}/assets/${proof.engineAsset}`, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(`strict preview did not serve candidate ${proof.engineAsset}; refusing shared-port proof`);
  const served = Buffer.from(await response.arrayBuffer());
  const servedSha256 = createHash("sha256").update(served).digest("hex");
  if (servedSha256 !== proof.sha256 || served.length !== proof.bytes) {
    throw new Error(`strict preview asset hash mismatch for ${proof.engineAsset}; refusing shared-port proof`);
  }
  return proof;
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
  // A strict-port child can take a moment to report EADDRINUSE. Never treat an
  // early HTTP 200 as ownership evidence on this shared VM; first prove the
  // child survived that startup window, then verify a hashed candidate asset.
  await new Promise((resolve) => setTimeout(resolve, 700));
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (preview.exitCode !== null) throw new Error(`strict preview exited before readiness: ${output}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const candidate = await verifyPreviewServesCandidate();
        if (preview.exitCode !== null) throw new Error(`strict preview exited after readiness race: ${output}`);
        return { port, strictPort: true, output: output.trim(), candidateAsset: candidate };
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("refusing shared-port proof")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`strict preview did not become ready on port ${port}: ${output}`);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const measuredStairs = collectMeasuredStairRuns(world, terrain);
await mkdir(outDir, { recursive: true });
assertBuild();
acquireLock();
const previewInfo = existingUrl
  ? { port, strictPort: true, existingUrl, output: "using caller-provided strict-port production preview", candidateAsset: await verifyPreviewServesCandidate() }
  : await startPreview();

const consoleErrors = [];
const pageErrors = [];
const results = [];
let webgl = null;
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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

  await page.goto(url, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  webgl = await readWebGLProvenance(page);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 900, userTiming: false });
  });

  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = collision.raycastDown(view.x, view.z, terrainY + 2.5) ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1100);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000, fullPage: false });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      perfSamples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const player = state.player;
    const settleDrift = player ? Math.hypot(player.x - view.x, player.z - view.z, player.y - groundY) : Infinity;
    const frameDurations = state.perfSamples.map((sample) => sample.durationMs).filter((value) => Number.isFinite(value));
    const webglRenderDurations = state.perfSamples.map((sample) => sample.phases?.["webgl-render"]).filter((value) => Number.isFinite(value));
    const timingSummary = (values) => {
      if (values.length === 0) return { samples: 0, meanMs: null, p95Ms: null, maxMs: null };
      const sorted = [...values].sort((a, b) => a - b);
      const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
      return {
        samples: values.length,
        meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)),
        p95Ms: Number(sorted[p95Index].toFixed(4)),
        maxMs: Number(sorted[sorted.length - 1].toFixed(4)),
      };
    };
    results.push({
      ...view,
      file: filename,
      groundY,
      terrainY,
      walkingSurface: {
        collisionSupportY: groundY,
        terrainSupportY: terrainY,
        visibleConcreteLiftAboveTerrainMeters: view.id.includes("slope") ? 0 : 0.028,
        supportIsMeasuredStairTread: Math.abs(groundY - terrainY) > 0.01,
      },
      yaw,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      settleDriftMeters: Number(settleDrift.toFixed(5)),
      settleStable: settleDrift <= 0.05,
      player,
      renderer: state.renderer,
      frameTiming: timingSummary(frameDurations),
      webglRenderTiming: timingSummary(webglRenderDurations),
    });
  }
} finally {
  if (browser) await browser.close();
  stopPreview();
}

const walkwaySupportProbes = [
  [-140.8, 331.9, "w879956819/w879956821 junction"],
  [-136.1, 333.1, "w879956819 measured curve"],
  [-145.7, 329.0, "w879956821 measured curve"],
  [-141.5, 333.7, "w879956818 upper connector endpoint"],
  [-141.15, 332.8, "w879956818 connector midpoint"],
  [-158.0, 306.5, "w879956827 west upper footway connector"],
].map(([x, z, label]) => {
  const terrainY = terrain.sampleHeight(x, z);
  const supportY = collision.raycastDown(x, z, terrainY + 1.5);
  return {
    label,
    x,
    z,
    terrainY,
    collisionSupportY: supportY,
    visibleConcreteTopY: supportY === null ? null : supportY + 0.028,
    supportDeltaMeters: supportY === null ? null : Math.abs(supportY - terrainY),
    supportedByVisibleTerrainConformingConcrete: supportY !== null && Math.abs(supportY - terrainY) <= 0.001,
  };
});
const stairSupportProbes = [];
for (const lineId of ["w879956822", "w879956820"]) {
  const run = measuredStairs.byLineId.get(lineId);
  if (!run) {
    stairSupportProbes.push({ lineId, present: false, maxTreadSupportErrorMeters: null, treadsChecked: 0 });
    continue;
  }
  let maxError = 0;
  for (const tread of run.treads) {
    const supportY = collision.raycastDown(tread.centerX, tread.centerZ, tread.topY + 0.5);
    if (supportY === null) maxError = Infinity;
    else maxError = Math.max(maxError, Math.abs(supportY - tread.topY));
  }
  stairSupportProbes.push({
    lineId,
    present: true,
    stepCount: run.stepCount,
    semanticStepCount: run.semanticStepCount ?? null,
    riserHeightMeters: run.riserHeight,
    treadsChecked: run.treads.length,
    maxTreadSupportErrorMeters: maxError,
  });
}
const machineSupport = {
  walkwayProbes: walkwaySupportProbes,
  stairProbes: stairSupportProbes,
  walkwaySupported: walkwaySupportProbes.every((probe) => probe.supportedByVisibleTerrainConformingConcrete),
  stairTreadsSupported: stairSupportProbes.every((probe) => probe.present && probe.maxTreadSupportErrorMeters <= 0.001),
};

const backend = inferWebGLBackend(webgl?.renderer);
const gpuAcceptable = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "");
const summary = {
  schemaVersion: 1,
  lane: "nc9-cabell-close-architecture",
  label,
  generatedAt: new Date().toISOString(),
  url,
  preview: previewInfo,
  chromiumArgs: VULKAN_ARGS,
  browserProofLock: LOCK_DIR,
  proofOnlySaveControl: "v5 save pre-seeded with every landmark id solely to suppress first-discovery particles; production progression unchanged",
  webgl: { ...webgl, inferredBackend: backend, nvidiaVulkanAccepted: gpuAcceptable },
  machineSupport,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && gpuAcceptable && machineSupport.walkwaySupported && machineSupport.stairTreadsSupported && results.every((result) => !result.collisionViolation && result.settleStable),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settleViolations: results.filter((result) => !result.settleStable).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-nc9-cabell-close-architecture-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
releaseLock();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
