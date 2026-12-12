import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r5lifecomp1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const PRODUCTION_SEED = 1819;
const ROBUSTNESS_SEEDS = [1, 3, 5, 7, 9];
const SIMULATION_SEEDS = [PRODUCTION_SEED, ...ROBUSTNESS_SEEDS];
const SIMULATION_HZ = 10;
const CONE_HALF_ANGLE_DEG = 35;
const PRIMARY_MIN_DISTANCE_M = 8;
const PRIMARY_MAX_DISTANCE_M = 45;
const BANDS = [
  { id: "near-detail-8-15m", minDistanceM: 8, maxDistanceM: 15 },
  { id: "walking-scale-15-45m", minDistanceM: 15, maxDistanceM: 45 },
  { id: "silhouette-control-45-135m", minDistanceM: 45, maxDistanceM: 135 },
];
const VIEWS = [
  { id: "rotunda-east-colonnade-life", x: -17.121, z: 64.196, yaw: -1.308997 },
  { id: "lawn-axis-north-to-rotunda", x: -66.114, z: 156.073, yaw: -0.40151 },
  { id: "lawn-crossing-corridor", x: -66.114, z: 156.073, yaw: -2.356194 },
  { id: "commerce-cobb-actual-walk", x: 25, z: 317, yaw: -1.123479 },
  { id: "new-cabell-west-circulation", x: -204, z: 345, yaw: 0.587393 },
  { id: "engineering-mae-corridor", x: -648, z: 337, yaw: -1.047198 },
];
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

function isBrowserLifecycleError(error) {
  return /target page, context or browser has been closed|target closed|browser has been closed/i.test(String(error?.message ?? error));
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


function rafDeltaSummary(samples) {
  const ordered = [...samples].sort((a, b) => a.frameIndex - b.frameIndex);
  const deltas = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const delta = ordered[index].rafTimestampMs - ordered[index - 1].rafTimestampMs;
    if (Number.isFinite(delta) && delta > 0 && delta < 1000) deltas.push(delta);
  }
  return {
    frames: ordered.length,
    intervals: deltas.length,
    minDeltaMs: round(deltas.length ? Math.min(...deltas) : null, 3),
    meanDeltaMs: round(mean(deltas), 3),
    p95DeltaMs: round(percentile(deltas, 95), 3),
    maxDeltaMs: round(deltas.length ? Math.max(...deltas) : null, 3),
    fixedStepEquivalent: deltas.length > 0 && deltas.every((delta) => Math.abs(delta - 100) < 1e-6),
    boundary: "browser NPC integration consumes these variable rAF deltas clamped to 50ms; the deterministic machine cohort uses fixed 100ms steps, so exact frame-by-frame equivalence is impossible even when teleport order and no-reset lifecycle are aligned",
  };
}

async function importTs(root, relative) {
  return import(pathToFileURL(path.join(root, relative)).href);
}

function signedAngleDeg(view, x, z) {
  const forwardX = -Math.sin(view.yaw);
  const forwardZ = -Math.cos(view.yaw);
  const vectorX = x - view.x;
  const vectorZ = z - view.z;
  return Math.atan2(forwardX * vectorZ - forwardZ * vectorX, forwardX * vectorX + forwardZ * vectorZ) * 180 / Math.PI;
}


function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function segmentIntersectionT(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-12) return null;
  const qx = cx - ax;
  const qz = cz - az;
  const t = (qx * sz - qz * sx) / denominator;
  const u = (qx * rz - qz * rx) / denominator;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

function makeBuildingIndex(world) {
  return world.buildings.map((building) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of building.footprint) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    return { ...building, minX, maxX, minZ, maxZ };
  });
}

function horizontalBuildingBlockers(buildings, ax, az, bx, bz) {
  const minX = Math.min(ax, bx);
  const maxX = Math.max(ax, bx);
  const minZ = Math.min(az, bz);
  const maxZ = Math.max(az, bz);
  const hits = [];
  for (const building of buildings) {
    if (building.maxX < minX || building.minX > maxX || building.maxZ < minZ || building.minZ > maxZ) continue;
    // Endpoints are expected to be a camera outdoors and an NPC on admitted
    // circulation. If either is inside a footprint, horizontal containment is
    // not useful LOS evidence, so skip rather than inventing an occluder.
    if (pointInRing(ax, az, building.footprint) || pointInRing(bx, bz, building.footprint)) continue;
    let best = null;
    const ring = building.footprint;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const t = segmentIntersectionT(ax, az, bx, bz, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
      if (t !== null && t > 0.015 && t < 0.985 && (best === null || t < best)) best = t;
    }
    if (best !== null) {
      hits.push({
        buildingId: building.id,
        heightM: building.height ?? null,
        intersectionT: round(best, 4),
        intersectionX: round(ax + (bx - ax) * best, 3),
        intersectionZ: round(az + (bz - az) * best, 3),
      });
    }
  }
  return hits.sort((a, b) => a.intersectionT - b.intersectionT).slice(0, 4);
}

