import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createBlobShadows } from "../src/game/render/blobShadow.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { axisCoords, axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import {
  resolveLawnSeatedSocialVignettes,
  resolveStandingSocialVignette,
  STANDING_SOCIAL_VIGNETTES,
} from "../src/game/npc/system.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6contactshadow1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = `${LANE_ID}:${process.pid}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const LAWN_WALKER_ANCHOR = { x: -66.114, z: 156.073, radiusM: 75 };
const CENTRAL_AXIS_VIEW = { x: -70, z: 130, yaw: 2.93 };
const ROTUNDA_CONTROL_VIEW = { x: -17.121, z: 64.196, yaw: -1.308997 };
const COMMERCE_CONTROL_VIEW = { x: 25, z: 317, yaw: -1.123479 };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Acquire both serialization domains without holding one while waiting for the other. */
async function acquireSerializedProofLocks() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(HEAVY_LOCK_DIR);
      writeFileSync(path.join(HEAVY_LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) throw new Error("timed out waiting for heavy validation lock");
      await sleep(1000);
      continue;
    }
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
      return;
    } catch (error) {
      releaseOwnedLock(HEAVY_LOCK_DIR);
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) throw new Error("timed out waiting for browser proof lock");
      await sleep(1000);
    }
  }
}

function releaseOwnedLock(lockDir) {
  const ownerPath = path.join(lockDir, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LOCK_OWNER) return;
  unlinkSync(ownerPath);
  rmdirSync(lockDir);
}

function releaseSerializedProofLocks() {
  releaseOwnedLock(LOCK_DIR);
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
    npcSyncMeanMs: round(mean(phase("npc-sync")), 5),
    npcSyncP95Ms: round(percentile(phase("npc-sync"), 95), 5),
    avatarRemoteMeanMs: round(mean(phase("avatar-remote-update")), 5),
    avatarRemoteP95Ms: round(percentile(phase("avatar-remote-update"), 95), 5),
    blobCommitMeanMs: round(mean(phase("blob-shadow-commit")), 5),
    blobCommitP95Ms: round(percentile(phase("blob-shadow-commit"), 95), 5),
    webglRenderP95Ms: round(percentile(phase("webgl-render"), 95), 4),
  };
}
function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}
function npcForward(heading) {
  return { x: Math.sin(heading), z: Math.cos(heading) };
}
function cameraBehindNpc(npc, backM, sideM) {
  const forward = npcForward(npc.heading);
  const right = { x: -forward.z, z: forward.x };
  const x = npc.x - forward.x * backM + right.x * sideM;
  const z = npc.z - forward.z * backM + right.z * sideM;
  return { x, z, yaw: yawToward(x, z, npc.x, npc.z), targetId: npc.id };
}
function cameraPerpendicularToPair(vignette, distanceM, side) {
  const [first, second] = vignette.members;
  const axis = { x: second.x - first.x, z: second.z - first.z };
  const length = Math.hypot(axis.x, axis.z) || 1;
  const perpendicular = { x: -axis.z / length, z: axis.x / length };
  const x = vignette.center[0] + perpendicular.x * distanceM * side;
  const z = vignette.center[1] + perpendicular.z * distanceM * side;
  return { x, z, yaw: yawToward(x, z, vignette.center[0], vignette.center[1]) };
}
function collisionCounts(collision, x, z, groundY) {
  return {
    circleHits: collision.resolveCircle(x, z, 0.62, groundY).length,
    capsuleHits: collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95).length,
  };
}
function nearestNpc(state, kind, x, z) {
  const rows = (state?.npcs ?? [])
    .filter((npc) => npc.kind === kind && npc.lod !== "hidden" && npc.lod !== "unspawned")
    .map((npc) => ({ npc, distance: Math.hypot(npc.x - x, npc.z - z) }))
    .sort((a, b) => a.distance - b.distance);
  return rows[0] ?? null;
}
function npcCensus(state) {
  const byKind = {};
  const byLod = {};
  for (const npc of state?.npcs ?? []) {
    byKind[npc.kind] = (byKind[npc.kind] ?? 0) + 1;
    byLod[npc.lod] = (byLod[npc.lod] ?? 0) + 1;
  }
  return { total: state?.npcs?.length ?? 0, byKind, byLod };
}
function sameRendererKeys(a, b) {
  return Boolean(a && b)
    && a.calls === b.calls
    && a.triangles === b.triangles
    && a.geometries === b.geometries
    && a.textures === b.textures
    && a.programs === b.programs;
}

