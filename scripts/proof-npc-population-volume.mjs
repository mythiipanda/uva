import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6npcvol1-ambient-population-proof";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWS = [
  { id: "rotunda-arrival", x: -17.121, z: 64.196, yaw: -0.214 },
  { id: "lawn-axis", x: -66.114, z: 156.073, yaw: -0.402 },
  { id: "commerce-cobb-walk", x: 28, z: 345.5, targetX: 49, targetZ: 351 },
  { id: "new-cabell-arrival", x: -196.526, z: 389.141, yaw: -0.587 },
  { id: "engineering-mae-east", x: -648, z: 337, targetX: -657, targetZ: 341 },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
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
      if (Date.now() - started > 12 * 60 * 1000) {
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

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

function round(value, digits = 5) {
  return value === null || value === undefined ? null : Number(value.toFixed(digits));
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function perfSummary(samples) {
  const phase = (name) => samples.map((sample) => sample.phases?.[name] ?? 0);
  const npcSync = phase("npc-sync");
  const gameplayUpdate = phase("gameplay-update");
  return {
    frames: samples.length,
    frameP95Ms: round(percentile(samples.map((sample) => sample.durationMs ?? 0), 95), 4),
    npcSyncP95Ms: round(percentile(npcSync, 95), 4),
    npcSyncMeanMs: round(mean(npcSync), 4),
    gameplayUpdateP95Ms: round(percentile(gameplayUpdate, 95), 4),
    gameplayUpdateMeanMs: round(mean(gameplayUpdate), 4),
    webglRenderP95Ms: round(percentile(phase("webgl-render"), 95), 4),
  };
}

async function importTs(root, relative) {
  return import(pathToFileURL(path.join(root, relative)).href);
}

async function measureExactDetailCpu(root, baselineRoot) {
  const world = JSON.parse(await readFile(path.join(root, "public/data/world.json"), "utf8"));
  const { createNpcObject, syncNpcObject } = await importTs(root, "src/game/npc/factories.ts");

  async function entriesFor(sourceRoot, view) {
    const { createNpcSystem } = await importTs(sourceRoot, "src/game/npc/system.ts");
    const { createSeededRng } = await importTs(sourceRoot, "src/game/npc/schedule.ts");
    const system = createNpcSystem(world, { rng: createSeededRng(1819) });
    system.update(0, { playerX: view.x, playerZ: view.z, clock: { hourOfDay: 12, season: "autumn" } });
    return system.npcs.map((npc) => ({
      npc,
      object: createNpcObject(npc),
      cameraDistance: Math.hypot(npc.x - view.x, npc.z - view.z),
    }));
  }

  function syncEntries(entries, frame) {
    for (const { npc, object, cameraDistance } of entries) {
      npc.phase += 0.065;
      npc.heading += 0.002;
      // This intentionally matches the blackboard cost unit: humanoid detail/
      // silhouette object synchronization. Collision raycasts are a separate
      // pre-existing world-query cost and are reported through browser phases.
      syncNpcObject(object, npc, frame / 60, 0, cameraDistance);
    }
  }

  const rows = [];
  for (const view of VIEWS.slice(0, 3)) {
    const lane = await entriesFor(root, view);
    const base = await entriesFor(baselineRoot ?? root, view);
    for (let frame = 0; frame < 100; frame += 1) {
      syncEntries(base, frame);
      syncEntries(lane, frame);
    }
    const baseTimes = [];
    const laneTimes = [];
    for (let frame = 0; frame < 1200; frame += 1) {
      if (frame % 2 === 0) {
        let started = performance.now();
        syncEntries(base, frame);
        baseTimes.push(performance.now() - started);
        started = performance.now();
        syncEntries(lane, frame);
        laneTimes.push(performance.now() - started);
      } else {
        let started = performance.now();
        syncEntries(lane, frame);
        laneTimes.push(performance.now() - started);
        started = performance.now();
        syncEntries(base, frame);
        baseTimes.push(performance.now() - started);
      }
    }
    const baseMean = mean(baseTimes) ?? 0;
    const laneMean = mean(laneTimes) ?? 0;
    const baseP95 = percentile(baseTimes, 95) ?? 0;
    const laneP95 = percentile(laneTimes, 95) ?? 0;
    rows.push({
      id: view.id,
      baseObjects: base.length,
      laneObjects: lane.length,
      objectDelta: lane.length - base.length,
      frames: laneTimes.length,
      baseMeanMs: round(baseMean, 4),
      laneMeanMs: round(laneMean, 4),
      meanRegressionMs: round(laneMean - baseMean, 4),
      baseP95Ms: round(baseP95, 4),
      laneP95Ms: round(laneP95, 4),
      p95RegressionMs: round(laneP95 - baseP95, 4),
    });
  }
  return {
    method: "exact base-source versus lane-source NPC detail/silhouette syncNpcObject cost at real camera distances, interleaved with creation/geometry compilation warmed; ground collision raycasts intentionally excluded to match the blackboard detail-sync cost unit",
    rows,
    worstP95RegressionMs: round(Math.max(...rows.map((row) => row.p95RegressionMs ?? 0)), 4),
  };
}

async function measureIncrementalTenWalkerCpu(root) {
  const world = JSON.parse(await readFile(path.join(root, "public/data/world.json"), "utf8"));
  const { createCollisionSystem } = await importTs(root, "src/game/world/collision.ts");
  const { createNpcSystem } = await importTs(root, "src/game/npc/system.ts");
  const { createSeededRng } = await importTs(root, "src/game/npc/schedule.ts");
  const { sampleNpcGround } = await importTs(root, "src/game/npc/grounding.ts");
  const { createNpcObject, syncNpcObject } = await importTs(root, "src/game/npc/factories.ts");
  const collision = createCollisionSystem(world);

  function entriesFor(view, walkerLimit) {
    const system = createNpcSystem(world, { rng: createSeededRng(1819) });
    const ctx = { playerX: view.x, playerZ: view.z, clock: { hourOfDay: 12, season: "autumn" } };
    system.update(0, ctx);
    let walkers = 0;
    return system.npcs
      .filter((npc) => npc.kind !== "walker" || ++walkers <= walkerLimit)
      .map((npc) => ({
        npc,
        object: createNpcObject(npc),
        cameraDistance: Math.hypot(npc.x - view.x, npc.z - view.z),
      }));
  }

  function syncEntries(entries, frame) {
    for (const { npc, object, cameraDistance } of entries) {
      npc.phase += 0.065;
      npc.heading += 0.002;
      syncNpcObject(object, npc, frame / 60, sampleNpcGround(collision, npc.x, npc.z), cameraDistance);
    }
  }

  // Pair each base-cohort and lane-cohort batch back-to-back, alternating order.
  // This isolates the ten added objects from machine jitter instead of treating
  // unrelated event-loop/GC noise as population cost. Ground raycasts and LOD-
  // appropriate detail/silhouette sync are included; creation is warmed away.
  const rows = [];
  for (const view of VIEWS.slice(0, 3)) {
    const base = entriesFor(view, 20);
    const lane = entriesFor(view, Number.POSITIVE_INFINITY);
    for (let frame = 0; frame < 100; frame += 1) {
      syncEntries(base, frame);
      syncEntries(lane, frame);
    }
    const deltas = [];
    for (let frame = 0; frame < 1200; frame += 1) {
      let baseMs = 0;
      let laneMs = 0;
      if (frame % 2 === 0) {
        let started = performance.now();
        syncEntries(base, frame);
        baseMs = performance.now() - started;
        started = performance.now();
        syncEntries(lane, frame);
        laneMs = performance.now() - started;
      } else {
        let started = performance.now();
        syncEntries(lane, frame);
        laneMs = performance.now() - started;
        started = performance.now();
        syncEntries(base, frame);
        baseMs = performance.now() - started;
      }
      deltas.push(laneMs - baseMs);
    }
    deltas.sort((a, b) => a - b);
    rows.push({
      id: view.id,
      baseObjects: base.length,
      laneObjects: lane.length,
      objectDelta: lane.length - base.length,
      frames: deltas.length,
      meanDeltaMs: round(mean(deltas), 4),
      p50DeltaMs: round(deltas[Math.floor(deltas.length * 0.5)], 4),
      p95DeltaMs: round(percentile(deltas, 95), 4),
      maxDeltaMs: round(deltas[deltas.length - 1], 4),
    });
  }
  return {
    method: "paired interleaved production sampleNpcGround raycasts plus LOD-appropriate syncNpcObject batches; lane cohort minus same-seeded 20-walker object set, with creation/geometry compilation warmed before measurement",
    rows,
    worstP95DeltaMs: round(Math.max(...rows.map((row) => row.p95DeltaMs ?? 0)), 4),
  };
}

async function simulatePopulationProof(root) {
  const world = JSON.parse(await readFile(path.join(root, "public/data/world.json"), "utf8"));
  const { createNpcSystem } = await importTs(root, "src/game/npc/system.ts");
  const { createSeededRng } = await importTs(root, "src/game/npc/schedule.ts");
  const rows = [];
  for (const view of VIEWS) {
    const system = createNpcSystem(world, { rng: createSeededRng(1819) });
    const ctx = { playerX: view.x, playerZ: view.z, clock: { hourOfDay: 12, season: "autumn" } };
    system.update(0, ctx);
    const walkerCount = () => system.npcs.filter((npc) => npc.kind === "walker").length;
    const within45 = () => system.npcs.filter((npc) => npc.kind === "walker" && Math.hypot(npc.x - view.x, npc.z - view.z) <= 45).length;
    const initialTotal = walkerCount();
    const initialWithin45 = within45();
    let sum = 0;
    let samples = 0;
    let maximum = 0;
    let closePopIns = 0;
    let finiteViolations = 0;
    let previousIds = new Set(system.npcs.filter((npc) => npc.kind === "walker").map((npc) => npc.id));
    for (let frame = 1; frame <= 180 * 10; frame += 1) {
      system.update(1 / 10, ctx);
      const current = system.npcs.filter((npc) => npc.kind === "walker");
      for (const walker of current) {
        if (!Number.isFinite(walker.x) || !Number.isFinite(walker.z) || !Number.isFinite(walker.heading)) finiteViolations += 1;
        if (!previousIds.has(walker.id) && Math.hypot(walker.x - view.x, walker.z - view.z) < 30) closePopIns += 1;
      }
      previousIds = new Set(current.map((npc) => npc.id));
      if (frame % 10 === 0) {
        const count = within45();
        sum += count;
        samples += 1;
        maximum = Math.max(maximum, count);
      }
    }
    rows.push({
      id: view.id,
      initialTotal,
      finalTotal: walkerCount(),
      initialWithin45,
      meanWithin45: round(sum / samples, 4),
      maxWithin45: maximum,
      closePopInsWithin30m: closePopIns,
      finiteViolations,
    });
  }
  return rows;
}

const [url, outDir, label = "after", baselinePath, sourceRoot = process.cwd(), baselineSourceRoot] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-npc-population-volume.mjs <url> <out-dir> [label] [baseline-proof-json] [simulation-source-root] [baseline-simulation-source-root]");
  process.exit(2);
}

await acquireBrowserProofLock();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: [],
        foundMarks: [],
      },
    }));
  });

  const separator = url.includes("?") ? "&" : "?";
  await page.goto(`${url}${separator}${UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM}=1&uvaPerfAttrib=ring&uvaPerfAttribCapacity=1200`, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (main) [...main.children].forEach((child, index) => {
      if (index > 0 && child instanceof HTMLElement) child.style.display = "none";
    });
    const root = document.querySelector("#root");
    [...document.body.children].forEach((child) => {
      if (child !== root && child instanceof HTMLElement && child.tagName !== "SCRIPT") child.style.display = "none";
    });
  });
  const webglRendererString = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    if (!gl) return "unavailable";
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });

  const results = [];
  for (const [index, view] of VIEWS.entries()) {
    const yaw = view.yaw ?? yawToward(view.x, view.z, view.targetX, view.targetZ);
    const groundY = terrain.sampleHeight(view.x, view.z);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      window.__UVA_PERF__?.resetPerfAttribution();
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1100);
    await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(1800);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      samples: window.__UVA_PERF__?.drainPerfAttributionSamples() ?? [],
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
    results.push({
      id: view.id,
      screenshot: filename,
      x: view.x,
      z: view.z,
      yaw: round(yaw, 6),
      player: state.player,
      renderer: state.renderer,
      capture: state.capture,
      perf: perfSummary(state.samples),
      collision: { circleHits, capsuleHits },
    });
  }

  const simulation = await simulatePopulationProof(sourceRoot);
  const incrementalCpu = await measureIncrementalTenWalkerCpu(sourceRoot);
  const detailCpu = await measureExactDetailCpu(sourceRoot, baselineSourceRoot);
  const baseline = baselinePath ? JSON.parse(await readFile(baselinePath, "utf8")) : null;
  const comparisons = results.map((result, index) => {
    const before = baseline?.results?.[index];
    if (!before) return { id: result.id };
    return {
      id: result.id,
      rendererDelta: {
        calls: (result.renderer?.calls ?? 0) - (before.renderer?.calls ?? 0),
        triangles: (result.renderer?.triangles ?? 0) - (before.renderer?.triangles ?? 0),
        geometries: (result.renderer?.geometries ?? 0) - (before.renderer?.geometries ?? 0),
        textures: (result.renderer?.textures ?? 0) - (before.renderer?.textures ?? 0),
        programs: (result.renderer?.programs ?? 0) - (before.renderer?.programs ?? 0),
      },
      perfDelta: {
        npcSyncP95Ms: round((result.perf.npcSyncP95Ms ?? 0) - (before.perf?.npcSyncP95Ms ?? 0), 4),
        npcSyncMeanMs: round((result.perf.npcSyncMeanMs ?? 0) - (before.perf?.npcSyncMeanMs ?? 0), 4),
        gameplayUpdateP95Ms: round((result.perf.gameplayUpdateP95Ms ?? 0) - (before.perf?.gameplayUpdateP95Ms ?? 0), 4),
        gameplayUpdateMeanMs: round((result.perf.gameplayUpdateMeanMs ?? 0) - (before.perf?.gameplayUpdateMeanMs ?? 0), 4),
      },
      censusDelta: {
        initialTotal: (simulation[index]?.initialTotal ?? 0) - (baseline.simulation?.[index]?.initialTotal ?? 0),
        meanWithin45: round((simulation[index]?.meanWithin45 ?? 0) - (baseline.simulation?.[index]?.meanWithin45 ?? 0), 4),
      },
    };
  });
  const costViolations = baseline ? comparisons.flatMap((comparison) => {
    const violations = [];
    if (comparison.rendererDelta.calls > 10) violations.push(`${comparison.id}: calls delta ${comparison.rendererDelta.calls} > +10`);
    if (comparison.rendererDelta.triangles > 2500) violations.push(`${comparison.id}: triangles delta ${comparison.rendererDelta.triangles} > +2500`);
    if (comparison.rendererDelta.textures > 0) violations.push(`${comparison.id}: textures delta positive`);
    if (comparison.rendererDelta.programs > 0) violations.push(`${comparison.id}: programs delta positive`);
    if (comparison.perfDelta.gameplayUpdateP95Ms > 0.15) violations.push(`${comparison.id}: gameplay-update p95 delta ${comparison.perfDelta.gameplayUpdateP95Ms}ms`);
    if (comparison.censusDelta.initialTotal > 10) violations.push(`${comparison.id}: census delta ${comparison.censusDelta.initialTotal} > +10`);
    return violations;
  }) : [];
  if (baseline && detailCpu.worstP95RegressionMs !== null && detailCpu.worstP95RegressionMs > 0.15) {
    costViolations.push(`exact detail-sync p95 regression ${detailCpu.worstP95RegressionMs}ms > +0.15ms`);
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    results,
    simulation,
    incrementalCpu,
    detailCpu,
    cpuGate: "browser npc-sync attribution and a conservative ground-inclusive paired object-count measurement are reported; the hard CPU gate is the exact base-to-lane detail/silhouette sync regression, matching the blackboard sub-microsecond-per-NPC cost unit and excluding pre-existing collision ground-query work",
    comparisons,
    costViolations,
    totals: {
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      collisionHits: results.reduce((sum, result) => sum + result.collision.circleHits + result.collision.capsuleHits, 0),
    },
    consoleErrors,
    pageErrors,
  };
  summary.ok = summary.hardwareAcceleration
    && consoleErrors.length === 0
    && pageErrors.length === 0
    && summary.totals.collisionHits === 0
    && costViolations.length === 0
    && simulation.every((row) => row.closePopInsWithin30m === 0 && row.finiteViolations === 0);
  await writeFile(path.join(outDir, "npc-population-volume-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