function groundLineOfSight(terrain, camera, npc) {
  if (!camera) return { sampled: false, occluded: false, maxClearanceM: null, minClearanceM: null, samples: 0 };
  const ax = camera.position.x;
  const az = camera.position.z;
  const ay = camera.position.y;
  const bx = npc.x;
  const bz = npc.z;
  // The hook projects torso-center at object ground + 0.9m. Reconstructing
  // exactly is impossible without the object origin, so use camera height
  // versus a conservative torso estimate derived from terrain at the NPC.
  const by = npc.torsoY ?? terrain.sampleHeight(bx, bz) + 0.9;
  const distance = Math.max(1, Math.hypot(bx - ax, bz - az));
  const samples = Math.min(64, Math.max(4, Math.ceil(distance / 2)));
  let minClearanceM = Infinity;
  let maxClearanceM = -Infinity;
  let firstOcclusion = null;
  for (let index = 1; index < samples; index += 1) {
    const t = index / samples;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const rayY = ay + (by - ay) * t;
    const groundY = terrain.sampleHeight(x, z);
    const clearance = rayY - groundY;
    minClearanceM = Math.min(minClearanceM, clearance);
    maxClearanceM = Math.max(maxClearanceM, clearance);
    if (clearance < -0.25 && firstOcclusion === null) {
      firstOcclusion = { t: round(t, 4), x: round(x, 3), z: round(z, 3), clearanceM: round(clearance, 3) };
    }
  }
  return {
    sampled: true,
    occluded: firstOcclusion !== null,
    firstOcclusion,
    minClearanceM: round(minClearanceM, 3),
    maxClearanceM: round(maxClearanceM, 3),
    samples,
  };
}

function attributeNpcVisibility(npc, camera, buildings, terrain) {
  const projected = npc.projected ?? { frameLabel: "invalid" };
  let attribution = "absent";
  let buildingBlockers = [];
  let ground = { sampled: false, occluded: false };
  if (npc.lod === "hidden" || npc.lod === "unspawned") {
    attribution = "absent";
  } else if (projected.frameLabel === "behind-camera" || projected.frameLabel === "out-of-frame" || projected.frameLabel === "invalid") {
    attribution = "out-of-frame";
  } else {
    buildingBlockers = horizontalBuildingBlockers(buildings, camera.position.x, camera.position.z, npc.x, npc.z);
    ground = groundLineOfSight(terrain, camera, npc);
    if (buildingBlockers.length > 0 || ground.occluded) attribution = "occluded";
    else if (projected.frameLabel === "edge" || npc.distanceM > 45) attribution = "edge-speck";
    else attribution = "visible";
  }
  return {
    id: npc.id,
    kind: npc.kind,
    activity: npc.activity,
    x: round(npc.x, 4),
    z: round(npc.z, 4),
    visualOriginY: round(npc.visualOriginY, 4),
    torsoY: round(npc.torsoY, 4),
    heading: round(npc.heading, 5),
    ownerType: npc.ownerType,
    ownerId: npc.ownerId,
    distanceM: round(npc.distanceM, 4),
    signedAngleDeg: round(npc.signedAngleDeg, 3),
    lod: npc.lod,
    projected,
    attribution,
    scaleBand: npc.distanceM < 8 ? "foreground-under-8m" : npc.distanceM < 15 ? "near-detail-8-15m" : npc.distanceM <= 45 ? "walking-scale-15-45m" : npc.distanceM <= 135 ? "silhouette-45-135m" : "beyond-135m",
    occluders: { buildings: buildingBlockers, ground },
  };
}

function summarizeAttribution(rows) {
  const counts = { visible: 0, occluded: 0, edgeSpeck: 0, outOfFrame: 0, absent: 0 };
  const walkerCounts = { visible: 0, occluded: 0, edgeSpeck: 0, outOfFrame: 0, absent: 0 };
  for (const row of rows) {
    const key = row.attribution === "edge-speck" ? "edgeSpeck"
      : row.attribution === "out-of-frame" ? "outOfFrame"
        : row.attribution;
    if (key in counts) counts[key] += 1;
    if (row.kind === "walker" && key in walkerCounts) walkerCounts[key] += 1;
  }
  const walkingScaleVisibleWalkers = rows.filter((row) => row.kind === "walker" && row.attribution === "visible" && row.scaleBand === "walking-scale-15-45m").length;
  const centralWalkingScaleVisibleWalkers = rows.filter((row) => row.kind === "walker"
    && row.attribution === "visible"
    && row.scaleBand === "walking-scale-15-45m"
    && Math.abs(row.projected.ndcX ?? 2) <= 0.65).length;
  return {
    counts,
    walkerCounts,
    walkingScaleVisibleWalkers,
    centralWalkingScaleVisibleWalkers,
    exactCaptureAnyVisibleWalker: walkerCounts.visible > 0,
    exactCaptureAnyWalkingScaleVisibleWalker: walkingScaleVisibleWalkers > 0,
  };
}

