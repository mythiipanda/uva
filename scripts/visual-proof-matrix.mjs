import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import {
  evaluateVisualProofGate,
  expectedMetadataForGate,
  failedChecksSummary,
  parseVisualProofCliArgs,
  resolveCuratedViewDestination,
  VEGETATION_CLOSE_VIEW_TARGET,
  VISUAL_PROOF_ASSERTIONS,
  VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS,
  VISUAL_PROOF_GATES,
  VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS,
  VISUAL_PROOF_SCHEMA_VERSION,
  visualProofUsage,
} from "./lib/visual-proof-gates.ts";
import { selectVegetationCloseViewpoint } from "./lib/visual-proof-vegetation-view.ts";

let cli;
try {
  cli = parseVisualProofCliArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(visualProofUsage());
  process.exit(2);
}

if (cli.help) {
  console.log(visualProofUsage());
  process.exit(0);
}

if (cli.listGates) {
  console.log(JSON.stringify({
    schemaVersion: VISUAL_PROOF_SCHEMA_VERSION,
    assertions: VISUAL_PROOF_ASSERTIONS,
    gates: VISUAL_PROOF_GATES,
  }, null, 2));
  process.exit(0);
}

const url = cli.url;
const outDir = cli.outDir;
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function serializeLandmark(landmark) {
  return landmark ? { id: landmark.id, name: landmark.name, position: [...landmark.position] } : null;
}

function expectedMetadataFor(gate) {
  const metadata = expectedMetadataForGate(gate, world);
  return {
    landmark: serializeLandmark(metadata.landmark),
    aimLandmark: serializeLandmark(metadata.aimLandmark),
    target: gate.kind === "curated-view" && gate.curatedView
      ? {
        kind: "curated-fixed-view",
        landmarkId: gate.landmarkId,
        viewConcept: gate.curatedView.viewConcept,
        requiredCues: [...gate.curatedView.requiredCues],
        playerPlan: [gate.curatedView.playerPlanU, gate.curatedView.playerPlanV],
        targetPlan: [gate.curatedView.targetPlanU, gate.curatedView.targetPlanV],
      }
      : metadata.landmark
      ? {
        kind: "landmark-position",
        landmarkId: metadata.landmark.id,
        x: metadata.landmark.position[0],
        z: metadata.landmark.position[1],
      }
      : {
        kind: "curated-measured-tree-close-view",
        targetTreeId: VEGETATION_CLOSE_VIEW_TARGET.treeId,
        viewConcept: VEGETATION_CLOSE_VIEW_TARGET.viewConcept,
        standoffMeters: VEGETATION_CLOSE_VIEW_TARGET.standoffMeters,
        standoffAngleRadians: VEGETATION_CLOSE_VIEW_TARGET.standoffAngleRadians,
        clusterRadiusMeters: 28,
      },
    aim: metadata.aimLandmark
      ? {
        kind: "landmark-position",
        landmarkId: metadata.aimLandmark.id,
        x: metadata.aimLandmark.position[0],
        z: metadata.aimLandmark.position[1],
      }
      : { kind: "planner-computed-aim" },
  };
}

await mkdir(outDir, { recursive: true });

const collision = createCollisionSystem(world);
const planner = createTeleportPlanner(world, collision);
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => pageErrors.push(err.message));

await page.addInitScript((landmarkIds) => {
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
      discoveredLandmarks: landmarkIds,
      foundMarks: [],
    },
  }));
  window.localStorage.setItem("uva-simulator:save", JSON.stringify({
    version: 4,
    savedAt: new Date(0).toISOString(),
    progress: {
      discoveredLandmarks: landmarkIds,
      foundSevenMarks: [],
      unlockedGlide: false,
      unlockedFoamSaber: false,
      bestTimesMs: {},
      betaBridgePaintIndex: 0,
    },
    gameplay: {
      sevenAwakened: false,
      bucketCompleted: [],
      paintsApplied: 0,
      saberTags: 0,
      saberComboBest: 0,
      emotesUsed: [],
      runsCompleted: [],
      eventsAttended: [],
      echoesFound: [],
      traditionsHonored: [],
      hecklersRepelled: 0,
    },
  }));
}, world.landmarks.map((landmark) => landmark.id));

