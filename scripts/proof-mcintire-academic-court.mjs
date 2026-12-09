import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";

const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER = "acadcourt1-aperture-depth";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
let lockHeld = false;

function acquireLock() {
  try {
    mkdirSync(LOCK_DIR);
    writeFileSync(path.join(LOCK_DIR, "owner"), `${OWNER}\n`);
    lockHeld = true;
  } catch {
    let owner = "unknown";
    try { owner = readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim(); } catch {}
    throw new Error(`browser proof lock is held by ${owner}; refusing overlapping browser/GPU proof`);
  }
}

function releaseLock() {
  if (!lockHeld) return;
  try {
    if (readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() === OWNER) {
      unlinkSync(path.join(LOCK_DIR, "owner"));
      rmdirSync(LOCK_DIR);
    }
  } catch {}
  lockHeld = false;
}
process.once("exit", releaseLock);

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-mcintire-academic-court.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "amphitheatre-bowl-toward-bryan-minor",
    note: "fixed outdoor bowl view toward the Bryan and Minor court edges; must show court-scale context rather than a blank wall",
    x: -190,
    z: 220,
    targetX: -232,
    targetZ: 246,
  },
  {
    id: "stage-edge-toward-cocke",
    note: "fixed outdoor stage-edge view toward Cocke Hall's raised basement, piano nobile, pilasters, entablature, and pedimented ends",
    x: -200,
    z: 238,
    targetX: -160,
    targetZ: 240,
  },
  {
    id: "close-bryan-arcade",
    note: "walking-scale close view of Bryan's white stoa/arcade and oversized square white-framed openings",
    x: -209,
    z: 254,
    targetX: -194,
    targetZ: 267,
  },
  {
    id: "south-lawn-court-edge-context",
    note: "South Lawn/court-edge context across the academic court toward Bryan, Cocke, Minor, and the existing amphitheatre",
    x: -182,
    z: 269,
    targetX: -235,
    targetZ: 245,
  },
  {
    id: "mcintire-arrival",
    note: "canonical McIntire arrival nonregression context across the amphitheatre approach",
    x: -212,
    z: 183,
    targetX: -214.3,
    targetZ: 241.08,
  },
];

const EXACT_MAIN_AUTHORED_COST = {
  bryan: 744,
  cocke: 510,
  minor: 345,
  combinedTriangles: 1599,
  combinedDrawCalls: 6,
};

const INTEGRATION_HEAD_BASELINE_RENDERER = {
  commit: "b41403b376951b765557f252aa547e6090dbd247",
  evidence: "same fixed proof views measured against the unmodified exact-main production build before this lane's aperture reconstruction",
  views: {
    "amphitheatre-bowl-toward-bryan-minor": { calls: 216, triangles: 530678, geometries: 401, textures: 7, programs: 29 },
    "stage-edge-toward-cocke": { calls: 223, triangles: 493595, geometries: 519, textures: 7, programs: 29 },
    "close-bryan-arcade": { calls: 225, triangles: 469715, geometries: 584, textures: 7, programs: 29 },
    "south-lawn-court-edge-context": { calls: 233, triangles: 540465, geometries: 669, textures: 7, programs: 29 },
    "mcintire-arrival": { calls: 221, triangles: 514413, geometries: 690, textures: 7, programs: 29 },
  },
};

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function measureObject(object) {
  let triangles = 0;
  let meshes = 0;
  object?.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshes += 1;
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return { triangles: Math.round(triangles), drawCallsIsolated: meshes };
}

function measureAuthoredCourtCost() {
  const materials = createWorldMaterials();
  const ids = ["w339366926", "w339366927", "w44528476"];
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => ids.includes(building.id))));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "mcintire-amphitheatre")));
  const result = buildLandmarks(snapshot, materials);
  const costs = {};
  for (const [key, buildingId] of Object.entries({ bryan: ids[0], cocke: ids[1], minor: ids[2] })) {
    const object = result.group.getObjectByName(`landmark-${key}-hall-court-edge`);
    costs[key] = { buildingId, after: measureObject(object) };
  }
  const consumed = [...result.consumedBuildingIds].filter((id) => ids.includes(id));
  materials.dispose();
  return {
    consumedScopedFootprints: consumed,
    isolatedAuthoredCost: costs,
    combinedAuthoredTriangles: Object.values(costs).reduce((sum, cost) => sum + cost.after.triangles, 0),
    combinedAuthoredDrawCalls: Object.values(costs).reduce((sum, cost) => sum + cost.after.drawCallsIsolated, 0),
  };
}