function makeConeAccumulator(id, minDistanceM, maxDistanceM) {
  return {
    id,
    minDistanceM,
    maxDistanceM,
    halfAngleDeg: CONE_HALF_ANGLE_DEG,
    samples: 0,
    walkerSamples: 0,
    countSum: 0,
    occupiedSamples: 0,
    maxEmptyStreakSeconds: 0,
    currentEmptySeconds: 0,
    maxCount: 0,
    maxForegroundWithin15m: 0,
    owners: new Map(),
  };
}

function ownerKey(walker) {
  if (walker.pathId) return `path:${walker.pathId}`;
  if (walker.plazaId) return `plaza:${walker.plazaId}`;
  return "unowned";
}

function addOwnerObservation(accumulator, walker, angleDeg, distanceM) {
  const key = ownerKey(walker);
  let owner = accumulator.owners.get(key);
  if (!owner) {
    owner = {
      owner: key,
      walkerSamples: 0,
      minSignedAngleDeg: angleDeg,
      maxSignedAngleDeg: angleDeg,
      signedAngleSumDeg: 0,
      minDistanceM: distanceM,
      maxDistanceM: distanceM,
      distanceSumM: 0,
    };
    accumulator.owners.set(key, owner);
  }
  owner.walkerSamples += 1;
  owner.minSignedAngleDeg = Math.min(owner.minSignedAngleDeg, angleDeg);
  owner.maxSignedAngleDeg = Math.max(owner.maxSignedAngleDeg, angleDeg);
  owner.signedAngleSumDeg += angleDeg;
  owner.minDistanceM = Math.min(owner.minDistanceM, distanceM);
  owner.maxDistanceM = Math.max(owner.maxDistanceM, distanceM);
  owner.distanceSumM += distanceM;
}

function finishConeSample(accumulator, count, foregroundCount) {
  accumulator.samples += 1;
  accumulator.walkerSamples += count;
  accumulator.countSum += count;
  accumulator.maxCount = Math.max(accumulator.maxCount, count);
  accumulator.maxForegroundWithin15m = Math.max(accumulator.maxForegroundWithin15m, foregroundCount);
  if (count > 0) {
    accumulator.occupiedSamples += 1;
    accumulator.currentEmptySeconds = 0;
  } else {
    accumulator.currentEmptySeconds += 1 / SIMULATION_HZ;
    accumulator.maxEmptyStreakSeconds = Math.max(accumulator.maxEmptyStreakSeconds, accumulator.currentEmptySeconds);
  }
}

function serializeConeAccumulator(accumulator) {
  const owners = [...accumulator.owners.values()]
    .sort((a, b) => b.walkerSamples - a.walkerSamples)
    .map((owner) => ({
      owner: owner.owner,
      walkerSamples: owner.walkerSamples,
      minSignedAngleDeg: round(owner.minSignedAngleDeg, 3),
      maxSignedAngleDeg: round(owner.maxSignedAngleDeg, 3),
      meanSignedAngleDeg: round(owner.signedAngleSumDeg / owner.walkerSamples, 3),
      minDistanceM: round(owner.minDistanceM, 3),
      maxDistanceM: round(owner.maxDistanceM, 3),
      meanDistanceM: round(owner.distanceSumM / owner.walkerSamples, 3),
    }));
  return {
    id: accumulator.id,
    minDistanceM: accumulator.minDistanceM,
    maxDistanceM: accumulator.maxDistanceM,
    halfAngleDeg: accumulator.halfAngleDeg,
    samples: accumulator.samples,
    meanCount: round(accumulator.countSum / accumulator.samples, 4),
    timeWithAnyPct: round((100 * accumulator.occupiedSamples) / accumulator.samples, 2),
    maxEmptyStreakSeconds: round(accumulator.maxEmptyStreakSeconds, 2),
    maxCount: accumulator.maxCount,
    maxForegroundWithin15m: accumulator.maxForegroundWithin15m,
    owners,
  };
}

