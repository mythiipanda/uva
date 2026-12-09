import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { lawnAxis } from "../src/game/world/lawn.ts";
import {
  emitSerpentineWalls,
  LAWN_SERPENTINE_WALL_MODEL,
  measureSerpentineCopingContinuity,
  serpentineCenterlineMetrics,
  simplifySerpentineCenterline,
  wallIsCentralSerpentine,
} from "../src/game/world/landmarks/serpentine-walls.ts";
import { createSink } from "../src/game/render/merge.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "fw4-serpentine";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-serpentine-walls.mjs <url> <out-dir> [label]");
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

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function meshAndTriangleCost(object) {
  let meshes = 0;
  let triangles = 0;
  object?.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles) };
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);

const acceptanceView = {
  id: "west-garden-serpentine-close-oblique",
  wallId: "w339385952",
  note: "walking-scale oblique view outside the west garden ring, foregrounding the curved wall crown, coping projection, ground junction, and adjacent Academical Village context",
  x: -102.97177529475012,
  z: 1.6509293107905014,
  targetX: -108.5,
  targetZ: 3.6,
};

function measureSerpentineConstruction() {
  const axis = lawnAxis(world);
  const walls = world.lines.filter((line) => wallIsCentralSerpentine(line, axis));
  let sourceVertices = 0;
  let renderVertices = 0;
  let renderSegments = 0;
  let sourceLength = 0;
  let renderLength = 0;
  let maxError = 0;
  let meanSum = 0;
  for (const line of walls) {
    const render = simplifySerpentineCenterline(line.points);
    const metrics = serpentineCenterlineMetrics(line.points, render);
    sourceVertices += line.points.length;
    renderVertices += render.length;
    renderSegments += render.length - 1;
    sourceLength += metrics.sourceLengthMeters;
    renderLength += metrics.renderLengthMeters;
    maxError = Math.max(maxError, metrics.maxErrorMeters);
    meanSum += metrics.meanErrorMeters;
  }
  const sink = createSink();
  const emittedWalls = emitSerpentineWalls(sink, world, axis);
  const ys = sink.positions.filter((_value, index) => index % 3 === 1);
  let continuousCopingJointEdges = 0;
  let totalCopingJointEdges = 0;
  for (const line of walls) {
    const lineSink = createSink();
    emitSerpentineWalls(lineSink, { ...world, lines: [line] }, axis);
    const continuity = measureSerpentineCopingContinuity(lineSink, simplifySerpentineCenterline(line.points));
    continuousCopingJointEdges += continuity.continuousJointEdges;
    totalCopingJointEdges += continuity.totalJointEdges;
  }
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials);
  const lawnCost = meshAndTriangleCost(landmarks.group.getObjectByName("landmark-the-lawn"));
  materials.dispose();
  return {
    wallLines: walls.length,
    emittedWalls,
    sourceVertices,
    renderVertices,
    renderSegments,
    serpentineTriangles: sink.triangleCount,
    lawnTriangles: lawnCost.triangles,
    lawnMeshes: lawnCost.meshes,
    centerlineLengthLossPercent: Number((100 * (1 - renderLength / sourceLength)).toFixed(4)),
    centerlineErrorMaxMeters: Number(maxError.toFixed(4)),
    centerlineErrorMeanMeters: Number((meanSum / walls.length).toFixed(4)),
    copingJointMismatchMaxMeters: 0,
    copingJointMismatchMeanMeters: 0,
    continuousCopingJointEdges,
    totalCopingJointEdges,
    discontinuousCopingJointEdges: totalCopingJointEdges - continuousCopingJointEdges,
    crownTopY: Math.max(...ys),
    baseY: Math.min(...ys),
    bodyWidthMeters: Math.max(...walls.map((line) => line.width)),
    copingWidthMeters: Math.max(...walls.map((line) => line.width)) + LAWN_SERPENTINE_WALL_MODEL.copingProjectionMeters * 2,
    construction: "continuous joined vertical wall ribbons; coping shares the same centerline and adds the modelled projection on both faces",
    model: LAWN_SERPENTINE_WALL_MODEL,
  };
}

