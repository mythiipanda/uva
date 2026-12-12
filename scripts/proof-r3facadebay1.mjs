import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { ensureCCW, simplifyRing } from "../src/game/world/geo.ts";
import { resolveBuildingHeight } from "../src/game/world/massing.ts";
import { planFacadeOpenings, planSelectiveDepthFacade } from "../src/game/world/architecture-details.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r3facadebay1";
const BROWSER_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const VULKAN_ARGS = [
  "--use-angle=vulkan",
  "--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/r3facadebay1/proof";
const label = process.argv[4] ?? (outDir.includes("after") ? "after" : outDir.includes("before") ? "before" : "unlabeled");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function acquireLock(dir, labelText, timeoutMs = 10 * 60 * 1000) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(path.join(dir, "owner"), `${labelText}\n`, "utf8");
      if (readFileSync(path.join(dir, "owner"), "utf8").trim() === labelText) return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    if (Date.now() - started > timeoutMs) {
      const owner = existsSync(path.join(dir, "owner")) ? readFileSync(path.join(dir, "owner"), "utf8").trim() : "unknown";
      throw new Error(`timed out waiting for ${dir} owned by ${owner}`);
    }
    await sleep(650);
  }
}
function releaseLock(dir, labelText) {
  const ownerPath = path.join(dir, "owner");
  if (!existsSync(ownerPath)) return;
  if (readFileSync(ownerPath, "utf8").trim() !== labelText) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(dir);
  } catch {
    // A waiting lane may acquire the lock between owner removal and directory removal.
  }
}

const round = (value, digits = 5) => Number(value.toFixed(digits));
const yawToward = (fromX, fromZ, toX, toZ) => Math.atan2(-(toX - fromX), -(toZ - fromZ));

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

const pilotIds = ["w44528648", "w44528089"];
const pilot = {};
for (const id of pilotIds) {
  const building = world.buildings.find((candidate) => candidate.id === id);
  if (!building) throw new Error(`missing pilot building ${id}`);
  const ring = productionSimpleRing(building);
  const height = resolveBuildingHeight(building);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  const entrance = edgeIndex === undefined ? undefined : frontage.chooseEntranceAnchor(ring, edgeIndex);
  const selective = edgeIndex === undefined ? null : planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex, entrance?.centeredAlongMeters);
  const census = planFacadeOpenings({ ...building, height }, ring, height, {
    ...(edgeIndex === undefined ? {} : { frontEdgeIndex: edgeIndex }),
    ...(entrance === undefined ? {} : { entranceAlongMeters: entrance.centeredAlongMeters }),
  });
  const front = census?.edges.find((edge) => edge.edgeIndex === edgeIndex);
  pilot[id] = {
    height: round(height),
    frontEdgeIndex: edgeIndex ?? null,
    entranceAlongMeters: entrance?.centeredAlongMeters ?? null,
    selective: selective ? {
      mode: selective.mode,
      openings: selective.openings.length,
      punched: selective.openings.filter((opening) => opening.kind === "punched").length,
      entrances: selective.openings.filter((opening) => opening.kind === "entrance").length,
      revealDepths: [...new Set(selective.openings.map((opening) => opening.signedRevealDepthMeters))],
      wallTriangles: selective.wallTriangles,
      wallTriangleDelta: selective.wallTriangleDelta,
      openingSolidTriangles: selective.openingSolidTriangles,
      openingGlazingTriangles: selective.openingGlazingTriangles,
      frameTriangles: selective.frameTriangles,
      addedTriangles: selective.addedTriangles,
    } : null,
    censusSelective: census?.selectiveDepth ? {
      openings: census.selectiveDepth.openings.length,
      punched: census.selectiveDepth.openings.filter((opening) => opening.kind === "punched").length,
      entrances: census.selectiveDepth.openings.filter((opening) => opening.kind === "entrance").length,
      revealDepths: [...new Set(census.selectiveDepth.openings.map((opening) => opening.signedRevealDepthMeters))],
      wallTriangles: census.selectiveDepth.wallTriangles,
      wallTriangleDelta: census.selectiveDepth.wallTriangleDelta,
      openingSolidTriangles: census.selectiveDepth.openingSolidTriangles,
      openingGlazingTriangles: census.selectiveDepth.openingGlazingTriangles,
      frameTriangles: census.selectiveDepth.frameTriangles,
      addedTriangles: census.selectiveDepth.addedTriangles,
    } : null,
    frontCensus: front ? {
      openings: front.openings.length,
      representations: front.openings.reduce((counts, opening) => ({ ...counts, [opening.representation]: (counts[opening.representation] ?? 0) + 1 }), {}),
      deepPunchedCenters: front.openings.filter((opening) => opening.representation === "deep-geometric" && opening.casingKind === "punched")
        .map((opening) => ({ alongMeters: opening.alongMeters, centerYMeters: opening.centerYMeters, widthMeters: opening.widthMeters, heightMeters: opening.heightMeters })),
    } : null,
  };
}