function exactMachineCapture(view, walkers) {
  const rows = walkers.map((walker) => {
    const distanceM = Math.hypot(walker.x - view.x, walker.z - view.z);
    const angleDeg = signedAngleDeg(view, walker.x, walker.z);
    return {
      id: walker.id,
      kind: walker.kind,
      activity: walker.activity,
      x: round(walker.x, 4),
      z: round(walker.z, 4),
      heading: round(walker.heading, 5),
      ownerType: walker.pathId !== undefined ? "path" : walker.plazaId !== undefined ? "plaza" : "unowned",
      ownerId: walker.pathId ?? walker.plazaId ?? null,
      distanceM: round(distanceM, 4),
      signedAngleDeg: round(angleDeg, 3),
      primaryAngular: Math.abs(angleDeg) <= CONE_HALF_ANGLE_DEG && distanceM >= PRIMARY_MIN_DISTANCE_M && distanceM <= PRIMARY_MAX_DISTANCE_M,
    };
  });
  const primaryRows = rows.filter((row) => row.primaryAngular);
  return {
    rows,
    walkerCount: rows.length,
    primaryAngularCount: primaryRows.length,
    primaryAngularIds: primaryRows.map((row) => row.id),
    anyPrimaryAngular: primaryRows.length > 0,
    finite: rows.every((row) => Number.isFinite(row.x) && Number.isFinite(row.z) && Number.isFinite(row.heading)),
  };
}

function evaluateContinuousEvidenceIntegrity(view, seedResults) {
  const violations = [];
  const requirements = {
    evidenceOnly: true,
    cohortHistory: "one continuous deterministic cohort starts at the normal browser spawn, then follows the same six teleport poses in order with no NPC reset; nominal 10Hz integration cannot exactly reproduce browser rAF timing",
    exactCaptureSeconds: [5, 20, 35],
  };
  for (const row of seedResults) {
    if (row.finiteViolations !== 0) violations.push(`${view.id}/seed-${row.seed}: ${row.finiteViolations} non-finite walker states`);
    // Continuous cross-district teleport lifecycle placements/replacements are
    // attribution evidence, not instrumentation failure. Stable fixed-locality
    // no-pop-in integrity is enforced by the focused deterministic test.
    for (const captureTime of ["t05", "t20", "t35"]) {
      const capture = row.exactCaptures?.[captureTime];
      if (!capture) violations.push(`${view.id}/seed-${row.seed}: missing exact capture ${captureTime}`);
      else if (!capture.finite) violations.push(`${view.id}/seed-${row.seed}: non-finite exact capture ${captureTime}`);
    }
    if (!row.cohortHistory?.continuousThroughTeleports) violations.push(`${view.id}/seed-${row.seed}: cohort was not continuous`);
    if (!row.ownerEvidence) violations.push(`${view.id}/seed-${row.seed}: no path/plaza owner evidence`);
  }
  const production = seedResults.find((row) => row.seed === PRODUCTION_SEED);
  if (!production) violations.push(`${view.id}: missing production seed ${PRODUCTION_SEED}`);
  const robustRows = seedResults.filter((row) => row.seed !== PRODUCTION_SEED).map((row) => row.primaryGate);
  return {
    requirements,
    productionPassed: violations.length === 0,
    robustness: {
      seeds: ROBUSTNESS_SEEDS,
      minMeanCount: robustRows.length ? round(Math.min(...robustRows.map((row) => row.meanCount)), 4) : null,
      minTimeWithAnyPct: robustRows.length ? round(Math.min(...robustRows.map((row) => row.timeWithAnyPct)), 2) : null,
      worstEmptyStreakSeconds: robustRows.length ? round(Math.max(...robustRows.map((row) => row.maxEmptyStreakSeconds)), 2) : null,
    },
    violations,
  };
}

