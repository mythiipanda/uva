import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAvatar } from "../src/game/player/Avatar.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6avatarform3";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = `${LANE_ID}:${process.pid}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const HATS = ["none", "cap", "beanie", "cavalier"];
const COST_VIEW_IDS = ["lawn-idle-third-person", "lawn-walk-back-midstride", "lawn-idle-front-close-shape", "lawn-walk-front-midstride"];
const VERTEX_COLOR_MEMORY_BUDGET_BYTES = 2 * 1024;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Acquire both serialization domains without holding one while merely waiting
 * for the other. That avoids cross-lane deadlock on this shared VM: whenever
 * either lock is busy, this lane owns neither lock while it sleeps. */
async function acquireSerializedProofLocks() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(HEAVY_LOCK_DIR);
      writeFileSync(path.join(HEAVY_LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) {
        const owner = existsSync(path.join(HEAVY_LOCK_DIR, "owner")) ? readFileSync(path.join(HEAVY_LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for heavy validation lock owned by ${owner}`);
      }
      await sleep(1000);
      continue;
    }

    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
      return;
    } catch (error) {
      releaseHeavyValidationLock();
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(1000);
    }
  }
}

function releaseOwnedLock(lockDir) {
  const ownerPath = path.join(lockDir, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LOCK_OWNER && owner !== LANE_ID) return;
  unlinkSync(ownerPath);
  rmdirSync(lockDir);
}

function releaseBrowserProofLock() {
  releaseOwnedLock(LOCK_DIR);
}

function releaseHeavyValidationLock() {
  releaseOwnedLock(HEAVY_LOCK_DIR);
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
    avatarUpdateP95Ms: round(percentile(phase("avatar-remote-update"), 95), 4),
    avatarUpdateMeanMs: round(mean(phase("avatar-remote-update")), 4),
    gameplayUpdateP95Ms: round(percentile(phase("gameplay-update"), 95), 4),
    webglRenderP95Ms: round(percentile(phase("webgl-render"), 95), 4),
  };
}

function geometryTriangles(geometry) {
  if (!geometry) return 0;
  return Math.round((geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0) / 3);
}

function materialTextureCount(material) {
  let count = 0;
  for (const value of Object.values(material)) {
    if (value && typeof value === "object" && value.isTexture) count += 1;
  }
  return count;
}

function avatarCensus(customization) {
  const avatar = createAvatar(customization);
  let meshes = 0;
  let triangles = 0;
  const materials = new Set();
  const geometryIds = new Set();
  let vertexColorBytes = 0;
  let vertexPositionBytes = 0;
  let vertexIndexBytes = 0;
  let uniqueVertexCount = 0;
  const meshRows = [];
  avatar.group.traverse((object) => {
    if (!object.isMesh) return;
    meshes += 1;
    const tris = geometryTriangles(object.geometry);
    triangles += tris;
    if (!geometryIds.has(object.geometry.id)) {
      geometryIds.add(object.geometry.id);
      vertexColorBytes += object.geometry.attributes.color?.array?.byteLength ?? 0;
      vertexPositionBytes += object.geometry.attributes.position?.array?.byteLength ?? 0;
      vertexIndexBytes += object.geometry.index?.array?.byteLength ?? 0;
      uniqueVertexCount += object.geometry.attributes.position?.count ?? 0;
    }
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
    meshRows.push({
      name: object.name || "(unnamed)",
      parent: object.parent?.name || "(unnamed)",
      triangles: tris,
      materialColor: object.material?.color?.getHexString?.() ?? null,
    });
  });
  const textures = [...materials].reduce((sum, material) => sum + materialTextureCount(material), 0);
  const hierarchy = [];
  avatar.group.traverse((object) => {
    const names = [];
    let cursor = object;
    while (cursor) {
      names.unshift(cursor.name || cursor.type);
      if (cursor === avatar.group) break;
      cursor = cursor.parent;
    }
    hierarchy.push(names.join("/"));
  });
  avatar.dispose();
  return { hat: customization.hat ?? "none", meshes, triangles, materials: materials.size, textures, uniqueGeometries: geometryIds.size, uniqueVertexCount, vertexPositionBytes, vertexColorBytes, vertexIndexBytes, meshRows, hierarchy };
}

function offlineCensus() {
  return HATS.map((hat) => avatarCensus({
    hat,
    skinTone: "#C68642",
    shirtColor: "#E57200",
    pantsColor: "#232D4B",
    accentColor: "#F7F7F7",
  }));
}

