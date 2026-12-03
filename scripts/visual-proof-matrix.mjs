import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/visual-proof-matrix";
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));

const MATRIX_VIEWS = [
  { id: "rotunda-arrival", landmarkId: "rotunda", note: "Rotunda frontage and south stair approach" },
  { id: "lawn-axis", landmarkId: "the-lawn", aimLandmarkId: "rotunda", note: "Lawn axis, terraces, colonnades, vegetation" },
  { id: "pavilion-v-colonnade", landmarkId: "pavilion-v", note: "Pavilion/colonnade walking-scale detail" },
  { id: "old-cabell-arrival", landmarkId: "old-cabell-hall", note: "South end of the Academical Village" },
  { id: "new-cabell-arrival", landmarkId: "new-cabell-hall", note: "New Cabell massing, central glass stair, terraces, and south entry" },
  { id: "mcintire-arrival", landmarkId: "mcintire-amphitheatre", note: "McIntire Amphitheatre skene wall, stage panels, and open-air scale" },
  { id: "fralin-arrival", landmarkId: "fralin-museum", note: "Fralin Museum neoclassical front and roofline" },
  { id: "memorial-gym-arrival", landmarkId: "memorial-gymnasium", note: "Memorial Gymnasium giant bays, arches, and slate roofscape" },
  { id: "shannon-frontage", landmarkId: "shannon-library", note: "Shannon architectural envelope and entrance frontage" },
  { id: "newcomb-plaza", landmarkId: "newcomb-hall", note: "Newcomb approach, plaza, and Central Grounds elevation" },
  { id: "beta-bridge-approach", landmarkId: "beta-bridge", note: "Bridge deck, underpass relationship, walls, and paint surface" },
  { id: "scott-stadium-arrival", landmarkId: "scott-stadium", note: "Stadium bowl, concourse, gates, hill/plinth relationship" },
  { id: "jpj-arrival", landmarkId: "john-paul-jones-arena", note: "Arena massing, entrance asymmetry, apron/plinth" },
  { id: "ohill-skyline", landmarkId: "observatory-hill", aimLandmarkId: "rotunda", note: "O'Hill elevation and distant Grounds skyline" },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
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
await menuButton.click();
await page.waitForTimeout(2500);

const results = [];
const views = MATRIX_VIEWS.map((view) => ({
  view,
  destination: view.landmarkId ? planner.destinationFor(view.landmarkId, 0) : null,
}));
views.push({
  view: { id: "vegetation-close", note: "Dense measured-tree canopy silhouettes and trunk/crown coherence" },
  destination: vegetationViewpoint(collision),
});

for (const [index, { view, destination }] of views.entries()) {
  if (!destination) {
    results.push({ id: view.id, ok: false, error: "no collision-safe destination" });
    continue;
  }

  let aimX = destination.aimX;
  let aimZ = destination.aimZ;
  if (view.aimLandmarkId) {
    const aim = world.landmarks.find((landmark) => landmark.id === view.aimLandmarkId);
    if (aim) [aimX, aimZ] = aim.position;
  }
  const yaw = yawToward(destination.x, destination.z, aimX, aimZ);
  await page.evaluate(({ x, z, yaw: nextYaw }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw);
  }, { x: destination.x, z: destination.z, yaw });
  await page.waitForTimeout(1300);
  const filename = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename) });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  results.push({
    id: view.id,
    ok: true,
    note: view.note,
    file: filename,
    destination: {
      x: destination.x,
      z: destination.z,
      yaw,
      groundY: destination.groundY,
      arrivalOffset: destination.arrivalOffset,
    },
    ...state,
  });
}

const summary = {
  url,
  views: results,
  consoleErrors,
  pageErrors,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => result.ok === true),
};
await writeFile(path.join(outDir, "visual-proof-matrix.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
await browser.close();
if (!summary.ok) process.exitCode = 1;