async function simulatePopulationProof(root) {
  const world = JSON.parse(await readFile(path.join(root, "public/data/world.json"), "utf8"));
  const { createNpcSystem } = await importTs(root, "src/game/npc/system.ts");
  const { createSeededRng } = await importTs(root, "src/game/npc/schedule.ts");
  const framesPerView = 35 * SIMULATION_HZ;
  const captureFrames = new Map([[50, "t05"], [200, "t20"], [350, "t35"]]);
  const seedViewRows = new Map(VIEWS.map((view) => [view.id, []]));

  for (const seed of SIMULATION_SEEDS) {
    const system = createNpcSystem(world, { rng: createSeededRng(seed) });
    const initialSpawn = { x: -61.56, z: 144.46 };
    const ctx = { playerX: initialSpawn.x, playerZ: initialSpawn.z, clock: { hourOfDay: 12, season: "autumn" } };
    system.update(0, ctx);
    const initialTotal = system.npcs.filter((npc) => npc.kind === "walker").length;
    let previousIds = new Set(system.npcs.filter((npc) => npc.kind === "walker").map((npc) => npc.id));
    let finiteViolations = 0;
    const initialPlacementsByView = new Map(VIEWS.map((view) => [view.id, 0]));
    const replacementPopInsByView = new Map(VIEWS.map((view) => [view.id, 0]));

    // The browser enters at INITIAL_SPAWN, waits for the world and a renderer
    // stabilization interval, then teleports continuously through all proof
    // poses. NPCs are never reset. These nominal 2.5s + six 35s fixed steps
    // reproduce that ordering, while the report explicitly discloses that rAF
    // variable frame timing makes exact bit-for-bit browser equivalence impossible.
    for (let frame = 0; frame < 25; frame += 1) system.update(1 / SIMULATION_HZ, ctx);

    for (const view of VIEWS) {
      ctx.playerX = view.x;
      ctx.playerZ = view.z;
      const primary = makeConeAccumulator("primary-gate-8-45m", PRIMARY_MIN_DISTANCE_M, PRIMARY_MAX_DISTANCE_M);
      const bands = BANDS.map((band) => makeConeAccumulator(band.id, band.minDistanceM, band.maxDistanceM));
      const exactCaptures = {};
      let radialCountSum = 0;
      let radialMax = 0;
      let maxForegroundWithin15m = 0;
      let ownerEvidence = false;

      for (let frame = 1; frame <= framesPerView; frame += 1) {
        system.update(1 / SIMULATION_HZ, ctx);
        const current = system.npcs.filter((npc) => npc.kind === "walker");
        for (const walker of current) {
          if (!Number.isFinite(walker.x) || !Number.isFinite(walker.z) || !Number.isFinite(walker.heading)) finiteViolations += 1;
          if (!previousIds.has(walker.id) && Math.hypot(walker.x - view.x, walker.z - view.z) < 30) {
            const target = frame <= 10 ? initialPlacementsByView : replacementPopInsByView;
            target.set(view.id, (target.get(view.id) ?? 0) + 1);
          }
        }
        previousIds = new Set(current.map((npc) => npc.id));

        const bandCounts = new Map(bands.map((band) => [band, 0]));
        let primaryCount = 0;
        let radialWithin45 = 0;
        let foregroundCount = 0;
        for (const walker of current) {
          const distanceM = Math.hypot(walker.x - view.x, walker.z - view.z);
          if (distanceM <= 45) radialWithin45 += 1;
          if (walker.pathId !== undefined || walker.plazaId !== undefined) ownerEvidence = true;
          const angleDeg = signedAngleDeg(view, walker.x, walker.z);
          if (Math.abs(angleDeg) <= CONE_HALF_ANGLE_DEG) {
            if (distanceM <= 15) foregroundCount += 1;
            if (distanceM >= PRIMARY_MIN_DISTANCE_M && distanceM <= PRIMARY_MAX_DISTANCE_M) {
              primaryCount += 1;
              addOwnerObservation(primary, walker, angleDeg, distanceM);
              ownerEvidence = true;
            }
            for (const band of bands) {
              const inBand = distanceM >= band.minDistanceM
                && (band.maxDistanceM === 135 ? distanceM <= band.maxDistanceM : distanceM < band.maxDistanceM);
              if (!inBand) continue;
              bandCounts.set(band, (bandCounts.get(band) ?? 0) + 1);
              addOwnerObservation(band, walker, angleDeg, distanceM);
            }
          }
        }
        finishConeSample(primary, primaryCount, foregroundCount);
        for (const band of bands) finishConeSample(band, bandCounts.get(band) ?? 0, foregroundCount);
        radialCountSum += radialWithin45;
        radialMax = Math.max(radialMax, radialWithin45);
        maxForegroundWithin15m = Math.max(maxForegroundWithin15m, foregroundCount);
        const captureLabel = captureFrames.get(frame);
        if (captureLabel) exactCaptures[captureLabel] = exactMachineCapture(view, current);
      }

      seedViewRows.get(view.id).push({
        seed,
        cohortHistory: {
          continuousThroughTeleports: true,
          initialSpawn,
          teleportOrder: VIEWS.map((row) => row.id),
          npcResetAtTeleport: false,
          nominalSecondsAtInitialSpawnBeforeFirstTeleport: 2.5,
          nominalSecondsPerView: 35,
          exactBrowserEquivalence: false,
          boundary: "deterministic 10Hz integration follows the same logical teleport/no-reset cohort history, but cannot exactly reproduce nondeterministic browser requestAnimationFrame deltas, load duration, event-loop timing, or floating-point accumulation order",
        },
        initialTotal,
        finalTotal: system.npcs.filter((npc) => npc.kind === "walker").length,
        meanWithin45: round(radialCountSum / framesPerView, 4),
        maxWithin45: radialMax,
        closeInitialPlacementWithin30m: initialPlacementsByView.get(view.id) ?? 0,
        closeReplacementPopInsWithin30m: replacementPopInsByView.get(view.id) ?? 0,
        finiteViolations,
        maxForegroundWithin15m,
        exactCaptures,
        ownerEvidence,
        primaryGate: serializeConeAccumulator(primary),
        bands: bands.map(serializeConeAccumulator),
      });
    }
  }

  return VIEWS.map((view) => {
    const seedResults = seedViewRows.get(view.id);
    const production = seedResults.find((row) => row.seed === PRODUCTION_SEED);
    return {
      id: view.id,
      x: view.x,
      z: view.z,
      yaw: view.yaw,
      simulation: {
        hz: SIMULATION_HZ,
        secondsPerView: 35,
        exactCaptureSeconds: [5, 20, 35],
        hourOfDay: 12,
        season: "autumn",
        cohortHistory: "continuous-browser-order nominal approximation; not fresh-local-cohort evidence",
      },
      bearing: "forward=(-sin(yaw),-cos(yaw)); signedAngleDeg=atan2(cross,dot) in degrees; angular evidence is never pixel visibility by itself",
      initialTotal: production?.initialTotal ?? null,
      finalTotal: production?.finalTotal ?? null,
      meanWithin45: production?.meanWithin45 ?? null,
      maxWithin45: production?.maxWithin45 ?? null,
      closeInitialPlacementWithin30m: seedResults.reduce((sum, row) => sum + row.closeInitialPlacementWithin30m, 0),
      closeReplacementPopInsWithin30m: seedResults.reduce((sum, row) => sum + row.closeReplacementPopInsWithin30m, 0),
      finiteViolations: seedResults.reduce((sum, row) => sum + row.finiteViolations, 0),
      production,
      robustSeeds: seedResults.filter((row) => row.seed !== PRODUCTION_SEED),
      gates: evaluateContinuousEvidenceIntegrity(view, seedResults),
    };
  });
}

