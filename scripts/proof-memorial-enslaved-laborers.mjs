import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "memorial-enslaved-laborers-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-memorial-enslaved-laborers.mjs <url> <out-dir> [label]");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(1000);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) throw new Error(`refusing to release browser proof lock owned by ${owner}`);
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

function activePerformanceMatrix() {
  const output = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
  return output.split("\n").filter((line) =>
    (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("proof-memorial-enslaved-laborers"),
  );
}

async function waitForPerformanceMatrix() {
  const started = Date.now();
  for (;;) {
    const active = activePerformanceMatrix();
    if (active.length === 0) return;
    if (Date.now() - started > 20 * 60 * 1000) {
      throw new Error(`parent performance matrix still active after waiting: ${active[0].trim()}`);
    }
    await sleep(5000);
  }
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function meshAndTriangleCost(object) {
  if (!object) return { meshes: 0, triangles: 0, triangleBudget: null };
  let meshes = 0;
  let triangles = 0;
  object.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles), triangleBudget: object.userData.triangleBudget ?? null };
}

function memorialCost(world, terrain) {
  const materials = createWorldMaterials();
  const memorial = world.landmarks.find((landmark) => landmark.id === "memorial-to-enslaved-laborers");
  const isolated = {
    ...world,
    buildings: [],
    lines: [],
    areas: [],
    points: [],
    landmarks: memorial ? [memorial] : [],
    names: [],
  };
  const result = buildLandmarks(isolated, materials, terrain);
  const object = result.group.getObjectByName("landmark-memorial-to-enslaved-laborers");
  const cost = meshAndTriangleCost(object);
  materials.dispose();
  return cost;
}

const centerX = 166.6053342915574;
const centerZ = 35.269722757752504;
const views = [
  {
    id: "approach-axis",
    note: "south path approach on the memorial threshold axis, framed to include the complete broken circular enclosure, tapered sweeping wall height, and immediate path relationship",
    x: centerX,
    z: centerZ + 25.0,
    targetX: centerX,
    targetZ: centerZ + 1.0,
    pitch: 0.024,
  },
  {
    id: "threshold-opening",
    note: "walking-scale position just outside the south opening, showing the open break, radial end-wall thickness, low water/timeline ring, and view into the circular gathering ground",
    x: centerX,
    z: centerZ + 17.2,
    targetX: centerX,
    targetZ: centerZ + 2.5,
    pitch: 0.012,
  },
  {
    id: "interior-contemplative-space",
    note: "inside the gathering circle looking north into the high concave memory wall, abstract non-textual memory marks, inner ring, ground plane, and enclosed walking-scale interior",
    x: centerX - 1.4,
    z: centerZ + 4.6,
    targetX: centerX + 0.5,
    targetZ: centerZ - 8.2,
    pitch: 0.02,
  },
  {
    id: "oblique-terrain-context",
    note: "southeast oblique outdoor context view for the convex textured Virginia Mist granite wall, sloped terrain contact, annular apron, broken-ring silhouette, and nearby Grounds landscape",
    x: centerX + 28.0,
    z: centerZ + 20.0,
    targetX: centerX - 1.0,
    targetZ: centerZ - 1.0,
    pitch: 0.025,
  },
];

await waitForPerformanceMatrix();
await acquireBrowserProofLock();
let browser;
let collision;
try {
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  await mkdir(outDir, { recursive: true });
  const cost = memorialCost(world, terrain);
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: ["memorial-to-enslaved-laborers"],
        foundMarks: [],
      },
    }));
  });
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      const startX = 800;
      const startY = 500;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        await page.mouse.move(startX, startY + (deltaPixels * step) / steps);
      }
      await page.mouse.up();
      await page.waitForTimeout(240);
    }
    currentPitch = targetPitch;
  }

  const results = [];
  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(view.pitch);
    await page.waitForTimeout(1000);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const raycastY = collision.raycastDown(view.x, view.z, groundY + 3);
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      artifactPath: path.resolve(outDir, filename),
      x: view.x,
      z: view.z,
      terrainY,
      groundY,
      raycastY,
      raycastDelta: raycastY === null ? null : raycastY - groundY,
      yaw,
      pitch: view.pitch,
      targetX: view.targetX,
      targetZ: view.targetZ,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player: state.player,
      renderer: state.renderer,
      quality: state.quality,
      proofCapture: state.proofCapture,
    });
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    outDir: path.resolve(outDir),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
    evidenceClassification: {
      measured: "memorial world position/terrain; architect-published 6,155 sf project area and approximately 80 ft broken-ring diameter; Virginia Mist granite material; concentric gathering ring/water table/memory wall elements",
      derived: "wall thickness, tapered sweeping height, opening width, and fixed proof views are derived from architect photographs, the published isometric diagram, and site-section proportions",
      inference: "abstract grooves, non-textual memory marks, exact opening angular width, and terrain-conforming construction are simplified inferences; no names, portrait artwork, or inscription content is reproduced",
    },
    memorialCost: cost,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
    },
    views: results,
    consoleErrors,
    pageErrors,
  };
  const reportPath = path.join(outDir, `${label}-memorial-enslaved-laborers-proof.json`);
  await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, reportPath, memorialCost: cost, totals: summary.totals, consoleErrors, pageErrors }, null, 2));
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (collision) collision.dispose();
  releaseBrowserProofLock();
}