async function analyzePixels(page, screenshot) {
  return page.evaluate(async (pngBase64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const x0 = Math.floor(image.width * 0.14);
    const x1 = Math.ceil(image.width * 0.86);
    const y0 = Math.floor(image.height * 0.12);
    const y1 = Math.ceil(image.height * 0.86);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let samples = 0;
    let warmBrick = 0;
    let paleClassical = 0;
    let darkOpenings = 0;
    const lumValues = [];
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      lumValues.push(lum);
      samples += 1;
      if (r > 0.16 && r > g * 1.12 && g > b * 0.9 && lum < 0.72) warmBrick += 1;
      if (lum > 0.42 && chroma < 0.16) paleClassical += 1;
      if (lum < 0.18) darkOpenings += 1;
    }
    const mean = lumValues.reduce((sum, value) => sum + value, 0) / Math.max(1, lumValues.length);
    const variance = lumValues.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, lumValues.length);
    const metric = (value) => Number(value.toFixed(5));
    return {
      warmBrickShare: metric(warmBrick / samples),
      paleClassicalShare: metric(paleClassical / samples),
      darkOpeningShare: metric(darkOpenings / samples),
      luminanceStdDev: metric(Math.sqrt(variance)),
    };
  }, screenshot.toString("base64"));
}

await mkdir(outDir, { recursive: true });
acquireLock();
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((proofDiscoveredLandmarkIds) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: proofDiscoveredLandmarkIds,
        foundMarks: [],
      },
    }));
    // Proof captures construction, not first-discovery progression. Pre-seed
    // the legitimate v5 save so confetti/toast particles cannot contaminate
    // otherwise deterministic fixed-view evidence.
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks: proofDiscoveredLandmarkIds, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, world.landmarks.map((landmark) => landmark.id));
  const proofUrl = new URL(url);
  proofUrl.searchParams.set("uvaProofHideNpcs", "1");
  proofUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);

  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1000);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer?.() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const heights = [[0, 0], [0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
    const terrainSpan = Math.max(...heights) - Math.min(...heights);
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
      terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)),
      terrainStable: terrainSpan < 0.35,
      pixels: await analyzePixels(page, screenshot),
      player: state.player,
      renderer: state.renderer,
    });
  }

  const authoredCost = measureAuthoredCourtCost();
  const authoredCostComparison = {
    exactMainCommit: INTEGRATION_HEAD_BASELINE_RENDERER.commit,
    exactMain: EXACT_MAIN_AUTHORED_COST,
    deltaTriangles: {
      bryan: authoredCost.isolatedAuthoredCost.bryan.after.triangles - EXACT_MAIN_AUTHORED_COST.bryan,
      cocke: authoredCost.isolatedAuthoredCost.cocke.after.triangles - EXACT_MAIN_AUTHORED_COST.cocke,
      minor: authoredCost.isolatedAuthoredCost.minor.after.triangles - EXACT_MAIN_AUTHORED_COST.minor,
      combined: authoredCost.combinedAuthoredTriangles - EXACT_MAIN_AUTHORED_COST.combinedTriangles,
    },
    deltaCombinedDrawCalls: authoredCost.combinedAuthoredDrawCalls - EXACT_MAIN_AUTHORED_COST.combinedDrawCalls,
    caps: { bryan: 850, cocke: 800, minor: 600, combinedTriangles: 1800 },
  };
  const rendererComparison = results.map((result) => {
    const before = INTEGRATION_HEAD_BASELINE_RENDERER.views[result.id];
    const after = result.renderer;
    return {
      id: result.id,
      before,
      after,
      deltaCalls: after && before ? after.calls - before.calls : null,
      deltaTriangles: after && before ? after.triangles - before.triangles : null,
      deltaGeometries: after && before ? after.geometries - before.geometries : null,
    };
  });
  const summary = {
    schemaVersion: 1,
    lane: OWNER,
    label,
    generatedAt: new Date().toISOString(),
    url: proofUrl.toString(),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.terrainStable),
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      unstableTerrainViews: results.filter((result) => !result.terrainStable).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
    },
    evidenceSeparation: {
      measured: "OSM way footprints, committed Bryan/Cocke height rows, terrain/collision state, browser renderer counters, and isolated generated triangle counts are measured artifacts",
      derived: "court-facing edge selection, facade bay rhythm, pilaster/column spacing, monitor setback, and pediment proportions are derived from the measured footprints plus cited Commons image compositions",
      inferred: "individual sash/muntin dimensions, hidden rear elevations, connector seam widths, beveled precast annulus simplification, 120-140 mm aperture returns, and Minor Hall height decomposition are explicitly inference, not measured-fidelity claims",
    },
    authoredCost,
    authoredCostComparison,
    rendererCost: {
      baselineCommit: INTEGRATION_HEAD_BASELINE_RENDERER.commit,
      baselineEvidence: INTEGRATION_HEAD_BASELINE_RENDERER.evidence,
      comparison: rendererComparison,
      combinedDeltaCalls: rendererComparison.reduce((sum, comparison) => sum + (comparison.deltaCalls ?? 0), 0),
      combinedDeltaTriangles: rendererComparison.reduce((sum, comparison) => sum + (comparison.deltaTriangles ?? 0), 0),
      note: "renderer counters are measured per fixed proof view; isolated authored triangle/draw-call cost is reported separately in authoredCost",
    },
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-mcintire-academic-court-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
} finally {
  await browser.close();
  releaseLock();
}
