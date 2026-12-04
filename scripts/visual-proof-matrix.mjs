import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  evaluateVisualProofGate,
  expectedMetadataForGate,
  failedChecksSummary,
  parseVisualProofCliArgs,
  VISUAL_PROOF_ASSERTIONS,
  VISUAL_PROOF_GATES,
  VISUAL_PROOF_SCHEMA_VERSION,
  visualProofUsage,
} from "./lib/visual-proof-gates.ts";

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
    target: metadata.landmark
      ? {
        kind: "landmark-position",
        landmarkId: metadata.landmark.id,
        x: metadata.landmark.position[0],
        z: metadata.landmark.position[1],
      }
      : {
        kind: "densest-measured-tree-cluster",
        searchBounds: { minX: -170, maxX: 70, minZ: -20, maxZ: 270 },
        clusterRadiusMeters: 28,
        standoffDistancesMeters: [18, 23, 28],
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

function vegetationViewpoint(collision) {
  const terrain = createTerrainSampler(world.terrain);
  const trees = world.points.filter((point) =>
    point.kind === "tree" &&
    point.position[0] > -170 &&
    point.position[0] < 70 &&
    point.position[1] > -20 &&
    point.position[1] < 270
  );
  let best = null;
  for (const tree of trees) {
    const [x, z] = tree.position;
    let score = 0;
    for (const neighbor of trees) {
      const dx = neighbor.position[0] - x;
      const dz = neighbor.position[1] - z;
      if (dx * dx + dz * dz < 28 * 28) score += 1;
    }
    if (!best || score > best.score) best = { x, z, score };
  }
  if (!best) return null;

  for (const distance of [18, 23, 28]) {
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2;
      const x = best.x + Math.cos(angle) * distance;
      const z = best.z + Math.sin(angle) * distance;
      const terrainY = terrain.sampleHeight(x, z);
      if (collision.resolveCircle(x, z, 0.62, terrainY).length > 0) continue;
      if (collision.resolveCapsule(x, z, 0.62, terrainY + 0.03, terrainY + 1.95).length > 0) continue;
      return {
        x,
        z,
        yaw: yawToward(x, z, best.x, best.z),
        targetX: best.x,
        targetZ: best.z,
        aimX: best.x,
        aimZ: best.z,
        arrivalOffset: distance,
        groundY: terrainY,
        clusterTreeCount: best.score,
      };
    }
  }
  return null;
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

const vegetationDestination = vegetationViewpoint(collision);
const views = VISUAL_PROOF_GATES.map((gate) => ({
  gate,
  destination: gate.landmarkId ? planner.destinationFor(gate.landmarkId, 0) : vegetationDestination,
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
  await page.evaluate(({ x, z, yaw: nextYaw }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw);
  }, { x: destination.x, z: destination.z, yaw });
  await page.waitForTimeout(1300);
  const filename = `${String(index + 1).padStart(2, "0")}-${gate.id}.png`;
  const screenshotPath = path.join(outDir, filename);
  await page.screenshot({ path: screenshotPath, timeout: 60000 });
  const screenshotStats = await stat(screenshotPath);
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const destinationState = {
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
  const consoleDelta = consoleErrors.slice(consoleErrorStart);
  const pageDelta = pageErrors.slice(pageErrorStart);
  const evaluation = evaluateVisualProofGate(gate, world, {
    destination: destinationState,
    player: state.player,
    renderer: state.renderer,
    screenshotBytes: screenshotStats.size,
    collisionCircleHits,
    collisionCapsuleHits,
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
    target: gate.kind === "vegetation-close"
      ? { kind: "measured-tree-cluster", x: destination.targetX, z: destination.targetZ, treeCountWithin28m: destination.clusterTreeCount }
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
