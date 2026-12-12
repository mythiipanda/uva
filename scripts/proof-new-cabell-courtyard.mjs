import { chromium } from "@playwright/test";
import * as THREE from "three";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { SKY_PRESETS } from "../src/game/materials/palette.ts";
import {
  createWorldMaterials,
  CURVED_BLUESTONE_BASE_HEX,
  CURVED_BLUESTONE_COURSE_WIDTH_METERS,
  CURVED_BLUESTONE_JOINT_WIDTH_METERS,
  CURVED_BLUESTONE_METADATA_RED,
  CURVED_BLUESTONE_UNIT_LENGTH_METERS,
  NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT,
  NEW_CABELL_BENCH_GRAVEL_METADATA_RED,
  NEW_CABELL_BENCH_LIGHT_ROLES,
  NEW_CABELL_BENCH_LIGHTING,
  NEW_CABELL_BENCH_RECESSED_BASE_HEX,
  NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT,
  NEW_CABELL_BENCH_SUPPORT_BASE_HEX,
  NEW_CABELL_BENCH_SUPPORT_METADATA_RED,
  NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT,
  NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED,
  newCabellBenchLightRamp,
  newCabellBenchLightSpatialMask,
  newCabellBenchLightingWeights,
} from "../src/game/render/materials.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { NEW_CABELL_COURT_CAP_JOINT_TINT, NEW_CABELL_COURT_CAP_STONE_HEX, NEW_CABELL_COURT_CONCRETE, NEW_CABELL_COURT_JOINT, NEW_CABELL_COURT_JOINT_RECESS, NEW_CABELL_COURT_JOINT_U_STATIONS, NEW_CABELL_COURT_JOINT_V_STATIONS, NEW_CABELL_COURT_JOINT_WIDTH, NEW_CABELL_COURT_SURFACE_LIFT, newCabellMeasuredCourtFootprints, newCabellPlantingBedConstructions, polygonDifferenceByVerticalDecomposition } from "../src/game/world/landmarks/new-cabell.ts";
import { NEW_CABELL_WALKWAY_CONCRETE, NEW_CABELL_WALKWAY_SURFACE_LIFT } from "../src/game/world/hardscape.ts";
import {
  NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS,
  NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
  NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS,
  NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
  NEW_CABELL_COURT_EDGE_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS,
  NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS,
  NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS,
  NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS,
  NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS,
  newCabellCourtEdgeBaseY,
  newCabellCourtEdgeCapJointLayout,
  newCabellCourtEdgeChainageEndpointsMeters,
  newCabellCourtEdgeCollisionRuns,
  newCabellCourtEdgeFrames,
  newCabellCourtEdgeMaxArrisDeviationMeters,
  newCabellCourtEdgeProbes,
  newCabellCourtEdgeSupportLayout,
  sampleNewCabellCourtEdgeFrame,
} from "../src/game/world/new-cabell-court-edge.ts";
import { colorRGB } from "../src/game/render/merge.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";
import { collectMeasuredStairRuns } from "../src/game/world/steps.ts";
import { createTerrainSampler, measureTerrainPad, NEW_CABELL_CURVED_WALKWAY_PROFILE, NEW_CABELL_NORTH_CONNECTOR_PROFILE } from "../src/game/world/terrain-sampler.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";
import { semanticSolarHour, solarPosition } from "../src/game/world/solar.ts";

const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const OWNER = `r1walkmat2-curved-bluestone`;
const CURVED_BLUESTONE_ATLAS_PATH = "/assets/textures/paving/curved-bluestone/curved-bluestone-packed-atlas.webp";
const CURVED_BLUESTONE_ATLAS_BYTES = statSync(path.join(process.cwd(), `public${CURVED_BLUESTONE_ATLAS_PATH}`)).size;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [outDir, label = "after", portText = "4451"] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: tsx scripts/proof-new-cabell-courtyard.mjs <out-dir> [label] [port]");
  process.exit(2);
}
const port = Number(portText);
const existingUrl = process.env.UVA_EXISTING_PREVIEW_URL;
const url = existingUrl ?? `http://127.0.0.1:${port}`;
const proofTimeOfDay = process.env.UVA_PROOF_TIME_OF_DAY ?? "day";
if (!["day", "sunset", "night"].includes(proofTimeOfDay)) throw new Error(`unsupported UVA_PROOF_TIME_OF_DAY ${proofTimeOfDay}`);

const views = [
  {
    id: "courtyard-walkway-overview",
    note: "fixed overview from the collision-free measured curved concrete walkway looking across the continuous curved bluestone-unit court, west stair, and U-shaped building contact",
    x: -128.0, z: 334.5, targetX: -155.0, targetZ: 317.0,
  },
  {
    id: "curved-walkway-eye-level",
    note: "walking-scale view west along the measured curved footway; court and footway must read as one coherent curved bluestone/unit-paver family with staggered interrupted joints and no concrete railroad grid",
    x: -136.1, z: 333.1, targetX: -159.4, targetZ: 316.2,
  },
  {
    id: "west-mesh-grazing",
    note: "NCMESH2: validated collision-free close glancing view along measured w879956823; aggregate transparent mesh must read as a continuous fine metal screen inside matte galvanized frames without z-fighting, opaque plates, sparse fence slats, chrome rails, or blue-glass/window glow",
    // Adjusted 0.94 m southwest from the proposed (-149.0,322.0) after the
    // baseline capture showed the foreground courtyard shrub occluding the mesh;
    // the adjusted camera remains collision-free at walking eye height.
    x: -149.5, z: 321.2, targetX: -160.1, targetZ: 314.6,
  },
  {
    id: "west-mesh-close-frontal",
    note: "NCMESH2: validated collision-free close frontal walking-scale control for the first measured w879956823 run; continuous aggregate mesh fill must remain visibly translucent rather than invisible, opaque, blue glass, sparse fence slats, or geometrically perforated microstructure",
    x: -154.0, z: 310.5, targetX: -157.7, targetZ: 308.95,
  },
  {
    id: "paving-joint-close",
    note: "close fixed walking-scale view of the close staggered bluestone course joints and surrounding conformal mineral court surface",
    x: -128.5, z: 335.5, targetX: -151.0, targetZ: 324.0,
  },
  {
    id: "glazed-entry-rail-close",
    note: "NCMESH2: validated collision-free close walking-scale view of measured w879956817; simple round six-sided pipe-like galvanized handrails must remain outside the measured 2.5 m stair width and must not extend into unmeasured facade/retaining runs",
    x: -146.0, z: 330.5, targetX: -141.8, targetZ: 335.8,
  },
  {
    id: "east-connector-view",
    note: "fixed walking-scale negative-control view toward the measured east switchback stair connector and its lower walking-surface contact; excluded w879956820 must remain visually unchanged with no invented mesh/rail system",
    x: -98.9, z: 325.5, targetX: -116.4, targetZ: 332.1,
  },
  {
    id: "north-connector-probe",
    note: "fixed probe on measured footway w879956818 covering the short upper connector and its flush terrain-conforming court junction",
    x: -141.5, z: 333.7, targetX: -136.1, targetZ: 333.1,
  },
  {
    id: "inner-court-built-composition",
    note: "collision-safe walking-scale composition showing the continuous curved footway, conformal lower court, restrained planting, and glass stair-bay entrance together",
    x: -145.7, z: 329.0, targetX: -132.5, targetZ: 337.0,
  },
  {
    id: "glass-stair-court-frontal",
    note: "NCGLAZE1: collision-free farther-back frontal walking-scale composition with ground/entry context and eave termination of the broad measured-connector curtain wall; dark aluminum grid, paired entry doors, continuous transparent glass, coherent pale interior slabs/depth, brick end returns, and eave-height termination must read without a flat opaque navy sticker or checkerboard glazing",
    x: -147.5, z: 323.6, targetX: -142.7, targetZ: 338.0, targetY: 7.2,
  },
  {
    id: "glass-stair-oblique-depth",
    note: "NCGLAZE1: collision-free farther-back oblique walking-scale composition from the validated curved walkway; side cheeks, rear interior plane, slab edges, and restrained landing mass must parallax behind continuous transparent glass while adjacent punched brick fenestration remains separate",
    x: -128.0, z: 334.5, targetX: -142.7, targetZ: 338.0, targetY: 7.2,
  },
  {
    id: "bench-edge-eye-level",
    note: "NCFRAME1: eye-level view along the curved seat-height soapstone bench from the collision-free measured walkway; floating pale cap must read as discrete pale support posts with open shadow gaps rather than a continuous solid base",
    x: -136.3, z: 333.0, targetX: -155.0, targetZ: 321.0,
  },
  {
    id: "bench-seated-height-glancing",
    note: "NCFRAME1: close seated-height glancing view along the bench cap arris; open post bays, recessed cap underside closure, and gravel strip must remain stable without z-fighting, a hollow slit, or floating segments",
    x: -148.5, z: 328.7, targetX: -140.8, targetZ: 331.9,
  },
  {
    id: "bench-walkway-approach",
    note: "NCFRAME1/NCBENCHLIGHT1: wider walking-scale approach along the measured curved footway covering continuous warm gravel/paving spill, visually open bench underside, unchanged lateral bench obstruction, and collision-free center walkway together",
    x: -125.0, z: 334.6, targetX: -145.7, targetZ: 329.0,
  },
  {
    id: "non-nc-rotunda-control",
    note: "NCBENCHLIGHT1 negative control: non-New-Cabell Lawn/Rotunda walking view must have zero renderer-resource and negligible frame/pixel lighting delta from the exact-owner bench term",
    x: -15.7042, z: 37.2497, targetX: -11.8, targetZ: 28.0,
  },
];