await page.goto(url, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 20000 });
await page.screenshot({ path: path.join(outDir, "00-menu.png") });
await menuButton.click({ timeout: 60000 });
await page.waitForTimeout(2500);

const vegetationDestination = selectVegetationCloseViewpoint(world, collision);
const views = VISUAL_PROOF_GATES.map((gate) => ({
  gate,
  destination: gate.kind === "curated-view"
    ? resolveCuratedViewDestination(gate, world, collision)
    : gate.landmarkId
    ? planner.destinationFor(gate.landmarkId, 0)
    : vegetationDestination,
}));

const results = [];
for (const [index, { gate, destination }] of views.entries()) {
  const consoleErrorStart = consoleErrors.length;
  const pageErrorStart = pageErrors.length;
  const expected = expectedMetadataFor(gate);

  if (!destination) {
    const consoleDelta = consoleErrors.slice(consoleErrorStart);
    const pageDelta = pageErrors.slice(pageErrorStart);
    const evaluation = evaluateVisualProofGate(gate, world, {
      destination: null,
      player: null,
      renderer: null,
      screenshotBytes: null,
      collisionCircleHits: null,
      collisionCapsuleHits: null,
      grounding: null,
      consoleErrorCount: consoleDelta.length,
      pageErrorCount: pageDelta.length,
    });
    results.push({
      id: gate.id,
      ok: evaluation.pass,
      pass: evaluation.pass,
      kind: gate.kind,
      note: gate.note,
      humanReview: gate.humanReview,
      error: "no collision-safe destination",
      expected,
      screenshot: null,
      destination: null,
      grounding: null,
      player: null,
      renderer: null,
      errors: {
        console: { count: consoleDelta.length, messages: consoleDelta },
        page: { count: pageDelta.length, messages: pageDelta },
      },
      checks: evaluation.checks,
    });
    continue;
  }

  let aimX = destination.aimX;
  let aimZ = destination.aimZ;
  if (gate.aimLandmarkId) {
    const aim = world.landmarks.find((landmark) => landmark.id === gate.aimLandmarkId);
    if (aim) [aimX, aimZ] = aim.position;
  }
  const yaw = yawToward(destination.x, destination.z, aimX, aimZ);
  const immediateGrounding = await page.evaluate(async ({ x, z, yaw: nextYaw, groundY, probeTimeoutMs }) => {
    const perf = window.__UVA_PERF__;
    if (!perf || typeof perf.teleport !== "function") {
      return {
        hookAvailable: false,
        playerY: null,
        groundErrorMeters: null,
        firstFramePlayerY: null,
        firstFrameGroundErrorMeters: null,
        firstFrameProbeTimedOut: false,
      };
    }
    const readPlayer = () => typeof perf.getPlayer === "function" ? perf.getPlayer() : null;
    perf.teleport(x, z, nextYaw, groundY);
    const player = readPlayer();
    const firstFrame = await new Promise((resolve) => {
      const timeout = window.setTimeout(() => resolve({ player: null, timedOut: true }), probeTimeoutMs);
      window.requestAnimationFrame(() => {
        window.clearTimeout(timeout);
        resolve({ player: readPlayer(), timedOut: false });
      });
    });
    return {
      hookAvailable: true,
      playerY: player?.y ?? null,
      groundErrorMeters: player ? Math.abs(player.y - groundY) : null,
      firstFramePlayerY: firstFrame.player?.y ?? null,
      firstFrameGroundErrorMeters: firstFrame.player ? Math.abs(firstFrame.player.y - groundY) : null,
      firstFrameProbeTimedOut: firstFrame.timedOut,
    };
  }, {
    x: destination.x,
    z: destination.z,
    yaw,
    groundY: destination.groundY,
    probeTimeoutMs: VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS,
  });
  await page.waitForTimeout(VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS);
  const filename = `${String(index + 1).padStart(2, "0")}-${gate.id}.png`;
  const screenshotPath = path.join(outDir, filename);
  await page.screenshot({ path: screenshotPath, timeout: 60000 });
  const screenshotStats = await stat(screenshotPath);
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const destinationState = {
    ...destination,
    x: destination.x,
    z: destination.z,
    yaw,
    targetX: destination.targetX,
    targetZ: destination.targetZ,
    aimX,
    aimZ,
    arrivalOffset: destination.arrivalOffset,
    groundY: destination.groundY,
  };
  const collisionCircleHits = collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY).length;
  const collisionCapsuleHits = collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95).length;
  const grounding = {
    method: "explicit-groundY",
    hookAvailable: immediateGrounding.hookAvailable,
    requestedGroundY: destination.groundY,
    naturalFallWaitMs: 0,
    renderCompositionSettleMs: VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS,
    immediatePlayerY: immediateGrounding.playerY,
    immediateGroundErrorMeters: immediateGrounding.groundErrorMeters,
    firstFramePlayerY: immediateGrounding.firstFramePlayerY,
    firstFrameGroundErrorMeters: immediateGrounding.firstFrameGroundErrorMeters,
    firstFrameProbeTimedOut: immediateGrounding.firstFrameProbeTimedOut,
    firstFrameProbeTimeoutMs: VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS,
    settledPlayerY: state.player?.y ?? null,
    settledGroundErrorMeters: state.player ? Math.abs(state.player.y - destination.groundY) : null,
  };
  const consoleDelta = consoleErrors.slice(consoleErrorStart);
  const pageDelta = pageErrors.slice(pageErrorStart);
  const evaluation = evaluateVisualProofGate(gate, world, {
    destination: destinationState,
    player: state.player,
    renderer: state.renderer,
    screenshotBytes: screenshotStats.size,
    collisionCircleHits,
    collisionCapsuleHits,
    grounding,
    consoleErrorCount: consoleDelta.length,
    pageErrorCount: pageDelta.length,
  });

  results.push({
    id: gate.id,
    ok: evaluation.pass,
    pass: evaluation.pass,
    kind: gate.kind,
    note: gate.note,
    humanReview: gate.humanReview,
    expected,
    file: filename,
    screenshot: {
      file: filename,
      bytes: screenshotStats.size,
    },
    destination: destinationState,
    grounding,
    target: gate.kind === "vegetation-close"
      ? {
        kind: "measured-tree-close-view",
        treeId: destination.targetTreeId,
        x: destination.targetX,
        z: destination.targetZ,
        heightMeters: destination.targetTreeHeightMeters,
        crownRadiusMeters: destination.targetTreeCrownRadiusMeters,
        confidence: destination.targetTreeConfidence,
        treeCountWithin28m: destination.clusterTreeCount,
        measuredTreeCountWithin28m: destination.measuredClusterTreeCount,
        viewConcept: destination.viewConcept,
      }
      : { kind: "landmark-position", x: destination.targetX, z: destination.targetZ },
    player: state.player,
    renderer: state.renderer,
    errors: {
      console: { count: consoleDelta.length, messages: consoleDelta },
      page: { count: pageDelta.length, messages: pageDelta },
    },
    checks: evaluation.checks,
  });
}