function playerCapsuleHits(collision, terrain, x, z) {
  const y = terrain.sampleHeight(x, z);
  return {
    groundY: round(y, 4),
    circleHits: collision.resolveCircle(x, z, 0.35, y + 0.04).length,
    capsuleHits: collision.resolveCapsule(x, z, 0.35, y + 0.04, y + 1.78).length,
  };
}

const [url, outDir, label = "after", baselineProofPath = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-avatar-form.mjs <url> <out-dir> [label] [baseline-avatar-form-proof.json]");
  process.exit(2);
}

function captureByView(rows, viewId) {
  return rows?.find((row) => row.filename?.startsWith(`${viewId}-`)) ?? null;
}

function weightedPerfEvidence(rows) {
  const valid = (rows ?? []).filter((row) => row.perf?.frames > 0 && (
    row.costFixedView === true || (row.costFixedView === undefined && COST_VIEW_IDS.some((viewId) => row.filename?.startsWith(`${viewId}-`)))
  ));
  const frames = valid.reduce((sum, row) => sum + row.perf.frames, 0);
  const weighted = (key) => frames === 0 ? null : valid.reduce((sum, row) => sum + (row.perf[key] ?? 0) * row.perf.frames, 0) / frames;
  const max = (key) => valid.length === 0 ? null : Math.max(...valid.map((row) => row.perf[key] ?? 0));
  return {
    frames,
    // Means are frame-count weighted across all four fixed production views. The
    // browser timer is quantized, so a single capture/p95 is not treated as a
    // regression signal; the weighted mean over hundreds of frames is the noise-
    // resistant comparator, with max capture p95 reported only as context.
    avatarUpdateWeightedMeanMs: round(weighted("avatarUpdateMeanMs"), 4),
    frameWeightedMeanMs: round(weighted("frameP95Ms"), 4),
    avatarUpdateMaxCaptureP95Ms: round(max("avatarUpdateP95Ms"), 4),
    frameMaxCaptureP95Ms: round(max("frameP95Ms"), 4),
  };
}

function compareWithBaseline(candidateCensus, candidateCaptures, baseline) {
  if (!baseline) return null;
  const censusDeltas = candidateCensus.map((row) => {
    const before = baseline.avatarCensus?.find((item) => item.hat === row.hat);
    return {
      hat: row.hat,
      trianglesBefore: before?.triangles ?? null,
      trianglesAfter: row.triangles,
      trianglesDelta: before ? row.triangles - before.triangles : null,
      meshesBefore: before?.meshes ?? null,
      meshesAfter: row.meshes,
      meshesDelta: before ? row.meshes - before.meshes : null,
      materialsBefore: before?.materials ?? null,
      materialsAfter: row.materials,
      texturesBefore: before?.textures ?? null,
      texturesAfter: row.textures,
      uniqueGeometriesBefore: before?.uniqueGeometries ?? null,
      uniqueGeometriesAfter: row.uniqueGeometries,
      uniqueVertexCountBefore: before?.uniqueVertexCount ?? null,
      uniqueVertexCountAfter: row.uniqueVertexCount,
      vertexPositionBytesBefore: before?.vertexPositionBytes ?? null,
      vertexPositionBytesAfter: row.vertexPositionBytes,
      vertexColorBytesBefore: before?.vertexColorBytes ?? null,
      vertexColorBytesAfter: row.vertexColorBytes,
      vertexIndexBytesBefore: before?.vertexIndexBytes ?? null,
      vertexIndexBytesAfter: row.vertexIndexBytes,
      // Triangle/vertex growth is intentional in this lane and is attributed
      // explicitly. Mesh, material, texture, and unique geometry family counts
      // remain hard non-increasing gates because those affect renderer workload
      // and ownership complexity beyond the bounded foreground triangle spend.
      meshMaterialTextureGeometryCountsNonIncreasing: before ? [
        row.meshes <= before.meshes,
        row.materials <= before.materials,
        row.textures <= before.textures,
        row.uniqueGeometries <= before.uniqueGeometries,
      ].every(Boolean) : null,
    };
  });
  const rendererDeltas = {};
  for (const viewId of COST_VIEW_IDS) {
    const before = captureByView(baseline.captures, viewId)?.renderer;
    const after = captureByView(candidateCaptures, viewId)?.renderer;
    if (!before || !after) continue;
    rendererDeltas[viewId] = Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs"].map((key) => [key, {
      before: before[key] ?? null,
      after: after[key] ?? null,
      delta: (after[key] ?? 0) - (before[key] ?? 0),
    }]));
  }
  const performance = {
    before: weightedPerfEvidence(baseline.captures),
    after: weightedPerfEvidence(candidateCaptures),
  };
  performance.avatarUpdateWeightedMeanDeltaMs = round((performance.after.avatarUpdateWeightedMeanMs ?? 0) - (performance.before.avatarUpdateWeightedMeanMs ?? 0), 4);
  performance.frameMaxCaptureP95DeltaMs = round((performance.after.frameMaxCaptureP95Ms ?? 0) - (performance.before.frameMaxCaptureP95Ms ?? 0), 4);
  performance.method = "same fixed Lawn views, same Vulkan browser serialization lock, production third-person visible local avatar, NPCs proof-hidden; weighted means aggregate all capture frames to reduce timer quantization/noise";
  return { baselineLabel: baseline.label ?? null, baselineGeneratedAt: baseline.generatedAt ?? null, censusDeltas, rendererDeltas, performance };
}