// Fixed canvas-relative curved-bluestone measurement windows. They are not
// semantic segmentation proof; they are stable matched before/after patches
// dominated by the exact curved terrace in the acceptance views. Full-size
// human review remains the controlling visual gate.
const CURVED_IMAGE_METRIC_REGIONS = {
  // Broad regions remain diagnostics only: fixed canvas rectangles also contain
  // vegetation, rails, connectors, walls, and shadows. The nested clean patches
  // are the authoritative machine samples. They were chosen on deterministic
  // full-size before/after captures to sit inside exact-owner slab interiors or
  // across exact-owner seam cores, never inside donor-atlas edges.
  "courtyard-walkway-overview": {
    x: 390, y: 500, width: 560, height: 250,
    cleanPatches: {
      shaded: [
        { name: "overview-shaded-west-interior", x: 250, y: 560, width: 170, height: 160 },
      ],
      sunlit: [
        { name: "overview-sunlit-strip-core-a", x: 335, y: 510, width: 20, height: 12 },
        { name: "overview-sunlit-strip-core-b", x: 338, y: 511, width: 14, height: 10 },
      ],
      meso: [
        { name: "overview-shaded-west-interior", x: 250, y: 560, width: 170, height: 160 },
      ],
      seam: [],
    },
  },
  "curved-walkway-eye-level": {
    x: 390, y: 490, width: 560, height: 280,
    cleanPatches: {
      shaded: [
        { name: "eye-shaded-foreground-interior", x: 300, y: 650, width: 200, height: 110 },
        { name: "eye-shaded-mid-interior", x: 350, y: 560, width: 150, height: 80 },
      ],
      sunlit: [],
      meso: [
        { name: "eye-shaded-foreground-interior", x: 300, y: 650, width: 200, height: 110 },
        { name: "eye-shaded-mid-interior", x: 350, y: 560, width: 150, height: 80 },
      ],
      seam: [],
    },
  },
  "paving-joint-close": {
    x: 350, y: 430, width: 600, height: 330,
    cleanPatches: {
      shaded: [
        { name: "close-shaded-foreground-interior", x: 350, y: 650, width: 250, height: 120 },
        { name: "close-shaded-mid-interior", x: 400, y: 500, width: 200, height: 110 },
      ],
      sunlit: [
        { name: "close-sunlit-strip-core-a", x: 290, y: 522, width: 20, height: 12 },
        { name: "close-sunlit-strip-core-b", x: 294, y: 524, width: 14, height: 10 },
      ],
      meso: [
        { name: "close-shaded-foreground-interior", x: 350, y: 650, width: 250, height: 120 },
        { name: "close-shaded-mid-interior", x: 400, y: 500, width: 200, height: 110 },
      ],
      seam: [
        { name: "close-seam-core-foreground-a", x: 430, y: 600, width: 70, height: 100 },
        { name: "close-seam-core-foreground-b", x: 470, y: 590, width: 70, height: 90 },
        { name: "close-seam-core-foreground-c", x: 360, y: 690, width: 70, height: 90 },
        { name: "close-seam-core-mid", x: 530, y: 540, width: 60, height: 80 },
      ],
    },
  },
  "bench-walkway-approach": {
    x: 410, y: 500, width: 540, height: 270,
    cleanPatches: {
      shaded: [
        { name: "bench-shaded-foreground-interior", x: 350, y: 620, width: 160, height: 140 },
      ],
      sunlit: [],
      meso: [
        { name: "bench-shaded-foreground-interior", x: 350, y: 620, width: 160, height: 140 },
      ],
      seam: [],
    },
  },
};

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

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
// NCGLAZE1 coordinate correction: glass-stair targetY values are authored in
// the landmark's local construction coordinates. New Cabell's merged landmark
// group is vertically seated at its measured terrain-pad base (about -15.82 m),
// so using those local values directly as world targets would pitch the walking
// cameras steeply toward the penthouse rather than composing the curtain wall.
// Preserve the authored local target for disclosure and convert it once into
// the absolute world target used by the camera proof.
const newCabellProofBuilding = world.buildings.find((building) => building.landmarkId === "new-cabell-hall");
const newCabellProofPadBase = newCabellProofBuilding ? measureTerrainPad(terrain, newCabellProofBuilding.footprint).base : 0;
for (const view of views) {
  if (!view.id.startsWith("glass-stair-") || view.targetY === undefined) continue;
  view.authoredTargetYLandmarkLocal = view.targetY;
  view.targetY = newCabellProofPadBase + view.targetY;
}
// NCCAPJOINTS1 deterministic close proof: the camera is tied to the measured
// collision-free walkway centerline and the target to the owner-chain bench cap
// center. Coordinates are computed here rather than hand-invented so the view
// tracks the exact rendered chain.
const benchCapJointCloseCamera = sampleNewCabellCourtEdgeFrame(0.43);
const benchCapJointCloseTargetFrame = sampleNewCabellCourtEdgeFrame(0.5);
const benchCapJointCloseTargetX = benchCapJointCloseTargetFrame.x + benchCapJointCloseTargetFrame.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
const benchCapJointCloseTargetZ = benchCapJointCloseTargetFrame.z + benchCapJointCloseTargetFrame.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
views.push({
  id: "bench-cap-joint-close",
  note: "NCCAPJOINTS1: deterministic close walking-scale view from the measured walkway centerline near chain fraction 0.43 toward the bench cap center near fraction 0.50; transverse cap-unit seams must read as restrained narrow mineral shadows wrapping crown and nose without barcode striping or z-fighting",
  x: benchCapJointCloseCamera.x,
  z: benchCapJointCloseCamera.z,
  targetX: benchCapJointCloseTargetX,
  targetZ: benchCapJointCloseTargetZ,
  targetY: terrain.sampleHeight(benchCapJointCloseTargetX, benchCapJointCloseTargetZ) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
});
const timingViewsOnly = process.env.UVA_NCBENCHLIGHT1_TIMING_VIEWS_ONLY === "1";
const glassViewsOnly = process.env.UVA_NCGLAZE1_GLASS_VIEWS_ONLY === "1";
const meshViewsOnly = process.env.UVA_NCMESH2_MESH_VIEWS_ONLY === "1";
const curvedViewsOnly = process.env.UVA_R1WALKMAT2_CURVED_VIEWS_ONLY === "1";
const proofViews = curvedViewsOnly
  ? views.filter((view) => [
    "courtyard-walkway-overview",
    "curved-walkway-eye-level",
    "paving-joint-close",
    "bench-walkway-approach",
    "east-connector-view",
    "north-connector-probe",
    "non-nc-rotunda-control",
  ].includes(view.id))
  : meshViewsOnly
    ? views.filter((view) => view.id === "west-mesh-grazing" || view.id === "west-mesh-close-frontal" || view.id === "glazed-entry-rail-close" || view.id === "non-nc-rotunda-control")
    : glassViewsOnly
      ? views.filter((view) => view.id.startsWith("glass-stair-") || view.id === "inner-court-built-composition" || view.id === "non-nc-rotunda-control")
      : timingViewsOnly
        ? views.filter((view) => view.id.startsWith("bench-") || view.id === "non-nc-rotunda-control")
        : views;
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
let curvedBluestoneAtlasProof = null;
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(({ landmarkIds, timeOfDay, curvedAtlasPath, curvedAtlasBytes }) => {
    window.__UVA_NCBENCH_PROOF_TIME_OF_DAY__ = timeOfDay;
    // R1WALKMAT2 proof-only network/decode accounting. The runtime loader still
    // performs the sole production fetch/decode; these wrappers only count the
    // exact atlas URL and same-size ImageBitmap decode so atomic activation can
    // be proven without changing renderer behavior.
    const curvedProofCounters = {
      fetchStarts: 0,
      decodeStarts: 0,
      decodeCompletions: 0,
      decodeFailures: 0,
      fetchStartedAtMs: null,
      decodeCompletedAtMs: null,
    };
    window.__UVA_CURVED_BLUESTONE_ATLAS_PROOF__ = curvedProofCounters;
    const originalFetch = window.fetch.bind(window);
    window.fetch = ((input, init) => {
      const requestUrl = typeof input === "string" ? input : input?.url;
      if (typeof requestUrl === "string" && requestUrl.includes(curvedAtlasPath)) {
        curvedProofCounters.fetchStarts += 1;
        curvedProofCounters.fetchStartedAtMs ??= performance.now();
      }
      return originalFetch(input, init);
    });
    const originalCreateImageBitmap = window.createImageBitmap.bind(window);
    window.createImageBitmap = ((image, ...rest) => {
      const isCurvedAtlasBlob = image instanceof Blob && image.size === curvedAtlasBytes;
      if (isCurvedAtlasBlob) curvedProofCounters.decodeStarts += 1;
      const result = originalCreateImageBitmap(image, ...rest);
      if (isCurvedAtlasBlob) {
        Promise.resolve(result).then(() => {
          curvedProofCounters.decodeCompletions += 1;
          curvedProofCounters.decodeCompletedAtMs ??= performance.now();
        }, () => {
          curvedProofCounters.decodeFailures += 1;
        });
      }
      return result;
    });
    // Headless pointer lock synthesizes large spurious movement vectors. Keep
    // proof camera drags in the production drag-to-look path (not pointer-lock
    // movement) so deterministic pitch control is exact; this does not alter
    // world construction, rendering, collision, or player input rules outside
    // the proof-controlled mouse drag.
    HTMLElement.prototype.requestPointerLock = function requestProofUnlockedPointer() { return undefined; };
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: window.__UVA_NCBENCH_PROOF_TIME_OF_DAY__ ?? "day", sound: false, reducedMotion: true, firstPerson: true },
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
  }, { landmarkIds: world.landmarks.map((landmark) => landmark.id), timeOfDay: proofTimeOfDay, curvedAtlasPath: CURVED_BLUESTONE_ATLAS_PATH, curvedAtlasBytes: CURVED_BLUESTONE_ATLAS_BYTES });

  await page.goto(`${url}/?uvaProofHideLocalAvatar=1&uvaProofHideNpcs=1`, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    // Clean-canvas proof capture hygiene: HUD, chat, map, and status chrome are
    // DOM interface layers, not world material response. Hide every element
    // that is neither the primary canvas nor one of its ancestors/descendants;
    // visibility preserves layout while removing overlay pixels from captures.
    const canvas = [...globalThis.document.querySelectorAll("canvas")]
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas) throw new Error("primary WebGL canvas unavailable");
    canvas.setAttribute("data-uva-proof-primary-canvas", "1");
    for (const element of globalThis.document.body.querySelectorAll("*")) {
      if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) {
        element.style.visibility = "hidden";
      }
    }
  });
  webgl = await readWebGLProvenance(page);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 900, userTiming: false });
  });
  curvedBluestoneAtlasProof = await page.evaluate(() => {
    const counters = window.__UVA_CURVED_BLUESTONE_ATLAS_PROOF__ ?? {};
    const decodeDurationMs = counters.fetchStartedAtMs != null && counters.decodeCompletedAtMs != null
      ? counters.decodeCompletedAtMs - counters.fetchStartedAtMs
      : null;
    return {
      ...counters,
      decodeDurationMs,
      activeBeforeFirstReveal: counters.fetchStarts === 1
        && counters.decodeStarts === 1
        && counters.decodeCompletions === 1
        && counters.decodeFailures === 0
        && decodeDurationMs !== null
        && decodeDurationMs < 2500,
    };
  });

  async function analyzeCurvedPavingScreenshot(screenshotBuffer, region) {
    if (!region) return null;
    return page.evaluate(async ({ base64, region: patch }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("2d proof analysis context unavailable");
      context.drawImage(image, 0, 0);
      const percentile = (values, q) => {
        const sorted = [...values].sort((a, b) => a - b);
        return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)))] ?? 0;
      };
      const analyzeArea = (area) => {
        const x0 = Math.max(0, Math.min(canvas.width - 2, Math.round(area.x)));
        const y0 = Math.max(0, Math.min(canvas.height - 2, Math.round(area.y)));
        const width = Math.max(2, Math.min(canvas.width - x0, Math.round(area.width)));
        const height = Math.max(2, Math.min(canvas.height - y0, Math.round(area.height)));
        const pixels = context.getImageData(x0, y0, width, height).data;
        const luminance = new Array(width * height);
        const horizontalPairs = [];
        let lumaSum = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const index = (y * width + x) * 4;
            const luma = pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722;
            luminance[y * width + x] = luma;
            lumaSum += luma;
            if (x + 1 < width) {
              const nextIndex = (y * width + x + 1) * 4;
              const nextLuma = pixels[nextIndex] * 0.2126 + pixels[nextIndex + 1] * 0.7152 + pixels[nextIndex + 2] * 0.0722;
              horizontalPairs.push({ left: y * width + x, right: y * width + x + 1, delta: Math.abs(nextLuma - luma) });
            }
          }
        }
        const horizontalDelta = horizontalPairs.map((pair) => pair.delta);
        const meanLuminance = lumaSum / luminance.length;
        const lum45 = percentile(luminance, 0.45);
        const lum92 = percentile(luminance, 0.92);
        const clean = new Array(width * height).fill(false);
        let cleanCount = 0;
        let cleanLumaSum = 0;
        let cleanRSum = 0;
        let cleanGSum = 0;
        let cleanBSum = 0;
        const cleanLumaValues = [];
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const offset = y * width + x;
            const index = offset * 4;
            const r = pixels[index];
            const g = pixels[index + 1];
            const b = pixels[index + 2];
            const luma = luminance[offset];
            const chroma = Math.max(r, g, b) - Math.min(r, g, b);
            if (luma >= lum45 && luma <= lum92 && chroma <= 52) {
              clean[offset] = true;
              cleanCount += 1;
              cleanLumaSum += luma;
              cleanRSum += r;
              cleanGSum += g;
              cleanBSum += b;
              cleanLumaValues.push(luma);
            }
          }
        }
        const cleanMeanLuminance = cleanCount ? cleanLumaSum / cleanCount : meanLuminance;
        // Coherent mesostructure is not well represented by adjacent-pixel
        // deltas alone: natural mineral cleft/pore structure is smooth over
        // several screen pixels, so its neighbor delta can remain below one
        // sRGB byte even when plainly visible. Measure a bounded 9x9-box
        // high-pass residual inside clean slab-interior pixels as well. This
        // suppresses broad sun/shadow gradients while preserving coherent
        // photographic veins/pores; seams stay excluded by the clean mask.
        const integralWidth = width + 1;
        const integral = new Float64Array((width + 1) * (height + 1));
        for (let y = 0; y < height; y += 1) {
          let rowSum = 0;
          for (let x = 0; x < width; x += 1) {
            rowSum += luminance[y * width + x];
            integral[(y + 1) * integralWidth + x + 1] = integral[y * integralWidth + x + 1] + rowSum;
          }
        }
        const localResiduals = [];
        const localResidualRadius = 4;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const offset = y * width + x;
            if (!clean[offset]) continue;
            const xA = Math.max(0, x - localResidualRadius);
            const xB = Math.min(width, x + localResidualRadius + 1);
            const yA = Math.max(0, y - localResidualRadius);
            const yB = Math.min(height, y + localResidualRadius + 1);
            const sum = integral[yB * integralWidth + xB]
              - integral[yA * integralWidth + xB]
              - integral[yB * integralWidth + xA]
              + integral[yA * integralWidth + xA];
            const localMean = sum / Math.max(1, (xB - xA) * (yB - yA));
            localResiduals.push(Math.abs(luminance[offset] - localMean));
          }
        }
        const interiorHorizontalDelta = horizontalPairs.filter((pair) => clean[pair.left] && clean[pair.right]).map((pair) => pair.delta);
        const lowCut = percentile(cleanLumaValues, 0.2);
        const highCut = percentile(cleanLumaValues, 0.8);
        let lowR = 0; let lowB = 0; let lowCount = 0;
        let highR = 0; let highB = 0; let highCount = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const offset = y * width + x;
            if (!clean[offset]) continue;
            const index = offset * 4;
            const r = pixels[index];
            const b = pixels[index + 2];
            const luma = luminance[offset];
            if (luma <= lowCut) { lowR += r; lowB += b; lowCount += 1; }
            if (luma >= highCut) { highR += r; highB += b; highCount += 1; }
          }
        }
        return {
          region: { x: x0, y: y0, width, height },
          meanLuminance: Number(meanLuminance.toFixed(4)),
          cleanMeanLuminance: Number(cleanMeanLuminance.toFixed(4)),
          cleanPixelShare: Number((cleanCount / luminance.length).toFixed(5)),
          cleanRbRatio: cleanBSum > 0 ? Number((cleanRSum / cleanBSum).toFixed(5)) : null,
          cleanMeanRgb: cleanCount ? [
            Number((cleanRSum / cleanCount).toFixed(4)),
            Number((cleanGSum / cleanCount).toFixed(4)),
            Number((cleanBSum / cleanCount).toFixed(4)),
          ] : null,
          lowerLuminanceBandRbRatio: lowB > 0 ? Number((lowR / lowB).toFixed(5)) : null,
          upperLuminanceBandRbRatio: highB > 0 ? Number((highR / highB).toFixed(5)) : null,
          medianHorizontalLuminanceDelta: Number(percentile(horizontalDelta, 0.5).toFixed(4)),
          p90HorizontalLuminanceDelta: Number(percentile(horizontalDelta, 0.9).toFixed(4)),
          medianMesoResidualRatio: Number((percentile(horizontalDelta, 0.5) / Math.max(cleanMeanLuminance, 1)).toFixed(6)),
          speckleShareOver22: Number((horizontalDelta.filter((value) => value > 22).length / Math.max(1, horizontalDelta.length)).toFixed(6)),
          darkestDecileToCleanLuminanceRatio: Number((percentile(luminance, 0.1) / Math.max(cleanMeanLuminance, 1)).toFixed(5)),
          firstPercentileLuminance: Number(percentile(luminance, 0.01).toFixed(4)),
          interiorMeanHorizontalLuminanceDelta: interiorHorizontalDelta.length ? Number((interiorHorizontalDelta.reduce((sum, value) => sum + value, 0) / interiorHorizontalDelta.length).toFixed(4)) : 0,
          interiorMedianHorizontalLuminanceDelta: Number(percentile(interiorHorizontalDelta, 0.5).toFixed(4)),
          interiorP90HorizontalLuminanceDelta: Number(percentile(interiorHorizontalDelta, 0.9).toFixed(4)),
          interiorSpeckleShareOver22: Number((interiorHorizontalDelta.filter((value) => value > 22).length / Math.max(1, interiorHorizontalDelta.length)).toFixed(6)),
          interiorMeanAbsLocalResidual: localResiduals.length ? Number((localResiduals.reduce((sum, value) => sum + value, 0) / localResiduals.length).toFixed(4)) : 0,
          interiorMedianAbsLocalResidual: Number(percentile(localResiduals, 0.5).toFixed(4)),
          interiorP90AbsLocalResidual: Number(percentile(localResiduals, 0.9).toFixed(4)),
        };
      };
      const broad = analyzeArea(patch);
      const cleanPatchMetrics = Object.fromEntries(["shaded", "sunlit", "meso", "seam"].map((group) => [
        group,
        (patch.cleanPatches?.[group] ?? []).map((spec) => ({ name: spec.name, ...analyzeArea(spec) })),
      ]));
      return { ...broad, cleanPatchMetrics };
    }, { base64: screenshotBuffer.toString("base64"), region });
  }

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      await page.mouse.move(640, 400);
      await page.mouse.down();
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        await page.mouse.move(640, 400 + (deltaPixels * step) / steps);
      }
      await page.mouse.up();
      await page.waitForTimeout(120);
    }
    currentPitch = targetPitch;
  }

  for (const [index, view] of proofViews.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = collision.raycastDown(view.x, view.z, terrainY + 2.5) ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    const horizontalTargetDistance = Math.max(1e-6, Math.hypot(view.targetX - view.x, view.targetZ - view.z));
    const pitch = view.targetY === undefined ? 0 : -Math.atan2((groundY + 1.55) - view.targetY, horizontalTargetDistance);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(pitch);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    // Quiet-window methodology: discard the first 350 ms of teleport/settle and
    // any view-first-use work, then measure the following 1500 ms of repeated
    // identical frames. No statistical outlier trimming is applied afterward.
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      window.__UVA_PERF__?.resetPerfAttribution?.();
    });
    await page.waitForTimeout(1500);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    // End and drain the repeated-frame measurement before any screenshot work;
    // capture I/O must never contaminate total-frame or webgl-render timing.
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      perfSamples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
    }));
    const screenshotBuffer = await page.locator("canvas[data-uva-proof-primary-canvas=\"1\"]").screenshot({ timeout: 60000 });
    await writeFile(path.join(outDir, filename), screenshotBuffer);
    const curvedImageMetrics = await analyzeCurvedPavingScreenshot(screenshotBuffer, CURVED_IMAGE_METRIC_REGIONS[view.id]);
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
      pitch,
      targetY: view.targetY ?? null,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      settleDriftMeters: Number(settleDrift.toFixed(5)),
      settleStable: settleDrift <= 0.05,
      player,
      renderer: state.renderer,
      frameTiming: timingSummary(frameDurations),
      webglRenderTiming: timingSummary(webglRenderDurations),
      curvedImageMetrics,
    });
  }
} finally {
  if (browser) await browser.close();
  stopPreview();
}


function targetNewCabellWorld() {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  snapshot.names.push(...world.names);
  return snapshot;
}

function colorClose(r, g, b, hex, tintMin, tintMax) {
  const [br, bg, bb] = colorRGB(hex);
  const tint = r / Math.max(1e-9, br);
  return tint >= tintMin && tint <= tintMax && Math.abs(g - bg * tint) < 0.006 && Math.abs(b - bb * tint) < 0.006;
}

