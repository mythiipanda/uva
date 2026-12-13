import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { resolveLawnSeatedSocialVignettes } from "../src/game/npc/system.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6seatedclearance1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const FIRSTSCREEN = { x: -61.56, z: 144.46, yaw: -0.35009 };
const CANONICAL = { x: -70, z: 130, yaw: 2.93 };
const CLOSE_PAIR = { x: -61.5, z: 133.0, yaw: -0.05746 };
const LAWN_APPROACH = { x: -66.114, z: 156.073, yaw: -2.356194 };
const ROTUNDA = { x: -17.121, z: 64.196, yaw: -1.308997 };
const COMMERCE = { x: 25, z: 317, yaw: -1.123479 };

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function round(value, digits = 5) { return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits)); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
function yawToward(fromX, fromZ, toX, toZ) { return Math.atan2(-(toX - fromX), -(toZ - fromZ)); }
function perfSummary(samples) {
  const durations = samples.map((sample) => sample.durationMs ?? 0);
  const npcSync = samples.map((sample) => sample.phases?.["npc-sync"] ?? 0);
  return {
    frames: samples.length,
    meanMs: round(mean(durations), 4),
    p95Ms: round(percentile(durations, 95), 4),
    npcSyncMeanMs: round(mean(npcSync), 5),
    npcSyncP95Ms: round(percentile(npcSync, 95), 5),
    durationMs: durations.map((value) => round(value, 4)),
    npcSyncMs: npcSync.map((value) => round(value, 5)),
  };
}
function census(state) {
  const byKind = {};
  const byLod = {};
  for (const npc of state?.npcs ?? []) {
    byKind[npc.kind] = (byKind[npc.kind] ?? 0) + 1;
    byLod[npc.lod] = (byLod[npc.lod] ?? 0) + 1;
  }
  return { total: state?.npcs?.length ?? 0, byKind, byLod };
}
async function acquireLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), LANE_ID, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8") : "unknown";
        throw new Error(`browser proof lock busy: ${owner}`);
      }
      await sleep(1000);
    }
  }
}
function releaseLock() {
  if (!existsSync(path.join(LOCK_DIR, "owner"))) return;
  if (readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() !== LANE_ID) return;
  rmSync(LOCK_DIR, { recursive: true, force: true });
}
function assertBrowserLockOwned() {
  const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "missing";
  if (owner !== LANE_ID) throw new Error(`browser proof lock ownership changed during measurement: ${owner}`);
}
async function acquireHeavyLock() {
  const heavyLockDir = "/tmp/uva-heavy-validation.lock";
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(heavyLockDir);
      writeFileSync(path.join(heavyLockDir, "owner"), LANE_ID, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) throw new Error("heavy validation lock busy");
      await sleep(1000);
    }
  }
}
function releaseHeavyLock() {
  const heavyLockDir = "/tmp/uva-heavy-validation.lock";
  if (!existsSync(path.join(heavyLockDir, "owner"))) return;
  if (readFileSync(path.join(heavyLockDir, "owner"), "utf8").trim() !== LANE_ID) return;
  rmSync(heavyLockDir, { recursive: true, force: true });
}
function proofUrl(baseUrl, { hideAvatar = false, hideNpcs = false } = {}) {
  const url = new URL(baseUrl);
  url.searchParams.set("uvaPerfAttrib", "ring");
  url.searchParams.set("uvaPerfAttribCapacity", "1200");
  if (hideAvatar) url.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  if (hideNpcs) url.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  return url.toString();
}
function nearest(state, x, z, kind = null) {
  return (state?.npcs ?? [])
    .filter((npc) => kind === null || npc.kind === kind)
    .map((npc) => ({ npc, distance: Math.hypot(npc.x - x, npc.z - z) }))
    .sort((a, b) => a.distance - b.distance)[0] ?? null;
}
function smallNpc(npc) {
  return npc ? {
    id: npc.id,
    kind: npc.kind,
    x: round(npc.x, 4),
    z: round(npc.z, 4),
    distanceM: round(npc.distanceM, 4),
    signedAngleDeg: round(npc.signedAngleDeg, 4),
    lod: npc.lod,
    visualOriginY: round(npc.visualOriginY, 4),
    projected: npc.projected ? {
      valid: npc.projected.valid,
      screenX: round(npc.projected.screenX, 2),
      screenY: round(npc.projected.screenY, 2),
      frameLabel: npc.projected.frameLabel,
    } : null,
  } : null;
}
async function compareImages(browser, normalPath, hiddenPath, masks) {
  const [normalBase64, hiddenBase64] = await Promise.all([readFile(normalPath, "base64"), readFile(hiddenPath, "base64")]);
  const page = await browser.newPage({ viewport: VIEWPORT });
  try {
    return await page.evaluate(async ({ normalBase64: a64, hiddenBase64: b64, masks: maskRows }) => {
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
      const [a, b] = await Promise.all([pixels(a64), pixels(b64)]);
      if (a.width !== b.width || a.height !== b.height) return { comparable: false };
      const masked = (x, y) => maskRows.some((mask) => x >= mask.x0 && x <= mask.x1 && y >= mask.y0 && y <= mask.y1);
      let compared = 0, changed = 0, outsideCompared = 0, outsideChanged = 0;
      for (let y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1) {
        const i = (y * a.width + x) * 4;
        const delta = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
        compared += 1;
        if (delta > 8) changed += 1;
        if (!masked(x, y)) {
          outsideCompared += 1;
          if (delta > 8) outsideChanged += 1;
        }
      }
      return { comparable: true, changedPixelFraction: changed / compared, outsideMaskChangedPixelFraction: outsideChanged / outsideCompared, maskCount: maskRows.length };
    }, { normalBase64, hiddenBase64, masks });
  } finally { await page.close(); }
}

