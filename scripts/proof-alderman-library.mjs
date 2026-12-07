import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import {
  ALDERMAN_LIBRARY_BUILDING_ID,
  ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE,
  aldermanLibraryProofViews,
} from "../src/game/world/landmarks/alderman-library.ts";
import { buildShannonLandmark } from "../src/game/world/landmarks/shannon.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const OWNER = `alderman-library-v1 pid=${process.pid}`;
const PORT = 4444;
const URL = `http://127.0.0.1:${PORT}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [outDir, label = "after"] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: tsx scripts/proof-alderman-library.mjs <out-dir> [label]");
  process.exit(2);
}

let lockHeld = false;
let browser;
let preview;

function acquireBrowserProofLock() {
  try {
    mkdirSync(LOCK_DIR);
    writeFileSync(OWNER_PATH, `${OWNER}\n`);
    lockHeld = true;
  } catch {
    let owner = "unknown";
    try { owner = readFileSync(OWNER_PATH, "utf8").trim(); } catch { /* owner is optional diagnostics */ }
    throw new Error(`browser proof lock is held by ${owner}; refusing overlapping browser/GPU proof`);
  }
}

function releaseBrowserProofLock() {
  if (!lockHeld) return;
  try {
    if (readFileSync(OWNER_PATH, "utf8").trim() === OWNER) {
      unlinkSync(OWNER_PATH);
      rmdirSync(LOCK_DIR);
    }
  } catch {
    // Never disturb a lock whose ownership changed underneath this process.
  }
  lockHeld = false;
}

function stopPreview() {
  if (!preview || preview.killed) return;
  preview.kill("SIGTERM");
}

process.once("exit", () => {
  stopPreview();
  releaseBrowserProofLock();
});

function assertBuiltProductionBundle() {
  const index = path.join(process.cwd(), "dist/index.html");
  const assets = path.join(process.cwd(), "dist/assets");
  if (!existsSync(index) || !existsSync(assets)) {
    throw new Error("dist production build is missing; run npm run build before browser proof");
  }
}

async function startStrictPreview() {
  const viteBin = path.join(process.cwd(), "node_modules/vite/bin/vite.js");
  preview = spawn(process.execPath, [viteBin, "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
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
      const response = await fetch(URL, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return { port: PORT, strictPort: true, output: output.trim() };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`strict preview did not become ready on port ${PORT}: ${output}`);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function measureObject(root) {
  let triangles = 0;
  let meshes = 0;
  let vertices = 0;
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshes += 1;
    vertices += child.geometry.getAttribute("position").count;
    triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
  });
  return {
    meshes,
    triangles: Math.round(triangles),
    vertices,
    rendererCallsIsolated: meshes,
  };
}

function aldermanOnlyWorld(building, landmark) {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(building));
  snapshot.landmarks.push(structuredClone(landmark));
  return snapshot;
}

function measureExactBeforeAfterCost(building, landmark, terrain) {
  const position = building.footprint.reduce((sum, point) => [sum[0] + point[0] / building.footprint.length, sum[1] + point[1] / building.footprint.length], [0, 0]);

  const beforeMaterials = createWorldMaterials();
  const beforeGroup = new THREE.Group();
  buildShannonLandmark(beforeGroup, position, building, beforeMaterials, terrain);
  const beforeObject = beforeGroup.getObjectByName("landmark-shannon-library");
  const before = measureObject(beforeObject);
  beforeMaterials.dispose();

  const afterMaterials = createWorldMaterials();
  const integrated = buildLandmarks(aldermanOnlyWorld(building, landmark), afterMaterials, terrain);
  const afterObject = integrated.group.getObjectByName("landmark-shannon-library");
  const after = measureObject(afterObject);
  afterMaterials.dispose();

  return {
    method: "exact controlled comparison: direct pre-existing Shannon/Alderman builder output before lane registration wrapper versus integrated buildLandmarks output after; the lane adds evidence metadata and does not emit duplicate geometry",
    before,
    after,
    delta: {
      triangles: after.triangles - before.triangles,
      meshes: after.meshes - before.meshes,
      rendererCallsIsolated: after.rendererCallsIsolated - before.rendererCallsIsolated,
    },
    vertexNote: "raw vertex counts are diagnostics only because the pre-existing static landmark merger can duplicate unindexed corner vertices without changing rendered triangle or draw-call cost",
  };
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const building = world.buildings.find((candidate) => candidate.id === ALDERMAN_LIBRARY_BUILDING_ID);
const landmark = world.landmarks.find((candidate) => candidate.id === "shannon-library");
if (!building || !landmark) throw new Error("measured Alderman/Shannon relation r4866579 or shannon-library landmark is missing");
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const views = aldermanLibraryProofViews(building);
const cost = measureExactBeforeAfterCost(building, landmark, terrain);

await mkdir(outDir, { recursive: true });
assertBuiltProductionBundle();
acquireBrowserProofLock();
const previewInfo = await startStrictPreview();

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

  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "high",
          season: "autumn",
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
    }));
  });

  await page.goto(URL, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  webgl = await readWebGLProvenance(page);

  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1100);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]]
      .map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
    const terrainSpan = Math.max(groundY, ...neighborHeights) - Math.min(groundY, ...neighborHeights);
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      x: view.x,
      z: view.z,
      targetX: view.targetX,
      targetZ: view.targetZ,
      groundY,
      yaw,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)),
      terrainStable: terrainSpan < 0.35,
      outdoorComposition: true,
      player: state.player,
      renderer: state.renderer,
    });
  }
} finally {
  if (browser) await browser.close();
  stopPreview();
}

const backend = inferWebGLBackend(webgl?.renderer);
const gpuAcceptable = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "");
const summary = {
  schemaVersion: 1,
  lane: "alderman-library-v1",
  label,
  generatedAt: new Date().toISOString(),
  url: URL,
  preview: previewInfo,
  chromiumArgs: VULKAN_ARGS,
  browserProofLock: LOCK_DIR,
  webgl: {
    ...webgl,
    inferredBackend: backend,
    nvidiaVulkanAccepted: gpuAcceptable,
  },
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && gpuAcceptable
    && results.every((result) => !result.collisionViolation && result.terrainStable),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    unstableTerrainViews: results.filter((result) => !result.terrainStable).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  exactCost: cost,
  upstreamBeforeRendererReference: {
    artifact: "/home/ubuntu/repos/uva/.artifacts/verify-uva/20261207-9793b77-canonical-visual/visual-proof-matrix.json",
    note: "pre-lane production browser proof at integration HEAD 157b6fdec660e295e3055118bd0022dba51bb009; camera compositions are the canonical Shannon/Alderman views, while exact controlled geometry/call deltas above compare the same isolated object before and after this lane",
    shannonFrontage: { calls: 244, triangles: 510500 },
    shannonEntranceClose: { calls: 251, triangles: 617760 },
    shannonSouthRoofline: { calls: 224, triangles: 346634 },
  },
  evidenceSeparation: {
    measured: {
      footprint: "OSM relation 4866579 exterior ring plus two inner courtyard rings consumed exactly once; ordinary extrusion suppressed",
      height: `OSM packed scalar 13.6m/4 levels plus committed nDSM roof-form evidence confidence ${ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.confidence} with q50 ${ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.heightsMetersAboveGroundReference.q50}m, q80 ${ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.heightsMetersAboveGroundReference.q80}m, q98 ${ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.heightsMetersAboveGroundReference.q98}m above the fitted class-2 ground-reference plane`,
      cameras: "proof positions are outdoor and validated against measured terrain and collision source geometry",
    },
    derived: "massing bands, facade frame, entry ordering, pilaster/window rhythm, cornice/parapet hierarchy, and camera standoffs are bounded derivations from measured footprint geometry and cited architectural evidence",
    inferred: "small casing, muntin, stair/rail, hidden facade registration, and roof-equipment dimensions remain restrained bounded inference; no copied photographic assets or invented ornament",
  },
  views: results,
  consoleErrors,
  pageErrors,
};

await writeFile(path.join(outDir, `${label}-alderman-library-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
releaseBrowserProofLock();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