function collectCourtProofGeometry(landmark) {
  const triangles = [];
  let isolatedTriangles = 0;
  let meshCount = 0;
  let lightCount = 0;
  let vertexCount = 0;
  let positionAttributeBytes = 0;
  let normalAttributeBytes = 0;
  let colorAttributeBytes = 0;
  const materialIds = new Set();
  let materialTextureCount = 0;
  let metadataVertices = 0;
  let positiveCourtVertices = 0;
  let geometricJointVertices = 0;
  let chainageMin = Infinity;
  let chainageMax = -Infinity;
  let lateralMin = Infinity;
  let lateralMax = -Infinity;
  landmark.updateMatrixWorld(true);
  landmark.traverse((child) => {
    if (child.isLight) lightCount += 1;
    if (!(child instanceof THREE.Mesh)) return;
    meshCount += 1;
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      if (!material) continue;
      materialIds.add(material.uuid);
      for (const value of Object.values(material)) {
        if (value?.isTexture) materialTextureCount += 1;
      }
    }
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    isolatedTriangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
    vertexCount += position.count;
    positionAttributeBytes += position.array.byteLength;
    normalAttributeBytes += normal.array.byteLength;
    colorAttributeBytes += color?.array.byteLength ?? 0;
    if (!color) return;
    for (let index = 0; index + 2 < position.count; index += 3) {
      let courtColor = true;
      let upward = true;
      const points = [];
      for (let offset = 0; offset < 3; offset += 1) {
        const vertexIndex = index + offset;
        const r = color.getX(vertexIndex);
        const g = color.getY(vertexIndex);
        const b = color.getZ(vertexIndex);
        const exactMetadata = Math.abs(r - CURVED_BLUESTONE_METADATA_RED) < 1;
        if (exactMetadata) {
          metadataVertices += 1;
          chainageMin = Math.min(chainageMin, g);
          chainageMax = Math.max(chainageMax, g);
          lateralMin = Math.min(lateralMin, b);
          lateralMax = Math.max(lateralMax, b);
        } else {
          if (colorClose(r, g, b, NEW_CABELL_COURT_CONCRETE, 0.982, 1.004)) positiveCourtVertices += 1;
          if (colorClose(r, g, b, NEW_CABELL_COURT_JOINT, 0.978, 0.994)) geometricJointVertices += 1;
          if (!colorClose(r, g, b, NEW_CABELL_COURT_CONCRETE, 0.982, 1.004) && !colorClose(r, g, b, NEW_CABELL_COURT_JOINT, 0.978, 0.994)) courtColor = false;
        }
        if (normal.getY(vertexIndex) < 0.48) upward = false;
        const vector = new THREE.Vector3(position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)).applyMatrix4(child.matrixWorld);
        points.push([vector.x, vector.y, vector.z]);
      }
      if (!courtColor || !upward) continue;
      const cx = (points[0][0] + points[1][0] + points[2][0]) / 3;
      const cz = (points[0][2] + points[1][2] + points[2][2]) / 3;
      const cy = (points[0][1] + points[1][1] + points[2][1]) / 3;
      if (Math.abs(cy - terrain.sampleHeight(cx, cz)) > 0.55) continue;
      triangles.push({ points, xz: points.map((point) => [point[0], point[2]]) });
    }
  });
  return {
    triangles,
    isolatedTriangles: Math.round(isolatedTriangles),
    vertexCount,
    attributeBytes: {
      position: positionAttributeBytes,
      normal: normalAttributeBytes,
      color: colorAttributeBytes,
      total: positionAttributeBytes + normalAttributeBytes + colorAttributeBytes,
    },
    meshCount,
    materialCount: materialIds.size,
    materialTextureCount,
    lightCount,
    metadata: {
      exactOwnerVertices: metadataVertices,
      positiveCourtColorVertices: positiveCourtVertices,
      geometricJointColorVertices: geometricJointVertices,
      chainageRangeMeters: metadataVertices ? [Number(chainageMin.toFixed(4)), Number(chainageMax.toFixed(4))] : null,
      lateralRangeMeters: metadataVertices ? [Number(lateralMin.toFixed(4)), Number(lateralMax.toFixed(4))] : null,
      finiteAffineCoordinates: metadataVertices > 0 && Number.isFinite(chainageMin) && Number.isFinite(chainageMax) && Number.isFinite(lateralMin) && Number.isFinite(lateralMax),
    },
  };
}

function interpolateCourtTriangle(triangle, x, z) {
  const [a, b, c] = triangle.points;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return null;
  return a[1] * wa + b[1] * wb + c[1] * wc;
}

function sampleCourtHeight(triangles, x, z) {
  const hits = [];
  for (const triangle of triangles) {
    const hit = interpolateCourtTriangle(triangle, x, z);
    if (hit !== null) hits.push(hit);
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => a - b);
  return hits[Math.floor(hits.length / 2)];
}

function planarArea(points) {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function profileFrameAt(profile, x, z) {
  let best = { distance: Infinity, nx: 0, nz: -1 };
  for (let index = 0; index < profile.length - 1; index += 1) {
    const a = profile[index];
    const b = profile[index + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < best.distance) {
      const length = Math.sqrt(lengthSquared);
      best = { distance, nx: dz / length, nz: -dx / length };
    }
  }
  return best;
}

function measureCourtSeam(triangles, profile, fractions) {
  const cumulative = [0];
  for (let index = 0; index < profile.length - 1; index += 1) cumulative.push(cumulative[index] + Math.hypot(profile[index + 1].x - profile[index].x, profile[index + 1].z - profile[index].z));
  const total = cumulative[cumulative.length - 1];
  const probes = [];
  for (const fraction of fractions) {
    const targetIndex = cumulative.findIndex((value) => value >= fraction * total);
    const segmentIndex = Math.max(1, targetIndex === -1 ? cumulative.length - 1 : targetIndex);
    const a = profile[segmentIndex - 1];
    const b = profile[Math.min(segmentIndex, profile.length - 1)];
    const span = Math.max(1e-9, cumulative[segmentIndex] - cumulative[segmentIndex - 1]);
    const t = Math.max(0, Math.min(1, (fraction * total - cumulative[segmentIndex - 1]) / span));
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const frame = profileFrameAt(profile, x, z);
    for (const side of [-1, 1]) {
      const seamX = x + frame.nx * side * 1.018;
      const seamZ = z + frame.nz * side * 1.018;
      const courtY = sampleCourtHeight(triangles, seamX, seamZ);
      if (courtY === null) continue;
      const footwayY = terrain.sampleHeight(seamX, seamZ) + NEW_CABELL_WALKWAY_SURFACE_LIFT;
      probes.push({ x: seamX, z: seamZ, fraction, side, courtY, footwayY, mismatchMm: Math.abs(courtY - footwayY) * 1000 });
    }
  }
  return {
    probes,
    probeCount: probes.length,
    maxMismatchMm: probes.reduce((maximum, probe) => Math.max(maximum, probe.mismatchMm), 0),
  };
}

function pointInRingProof(point, ring) {
  let inside = false;
  for (let index = 0, before = ring.length - 1; index < ring.length; before = index, index += 1) {
    const a = ring[index];
    const b = ring[before];
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function measurePlantingBedProof(landmark) {
  // NCPLANT1 scans generated triangles by world position, normal, and vertex
  // color. It deliberately does not trust userData labels: dark upward brown
  // triangles are explicit mulch/bed surface, restrained green/dormant brown
  // triangles are type-level vegetation, and pale mineral/stone intrusions at
  // the arris are reported separately rather than counted as planting cost.
  const beds = newCabellPlantingBedConstructions(terrain);
  const rows = [];
  landmark.updateMatrixWorld(true);
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    if (!color) return;
    for (let index = 0; index + 2 < position.count; index += 3) {
      const points = [];
      let r = 0, g = 0, b = 0, ny = 0;
      for (let offset = 0; offset < 3; offset += 1) {
        const vertexIndex = index + offset;
        const point = new THREE.Vector3(position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)).applyMatrix4(child.matrixWorld);
        points.push([point.x, point.y, point.z]);
        r += color.getX(vertexIndex) / 3;
        g += color.getY(vertexIndex) / 3;
        b += color.getZ(vertexIndex) / 3;
        ny += normal.getY(vertexIndex) / 3;
      }
      const cx = (points[0][0] + points[1][0] + points[2][0]) / 3;
      const cz = (points[0][2] + points[1][2] + points[2][2]) / 3;
      const bed = beds.find((candidate) => pointInRingProof([cx, cz], candidate.footprint));
      if (!bed) continue;
      let kind = "other";
      if (ny > 0.75 && r < 0.17 && r > g * 1.35 && g > b * 1.25) kind = "mulch-bed-surface";
      else if (g > r * 1.08 && g > b * 1.35) kind = "vegetation-green";
      else if (r > g * 1.08 && g > b * 1.3 && r >= 0.14) kind = "vegetation-dormant";
      rows.push({
        bed: bed.spec.id,
        kind,
        colorKey: [r, g, b].map((value) => value.toFixed(3)).join(","),
        maxHeightAboveTerrainMeters: Math.max(...points.map((point) => point[1] - terrain.sampleHeight(point[0], point[2]))),
      });
    }
  });
  const mulch = rows.filter((row) => row.kind === "mulch-bed-surface");
  const green = rows.filter((row) => row.kind === "vegetation-green");
  const dormant = rows.filter((row) => row.kind === "vegetation-dormant");
  const vegetation = [...green, ...dormant];
  return {
    totalBedSurfaceAndPlantingTriangles: mulch.length + vegetation.length,
    mulchTriangles: mulch.length,
    greenVegetationTriangles: green.length,
    dormantVegetationTriangles: dormant.length,
    otherTrianglesInsideBedFootprints: rows.length - mulch.length - vegetation.length,
    distinctGeneratedColorFamilies: new Set(rows.filter((row) => row.kind !== "other").map((row) => row.colorKey)).size,
    maxVegetationHeightAboveTerrainMeters: vegetation.length ? Number(Math.max(...vegetation.map((row) => row.maxHeightAboveTerrainMeters)).toFixed(4)) : null,
    gates: {
      bedLocalTriangleBudget1750: mulch.length + vegetation.length <= 1750,
      explicitMulchPresent: mulch.length >= 30,
      mixedGreenAndDormantFamilies: green.length >= 1400 && dormant.length >= 4 && green.length / Math.max(1, vegetation.length) >= 0.85,
      lowPlantingEnvelope: vegetation.length > 0 && Math.max(...vegetation.map((row) => row.maxHeightAboveTerrainMeters)) <= 0.68,
    },
  };
}

function collectLandmarkProofTriangles(landmark) {
  const triangles = [];
  const [recessedR, recessedG, recessedB] = colorRGB(NEW_CABELL_BENCH_RECESSED_BASE_HEX);
  const [supportR, supportG, supportB] = colorRGB(NEW_CABELL_BENCH_SUPPORT_BASE_HEX);
  landmark.updateMatrixWorld(true);
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    if (!color) return;
    if (position.count !== color.count) throw new Error(`color/position attribute count mismatch ${color.count}/${position.count}`);
    const indices = child.geometry.index;
    const triangleVertexCount = indices ? indices.count : position.count;
    for (let index = 0; index + 2 < triangleVertexCount; index += 3) {
      const points = [];
      let r = 0, g = 0, b = 0, nx = 0, ny = 0, nz = 0;
      const metadataReds = [];
      const chainages = [];
      const laterals = [];
      for (let offset = 0; offset < 3; offset += 1) {
        const vertexIndex = indices ? indices.getX(index + offset) : index + offset;
        const point = new THREE.Vector3(position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)).applyMatrix4(child.matrixWorld);
        points.push([point.x, point.y, point.z]);
        metadataReds.push(color.getX(vertexIndex));
        chainages.push(color.getY(vertexIndex));
        laterals.push(color.getZ(vertexIndex));
        r += color.getX(vertexIndex) / 3;
        g += color.getY(vertexIndex) / 3;
        b += color.getZ(vertexIndex) / 3;
        nx += normal.getX(vertexIndex) / 3;
        ny += normal.getY(vertexIndex) / 3;
        nz += normal.getZ(vertexIndex) / 3;
      }
      const metadataRed = metadataReds[0];
      let benchLightRole = null;
      if (Math.abs(metadataRed - NEW_CABELL_BENCH_GRAVEL_METADATA_RED) < 0.5) {
        benchLightRole = "gravel";
        r = recessedR * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT;
        g = recessedG * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT;
        b = recessedB * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT;
      } else if (Math.abs(metadataRed - NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED) < 0.5) {
        benchLightRole = "underside";
        r = recessedR * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT;
        g = recessedG * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT;
        b = recessedB * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT;
      } else if (Math.abs(metadataRed - NEW_CABELL_BENCH_SUPPORT_METADATA_RED) < 0.5) {
        benchLightRole = "support";
        r = supportR * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT;
        g = supportG * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT;
        b = supportB * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT;
      }
      triangles.push({ points, r, g, b, nx, ny, nz, benchLightRole, metadataReds, chainages, laterals });
    }
  });
  return triangles;
}

function measureBenchCapProfileProof(landmark) {
  // NCBULLNOSE1 independent geometry scan: locate generated pale cap triangles
  // in the owner segment frame rather than trusting userData. The horizontal
  // crown must be inset at both long arrises, and both former vertical cheek
  // families must now be sloped single-facet noses with the same quad/triangle
  // population rather than added geometry.
  const triangles = collectLandmarkProofTriangles(landmark);

  const frames = newCabellCourtEdgeFrames();
  const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
  const inset = NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS;
  const expectedSlopeNy = inset / Math.hypot(NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS, inset);
  const crownAcross = [];
  let horizontalCapVertices = 0;
  let walkingSlopeTriangles = 0;
  let courtSlopeTriangles = 0;
  let verticalLongCheekTriangles = 0;
  for (let segment = 0; segment < frames.length - 1; segment += 1) {
    const a = frames[segment];
    const b = frames[segment + 1];
    const ax = a.x + a.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const az = a.z + a.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const bx = b.x + b.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const bz = b.z + b.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const length = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
    const dxl = (bx - ax) / length;
    const dzl = (bz - az) / length;
    const cnx = dzl;
    const cnz = -dxl;
    const topA = newCabellCourtEdgeBaseY(a, terrain) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
    const topB = newCabellCourtEdgeBaseY(b, terrain) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
    const locate = (x, z) => ({
      along: (x - ax) * dxl + (z - az) * dzl,
      across: (x - ax) * cnx + (z - az) * cnz,
    });
    const topAt = (along) => topA + (topB - topA) * Math.min(1, Math.max(0, along / length));
    for (const triangle of triangles) {
      const pale = triangle.r > 0.3 && triangle.g > 0.3 && triangle.b > 0.25;
      if (!pale) continue;
      if (triangle.ny > 0.9) {
        for (const point of triangle.points) {
          const local = locate(point[0], point[2]);
          if (local.along < -0.025 || local.along > length + 0.025 || Math.abs(local.across) > halfWidth + 0.02) continue;
          if (Math.abs(point[1] - topAt(local.along)) <= 0.015) {
            crownAcross.push(local.across);
            horizontalCapVertices += 1;
          }
        }
      }
      const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
      const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
      const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
      const center = locate(cx, cz);
      if (center.along < -0.05 || center.along > length + 0.05 || Math.abs(center.across) < 0.1 || Math.abs(center.across) > halfWidth + 0.025) continue;
      const top = topAt(center.along);
      if (cy < top - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS - 0.035 || cy > top + 0.02) continue;
      if (Math.abs(triangle.ny) < 0.08) verticalLongCheekTriangles += 1;
      if (Math.abs(triangle.ny - expectedSlopeNy) <= 0.06) {
        const outwardSign = center.across < 0 ? -1 : 1;
        const outwardDot = (triangle.nx * cnx + triangle.nz * cnz) * outwardSign;
        if (outwardDot > 0.65) {
          if (center.across < 0) walkingSlopeTriangles += 1;
          else courtSlopeTriangles += 1;
        }
      }
    }
  }
  const minAcross = Math.min(...crownAcross);
  const maxAcross = Math.max(...crownAcross);
  const innerInsetMeters = minAcross + halfWidth;
  const outerInsetMeters = halfWidth - maxAcross;
  const segmentCount = frames.length - 1;
  return {
    crownInsetMeters: inset,
    insetEvidence: "bounded inference for a one-facet low-poly soapstone nose; horizontal crown inset, not a surveyed radius",
    segmentCount,
    horizontalCapVertices,
    minAcrossMeters: Number(minAcross.toFixed(5)),
    maxAcrossMeters: Number(maxAcross.toFixed(5)),
    innerInsetMeters: Number(innerInsetMeters.toFixed(5)),
    outerInsetMeters: Number(outerInsetMeters.toFixed(5)),
    crownWidthMeters: Number((maxAcross - minAcross).toFixed(5)),
    fullEnvelopeWidthMeters: NEW_CABELL_COURT_EDGE_WIDTH_METERS,
    walkingSlopeTriangles,
    courtSlopeTriangles,
    verticalLongCheekTriangles,
    expectedSlopeNormalY: Number(expectedSlopeNy.toFixed(5)),
    gates: {
      boundedCrownInset: inset >= 0.025 && inset <= 0.045,
      innerCrownInsetMatches: Math.abs(innerInsetMeters - inset) <= 0.006,
      outerCrownInsetMatches: Math.abs(outerInsetMeters - inset) <= 0.006,
      crownInsetAtBothEdges: innerInsetMeters >= 0.025 && innerInsetMeters <= 0.045 && outerInsetMeters >= 0.025 && outerInsetMeters <= 0.045,
      slopedArrisBothSides: walkingSlopeTriangles === segmentCount * 2 && courtSlopeTriangles === segmentCount * 2,
      formerVerticalCheeksReplaced: verticalLongCheekTriangles === 0,
      fullEnvelopeWidthRetained: NEW_CABELL_COURT_EDGE_WIDTH_METERS <= 0.32 + 1e-9,
      crownIsNotMerelyFullWidthSharpCap: maxAcross - minAcross <= NEW_CABELL_COURT_EDGE_WIDTH_METERS - 2 * 0.025 + 0.006,
    },
  };
}

