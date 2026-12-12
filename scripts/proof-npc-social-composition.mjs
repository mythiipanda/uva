import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { sampleNpcGround } from "../src/game/npc/grounding.ts";
import { axisCoords, axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import {
  createNpcSystem,
  resolveLawnSeatedSocialVignettes,
  resolveStandingSocialVignette,
  STANDING_SOCIAL_VIGNETTES,
  validateStaticSocialVignette,
} from "../src/game/npc/system.ts";
import { createSeededRng } from "../src/game/npc/schedule.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6npcform1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const CENTRAL_VIEW = { x: -70, z: 130, yaw: 2.93 };
const ROTUNDA_VIEW = { x: -17.121, z: 64.196, yaw: -1.308997 };
const COMMERCE_VIEW = { x: 25, z: 317, yaw: -1.123479 };
const WALKING_EDGE_DISTANCE_M = 6;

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

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function headingErrorDeg(actual, expected) {
  return Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) * 180 / Math.PI;
}

function projectedHorizontalAngleDeg(projected, camera) {
  if (!projected?.valid || projected.ndcX === null || !camera) return null;
  const verticalHalfRadians = camera.fov * Math.PI / 360;
  return Math.atan(projected.ndcX * Math.tan(verticalHalfRadians) * camera.aspect) * 180 / Math.PI;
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

function nearestNpc(state, kind, x, z) {
  const rows = (state?.npcs ?? [])
    .filter((npc) => npc.kind === kind)
    .map((npc) => ({ npc, distance: Math.hypot(npc.x - x, npc.z - z) }))
    .sort((a, b) => a.distance - b.distance);
  return rows[0] ?? null;
}

function proofUrl(baseUrl, hideNpcs) {
  const url = new URL(baseUrl);
  url.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  url.searchParams.set("uvaPerfAttrib", "ring");
  url.searchParams.set("uvaPerfAttribCapacity", "1200");
  if (hideNpcs) url.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  return url.toString();
}

function collisionCounts(collision, x, z, groundY) {
  return {
    circleHits: collision.resolveCircle(x, z, 0.62, groundY).length,
    capsuleHits: collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95).length,
  };
}

function vignetteEvidence(vignette, state, collision) {
  const members = vignette.members.map((member) => {
    const match = nearestNpc(state, vignette.kind, member.x, member.z);
    const npc = match && match.distance <= 0.45 ? match.npc : null;
    const groundY = sampleNpcGround(collision, member.x, member.z);
    const camera = state?.camera ?? null;
    const cameraDistance = npc && camera ? Math.hypot(npc.x - camera.position.x, npc.z - camera.position.z) : null;
    const playerDistance = npc && state?.player ? Math.hypot(npc.x - state.player.x, npc.z - state.player.z) : null;
    const expectedHeading = Math.atan2(vignette.center[0] - member.x, vignette.center[1] - member.z);
    return {
      role: member.role,
      slotId: member.slotId,
      expected: { x: round(member.x, 4), z: round(member.z, 4), heading: round(member.heading, 5) },
      matched: npc !== null,
      matchDistanceM: round(match?.distance ?? null, 4),
      npc: npc ? {
        id: npc.id,
        x: round(npc.x, 4),
        z: round(npc.z, 4),
        heading: round(npc.heading, 5),
        lod: npc.lod,
        visualOriginY: round(npc.visualOriginY, 4),
        torsoY: round(npc.torsoY, 4),
        projected: {
          valid: npc.projected?.valid === true,
          ndcX: round(npc.projected?.ndcX, 5),
          ndcY: round(npc.projected?.ndcY, 5),
          screenX: round(npc.projected?.screenX, 2),
          screenY: round(npc.projected?.screenY, 2),
          frameLabel: npc.projected?.frameLabel ?? null,
        },
      } : null,
      cameraDistanceM: round(cameraDistance, 4),
      playerDistanceM: round(playerDistance, 4),
      facingErrorDeg: npc ? round(headingErrorDeg(npc.heading, expectedHeading), 3) : null,
      sampledGroundY: round(groundY, 4),
      groundingDeltaM: npc?.visualOriginY === null || npc?.visualOriginY === undefined ? null : round(npc.visualOriginY - groundY, 4),
      collision: collisionCounts(collision, member.x, member.z, groundY),
      projectedHorizontalAngleDeg: npc ? round(projectedHorizontalAngleDeg(npc.projected, camera), 4) : null,
    };
  });
  const spacings = [];
  for (let index = 0; index < members.length; index += 1) {
    for (const other of members.slice(index + 1)) {
      const ax = members[index].expected.x;
      const az = members[index].expected.z;
      const spacing = Math.hypot(ax - other.expected.x, az - other.expected.z);
      spacings.push({
        pair: [members[index].role, other.role],
        spacingM: round(spacing, 4),
        capsuleOverlapAtRadius062: spacing <= 1.24,
      });
    }
  }
  return {
    id: vignette.id,
    kind: vignette.kind,
    purpose: vignette.purpose,
    center: { x: round(vignette.center[0], 4), z: round(vignette.center[1], 4) },
    groupYaw: round(vignette.groupYaw, 6),
    validation: {
      interpersonalSpacingM: vignette.validation.interpersonalSpacingM,
      circulationClearanceM: vignette.validation.circulationClearanceM,
      canonicalViewSetback: vignette.validation.canonicalViewSetback ?? null,
      errors: validateStaticSocialVignette(vignette),
    },
    members,
    spacings,
  };
}

