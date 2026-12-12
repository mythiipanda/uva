import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { sampleNpcGround } from "../src/game/npc/grounding.ts";
import { axisCoords, axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6npcform1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const REGIONS = [
  { id: "lawn-close-walker", anchor: { x: -66.114, z: 156.073, yaw: -2.356194 }, radiusM: 75 },
  { id: "commerce-close-walker", anchor: { x: 25, z: 317, yaw: -1.123479 }, radiusM: 85 },
];
const CLOSE_BACK_M = 3.8;
const CLOSE_SIDE_M = 1.1;
const SILHOUETTE_BACK_M = 58;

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

function round(value, digits = 5) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function perfSummary(samples) {
  const phase = (name) => samples.map((sample) => sample.phases?.[name] ?? 0);
  return {
    frames: samples.length,
    frameP95Ms: round(percentile(samples.map((sample) => sample.durationMs ?? 0), 95), 4),
    npcSyncP95Ms: round(percentile(phase("npc-sync"), 95), 4),
    npcSyncMeanMs: round(mean(phase("npc-sync")), 4),
    gameplayUpdateP95Ms: round(percentile(phase("gameplay-update"), 95), 4),
    webglRenderP95Ms: round(percentile(phase("webgl-render"), 95), 4),
  };
}

function forwardForYaw(yaw) {
  // NPC heading is object-local +Z after rotation.y: movement and body faces
  // use (sin(heading), cos(heading)). Camera yaw uses the opposite -Z
  // convention, so keeping these separate is essential for trailing shots.
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function cameraBehindNpc(npc, backM, sideM) {
  const forward = forwardForYaw(npc.heading);
  const right = { x: -forward.z, z: forward.x };
  const x = npc.x - forward.x * backM + right.x * sideM;
  const z = npc.z - forward.z * backM + right.z * sideM;
  return { x, z, yaw: yawToward(x, z, npc.x, npc.z), targetId: npc.id };
}

function cameraFrontNpc(npc, frontM, sideM) {
  const forward = forwardForYaw(npc.heading);
  const right = { x: -forward.z, z: forward.x };
  const x = npc.x + forward.x * frontM + right.x * sideM;
  const z = npc.z + forward.z * frontM + right.z * sideM;
  return { x, z, yaw: yawToward(x, z, npc.x, npc.z), targetId: npc.id };
}

function cameraAlongLawn(axis, npc, distanceM, lateralOffset = 0) {
  const coords = axisCoords(axis, npc.x, npc.z);
  const backwardT = coords.t - distanceM;
  const forwardT = coords.t + distanceM;
  const t = backwardT >= 38 ? backwardT : Math.min(axis.length - 38, forwardT);
  const l = Math.max(-18, Math.min(18, coords.l + lateralOffset));
  const [x, z] = axisPoint(axis, t, l);
  return { x, z, yaw: yawToward(x, z, npc.x, npc.z), targetId: npc.id, lawnT: t, lawnL: l };
}

function cameraCollisionCounts(collision, terrain, pose) {
  const groundY = terrain.sampleHeight(pose.x, pose.z);
  return {
    groundY,
    circleHits: collision.resolveCircle(pose.x, pose.z, 0.62, groundY).length,
    capsuleHits: collision.resolveCapsule(pose.x, pose.z, 0.62, groundY + 0.03, groundY + 1.95).length,
  };
}

function npcById(state, id) {
  return state?.npcs?.find((npc) => npc.id === id) ?? null;
}

function npcCensus(state) {
  const byLod = {};
  const byKind = {};
  for (const npc of state?.npcs ?? []) {
    byLod[npc.lod ?? "unknown"] = (byLod[npc.lod ?? "unknown"] ?? 0) + 1;
    byKind[npc.kind ?? "unknown"] = (byKind[npc.kind ?? "unknown"] ?? 0) + 1;
  }
  return { total: state?.npcs?.length ?? 0, byLod, byKind };
}

function sameRendererKeys(a, b) {
  return Boolean(a && b)
    && a.calls === b.calls
    && a.triangles === b.triangles
    && a.geometries === b.geometries
    && a.textures === b.textures
    && a.programs === b.programs;
}

function selectWalker(state, anchor, radiusM) {
  const rows = (state?.npcs ?? [])
    .filter((npc) => npc.kind === "walker" && npc.lod !== "unspawned" && npc.lod !== "hidden")
    .map((npc) => ({
      ...npc,
      anchorDistanceM: Math.hypot(npc.x - anchor.x, npc.z - anchor.z),
    }))
    .filter((npc) => npc.anchorDistanceM <= radiusM)
    .sort((a, b) => a.anchorDistanceM - b.anchorDistanceM);
  return rows[0] ?? null;
}

function groundingEvidence(npc, collision) {
  if (!npc) return null;
  const groundY = sampleNpcGround(collision, npc.x, npc.z);
  return {
    npcId: npc.id,
    x: round(npc.x, 4),
    z: round(npc.z, 4),
    visualOriginY: round(npc.visualOriginY, 4),
    sampledGroundY: round(groundY, 4),
    visualMinusSampledGroundM: round((npc.visualOriginY ?? 0) - groundY, 4),
  };
}

async function npcState(page) {
  return page.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null);
}

async function teleport(page, terrain, pose) {
  const groundY = terrain.sampleHeight(pose.x, pose.z);
  await page.evaluate(({ x, z, yaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, yaw, nextGroundY);
  }, { x: pose.x, z: pose.z, yaw: pose.yaw, groundY });
  return groundY;
}

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-npc-humanform.mjs <url> <out-dir> [label]");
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
  const violations = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((landmarkIds) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: false },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
  }, world.landmarks.map((landmark) => landmark.id));

  const separator = url.includes("?") ? "&" : "?";
  await page.goto(`${url}${separator}${UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM}=1&uvaPerfAttrib=ring&uvaPerfAttribCapacity=1200`, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => window.__UVA_PERF__?.getWorldLoading?.().phase === "ready", undefined, { timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (main) [...main.children].forEach((child, index) => {
      if (index > 0 && child instanceof HTMLElement) child.style.display = "none";
    });
  });
  const webglRendererString = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    if (!gl) return "unavailable";
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });

  const views = [];
  async function captureScreenshot(viewId, shotId, targetId, extra = {}, recompose = null) {
    const filename = `${viewId}-${shotId}-${label}.png`;
    let pre = null;
    let post = null;
    let rendererBefore = null;
    let rendererAfter = null;
    let rendererStable = false;
    let rendererStabilityAttempts = 0;
    for (; rendererStabilityAttempts < 4 && !rendererStable; rendererStabilityAttempts += 1) {
      if (rendererStabilityAttempts > 0) await page.waitForTimeout(120);
      if (recompose) {
        await recompose();
        // Allow one rendered frame after a moving-target recomposition so the
        // repeated renderer read measures the exact recomposed frustum.
        await page.waitForTimeout(100);
      }
      pre = await npcState(page);
      rendererBefore = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
      rendererAfter = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      post = await npcState(page);
      rendererStable = sameRendererKeys(rendererBefore, rendererAfter);
    }
    const targetPre = npcById(pre, targetId);
    const targetPost = npcById(post, targetId);
    const renderer = rendererAfter;
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    const capture = {
      filename,
      targetId,
      npcCensusPre: npcCensus(pre),
      npcCensusPost: npcCensus(post),
      renderer,
      rendererBefore,
      rendererStable,
      rendererStabilityAttempts,
      targetPre: targetPre ? {
        x: round(targetPre.x, 4),
        z: round(targetPre.z, 4),
        heading: round(targetPre.heading, 5),
        distanceM: round(targetPre.distanceM, 4),
        lod: targetPre.lod,
        activity: targetPre.activity,
        projectedFrameLabel: targetPre.projected?.frameLabel ?? null,
      } : null,
      targetPost: targetPost ? {
        x: round(targetPost.x, 4),
        z: round(targetPost.z, 4),
        heading: round(targetPost.heading, 5),
        distanceM: round(targetPost.distanceM, 4),
        lod: targetPost.lod,
        activity: targetPost.activity,
        projectedFrameLabel: targetPost.projected?.frameLabel ?? null,
      } : null,
      groundingPre: groundingEvidence(targetPre, collision),
      perf: perfSummary(samples),
      ...extra,
    };
    if (!targetPre) violations.push(`${viewId}/${shotId}: target ${targetId} missing before capture`);
    if (!targetPost) violations.push(`${viewId}/${shotId}: target ${targetId} missing after capture`);
    if (!rendererStable) violations.push(`${viewId}/${shotId}: renderer keys unstable across repeated exact capture after ${rendererStabilityAttempts} attempts`);
    return capture;
  }

  for (const region of REGIONS) {
    await teleport(page, terrain, region.anchor);
    await page.waitForTimeout(1800);
    const regionalState = await npcState(page);
    const target = selectWalker(regionalState, region.anchor, region.radiusM);
    if (!target) {
      violations.push(`${region.id}: no walker target within ${region.radiusM}m of anchor`);
      continue;
    }
    const closePose = cameraBehindNpc(target, CLOSE_BACK_M, CLOSE_SIDE_M);
    const closeGroundY = await teleport(page, terrain, closePose);
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(450);
    const closeCollision = {
      circleHits: collision.resolveCircle(closePose.x, closePose.z, 0.62, closeGroundY).length,
      capsuleHits: collision.resolveCapsule(closePose.x, closePose.z, 0.62, closeGroundY + 0.03, closeGroundY + 1.95).length,
    };
    const captures = [];
    const closeExtra = {
      viewDefinition: "camera recomposed 3.8m behind and 1.1m right of the selected seeded walker immediately before each exact capture attempt; yaw exactly faces the walker",
      anchor: region.anchor,
      selectedWalker: { id: target.id, x: round(target.x, 4), z: round(target.z, 4), heading: round(target.heading, 5) },
      camera: { x: round(closePose.x, 4), z: round(closePose.z, 4), yaw: round(closePose.yaw, 6), groundY: round(closeGroundY, 4) },
      collision: closeCollision,
    };
    const recomposeClose = async () => {
      const state = await npcState(page);
      const current = npcById(state, target.id);
      if (!current) return;
      const pose = cameraBehindNpc(current, CLOSE_BACK_M, CLOSE_SIDE_M);
      const groundY = await teleport(page, terrain, pose);
      closeExtra.camera = { x: round(pose.x, 4), z: round(pose.z, 4), yaw: round(pose.yaw, 6), groundY: round(groundY, 4) };
      closeExtra.collision = {
        circleHits: collision.resolveCircle(pose.x, pose.z, 0.62, groundY).length,
        capsuleHits: collision.resolveCapsule(pose.x, pose.z, 0.62, groundY + 0.03, groundY + 1.95).length,
      };
      closeExtra.recomposedWalker = { id: current.id, x: round(current.x, 4), z: round(current.z, 4), heading: round(current.heading, 5) };
    };
    captures.push(await captureScreenshot(region.id, "stride-a", target.id, closeExtra, recomposeClose));
    await page.waitForTimeout(720);
    const strideBState = await npcState(page);
    const strideBTarget = npcById(strideBState, target.id);
    let strideBCollision = null;
    if (strideBTarget) {
      const strideBPose = cameraBehindNpc(strideBTarget, CLOSE_BACK_M, CLOSE_SIDE_M);
      const strideBGroundY = await teleport(page, terrain, strideBPose);
      await page.waitForTimeout(300);
      await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
      await page.waitForTimeout(300);
      strideBCollision = {
        circleHits: collision.resolveCircle(strideBPose.x, strideBPose.z, 0.62, strideBGroundY).length,
        capsuleHits: collision.resolveCapsule(strideBPose.x, strideBPose.z, 0.62, strideBGroundY + 0.03, strideBGroundY + 1.95).length,
      };
      const strideBExtra = {
        viewDefinition: "camera recomposed 3.8m behind and 1.1m right of the same walker immediately before each exact second-stride capture attempt; yaw exactly faces the walker",
        camera: { x: round(strideBPose.x, 4), z: round(strideBPose.z, 4), yaw: round(strideBPose.yaw, 6), groundY: round(strideBGroundY, 4) },
        collision: strideBCollision,
      };
      captures.push(await captureScreenshot(region.id, "stride-b", target.id, strideBExtra, async () => {
        const state = await npcState(page);
        const current = npcById(state, target.id);
        if (!current) return;
        const pose = cameraBehindNpc(current, CLOSE_BACK_M, CLOSE_SIDE_M);
        const groundY = await teleport(page, terrain, pose);
        strideBExtra.camera = { x: round(pose.x, 4), z: round(pose.z, 4), yaw: round(pose.yaw, 6), groundY: round(groundY, 4) };
        strideBExtra.collision = {
          circleHits: collision.resolveCircle(pose.x, pose.z, 0.62, groundY).length,
          capsuleHits: collision.resolveCapsule(pose.x, pose.z, 0.62, groundY + 0.03, groundY + 1.95).length,
        };
      }));
    } else {
      captures.push(await captureScreenshot(region.id, "stride-b", target.id));
    }

    const frontState = await npcState(page);
    const frontTarget = npcById(frontState, target.id);
    if (frontTarget) {
      const frontCandidates = [1.2, -1.2].map((sideM) => {
        const pose = cameraFrontNpc(frontTarget, 4.6, sideM);
        return { pose, sideM, collision: cameraCollisionCounts(collision, terrain, pose) };
      });
      const selectedFront = frontCandidates.find((candidate) => candidate.collision.circleHits === 0 && candidate.collision.capsuleHits === 0) ?? frontCandidates[0];
      const frontPose = selectedFront.pose;
      const frontGroundY = await teleport(page, terrain, frontPose);
      await page.waitForTimeout(300);
      await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
      await page.waitForTimeout(300);
      const frontCollision = {
        circleHits: collision.resolveCircle(frontPose.x, frontPose.z, 0.62, frontGroundY).length,
        capsuleHits: collision.resolveCapsule(frontPose.x, frontPose.z, 0.62, frontGroundY + 0.03, frontGroundY + 1.95).length,
      };
      const frontExtra = {
        viewDefinition: "camera recomposed 4.6m ahead and 1.2m to the collision-free side of the same walker immediately before each exact capture attempt, yielding a close front/three-quarter face, collar, shirt-front, and hand view; yaw exactly faces the walker",
        camera: { x: round(frontPose.x, 4), z: round(frontPose.z, 4), yaw: round(frontPose.yaw, 6), groundY: round(frontGroundY, 4), sideM: selectedFront.sideM },
        collision: frontCollision,
        collisionCandidates: frontCandidates.map((candidate) => ({ sideM: candidate.sideM, circleHits: candidate.collision.circleHits, capsuleHits: candidate.collision.capsuleHits })),
      };
      captures.push(await captureScreenshot(region.id, "front-three-quarter", target.id, frontExtra, async () => {
        const state = await npcState(page);
        const current = npcById(state, target.id);
        if (!current) return;
        const candidatesNow = [1.2, -1.2].map((sideM) => {
          const pose = cameraFrontNpc(current, 4.6, sideM);
          return { pose, sideM, collision: cameraCollisionCounts(collision, terrain, pose) };
        });
        const selectedNow = candidatesNow.find((candidate) => candidate.collision.circleHits === 0 && candidate.collision.capsuleHits === 0) ?? candidatesNow[0];
        const pose = selectedNow.pose;
        const groundY = await teleport(page, terrain, pose);
        frontExtra.camera = { x: round(pose.x, 4), z: round(pose.z, 4), yaw: round(pose.yaw, 6), groundY: round(groundY, 4), sideM: selectedNow.sideM };
        frontExtra.collision = {
          circleHits: collision.resolveCircle(pose.x, pose.z, 0.62, groundY).length,
          capsuleHits: collision.resolveCapsule(pose.x, pose.z, 0.62, groundY + 0.03, groundY + 1.95).length,
        };
        frontExtra.collisionCandidates = candidatesNow.map((candidate) => ({ sideM: candidate.sideM, circleHits: candidate.collision.circleHits, capsuleHits: candidate.collision.capsuleHits }));
      }));
      if (frontExtra.collision.circleHits !== 0 || frontExtra.collision.capsuleHits !== 0) violations.push(`${region.id}: front-three-quarter camera collision hits ${JSON.stringify(frontExtra.collision)}`);
    } else {
      violations.push(`${region.id}: front-three-quarter target ${target.id} missing`);
    }
    for (const capture of captures) {
      const distance = capture.targetPre?.distanceM;
      if (distance === null || distance === undefined || distance < 3.5 || distance > 13) violations.push(`${region.id}: walker distance ${distance} outside close walking-scale band`);
      if (capture.targetPre?.lod !== "detail") violations.push(`${region.id}: target LOD ${capture.targetPre?.lod} is not detail`);
      const groundDelta = capture.groundingPre?.visualMinusSampledGroundM;
      if (groundDelta === null || groundDelta === undefined || groundDelta < -0.025 || groundDelta > 0.07) violations.push(`${region.id}: grounding delta ${groundDelta} outside [-0.025,0.07]`);
    }
    if (captures[0]?.collision && (captures[0].collision.circleHits !== 0 || captures[0].collision.capsuleHits !== 0)) violations.push(`${region.id}: close camera collision hits ${JSON.stringify(captures[0].collision)}`);
    if (captures[1]?.collision && (captures[1].collision.circleHits !== 0 || captures[1].collision.capsuleHits !== 0)) violations.push(`${region.id}: stride-b camera collision hits ${JSON.stringify(captures[1].collision)}`);
    views.push({ id: region.id, kind: "close-detail", targetId: target.id, camera: closePose, captures, collision: closeCollision });
  }

  // Return to the Lawn cohort and place the camera within the open Lawn panel,
  // along the measured long axis rather than inside the colonnade/wall band.
  // The silhouette LOD is distance-driven; 58m is safely outside the hysteresis
  // band while still near enough to inspect shape readability.
  const lawn = REGIONS[0];
  await teleport(page, terrain, lawn.anchor);
  await page.waitForTimeout(1500);
  const lawnState = await npcState(page);
  const silhouetteTarget = selectWalker(lawnState, lawn.anchor, lawn.radiusM);
  const lawnAxisForProof = lawnAxis(world);
  if (!silhouetteTarget) {
    violations.push("lawn-distant-silhouette: no walker target available");
  } else if (!lawnAxisForProof) {
    violations.push("lawn-distant-silhouette: measured Lawn axis unavailable");
  } else {
    const candidates = [0, 5, -5, 10, -10, 16, -16].map((lateralOffset) => {
      const pose = cameraAlongLawn(lawnAxisForProof, silhouetteTarget, SILHOUETTE_BACK_M, lateralOffset);
      return { pose, lateralOffset, collision: cameraCollisionCounts(collision, terrain, pose) };
    });
    const selected = candidates.find((candidate) => candidate.collision.circleHits === 0 && candidate.collision.capsuleHits === 0) ?? candidates[0];
    const pose = selected.pose;
    const groundY = selected.collision.groundY;
    await teleport(page, terrain, pose);
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(450);
    const collisionHits = {
      circleHits: selected.collision.circleHits,
      capsuleHits: selected.collision.capsuleHits,
    };
    const capture = await captureScreenshot("lawn-distant-silhouette", "single", silhouetteTarget.id, {
      viewDefinition: "camera fixed 58m from the selected seeded Lawn walker along the measured open-Lawn axis at selection time, with collision-free lateral fallback; yaw exactly faces the walker",
      camera: { x: round(pose.x, 4), z: round(pose.z, 4), yaw: round(pose.yaw, 6), groundY: round(groundY, 4), lawnT: round(pose.lawnT, 3), lawnL: round(pose.lawnL, 3), lateralOffset: selected.lateralOffset },
      collision: collisionHits,
      collisionCandidates: candidates.map((candidate) => ({ lateralOffset: candidate.lateralOffset, circleHits: candidate.collision.circleHits, capsuleHits: candidate.collision.capsuleHits, lawnT: round(candidate.pose.lawnT, 3), lawnL: round(candidate.pose.lawnL, 3) })),
    });
    if (capture.targetPre?.lod !== "silhouette") violations.push(`lawn-distant-silhouette: target LOD ${capture.targetPre?.lod} is not silhouette`);
    if ((capture.targetPre?.distanceM ?? 0) < 45) violations.push(`lawn-distant-silhouette: target distance ${capture.targetPre?.distanceM} inside detail band`);
    if (collisionHits.circleHits !== 0 || collisionHits.capsuleHits !== 0) violations.push(`lawn-distant-silhouette: camera collision hits ${JSON.stringify(collisionHits)}`);
    views.push({ id: "lawn-distant-silhouette", kind: "silhouette", targetId: silhouetteTarget.id, camera: pose, captures: [capture], collision: collisionHits });
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    acceptanceViews: [
      "lawn-close-walker stride-a/stride-b plus front-three-quarter: recomposed 3.8m behind and 1.1m right, then recomposed 4.6m ahead and 1.2m to the collision-free side of a seeded Lawn walker",
      "commerce-close-walker stride-a/stride-b plus front-three-quarter: recomposed 3.8m behind and 1.1m right, then recomposed 4.6m ahead and 1.2m to the collision-free side of a seeded Commerce walker",
      "lawn-distant-silhouette: 58m from a seeded Lawn walker along the measured open-Lawn axis, outside the 45m detail cutoff",
    ],
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    views,
    violations,
    totals: {
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      violations: violations.length,
    },
    consoleErrors,
    pageErrors,
  };
  summary.ok = summary.hardwareAcceleration && consoleErrors.length === 0 && pageErrors.length === 0 && violations.length === 0;
  await writeFile(path.join(outDir, "npc-humanform-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
