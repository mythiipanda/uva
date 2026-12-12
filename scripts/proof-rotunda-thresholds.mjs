import { chromium } from "@playwright/test";
import * as THREE from "three";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildRotundaLandmark } from "../src/game/world/landmarks/rotunda.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r3rotunda1-rotunda-architecture";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-rotunda-thresholds.mjs <url> <out-dir> [label]");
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

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

// Fixed production acceptance views for the architectural-truth lane. They are
// intentionally player-position based rather than free-camera heroes: every
// capture proves an outdoor collision-free walking-scale composition while
// keeping the Rotunda order, drum openings, lower arcade, and dome skyline in
// the same before/after frame.
const views = [
  {
    id: "south-lawn-axis",
    note: "fixed south Lawn axis composition: hexastyle portico, front drum openings, broad stair/lower arcade, entablature, pediment clock, and shallow dome in one walking-scale elevation",
    x: 3,
    z: 60,
    targetX: 0,
    targetZ: 4,
  },
  {
    id: "close-portico-column",
    note: "fixed close portico/column walking view: column base-shaft-capital proportion, entablature shadow hierarchy, door/flanking window surrounds, and upper sash openings behind the colonnade",
    x: -18,
    z: 36,
    targetX: -4.4,
    targetZ: 12.8,
  },
  {
    id: "side-rear-circulation",
    note: "fixed west/rear circulation view: curved drum aperture rhythm, lower terrace wing/fanlights or passage arches, portico return depth, and rear massing relationship",
    x: -36,
    z: -18,
    targetX: -6,
    targetZ: -4,
  },
  {
    id: "dome-skyline",
    note: "fixed dome skyline view: shallow spherical-cap silhouette, horizontal metal-course reading, upper brick drum/cornice bands, crown skylight, and pediment overlap",
    x: 0,
    z: -48,
    targetX: 0,
    targetZ: 0,
  },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function measureRotundaCost() {
  const materials = createWorldMaterials();
  const group = new THREE.Group();
  buildRotundaLandmark(group, [0, 0], world, materials, terrain);
  const rotunda = group.getObjectByName("landmark-rotunda");
  let meshes = 0;
  let triangles = 0;
  rotunda?.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  materials.dispose();
  const measured = { meshes, triangles: Math.round(triangles) };
  return {
    current: measured,
    budgetTriangles: 10250,
    absoluteReviewCeilingTriangles: 11000,
    withinBudget: measured.triangles <= 10250,
    withinAbsoluteCeiling: measured.triangles <= 11000,
    comparisonNote: "current.triangles is measured by invoking the lane-owned Rotunda generator in this proof process; compare it with the exact test-measured baseline and compare per-view renderer.calls/triangles pairwise across the before/after production-browser JSON summaries",
  };
}

function summarizeFrames(samples) {
  const durations = samples.map((sample) => sample.durationMs).filter(Number.isFinite).sort((a, b) => a - b);
  const webgl = samples.map((sample) => sample.phases?.["webgl-render"]).filter(Number.isFinite).sort((a, b) => a - b);
  const summarize = (values) => values.length === 0 ? null : {
    count: values.length,
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
    p95Ms: Number(values[Math.min(values.length - 1, Math.floor(values.length * 0.95))].toFixed(3)),
    maxMs: Number(values[values.length - 1].toFixed(3)),
  };
  return { frame: summarize(durations), webglRender: summarize(webgl) };
}

await mkdir(outDir, { recursive: true });
await acquireBrowserProofLock();
let browser;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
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
        discoveredLandmarks: ["rotunda", "the-lawn", "old-cabell-hall"],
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
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution({ enabled: true, capacity: 240 });
    window.__UVA_PERF__?.setPerfAttributionEnabled(true);
  });

  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      window.__UVA_PERF__?.resetPerfAttribution();
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1300);
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    await page.waitForTimeout(250);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const player = state.player;
    const horizontalDrift = player ? Math.hypot(player.x - view.x, player.z - view.z) : Infinity;
    const verticalDrift = player ? Math.abs(player.y - groundY) : Infinity;
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      x: view.x,
      z: view.z,
      groundY,
      yaw,
      targetX: view.targetX,
      targetZ: view.targetZ,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player,
      horizontalDrift: Number(horizontalDrift.toFixed(5)),
      verticalDrift: Number(verticalDrift.toFixed(5)),
      settleDrift: Number(Math.max(horizontalDrift, verticalDrift).toFixed(5)),
      exactPlayerPosition: horizontalDrift <= 0.0001,
      settleWithinGate: Math.max(horizontalDrift, verticalDrift) <= 0.05,
      renderer: state.renderer,
      frameCost: summarizeFrames(samples),
    });
  }

  const rotundaCost = measureRotundaCost();
  const drawCallIncreased = results.some((result) => result.renderer?.calls > 0 && result.renderer.calls > 260);
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    ok: consoleErrors.length === 0
      && pageErrors.length === 0
      && results.every((result) => !result.collisionViolation && result.exactPlayerPosition && result.settleWithinGate)
      && rotundaCost.current.meshes === 1
      && rotundaCost.withinBudget,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      inexactPlayerPositions: results.filter((result) => !result.exactPlayerPosition).length,
      settleGateFailures: results.filter((result) => !result.settleWithinGate).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
    },
    evidenceSeparation: {
      measured: "renderer, collision, player-position, and frame-cost values are measured in the production browser; Rotunda mesh/triangle cost is measured exactly from the lane-owned generator in this proof process; lidar height/dome evidence remains the in-repo measured massing constraint",
      derived: "stair rise/run, terrace elevation, collision alignment, portico shaft height, dome springing/rise, and bounded aperture depth derive from the shared Lawn/HSR constants consumed by renderer and tests",
      photoBacked: "front upper sash openings, pedimented lower window/door heads, passage arches in the lower south terrace, horizontal dome courses, and the dark low crown skylight are restrained readings of the fixed full-size reference photograph inspected for this lane",
      inferred: "exact sash bar spacing, small pediment projection depths, passage width, dentil shadow depth, and dome-course tint strength are bounded walking-scale construction interpretations, not claimed carving-level or HABS-exact joinery",
    },
    rotundaCost,
    rendererDrawCallRegressionGuard: {
      note: "renderer.calls are recorded per fixed view for direct before/after comparison; the boolean only catches gross scene-level regressions and exact deltas should be compared across the paired summaries",
      drawCallIncreased,
    },
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-rotunda-thresholds-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
} finally {
  if (browser) await browser.close();
  releaseBrowserProofLock();
}