function validateVignetteEvidence(viewId, evidence, violations) {
  if (evidence.validation.errors.length > 0) {
    violations.push(`${viewId}/${evidence.id}: vignette validation errors ${evidence.validation.errors.join("; ")}`);
  }
  const [minSpacing, maxSpacing] = evidence.validation.interpersonalSpacingM;
  for (const spacing of evidence.spacings) {
    if (spacing.spacingM < minSpacing || spacing.spacingM > maxSpacing) {
      violations.push(`${viewId}/${evidence.id}: ${spacing.pair.join("/")} spacing ${spacing.spacingM} outside [${minSpacing},${maxSpacing}]`);
    }
    if (spacing.capsuleOverlapAtRadius062) {
      violations.push(`${viewId}/${evidence.id}: ${spacing.pair.join("/")} capsule overlap at radius 0.62`);
    }
  }
  for (const member of evidence.members) {
    if (!member.matched) {
      violations.push(`${viewId}/${evidence.id}/${member.role}: no spawned NPC within 0.45m of derived vignette member`);
      continue;
    }
    if (member.npc?.lod === "unspawned") violations.push(`${viewId}/${evidence.id}/${member.role}: target is unspawned`);
    if ((member.facingErrorDeg ?? 999) > 25) violations.push(`${viewId}/${evidence.id}/${member.role}: facing error ${member.facingErrorDeg}deg exceeds 25deg`);
    if (member.npc?.lod === "detail" || member.npc?.lod === "silhouette") {
      if (member.groundingDeltaM === null || member.groundingDeltaM < -0.025 || member.groundingDeltaM > 0.07) {
        violations.push(`${viewId}/${evidence.id}/${member.role}: grounding delta ${member.groundingDeltaM} outside [-0.025,0.07]`);
      }
    }
    if (member.collision.circleHits !== 0 || member.collision.capsuleHits !== 0) {
      violations.push(`${viewId}/${evidence.id}/${member.role}: collision hits ${JSON.stringify(member.collision)}`);
    }
  }
}

function simulationContractEvidence(world, collision) {
  const system = createNpcSystem(world, { rng: createSeededRng(1819) });
  const ctx = { playerX: CENTRAL_VIEW.x, playerZ: CENTRAL_VIEW.z, clock: { hourOfDay: 12, season: "autumn" } };
  system.update(0, ctx);
  const initialStatic = system.npcs.filter((npc) => npc.kind === "sitter" || npc.kind === "frisbee").map((npc) => npc.id);
  const initialSitters = system.npcs.filter((npc) => npc.kind === "sitter").map((npc) => ({
    id: npc.id,
    x: round(npc.x, 5),
    z: round(npc.z, 5),
    heading: round(npc.heading, 5),
  }));
  for (let frame = 0; frame < 350; frame += 1) system.update(1, ctx);
  const finalStatic = system.npcs.filter((npc) => npc.kind === "sitter" || npc.kind === "frisbee").map((npc) => npc.id);
  const finalSitters = system.npcs.filter((npc) => npc.kind === "sitter");
  return {
    simulatedSeconds: 350,
    initialStaticIdentity: initialStatic,
    finalStaticIdentity: finalStatic,
    identityStable350Seconds: initialStatic.length === finalStatic.length && initialStatic.every((id, index) => finalStatic[index] === id),
    initialSitters,
    sitterCollisionViolations: finalSitters.flatMap((npc) => {
      const groundY = sampleNpcGround(collision, npc.x, npc.z);
      const hits = collision.resolveCapsule(npc.x, npc.z, 0.62, groundY + 0.03, groundY + 1.95).length;
      return hits === 0 ? [] : [{ id: npc.id, hits }];
    }),
  };
}