function deterministicApiControl() {
  const blobs = createBlobShadows(4);
  const material = blobs.object.material;
  const texture = material.map;
  const data = texture.image.data;
  const sample = (x, z, channel) => {
    const ix = Math.max(0, Math.min(63, Math.round((x / 2 + 0.5) * 64 - 0.5)));
    const iy = Math.max(0, Math.min(63, Math.round((z / 2 + 0.5) * 64 - 0.5)));
    return (data[(iy * 64 + ix) * 4 + channel] ?? 0) / 255;
  };
  const discSymmetryErrors = [];
  for (const [x, z] of [[0.17, 0.34], [0.46, -0.21], [-0.37, 0.39]]) {
    discSymmetryErrors.push(Math.abs(sample(x, z, 1) - sample(z, x, 1)));
  }
  blobs.begin();
  blobs.add(3, -2, 0.5, 0.25, Math.PI / 2, "humanoid");
  blobs.add(6, -2, 0.35, 0.25, 0, "disc");
  blobs.commit();
  const shape = blobs.object.geometry.getAttribute("blobShape");
  const matrix = blobs.object.instanceMatrix.array;
  const centerX = matrix[12];
  const centerZ = matrix[14];
  const control = {
    textureWidth: texture.image.width,
    textureHeight: texture.image.height,
    materialCount: Array.isArray(material) ? material.length : 1,
    meshType: blobs.object.type,
    humanoidAlphaAnisotropyAt04: round(sample(0, 0.4, 3) - sample(0.4, 0, 3), 5),
    humanoidAlphaCenter: round(sample(0, 0, 3), 5),
    humanoidAlphaBoundaryMax: Math.max(
      sample(-1, -1, 3), sample(0, -1, 3), sample(1, -1, 3),
      sample(-1, 1, 3), sample(0, 1, 3), sample(1, 1, 3),
    ),
    discRadialMaxSymmetryError: round(Math.max(...discSymmetryErrors), 7),
    perInstanceShapeValues: [shape.getX(0), shape.getX(1)],
    shapeAttributeBytes: shape.array.byteLength,
    shapeAttributeBytesAtProductionCapacity192: 192 * Float32Array.BYTES_PER_ELEMENT,
    rotatedCenter: { x: round(centerX, 5), z: round(centerZ, 5), expectedX: 3, expectedZ: -2 },
    singleInstancedMesh: blobs.object.isInstancedMesh === true,
  };
  blobs.dispose();
  return control;
}

function chooseVignetteCamera(axis, vignette, collision, terrain) {
  const centerCoords = axisCoords(axis, vignette.center[0], vignette.center[1]);
  const radialDistance = Math.max(...vignette.members.map((member) => member.offsetRadiusM)) + 5.4;
  const candidates = [
    { id: "axis-upstream", t: centerCoords.t - radialDistance, l: centerCoords.l },
    { id: "axis-downstream", t: centerCoords.t + radialDistance, l: centerCoords.l },
    { id: "east-grass", t: centerCoords.t, l: centerCoords.l + radialDistance },
    { id: "west-grass", t: centerCoords.t, l: centerCoords.l - radialDistance },
  ].map((candidate) => {
    const [x, z] = axisPoint(axis, candidate.t, candidate.l);
    const groundY = terrain.sampleHeight(x, z);
    return { ...candidate, x, z, groundY, collision: collisionCounts(collision, x, z, groundY) };
  });
  const selected = candidates.find((candidate) => candidate.collision.circleHits === 0 && candidate.collision.capsuleHits === 0) ?? candidates[0];
  return {
    ...selected,
    yaw: yawToward(selected.x, selected.z, vignette.center[0], vignette.center[1]),
    candidates: candidates.map((candidate) => ({ id: candidate.id, x: round(candidate.x, 4), z: round(candidate.z, 4), collision: candidate.collision })),
  };
}