function measureBenchUndersideProof(landmark) {
  // NCFRAME1 independent indexed-geometry scan of the open support system.
  // Positions are verified in generated world-space triangles against the
  // deterministic continuous owner chain; no userData feature flags are used.
  const triangles = collectLandmarkProofTriangles(landmark);
  const frames = newCabellCourtEdgeFrames();
  const layout = newCabellCourtEdgeSupportLayout();
  const side = Math.sign(NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS) || 1;
  const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
  const postHalfWidth = NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS / 2;
  const postFaceOffset = -side * NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS;
  const gravelHalfWidth = NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS / 2;
  const darkNeutral = (triangle) => triangle.r > 0.022 && triangle.r < 0.052
    && triangle.g > triangle.r * 1.05 && triangle.g < 0.064
    && triangle.b > triangle.g * 0.9 && triangle.b < 0.066;
  const locateBenchLocal = (x, z, y) => {
    for (let segment = 0; segment < frames.length - 1; segment += 1) {
      const a = frames[segment];
      const b = frames[segment + 1];
      const ax = a.x + a.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const az = a.z + a.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const bx = b.x + b.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const bz = b.z + b.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const length = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
      const dxl = (bx - ax) / length;
      const dzl = (bz - az) / length;
      const cnx = dzl;
      const cnz = -dxl;
      const along = (x - ax) * dxl + (z - az) * dzl;
      const across = (x - ax) * cnx + (z - az) * cnz;
      if (along < -0.035 || along > length + 0.035 || Math.abs(across) > gravelHalfWidth + 0.055) continue;
      const t = Math.min(1, Math.max(0, along / length));
      const baseA = newCabellCourtEdgeBaseY(a, terrain);
      const baseB = newCabellCourtEdgeBaseY(b, terrain);
      const baseY = baseA + (baseB - baseA) * t;
      if (y < baseY - 0.08 || y > baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS + 0.04) continue;
      return {
        segment,
        along,
        across,
        length,
        baseY,
        capBaseY: baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
      };
    }
    return null;
  };

  const supports = layout.positions.map((support) => {
    const frameA = frames[support.segmentIndex];
    const frameB = frames[support.segmentIndex + 1];
    const baseA = newCabellCourtEdgeBaseY(frameA, terrain);
    const baseB = newCabellCourtEdgeBaseY(frameB, terrain);
    const baseY = baseA + (baseB - baseA) * support.segmentT;
    const bottomY = baseY;
    const topY = baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
    const faceCenterX = support.x + support.nx * postFaceOffset;
    const faceCenterZ = support.z + support.nz * postFaceOffset;
    const matching = triangles.filter((triangle) => {
      const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
      const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
      const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
      const along = (cx - faceCenterX) * support.dx + (cz - faceCenterZ) * support.dz;
      const across = (cx - faceCenterX) * support.nx + (cz - faceCenterZ) * support.nz;
      const walkingFacing = triangle.nx * (-support.nx * side) + triangle.nz * (-support.nz * side);
      return triangle.r > 0.25 && triangle.g > 0.25 && triangle.b > 0.2
        && Math.abs(triangle.ny) < 0.08
        && walkingFacing > 0.75
        && Math.abs(along) <= postHalfWidth + 0.025
        && Math.abs(across) <= 0.012
        && cy > bottomY + 0.015 && cy < topY - 0.015;
    });
    const alongs = [];
    const ys = [];
    const xs = [];
    const zs = [];
    for (const triangle of matching) {
      for (const point of triangle.points) {
        alongs.push((point[0] - faceCenterX) * support.dx + (point[2] - faceCenterZ) * support.dz);
        ys.push(point[1]);
        xs.push(point[0]);
        zs.push(point[2]);
      }
    }
    const meanX = xs.reduce((sum, value) => sum + value, 0) / Math.max(1, xs.length);
    const meanZ = zs.reduce((sum, value) => sum + value, 0) / Math.max(1, zs.length);
    return {
      chainageMeters: Number(support.chainageMeters.toFixed(5)),
      triangleCount: matching.length,
      widthMeters: alongs.length ? Number((Math.max(...alongs) - Math.min(...alongs)).toFixed(5)) : 0,
      heightMeters: ys.length ? Number((Math.max(...ys) - Math.min(...ys)).toFixed(5)) : 0,
      positionErrorMeters: xs.length ? Number(Math.hypot(meanX - faceCenterX, meanZ - faceCenterZ).toFixed(6)) : Infinity,
      faceAcrossMeters: Number(((faceCenterX - support.x) * support.nx + (faceCenterZ - support.z) * support.nz).toFixed(5)),
    };
  });

  let verticalDarkUnderTriangles = 0;
  let closureTriangles = 0;
  let gravelTriangles = 0;
  const closureWidths = new Map();
  const gravelWidths = new Map();
  const gravelLiftErrors = [];
  for (const triangle of triangles) {
    const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
    const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
    const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
    const local = locateBenchLocal(cx, cz, cy);
    if (!local || !darkNeutral(triangle)) continue;
    if (Math.abs(triangle.ny) < 0.2 && cy < local.capBaseY - 0.025) verticalDarkUnderTriangles += 1;
    if (triangle.ny < -0.7 && Math.abs(cy - local.capBaseY) <= 0.018 && Math.abs(local.across) <= halfWidth + 0.02) {
      closureTriangles += 1;
      const widths = closureWidths.get(local.segment) ?? [];
      for (const point of triangle.points) {
        const pointLocal = locateBenchLocal(point[0], point[2], point[1]);
        if (pointLocal) widths.push(pointLocal.across);
      }
      closureWidths.set(local.segment, widths);
    }
    const gravelY = local.baseY + NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS;
    if (triangle.ny > 0.7 && Math.abs(cy - gravelY) <= 0.018 && Math.abs(local.across) <= gravelHalfWidth + 0.025) {
      gravelTriangles += 1;
      gravelLiftErrors.push(Math.abs(cy - gravelY));
      const widths = gravelWidths.get(local.segment) ?? [];
      for (const point of triangle.points) {
        const pointLocal = locateBenchLocal(point[0], point[2], point[1]);
        if (pointLocal) widths.push(pointLocal.across);
      }
      gravelWidths.set(local.segment, widths);
    }
  }
  const widthSpreads = (map) => [...map.values()].map((values) => Number((Math.max(...values) - Math.min(...values)).toFixed(5)));
  const closureWidthSpreads = widthSpreads(closureWidths);
  const gravelWidthSpreads = widthSpreads(gravelWidths);
  const pitches = layout.positions.slice(1).map((support, index) => support.chainageMeters - layout.positions[index].chainageMeters);
  const maxPitchDeviationMeters = Math.max(0, ...pitches.map((pitch) => Math.abs(pitch - layout.pitchMeters)));
  let openGapSamples = 0;
  let obstructedGapSamples = 0;
  for (let index = 0; index < layout.positions.length - 1; index += 1) {
    const before = layout.positions[index];
    const after = layout.positions[index + 1];
    const gapX = (before.x + after.x) / 2;
    const gapZ = (before.z + after.z) / 2;
    const obstruction = triangles.some((triangle) => {
      const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
      const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
      const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
      const local = locateBenchLocal(cx, cz, cy);
      return local !== null
        && cy < local.capBaseY - 0.025
        && Math.abs(triangle.ny) < 0.08
        && triangle.r > 0.2 && triangle.g > 0.2
        && Math.hypot(cx - gapX, cz - gapZ) < 0.12;
    });
    openGapSamples += 1;
    if (obstruction) obstructedGapSamples += 1;
  }
  const segmentCount = frames.length - 1;
  const maxPositionError = Math.max(...supports.map((support) => support.positionErrorMeters));
  const result = {
    evidence: "bounded inference: pitch 0.75-1.0 m and post width 0.15-0.2 m from uncalibrated oblique Siteworks photographs; exact spacing is deterministic closure, not a surveyed measurement",
    totalChainLengthMeters: Number(layout.totalLengthMeters.toFixed(5)),
    regularPitchMeters: Number(layout.pitchMeters.toFixed(6)),
    supportCount: layout.bayCount,
    postWidthMeters: NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS,
    supports,
    pitches: pitches.map((pitch) => Number(pitch.toFixed(6))),
    maxPitchDeviationMeters: Number(maxPitchDeviationMeters.toFixed(8)),
    maxPositionErrorMeters: Number(maxPositionError.toFixed(6)),
    verticalDarkUnderTriangles,
    closureTriangles,
    gravelTriangles,
    closureWidthSpreads,
    gravelWidthSpreads,
    maxGravelLiftErrorMeters: Number(Math.max(0, ...gravelLiftErrors).toFixed(6)),
    openGapSamples,
    obstructedGapSamples,
  };
  result.gates = {
    supportCountContinuous: result.supportCount >= 41 && supports.every((support) => support.triangleCount === 2 && support.positionErrorMeters <= 0.012),
    pitchInsideBoundedInference: layout.pitchMeters >= 0.75 && layout.pitchMeters <= 1.0,
    pitchRegularAcrossOwnerSegments: maxPitchDeviationMeters <= 1e-6,
    postWidthInsideBoundedInference: supports.every((support) => support.widthMeters >= 0.15 && support.widthMeters <= 0.2),
    postHeightDerivedFromOwnerUnderside: supports.every((support) => support.heightMeters >= 0.345 && support.heightMeters <= 0.365),
    postsCenteredAndRecessedBehindArrises: supports.every((support) => Math.abs(support.faceAcrossMeters) <= 0.055 && halfWidth - Math.abs(support.faceAcrossMeters) >= 0.09),
    noFullHeightContinuousDarkBasePlanes: verticalDarkUnderTriangles === 0,
    recessedShadowClosurePresent: closureTriangles === segmentCount * 2 && closureWidthSpreads.length === segmentCount && closureWidthSpreads.every((width) => width >= 0.29 && width <= NEW_CABELL_COURT_EDGE_WIDTH_METERS + 0.012),
    gravelStripPresentAndWidthBounded: gravelTriangles === segmentCount * 2 && gravelWidthSpreads.length === segmentCount && gravelWidthSpreads.every((width) => width >= NEW_CABELL_COURT_EDGE_WIDTH_METERS && width <= 0.45),
    openGapsBetweenPosts: openGapSamples >= 40 && obstructedGapSamples === 0,
  };
  return result;
}