function chooseWalkingPose(axis, vignette, collision, terrain) {
  const centerCoords = axisCoords(axis, vignette.center[0], vignette.center[1]);
  const envelopeRadius = Math.max(...vignette.members.map((member) => member.offsetRadiusM));
  const radialDistance = envelopeRadius + WALKING_EDGE_DISTANCE_M;
  const candidates = [
    { id: "axis-upstream", t: centerCoords.t - radialDistance, l: centerCoords.l },
    { id: "axis-downstream", t: centerCoords.t + radialDistance, l: centerCoords.l },
    { id: "east-grass", t: centerCoords.t, l: centerCoords.l + radialDistance },
    { id: "west-grass", t: centerCoords.t, l: centerCoords.l - radialDistance },
  ].map((candidate) => {
    const [x, z] = axisPoint(axis, candidate.t, candidate.l);
    const groundY = terrain.sampleHeight(x, z);
    return {
      ...candidate,
      x,
      z,
      groundY,
      collision: collisionCounts(collision, x, z, groundY),
    };
  });
  const selected = candidates.find((candidate) => candidate.collision.circleHits === 0 && candidate.collision.capsuleHits === 0) ?? candidates[0];
  return {
    ...selected,
    yaw: yawToward(selected.x, selected.z, vignette.center[0], vignette.center[1]),
    radialDistanceFromCenterM: radialDistance,
    vignetteEnvelopeRadiusM: envelopeRadius,
    candidates: candidates.map((candidate) => ({
      id: candidate.id,
      x: round(candidate.x, 4),
      z: round(candidate.z, 4),
      collision: candidate.collision,
    })),
  };
}

async function canvasHygiene(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll("canvas")].map((canvas, index) => {
      const rect = canvas.getBoundingClientRect();
      const style = getComputedStyle(canvas);
      const zIndex = Number(style.zIndex);
      const fullViewport = rect.width >= window.innerWidth - 2 && rect.height >= window.innerHeight - 2 && rect.left <= 2 && rect.top <= 2;
      const visible = style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      return {
        index,
        visible,
        position: style.position,
        zIndex: Number.isFinite(zIndex) ? zIndex : 0,
        fullViewport,
        insideMain: canvas.closest("main") !== null,
        width: roundish(rect.width),
        height: roundish(rect.height),
        parentTag: canvas.parentElement?.tagName ?? null,
      };
      function roundish(value) { return Number(value.toFixed(2)); }
    });
    // The production WebGL canvas is the visible full-viewport non-fixed canvas
    // inside <main>. Every other visible fixed full-viewport canvas is overlay
    // contamination regardless of z-index; confetti must not be whitelisted by
    // being low in the stacking order.
    const webglCanvasIndex = rows.findIndex((row) => row.visible && row.fullViewport && row.insideMain && row.position !== "fixed");
    for (const row of rows) row.explicitWebGLCanvas = row.index === webglCanvasIndex;
    const fixedFullViewportOverlayCanvases = rows.filter((row) =>
      row.visible && row.position === "fixed" && row.fullViewport && row.explicitWebGLCanvas !== true,
    );
    return {
      visibleCanvasCount: rows.filter((row) => row.visible).length,
      canvases: rows,
      fixedFullViewportOverlayCanvases,
      fixedFullViewportOverlayCanvasCount: fixedFullViewportOverlayCanvases.length,
    };
  });
}

async function compareScreenshotFiles(browser, normalPath, hiddenPath, masks) {
  const [normalBase64, hiddenBase64] = await Promise.all([
    readFile(normalPath, "base64"),
    readFile(hiddenPath, "base64"),
  ]);
  const page = await browser.newPage({ viewport: VIEWPORT });
  try {
    return await page.evaluate(async ({ normalBase64: normalData, hiddenBase64: hiddenData, masks: maskRows }) => {
      async function pixels(data) {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      }
      const [a, b] = await Promise.all([pixels(normalData), pixels(hiddenData)]);
      if (a.width !== b.width || a.height !== b.height) return { comparable: false, reason: `dimension mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}` };
      const masked = (x, y) => maskRows.some((mask) => x >= mask.x0 && x <= mask.x1 && y >= mask.y0 && y <= mask.y1);
      let pixelsCompared = 0;
      let changed = 0;
      let sumAbs = 0;
      let maxChannelDelta = 0;
      let maskedPixelsCompared = 0;
      let maskedChanged = 0;
      let maskedSumAbs = 0;
      for (let y = 0; y < a.height; y += 1) {
        for (let x = 0; x < a.width; x += 1) {
          const index = (y * a.width + x) * 4;
          const delta = Math.max(
            Math.abs(a.data[index] - b.data[index]),
            Math.abs(a.data[index + 1] - b.data[index + 1]),
            Math.abs(a.data[index + 2] - b.data[index + 2]),
          );
          const channelSum = Math.abs(a.data[index] - b.data[index]) + Math.abs(a.data[index + 1] - b.data[index + 1]) + Math.abs(a.data[index + 2] - b.data[index + 2]);
          pixelsCompared += 1;
          sumAbs += channelSum;
          maxChannelDelta = Math.max(maxChannelDelta, delta);
          if (delta > 8) changed += 1;
          if (!masked(x, y)) {
            maskedPixelsCompared += 1;
            maskedSumAbs += channelSum;
            if (delta > 8) maskedChanged += 1;
          }
        }
      }
      return {
        comparable: true,
        width: a.width,
        height: a.height,
        maskCount: maskRows.length,
        changedPixelFractionDeltaGt8: changed / pixelsCompared,
        meanAbsChannelDelta: sumAbs / (pixelsCompared * 3),
        maxChannelDelta,
        outsideMaskChangedPixelFractionDeltaGt8: maskedChanged / maskedPixelsCompared,
        outsideMaskMeanAbsChannelDelta: maskedSumAbs / (maskedPixelsCompared * 3),
      };
    }, { normalBase64, hiddenBase64, masks });
  } finally {
    await page.close();
  }
}

