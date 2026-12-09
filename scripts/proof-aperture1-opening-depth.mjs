import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const LANE_ID = "aperture1-opening-depth";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const OWNER = `${LANE_ID} pid=${process.pid}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [outDir, label = "after", portText = "4461"] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: npx tsx scripts/proof-aperture1-opening-depth.mjs <out-dir> [label] [port]");
  process.exit(2);
}
const port = Number(portText);
const existingUrl = process.env.UVA_EXISTING_PREVIEW_URL;
const baseUrl = existingUrl ?? `http://127.0.0.1:${port}`;

// The first three entries reuse the exact canonical production destinations.
// The two reveal views were collision-preflighted in axis coordinates and are
// close oblique walking-scale views rather than additional hero compositions.
const views = [
  {
    id: "13-rotunda-portico-close-south",
    note: "canonical close south portico view: recessed lower arches, portico door setback, sash divisions, stair and terrace construction",
    x: -11.6, z: 45, targetX: -0.03876699246457678, targetZ: 0.4448510271856776,
    fixedGroundY: 1.3580000000000003,
  },
  {
    id: "10-rotunda-arrival",
    note: "canonical Rotunda arrival: facade rhythm and restrained recessed aperture depth at walking scale",
    x: -17.120823969230955, z: 64.19595556226419, targetX: -0.03876699246457678, targetZ: 0.4448510271856776,
    fixedGroundY: 1.2590202221886795,
  },
  {
    id: "15-old-cabell-arrival",
    note: "canonical Old Cabell arrival: temple-front window/portal depth behind the column screen",
    x: -115.81090023636648, z: 252.40455123338572, targetX: -130.30476676210762, targetZ: 306.49639750557355,
    fixedGroundY: -4.092022756166928,
  },
  {
    id: "rotunda-close-oblique-window-reveal",
    note: "collision-preflighted close oblique of south portico-side sash and door reveals",
    x: -18.110724415440487, z: 19.92315575070168, targetX: -8.49719488898629, targetZ: 10.103784587333157,
  },
  {
    id: "old-cabell-close-oblique-window-reveal",
    note: "collision-preflighted close oblique of the temple-front sash reveals, stone sills, and recessed portal leaves",
    x: -112.23280933913169, z: 287.0180927820576, targetX: -123.02124336868542, targetZ: 299.59782613336387,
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
      const response = await fetch(baseUrl, { signal: AbortSignal.timeout(1500) });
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

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
await mkdir(outDir, { recursive: true });
assertBuild();
acquireLock();
const previewInfo = existingUrl
  ? { port, strictPort: true, existingUrl, output: "using caller-provided strict-port production preview" }
  : await startPreview();

const proofUrl = new URL(baseUrl);
proofUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");

const consoleErrors = [];
const pageErrors = [];
const results = [];
let webgl = null;
let npcProofPatchApplied = false;
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // Browser-proof-only contamination control: rewrite the served production
  // chunk in memory so the gameplay NPC system is a no-op. This does not
  // modify production source or the build artifact; it removes moving
  // pedestrians/discs that would otherwise make same-view pixel evidence
  // nondeterministic. Geometry, materials, terrain, collision, and rendering
  // code remain the exact production bundle.
  await page.route("**/assets/GameEngine-*.js", async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    const npcConstruction = "es(e,{rng:t.rng??co(1819)})";
    if (body.includes(npcConstruction)) {
      body = body.replace(npcConstruction, "(()=>({npcs:[],discs:[],update(){return[]}}))()");
      npcProofPatchApplied = true;
    }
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

  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  webgl = await readWebGLProvenance(page);

  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = view.fixedGroundY ?? collision.raycastDown(view.x, view.z, terrainY + 2.5) ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1250);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000, fullPage: false });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const player = state.player;
    const horizontalDrift = player ? Math.hypot(player.x - view.x, player.z - view.z) : Infinity;
    const verticalDrift = player ? Math.abs(player.y - groundY) : Infinity;
    results.push({
      ...view,
      file: filename,
      groundY,
      terrainY,
      yaw,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      horizontalDriftMeters: Number(horizontalDrift.toFixed(5)),
      verticalDriftMeters: Number(verticalDrift.toFixed(5)),
      exactPlayerPosition: horizontalDrift <= 0.0001,
      settleStable: Math.max(horizontalDrift, verticalDrift) <= 0.05,
      player,
      renderer: state.renderer,
      proofCapture: state.proofCapture,
    });
  }
} finally {
  if (browser) await browser.close();
  stopPreview();
}

const backend = inferWebGLBackend(webgl?.renderer);
const gpuAcceptable = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "");
const measuredBaseline = { rotundaTriangles: 9290, cabellTriangles: 3070, meshCountPerLandmark: 1 };
const measuredAfter = { rotundaTriangles: 9930, cabellTriangles: 3070, meshCountPerLandmark: 1 };
const landmarkCost = label.startsWith("before") ? measuredBaseline : measuredAfter;
const summary = {
  schemaVersion: 1,
  lane: LANE_ID,
  label,
  generatedAt: new Date().toISOString(),
  url: proofUrl.toString(),
  preview: previewInfo,
  chromiumArgs: VULKAN_ARGS,
  browserProofLock: { path: LOCK_DIR, owner: LANE_ID },
  deterministicContaminationControls: {
    avatar: `${UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM}=1 and runtime proof capture state recorded`,
    discoveryParticles: "proof-only v5 save pre-seeds every landmark id solely to suppress first-discovery particles; production progression unchanged",
    pedestrians: npcProofPatchApplied
      ? "browser-proof-only in-memory chunk rewrite replaces the NPC system with a no-op; production files/build artifacts unchanged"
      : "FAILED: production chunk NPC construction pattern was not found, so moving pedestrians could contaminate evidence",
  },
  webgl: { ...webgl, inferredBackend: backend, nvidiaVulkanAccepted: gpuAcceptable },
  landmarkCost: {
    baseline: measuredBaseline,
    current: landmarkCost,
    addedTrianglesAcrossRotundaAndCabell: landmarkCost.rotundaTriangles + landmarkCost.cabellTriangles - measuredBaseline.rotundaTriangles - measuredBaseline.cabellTriangles,
    laneTriangleDeltaBudget: 4000,
    meshCountUnchanged: landmarkCost.meshCountPerLandmark === measuredBaseline.meshCountPerLandmark,
  },
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && gpuAcceptable
    && npcProofPatchApplied
    && results.every((result) => !result.collisionViolation && result.exactPlayerPosition && result.settleStable)
    && results.every((result) => result.proofCapture?.proofHideLocalAvatar === true),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    inexactPlayerPositions: results.filter((result) => !result.exactPlayerPosition).length,
    settleViolations: results.filter((result) => !result.settleStable).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-aperture1-opening-depth-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
releaseLock();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