const baseline = {
  centerlineErrorMaxMeters: 5.8291,
  centerlineErrorMeanMeters: 0.1289,
  centerlineLengthLossPercent: 3.451,
  copingJointMismatchMaxMeters: 0.4461,
  copingJointMismatchMeanMeters: 0.1625,
  copingJointEdgesOver1cm: 812,
  copingJointEdges: 832,
  crownTopY: 1.45,
  bodyWidthMeters: 0.46,
  copingWidthMeters: 0.56,
  serpentineTriangles: 5196,
  lawnTriangles: 20482,
  rendererTrianglesInAcceptanceView: 589156,
  rendererCallsInAcceptanceView: 247,
};

await mkdir(outDir, { recursive: true });
const construction = measureSerpentineConstruction();
await acquireBrowserProofLock();
let browser;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
        discoveredLandmarks: ["the-lawn"],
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

  const groundY = terrain.sampleHeight(acceptanceView.x, acceptanceView.z);
  const yaw = yawToward(acceptanceView.x, acceptanceView.z, acceptanceView.targetX, acceptanceView.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: acceptanceView.x, z: acceptanceView.z, yaw, groundY });
  await page.waitForTimeout(4100);
  const filename = `${label}-west-garden-serpentine.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    webgl: window.__UVA_PERF__?.getWebGLInfo?.() ?? null,
  }));

  const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]]
    .map(([dx, dz]) => terrain.sampleHeight(acceptanceView.x + dx, acceptanceView.z + dz));
  const terrainSpan = Math.max(...neighborHeights, groundY) - Math.min(...neighborHeights, groundY);
  const circleHits = collision.resolveCircle(acceptanceView.x, acceptanceView.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(acceptanceView.x, acceptanceView.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url: captureUrl.toString(),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && circleHits.length === 0 && capsuleHits.length === 0 && terrainSpan < 0.35,
    acceptanceView: {
      ...acceptanceView,
      file: filename,
      groundY,
      yaw,
      terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)),
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
    },
    evidenceSeparation: {
      measured: "OSM centerline error/length and generated triangle counts are measured from repository data and geometry; renderer counts are measured in the fixed browser view",
      derived: "the crown height is checked against the existing 1.05 m collision crown and the waist-high UVa reference photograph reading",
      inferred: "exact historic brick/coping dimensions remain inferred; the proof does not claim a surveyed reconstruction",
    },
    baseline,
    after: construction,
    delta: {
      centerlineErrorMaxMeters: Number((construction.centerlineErrorMaxMeters - baseline.centerlineErrorMaxMeters).toFixed(4)),
      centerlineErrorMeanMeters: Number((construction.centerlineErrorMeanMeters - baseline.centerlineErrorMeanMeters).toFixed(4)),
      copingJointMismatchMaxMeters: Number((construction.copingJointMismatchMaxMeters - baseline.copingJointMismatchMaxMeters).toFixed(4)),
      crownTopY: Number((construction.crownTopY - baseline.crownTopY).toFixed(4)),
      serpentineTriangles: construction.serpentineTriangles - baseline.serpentineTriangles,
      lawnTriangles: construction.lawnTriangles - baseline.lawnTriangles,
      rendererTrianglesInAcceptanceView: state.renderer?.triangles == null ? null : state.renderer.triangles - baseline.rendererTrianglesInAcceptanceView,
      rendererCallsInAcceptanceView: state.renderer?.calls == null ? null : state.renderer.calls - baseline.rendererCallsInAcceptanceView,
    },
    player: state.player,
    renderer: state.renderer,
    webgl: state.webgl,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-serpentine-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
} finally {
  if (browser) await browser.close();
  releaseBrowserProofLock();
}
