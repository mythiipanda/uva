import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/central-measured-massing-proof";
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const planner = createTeleportPlanner(world, collision);
const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");
const skylineDestination = planner.destinationFor("observatory-hill", 0);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

const fixedViews = [
  {
    id: "central-grounds-cocke-bryan",
    note: "Central Grounds ordinary academic fabric around Cocke/Bryan from the Lawn-side pedestrian context",
    x: -112,
    z: 204,
    targetX: -175,
    targetZ: 255,
  },
  {
    id: "corner-streetwall",
    note: "Corner ordinary streetwall and residential/commercial massing",
    x: 300,
    z: -15,
    targetX: 360,
    targetZ: 50,
  },
  {
    id: "monroe-hill-portals",
    note: "Monroe Hill slope ordinary portal massing",
    x: -310,
    z: 90,
    targetX: -370,
    targetZ: 100,
  },
  {
    id: "south-lawn-nau-context",
    note: "South Lawn ordinary academic massing around Nau Hall",
    x: -140,
    z: 520,
    targetX: -140,
    targetZ: 430,
  },
  {
    id: "distant-skyline-control",
    note: "Distant central skyline control from the Observatory Hill teleport arrival",
    x: skylineDestination?.x,
    z: skylineDestination?.z,
    groundY: skylineDestination?.groundY,
    targetX: rotunda?.position[0],
    targetZ: rotunda?.position[1],
  },
];

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));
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
await menuButton.waitFor({ state: "visible", timeout: 60000 });
await menuButton.click({ timeout: 60000 });
await page.waitForTimeout(2000);

const results = [];
for (const [index, view] of fixedViews.entries()) {
  if (!Number.isFinite(view.x) || !Number.isFinite(view.z) || !Number.isFinite(view.targetX) || !Number.isFinite(view.targetZ)) {
    results.push({ id: view.id, ok: false, error: "missing fixed-view destination" });
    continue;
  }
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const groundY = view.groundY ?? collision.raycastDown(view.x, view.z, terrainY + 80);
  const collisionCircleHits = groundY === null ? null : collision.resolveCircle(view.x, view.z, 0.86, groundY).length;
  const collisionCapsuleHits = groundY === null ? null : collision.resolveCapsule(view.x, view.z, 0.86, groundY + 0.03, groundY + 2.25).length;
  const collisionViolations =
    groundY === null ||
    Math.abs(groundY - terrainY) > 0.05 ||
    (collisionCircleHits ?? 1) > 0 ||
    (collisionCapsuleHits ?? 1) > 0;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  const consoleStart = consoleErrors.length;
  const pageStart = pageErrors.length;
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(1000);
  const file = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, file), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const viewConsoleErrors = consoleErrors.slice(consoleStart);
  const viewPageErrors = pageErrors.slice(pageStart);
  const ok = !collisionViolations && viewConsoleErrors.length === 0 && viewPageErrors.length === 0;
  results.push({
    id: view.id,
    note: view.note,
    ok,
    file,
    view: { x: view.x, z: view.z, yaw, targetX: view.targetX, targetZ: view.targetZ, terrainY, groundY },
    collision: {
      violations: collisionViolations ? 1 : 0,
      circleHits: collisionCircleHits,
      capsuleHits: collisionCapsuleHits,
      terrainDeltaMeters: groundY === null ? null : groundY - terrainY,
    },
    player: state.player,
    renderer: state.renderer,
    errors: {
      console: { count: viewConsoleErrors.length, messages: viewConsoleErrors },
      page: { count: viewPageErrors.length, messages: viewPageErrors },
    },
  });
}

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => result.ok),
  environment: { viewport: { width: 1280, height: 800 }, qualityPreference: "high", season: "autumn", timeOfDay: "day", firstPerson: true },
  totals: {
    views: results.length,
    passedViews: results.filter((result) => result.ok).length,
    failedViews: results.filter((result) => !result.ok).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    collisionViolations: results.reduce((sum, result) => sum + (result.collision?.violations ?? 1), 0),
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, "central-measured-massing-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`, () => {
  process.exit(summary.ok ? 0 : 1);
});