let browser;
try {
  await acquireSerializedProofLocks();
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const axis = lawnAxis(world);
  if (!axis) throw new Error("measured Lawn axis unavailable");
  const startT = 130;
  const startL = 0;
  const [startX, startZ] = axisPoint(axis, startT, startL);
  const walkYaw = Math.atan2(-axis.dx, -axis.dz);
  const reverseCameraYaw = walkYaw + Math.PI;
  const consoleErrors = [];
  const pageErrors = [];
  const violations = [];
  const captures = [];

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
        settings: { qualityPreference: "high", season: "winter", timeOfDay: "sunset", sound: false, reducedMotion: true, firstPerson: false },
        customization: { displayName: "AvatarProof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
  }, world.landmarks.map((landmark) => landmark.id));

  const separator = url.includes("?") ? "&" : "?";
  await page.goto(`${url}${separator}${UVA_PROOF_HIDE_NPCS_QUERY_PARAM}=1&uvaPerfAttrib=ring&uvaPerfAttribCapacity=1200`, { waitUntil: "domcontentloaded" });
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
    for (const node of document.querySelectorAll("[data-sonner-toaster], .toast, .confetti, canvas + *")) {
      if (node instanceof HTMLElement && !node.querySelector("canvas")) node.style.display = "none";
    }
  });

  const webglRendererString = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    if (!gl) return "unavailable";
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });

  async function teleport(x, z, yaw) {
    const groundY = terrain.sampleHeight(x, z);
    await page.evaluate(({ x: px, z: pz, yaw: pyaw, groundY }) => {
      window.__UVA_PERF__?.teleport(px, pz, pyaw, groundY);
    }, { x, z, yaw, groundY });
    return groundY;
  }

  async function playerState() {
    return page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer?.() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
  }

  async function capture(viewId, extra = {}) {
    const pre = await playerState();
    const filename = `${viewId}-${label}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const post = await playerState();
    const renderer = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
    const geometryOwners = await page.evaluate(() => window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null);
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    const row = {
      filename,
      pre,
      post,
      renderer,
      avatarSceneOwners: geometryOwners ? {
        meshCountByOwner: geometryOwners.meshCountByOwner,
        sceneUniqueGeometryCount: geometryOwners.sceneUniqueGeometryCount,
        rendererMemoryGeometryCount: geometryOwners.rendererMemoryGeometryCount,
      } : null,
      perf: perfSummary(samples),
      ...extra,
    };
    captures.push(row);
    if (!post.capture) violations.push(`${viewId}: proof capture state unavailable`);
    if (post.capture?.proofHideLocalAvatar !== false) violations.push(`${viewId}: local avatar proof-hide flag is not false`);
    if (post.capture?.localAvatarGroupVisible !== true) violations.push(`${viewId}: local avatar group is not visible`);
    if (post.capture?.proofHideNpcs !== true) violations.push(`${viewId}: NPC proof hiding is not enabled`);
    return row;
  }

  async function setShellVisible(visible) {
    await page.evaluate((show) => {
      const main = document.querySelector("main");
      if (!main) return;
      [...main.children].forEach((child, index) => {
        if (index > 0 && child instanceof HTMLElement) child.style.display = show ? "" : "none";
      });
    }, visible);
  }

  async function closeCustomizeOverlay() {
    await page.getByRole("dialog", { name: "Your Cavalier" }).getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("dialog", { name: "Your Cavalier" }).waitFor({ state: "detached", timeout: 10000 });
    await setShellVisible(false);
  }

  async function applyCustomizationControl(control) {
    await setShellVisible(true);
    await page.keyboard.press("c");
    await page.getByRole("dialog", { name: "Your Cavalier" }).waitFor({ state: "visible", timeout: 10000 });
    const pickColor = async (group, color) => {
      await page.locator(`input[aria-label="${group} ${color}"]`).evaluate((input) => input.click());
      await page.waitForTimeout(80);
    };
    if (control.shirtColor) await pickColor("Jersey", control.shirtColor);
    if (control.pantsColor) await pickColor("Trousers", control.pantsColor);
    if (control.skinTone) await pickColor("Complexion", control.skinTone);
    if (control.hat) {
      const label = { none: "No hat", cap: "Ball cap", beanie: "Beanie", cavalier: "Cavalier hat" }[control.hat];
      await page.getByRole("radiogroup", { name: "Hat" }).getByRole("radio", { name: label, exact: true }).click();
      await page.waitForTimeout(120);
    }
    await closeCustomizeOverlay();
    await page.waitForTimeout(350);
  }

  async function applySeasonControl(season, timeOfDay) {
    await setShellVisible(true);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Paused" }).waitFor({ state: "visible", timeout: 10000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "visible", timeout: 10000 });
    const seasonLabel = { spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter" }[season];
    const timeLabel = { live: "Live", dawn: "Dawn", day: "Day", sunset: "Sunset", night: "Night" }[timeOfDay];
    await page.getByRole("radiogroup", { name: "Season" }).getByRole("radio", { name: seasonLabel, exact: true }).click();
    await page.getByRole("radiogroup", { name: "Time of day" }).getByRole("radio", { name: timeLabel, exact: true }).click();
    await page.waitForTimeout(300);
    await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("dialog", { name: "Paused" }).waitFor({ state: "visible", timeout: 10000 });
    await page.getByRole("button", { name: "Back to the Grounds", exact: true }).click();
    await page.getByRole("dialog", { name: "Paused" }).waitFor({ state: "detached", timeout: 10000 });
    await setShellVisible(false);
    await page.waitForTimeout(900);
  }

  const startCollision = playerCapsuleHits(collision, terrain, startX, startZ);
  const pathCollision = [];
  for (let step = 0; step <= 12; step += 2) {
    pathCollision.push({
      stepM: step,
      ...playerCapsuleHits(collision, terrain, startX + axis.dx * step, startZ + axis.dz * step),
    });
  }
  if (startCollision.circleHits !== 0 || startCollision.capsuleHits !== 0 || pathCollision.some((hit) => hit.circleHits !== 0 || hit.capsuleHits !== 0)) {
    violations.push("lawn avatar proof start/path is not collision-free");
  }

  async function waitForPerfFrames(viewId, target = 125) {
    try {
      await page.waitForFunction((needed) => (window.__UVA_PERF__?.getPerfAttribution?.().ringSamples ?? 0) >= needed, target, { timeout: 9000 });
    } catch {
      violations.push(`${viewId}: fewer than ${target} attribution frames were recorded before capture`);
    }
  }

  await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
  await capture("production-default-winter-sunset-first-screen", {
    costFixedView: false,
    viewDefinition: "fresh production-default first screen before proof teleport: default cap customization, winter/sunset, third person, initial spawn",
  });

  async function captureFixedCoreViews(prefix = "", costFixedView = true) {
    const viewId = (base) => prefix ? `${prefix}-${base}` : base;
    await teleport(startX, startZ, walkYaw);
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await waitForPerfFrames(viewId("lawn-idle-third-person"));
    await capture(viewId("lawn-idle-third-person"), {
      costFixedView,
      viewDefinition: "default production third-person camera behind the visible local avatar, standing idle on the open measured Lawn axis",
      playerStart: { x: round(startX, 4), z: round(startZ, 4), yaw: round(walkYaw, 6), lawnT: startT, lawnL: startL },
      collision: startCollision,
    });

    await teleport(startX, startZ, walkYaw);
    await page.waitForTimeout(350);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.keyboard.down("KeyW");
    await waitForPerfFrames(viewId("lawn-walk-back-midstride"));
    const walking = await capture(viewId("lawn-walk-back-midstride"), {
      costFixedView,
      viewDefinition: "default production third-person camera behind the visible local avatar while walking forward along the open Lawn axis",
      input: "KeyW held for at least 125 attribution frames before capture",
    });
    await page.keyboard.up("KeyW");
    const walkForwardDisplacementM = walking.post.player ? Math.hypot(walking.post.player.x - startX, walking.post.player.z - startZ) : 0;
    walking.walkForwardDisplacementM = round(walkForwardDisplacementM, 4);
    if (walkForwardDisplacementM < 1.8) violations.push(`${viewId("lawn-walk-back-midstride")}: capture displacement ${walkForwardDisplacementM}m is too small for a walking proof`);

    // Walk forward first so the articulated body yaw is established, then turn only
    // the camera back toward the avatar. Teleport does not reset facingYaw, so this
    // is a stable production-camera front/three-quarter view rather than a mesh cheat.
    await teleport(startX, startZ, walkYaw);
    await page.waitForTimeout(250);
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(1050);
    await page.keyboard.up("KeyW");
    const stateAfterWalk = await playerState();
    const px = stateAfterWalk.player?.x ?? startX;
    const pz = stateAfterWalk.player?.z ?? startZ;
    await teleport(px, pz, reverseCameraYaw);
    await page.waitForTimeout(650);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await waitForPerfFrames(viewId("lawn-idle-front-close-shape"));
    await capture(viewId("lawn-idle-front-close-shape"), {
      costFixedView,
      viewDefinition: "production third-person camera turned back toward the visible local avatar after forward walking; idle close torso/limb/head shape inspection view",
      input: "walk forward, release, then reverse only camera yaw at the same position",
    });

    await teleport(px, pz, reverseCameraYaw);
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.keyboard.down("KeyS");
    await waitForPerfFrames(viewId("lawn-walk-front-midstride"));
    const backpedal = await capture(viewId("lawn-walk-front-midstride"), {
      costFixedView,
      viewDefinition: "production third-person camera looking at the avatar front while backpedaling toward the camera, exposing a mid-stride front pose",
      input: "KeyS held for at least 125 attribution frames before capture",
    });
    await page.keyboard.up("KeyS");
    const backpedalDisplacementM = backpedal.post.player ? Math.hypot(backpedal.post.player.x - px, backpedal.post.player.z - pz) : 0;
    backpedal.backpedalDisplacementM = round(backpedalDisplacementM, 4);
    if (backpedalDisplacementM < 1.2) violations.push(`${viewId("lawn-walk-front-midstride")}: capture displacement ${backpedalDisplacementM}m is too small for a walking proof`);
    return { px, pz };
  }

  await captureFixedCoreViews();
  await applySeasonControl("summer", "sunset");
  await captureFixedCoreViews("summer-control", false);
  await applySeasonControl("winter", "sunset");

  async function captureCustomizationControl(control) {
    await applyCustomizationControl(control);
    await teleport(startX, startZ, walkYaw);
    await page.waitForTimeout(350);
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(950);
    if (control.captureBack) {
      await capture(control.captureBack, {
        costFixedView: false,
        customizationControl: control,
        viewDefinition: "winter/sunset walking back view for hair nape, clothing color separation, and hat control",
      });
    }
    await page.keyboard.up("KeyW");
    const stateAfterWalk = await playerState();
    const px = stateAfterWalk.player?.x ?? startX;
    const pz = stateAfterWalk.player?.z ?? startZ;
    await teleport(px, pz, reverseCameraYaw);
    await page.waitForTimeout(700);
    await capture(control.captureFront, {
      costFixedView: false,
      customizationControl: control,
      viewDefinition: "winter/sunset front/three-quarter idle close shape view for clothing colors, skin ownership, hair, and hat control",
    });
  }

  await captureCustomizationControl({
    label: "light-shirt-dark-pants-dark-skin-hat-none",
    shirtColor: "#F2EAD6",
    pantsColor: "#232020",
    skinTone: "#4A3120",
    hat: "none",
    captureBack: "custom-light-shirt-dark-pants-dark-skin-hat-none-walk-back",
    captureFront: "custom-light-shirt-dark-pants-dark-skin-hat-none-front",
  });
  await captureCustomizationControl({
    label: "dark-shirt-light-pants-light-skin-cavalier",
    shirtColor: "#232020",
    pantsColor: "#F2EAD6",
    skinTone: "#F6D7B0",
    hat: "cavalier",
    captureFront: "custom-dark-shirt-light-pants-light-skin-cavalier-front",
  });
  await captureCustomizationControl({
    label: "light-shirt-dark-pants-dark-skin-beanie",
    shirtColor: "#F2EAD6",
    pantsColor: "#232020",
    skinTone: "#4A3120",
    hat: "beanie",
    captureFront: "custom-light-shirt-dark-pants-dark-skin-beanie-front",
  });

  const census = offlineCensus();
  for (const row of census) {
    const triangleBudget = row.hat === "none" ? 1100 : 1250;
    if (row.triangles > triangleBudget) violations.push(`${row.hat}: avatar triangle count ${row.triangles} exceeds ${triangleBudget}`);
    if (row.meshes > 17) violations.push(`${row.hat}: avatar mesh count ${row.meshes} exceeds 17`);
    if (row.materials > 5) violations.push(`${row.hat}: avatar material count ${row.materials} exceeds 5`);
    if (row.textures !== 0) violations.push(`${row.hat}: avatar texture count ${row.textures} is not zero`);
    if (row.vertexColorBytes > VERTEX_COLOR_MEMORY_BUDGET_BYTES) violations.push(`${row.hat}: vertex-color memory ${row.vertexColorBytes} exceeds ${VERTEX_COLOR_MEMORY_BUDGET_BYTES} bytes`);
  }
  for (const row of captures.filter((captureRow) => captureRow.costFixedView === true)) {
    if ((row.perf?.frames ?? 0) < 120) violations.push(`${row.filename}: attribution frames ${row.perf?.frames ?? 0} below 120`);
  }

  const baseline = baselineProofPath ? JSON.parse(await readFile(baselineProofPath, "utf8")) : null;
  const baselineComparison = compareWithBaseline(census, captures, baseline);
  if (baselineComparison) {
    for (const row of baselineComparison.censusDeltas) {
      if (row.meshMaterialTextureGeometryCountsNonIncreasing !== true) {
        violations.push(`${row.hat}: avatar mesh/material/texture/unique-geometry count increased versus baseline`);
      }
    }
  }
  if (baselineComparison && baselineComparison.performance.before.frames >= 120 && baselineComparison.performance.after.frames >= 120) {
    if (baselineComparison.performance.avatarUpdateWeightedMeanDeltaMs > 0.02) {
      violations.push(`avatar update weighted mean regressed by ${baselineComparison.performance.avatarUpdateWeightedMeanDeltaMs}ms/frame (>0.02ms budget)`);
    }
  }
  if (baselineComparison) {
    for (const [viewId, delta] of Object.entries(baselineComparison.rendererDeltas)) {
      if ((delta.calls?.delta ?? 0) > 0) violations.push(`${viewId}: renderer draw calls increased by ${delta.calls.delta} (>+0 budget)`);
      const capTriangleDelta = baselineComparison.censusDeltas.find((row) => row.hat === "cap")?.trianglesDelta ?? null;
      if (delta.triangles?.delta !== capTriangleDelta) {
        violations.push(`${viewId}: renderer triangle delta ${delta.triangles.delta} is not exactly the visible cap-avatar census delta ${capTriangleDelta}`);
      }
      if ((delta.geometries?.delta ?? 0) > 0) violations.push(`${viewId}: renderer geometry cache/memory increased by ${delta.geometries.delta} (>+0 budget)`);
      if ((delta.textures?.delta ?? 0) > 0) violations.push(`${viewId}: renderer textures increased by ${delta.textures.delta} (>+0 budget)`);
      if ((delta.programs?.delta ?? 0) > 0) violations.push(`${viewId}: renderer shader programs increased by ${delta.programs.delta} (>+0 budget)`);
    }
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    acceptanceViews: [
      "lawn-idle-third-person: visible local avatar in production third-person at normal walking distance on the open Lawn",
      "lawn-walk-back-midstride: visible local avatar walking forward along the Lawn axis",
      "lawn-idle-front-close-shape: front/three-quarter idle view for torso, limb, head, and shoe shape judgment",
      "lawn-walk-front-midstride: front mid-stride pose while backpedaling",
    ],
    proofCaptureRequirements: {
      localAvatarHiddenByProofParam: false,
      npcsHiddenByProofParam: true,
      overlaysSuppressed: true,
      discoveredLandmarksSeeded: world.landmarks.length,
    },
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    lawnAnchor: { x: round(startX, 4), z: round(startZ, 4), yaw: round(walkYaw, 6), lawnT: startT, lawnL: startL },
    collision: { start: startCollision, path: pathCollision },
    avatarCensus: census,
    baselineComparison,
    captures,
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
  await writeFile(path.join(outDir, "avatar-form-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
  releaseHeavyValidationLock();
}
