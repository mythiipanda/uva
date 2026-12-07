import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import {
  resolveCuratedViewDestination,
  VISUAL_PROOF_GATES,
  VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS,
} from "./lib/visual-proof-gates.ts";

const laneId = "scott-jpj-landmark-fidelity-v1";
const lockPath = "/tmp/uva-browser-proof.lock";

function usage() {
  return "Usage: npx tsx scripts/proof-scott-jpj-fidelity.mjs [url] [outdir] [--baseline=<baseline-proof-json>]";
}

function parseArgs(argv) {
  const positional = [];
  let baseline = null;
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg.startsWith("--baseline=")) baseline = arg.slice("--baseline=".length);
    else positional.push(arg);
  }
  return {
    help: false,
    url: positional[0] ?? "http://localhost:4444",
    outDir: positional[1] ?? ".artifacts/scott-jpj-fidelity-proof",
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
        // Release only a lock we still own: verify the owner file exactly,
        // then remove only that file and rmdir the now-empty directory. If
        // ownership changed while this process was running, the directory is
        // left untouched for the current owner.
        try {
          const currentOwner = (await readFile(path.join(lockPath, "owner"), "utf8")).trim();
          if (currentOwner !== owner) return;
          await rm(path.join(lockPath, "owner"), { force: true });
          // rmdir only succeeds on an empty directory, so a foreign lock with
          // any other content can never be removed here.
          await rmdir(lockPath).catch(() => undefined);
        } catch {
          // Best-effort release; never recursive-delete the lock directory.
        }
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > timeoutMs) {
        let ownerText = "unknown";
        try {
          ownerText = (await readFile(path.join(lockPath, "owner"), "utf8")).trim();
        } catch {
          // Never delete another lane's lock; the timeout diagnostic is best-effort.
        }
        throw new Error(`timed out waiting for ${lockPath}; current owner: ${ownerText}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const cli = parseArgs(process.argv.slice(2));
if (cli.help) {
  console.log(usage());
  process.exit(0);
}

await mkdir(cli.outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
for (const id of ["scott-stadium", "john-paul-jones-arena"]) {
  if (!world.landmarks.some((landmark) => landmark.id === id)) throw new Error(`${id} landmark is missing from world.json`);
}

// Static cost evidence: landmark-local triangle budgets are recorded in
// userData by the builders; renderer stats come from the browser proof views.
const landmarkMaterials = createWorldMaterials();
const landmarkBuild = buildLandmarks(world, landmarkMaterials);
const landmarkCost = {};
for (const id of ["scott-stadium", "john-paul-jones-arena"]) {
  const object = landmarkBuild.group.getObjectByName(`landmark-${id}`);
  if (!object) throw new Error(`landmark-${id} did not build`);
  landmarkCost[id] = {
    ...object.userData.triangleBudget,
    heightEvidenceNote: object.userData.heightEvidenceNote ?? null,
    materialEvidenceNote: object.userData.materialEvidenceNote ?? null,
  };
}
landmarkMaterials.dispose();

const budgetPass =
  landmarkCost["scott-stadium"].total <= landmarkCost["scott-stadium"].maxTriangles &&
  landmarkCost["john-paul-jones-arena"].total <= landmarkCost["john-paul-jones-arena"].maxTriangles;

const releaseLock = await acquireBrowserProofLock(laneId);
const consoleErrors = [];
const pageErrors = [];
let browser = null;
const browserViews = [];
let browserFailure = null;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
  }, world.landmarks.map((landmark) => landmark.id));
  await page.goto(cli.url, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 120000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => typeof window.__UVA_PERF__?.teleport === "function", undefined, { timeout: 120000 });
  await page.waitForTimeout(2500);

  const collision = createCollisionSystem(world);
  const planner = createTeleportPlanner(world, collision);
  const bowlGate = VISUAL_PROOF_GATES.find((gate) => gate.id === "scott-bowl-interior");
  const views = [
    {
      id: "scott-stadium-arrival",
      destination: planner.destinationFor("scott-stadium", 0),
    },
    {
      id: "scott-bowl-interior",
      destination: bowlGate ? resolveCuratedViewDestination(bowlGate, world, collision) : null,
    },
    {
      id: "jpj-arrival",
      destination: planner.destinationFor("john-paul-jones-arena", 0),
    },
  ];

  for (const view of views) {
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    if (!view.destination) {
      browserViews.push({ id: view.id, pass: false, error: "no destination" });
      continue;
    }
    const destination = view.destination;
    const aimX = destination.aimX ?? destination.targetX;
    const aimZ = destination.aimZ ?? destination.targetZ;
    const yaw = yawToward(destination.x, destination.z, aimX, aimZ);
    const teleport = await page.evaluate(async ({ x, z, yaw: nextYaw, groundY }) => {
      const perf = window.__UVA_PERF__;
      if (!perf || typeof perf.teleport !== "function") return { hookAvailable: false };
      perf.teleport(x, z, nextYaw, groundY);
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
      return { hookAvailable: true, player: perf.getPlayer?.() ?? null };
    }, { x: destination.x, z: destination.z, yaw, groundY: destination.groundY });
    await page.waitForTimeout(VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS);
    const file = `${view.id}.png`;
    await page.screenshot({ path: path.join(cli.outDir, file), timeout: 60000 });
    const screenshotStats = await stat(path.join(cli.outDir, file));
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    }));
    const circleHits = collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY).length;
    const capsuleHits = collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95).length;
    const groundError = state.player ? Math.abs(state.player.y - destination.groundY) : null;
    const consoleDelta = consoleErrors.slice(consoleStart);
    const pageDelta = pageErrors.slice(pageStart);
    const pass =
      teleport.hookAvailable === true &&
      state.player !== null &&
      groundError !== null &&
      groundError <= 0.05 &&
      circleHits + capsuleHits === 0 &&
      screenshotStats.size > 20_000 &&
      (state.renderer?.triangles ?? 0) > 0 &&
      consoleDelta.length === 0 &&
      pageDelta.length === 0;
    browserViews.push({
      id: view.id,
      pass,
      screenshot: { file, bytes: screenshotStats.size },
      destination: {
        x: round(destination.x, 3),
        z: round(destination.z, 3),
        groundY: round(destination.groundY, 3),
        targetX: round(destination.targetX, 3),
        targetZ: round(destination.targetZ, 3),
        arrivalOffset: round(destination.arrivalOffset, 3),
      },
      yaw: round(yaw, 5),
      player: state.player,
      renderer: state.renderer,
      collision: { circleHits, capsuleHits, groundError },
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
      landmarkCost: Object.fromEntries(
        Object.entries(landmarkCost).map(([id, after]) => {
          const before = baseline.landmarkCost?.[id]?.total ?? null;
          return [id, { beforeTotalTriangles: before, afterTotalTriangles: after.total, delta: before === null ? null : after.total - before }];
        }),
      ),
      views: browserViews.map((after) => {
        const before = baseline.browserViews?.find((view) => view.id === after.id) ?? null;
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
const browserPass = browserFailure === null && zeroConsoleErrors && zeroPageErrors && browserViews.length === 3 && browserViews.every((view) => view.pass);
const report = {
  schemaVersion: 1,
  lane: laneId,
  generatedAt: new Date().toISOString(),
  url: cli.url,
  mechanism: "walking-scale architectural fidelity of Scott Stadium and John Paul Jones Arena: exterior material hierarchy, concourse/opening rhythm, terrain contact, light towers, bowl seating/field relationship, arena massing/entrance/material hierarchy",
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
await writeFile(path.join(cli.outDir, "scott-jpj-fidelity-proof.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  pass: report.pass,
  budgetPass,
  browserPass,
  landmarkCost,
  zeroConsoleErrors,
  zeroPageErrors,
  views: browserViews.map((view) => ({ id: view.id, pass: view.pass, screenshot: view.screenshot, renderer: view.renderer })),
}, null, 2));
if (!report.pass) process.exitCode = 1;