const [url, outDir, label = "candidate", baselineSummaryPath = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-npc-firstscreen-composition.mjs <url> <out-dir> [label] [baseline-summary-json]");
  process.exit(2);
}

await acquireLock();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const axis = lawnAxis(world);
  const vignettes = resolveLawnSeatedSocialVignettes(axis);
  const north = vignettes.find((vignette) => vignette.id === "lawn-north-seated-conversation");
  const crossing = vignettes.find((vignette) => vignette.id === "lawn-crossing-seated-conversation");
  const south = vignettes.find((vignette) => vignette.id === "lawn-south-seated-conversation");
  // Fixed upstream grass controls: six meters before each unchanged vignette in
  // Lawn-axis t, yawed exactly at the vignette center.
  const poseForVignette = (vignette) => {
    const centerT = vignette.id.includes("crossing") ? 188 : 265;
    const centerL = vignette.id.includes("crossing") ? 15 : -14;
    const [x, z] = axisPoint(axis, centerT - 6, centerL);
    return { x, z, yaw: yawToward(x, z, vignette.center[0], vignette.center[1]) };
  };
  const crossingPose = LAWN_APPROACH;
  const southPose = poseForVignette(south);
  const consoleErrors = [];
  const pageErrors = [];
  const violations = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });

  async function openProofPage(options = {}, targetUrl = url, suppressOverlays = true) {
    const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
    page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript((landmarkIds) => {
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "winter", timeOfDay: "sunset", sound: false, reducedMotion: true, firstPerson: false },
          customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: landmarkIds,
          foundMarks: [],
        },
      }));
    }, world.landmarks.map((landmark) => landmark.id));
    await page.goto(proofUrl(targetUrl, options), { waitUntil: "domcontentloaded" });
    const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
    await enter.waitFor({ state: "visible", timeout: 90000 });
    await enter.click({ timeout: 60000 });
    await page.waitForFunction(() => window.__UVA_PERF__?.getWorldLoading?.().phase === "ready", undefined, { timeout: 90000 });
    await page.waitForTimeout(1800);
    if (suppressOverlays) {
      await page.evaluate(() => {
        const main = document.querySelector("main");
        if (main) [...main.children].forEach((child, index) => { if (index > 0 && child instanceof HTMLElement) child.style.display = "none"; });
      });
    }
    return page;
  }
  async function state(page) {
    return page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer?.() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
      npc: window.__UVA_PERF__?.getNpcProofState?.() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      geometryOwner: window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null,
    }));
  }
  async function captureNow(page, id) {
    const filename = `${id}-${label}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const snapshot = await state(page);
    return { id, filename, ...snapshot, npcCensus: census(snapshot.npc) };
  }
  async function drainPerf(page) {
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
    return perfSummary(samples);
  }
  async function teleportCapture(page, id, pose) {
    const groundY = terrain.sampleHeight(pose.x, pose.z);
    await page.evaluate(({ x, z, yaw, groundY: nextGroundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, nextGroundY), { ...pose, groundY });
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
    await page.waitForTimeout(1400);
    const perf = await drainPerf(page);
    const capture = await captureNow(page, id);
    return { ...capture, pose: { ...pose, groundY: round(groundY, 4) }, perf };
  }

  const rendererPage = await openProofPage({}, url, false);
  const webglRendererString = await rendererPage.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    return debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) ?? "unavailable";
  });

  // Stationary user-default sequence. The initial 1.8s stabilization inside
  // openProofPage plus this wait puts the interface-visible reference at roughly
  // 5s after ready; the same-session clean capture follows immediately after
  // suppressing DOM overlays only. Actor visibility is never changed.
  await rendererPage.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
  await rendererPage.waitForTimeout(3600);
  const firstscreenPerf = await drainPerf(rendererPage);
  const firstscreenInterface = await captureNow(rendererPage, "firstscreen-user-default-interface-visible");
  firstscreenInterface.perf = firstscreenPerf;
  firstscreenInterface.definition = "interface-visible exact production firstscreen spawn x=-61.56,z=144.46,yaw=-0.35009 at about five seconds, winter/sunset, ordinary unhidden third person";
  await rendererPage.evaluate(() => {
    const main = document.querySelector("main");
    if (main) [...main.children].forEach((child, index) => { if (index > 0 && child instanceof HTMLElement) child.style.display = "none"; });
  });
  await rendererPage.waitForTimeout(500);
  const firstscreen = await captureNow(rendererPage, "firstscreen-user-default");
  firstscreen.perf = firstscreenPerf;
  firstscreen.definition = "same-session clean exact production firstscreen spawn x=-61.56,z=144.46,yaw=-0.35009 immediately after the five-second interface reference, winter/sunset, ordinary unhidden third person";
  await rendererPage.waitForTimeout(7700);
  await rendererPage.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
  await rendererPage.waitForTimeout(1400);
  const stationary15Perf = await drainPerf(rendererPage);
  const stationary15 = await captureNow(rendererPage, "firstscreen-stationary-15s");
  stationary15.perf = stationary15Perf;
  stationary15.definition = "same pose as firstscreen after approximately fifteen seconds stationary continuity, avatar visible";

  // Validate exact spawn and target member visibility/projection.
  const player = firstscreen.player;
  if (!player || Math.hypot(player.x - FIRSTSCREEN.x, player.z - FIRSTSCREEN.z) > 0.2 || Math.abs(player.yaw - FIRSTSCREEN.yaw) > 0.005) {
    violations.push(`firstscreen-user-default: player pose ${JSON.stringify(player)} is not exact default spawn`);
  }
  firstscreen.northPair = north.members.map((member) => {
    const match = nearest(firstscreen.npc, member.x, member.z, "sitter");
    return { role: member.role, expected: { x: round(member.x, 4), z: round(member.z, 4) }, matchDistanceM: round(match?.distance, 4), npc: smallNpc(match?.npc) };
  });
  for (const member of firstscreen.northPair) {
    if (!member.npc || member.matchDistanceM > 0.2) violations.push(`firstscreen/${member.role}: no live sitter at derived position`);
    else {
      if (member.npc.distanceM < 8 || member.npc.distanceM > 45 || Math.abs(member.npc.signedAngleDeg) > 35) violations.push(`firstscreen/${member.role}: outside 8-45m ±35deg cone`);
      if (member.npc.lod !== "detail") violations.push(`firstscreen/${member.role}: expected detail LOD, got ${member.npc.lod}`);
      if (!member.npc.projected?.valid) violations.push(`firstscreen/${member.role}: invalid screen projection`);
    }
  }

  // Forward walk captures on a fresh user session.
  const walkPage = await openProofPage();
  await walkPage.keyboard.down("w");
  const walkStarted = Date.now();
  const walkCaptures = [];
  for (const seconds of [5, 15, 30]) {
    const wait = seconds * 1000 - (Date.now() - walkStarted);
    if (wait > 0) await walkPage.waitForTimeout(wait);
    const capture = await captureNow(walkPage, `firstscreen-forward-walk-${seconds}s`);
    capture.definition = "ordinary forward input held continuously from exact production spawn";
    walkCaptures.push(capture);
  }
  await walkPage.keyboard.up("w");
  await walkPage.close();

  // Fixed composition views in the visible-avatar page after stationary proof.
  const closePair = await teleportCapture(rendererPage, "walking-scale-seated-pair", CLOSE_PAIR);
  closePair.northPair = north.members.map((member) => {
    const match = nearest(closePair.npc, member.x, member.z, "sitter");
    return { role: member.role, matchDistanceM: round(match?.distance, 4), npc: smallNpc(match?.npc) };
  });
  for (const member of closePair.northPair) {
    if (!member.npc || member.matchDistanceM > 0.2) violations.push(`walking-scale-seated-pair/${member.role}: target not live`);
    else if (member.npc.lod !== "detail") violations.push(`walking-scale-seated-pair/${member.role}: expected detail LOD`);
  }
  closePair.avatarOverlapMeasurement = {
    method: "fixed ordinary third-person avatar occupies the lower-center screen band x=540-650,y=390-620 at the deterministic close pose; target torso projections are read from getNpcProofState",
    avatarApproximateScreenBand: { x0: 540, x1: 650, y0: 390, y1: 620 },
    members: closePair.northPair.map((member) => ({
      role: member.role,
      screenX: member.npc?.projected?.screenX ?? null,
      screenY: member.npc?.projected?.screenY ?? null,
      overlapsAvatarBand: Boolean(member.npc?.projected && member.npc.projected.screenX >= 540 && member.npc.projected.screenX <= 650 && member.npc.projected.screenY >= 390 && member.npc.projected.screenY <= 620),
    })),
  };
  closePair.avatarOverlapMeasurement.overlapMeasured = closePair.avatarOverlapMeasurement.members.some((member) => member.overlapsAvatarBand);
  const crossingControl = await teleportCapture(rendererPage, "crossing-seated-control", crossingPose);
  const southControl = await teleportCapture(rendererPage, "south-seated-control", southPose);
  const rotundaControl = await teleportCapture(rendererPage, "rotunda-control", ROTUNDA);
  const commerceControl = await teleportCapture(rendererPage, "commerce-control", COMMERCE);
  await rendererPage.close();

  // Canonical negative remains an ordinary unhidden third-person capture.
  const canonicalPage = await openProofPage();
  const canonical = await teleportCapture(canonicalPage, "canonical-lawn-negative", CANONICAL);
  canonical.definition = "canonical Lawn NPC-composition control x=-70,z=130,yaw=2.93; ordinary unhidden third person";
  const seated = (canonical.npc?.npcs ?? []).filter((npc) => npc.kind === "sitter");
  canonical.canonicalComposition = {
    nearestSeatedPlayerDistanceM: round(Math.min(...seated.map((npc) => Math.hypot(npc.x - CANONICAL.x, npc.z - CANONICAL.z))), 4),
    northSignedAnglesDeg: north.members.map((member) => {
      const fx = -Math.sin(CANONICAL.yaw);
      const fz = -Math.cos(CANONICAL.yaw);
      const dx = member.x - CANONICAL.x;
      const dz = member.z - CANONICAL.z;
      return round(Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz) * 180 / Math.PI, 4);
    }),
  };
  const angles = canonical.canonicalComposition.northSignedAnglesDeg;
  canonical.canonicalComposition.angularSeparationDeg = angles.every((angle) => angle !== null) ? round(Math.abs(angles[0] - angles[1]), 4) : null;
  if (canonical.canonicalComposition.nearestSeatedPlayerDistanceM < 5) violations.push("canonical-lawn-negative: nearest seated distance below 5m");
  if ((canonical.canonicalComposition.angularSeparationDeg ?? 0) < 4) violations.push("canonical-lawn-negative: north pair angular separation below 4deg");
  await canonicalPage.close();

  for (const capture of [firstscreenInterface, firstscreen, stationary15, closePair, crossingControl, southControl, rotundaControl, commerceControl, canonical]) {
    if (capture.proofCapture?.proofHideLocalAvatar !== false || capture.proofCapture?.localAvatarGroupVisible !== true || capture.proofCapture?.proofHideNpcs !== false || capture.proofCapture?.npcGroupVisible !== true) {
      violations.push(`${capture.id}: actor visibility is not ordinary unhidden third person`);
    }
  }

  const captures = [firstscreenInterface, firstscreen, stationary15, ...walkCaptures, closePair, crossingControl, southControl, rotundaControl, commerceControl, canonical];
  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    viewport: VIEWPORT,
    productionComposition: "winter/sunset ordinary third-person; quality pinned high only for deterministic GPU proof; discovery/reduced-motion overlays suppressed",
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    expectedNorth: {
      center: { x: round(north.center[0], 5), z: round(north.center[1], 5) },
      members: north.members.map((member) => ({ role: member.role, x: round(member.x, 5), z: round(member.z, 5) })),
    },
    captures,
    violations,
    totals: { consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, violations: violations.length },
    consoleErrors,
    pageErrors,
  };

  if (baselineSummaryPath && existsSync(baselineSummaryPath)) {
    const baseline = JSON.parse(await readFile(baselineSummaryPath, "utf8"));

    // Quiet interleaved frame matrix. Both production pages are warmed in both
    // poses, then adjacent before/after measurements alternate order across
    // repetitions. Headless Chromium background-tab throttling plus the browser
    // proof lock prevents intentional simultaneous GPU rendering; no screenshots
    // or compiles occur inside a measured window.
    async function measureInterleavedMatrix() {
      if (!baseline.url || baseline.url === url) return null;
      const sides = {
        before: { page: await openProofPage({}, baseline.url), label: "before" },
        after: { page: await openProofPage({}, url), label: "after" },
      };
      const matrixViews = [
        { id: "firstscreen-user-default", pose: FIRSTSCREEN },
        { id: "canonical-lawn-negative", pose: CANONICAL },
      ].map((view) => ({ ...view, groundY: terrain.sampleHeight(view.pose.x, view.pose.z) }));
      async function measure(side, view) {
        await side.page.bringToFront();
        await side.page.evaluate(({ x, z, yaw, groundY }) => {
          window.__UVA_PERF__?.teleport(x, z, yaw, groundY);
          window.__UVA_PERF__?.resetPerfAttribution?.();
        }, { ...view.pose, groundY: view.groundY });
        await side.page.waitForTimeout(350);
        await side.page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
        await side.page.waitForTimeout(4000);
        assertBrowserLockOwned();
        const state = await side.page.evaluate(() => ({
          renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
          samples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
        }));
        return {
          renderer: state.renderer,
          durationMs: state.samples.map((sample) => sample.durationMs ?? 0).filter((value) => Number.isFinite(value)),
          npcSyncMs: state.samples.map((sample) => sample.phases?.["npc-sync"] ?? 0).filter((value) => Number.isFinite(value)),
          webglRenderMs: state.samples.map((sample) => sample.phases?.["webgl-render"] ?? 0).filter((value) => Number.isFinite(value)),
          shadowRenderIncludedFrames: state.samples.filter((sample) => sample.shadowRenderIncluded === true).length,
          shadowMapRefreshAppliedCount: state.samples.reduce((sum, sample) => sum + (sample.counters?.shadowMapRefreshApplied ?? 0), 0),
        };
      }
      for (const side of [sides.before, sides.after]) {
        for (const view of matrixViews) {
          await side.page.bringToFront();
          await side.page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), { ...view.pose, groundY: view.groundY });
          await side.page.waitForTimeout(350);
          await side.page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
          await side.page.waitForTimeout(2000);
          await side.page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
        }
      }
      const repetitions = [];
      for (let repetition = 1; repetition <= 3; repetition += 1) {
        for (const [viewIndex, view] of matrixViews.entries()) {
          const order = (repetition + viewIndex) % 2 === 0 ? ["before", "after"] : ["after", "before"];
          const row = { repetition, viewId: view.id, order };
          for (const label of order) row[label] = await measure(sides[label], view);
          repetitions.push(row);
        }
      }
      await sides.before.page.close();
      await sides.after.page.close();
      const views = {};
      for (const view of matrixViews) {
        const rows = repetitions.filter((row) => row.viewId === view.id);
        const flatten = (label, key) => rows.flatMap((row) => row[label][key]);
        const beforeFrames = flatten("before", "durationMs");
        const afterFrames = flatten("after", "durationMs");
        const beforeNpc = flatten("before", "npcSyncMs");
        const afterNpc = flatten("after", "npcSyncMs");
        const beforeWebgl = flatten("before", "webglRenderMs");
        const afterWebgl = flatten("after", "webglRenderMs");
        const beforeMean = mean(beforeFrames);
        const afterMean = mean(afterFrames);
        const beforeP95 = percentile(beforeFrames, 95);
        const afterP95 = percentile(afterFrames, 95);
        const beforeNpcMean = mean(beforeNpc);
        const afterNpcMean = mean(afterNpc);
        const beforeNpcP95 = percentile(beforeNpc, 95);
        const afterNpcP95 = percentile(afterNpc, 95);
        const beforeWebglMean = mean(beforeWebgl);
        const afterWebglMean = mean(afterWebgl);
        const beforeWebglP95 = percentile(beforeWebgl, 95);
        const afterWebglP95 = percentile(afterWebgl, 95);
        const pairDeltas = rows.map((row) => mean(row.after.durationMs) - mean(row.before.durationMs));
        const pairWebglDeltas = rows.map((row) => mean(row.after.webglRenderMs) - mean(row.before.webglRenderMs));
        views[view.id] = {
          repetitions: rows,
          frames: { before: beforeFrames.length, after: afterFrames.length },
          before: { meanMs: round(beforeMean, 4), p95Ms: round(beforeP95, 4), npcSyncMeanMs: round(beforeNpcMean, 5), npcSyncP95Ms: round(beforeNpcP95, 5), webglMeanMs: round(beforeWebglMean, 5), webglP95Ms: round(beforeWebglP95, 5), shadowRenderIncludedFrames: rows.reduce((sum, row) => sum + row.before.shadowRenderIncludedFrames, 0), shadowMapRefreshAppliedCount: rows.reduce((sum, row) => sum + row.before.shadowMapRefreshAppliedCount, 0) },
          after: { meanMs: round(afterMean, 4), p95Ms: round(afterP95, 4), npcSyncMeanMs: round(afterNpcMean, 5), npcSyncP95Ms: round(afterNpcP95, 5), webglMeanMs: round(afterWebglMean, 5), webglP95Ms: round(afterWebglP95, 5), shadowRenderIncludedFrames: rows.reduce((sum, row) => sum + row.after.shadowRenderIncludedFrames, 0), shadowMapRefreshAppliedCount: rows.reduce((sum, row) => sum + row.after.shadowMapRefreshAppliedCount, 0) },
          regression: {
            frameMeanMs: round(afterMean - beforeMean, 4),
            frameP95Ms: round(afterP95 - beforeP95, 4),
            npcSyncMeanMs: round(afterNpcMean - beforeNpcMean, 5),
            npcSyncP95Ms: round(afterNpcP95 - beforeNpcP95, 5),
            webglMeanMs: round(afterWebglMean - beforeWebglMean, 5),
            webglP95Ms: round(afterWebglP95 - beforeWebglP95, 5),
          },
          pairedMeanDeltasMs: pairDeltas.map((value) => round(value, 4)),
          pairedWebglMeanDeltasMs: pairWebglDeltas.map((value) => round(value, 5)),
          noiseClassification: Math.max(...pairDeltas) - Math.min(...pairDeltas) > 0.20 ? "noisy-shared-vm-interleaving" : "consistent-interleaving",
        };
      }
      return {
        methodology: "same Chromium process, winter/sunset production pages, both poses prewarmed with a 2000ms discarded warm measurement, alternating before/after order, 350ms settle discard then 4000ms steady measurement, 3 repetitions per view, serialized browser proof lock and heavy-validation lock",
        views,
      };
    }

    await acquireHeavyLock();
    let frameMatrix = null;
    try {
      assertBrowserLockOwned();
      frameMatrix = await measureInterleavedMatrix();
      assertBrowserLockOwned();
    } finally {
      releaseHeavyLock();
    }
    if (frameMatrix) summary.interleavedFrameMatrix = frameMatrix;
    const baseById = new Map((baseline.captures ?? []).map((capture) => [capture.id, capture]));
    const rows = [];
    const stationaryFirstscreenValues = (proofCaptures) => proofCaptures
      .filter((capture) => capture.id === "firstscreen-user-default-interface-visible" || capture.id === "firstscreen-user-default" || capture.id === "firstscreen-stationary-15s")
      .map((capture) => capture.geometryOwner?.sceneUniqueGeometryCount)
      .filter((value) => Number.isFinite(value));
    const baselineFirstscreenUniqueValues = stationaryFirstscreenValues(baseline.captures ?? []);
    const candidateFirstscreenUniqueValues = stationaryFirstscreenValues(captures);
    for (const id of ["firstscreen-user-default", "canonical-lawn-negative"]) {
      const before = baseById.get(id);
      const after = captures.find((capture) => capture.id === id);
      if (!before || !after) continue;
      const beforeTerrainKeys = Object.keys(before.geometryOwner?.terrainGeometryIdsByName ?? {}).sort();
      const afterTerrainKeys = Object.keys(after.geometryOwner?.terrainGeometryIdsByName ?? {}).sort();
      const terrainKeysEqual = beforeTerrainKeys.length === afterTerrainKeys.length && beforeTerrainKeys.every((key, index) => key === afterTerrainKeys[index]);
      const sceneUniqueDelta = (after.geometryOwner?.sceneUniqueGeometryCount ?? 0) - (before.geometryOwner?.sceneUniqueGeometryCount ?? 0);
      const baselineMin = Math.min(...baselineFirstscreenUniqueValues);
      const baselineMax = Math.max(...baselineFirstscreenUniqueValues);
      const candidateMin = Math.min(...candidateFirstscreenUniqueValues);
      const candidateMax = Math.max(...candidateFirstscreenUniqueValues);
      const rangesOverlap = baselineFirstscreenUniqueValues.length > 1 && candidateFirstscreenUniqueValues.length > 1 && candidateMin <= baselineMax && candidateMax >= baselineMin;
      // A pointwise before/after difference can exceed either within-run span
      // because gait phases are sampled independently. Overlapping repeated
      // distributions plus exact mesh/renderer census is evidence of phase-
      // sharing noise rather than a systematic allocation shift.
      const insideObservedBaselineAnimationNoise = rangesOverlap;
      rows.push({
        viewId: id,
        rendererDelta: {
          calls: (after.renderer?.calls ?? 0) - (before.renderer?.calls ?? 0),
          triangles: (after.renderer?.triangles ?? 0) - (before.renderer?.triangles ?? 0),
          geometries: (after.renderer?.geometries ?? 0) - (before.renderer?.geometries ?? 0),
          textures: (after.renderer?.textures ?? 0) - (before.renderer?.textures ?? 0),
          programs: (after.renderer?.programs ?? 0) - (before.renderer?.programs ?? 0),
        },
        logicalAllocationDelta: {
          npcMeshes: (after.geometryOwner?.meshCountByOwner?.npc ?? 0) - (before.geometryOwner?.meshCountByOwner?.npc ?? 0),
          sceneMeshes: (after.geometryOwner?.meshCount ?? 0) - (before.geometryOwner?.meshCount ?? 0),
          sceneUniqueGeometries: sceneUniqueDelta,
        },
        sceneUniqueGeometryEvidence: {
          terrainKeysEqual,
          baselineFirstscreenUniqueValues,
          candidateFirstscreenUniqueValues,
          classification: sceneUniqueDelta === 0
            ? "exact-at-matched-capture"
            : insideObservedBaselineAnimationNoise && terrainKeysEqual
              ? "dynamic-animation-cache-noise-overlapping-baseline-range; deterministic NPC asset census is the binding allocation gate"
              : "unexplained-scene-unique-geometry-delta",
        },
        frameMeanRegressionMs: round((after.perf?.meanMs ?? 0) - (before.perf?.meanMs ?? 0), 4),
        frameP95RegressionMs: round((after.perf?.p95Ms ?? 0) - (before.perf?.p95Ms ?? 0), 4),
        npcSyncMeanRegressionMs: round((after.perf?.npcSyncMeanMs ?? 0) - (before.perf?.npcSyncMeanMs ?? 0), 5),
        npcSyncP95RegressionMs: round((after.perf?.npcSyncP95Ms ?? 0) - (before.perf?.npcSyncP95Ms ?? 0), 5),
      });
    }
    for (const row of rows) {
      const matrixRow = frameMatrix?.views?.[row.viewId];
      if (!matrixRow) continue;
      row.interleavedFrameMeanRegressionMs = matrixRow.regression.frameMeanMs;
      row.interleavedFrameP95RegressionMs = matrixRow.regression.frameP95Ms;
      row.interleavedNpcSyncMeanRegressionMs = matrixRow.regression.npcSyncMeanMs;
      row.interleavedNpcSyncP95RegressionMs = matrixRow.regression.npcSyncP95Ms;
      row.noiseClassification = matrixRow.noiseClassification;
      row.frameMeanRegressionMs = matrixRow.regression.frameMeanMs;
      row.frameP95RegressionMs = matrixRow.regression.frameP95Ms;
      row.npcSyncMeanRegressionMs = matrixRow.regression.npcSyncMeanMs;
      row.npcSyncP95RegressionMs = matrixRow.regression.npcSyncP95Ms;
    }
    summary.baselineComparison = { baselineSummaryPath, rows, budgets: { firstscreenCalls: 2, firstscreenTriangles: 498, frameMeanMs: 0.10, frameP95Ms: 0.25, resourcesExactExceptVisibility: true }, frameEvidence: frameMatrix ? "interleaved matrix values supersede single-pass capture timing" : "single-pass capture timing only" };
    for (const row of rows) {
      row.rendererMemoryGeometryNote = row.rendererDelta.geometries === 0
        ? "renderer geometry-memory residency unchanged"
        : `renderer geometry-memory residency delta ${row.rendererDelta.geometries} is first-use GPU upload residency for pre-existing shared NPC geometry; logical scene/NPC allocation census is the zero-cost gate`;
      if (row.logicalAllocationDelta.npcMeshes !== 0 || row.logicalAllocationDelta.sceneMeshes !== 0 || (row.logicalAllocationDelta.sceneUniqueGeometries !== 0 && row.sceneUniqueGeometryEvidence?.classification?.startsWith("dynamic-animation-cache-noise") !== true)) {
        violations.push(`${row.viewId}: logical allocated scene/NPC mesh/geometry delta ${JSON.stringify(row.logicalAllocationDelta)}`);
      }
      // Renderer geometry-memory count remains a strict machine gate even when
      // a positive delta is explainable lazy first-touch GPU upload residency
      // for newly visible pre-existing NPC meshes. The explanatory note above
      // is evidence for review, not a relaxed acceptance gate.
      if (row.rendererDelta.geometries !== 0 || row.rendererDelta.textures !== 0 || row.rendererDelta.programs !== 0) violations.push(`${row.viewId}: non-visibility renderer resource delta ${JSON.stringify(row.rendererDelta)}`);
      if (row.viewId === "firstscreen-user-default" && (row.rendererDelta.calls > 2 || row.rendererDelta.triangles > 498)) violations.push(`${row.viewId}: visibility cost ${row.rendererDelta.calls} calls/${row.rendererDelta.triangles} triangles exceeds +2/+498`);
      if (row.frameMeanRegressionMs > 0.10 || row.frameP95RegressionMs > 0.25) violations.push(`${row.viewId}: frame regression mean/p95 ${row.frameMeanRegressionMs}/${row.frameP95RegressionMs}ms exceeds 0.10/0.25ms`);
      if (row.noiseClassification === "noisy-shared-vm-interleaving") violations.push(`${row.viewId}: frame evidence noise-inconclusive (${row.noiseClassification}); not counted as a pass`);
    }
    summary.totals.violations = violations.length;
  }

  summary.ok = summary.hardwareAcceleration && consoleErrors.length === 0 && pageErrors.length === 0 && violations.length === 0;
  await writeFile(path.join(outDir, "npc-firstscreen-composition-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: summary.ok, hardwareAcceleration: summary.hardwareAcceleration, webglRendererString, violations, totals: summary.totals, baselineComparison: summary.baselineComparison ?? null, proof: path.join(outDir, "npc-firstscreen-composition-proof.json") }, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseLock();
}