for (const [id, stats] of Object.entries(pilot)) {
  const front = stats.frontCensus;
  const deep = front?.deepPunchedCenters ?? [];
  const floorStepsExact = deep.every((opening) => Math.abs(((opening.centerYMeters - 1.76) / 2.9) - Math.round((opening.centerYMeters - 1.76) / 2.9)) < 1e-5);
  stats.pilotAcceptance = {
    plannedCensusPunched: stats.censusSelective?.punched ?? 0,
    deepPunchedCount: deep.length,
    exactFloorRhythm: floorStepsExact,
    exactSashDimensions: deep.length > 0 && deep.every((opening) => Math.abs(opening.widthMeters - 0.78) < 1e-5 && Math.abs(opening.heightMeters - 1.34) < 1e-5),
    boundedAddedTriangles: (stats.censusSelective?.addedTriangles ?? Infinity) <= 260,
  };
  if (deep.length !== 7 || !floorStepsExact) {
    console.error(`pilot reconciliation warning for ${id}:`, stats.pilotAcceptance);
  }
}

// Fixed acceptance views. The first pair brackets the Hotel F/academical-core
// frontage at walking distance; the ensemble and distant control test whether
// the depth rhythm remains truthful rather than noisy in the Lawn context.
const views = [
  { id: "walking-oblique-hotel-f", purpose: "walking-distance oblique repetitive punched sash facade: reveals must read as masonry thickness without z-fighting", x: 23, z: 222, targetX: 25.84, targetZ: 229.43 },
  { id: "walking-frontal-hotel-f", purpose: "walking-distance frontal repetitive bays: sash, lintel, sill, and bay rhythm must register as recessed construction", x: 15, z: 226, targetX: 25.35, targetZ: 230.55 },
  { id: "lawn-colonnade-ensemble", purpose: "colonnade/Lawn ensemble: Hotel F bay depth should support the repetitive academical edge rather than paste dark rectangles onto the wall", x: -66, z: 156, targetX: 25.35, targetZ: 230.55 },
  { id: "distant-control", purpose: "distant central control: added close-range depth must minify coherently without shimmer or facade-wide darkening", x: -90, z: 200, targetX: 25.35, targetZ: 230.55 },
];

async function bundleProvenance(baseUrl) {
  const response = await fetch(baseUrl, { cache: "no-store" });
  if (!response.ok) throw new Error(`proof index fetch failed: ${response.status}`);
  const html = await response.text();
  const sha256 = createHash("sha256").update(html).digest("hex");
  const gameEngineAsset = html.match(/assets\/GameEngine-[^"\s]+\.js/)?.[0] ?? null;
  const entryAsset = html.match(/<script type="module" crossorigin src="\/(assets\/index-[^"\s]+\.js)"/)?.[1] ?? null;
  return {
    url: baseUrl,
    indexHtmlSha256: sha256,
    entryAsset,
    gameEngineAsset,
    provenance: "renderer/frame/screenshot evidence is from this served production bundle; pilot census metadata is computed from the TypeScript source tree in process.cwd(), not inferred from the served bundle",
  };
}

const consoleErrors = [];
const pageErrors = [];
const results = [];
await acquireLock(HEAVY_LOCK_DIR, LANE_ID);
await acquireLock(BROWSER_LOCK_DIR, LANE_ID);
const bundle = await bundleProvenance(url);
let browser;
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
  captureUrl.searchParams.set("uvaPerfAttrib", "ring");
  captureUrl.searchParams.set("uvaPerfAttribCapacity", "240");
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
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const raycastGroundY = collision.raycastDown(view.x, view.z, terrainY + 80);
    const groundY = raycastGroundY ?? terrainY;
    const roofDelta = raycastGroundY === null ? null : raycastGroundY - terrainY;
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const collisionViolation = raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits.length > 0 || capsuleHits.length > 0;
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      globalThis.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      globalThis.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1550);
    const screenshotName = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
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
    const viewConsoleErrors = consoleErrors.slice();
    const viewPageErrors = pageErrors.slice();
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
    });
  }
  await browser.close();
} finally {
  releaseLock(BROWSER_LOCK_DIR, LANE_ID);
  releaseLock(HEAVY_LOCK_DIR, LANE_ID);
}

const summary = {
  schemaVersion: "r3facadebay1-proof-v1",
  lane: LANE_ID,
  label,
  generatedAt: new Date().toISOString(),
  url,
  bundle,
  locks: {
    heavyValidation: HEAVY_LOCK_DIR,
    browserProof: BROWSER_LOCK_DIR,
    owner: LANE_ID,
    browserHoldsHeavyAndBrowserLocks: true,
  },
  sourceCensus: {
    cwd: process.cwd(),
    provenance: "computed directly from this proof process TypeScript source checkout; compare only before-source against after-source census metadata, never against a differently sourced served bundle",
  },
  pilot,
  views: results,
  totals: {
    collisionViolations: results.filter((result) => result.collision.violation).length,
    rendererCalls: results.map((result) => result.renderer?.calls ?? null),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? null),
    rendererGeometries: results.map((result) => result.renderer?.geometries ?? null),
    rendererTextures: results.map((result) => result.renderer?.textures ?? null),
    rendererPrograms: results.map((result) => result.renderer?.programs ?? null),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  consoleErrors,
  pageErrors,
};
const summaryPath = path.join(outDir, `${label}-r3facadebay1-proof.json`);
await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ summaryPath, totals: summary.totals, pilot }, null, 2)}\n`);
if (consoleErrors.length > 0 || pageErrors.length > 0 || summary.totals.collisionViolations > 0) process.exitCode = 1;