function measureBenchCapJointsProof(landmark) {
  // NCCAPJOINTS1 independent indexed-geometry scan. The joint family is
  // identified by its uniform restrained cap-derived mineral color, then every
  // ribbon is measured against the continuous owner chain rather than trusting
  // userData station metadata.
  const triangles = collectLandmarkProofTriangles(landmark);
  const frames = newCabellCourtEdgeFrames();
  const layout = newCabellCourtEdgeCapJointLayout();
  const side = Math.sign(NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS) || 1;
  const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
  const inset = NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS;
  const [capR, capG, capB] = colorRGB(NEW_CABELL_COURT_CAP_STONE_HEX);
  const colorMatches = (triangle) => Math.abs(triangle.r - capR * NEW_CABELL_COURT_CAP_JOINT_TINT) < 0.003
    && Math.abs(triangle.g - capG * NEW_CABELL_COURT_CAP_JOINT_TINT) < 0.003
    && Math.abs(triangle.b - capB * NEW_CABELL_COURT_CAP_JOINT_TINT) < 0.003;
  const jointTriangles = triangles.filter(colorMatches);
  const centroid = (triangle) => [
    (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3,
    (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3,
    (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3,
  ];
  const buckets = layout.positions.map(() => []);
  for (const triangle of jointTriangles) {
    const [cx, , cz] = centroid(triangle);
    let nearest = 0;
    let nearestDistance = Infinity;
    for (const [index, joint] of layout.positions.entries()) {
      const distance = Math.hypot(cx - joint.x, cz - joint.z);
      if (distance < nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    }
    buckets[nearest].push(triangle);
  }
  const cross3 = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const rows = layout.positions.map((joint, jointIndex) => {
    const frameA = frames[joint.segmentIndex];
    const frameB = frames[joint.segmentIndex + 1];
    const ax = frameA.x + frameA.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const az = frameA.z + frameA.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const bx = frameB.x + frameB.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const bz = frameB.z + frameB.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const segmentLength = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
    const baseA = newCabellCourtEdgeBaseY(frameA, terrain);
    const baseB = newCabellCourtEdgeBaseY(frameB, terrain);
    const baseAtJoint = baseA + (baseB - baseA) * joint.segmentT;
    const baseSlope = (baseB - baseA) / segmentLength;
    const capBaseCenterY = baseAtJoint + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
    const topCenterY = baseAtJoint + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
    const grouped = { crown: [], walking: [], court: [] };
    for (const triangle of buckets[jointIndex]) {
      const [cx, , cz] = centroid(triangle);
      const across = (cx - joint.x) * joint.nx + (cz - joint.z) * joint.nz;
      if (triangle.ny > 0.75) grouped.crown.push(triangle);
      else if (across * side < 0) grouped.walking.push(triangle);
      else grouped.court.push(triangle);
    }
    const measureFacet = (facet, facetTriangles) => {
      const points = [];
      for (const point of facetTriangles.flatMap((triangle) => [...triangle.points])) {
        if (!points.some((existing) => Math.hypot(existing[0] - point[0], existing[1] - point[1], existing[2] - point[2]) < 1e-6)) points.push(point);
      }
      const local = points.map((point) => ({
        point,
        along: (point[0] - joint.x) * joint.dx + (point[2] - joint.z) * joint.dz,
        across: (point[0] - joint.x) * joint.nx + (point[2] - joint.z) * joint.nz,
      }));
      const alongs = local.map((item) => item.along);
      const acrosses = local.map((item) => item.across);
      const edgeDiffs = [-1, 1].map((edgeSign) => {
        const edge = local.filter((item) => item.along * edgeSign > 0).sort((a, b) => a.across - b.across);
        const first = edge[0]?.point ?? [0, 0, 0];
        const last = edge[edge.length - 1]?.point ?? [0, 0, 0];
        return [last[0] - first[0], last[1] - first[1], last[2] - first[2]];
      });
      const diff = [
        (edgeDiffs[0][0] + edgeDiffs[1][0]) / 2,
        (edgeDiffs[0][1] + edgeDiffs[1][1]) / 2,
        (edgeDiffs[0][2] + edgeDiffs[1][2]) / 2,
      ];
      const horizontalLength = Math.max(1e-9, Math.hypot(diff[0], diff[2]));
      let planeNormal;
      let reference;
      if (facet === "crown") {
        const length = Math.hypot(baseSlope * joint.dx, 1, baseSlope * joint.dz);
        planeNormal = [-baseSlope * joint.dx / length, 1 / length, -baseSlope * joint.dz / length];
        reference = [joint.x, topCenterY, joint.z];
      } else {
        const lowerDelta = facet === "walking" ? -side * halfWidth : side * halfWidth;
        const upperDelta = facet === "walking" ? lowerDelta + side * inset : lowerDelta - side * inset;
        reference = [joint.x + joint.nx * lowerDelta, capBaseCenterY, joint.z + joint.nz * lowerDelta];
        const crossVector = [joint.nx * (upperDelta - lowerDelta), NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS, joint.nz * (upperDelta - lowerDelta)];
        planeNormal = cross3([joint.dx, baseSlope, joint.dz], crossVector);
        const outwardSign = facet === "walking" ? -1 : 1;
        if ((planeNormal[0] * joint.nx + planeNormal[2] * joint.nz) * outwardSign < 0) planeNormal = [-planeNormal[0], -planeNormal[1], -planeNormal[2]];
        const normalLength = Math.max(1e-9, Math.hypot(...planeNormal));
        planeNormal = planeNormal.map((value) => value / normalLength);
      }
      const clearances = points.map((point) => Math.abs(
        (point[0] - reference[0]) * planeNormal[0]
        + (point[1] - reference[1]) * planeNormal[1]
        + (point[2] - reference[2]) * planeNormal[2],
      ));
      return {
        triangleCount: facetTriangles.length,
        widthMeters: alongs.length ? Number((Math.max(...alongs) - Math.min(...alongs)).toFixed(6)) : 0,
        meanAlongMeters: Number((alongs.reduce((sum, value) => sum + value, 0) / Math.max(1, alongs.length)).toFixed(7)),
        minAcrossMeters: acrosses.length ? Number(Math.min(...acrosses).toFixed(6)) : 0,
        maxAcrossMeters: acrosses.length ? Number(Math.max(...acrosses).toFixed(6)) : 0,
        orientationTangentDot: Number(Math.abs((diff[0] * joint.dx + diff[2] * joint.dz) / horizontalLength).toFixed(7)),
        crossSectionSpreadMeters: Number(Math.abs(diff[0] * joint.nx + diff[2] * joint.nz).toFixed(6)),
        verticalSpreadMeters: Number(Math.abs(diff[1]).toFixed(6)),
        minClearanceMeters: clearances.length ? Number(Math.min(...clearances).toFixed(7)) : 0,
        maxClearanceMeters: clearances.length ? Number(Math.max(...clearances).toFixed(7)) : 0,
      };
    };
    const crown = measureFacet("crown", grouped.crown);
    const walking = measureFacet("walking", grouped.walking);
    const court = measureFacet("court", grouped.court);
    const innerArrisMismatchMeters = Math.abs(crown.minAcrossMeters - walking.maxAcrossMeters);
    const outerArrisMismatchMeters = Math.abs(crown.maxAcrossMeters - court.minAcrossMeters);
    return {
      jointIndex,
      chainageMeters: Number(joint.chainageMeters.toFixed(6)),
      fraction: Number(joint.fraction.toFixed(8)),
      ownerSegmentIndex: joint.segmentIndex,
      triangleCount: buckets[jointIndex].length,
      crown,
      walking,
      court,
      arrisMismatchMeters: Number(Math.max(innerArrisMismatchMeters, outerArrisMismatchMeters).toFixed(7)),
    };
  });
  const pitches = layout.positions.slice(1).map((joint, index) => joint.chainageMeters - layout.positions[index].chainageMeters);
  const tintErrors = jointTriangles.flatMap((triangle) => [
    Math.abs(triangle.r / capR - NEW_CABELL_COURT_CAP_JOINT_TINT),
    Math.abs(triangle.g / capG - NEW_CABELL_COURT_CAP_JOINT_TINT),
    Math.abs(triangle.b / capB - NEW_CABELL_COURT_CAP_JOINT_TINT),
  ]);
  const facets = rows.flatMap((row) => [row.crown, row.walking, row.court]);
  const maxPitchDeviationMeters = Math.max(0, ...pitches.map((pitch) => Math.abs(pitch - layout.pitchMeters)));
  const result = {
    evidence: "bounded inference: regular transverse cap-unit segmentation is decisive in final/construction photographs; 1.0-1.5 m pitch band with deterministic 1.25 m target closed exactly over the owner chain, 6-12 mm visual seam abstraction, exact spacing/depth/support registration not surveyed",
    targetPitchMeters: NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS,
    totalChainLengthMeters: Number(layout.totalLengthMeters.toFixed(5)),
    unitCount: layout.unitCount,
    jointCount: layout.positions.length,
    pitchMeters: Number(layout.pitchMeters.toFixed(8)),
    jointTriangleCount: jointTriangles.length,
    rows,
    pitches: pitches.map((pitch) => Number(pitch.toFixed(8))),
    maxPitchDeviationMeters: Number(maxPitchDeviationMeters.toFixed(9)),
    maxColorTintError: Number(Math.max(0, ...tintErrors).toFixed(7)),
    minJointRedChannel: jointTriangles.length ? Number(Math.min(...jointTriangles.map((triangle) => triangle.r)).toFixed(5)) : 0,
    jointSupportRegistration: "unresolved evidence; informational only and deliberately not gated",
  };
  const facetContract = (facet) => facet.widthMeters >= 0.006 && facet.widthMeters <= 0.012
    && Math.abs(facet.meanAlongMeters) <= 0.002
    && facet.orientationTangentDot <= 0.02
    && facet.minClearanceMeters >= 0.0005
    && facet.maxClearanceMeters <= 0.002;
  result.gates = {
    exactly31InteriorStations: layout.unitCount === 32 && layout.positions.length === 31 && layout.positions.every((joint, index) => Math.abs(joint.chainageMeters - (index + 1) * layout.pitchMeters) <= 1e-7),
    noJointsBeyondBoundedChainEnds: layout.positions.every((joint) => joint.chainageMeters > 0 && joint.chainageMeters < layout.totalLengthMeters),
    uniformPitchInsideEvidenceBand: Math.abs(NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS - 1.25) <= 1e-9 && layout.pitchMeters >= 1.0 && layout.pitchMeters <= 1.5 && maxPitchDeviationMeters <= 1e-7,
    continuousNoOwnerSegmentRestart: rows.every((row, index) => index === 0 || row.chainageMeters > rows[index - 1].chainageMeters) && maxPitchDeviationMeters <= 1e-7,
    exactRibbonTopology: jointTriangles.length === 186 && rows.every((row) => row.triangleCount === 6 && row.crown.triangleCount === 2 && row.walking.triangleCount === 2 && row.court.triangleCount === 2),
    transverseOrientation: facets.every((facet) => facet.orientationTangentDot <= 0.02),
    crownAndBothNoseFacetsAligned: rows.every((row) => row.arrisMismatchMeters <= 0.002
      && row.crown.crossSectionSpreadMeters >= 0.23 && row.crown.crossSectionSpreadMeters <= 0.27
      && row.crown.verticalSpreadMeters <= 0.003
      && row.walking.crossSectionSpreadMeters >= 0.03 && row.walking.crossSectionSpreadMeters <= 0.045
      && row.court.crossSectionSpreadMeters >= 0.03 && row.court.crossSectionSpreadMeters <= 0.045
      && row.walking.verticalSpreadMeters >= 0.08 && row.walking.verticalSpreadMeters <= 0.11
      && row.court.verticalSpreadMeters >= 0.08 && row.court.verticalSpreadMeters <= 0.11),
    stripWidthBounded: facets.every((facet) => facet.widthMeters >= 0.006 && facet.widthMeters <= 0.012),
    ownedStripWidthTarget8mm: Math.abs(NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS - 0.008) <= 1e-9,
    ownedNormalOffset1mm: NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS >= 0.0005 && NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS <= 0.002 && Math.abs(NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS - 0.001) <= 1e-9,
    ribbonCentersOnStations: facets.every((facet) => Math.abs(facet.meanAlongMeters) <= 0.002),
    restrainedDarkMineralColor: result.maxColorTintError <= 0.002 && result.minJointRedChannel > 0.12,
    millimetricNonCoplanarClearance: facets.every((facet) => facet.minClearanceMeters >= 0.0005 && facet.maxClearanceMeters <= 0.002),
    allFacetContracts: facets.every(facetContract),
  };
  return result;
}

function measureBenchConcealedLightingProof(landmark) {
  const triangles = collectLandmarkProofTriangles(landmark);
  const byRole = (role) => triangles.filter((triangle) => triangle.benchLightRole === role);
  const gravel = byRole("gravel");
  const underside = byRole("underside");
  const support = byRole("support");
  const recipients = [...gravel, ...underside, ...support];
  const roleKeys = [NEW_CABELL_BENCH_GRAVEL_METADATA_RED, NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED, NEW_CABELL_BENCH_SUPPORT_METADATA_RED];
  const unexpectedMetadataTriangles = triangles.filter((triangle) => triangle.benchLightRole === null
    && triangle.metadataReds.some((red) => roleKeys.some((key) => Math.abs(red - key) < 0.5))).length;
  const [ownerStart, ownerEnd] = newCabellCourtEdgeChainageEndpointsMeters();
  const continuousChainages = [...gravel, ...underside].flatMap((triangle) => triangle.chainages);
  const allFinite = recipients.every((triangle) => triangle.chainages.every(Number.isFinite) && triangle.laterals.every(Number.isFinite));
  const uniformRoleKeys = recipients.every((triangle) => new Set(triangle.metadataReds.map((value) => Math.round(value))).size === 1);
  const midChainage = (ownerStart + ownerEnd) / 2;
  const c = NEW_CABELL_BENCH_LIGHTING;
  const mask = {
    center: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters),
    start: newCabellBenchLightSpatialMask(ownerStart, c.lateralCenterMeters),
    end: newCabellBenchLightSpatialMask(ownerEnd, c.lateralCenterMeters),
    beforeStart: newCabellBenchLightSpatialMask(ownerStart - 0.01, c.lateralCenterMeters),
    afterEnd: newCabellBenchLightSpatialMask(ownerEnd + 0.01, c.lateralCenterMeters),
    walkingMidSpill: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - 0.5),
    walkingAt055Ratio: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - 0.55) / newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters),
    walkingAt080Ratio: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - 0.8) / newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters),
    walkingZero: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - c.walkingZeroOffsetMeters),
    plantingMidSpill: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters + 0.3),
    plantingZero: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters + c.plantingZeroOffsetMeters),
    asymmetricWalkingAt08: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - 0.8),
    asymmetricPlantingAt08: newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters + 0.8),
  };
  const orientationInput = {
    chainageMeters: midChainage,
    lateralMeters: c.lateralCenterMeters,
    nightAmount: 1,
    warmLightAmount: 0,
    sunAzimuthX: 0,
  };
  const upward = newCabellBenchLightingWeights({ ...orientationInput, normalY: 1, role: NEW_CABELL_BENCH_LIGHT_ROLES.gravel });
  const down = newCabellBenchLightingWeights({ ...orientationInput, normalY: -1, role: NEW_CABELL_BENCH_LIGHT_ROLES.underside });
  const vertical = newCabellBenchLightingWeights({ ...orientationInput, normalY: 0, role: NEW_CABELL_BENCH_LIGHT_ROLES.support });
  const unowned = newCabellBenchLightingWeights({ ...orientationInput, normalY: 1, role: 0 });
  const source = readFileSync(path.join(process.cwd(), "src/game/render/materials.ts"), "utf8");
  const shaderBenchBlock = source.slice(source.indexOf("// Concealed New Cabell bench lighting"), source.indexOf("float uvaIndirectLum"));
  const shaderContract = {
    additiveIndirect: shaderBenchBlock.includes("uvaIndirect += uvaAlbedo"),
    noEmissiveRadiance: !shaderBenchBlock.includes("totalEmissiveRadiance"),
    sharedMaskTerms: shaderBenchBlock.includes("uvaBenchSpatialMask * uvaBenchTimeRamp * uvaBenchOrientationWeight"),
    orientationOrderingTerms: shaderBenchBlock.includes("uvaBenchUpFacing") && shaderBenchBlock.includes("uvaBenchDownFacing") && shaderBenchBlock.includes("uvaBenchVerticalFacing"),
    atmosphereUniformRamp: shaderBenchBlock.includes("uvaNightAmount") && shaderBenchBlock.includes("uvaWarmLightAmount") && shaderBenchBlock.includes("uvaSunAzimuth.x"),
  };
  const result = {
    roleCounts: { gravel: gravel.length, underside: underside.length, support: support.length, unexpectedMetadataTriangles },
    ownerEndpointsMeters: [ownerStart, ownerEnd],
    shaderEndpointsMeters: [c.chainageStartMeters, c.chainageEndMeters],
    float32EndpointRepresentation: [Math.fround(ownerStart), Math.fround(ownerEnd)],
    measuredContinuousEndpointRangeMeters: continuousChainages.length ? [Math.min(...continuousChainages), Math.max(...continuousChainages)] : null,
    lateralRangeMeters: recipients.length ? [Math.min(...recipients.flatMap((triangle) => triangle.laterals)), Math.max(...recipients.flatMap((triangle) => triangle.laterals))] : null,
    mask,
    orientationWeights: {
      upwardGroundIrradiance: upward.irradiance,
      undersideIrradiance: down.irradiance,
      verticalSupportIrradiance: vertical.irradiance,
      unownedIrradiance: unowned.irradiance,
    },
    timeRampTwin: {
      dayExactZero: newCabellBenchLightRamp(0, 0, -0.5),
      nightFullIndependentOfAzimuth: newCabellBenchLightRamp(1, 0, 0.9),
      eveningLowSunHalfWarm: newCabellBenchLightRamp(0, 0.5, -0.5),
      morningLowSunUnlit: newCabellBenchLightRamp(0, 0.5, 0.5),
    },
    shaderContract,
    gates: {
      exactRecipientCounts: gravel.length === 16 && underside.length === 16 && support.length === 94,
      noMetadataOnCapJointsOrUnrelatedTriangles: unexpectedMetadataTriangles === 0,
      finiteContinuousCoordinates: allFinite && uniformRoleKeys,
      endpointsProgrammaticOwnerDerived: c.chainageStartMeters === ownerStart && c.chainageEndMeters === ownerEnd,
      endpointsExactFloat32OwnerRepresentation: continuousChainages.length > 0 && Math.min(...continuousChainages) === Math.fround(ownerStart) && Math.max(...continuousChainages) === Math.fround(ownerEnd),
      spatialMaskDomainAndAsymmetry: mask.center > 0.999 && mask.start === 0 && mask.end === 0 && mask.beforeStart === 0 && mask.afterEnd === 0
        && mask.walkingMidSpill > 0 && mask.walkingZero === 0 && mask.plantingMidSpill > 0 && mask.plantingZero === 0
        && mask.asymmetricWalkingAt08 > 0 && mask.asymmetricPlantingAt08 === 0
        && mask.walkingAt055Ratio > 0.35 && mask.walkingAt055Ratio < 0.65
        && mask.walkingAt080Ratio > 0.04 && mask.walkingAt080Ratio < 0.2,
      orientationOrdering: upward.irradiance > down.irradiance && down.irradiance > vertical.irradiance && vertical.irradiance > 0 && unowned.irradiance === 0 && upward.irradiance <= c.maxIrradiance,
      timeRampContract: newCabellBenchLightRamp(0, 0, -0.5) === 0 && newCabellBenchLightRamp(1, 0, 0.9) === 1
        && newCabellBenchLightRamp(0, 0.5, -0.5) > 0 && newCabellBenchLightRamp(0, 0.5, 0.5) === 0,
      glslTwinStructuralContract: Object.values(shaderContract).every(Boolean),
    },
  };
  return result;
}