async function canvasHygiene(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("canvas")].map((canvas, index) => {
      const rect = canvas.getBoundingClientRect();
      const style = getComputedStyle(canvas);
      const fullViewport = rect.width >= window.innerWidth - 2 && rect.height >= window.innerHeight - 2 && rect.left <= 2 && rect.top <= 2;
      const visible = style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      return { index, visible, position: style.position, fullViewport, insideMain: canvas.closest("main") !== null };
    });
    const overlayCount = rows.filter((row) => row.visible && row.position === "fixed" && row.fullViewport).length;
    return { visibleCanvasCount: rows.filter((row) => row.visible).length, fixedFullViewportOverlayCanvasCount: overlayCount, canvases: rows };
  });
}

function captureName(viewId, label) {
  return `${viewId}-${label}.png`;
}

function compareWithBaseline(candidate, baseline) {
  if (!baseline) return null;
  const rows = [];
  for (const after of candidate.captures) {
    const before = baseline.captures?.find((row) => row.viewId === after.viewId);
    if (!before) continue;
    const renderer = {};
    for (const key of ["calls", "triangles", "geometries", "textures", "programs"]) {
      renderer[key] = {
        before: before.renderer?.[key] ?? null,
        after: after.renderer?.[key] ?? null,
        delta: (after.renderer?.[key] ?? 0) - (before.renderer?.[key] ?? 0),
      };
    }
    rows.push({
      viewId: after.viewId,
      renderer,
      perfBefore: before.perf ?? null,
      perfAfter: after.perf ?? null,
      npcSyncMeanDeltaMs: round((after.perf?.npcSyncMeanMs ?? 0) - (before.perf?.npcSyncMeanMs ?? 0), 5),
      avatarRemoteMeanDeltaMs: round((after.perf?.avatarRemoteMeanMs ?? 0) - (before.perf?.avatarRemoteMeanMs ?? 0), 5),
      blobCommitMeanDeltaMs: round((after.perf?.blobCommitMeanMs ?? 0) - (before.perf?.blobCommitMeanMs ?? 0), 5),
    });
  }
  return {
    baselineLabel: baseline.label ?? null,
    baselineGeneratedAt: baseline.generatedAt ?? null,
    rows,
    exactZeroRendererResourceDelta: rows.every((row) => ["calls", "triangles", "geometries", "textures", "programs"].every((key) => row.renderer[key].delta === 0)),
    exactZeroTextureProgramGeometryDelta: rows.every((row) => ["geometries", "textures", "programs"].every((key) => row.renderer[key].delta === 0)),
  };
}

const [url, outDir, label = "candidate", baselineProofPath = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-contact-shadows.mjs <url> <out-dir> [label] [baseline-proof.json]");
  process.exit(2);
}

