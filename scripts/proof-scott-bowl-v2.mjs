import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { SCOTT_STADIUM_FRAME } from "../src/game/world/landmarks/athletic.ts";
import { VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS } from "./lib/visual-proof-gates.ts";

const laneId = "scott-bowl-architecture-v2";
const lockPath = "/tmp/uva-browser-proof.lock";
const reportFile = "scott-bowl-v2-proof.json";

function parseArgs(argv) {
  const positional = [];
  let baseline = null;
  for (const arg of argv) {
    if (arg.startsWith("--baseline=")) baseline = arg.slice("--baseline=".length);
    else positional.push(arg);
  }
  return {
    url: positional[0] ?? "http://localhost:4466",
    outDir: positional[1] ?? ".artifacts/verify-uva/scott-bowl-v2-after",
    baseline,
  };
}

function round(value, digits = 4) {
  return Number(value.toFixed(digits));
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

async function acquireBrowserProofLock(owner, timeoutMs = 15 * 60 * 1000) {
  const started = Date.now();
  for (;;) {
    try {
      await mkdir(lockPath);
      await writeFile(path.join(lockPath, "owner"), `${owner}\n`, "utf8");
      return async () => {
        try {
          const currentOwner = (await readFile(path.join(lockPath, "owner"), "utf8")).trim();
          if (currentOwner !== owner) return;
          await rm(path.join(lockPath, "owner"), { force: true });
          await rmdir(lockPath).catch(() => undefined);
        } catch {
          // Best-effort only; never recursive-delete or remove another lane's lock.
        }
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > timeoutMs) {
        let ownerText = "unknown";
        try {
          ownerText = (await readFile(path.join(lockPath, "owner"), "utf8")).trim();
        } catch {
          // diagnostic only
        }
        throw new Error(`timed out waiting for ${lockPath}; current owner: ${ownerText}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const cli = parseArgs(process.argv.slice(2));
await mkdir(cli.outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const landmark = world.landmarks.find((candidate) => candidate.id === "scott-stadium");
if (!landmark) throw new Error("scott-stadium landmark is missing from world.json");
const [cx, cz] = landmark.position;

function planWorld(u, v) {
  return [
    cx + u * SCOTT_STADIUM_FRAME.ux + v * SCOTT_STADIUM_FRAME.vx,
    cz + u * SCOTT_STADIUM_FRAME.uz + v * SCOTT_STADIUM_FRAME.vz,
  ];
}

function view(id, playerU, playerV, targetU, targetV, note) {
  const [x, z] = planWorld(playerU, playerV);
  const [targetX, targetZ] = planWorld(targetU, targetV);
  return { id, x, z, targetX, targetZ, plan: { playerU, playerV, targetU, targetV }, note };
}

const views = [
  view(
    "field-center-toward-west-side-bowl",
    0,
    -8,
    -74,
    -8,
    "field-level view across the playing surface into the continuous west-side tiered spectator rows",
  ),
  view(
    "field-toward-north-video-board-end",
    0,
    -47,
    0,
    103,
    "field-level south-to-north composition with both side bowls, open Hill, and video board in frame",
  ),
  view(
    "north-exterior-arrival-video-board-back",
    0,
    143,
    0,
    82,
    "north Brickyard arrival looking through the pergola/hill edge at the video-board rear structure and stadium masses",
  ),
  view(
    "southeast-exterior-context",
    125,
    -30,
    0,
    -20,
    "southeast walking-scale exterior context showing brick/white-trim expansion massing, gates, concourse hierarchy, and bowl edge",
  ),
  view(
    "northwest-oblique-terrain-contact",
    -116,
    96,
    -36,
    12,
    "oblique exterior view across the tapered open end, terrain-contact skirt, side-bowl wall, and light tower",
  ),
  view(
    "south-exterior-arrival-press-massing",
    -82,
    -181,
    0,
    -115,
    "south arrival/context view of the brick south-end expansion and upper press architecture rather than a glass curtain wall",
  ),
];

// Static authored cost evidence before entering the browser. The browser
// renderer totals below include the surrounding world and are per-view costs.
const materials = createWorldMaterials();
const landmarkBuild = buildLandmarks(world, materials);
const stadiumObject = landmarkBuild.group.getObjectByName("landmark-scott-stadium");
if (!stadiumObject) throw new Error("landmark-scott-stadium did not build");
const landmarkCost = {
  ...stadiumObject.userData.triangleBudget,
  heightEvidenceNote: stadiumObject.userData.heightEvidenceNote ?? null,
  materialEvidenceNote: stadiumObject.userData.materialEvidenceNote ?? null,
  features: stadiumObject.userData.features ?? null,
};
materials.dispose();
const budgetPass = landmarkCost.total <= landmarkCost.maxTriangles;

const releaseLock = await acquireBrowserProofLock(laneId);
const consoleErrors = [];
const pageErrors = [];
const browserViews = [];
let browser = null;
let browserFailure = null;
try {
  browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((landmarkIds) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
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
  }, world.landmarks.map((candidate) => candidate.id));
  await page.goto(cli.url, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 120000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => typeof window.__UVA_PERF__?.teleport === "function", undefined, { timeout: 120000 });
  await page.waitForTimeout(2500);

  const collision = createCollisionSystem(world);
  for (const item of views) {
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    const yaw = yawToward(item.x, item.z, item.targetX, item.targetZ);
    const teleport = await page.evaluate(async ({ x, z, yaw: nextYaw }) => {
      const perf = window.__UVA_PERF__;
      if (!perf || typeof perf.teleport !== "function") return { hookAvailable: false };
      perf.teleport(x, z, nextYaw);
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
      return { hookAvailable: true, player: perf.getPlayer?.() ?? null };
    }, { x: item.x, z: item.z, yaw });
    await page.waitForTimeout(VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS);
    const file = `${item.id}.png`;
    await page.screenshot({ path: path.join(cli.outDir, file), timeout: 60000 });
    const screenshotStats = await stat(path.join(cli.outDir, file));
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    }));
    const feetY = state.player?.y ?? 0;
    const circleHits = collision.resolveCircle(item.x, item.z, 0.62, feetY).length;
    const capsuleHits = collision.resolveCapsule(item.x, item.z, 0.62, feetY + 0.03, feetY + 1.95).length;
    const consoleDelta = consoleErrors.slice(consoleStart);
    const pageDelta = pageErrors.slice(pageStart);
    const pass =
      teleport.hookAvailable === true &&
      state.player !== null &&
      circleHits + capsuleHits === 0 &&
      screenshotStats.size > 20_000 &&
      (state.renderer?.triangles ?? 0) > 0 &&
      consoleDelta.length === 0 &&
      pageDelta.length === 0;
    browserViews.push({
      id: item.id,
      pass,
      note: item.note,
      screenshot: { file, bytes: screenshotStats.size },
      plan: item.plan,
      world: { x: round(item.x, 3), z: round(item.z, 3), targetX: round(item.targetX, 3), targetZ: round(item.targetZ, 3) },
      yaw: round(yaw, 5),
      player: state.player,
      renderer: state.renderer,
      collision: { circleHits, capsuleHits },
      errors: { console: consoleDelta, page: pageDelta },
    });
  }
} catch (error) {
  browserFailure = error instanceof Error ? error.message : String(error);
} finally {
  if (browser) await browser.close();
  await releaseLock();
}

let baselineComparison = null;
if (cli.baseline) {
  try {
    const baseline = JSON.parse(await readFile(cli.baseline, "utf8"));
    baselineComparison = {
      path: cli.baseline,
      landmarkTriangles: {
        before: baseline.landmarkCost?.total ?? null,
        after: landmarkCost.total,
        delta: baseline.landmarkCost?.total == null ? null : landmarkCost.total - baseline.landmarkCost.total,
      },
      views: browserViews.map((after) => {
        const before = baseline.browserViews?.find((candidate) => candidate.id === after.id) ?? null;
        return {
          id: after.id,
          beforeTriangles: before?.renderer?.triangles ?? null,
          afterTriangles: after.renderer?.triangles ?? null,
          beforeCalls: before?.renderer?.calls ?? null,
          afterCalls: after.renderer?.calls ?? null,
        };
      }),
    };
  } catch {
    baselineComparison = { path: cli.baseline, error: "baseline unreadable" };
  }
}

const zeroConsoleErrors = consoleErrors.length === 0;
const zeroPageErrors = pageErrors.length === 0;
const browserPass = browserFailure === null && zeroConsoleErrors && zeroPageErrors && browserViews.length === views.length && browserViews.every((item) => item.pass);
const report = {
  schemaVersion: 1,
  lane: laneId,
  generatedAt: new Date().toISOString(),
  url: cli.url,
  mechanism: "Scott Stadium architectural identity: continuous stepped aluminum bowl treads/risers, open north Hill and video-board support/back-of-house structure, brick/white-trim press and expansion masses, perimeter gates/vomitories/concourse hierarchy, light towers, and terrain-contact skirt",
  budgetPass,
  browserPass,
  pass: budgetPass && browserPass,
  zeroConsoleErrors,
  zeroPageErrors,
  consoleErrors,
  pageErrors,
  browserFailure,
  landmarkCost,
  baselineComparison,
  browserViews,
};
await writeFile(path.join(cli.outDir, reportFile), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  pass: report.pass,
  budgetPass,
  browserPass,
  landmarkCost: { solid: landmarkCost.solid, glazing: landmarkCost.glazing, total: landmarkCost.total, maxTriangles: landmarkCost.maxTriangles },
  zeroConsoleErrors,
  zeroPageErrors,
  browserFailure,
  views: browserViews.map((item) => ({ id: item.id, pass: item.pass, screenshot: item.screenshot, renderer: item.renderer, collision: item.collision })),
}, null, 2));
if (!report.pass) process.exitCode = 1;