const [url, outDir, label = "candidate", baselineSummaryPath = null, costSummaryPath = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-npc-social-composition.mjs <url> <out-dir> [label] [baseline-summary-json] [cost-summary-json]");
  process.exit(2);
}

await acquireBrowserProofLock();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const axis = lawnAxis(world);
  if (!axis) throw new Error("measured Lawn axis unavailable");
  const lawnVignettes = resolveLawnSeatedSocialVignettes(axis);
  const rotundaDefinition = STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "rotunda-colonnade-edge");
  const commerceDefinition = STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "commerce-green-edge");
  const rotundaVignette = resolveStandingSocialVignette(rotundaDefinition);
  const commerceVignette = resolveStandingSocialVignette(commerceDefinition);
  const northVignette = lawnVignettes.find((vignette) => vignette.id === "lawn-north-seated-conversation");
  if (!northVignette) throw new Error("north seated vignette missing");
  const walkingPose = chooseWalkingPose(axis, northVignette, collision, terrain);
  const simulation = simulationContractEvidence(world, collision);
  const consoleErrors = [];
  const pageErrors = [];
  const violations = [];
  if (!simulation.identityStable350Seconds) violations.push("simulation: static member identity changed during 350 simulated seconds");
  if (simulation.sitterCollisionViolations.length > 0) violations.push(`simulation: seated capsule collisions ${JSON.stringify(simulation.sitterCollisionViolations)}`);
  if (walkingPose.collision.circleHits !== 0 || walkingPose.collision.capsuleHits !== 0) {
    violations.push(`lawn-sitter-vignette-walking: deterministic camera capsule is not collision-free ${JSON.stringify(walkingPose.collision)}`);
  }

  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });

  async function openProofPage(hideNpcs) {
    const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript((landmarkIds) => {
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true },
          customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: landmarkIds,
          foundMarks: [],
        },
      }));
    }, world.landmarks.map((landmark) => landmark.id));
    await page.goto(proofUrl(url, hideNpcs), { waitUntil: "domcontentloaded" });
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
    return page;
  }

  async function npcState(page) {
    return page.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null);
  }

  async function teleport(page, pose) {
    const groundY = terrain.sampleHeight(pose.x, pose.z);
    await page.evaluate(({ x, z, yaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, yaw, nextGroundY);
    }, { x: pose.x, z: pose.z, yaw: pose.yaw, groundY });
    return groundY;
  }

  async function captureView(page, view) {
    const groundY = await teleport(page, view.pose);
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(1400);
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    const filename = `${view.id}-${label}.png`;
    let pre = null;
    let post = null;
    let hygieneBefore = null;
    let hygieneAfter = null;
    let rendererBefore = null;
    let rendererAfter = null;
    let rendererStable = false;
    let rendererStabilityAttempts = 0;
    for (; rendererStabilityAttempts < 4 && !rendererStable; rendererStabilityAttempts += 1) {
      if (rendererStabilityAttempts > 0) await page.waitForTimeout(120);
      pre = await npcState(page);
      hygieneBefore = await canvasHygiene(page);
      rendererBefore = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
      rendererAfter = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      post = await npcState(page);
      hygieneAfter = await canvasHygiene(page);
      rendererStable = sameRendererKeys(rendererBefore, rendererAfter);
    }
    const renderer = rendererAfter;
    const geometryOwner = await page.evaluate(() => window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null);
    const proofCapture = await page.evaluate(() => window.__UVA_PERF__?.getProofCaptureState?.() ?? null);
    const evidence = (view.vignettes ?? []).map((vignette) => vignetteEvidence(vignette, post, collision));
    for (const item of evidence) validateVignetteEvidence(view.id, item, violations);
    if (pre?.camera && pre.camera.matrixWorldInverseConsistent !== true) violations.push(`${view.id}: camera inverse matrix inconsistent before capture`);
    if (post?.camera && post.camera.matrixWorldInverseConsistent !== true) violations.push(`${view.id}: camera inverse matrix inconsistent after capture`);
    if (hygieneBefore.fixedFullViewportOverlayCanvasCount !== 0 || hygieneAfter.fixedFullViewportOverlayCanvasCount !== 0) {
      violations.push(`${view.id}: fixed-position full-viewport overlay canvas count before/after ${hygieneBefore.fixedFullViewportOverlayCanvasCount}/${hygieneAfter.fixedFullViewportOverlayCanvasCount}`);
    }
    if (proofCapture?.proofHideLocalAvatar !== true || proofCapture?.localAvatarGroupVisible !== false) {
      violations.push(`${view.id}: local avatar is not proof-hidden`);
    }
    if (!rendererStable) violations.push(`${view.id}: renderer keys unstable across repeated exact capture after ${rendererStabilityAttempts} attempts`);
    const capture = {
      filename,
      pose: { x: round(view.pose.x, 4), z: round(view.pose.z, 4), yaw: round(view.pose.yaw, 6), groundY: round(groundY, 4) },
      viewDefinition: view.definition,
      collision: collisionCounts(collision, view.pose.x, view.pose.z, groundY),
      player: post?.player ? { x: round(post.player.x, 4), z: round(post.player.z, 4), yaw: round(post.player.yaw, 6) } : null,
      camera: post?.camera ? {
        position: { x: round(post.camera.position.x, 4), y: round(post.camera.position.y, 4), z: round(post.camera.position.z, 4) },
        fov: round(post.camera.fov, 4),
        aspect: round(post.camera.aspect, 5),
        viewportWidth: post.camera.viewportWidth,
        viewportHeight: post.camera.viewportHeight,
        matrixWorldInverseConsistent: post.camera.matrixWorldInverseConsistent,
        matrixWorldTransformConsistent: post.camera.matrixWorldTransformConsistent,
      } : null,
      vignettes: evidence,
      npcCensusPre: npcCensus(pre),
      npcCensusPost: npcCensus(post),
      renderer,
      rendererBefore,
      rendererStable,
      rendererStabilityAttempts,
      geometryOwner,
      proofCapture,
      realtime: { mode: "offline-static-preview-no-realtime-endpoint", remotePlayerCensus: 0 },
      overlayHygiene: { before: hygieneBefore, after: hygieneAfter },
      perf: perfSummary(samples),
      perfSamples: {
        durationMs: samples.map((sample) => sample.durationMs ?? 0),
        npcSyncMs: samples.map((sample) => sample.phases?.["npc-sync"] ?? 0),
      },
    };
    if (capture.collision.circleHits !== 0 || capture.collision.capsuleHits !== 0) {
      violations.push(`${view.id}: viewpoint capsule collision ${JSON.stringify(capture.collision)}`);
    }
    return capture;
  }

  const page = await openProofPage(false);
  const webglRendererString = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    if (!gl) return "unavailable";
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });

  const views = [];
  views.push({
    id: "central-lawn-axis-clean",
    kind: "fixed-axis",
    capture: await captureView(page, {
      id: "central-lawn-axis-clean",
      pose: CENTRAL_VIEW,
      definition: "production third-person user camera after exact player teleport x=-70,z=130,yaw=2.93; local avatar proof-hidden",
      vignettes: lawnVignettes,
    }),
  });

  const centralCapture = views[0].capture;
  const centralLawnEvidence = centralCapture.vignettes.filter((evidence) => evidence.kind === "sitter");
  const allSeated = centralLawnEvidence.flatMap((evidence) => evidence.members).filter((member) => member.matched);
  const camera = centralCapture.camera;
  if (camera && allSeated.length > 0) {
    const nearestCameraDistance = Math.min(...allSeated.map((member) => member.cameraDistanceM ?? Infinity));
    centralCapture.canonicalComposition = { nearestSeatedCameraDistanceM: round(nearestCameraDistance, 4), minimumRequiredM: 5 };
    if (nearestCameraDistance < 5) violations.push(`central-lawn-axis-clean: nearest seated NPC camera distance ${nearestCameraDistance} below 5m`);
  } else {
    violations.push("central-lawn-axis-clean: no matched seated NPCs for canonical distance gate");
  }
  const northEvidence = centralLawnEvidence.find((evidence) => evidence.id === northVignette.id);
  if (northEvidence && northEvidence.members.every((member) => member.matched)) {
    const angles = northEvidence.members.map((member) => member.projectedHorizontalAngleDeg);
    if (angles.every((angle) => angle !== null)) {
      const separation = Math.abs(angles[0] - angles[1]);
      const screenX0 = northEvidence.members[0].npc.projected.screenX;
      const screenX1 = northEvidence.members[1].npc.projected.screenX;
      centralCapture.canonicalPairProjection = {
        angularSeparationDeg: round(separation, 4),
        minimumRequiredDeg: 4,
        screenXSeparationPx: round(Math.abs(screenX0 - screenX1), 2),
      };
      if (separation < 4) violations.push(`central-lawn-axis-clean: north pair projected angular separation ${separation} below 4deg`);
    } else {
      violations.push("central-lawn-axis-clean: north pair projection invalid");
    }
  }

  views.push({
    id: "lawn-sitter-vignette-walking",
    kind: "walking-scale",
    capture: await captureView(page, {
      id: "lawn-sitter-vignette-walking",
      pose: walkingPose,
      definition: `player viewpoint fixed ${WALKING_EDGE_DISTANCE_M}m outside the nearest redesigned seated vignette envelope edge on collision-free open grass, yaw exactly at vignette center; production third-person camera renders the user view`,
      vignettes: [northVignette],
    }),
  });
  views[1].capture.walkingVignetteCameraDerivation = {
    vignetteId: northVignette.id,
    selectedCandidate: walkingPose.id,
    radialDistanceFromCenterM: round(walkingPose.radialDistanceFromCenterM, 4),
    vignetteEnvelopeRadiusM: round(walkingPose.vignetteEnvelopeRadiusM, 4),
    yawExactlyAtVignetteCenter: round(walkingPose.yaw, 6),
    candidates: walkingPose.candidates,
  };
  const walkingEvidence = views[1].capture.vignettes[0];
  if (walkingEvidence) {
    for (const member of walkingEvidence.members) {
      if (member.matched && member.npc.lod !== "detail") violations.push(`lawn-sitter-vignette-walking/${member.role}: expected detail LOD, got ${member.npc.lod}`);
    }
  }

  views.push({
    id: "rotunda-colonnade-social",
    kind: "standing-social",
    capture: await captureView(page, {
      id: "rotunda-colonnade-social",
      pose: ROTUNDA_VIEW,
      definition: "production third-person user camera after deterministic player teleport x=-17.121,z=64.196,yaw=-1.308997",
      vignettes: [rotundaVignette],
    }),
  });
  views.push({
    id: "commerce-green-social",
    kind: "standing-social",
    capture: await captureView(page, {
      id: "commerce-green-social",
      pose: COMMERCE_VIEW,
      definition: "production third-person user camera after deterministic player teleport x=25,z=317,yaw=-1.123479",
      vignettes: [commerceVignette],
    }),
  });
  for (const view of views.slice(2)) {
    for (const evidence of view.capture.vignettes) {
      for (const member of evidence.members) {
        if (member.matched && member.npc.lod !== "detail") violations.push(`${view.id}/${member.role}: expected detail LOD, got ${member.npc.lod}`);
      }
    }
  }
  await page.close();

  const hiddenPage = await openProofPage(true);
  const hiddenCapture = await captureView(hiddenPage, {
    id: "central-lawn-axis-no-npcs",
    pose: CENTRAL_VIEW,
    definition: "same production third-person pose as central-lawn-axis-clean with uvaProofHideNpcs=1 negative control",
    vignettes: [],
  });
  if (hiddenCapture.proofCapture?.proofHideNpcs !== true || hiddenCapture.proofCapture?.npcGroupVisible !== false) {
    violations.push("central-lawn-axis-no-npcs: NPC proof hide flag or hidden group state incorrect");
  }
  if ((hiddenCapture.proofCapture && hiddenCapture.proofCapture.npcGroupVisible) || (await npcState(hiddenPage))?.npcs?.some((npc) => npc.lod === "detail" || npc.lod === "silhouette")) {
    violations.push("central-lawn-axis-no-npcs: visible NPC LOD remains in negative control");
  }
  await hiddenPage.close();
  views.push({ id: "central-lawn-axis-no-npcs", kind: "negative-control", capture: hiddenCapture });

  const normalCentralPath = path.join(outDir, centralCapture.filename);
  const hiddenCentralPath = path.join(outDir, hiddenCapture.filename);
  const npcMasks = [];
  for (const evidence of centralCapture.vignettes) {
    for (const member of evidence.members) {
      const projected = member.npc?.projected;
      if (!projected?.valid || projected.screenX === null || projected.screenY === null) continue;
      npcMasks.push({
        x0: Math.max(0, Math.floor(projected.screenX - 34)),
        x1: Math.min(VIEWPORT.width - 1, Math.ceil(projected.screenX + 34)),
        y0: Math.max(0, Math.floor(projected.screenY - 82)),
        y1: Math.min(VIEWPORT.height - 1, Math.ceil(projected.screenY + 32)),
      });
    }
  }
  const negativeControlDiff = await compareScreenshotFiles(browser, normalCentralPath, hiddenCentralPath, npcMasks);
  if (negativeControlDiff.comparable && negativeControlDiff.outsideMaskChangedPixelFractionDeltaGt8 > 0.18) {
    violations.push(`central-lawn-axis-no-npcs: outside-mask changed pixel fraction ${negativeControlDiff.outsideMaskChangedPixelFractionDeltaGt8} exceeds 0.18`);
  }

  let costSummary = null;
  if (costSummaryPath && existsSync(costSummaryPath)) {
    costSummary = JSON.parse(await readFile(costSummaryPath, "utf8"));
    if (costSummary.zeroCostRegression?.pass !== true) {
      violations.push(`cost summary regression gates failed: ${JSON.stringify(costSummary.zeroCostRegression?.violations ?? [])}`);
    }
  } else {
    violations.push("cost summary missing; zero-cost machine gate unavailable");
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    viewport: VIEWPORT,
    productionMode: "production-build-static-preview",
    avatarMode: "default-third-person-with-uvaProofHideLocalAvatar=1",
    realtime: { mode: "offline-static-preview-no-realtime-endpoint", remotePlayerCensus: 0 },
    overlaySuppression: {
      landmarksPreseeded: true,
      reducedMotionEnabledInSettings: true,
      playwrightReducedMotion: "reduce",
      acceptanceGate: "zero fixed-position full-viewport overlay/confetti canvases regardless of z-index, with only the explicit non-fixed production WebGL canvas excluded",
    },
    acceptanceViews: [
      "central-lawn-axis-clean exact player teleport x=-70,z=130,yaw=2.93 in production third person",
      "lawn-sitter-vignette-walking deterministic collision-free grass viewpoint 6m outside nearest redesigned seated vignette envelope edge, yaw exactly at center",
      "rotunda-colonnade-social x=-17.121,z=64.196,yaw=-1.308997",
      "commerce-green-social x=25,z=317,yaw=-1.123479",
      "central-lawn-axis-no-npcs same as central view with uvaProofHideNpcs=1",
    ],
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    vignetteDefinitions: {
      lawnSeated: lawnVignettes.map((vignette) => ({
        id: vignette.id,
        center: vignette.center,
        purpose: vignette.purpose,
        groupYaw: round(vignette.groupYaw, 6),
        validation: vignette.validation,
        members: vignette.members.map((member) => ({
          role: member.role,
          offsetRadiusM: member.offsetRadiusM,
          offsetAngleDeg: member.offsetAngleDeg,
          x: round(member.x, 5),
          z: round(member.z, 5),
          heading: round(member.heading, 5),
        })),
      })),
      standing: [rotundaVignette, commerceVignette].map((vignette) => ({
        id: vignette.id,
        center: vignette.center,
        purpose: vignette.purpose,
        groupYaw: round(vignette.groupYaw, 6),
        validation: vignette.validation,
        members: vignette.members.map((member) => ({
          role: member.role,
          offsetRadiusM: member.offsetRadiusM,
          offsetAngleDeg: member.offsetAngleDeg,
          x: round(member.x, 5),
          z: round(member.z, 5),
          heading: round(member.heading, 5),
        })),
      })),
    },
    simulation,
    negativeControlDiff,
    zeroCostRegression: costSummary?.zeroCostRegression ?? null,
    costSummaryPath,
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

  if (baselineSummaryPath && existsSync(baselineSummaryPath)) {
    const baseline = JSON.parse(await readFile(baselineSummaryPath, "utf8"));
    const byId = (summaryRows) => new Map((summaryRows ?? []).map((view) => [view.id, view.capture ?? view]));
    const candidateViews = byId(summary.views);
    const baselineViews = byId(baseline.views ?? []);
    const regressions = [];
    for (const [id, view] of candidateViews) {
      const baselineView = baselineViews.get(id);
      if (!baselineView?.perf || !view?.perf || id === "central-lawn-axis-no-npcs") continue;
      regressions.push({
        viewId: id,
        npcSyncRegressionMs: round((view.perf.npcSyncP95Ms ?? 0) - (baselineView.perf.npcSyncP95Ms ?? 0), 4),
        frameRegressionMs: round((view.perf.frameP95Ms ?? 0) - (baselineView.perf.frameP95Ms ?? 0), 4),
        rendererDelta: {
          geometries: (view.renderer?.geometries ?? 0) - (baselineView.renderer?.geometries ?? 0),
          textures: (view.renderer?.textures ?? 0) - (baselineView.renderer?.textures ?? 0),
          programs: (view.renderer?.programs ?? 0) - (baselineView.renderer?.programs ?? 0),
          npcMeshes: (view.geometryOwner?.meshCountByOwner?.npc ?? 0) - (baselineView.geometryOwner?.meshCountByOwner?.npc ?? 0),
        },
      });
    }
    const maxPerViewNpcSyncRegressionMs = regressions.length ? Math.max(...regressions.map((row) => row.npcSyncRegressionMs)) : null;
    const maxPerViewFrameRegressionMs = regressions.length ? Math.max(...regressions.map((row) => row.frameRegressionMs)) : null;
    const maxTextureIncrease = regressions.length ? Math.max(...regressions.map((row) => row.rendererDelta.textures)) : null;
    const maxNpcMeshIncrease = regressions.length ? Math.max(...regressions.map((row) => row.rendererDelta.npcMeshes)) : null;
    const pooledSamples = (viewsById, key) => regressions.flatMap((row) => viewsById.get(row.viewId)?.perfSamples?.[key] ?? []);
    const baselineNpcSyncSamples = pooledSamples(baselineViews, "npcSyncMs");
    const candidateNpcSyncSamples = pooledSamples(candidateViews, "npcSyncMs");
    const baselineFrameSamples = pooledSamples(baselineViews, "durationMs");
    const candidateFrameSamples = pooledSamples(candidateViews, "durationMs");
    const baselineNpcSyncP95Ms = percentile(baselineNpcSyncSamples, 95);
    const candidateNpcSyncP95Ms = percentile(candidateNpcSyncSamples, 95);
    const baselineFrameP95Ms = percentile(baselineFrameSamples, 95);
    const candidateFrameP95Ms = percentile(candidateFrameSamples, 95);
    const pooledNpcSyncRegressionMs = baselineNpcSyncP95Ms === null || candidateNpcSyncP95Ms === null ? null : round(candidateNpcSyncP95Ms - baselineNpcSyncP95Ms, 4);
    const pooledFrameRegressionMs = baselineFrameP95Ms === null || candidateFrameP95Ms === null ? null : round(candidateFrameP95Ms - baselineFrameP95Ms, 4);
    summary.baselineComparison = {
      baselineSummaryPath,
      baselineLabel: baseline.label ?? null,
      method: "pass/fail frame gates use p95 of pooled raw frame samples across the four normal fixed acceptance views; per-view regressions are retained as diagnostics because small-sample Chromium timer quantization otherwise promotes noise",
      regressions,
      maxPerViewNpcSyncRegressionMs,
      maxPerViewFrameRegressionMs,
      pooled: {
        baselineFrames: baselineFrameSamples.length,
        candidateFrames: candidateFrameSamples.length,
        baselineNpcSyncP95Ms: round(baselineNpcSyncP95Ms, 4),
        candidateNpcSyncP95Ms: round(candidateNpcSyncP95Ms, 4),
        npcSyncRegressionMs: pooledNpcSyncRegressionMs,
        baselineFrameP95Ms: round(baselineFrameP95Ms, 4),
        candidateFrameP95Ms: round(candidateFrameP95Ms, 4),
        frameRegressionMs: pooledFrameRegressionMs,
      },
      maxTextureIncrease,
      maxNpcMeshIncrease,
      gates: {
        npcSyncRegressionBelowMs: 0.02,
        frameRegressionBelowMs: 0.05,
        texturesMustNotIncrease: true,
        npcMeshesMustNotIncrease: true,
      },
    };
    if (pooledNpcSyncRegressionMs === null || pooledNpcSyncRegressionMs >= 0.02) {
      violations.push(`browser pooled npc-sync p95 regression ${pooledNpcSyncRegressionMs}ms is not <0.02ms`);
    }
    if (pooledFrameRegressionMs === null || pooledFrameRegressionMs >= 0.05) {
      violations.push(`browser pooled frame p95 regression ${pooledFrameRegressionMs}ms is not <0.05ms`);
    }
    if (maxTextureIncrease === null || maxTextureIncrease > 0) violations.push(`renderer texture count increased by ${maxTextureIncrease}`);
    if (maxNpcMeshIncrease === null || maxNpcMeshIncrease > 0) violations.push(`NPC mesh count increased by ${maxNpcMeshIncrease}`);
    summary.totals.violations = violations.length;
  }

  summary.ok = summary.hardwareAcceleration && consoleErrors.length === 0 && pageErrors.length === 0 && violations.length === 0;
  await writeFile(path.join(outDir, "npc-social-composition-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({
    ok: summary.ok,
    hardwareAcceleration: summary.hardwareAcceleration,
    webglRendererString,
    violations,
    totals: summary.totals,
    baselineComparison: summary.baselineComparison ?? null,
    negativeControlDiff,
    proof: path.join(outDir, "npc-social-composition-proof.json"),
  }, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
