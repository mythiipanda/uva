import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-campbell-hall.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "north-terrace-entrance",
    note: "walking-scale view across the lower brick north terrace toward the recessed entrance, pilotis, projecting glass bays, and concrete cornice",
    x: -50.0,
    z: -374.0,
    targetX: -51.9,
    targetZ: -360.6,
  },
  {
    id: "oblique-massing-roofline",
    note: "east/Bayly-side oblique reading of the interlocking flat-roofed bar, library wing, and 2008 glass-concrete tower",
    x: 40.0,
    z: -380.0,
    targetX: 0.0,
    targetZ: -365.0,
  },
  {
    id: "glancing-primary-facade",
    note: "glancing northeast facade view for alternating brick and multi-story glass bays, floor ribbons, pilotis, and cantilevered cornice",
    x: -12.0,
    z: -388.0,
    targetX: -72.0,
    targetZ: -350.0,
  },
  {
    id: "south-addition-louvers",
    note: "high-side south view toward the slate-and-glass louvered addition and stepped modern roof masses",
    x: -90.0,
    z: -320.0,
    targetX: -35.0,
    targetZ: -350.0,
  },
  {
    id: "carrs-hill-wider-context",
    note: "wider Carr's Hill context showing Campbell Hall's stepped two-to-four-story response to the steeply sloping site",
    x: -25.0,
    z: -400.0,
    targetX: -50.0,
    targetZ: -355.0,
  },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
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
      discoveredLandmarks: [],
      foundMarks: [],
    },
  }));
});

await page.goto(url, { waitUntil: "domcontentloaded" });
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
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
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
    player: state.player,
    renderer: state.renderer,
  });
}

const summary = {
  schemaVersion: 1,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-campbell-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