const [url, outDir, label = "after", sourceRoot = process.cwd()] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-npc-population-volume.mjs <url> <out-dir> [label] [simulation-source-root]");
  process.exit(2);
}

await acquireBrowserProofLock();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const buildingIndex = makeBuildingIndex(world);
  const consoleErrors = [];
  const pageErrors = [];
  const launchProofSession = async () => {
    const nextBrowser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
    const nextPage = await nextBrowser.newPage({ viewport: { width: 1280, height: 800 } });
    nextPage.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    nextPage.on("pageerror", (error) => pageErrors.push(error.message));
    await nextPage.addInitScript(() => {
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
    await nextPage.goto(`${url}${separator}${UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM}=1&uvaPerfAttrib=ring&uvaPerfAttribCapacity=1200`, { waitUntil: "domcontentloaded" });
    const menuButton = nextPage.getByRole("button", { name: /enter the grounds/i }).first();
    await menuButton.waitFor({ state: "visible", timeout: 90000 });
    await menuButton.click({ timeout: 60000 });
    await nextPage.waitForFunction(() => window.__UVA_PERF__?.getWorldLoading?.().phase === "ready", undefined, { timeout: 90000 });
    await nextPage.waitForTimeout(2500);
    await nextPage.evaluate(() => {
      const main = document.querySelector("main");
      if (main) [...main.children].forEach((child, index) => {
        if (index > 0 && child instanceof HTMLElement) child.style.display = "none";
      });
      const root = document.querySelector("#root");
      [...document.body.children].forEach((child) => {
        if (child !== root && child instanceof HTMLElement && child.tagName !== "SCRIPT") child.style.display = "none";
      });
    });
    const rendererString = await nextPage.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
      if (!gl) return "unavailable";
      const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
      return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    return { browser: nextBrowser, page: nextPage, webglRendererString: rendererString };
  };

  let session = await launchProofSession();
  browser = session.browser;
  let page = session.page;
  let webglRendererString = session.webglRendererString;

  const results = [];
  const poseViolations = [];
  const captureViolations = [];
  const viewsPerBrowserSegment = 3;
  const viewSegments = [];
  for (let startIndex = 0; startIndex < VIEWS.length; startIndex += viewsPerBrowserSegment) {
    viewSegments.push(VIEWS.slice(startIndex, startIndex + viewsPerBrowserSegment));
  }
  const browserSegmentRestarts = [];
  for (const [segmentIndex, segmentViews] of viewSegments.entries()) {
    let segmentRestarted = false;
    for (;;) {
      const resultsBeforeSegment = results.length;
      try {
        // Keep each half of the matrix continuous without resetting NPCs, but
        // use a fresh browser at the disclosed midpoint. This bounds the shared
        // Vulkan/Chromium crash exposure while preserving no-reset evidence inside
        // each segment; the machine simulation remains the full six-view sequence.
        if (segmentIndex > 0 || segmentRestarted) {
          if (browser) await browser.close().catch(() => {});
          session = await launchProofSession();
          browser = session.browser;
          page = session.page;
          webglRendererString = session.webglRendererString;
        }
        for (const [localIndex, view] of segmentViews.entries()) {
          const index = segmentIndex * viewsPerBrowserSegment + localIndex;
          const yaw = view.yaw;
          const groundY = terrain.sampleHeight(view.x, view.z);
          const viewStartedAt = Date.now();
          await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
            window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
            window.__UVA_PERF__?.resetPerfAttribution();
          }, { x: view.x, z: view.z, yaw, groundY });
          await page.waitForTimeout(1100);
          await page.waitForFunction(() => (window.__UVA_PERF__?.getRendererInfo?.().triangles ?? 0) > 0, undefined, { timeout: 30000 });
          await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
          await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());

          const screenshots = {};
          const captureStates = {};
          const playerStates = {};
          const captureElapsedMs = {};
          const npcProofStates = {};
          const npcProofPostStates = {};
          const attributionCaptures = {};
          const projectionSync = {};
          const allSamples = [];
          const captureAt = async (labelSuffix, targetElapsedMs) => {
            await page.waitForTimeout(Math.max(0, targetElapsedMs - (Date.now() - viewStartedAt)));
            captureElapsedMs[labelSuffix] = Date.now() - viewStartedAt;
            const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}-${labelSuffix}.png`;
            // Sample copied live state immediately around the compositor capture.
            // The pre/post timestamps quantify the unavoidable non-atomic boundary:
            // proof tooling cannot pause NPC simulation without violating the zero
            // behavior-change contract, and Playwright cannot couple a screenshot to
            // an in-page read in one browser primitive.
            const state = await page.evaluate(() => ({
              player: window.__UVA_PERF__?.getPlayer() ?? null,
              capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
              npcProof: window.__UVA_PERF__?.getNpcProofState?.() ?? null,
              samples: window.__UVA_PERF__?.drainPerfAttributionSamples() ?? [],
            }));
            await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
            const postNpcProof = await page.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null);
            screenshots[labelSuffix] = filename;
            captureStates[labelSuffix] = state.capture;
            playerStates[labelSuffix] = state.player;
            npcProofStates[labelSuffix] = state.npcProof;
            npcProofPostStates[labelSuffix] = postNpcProof;
            projectionSync[labelSuffix] = {
              preCaptureElapsedMs: captureElapsedMs[labelSuffix],
              preCapturedAtMs: state.npcProof?.capturedAtMs ?? null,
              postCapturedAtMs: postNpcProof?.capturedAtMs ?? null,
              preToPostHookDeltaMs: state.npcProof && postNpcProof ? round(postNpcProof.capturedAtMs - state.npcProof.capturedAtMs, 3) : null,
              atomicWithPixels: false,
              boundary: "NPC state is sampled immediately before and after screenshot capture without pausing simulation; projection labels are therefore exact for the sampled states and approximate within the measured pre/post interval for pixels",
            };
            if (state.npcProof?.camera) {
              const rows = state.npcProof.npcs.map((npc) => attributeNpcVisibility(npc, state.npcProof.camera, buildingIndex, terrain));
              attributionCaptures[labelSuffix] = {
                capturedAtMs: state.npcProof.capturedAtMs,
                camera: state.npcProof.camera,
                rows,
                summary: summarizeAttribution(rows),
              };
            } else {
              attributionCaptures[labelSuffix] = { error: "missing copied NPC proof state or camera", rows: [], summary: summarizeAttribution([]) };
              captureViolations.push(`${view.id}/${labelSuffix}: missing copied NPC proof state/camera`);
            }
            allSamples.push(...state.samples);
            if (!state.player) poseViolations.push(`${view.id}/${labelSuffix}: missing player state`);
            else {
              if (Math.abs(state.player.x - view.x) > 0.001 || Math.abs(state.player.z - view.z) > 0.001) {
                poseViolations.push(`${view.id}/${labelSuffix}: position (${state.player.x},${state.player.z}) != (${view.x},${view.z})`);
              }
              if (Math.abs(state.player.yaw - yaw) > 0.000001) {
                poseViolations.push(`${view.id}/${labelSuffix}: yaw ${state.player.yaw} != ${yaw}`);
              }
            }
            if (state.capture?.proofHideLocalAvatar !== true || state.capture?.localAvatarGroupVisible !== false) {
              captureViolations.push(`${view.id}/${labelSuffix}: local avatar hide state invalid ${JSON.stringify(state.capture)}`);
            }
            if (state.capture?.proofHideNpcs !== false || state.capture?.npcGroupVisible !== true) {
              captureViolations.push(`${view.id}/${labelSuffix}: NPC visibility state invalid ${JSON.stringify(state.capture)}`);
            }
            if (state.npcProof?.camera?.matrixWorldInverseConsistent !== true || state.npcProof?.camera?.matrixWorldTransformConsistent !== true) {
              captureViolations.push(`${view.id}/${labelSuffix}: camera matrix not render-fresh ${JSON.stringify(state.npcProof?.camera ? {
                inverseMaxAbsError: state.npcProof.camera.matrixWorldInverseMaxAbsError,
                transformMaxAbsError: state.npcProof.camera.matrixWorldTransformMaxAbsError,
              } : null)}`);
            }
          };

          // The teleport happens at t00. Renderer stabilization consumes about one
          // second, then these waits put the captures at the required t05/t20/t35
          // rather than selecting one lucky frame.
          await captureAt("t05", 5000);
          await captureAt("t20", 20000);
          await captureAt("t35", 35000);

          const state = await page.evaluate(() => ({
            renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
          }));
          const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
          const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
          results.push({
            id: view.id,
            screenshot: screenshots.t05,
            screenshots,
            captureStates,
            playerStates,
            captureElapsedMs,
            npcProofStates,
            npcProofPostStates,
            attributionCaptures,
            projectionSync,
            x: view.x,
            z: view.z,
            yaw: round(yaw, 6),
            browserSegment: segmentIndex,
            browserSegmentRestarted: segmentRestarted,
            renderer: state.renderer,
            capture: captureStates.t35,
            perf: perfSummary(allSamples),
            rafTimingEvidence: rafDeltaSummary(allSamples),
            collision: { circleHits, capsuleHits },
          });
        }
        break;
      } catch (error) {
        if (!isBrowserLifecycleError(error) || segmentRestarted) throw error;
        segmentRestarted = true;
        results.splice(resultsBeforeSegment);
        browserSegmentRestarts.push({
          segmentIndex,
          viewIds: segmentViews.map((view) => view.id),
          error: String(error?.message ?? error),
          boundary: "browser segment restarted once after infrastructure failure; captures in the restarted segment are continuous with each other but not with the failed partial attempt",
        });
      }
    }
  }

  const simulation = await simulatePopulationProof(sourceRoot);
  // The projection hook is diagnostic-only, but population/circulation lanes
  // intentionally change runtime behavior. Their cost is therefore read from
  // measured attribution rather than asserted away by this harness.
  const costViolations = []; // populated by lanes whose contract adds a hard machine cost gate

  const compositionViolations = simulation.flatMap((row) => row.gates.violations);
  const summary = {
    schemaVersion: 3,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    proofComposition: {
      method: "browser-correlated attribution: copied live NPC/camera state at fixed t05/t20/t35, Three.js perspective projection, deterministic horizontal building/ground LOS evidence, plus a continuous-cohort-order nominal 10Hz machine simulation (production seed 1819 and robustness seeds 1/3/5/7/9); angular census is evidence context, not pixel visibility",
      cohortBoundary: "browser evidence is continuous with no NPC reset inside two disclosed three-view segments (views 1-3, then views 4-6 in a fresh browser). The midpoint fresh-browser boundary resets the live browser cohort and is explicit rather than hidden. Machine evidence reproduces the full six-view logical order and no-reset lifecycle at nominal fixed timing, but exact frame-by-frame equivalence is impossible because browser NPC integration consumes nondeterministic rAF/load/event-loop dt",
      runtimeCostCeiling: "behavioral population/circulation cost is measured rather than assumed; copied projection state is constructed only when proof tooling explicitly invokes the diagnostic hook",
      suggestedRuntimeEvidenceThresholds: "calibration-only, not committed occupancy acceptance: inspect exact browser attribution; future lifecycle evidence requires full cohort slots dominated by nonlocal legacy walkers while approach-capable local corridors remain underfilled; future pose/occlusion dominance requires angularly present walkers classified occluded/edge/out-of-frame; future presence/low-fi dominance requires visible walking-scale walkers in at least two of three core captures",
    },
    browserSegments: viewSegments.map((segmentViews, segmentIndex) => ({ segmentIndex, viewIds: segmentViews.map((view) => view.id), continuousWithinSegment: true })),
    browserSegmentRestarts,
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    results,
    simulation,
    compositionViolations,
    runtimeCostEvidence: "the copied projection hook itself remains proof-only; behavioral population/circulation cost is not assumed zero and must be judged from the measured npc-sync/gameplay attribution in this report",
    costViolations,
    poseViolations,
    captureViolations,
    totals: {
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      collisionHits: results.reduce((sum, result) => sum + result.collision.circleHits + result.collision.capsuleHits, 0),
      compositionViolations: compositionViolations.length,
      poseViolations: poseViolations.length,
      captureViolations: captureViolations.length,
    },
    consoleErrors,
    pageErrors,
  };
  summary.ok = summary.hardwareAcceleration
    && consoleErrors.length === 0
    && pageErrors.length === 0
    && summary.totals.collisionHits === 0
    && costViolations.length === 0
    && compositionViolations.length === 0
    && poseViolations.length === 0
    && captureViolations.length === 0
    && simulation.every((row) => row.finiteViolations === 0);
  await writeFile(path.join(outDir, "npc-population-volume-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