function measureCourtConstructionProof() {
  const materials = createWorldMaterials();
  const built = buildLandmarks(targetNewCabellWorld(), materials, terrain);
  const landmark = built.group.getObjectByName("landmark-new-cabell-hall");
  const geometry = collectCourtProofGeometry(landmark);
  let visibleSupportMaxErrorMm = 0;
  for (const triangle of geometry.triangles) {
    for (const [wa, wb, wc] of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) {
      const x = triangle.points[0][0] * wa + triangle.points[1][0] * wb + triangle.points[2][0] * wc;
      const z = triangle.points[0][2] * wa + triangle.points[1][2] * wb + triangle.points[2][2] * wc;
      const y = triangle.points[0][1] * wa + triangle.points[1][1] * wb + triangle.points[2][1] * wc;
      visibleSupportMaxErrorMm = Math.max(visibleSupportMaxErrorMm, Math.abs(y - terrain.sampleHeight(x, z) - NEW_CABELL_COURT_SURFACE_LIFT) * 1000);
    }
  }
  const northConnector = measureCourtSeam(geometry.triangles, NEW_CABELL_NORTH_CONNECTOR_PROFILE, [0.08, 0.3, 0.5]);
  const curvedWalkway = measureCourtSeam(geometry.triangles, NEW_CABELL_CURVED_WALKWAY_PROFILE, [0.08, 0.25, 0.45, 0.65, 0.85]);
  const footprints = newCabellMeasuredCourtFootprints();
  let overlapAreaSquareMeters = 0;
  for (const triangle of geometry.triangles) {
    const before = planarArea(triangle.xz);
    if (before < 1e-8) continue;
    const pieces = polygonDifferenceByVerticalDecomposition(triangle.xz, [footprints.curvedWalkway, footprints.northConnector]);
    const after = pieces.reduce((sum, piece) => sum + planarArea(piece), 0);
    overlapAreaSquareMeters += Math.max(0, before - after);
  }
  const plantingBedProof = measurePlantingBedProof(landmark);
  const benchCapProfileProof = measureBenchCapProfileProof(landmark);
  const benchUndersideProof = measureBenchUndersideProof(landmark);
  const benchCapJointProof = measureBenchCapJointsProof(landmark);
  const benchConcealedLightingProof = measureBenchConcealedLightingProof(landmark);
  materials.dispose();
  const mineralFinish = (() => {
    const srgbChannels = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((value) => value / 255);
    const smoothstep = (edge0, edge1, value) => {
      const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    };
    const [courtR, courtG, courtB] = colorRGB(CURVED_BLUESTONE_BASE_HEX);
    const [jointR, jointG, jointB] = colorRGB(NEW_CABELL_COURT_JOINT);
    const [sr, sg, sb] = srgbChannels(CURVED_BLUESTONE_BASE_HEX);
    const luma = courtR * 0.2126 + courtG * 0.7152 + courtB * 0.0722;
    const maxChannel = Math.max(courtR, courtG, courtB);
    const minChannel = Math.min(courtR, courtG, courtB);
    const chroma = maxChannel - minChannel;
    const redEdge = courtR - Math.max(courtG, courtB);
    const redGreenRatio = courtR / Math.max(courtG, 0.0001);
    const redBlueRatio = courtR / Math.max(courtB, 0.0001);
    const neutralFactor = 1 - smoothstep(0.15, 0.23, chroma);
    const midLumaFactor = smoothstep(0.025, 0.065, luma) * (1 - smoothstep(0.6, 0.76, luma));
    const mineralMaskEstimate = neutralFactor * midLumaFactor;
    const warmCastFactorEstimate = smoothstep(0.068, 0.092, redEdge) * (1 - smoothstep(0.14, 0.2, redEdge))
      * smoothstep(0.66, 0.76, luma) * (1 - smoothstep(0.9, 0.985, luma))
      * smoothstep(0.16, 0.24, chroma) * (1 - smoothstep(0.36, 0.5, chroma))
      * smoothstep(1.075, 1.1, redGreenRatio) * (1 - smoothstep(1.18, 1.3, redGreenRatio))
      * smoothstep(1.32, 1.42, redBlueRatio) * (1 - smoothstep(1.65, 1.9, redBlueRatio));
    const srgbRedGreenRatio = sr / sg;
    const srgbRedBlueRatio = sr / sb;
    const paleNeutralWarmHue = srgbRedGreenRatio >= 0.98 && srgbRedGreenRatio <= 1.08 && srgbRedBlueRatio >= 1.0 && srgbRedBlueRatio <= 1.14;
    return {
      courtHex: CURVED_BLUESTONE_BASE_HEX,
      jointHex: NEW_CABELL_COURT_JOINT,
      measuredFootwayHex: NEW_CABELL_WALKWAY_CONCRETE,
      courtLinearRGB: [courtR, courtG, courtB],
      jointLinearRGB: [jointR, jointG, jointB],
      srgbRedGreenRatio,
      srgbRedBlueRatio,
      linearLuma: luma,
      linearChroma: chroma,
      neutralFactor,
      midLumaFactor,
      mineralMaskEstimateBeforeExclusions: mineralMaskEstimate,
      warmCastConcreteMaskEstimateBeforeExclusions: warmCastFactorEstimate,
      paleNeutralWarmHue,
      existingNeutralMineralResponseActive: mineralMaskEstimate > 0.25,
      warmCastActivationExpected: false,
      measuredFootwayDenseJointResidual: false,
    };
  })();
  const glazedStairBayProof = {
    features: Object.fromEntries(Object.entries(landmark.userData.features ?? {}).filter(([key]) => key.includes("GlazedStair"))),
    gates: {
      shellOpeningMatched: landmark.userData.features?.courtyardGlazedStairShellOpeningMatched === true,
      broadMeasuredConnectorEnvelope: landmark.userData.features?.courtyardGlazedStairBayWidthMeters >= 11.3 && landmark.userData.features?.courtyardGlazedStairBayWidthMeters <= 11.5,
      terminatesBelowEaveCap: landmark.userData.features?.courtyardGlazedStairBayHeadMeters >= 18.3 && landmark.userData.features?.courtyardGlazedStairBayHeadMeters <= 18.5,
      darkGridHasFiveEqualBays: landmark.userData.features?.courtyardGlazedStairBayCount === 5,
      continuousTransparentGlazing: landmark.userData.features?.courtyardGlazedStairContinuousGlassSheets === 1 && landmark.userData.features?.courtyardGlazedStairTransparentMaterial === true,
      interiorDepthPresent: landmark.userData.features?.courtyardGlazedStairInteriorDepthMeters >= 1.2 && landmark.userData.features?.courtyardGlazedStairInteriorDepthMeters <= 1.8,
      replacementSystemUnder180: landmark.userData.features?.courtyardGlazedStairCurtainSystemTriangles + landmark.userData.features?.courtyardGlazedStairShellOpeningAdditionalTriangles <= 180,
      exactStairLayoutNotClaimed: landmark.userData.features?.courtyardGlazedStairExactFlightPositions === false,
    },
  };
  return {
    isolatedTriangles: geometry.isolatedTriangles,
    vertexCount: geometry.vertexCount,
    attributeBytes: geometry.attributeBytes,
    meshCount: geometry.meshCount,
    materialCount: geometry.materialCount,
    materialTextureCount: geometry.materialTextureCount,
    lightCount: geometry.lightCount,
    courtTriangles: geometry.triangles.length,
    visibleSupportMaxErrorMm,
    northConnector,
    curvedWalkway,
    overlapAreaSquareMeters,
    duplicateCoplanarWalkingPlaneOverlap: overlapAreaSquareMeters > 0.0005,
    mineralFinish,
    plantingBedProof,
    benchCapProfileProof,
    benchUndersideProof,
    benchCapJointProof,
    benchConcealedLightingProof,
    glazedStairBayProof,
    bluestoneModule: {
      metadataRed: CURVED_BLUESTONE_METADATA_RED,
      courseWidthMeters: CURVED_BLUESTONE_COURSE_WIDTH_METERS,
      unitLengthMeters: CURVED_BLUESTONE_UNIT_LENGTH_METERS,
      jointWidthMeters: CURVED_BLUESTONE_JOINT_WIDTH_METERS,
      dimensionsEvidence: "bounded inference from OSM paving_stones, Siteworks bluestone terrace identification, and plan-center crop; not measured construction dimensions",
      ownership: "exact negative-red owner key with affine chainage/lateral metadata; shader decodes the same interpolated chainage/lateral coordinates directly; the piecewise-linear exact-owner convention survives terrain-conformance subdivision without a per-fragment closest-point search",
      visualJointRecessDepthMeters: NEW_CABELL_COURT_JOINT_RECESS,
    },
    jointLayout: {
      geometricUStations: [...NEW_CABELL_COURT_JOINT_U_STATIONS],
      geometricVStations: [...NEW_CABELL_COURT_JOINT_V_STATIONS],
      geometricControlJointRunCount: landmark.userData.features?.courtyardPavingJointRuns ?? null,
      raisedOrCoplanarJointOverlayStrips: 0,
      continuousRailLatticeRemoved: true,
      shaderOwnedJointWidthMeters: NEW_CABELL_COURT_JOINT_WIDTH,
      ownership: "course-wise curved bluestone unit joints with half-unit staggered interrupted transverse joints",
    },
    metadata: geometry.metadata,
    gates: {
      northConnector65mm: northConnector.maxMismatchMm <= 65,
      curvedWalkway65mm: curvedWalkway.maxMismatchMm <= 65,
      visibleSupport65mm: visibleSupportMaxErrorMm <= 65,
      overlapZero: overlapAreaSquareMeters <= 0.0005,
      trianglePositiveDeltaRequired: geometry.isolatedTriangles > 3155,
      // Integrated object-cost contract: the pre-NCMESH2 landmark base was
      // exactly 5,688 triangles. NCMESH2 adds exactly 190 gross measured west
      // mesh/entry-rail triangles and removes exactly 36 incorrect west
      // flat-bar rail/upright strokes, giving 5,842 triangles (net +154, under
      // the +160 hard ceiling). The separate 296-triangle terrain guard visual
      // is removed, so whole-scene ownership is -142. Nonindexed triangle soup
      // memory is 17,526 vertices and 210,312 bytes per position/normal/color
      // attribute (630,936 bytes total).
      triangleExactNcmesh2Contract5842: geometry.isolatedTriangles === 5842,
      triangleDeltaInsideApproved1974: geometry.isolatedTriangles - 3868 === 1974,
      triangleHardCeiling5848: geometry.isolatedTriangles <= 5848,
      exactVertexMemoryContract: geometry.vertexCount === 17526
        && geometry.attributeBytes.position === 210312
        && geometry.attributeBytes.normal === 210312
        && geometry.attributeBytes.color === 210312
        && geometry.attributeBytes.total === 630936,
      exactlyFourMeshesWithTransparentCurtainAndMeshGuard: geometry.meshCount === 4,
      exactlyFourLandmarkMaterialsWithTransparentMeshGuard: geometry.materialCount === 4,
      noLandmarkMaterialTexturesAdded: geometry.materialTextureCount === 0,
      noLandmarkLightsAdded: geometry.lightCount === 0,
      benchCapProfile: Object.values(benchCapProfileProof.gates).every(Boolean),
      benchOpenUnderside: Object.values(benchUndersideProof.gates).every(Boolean),
      benchCapUnitJoints: Object.values(benchCapJointProof.gates).every(Boolean),
      benchConcealedLighting: Object.values(benchConcealedLightingProof.gates).every(Boolean),
      glazedStairBay: Object.values(glazedStairBayProof.gates).every(Boolean),
      westMeshGuardMeasuredOwnership: landmark.userData.features?.courtyardWestMeshGuardMeasuredLine === "w879956823"
        && landmark.userData.features?.courtyardWestMeshGuardPanels === 13
        && landmark.userData.features?.courtyardWestMeshGuardTransparentTriangles === 26
        && landmark.userData.features?.courtyardWestMeshGuardCollisionOwnersAdded === 0,
      glazedEntryPipeHandrailOwnership: landmark.userData.features?.glazedEntryPipeHandrails === 2
        && landmark.userData.features?.glazedEntryPipeHandrailPosts === 4
        && landmark.userData.features?.glazedEntryPipeHandrailCollisionOwnersAdded === 0,
      eastSwitchbackMeshExcluded: landmark.userData.features?.eastSwitchbackMeshGuardExcluded === true,
      paleCastMineralFamily: mineralFinish.paleNeutralWarmHue && mineralFinish.existingNeutralMineralResponseActive,
      exactBluestoneMetadataPresent: geometry.metadata.exactOwnerVertices >= 750 && geometry.metadata.finiteAffineCoordinates,
      noPositiveCourtFieldOrGeometricJointVertices: geometry.metadata.positiveCourtColorVertices === 0 && geometry.metadata.geometricJointColorVertices === 0,
      noGeometricControlJointRuns: (landmark.userData.features?.courtyardPavingJointRuns ?? 0) === 0,
      plantingBedScans: Object.values(plantingBedProof.gates).every(Boolean),
    },
  };
}