await acquireSerializedProofLocks();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const axis = lawnAxis(world);
  if (!axis) throw new Error("measured Lawn axis unavailable");
  const lawnVignettes = resolveLawnSeatedSocialVignettes(axis);
  const northVignette = lawnVignettes.find((vignette) => vignette.id === "lawn-north-seated-conversation");
  if (!northVignette) throw new Error("north seated vignette unavailable");
  const rotundaVignette = resolveStandingSocialVignette(STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "rotunda-colonnade-edge"));
  const commerceVignette = resolveStandingSocialVignette(STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "commerce-green-edge"));
  const socialPose = chooseVignetteCamera(axis, northVignette, collision, terrain);
  const commerceOrientationPose = cameraPerpendicularToPair(commerceVignette, 2.6, -1);
  const consoleErrors = [];
  const pageErrors = [];
  const violations = [];
  const captures = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });

  async function openPage({ hideAvatar }) {
    const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript((landmarkIds) => {
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: false },
          customization: { displayName: "ShadowProof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: landmarkIds,
          foundMarks: [],
        },
      }));
    }, world.landmarks.map((landmark) => landmark.id));
    const proofUrl = new URL(url);
    if (hideAvatar) proofUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
    proofUrl.searchParams.set("uvaPerfAttrib", "ring");
    proofUrl.searchParams.set("uvaPerfAttribCapacity", "1200");
    await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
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
      for (const node of document.querySelectorAll("[data-sonner-toaster], .toast, .confetti")) {
        if (node instanceof HTMLElement) node.style.display = "none";
      }
    });
    return page;
  }

  async function teleport(page, pose) {
    const groundY = terrain.sampleHeight(pose.x, pose.z);
    await page.evaluate(({ x, z, yaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, yaw, nextGroundY);
    }, { x: pose.x, z: pose.z, yaw: pose.yaw, groundY });
    return groundY;
  }

  async function capture(page, view) {
    let groundY = null;
    if (view.pose) groundY = await teleport(page, view.pose);
    await page.waitForTimeout(view.settleMs ?? 1200);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(view.perfMs ?? 1100);
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    const filename = captureName(view.id, label);
    let rendererBefore = null;
    let rendererAfter = null;
    let rendererStable = false;
    let attempts = 0;
    let stateBefore = null;
    let stateAfter = null;
    let hygieneBefore = null;
    let hygieneAfter = null;
    for (; attempts < 4 && !rendererStable; attempts += 1) {
      if (attempts > 0) await page.waitForTimeout(120);
      if (view.recomposeMovingTarget && view.targetNpcId) {
        const current = await page.evaluate((targetId) => {
          const state = window.__UVA_PERF__?.getNpcProofState?.() ?? null;
          const npc = state?.npcs?.find((row) => row.id === targetId) ?? null;
          return npc ? { id: npc.id, x: npc.x, z: npc.z, heading: npc.heading } : null;
        }, view.targetNpcId);
        if (current) await teleport(page, cameraBehindNpc(current, 4.2, 1.0));
        await page.waitForTimeout(90);
      }
      stateBefore = await page.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null);
      hygieneBefore = await canvasHygiene(page);
      rendererBefore = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
      if (view.crop) {
        await page.screenshot({
          path: path.join(outDir, `${view.id}-contact-crop-${label}.png`),
          clip: view.crop,
          timeout: 60000,
        });
      }
      rendererAfter = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      stateAfter = await page.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null);
      hygieneAfter = await canvasHygiene(page);
      rendererStable = sameRendererKeys(rendererBefore, rendererAfter);
    }
    const proofCapture = await page.evaluate(() => window.__UVA_PERF__?.getProofCaptureState?.() ?? null);
    const player = await page.evaluate(() => window.__UVA_PERF__?.getPlayer?.() ?? null);
    const row = {
      viewId: view.id,
      filename,
      viewDefinition: view.definition,
      pose: view.pose ? { x: round(view.pose.x, 4), z: round(view.pose.z, 4), yaw: round(view.pose.yaw, 6), groundY: round(groundY, 4) } : null,
      collision: view.pose ? collisionCounts(collision, view.pose.x, view.pose.z, groundY) : null,
      player: player ? { x: round(player.x, 4), z: round(player.z, 4), yaw: round(player.yaw, 6) } : null,
      renderer: rendererAfter,
      rendererBefore,
      rendererStable,
      rendererStabilityAttempts: attempts,
      proofCapture,
      overlayHygiene: { before: hygieneBefore, after: hygieneAfter },
      npcCensusBefore: npcCensus(stateBefore),
      npcCensusAfter: npcCensus(stateAfter),
      perf: perfSummary(samples),
      target: null,
      vignette: null,
    };
    if (view.targetVignette) {
      const members = view.targetVignette.members.map((member) => {
        const match = nearestNpc(stateAfter, view.targetVignette.kind, member.x, member.z);
        return {
          role: member.role,
          expected: { x: round(member.x, 4), z: round(member.z, 4), heading: round(member.heading, 5) },
          matched: Boolean(match && match.distance <= 0.45),
          matchDistanceM: round(match?.distance ?? null, 4),
          npc: match?.npc ? {
            id: match.npc.id,
            x: round(match.npc.x, 4),
            z: round(match.npc.z, 4),
            heading: round(match.npc.heading, 5),
            lod: match.npc.lod,
            screenX: round(match.npc.projected?.screenX, 2),
            screenY: round(match.npc.projected?.screenY, 2),
          } : null,
        };
      });
      row.vignette = { id: view.targetVignette.id, center: { x: round(view.targetVignette.center[0], 4), z: round(view.targetVignette.center[1], 4) }, members };
      for (const member of members) {
        if (!member.matched) violations.push(`${view.id}: ${member.role} not spawned at derived vignette position`);
      }
    }
    if (view.targetNpcId) {
      const target = (stateAfter?.npcs ?? []).find((npc) => npc.id === view.targetNpcId) ?? null;
      row.target = target ? {
        id: target.id,
        kind: target.kind,
        x: round(target.x, 4),
        z: round(target.z, 4),
        heading: round(target.heading, 5),
        lod: target.lod,
        screenX: round(target.projected?.screenX, 2),
        screenY: round(target.projected?.screenY, 2),
      } : null;
      if (!target) violations.push(`${view.id}: moving walker target missing after capture`);
    }
    if (!rendererStable) violations.push(`${view.id}: renderer keys unstable across capture`);
    if ((hygieneBefore?.fixedFullViewportOverlayCanvasCount ?? 1) !== 0 || (hygieneAfter?.fixedFullViewportOverlayCanvasCount ?? 1) !== 0) {
      violations.push(`${view.id}: fixed full-viewport overlay canvas contamination`);
    }
    if (row.collision && (row.collision.circleHits !== 0 || row.collision.capsuleHits !== 0)) {
      violations.push(`${view.id}: camera capsule collision ${JSON.stringify(row.collision)}`);
    }
    captures.push(row);
    return row;
  }

  const avatarPage = await openPage({ hideAvatar: false });
  const webglRendererString = await avatarPage.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    if (!gl) return "unavailable";
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  await capture(avatarPage, {
    id: "default-spawn-third-person-avatar-contact",
    definition: "true production default spawn and default third-person camera; local avatar intentionally visible because this is the dominant user view",
    settleMs: 1600,
    crop: { x: 430, y: 360, width: 420, height: 390 },
  });
  await avatarPage.close();

  const npcPage = await openPage({ hideAvatar: true });
  await capture(npcPage, {
    id: "close-static-lawn-social-contact",
    definition: "close walking-scale view of the deterministic seated Lawn conversation; local avatar proof-hidden to avoid contamination",
    pose: socialPose,
    targetVignette: northVignette,
    crop: { x: 360, y: 250, width: 560, height: 480 },
  });

  await teleport(npcPage, LAWN_WALKER_ANCHOR);
  await npcPage.waitForTimeout(1400);
  const regionalState = await npcPage.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null);
  const walkerMatch = nearestNpc(regionalState, "walker", LAWN_WALKER_ANCHOR.x, LAWN_WALKER_ANCHOR.z);
  if (!walkerMatch || walkerMatch.distance > LAWN_WALKER_ANCHOR.radiusM) {
    violations.push("moving-lawn-walker-contact: no visible walker near Lawn anchor");
  } else {
    const walkerPose = cameraBehindNpc(walkerMatch.npc, 4.2, 1.0);
    await capture(npcPage, {
      id: "moving-lawn-walker-contact",
      definition: "camera recomposed 4.2m behind and 1m right of a live seeded Lawn walker immediately before capture; verifies heading-oriented contact while walking",
      pose: walkerPose,
      targetNpcId: walkerMatch.npc.id,
      recomposeMovingTarget: true,
      settleMs: 500,
      perfMs: 900,
      crop: { x: 360, y: 250, width: 560, height: 480 },
    });
  }

  await capture(npcPage, {
    id: "close-standing-commerce-perpendicular-contact",
    definition: "close collision-free side/perpendicular walking-scale view of the deterministic standing commerce pair; facing direction is horizontal in frame so contact elongation orientation is directly legible",
    pose: commerceOrientationPose,
    targetVignette: commerceVignette,
    crop: { x: 420, y: 220, width: 440, height: 500 },
  });
  await capture(npcPage, {
    id: "rotunda-standing-control",
    definition: "Rotunda/colonnade-edge control with the deterministic standing conversation in a shaded architectural context",
    pose: ROTUNDA_CONTROL_VIEW,
    targetVignette: rotundaVignette,
  });
  await capture(npcPage, {
    id: "commerce-standing-control",
    definition: "Commerce green-edge control with the deterministic standing conversation and hardscape/vegetation context",
    pose: COMMERCE_CONTROL_VIEW,
    targetVignette: commerceVignette,
  });
  await capture(npcPage, {
    id: "distance-lawn-axis-control",
    definition: "midrange Lawn-axis control for rectangle-edge, shimmer, and density regressions at normal gameplay distance",
    pose: CENTRAL_AXIS_VIEW,
    perfMs: 1400,
  });
  await npcPage.close();

  const apiControl = deterministicApiControl();
  if (apiControl.textureWidth !== 64 || apiControl.textureHeight !== 64) violations.push("api-control: shared contact texture dimensions changed");
  if (!(apiControl.humanoidAlphaAnisotropyAt04 > 0.2)) violations.push("api-control: humanoid alpha is not meaningfully anisotropic");
  if (!(apiControl.discRadialMaxSymmetryError <= 0.002)) violations.push("api-control: disc fallback is not radially symmetric");
  if (apiControl.humanoidAlphaBoundaryMax !== 0) violations.push("api-control: humanoid alpha reaches texture boundary");
  if (apiControl.perInstanceShapeValues[0] !== 1 || apiControl.perInstanceShapeValues[1] !== 0) violations.push("api-control: per-instance shape channel values incorrect");
  if (apiControl.shapeAttributeBytesAtProductionCapacity192 !== 768) violations.push("api-control: disclosed production shape-attribute memory cost changed");
  if (apiControl.rotatedCenter.x !== 3 || apiControl.rotatedCenter.z !== -2) violations.push("api-control: heading rotation moved the shadow center");

  const proof = {
    label,
    generatedAt: new Date().toISOString(),
    url,
    webglRendererString,
    lane: LANE_ID,
    acceptanceMethod: "fixed real-GPU production-preview before/after views plus deterministic API footprint control; full-size human review decides plausibility and rejects rectangle/stencil/cartoon reads",
    captures,
    deterministicApiControl: apiControl,
    consoleErrors,
    pageErrors,
    violations,
    machinePass: consoleErrors.length === 0 && pageErrors.length === 0 && violations.length === 0,
  };
  if (baselineProofPath) {
    const baseline = JSON.parse(await readFile(baselineProofPath, "utf8"));
    proof.baselineComparison = compareWithBaseline(proof, baseline);
  }
  await writeFile(path.join(outDir, `contact-shadow-proof-${label}.json`), JSON.stringify(proof, null, 2));
  console.log(JSON.stringify({ ok: proof.machinePass, outDir, captures: captures.length, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, violations }, null, 2));
  if (!proof.machinePass) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  releaseSerializedProofLocks();
}