const generatedAt = new Date().toISOString();
const passedViews = results.filter((result) => result.pass).length;
const totals = {
  views: results.length,
  passedViews,
  failedViews: results.length - passedViews,
  consoleErrors: consoleErrors.length,
  pageErrors: pageErrors.length,
};
const summary = {
  schemaVersion: VISUAL_PROOF_SCHEMA_VERSION,
  generatedAt,
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => result.pass === true),
  environment: {
    viewport: { width: 1280, height: 800 },
    qualityPreference: "high",
    season: "autumn",
    timeOfDay: "day",
    firstPerson: true,
  },
  assertions: VISUAL_PROOF_ASSERTIONS,
  totals,
  artifacts: {
    matrix: "visual-proof-matrix.json",
    exceptions: "visual-proof-exceptions.json",
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const exceptions = {
  schemaVersion: VISUAL_PROOF_SCHEMA_VERSION,
  generatedAt,
  url,
  ok: summary.ok,
  totals,
  views: results.filter((result) => !result.pass).map((result) => ({
    id: result.id,
    screenshot: result.screenshot?.file ?? null,
    failedChecks: failedChecksSummary(result.checks),
    errors: result.errors,
  })),
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, "visual-proof-exceptions.json"), `${JSON.stringify(exceptions, null, 2)}\n`);
await writeFile(path.join(outDir, "visual-proof-matrix.json"), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`, () => {
  process.exit(summary.ok ? 0 : 1);
});