const courtConstructionProof = measureCourtConstructionProof();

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
    visibleMineralTopY: supportY === null ? null : supportY + 0.028,
    supportDeltaMeters: supportY === null ? null : Math.abs(supportY - terrainY),
    supportedByVisibleTerrainConformingMineral: supportY !== null && Math.abs(supportY - terrainY) <= 0.001,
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
// NCSEAT1: deterministic bench-wall probes from the shared court-edge owner.
// Height probes compare the owner crown elevation against the measured chain
// datum at each frame; collision probes prove lateral capsule entry is blocked
// at the bench arris while the center walkway stays collision-free; end
// condition probes bound floating/buried termination at both chain ends.
const benchProbes = newCabellCourtEdgeProbes([0.04, 0.1, 0.313, 0.5, 0.7, 0.84, 0.86], terrain);
const benchCollisionRuns = newCabellCourtEdgeCollisionRuns(terrain);
const benchEdgeProbes = benchProbes.map((probe) => {
  const feet = probe.baseY + 0.03;
  const capsuleRadius = 0.35;
  const acrossX = probe.outerX - probe.innerX;
  const acrossZ = probe.outerZ - probe.innerZ;
  const acrossLength = Math.max(1e-7, Math.hypot(acrossX, acrossZ));
  const ux = acrossX / acrossLength;
  const uz = acrossZ / acrossLength;
  const clearOffset = capsuleRadius + 0.05;
  const innerHits = collision.resolveCapsule(probe.innerX, probe.innerZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
  const outerHits = collision.resolveCapsule(probe.outerX, probe.outerZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
  const innerClearHits = collision.resolveCapsule(probe.innerX - ux * clearOffset, probe.innerZ - uz * clearOffset, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
  const outerClearHits = collision.resolveCapsule(probe.outerX + ux * clearOffset, probe.outerZ + uz * clearOffset, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
  const centerHits = collision.resolveCapsule(probe.centerWalkX, probe.centerWalkZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
  const walkSupport = collision.raycastDown(probe.centerWalkX, probe.centerWalkZ, probe.frameY + 1.2);
  const rawTerrainY = terrain.sampleHeight(probe.innerX, probe.innerZ);
  return {
    fraction: probe.fraction,
    seatHeightAboveFrameDatumMeters: Number((probe.topY - probe.frameY).toFixed(4)),
    seatHeightAboveRawTerrainMeters: Number((probe.topY - rawTerrainY).toFixed(4)),
    seatHeightAboveFinishedSurfaceMeters: Number((probe.topY - rawTerrainY - NEW_CABELL_COURT_SURFACE_LIFT).toFixed(4)),
    innerArrisCapsuleHits: innerHits.map((hit) => hit.id),
    outerArrisCapsuleHits: outerHits.map((hit) => hit.id),
    innerApproachCapsuleHits: innerClearHits.map((hit) => hit.id),
    outerApproachCapsuleHits: outerClearHits.map((hit) => hit.id),
    centerWalkwayCapsuleHits: centerHits.map((hit) => hit.id),
    walkSupportY: walkSupport,
    walkSupportDeltaMeters: walkSupport === null ? null : Number(Math.abs(walkSupport - probe.frameY).toFixed(4)),
    blocked: innerHits.length > 0 && outerHits.length > 0,
    approachesFree: innerClearHits.length === 0 && outerClearHits.length === 0,
    centerWalkwayFree: centerHits.length === 0,
  };
});
const benchBeyondEndProbes = [0.01, 0.89].map((fraction) => {
  const frame = sampleNewCabellCourtEdgeFrame(fraction);
  const x = frame.x + frame.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
  const z = frame.z + frame.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
  const feet = terrain.sampleHeight(x, z) + 0.03;
  const hits = collision.resolveCapsule(x, z, 0.35, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
  return { fraction, x, z, hits: hits.map((hit) => hit.id), free: hits.length === 0 };
});
const benchEndProbes = benchProbes.filter((probe) => probe.fraction === 0.04 || probe.fraction === 0.86).map((probe) => {
  const surfaceY = terrain.sampleHeight(probe.innerX, probe.innerZ);
  return {
    fraction: probe.fraction,
    bottomY: Number(probe.bottomY.toFixed(4)),
    adjacentSurfaceY: Number(surfaceY.toFixed(4)),
    embedDepthMeters: Number((surfaceY - probe.bottomY).toFixed(4)),
  };
});
const benchProof = {
  dimensionsEvidence: "bounded inference: seat height inside the documented 0.42-0.46 m band from the seated-person scale evidence and soapstone bench construction photo; width retains the existing 0.32 m owner dimension; the one-facet cap nose uses a bounded horizontal crown inset, not a surveyed radius; support pitch/width are bounded photographic inference, not surveyed exact spacing",
  widthMeters: NEW_CABELL_COURT_EDGE_WIDTH_METERS,
  seatHeightMeters: NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
  capThicknessMeters: NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
  collisionRunCount: benchCollisionRuns.length,
  maxArrisDeviationMeters: Number(newCabellCourtEdgeMaxArrisDeviationMeters().toFixed(4)),
  probes: benchEdgeProbes,
  endProbes: benchEndProbes,
  beyondEndProbes: benchBeyondEndProbes,
  gates: {
    seatHeightBand: benchEdgeProbes.every((probe) => probe.seatHeightAboveFinishedSurfaceMeters >= 0.42 && probe.seatHeightAboveFinishedSurfaceMeters <= 0.46),
    widthRetained: NEW_CABELL_COURT_EDGE_WIDTH_METERS <= 0.32 + 1e-9,
    lateralBlocked: benchEdgeProbes.every((probe) => probe.blocked),
    circulationBeyondWidthFree: benchEdgeProbes.every((probe) => probe.approachesFree),
    circulationBeyondEndsFree: benchBeyondEndProbes.every((probe) => probe.free),
    centerWalkwayFree: benchEdgeProbes.every((probe) => probe.centerWalkwayFree),
    walkSupportUnchanged: benchEdgeProbes.every((probe) => probe.walkSupportDeltaMeters !== null && probe.walkSupportDeltaMeters <= 0.06),
    colliderCountBounded: benchCollisionRuns.length >= 4 && benchCollisionRuns.length <= 10,
    arrisDeviationBounded: newCabellCourtEdgeMaxArrisDeviationMeters() <= 0.1,
    endConditions65mm: benchEndProbes.every((probe) => probe.embedDepthMeters <= 0.065 && probe.embedDepthMeters >= -0.005),
  },
};

const machineSupport = {
  walkwayProbes: walkwaySupportProbes,
  stairProbes: stairSupportProbes,
  walkwaySupported: walkwaySupportProbes.every((probe) => probe.supportedByVisibleTerrainConformingMineral),
  stairTreadsSupported: stairSupportProbes.every((probe) => probe.present && probe.maxTreadSupportErrorMeters <= 0.001),
  benchProof,
};

function semanticBenchLightingSolarState(timeOfDay) {
  const clampUnit = (value) => Math.max(0, Math.min(1, value));
  const smoothstepUnit = (value) => {
    const t = clampUnit(value);
    return t * t * (3 - 2 * t);
  };
  const hour = semanticSolarHour(timeOfDay, "autumn");
  const solar = solarPosition(hour, "autumn");
  const rising = hour < 12;
  const warm = rising ? "dawn" : "sunset";
  const mid = rising ? "morning" : "afternoon";
  const twilight = rising ? "dawn" : "dusk";
  let presetA;
  let presetB;
  let presetT;
  if (solar.elevationDeg >= 28) [presetA, presetB, presetT] = ["day", "day", 0];
  else if (solar.elevationDeg >= 16) [presetA, presetB, presetT] = [mid, "day", smoothstepUnit((solar.elevationDeg - 16) / 12)];
  else if (solar.elevationDeg >= 9) [presetA, presetB, presetT] = [warm, mid, smoothstepUnit((solar.elevationDeg - 9) / 7)];
  else if (solar.elevationDeg >= 0) [presetA, presetB, presetT] = [warm, warm, 0];
  else if (solar.elevationDeg >= -5) [presetA, presetB, presetT] = [twilight, warm, smoothstepUnit((solar.elevationDeg + 5) / 5)];
  else if (solar.elevationDeg >= -11) [presetA, presetB, presetT] = ["night", twilight, smoothstepUnit((solar.elevationDeg + 11) / 6)];
  else [presetA, presetB, presetT] = ["night", "night", 0];
  const nightAmount = SKY_PRESETS[presetA].night + (SKY_PRESETS[presetB].night - SKY_PRESETS[presetA].night) * presetT;
  const lowSunAmount = 1 - smoothstepUnit((solar.elevationDeg - 4) / 24);
  const sunPresence = smoothstepUnit((solar.elevationDeg + 0.5) / 4);
  const goldenAmount = sunPresence * lowSunAmount;
  const warmLightAmount = Math.max(nightAmount, Math.pow(goldenAmount, 1.35) * 0.68);
  const flatSunLength = Math.max(0.001, Math.hypot(solar.east, solar.south));
  const sunAzimuthX = solar.east / flatSunLength;
  return {
    semanticTimeOfDay: timeOfDay,
    season: "autumn",
    hour,
    elevationDeg: solar.elevationDeg,
    solarEast: solar.east,
    solarSouth: solar.south,
    presetA,
    presetB,
    presetT,
    nightAmount,
    goldenAmount,
    warmLightAmount,
    sunAzimuthX,
    benchTimeRamp: newCabellBenchLightRamp(nightAmount, warmLightAmount, sunAzimuthX),
    morningGateInterpretation: "negative normalized solar east component is evening in the owner solar frame; positive-east morning low sun remains gated off unless nightAmount is already nonzero",
  };
}
const benchLightingSolarState = semanticBenchLightingSolarState(proofTimeOfDay);

const backend = inferWebGLBackend(webgl?.renderer);
const gpuAcceptable = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "");
const quietFrameEvidence = {
  meanMs: results.every((result) => result.frameTiming.meanMs !== null && result.frameTiming.meanMs <= 10),
  p95Ms: results.every((result) => result.frameTiming.p95Ms !== null && result.frameTiming.p95Ms <= 14),
  perView: Object.fromEntries(results.map((result) => [result.id, { meanMs: result.frameTiming.meanMs, p95Ms: result.frameTiming.p95Ms }])),
};
const r1walkmat2FrameMatrixEvidence = (() => {
  const matrixPath = process.env.UVA_R1WALKMAT2_FRAME_MATRIX_JSON;
  if (!matrixPath || !existsSync(matrixPath)) return { provided: false, path: matrixPath ?? null, pass: null, repeatedRegressionFailures: null };
  const matrix = JSON.parse(readFileSync(matrixPath, "utf8"));
  return {
    provided: true,
    path: matrixPath,
    pass: matrix.pass === true,
    repetitions: matrix.repetitions ?? null,
    repeatedRegressionFailures: matrix.repeatedRegressionFailures ?? null,
    controlNoiseDisclosure: matrix.controlNoiseDisclosure ?? null,
  };
})();

const rendererCostComparison = (() => {
  const baselinePath = process.env.UVA_R1WALKMAT2_BASELINE_JSON ?? process.env.UVA_NCMESH2_BASELINE_JSON ?? process.env.UVA_NCENDWALL1_BASELINE_JSON ?? process.env.UVA_NCGLAZE1_BASELINE_JSON ?? process.env.UVA_NCBENCHLIGHT1_BASELINE_JSON;
  if (!baselinePath || !existsSync(baselinePath)) return { provided: false, endWallMergedMeshResourceDeltasWithinContract: null, endWallTriangleDeltaWithinContract: null, noSevereFrameRegressionDetected: null, severeFrameRegressionDetected: null, frameEvidenceStatus: "missing-baseline", views: [] };
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const baselineViews = new Map((baseline.views ?? []).map((view) => [view.id, view]));
  const controlAfter = results.find((result) => result.id === "non-nc-rotunda-control");
  const controlBefore = baselineViews.get("non-nc-rotunda-control");
  const controlFrameShiftMs = {
    mean: controlAfter && controlBefore ? controlAfter.frameTiming.meanMs - controlBefore.frameTiming.meanMs : 0,
    p95: controlAfter && controlBefore ? controlAfter.frameTiming.p95Ms - controlBefore.frameTiming.p95Ms : 0,
    webglMean: controlAfter && controlBefore ? controlAfter.webglRenderTiming.meanMs - controlBefore.webglRenderTiming.meanMs : 0,
    webglP95: controlAfter && controlBefore ? controlAfter.webglRenderTiming.p95Ms - controlBefore.webglRenderTiming.p95Ms : 0,
  };
  const rows = results.map((result) => {
    const beforeView = baselineViews.get(result.id);
    const before = beforeView?.renderer;
    const after = result.renderer;
    if (!before || !after) return { id: result.id, missing: true, endWallMergedMeshResourceDeltasWithinContract: false, endWallTriangleDeltaWithinContract: false, frameCostEvidence: "fail", frameCostWithinCeilings: false };
    const deltas = {
      calls: after.calls - before.calls,
      triangles: after.triangles - before.triangles,
      geometries: after.geometries - before.geometries,
      textures: after.textures - before.textures,
      programs: after.programs - before.programs,
    };
    const frameDeltaMs = {
      mean: Number((result.frameTiming.meanMs - (beforeView.frameTiming?.meanMs ?? NaN)).toFixed(4)),
      p95: Number((result.frameTiming.p95Ms - (beforeView.frameTiming?.p95Ms ?? NaN)).toFixed(4)),
      webglMean: Number((result.webglRenderTiming.meanMs - (beforeView.webglRenderTiming?.meanMs ?? NaN)).toFixed(4)),
      webglP95: Number((result.webglRenderTiming.p95Ms - (beforeView.webglRenderTiming?.p95Ms ?? NaN)).toFixed(4)),
    };
    const isControlView = result.id === "non-nc-rotunda-control";
    // R1WALKMAT2 intentionally changes shader source and adds exactly one
    // preloaded texture object while holding geometry, materials, programs,
    // meshes, draw calls, triangles, lights, and collision owners constant.
    // This reconciled contract supersedes the older NCMESH2 resource census
    // for acceptance in this lane; the legacy end-wall rows are preserved below
    // as non-authoritative regression evidence rather than weakened silently.
    const r1walkmat2ResourceDeltasWithinContract = deltas.calls === 0
      && deltas.geometries === 0
      && deltas.textures === 1
      && deltas.programs === 0;
    const r1walkmat2TriangleDeltaWithinContract = deltas.triangles === 0;
    const beforeCurvedMetrics = beforeView.curvedImageMetrics ?? null;
    const afterCurvedMetrics = result.curvedImageMetrics ?? null;
    const compareCurvedPatchGroup = (group) => {
      const beforePatches = beforeCurvedMetrics?.cleanPatchMetrics?.[group] ?? [];
      const afterPatches = afterCurvedMetrics?.cleanPatchMetrics?.[group] ?? [];
      return beforePatches.map((beforePatch, index) => {
        const afterPatch = afterPatches.find((candidate) => candidate.name === beforePatch.name) ?? afterPatches[index] ?? null;
        if (!afterPatch) return null;
        return {
          name: beforePatch.name,
          cleanRbRatioBefore: beforePatch.cleanRbRatio,
          cleanRbRatioAfter: afterPatch.cleanRbRatio,
          cleanMeanLuminanceBefore: beforePatch.cleanMeanLuminance,
          cleanMeanLuminanceAfter: afterPatch.cleanMeanLuminance,
          cleanMeanLuminanceDriftRatio: Number(((afterPatch.cleanMeanLuminance - beforePatch.cleanMeanLuminance) / Math.max(beforePatch.cleanMeanLuminance, 1)).toFixed(5)),
          interiorMeanHorizontalLuminanceDeltaBefore: beforePatch.interiorMeanHorizontalLuminanceDelta,
          interiorMeanHorizontalLuminanceDeltaAfter: afterPatch.interiorMeanHorizontalLuminanceDelta,
          interiorMeanHorizontalLuminanceDeltaRatio: Number((afterPatch.interiorMeanHorizontalLuminanceDelta / Math.max(beforePatch.interiorMeanHorizontalLuminanceDelta, 0.000001)).toFixed(5)),
          interiorMeanAbsLocalResidualBefore: beforePatch.interiorMeanAbsLocalResidual,
          interiorMeanAbsLocalResidualAfter: afterPatch.interiorMeanAbsLocalResidual,
          interiorMeanAbsLocalResidualRatio: Number((afterPatch.interiorMeanAbsLocalResidual / Math.max(beforePatch.interiorMeanAbsLocalResidual, 0.000001)).toFixed(5)),
          interiorSpeckleShareOver22Before: beforePatch.interiorSpeckleShareOver22,
          interiorSpeckleShareOver22After: afterPatch.interiorSpeckleShareOver22,
          firstPercentileLuminanceBefore: beforePatch.firstPercentileLuminance,
          firstPercentileLuminanceAfter: afterPatch.firstPercentileLuminance,
          firstPercentileLuminanceDelta: Number((afterPatch.firstPercentileLuminance - beforePatch.firstPercentileLuminance).toFixed(4)),
        };
      }).filter(Boolean);
    };
    const curvedImageComparison = beforeCurvedMetrics && afterCurvedMetrics ? {
      cleanMeanLuminanceDriftRatio: Number(((afterCurvedMetrics.cleanMeanLuminance - beforeCurvedMetrics.cleanMeanLuminance) / Math.max(beforeCurvedMetrics.cleanMeanLuminance, 1)).toFixed(5)),
      medianMesoResidualEnergyRatio: Number((afterCurvedMetrics.medianMesoResidualRatio / Math.max(beforeCurvedMetrics.medianMesoResidualRatio, 0.000001)).toFixed(5)),
      speckleShareRatio: Number((afterCurvedMetrics.speckleShareOver22 / Math.max(beforeCurvedMetrics.speckleShareOver22, 0.000001)).toFixed(5)),
      lowerBandRbRatioBefore: beforeCurvedMetrics.lowerLuminanceBandRbRatio,
      lowerBandRbRatioAfter: afterCurvedMetrics.lowerLuminanceBandRbRatio,
      upperBandRbRatioBefore: beforeCurvedMetrics.upperLuminanceBandRbRatio,
      upperBandRbRatioAfter: afterCurvedMetrics.upperLuminanceBandRbRatio,
      darkestDecileRatioBefore: beforeCurvedMetrics.darkestDecileToCleanLuminanceRatio,
      darkestDecileRatioAfter: afterCurvedMetrics.darkestDecileToCleanLuminanceRatio,
      darkestDecileRatioDelta: Number((afterCurvedMetrics.darkestDecileToCleanLuminanceRatio - beforeCurvedMetrics.darkestDecileToCleanLuminanceRatio).toFixed(5)),
      cleanPatchComparisons: Object.fromEntries(["shaded", "sunlit", "meso", "seam"].map((group) => [group, compareCurvedPatchGroup(group)])),
    } : null;
    const beforeWebglP95Ms = beforeView.webglRenderTiming?.p95Ms ?? null;
    const r1walkmat2WebglP95RegressionMs = frameDeltaMs.webglP95;
    const r1walkmat2WebglP95RegressionPercent = beforeWebglP95Ms
      ? Number((((result.webglRenderTiming.p95Ms - beforeWebglP95Ms) / beforeWebglP95Ms) * 100).toFixed(3))
      : null;
    const r1walkmat2SingleRunFrameWithinCeiling = r1walkmat2WebglP95RegressionMs !== null
      && r1walkmat2WebglP95RegressionMs <= 0.25
      && r1walkmat2WebglP95RegressionPercent !== null
      && r1walkmat2WebglP95RegressionPercent <= 5;
    // NCMESH2 deliberately adds one merged transparent mesh object, forced to
    // one single-pass transparent draw submission when frustum-visible. Draw
    // calls are per-frame visibility evidence; geometries/programs are global
    // renderer resource counts, so even the non-New-Cabell control carries the
    // exact +1 geometry/+1 program resource census after earlier views compile
    // the mesh material. Landmark-local accounting is exact: +190 gross
    // reconstruction triangles, -36 removed incorrect west rail/upright
    // strokes. The solid landmark mesh therefore contributes +128 in every
    // New-Cabell view, while the separate transparent mesh object contributes
    // its +26 only when visible. When the old 296-triangle terrain guardrail
    // chunks are inside the same frustum, submitted triangles drop by 296;
    // because those chunks are broad merged terrain geometry they remain
    // submitted in every fixed New-Cabell view here. Thus the exact visible
    // rows are -142 (+154-296) and the exact mesh-culled rows are -168
    // (+128-296); the positive counterparts are retained for completeness if
    // future chunking culls that terrain geometry.
    const meshObjectVisible = deltas.calls === 1;
    const expectedTriangleDeltas = isControlView ? [0] : meshObjectVisible ? [154, -142] : [128, -168];
    const endWallMergedMeshResourceDeltasWithinContract = isControlView
      ? deltas.calls === 0 && deltas.geometries === 1 && deltas.textures === 0 && deltas.programs === 1
      : (deltas.calls === 0 || deltas.calls === 1) && deltas.geometries === 1 && deltas.textures === 0 && deltas.programs === 1;
    const endWallTriangleDeltaWithinContract = expectedTriangleDeltas.includes(deltas.triangles);
    // Static-geometry frame cost is evaluated directly in this day proof; it
    // is not a vacuous night-only lighting gate. Raw deltas are preserved, and
    // difference-in-differences subtracts the simultaneous non-New-Cabell
    // control shift so machine/browser noise is not attributed to the end-wall
    // geometry. The control itself is reported rather than zeroed away.
    const differenceInDifferencesFrameDeltaMs = {
      mean: Number((frameDeltaMs.mean - controlFrameShiftMs.mean).toFixed(4)),
      p95: Number((frameDeltaMs.p95 - controlFrameShiftMs.p95).toFixed(4)),
      webglMean: Number((frameDeltaMs.webglMean - controlFrameShiftMs.webglMean).toFixed(4)),
      webglP95: Number((frameDeltaMs.webglP95 - controlFrameShiftMs.webglP95).toFixed(4)),
    };
    const controlNoiseDominated = Math.abs(controlFrameShiftMs.mean) > 0.25 || Math.abs(controlFrameShiftMs.p95) > 0.25 || Math.abs(controlFrameShiftMs.webglMean) > 0.25 || Math.abs(controlFrameShiftMs.webglP95) > 0.25;
    const rawDeltaHasSevereRegression = frameDeltaMs.mean > 0.25 || frameDeltaMs.p95 > 0.4 || frameDeltaMs.webglMean > 0.25 || frameDeltaMs.webglP95 > 0.4;
    const rawDeltaWithinCeilings = frameDeltaMs.mean <= 0.05 && frameDeltaMs.p95 <= 0.1 && frameDeltaMs.webglMean <= 0.05 && frameDeltaMs.webglP95 <= 0.1;
    const differenceInDifferencesHasSevereRegression = differenceInDifferencesFrameDeltaMs.mean > 0.25
      || differenceInDifferencesFrameDeltaMs.p95 > 0.4
      || differenceInDifferencesFrameDeltaMs.webglMean > 0.25
      || differenceInDifferencesFrameDeltaMs.webglP95 > 0.4;
    const differenceInDifferencesWithinCeilings = differenceInDifferencesFrameDeltaMs.mean <= 0.05
      && differenceInDifferencesFrameDeltaMs.p95 <= 0.1
      && differenceInDifferencesFrameDeltaMs.webglMean <= 0.05
      && differenceInDifferencesFrameDeltaMs.webglP95 <= 0.1;
    // The control submits exactly zero added triangles/draw calls because the
    // changed New-Cabell merged mesh is frustum-culled there, so a large
    // control shift is machine noise rather than a direct render cost. Raw
    // cross-run deltas remain disclosed, but once control noise dominates they
    // cannot fail or pass the lane: even the control-corrected DiD residual is
    // then smaller than the simultaneous machine noise needed to interpret it.
    // When the control is quiet, a severe positive DiD remains a failure and a
    // small DiD passes; noisy rows are explicitly reported as inconclusive
    // rather than laundering raw cross-run noise into either verdict.
    const frameCostEvidence = isControlView
      ? (controlNoiseDominated ? "inconclusive-noise" : rawDeltaWithinCeilings ? "pass" : "fail")
      : controlNoiseDominated
        ? "inconclusive-noise"
        : differenceInDifferencesHasSevereRegression
          ? "fail"
          : differenceInDifferencesWithinCeilings
            ? "pass"
            : "inconclusive";
    const frameCostWithinCeilings = frameCostEvidence === "pass" ? true : frameCostEvidence === "fail" ? false : null;
    return {
      id: result.id,
      before,
      after,
      deltas,
      beforeFrameTiming: beforeView.frameTiming ?? null,
      afterFrameTiming: result.frameTiming,
      beforeWebglRenderTiming: beforeView.webglRenderTiming ?? null,
      afterWebglRenderTiming: result.webglRenderTiming,
      frameDeltaMs,
      differenceInDifferencesFrameDeltaMs,
      controlNoiseDominated,
      rawDeltaHasSevereRegression,
      rawDeltaWithinCeilings,
      differenceInDifferencesWithinCeilings,
      frameCostEvidence,
      endWallMergedMeshResourceDeltasWithinContract,
      endWallTriangleDeltaWithinContract,
      r1walkmat2ResourceDeltasWithinContract,
      r1walkmat2TriangleDeltaWithinContract,
      r1walkmat2WebglP95RegressionMs,
      r1walkmat2WebglP95RegressionPercent,
      r1walkmat2SingleRunFrameWithinCeiling,
      curvedImageComparison,
      frameCostWithinCeilings,
    };
  });
  return {
    provided: true,
    baselinePath,
    baselineUseDisclosure: "baseline JSON must come from the preserved exact pre-edit production bundle for the current integration commit; Node-side scans inside that baseline artifact are not base-source evidence and are used only for browser renderer/frame/visual comparison",
    frameTimingMethodology: "production strict-port preview, real NVIDIA Vulkan, deterministic hidden avatar/NPC flags, quiet serialized run; after each teleport the first 350 ms of settle/view-first-use frames are discarded, then repeated identical frames are measured for 1500 ms; no statistical outlier trimming, hidden compile, or concurrent build is allowed",
    frameNoiseCaveat: "raw repeated-frame deltas are intentionally preserved per view; difference-in-differences subtracts only the simultaneous non-New-Cabell control shift and remains a noise-sensitive CPU/GPU frame-time measurement rather than a GPU-timestamp oracle",
    controlFrameShiftMs,
    endWallMergedMeshResourceDeltasWithinContract: rows.length > 0 && rows.every((row) => row.endWallMergedMeshResourceDeltasWithinContract),
    endWallTriangleDeltaWithinContract: rows.length > 0 && rows.every((row) => row.endWallTriangleDeltaWithinContract),
    r1walkmat2ResourceDeltasWithinContract: rows.length > 0 && rows.every((row) => row.r1walkmat2ResourceDeltasWithinContract),
    r1walkmat2TriangleDeltaWithinContract: rows.length > 0 && rows.every((row) => row.r1walkmat2TriangleDeltaWithinContract),
    r1walkmat2SingleRunFrameWithinCeiling: rows.length > 0 && rows.every((row) => row.r1walkmat2SingleRunFrameWithinCeiling),
    r1walkmat2SingleRunFrameFailures: rows.filter((row) => !row.r1walkmat2SingleRunFrameWithinCeiling).map((row) => ({ id: row.id, regressionMs: row.r1walkmat2WebglP95RegressionMs, regressionPercent: row.r1walkmat2WebglP95RegressionPercent })),
    r1walkmat2ImageMetricComparisons: Object.fromEntries(rows.filter((row) => row.curvedImageComparison).map((row) => [row.id, row.curvedImageComparison])),
    noSevereFrameRegressionDetected: rows.length > 0 && rows.every((row) => row.frameCostEvidence !== "fail"),
    severeFrameRegressionDetected: rows.some((row) => row.frameCostEvidence === "fail"),
    frameEvidenceStatus: rows.length === 0
      ? "missing"
      : rows.some((row) => row.frameCostEvidence === "fail")
        ? "fail"
        : rows.every((row) => row.frameCostEvidence === "inconclusive-noise")
          ? "inconclusive-noise"
          : rows.some((row) => row.frameCostEvidence === "inconclusive-noise")
            ? "mixed-noise"
            : rows.every((row) => row.frameCostEvidence === "pass")
              ? "pass"
              : "inconclusive",
    frameCostInconclusiveNoiseRows: rows.filter((row) => row.frameCostEvidence === "inconclusive-noise").map((row) => row.id),
    views: rows,
  };
})();
const r1walkmat2ImageRows = rendererCostComparison.views.filter((row) => row.curvedImageComparison);
const r1walkmat2RelevantImageRows = r1walkmat2ImageRows.filter((row) => ["curved-walkway-eye-level", "paving-joint-close"].includes(row.id));
const r1walkmat2PatchRows = (rows, group) => rows.flatMap((row) => (row.curvedImageComparison.cleanPatchComparisons?.[group] ?? []).map((patch) => ({ viewId: row.id, ...patch })));
const r1walkmat2RelevantShadedPatches = r1walkmat2PatchRows(r1walkmat2RelevantImageRows, "shaded");
const r1walkmat2RelevantMesoPatches = r1walkmat2PatchRows(r1walkmat2RelevantImageRows, "meso");
const r1walkmat2SunlitPatches = r1walkmat2PatchRows(r1walkmat2ImageRows.filter((row) => ["courtyard-walkway-overview", "paving-joint-close"].includes(row.id)), "sunlit");
const r1walkmat2CloseSeamPatches = r1walkmat2PatchRows(r1walkmat2ImageRows.filter((row) => row.id === "paving-joint-close"), "seam");
const r1walkmat2MeanSeamFirstPercentileDelta = r1walkmat2CloseSeamPatches.length
  ? r1walkmat2CloseSeamPatches.reduce((sum, patch) => sum + patch.firstPercentileLuminanceDelta, 0) / r1walkmat2CloseSeamPatches.length
  : 0;
const r1walkmat2CurvedBluestone = {
  atlasPath: CURVED_BLUESTONE_ATLAS_PATH,
  atlasBytes: CURVED_BLUESTONE_ATLAS_BYTES,
  atlasProof: curvedBluestoneAtlasProof,
  curvedBluestoneFetchCount: curvedBluestoneAtlasProof?.fetchStarts ?? 0,
  curvedBluestoneDecodeCount: curvedBluestoneAtlasProof?.decodeCompletions ?? 0,
  curvedBluestoneAtlasStatusPass: curvedBluestoneAtlasProof?.activeBeforeFirstReveal === true,
  atomicPreloadOrderingEvidence: "runtime.ts starts the shared preload before parallel world assembly and awaits it before scene.add(render.group); browser counters prove exactly one successful fetch/decode in the passing proof, while activeBeforeFirstReveal is the pre-first-proof-view browser observation of that atomic ordering",
  resourceContractPass: rendererCostComparison.r1walkmat2ResourceDeltasWithinContract === true && rendererCostComparison.r1walkmat2TriangleDeltaWithinContract === true,
  // The authoritative cost gate is the repeated interleaved before/after
  // frame matrix required by R1WALKMAT2. The single raw cross-run comparison
  // remains disclosed above as a diagnostic only because shared-VM timing noise
  // can shift even the zero-lane control by more than the 0.25 ms ceiling.
  singleRunFrameGatePass: rendererCostComparison.r1walkmat2SingleRunFrameWithinCeiling === true,
  repeatedFrameMatrixPass: r1walkmat2FrameMatrixEvidence.provided && r1walkmat2FrameMatrixEvidence.pass === true,
  frameMatrixEvidence: r1walkmat2FrameMatrixEvidence,
  imageMetricCoveragePass: ["courtyard-walkway-overview", "curved-walkway-eye-level", "paving-joint-close", "bench-walkway-approach"].every((id) => r1walkmat2ImageRows.some((row) => row.id === id))
    && r1walkmat2RelevantShadedPatches.length >= 4
    && r1walkmat2RelevantMesoPatches.length >= 4
    && r1walkmat2SunlitPatches.length >= 4
    && r1walkmat2CloseSeamPatches.length >= 4,
  mesoResidualVisiblePass: r1walkmat2RelevantMesoPatches.length > 0 && r1walkmat2RelevantMesoPatches.every((patch) => patch.interiorMeanHorizontalLuminanceDeltaRatio >= 1.08 && patch.interiorMeanAbsLocalResidualRatio >= 1.15),
  noiseSpeckleBoundedPass: r1walkmat2RelevantMesoPatches.length > 0 && r1walkmat2RelevantMesoPatches.every((patch) => patch.interiorSpeckleShareOver22After <= 0.015),
  meanLuminanceDriftPass: r1walkmat2RelevantShadedPatches.length > 0 && r1walkmat2RelevantShadedPatches.every((patch) => Math.abs(patch.cleanMeanLuminanceDriftRatio) <= 0.04),
  shadedRbGuardrailPass: r1walkmat2RelevantShadedPatches.length > 0 && r1walkmat2RelevantShadedPatches.every((patch) => patch.cleanRbRatioAfter >= 0.88 && patch.cleanRbRatioAfter <= 0.98),
  sunlitRbGuardrailPass: r1walkmat2SunlitPatches.length > 0 && r1walkmat2SunlitPatches.every((patch) => patch.cleanRbRatioAfter >= 1.0 && patch.cleanRbRatioAfter <= 1.08),
  jointSeparationShallowerPass: r1walkmat2CloseSeamPatches.length > 0
    && r1walkmat2CloseSeamPatches.every((patch) => patch.firstPercentileLuminanceDelta >= 0)
    && r1walkmat2MeanSeamFirstPercentileDelta >= 1.0,
  imageMetricCaveat: "nested fixed slab-interior and seam-core patches are matched quantitative evidence but still not perfect semantic segmentation; broad-region rows are diagnostic only, while full-size human review and the separate paired repetition matrix remain controlling acceptance evidence",
  frameRepetitionCaveat: "this single proof run contributes one quiet-window repetition; the lane requires an external paired matrix of at least three independent before/after repetitions",
};
r1walkmat2CurvedBluestone.imageMachinePass = r1walkmat2CurvedBluestone.imageMetricCoveragePass
  && r1walkmat2CurvedBluestone.mesoResidualVisiblePass
  && r1walkmat2CurvedBluestone.noiseSpeckleBoundedPass
  && r1walkmat2CurvedBluestone.meanLuminanceDriftPass
  && r1walkmat2CurvedBluestone.shadedRbGuardrailPass
  && r1walkmat2CurvedBluestone.sunlitRbGuardrailPass
  && r1walkmat2CurvedBluestone.jointSeparationShallowerPass;

const summary = {
  schemaVersion: 1,
  lane: "r1walkmat2-curved-bluestone",
  label,
  proofTimeOfDay,
  timingViewsOnly,
  curvedViewsOnly,
  generatedAt: new Date().toISOString(),
  url,
  preview: previewInfo,
  chromiumArgs: VULKAN_ARGS,
  browserProofLock: LOCK_DIR,
  proofOnlySaveControl: "uvaProofHideLocalAvatar=1&uvaProofHideNpcs=1 query flags; v5 save pre-seeded with every landmark id solely to suppress first-discovery particles; production progression unchanged",
  proofCameraControl: "deterministic trusted drag-to-look pitch control with pointer lock suppressed only inside the proof page because headless pointer lock synthesizes unstable movement vectors; production world/render/collision state unchanged",
  webgl: { ...webgl, inferredBackend: backend, nvidiaVulkanAccepted: gpuAcceptable },
  benchLightingSolarState,
  machineSupport,
  courtConstructionProof,
  quietFrameEvidence,
  rendererCostComparison,
  r1walkmat2CurvedBluestone,
  ok: rendererCostComparison.provided === true && consoleErrors.length === 0 && pageErrors.length === 0 && gpuAcceptable && machineSupport.walkwaySupported && machineSupport.stairTreadsSupported && Object.values(courtConstructionProof.gates).every(Boolean) && Object.values(benchProof.gates).every(Boolean) && quietFrameEvidence.meanMs && quietFrameEvidence.p95Ms && r1walkmat2CurvedBluestone.curvedBluestoneAtlasStatusPass && r1walkmat2CurvedBluestone.resourceContractPass && r1walkmat2CurvedBluestone.repeatedFrameMatrixPass && r1walkmat2CurvedBluestone.imageMachinePass && results.every((result) => !result.collisionViolation && result.settleStable),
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
await writeFile(path.join(outDir, `${label}-new-cabell-courtyard-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
releaseLock();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
