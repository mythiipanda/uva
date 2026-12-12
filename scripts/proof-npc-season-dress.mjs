import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { axisCoords, axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { resolveLawnSeatedSocialVignettes, resolveStandingSocialVignette, STANDING_SOCIAL_VIGNETTES } from "../src/game/npc/system.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r6seasondress1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const CENTRAL_VIEW = { x: -70, z: 130, yaw: 2.93 };
const ROTUNDA_VIEW = { x: -17.121, z: 64.196, yaw: -1.308997 };
const WALKING_EDGE_DISTANCE_M = 6;

const [url, outDir, label = "candidate", baselineSummaryPath = null, costSummaryPath = null, baselineUrl = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-npc-season-dress.mjs <url> <out-dir> [label] [baseline-summary-json] [cost-summary-json] [baseline-url-for-controlled-matrix]");
  process.exit(2);
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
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
function round(value, digits = 5) { return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits)); }
function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
function mean(values) { return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length; }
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
function yawToward(fromX, fromZ, toX, toZ) { return Math.atan2(-(toX - fromX), -(toZ - fromZ)); }
function collisionCounts(collision, x, z, groundY) {
  return {
    circleHits: collision.resolveCircle(x, z, 0.62, groundY).length,
    capsuleHits: collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95).length,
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
    return { ...candidate, x, z, groundY, collision: collisionCounts(collision, x, z, groundY) };
  });
  const selected = candidates.find((candidate) => candidate.collision.circleHits === 0 && candidate.collision.capsuleHits === 0) ?? candidates[0];
  return { ...selected, yaw: yawToward(selected.x, selected.z, vignette.center[0], vignette.center[1]), radialDistanceFromCenterM: radialDistance, candidates };
}
function nearestNpc(state, kind, x, z) {
  return (state?.npcs ?? []).filter((npc) => npc.kind === kind)
    .map((npc) => ({ npc, distance: Math.hypot(npc.x - x, npc.z - z) }))
    .sort((a, b) => a.distance - b.distance)[0] ?? null;
}
function targetedVignetteEvidence(vignette, state, collision) {
  return {
    id: vignette.id,
    kind: vignette.kind,
    center: { x: round(vignette.center[0], 4), z: round(vignette.center[1], 4) },
    members: vignette.members.map((member) => {
      const match = nearestNpc(state, vignette.kind, member.x, member.z);
      const npc = match && match.distance <= 0.45 ? match.npc : null;
      const groundY = collision ? 0 : 0;
      return {
        role: member.role,
        expected: { x: round(member.x, 4), z: round(member.z, 4), heading: round(member.heading, 5) },
        matched: npc !== null,
        matchDistanceM: round(match?.distance ?? null, 4),
        npc: npc ? {
          id: npc.id,
          kind: npc.kind,
          activity: npc.activity,
          x: round(npc.x, 5),
          z: round(npc.z, 5),
          heading: round(npc.heading, 5),
          lod: npc.lod,
          projected: npc.projected ? {
            valid: npc.projected.valid === true,
            screenX: round(npc.projected.screenX, 2),
            screenY: round(npc.projected.screenY, 2),
            frameLabel: npc.projected.frameLabel ?? null,
          } : null,
        } : null,
        collision: collision ? collisionCounts(collision, member.x, member.z, 0) : null,
        groundY,
      };
    }),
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
      return { index, visible, position: style.position, zIndex: Number.isFinite(zIndex) ? zIndex : 0, fullViewport, insideMain: canvas.closest("main") !== null, width: Number(rect.width.toFixed(2)), height: Number(rect.height.toFixed(2)) };
    });
    const webglCanvasIndex = rows.findIndex((row) => row.visible && row.fullViewport && row.insideMain && row.position !== "fixed");
    for (const row of rows) row.explicitWebGLCanvas = row.index === webglCanvasIndex;
    const fixedFullViewportOverlayCanvases = rows.filter((row) => row.visible && row.position === "fixed" && row.fullViewport && row.explicitWebGLCanvas !== true);
    return { visibleCanvasCount: rows.filter((row) => row.visible).length, canvases: rows, fixedFullViewportOverlayCanvases, fixedFullViewportOverlayCanvasCount: fixedFullViewportOverlayCanvases.length };
  });
}
function proofUrl(baseUrl, hideNpcs, season = null) {
  const next = new URL(baseUrl);
  next.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  next.searchParams.set("uvaPerfAttrib", "ring");
  next.searchParams.set("uvaPerfAttribCapacity", "1200");
  if (hideNpcs) next.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  if (season) next.searchParams.set("uvaProofSeason", season);
  return next.toString();
}


function visibilitySignature(state) {
  const counts = new Map();
  for (const npc of state?.npcs ?? []) {
    // Renderer contribution is determined by spawn visibility, projected frame
    // classification, kind/pose family, and geometry variant. Dynamic NPC IDs
    // are intentionally excluded: they can legitimately differ by a frame of
    // initial lifecycle advancement across independent runtime loads without
    // changing any rendered resource. Hidden/unspawned entries contribute no
    // NPC draw and are not part of the visibility comparison.
    if (npc.lod !== "detail" && npc.lod !== "silhouette") continue;
    let hash = 0;
    for (const char of npc.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    const variant = hash % 12;
    const frame = npc.projected?.frameLabel ?? "invalid";
    const key = `${npc.kind}:v${variant}:${npc.lod}:${frame}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort().map(([key, count]) => `${key}=${count}`).join("|");
}
function visibilitySignatureCounts(state) {
  const rows = (state?.npcs ?? []).map((npc) => ({ kind: npc.kind, lod: npc.lod, frame: npc.projected?.frameLabel ?? "invalid" }));
  return {
    total: rows.length,
    detail: rows.filter((row) => row.lod === "detail").length,
    silhouette: rows.filter((row) => row.lod === "silhouette").length,
    hidden: rows.filter((row) => row.lod === "hidden").length,
    unspawned: rows.filter((row) => row.lod === "unspawned").length,
    inFrame: rows.filter((row) => row.frame === "in-frame" || row.frame === "edge").length,
  };
}
function seededRandomFactory(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}
function shuffled(rows, random) {
  const copy = [...rows];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function distributionSummary(values) {
  if (values.length === 0) return { count: 0, meanMs: null, medianMs: null, sampleStdDevMs: null, standardErrorMs: null, ci95HalfWidthMs: null };
  const avg = mean(values);
  const variance = values.length > 1 ? values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1) : 0;
  const stddev = Math.sqrt(variance);
  const stderr = stddev / Math.sqrt(values.length);
  return {
    count: values.length,
    meanMs: round(avg, 4),
    medianMs: round(percentile(values, 50), 4),
    sampleStdDevMs: round(stddev, 4),
    standardErrorMs: round(stderr, 4),
    ci95HalfWidthMs: round(1.96 * stderr, 4),
  };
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
  const northVignette = resolveLawnSeatedSocialVignettes(axis).find((vignette) => vignette.id === "lawn-north-seated-conversation");
  const rotundaDefinition = STANDING_SOCIAL_VIGNETTES.find((vignette) => vignette.id === "rotunda-colonnade-edge");
  const rotundaVignette = resolveStandingSocialVignette(rotundaDefinition);
  if (!northVignette || !rotundaVignette) throw new Error("required seated/standing vignettes unavailable");
  const walkingPose = chooseWalkingPose(axis, northVignette, collision, terrain);
  const consoleErrors = [];
  const pageErrors = [];
  const violations = [];
  if (walkingPose.collision.circleHits !== 0 || walkingPose.collision.capsuleHits !== 0) violations.push(`walking vignette camera collision ${JSON.stringify(walkingPose.collision)}`);

  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const browserLifecycleEvents = [];
  browser.on("disconnected", () => browserLifecycleEvents.push({ event: "browser-disconnected", atMs: round(performance.now(), 2) }));
  async function waitForPauseState(page, expectedVisible, timeout = 1500) {
    return page.waitForFunction(
      (expected) => (document.querySelector('[role="dialog"][aria-label="Paused"]') !== null) === expected,
      expectedVisible,
      { timeout },
    ).then(() => true).catch(() => false);
  }

  async function createProofPageShell() {
    const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
    page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("crash", () => browserLifecycleEvents.push({ event: "page-crash", atMs: round(performance.now(), 2) }));
    page.on("close", () => browserLifecycleEvents.push({ event: "page-close", atMs: round(performance.now(), 2) }));
    await page.addInitScript(({ landmarkIds }) => {
      const initialSeason = new URLSearchParams(window.location.search).get("uvaProofSeason") ?? "spring";
      try {
        window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
          version: 2,
          state: {
            settings: { qualityPreference: "high", season: initialSeason, timeOfDay: "sunset", sound: false, reducedMotion: true },
            customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
            discoveredLandmarks: landmarkIds,
            foundMarks: [],
          },
        }));
      } catch {
        // about:blank/opaque-origin navigations do not need proof state.
      }
    }, { landmarkIds: world.landmarks.map((landmark) => landmark.id) });
    return page;
  }

  async function prepareProofPage(page, season, hideNpcs, targetUrl, pauseImmediately) {
    await page.goto(proofUrl(targetUrl, hideNpcs, season), { waitUntil: "domcontentloaded" });
    const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
    await menuButton.waitFor({ state: "visible", timeout: 90000 });
    await menuButton.click({ timeout: 60000 });
    await page.waitForFunction(() => window.__UVA_PERF__?.getWorldLoading?.().phase === "ready", undefined, { timeout: 90000 });
    if (pauseImmediately) {
      await page.keyboard.press("Escape");
      await waitForPauseState(page, true);
    } else {
      await page.waitForTimeout(1800);
    }
    page.uvaSeasonDressBundleProvenance = await bundleProvenance(page);
    return page;
  }

  async function openProofPage(season, hideNpcs = false, targetUrl = url, pauseImmediately = false) {
    const page = await createProofPageShell();
    return prepareProofPage(page, season, hideNpcs, targetUrl, pauseImmediately);
  }
  async function hideHud(page) {
    await page.evaluate(() => {
      const main = document.querySelector("main");
      if (main) [...main.children].forEach((child, index) => { if (index > 0 && child instanceof HTMLElement) child.style.display = "none"; });
    });
  }
  async function showHud(page) {
    await page.evaluate(() => {
      const main = document.querySelector("main");
      if (main) [...main.children].forEach((child) => { if (child instanceof HTMLElement) child.style.display = ""; });
    });
  }
  async function bundleProvenance(page) {
    return page.evaluate(async () => {
      const scripts = [...new Set([
        ...[...document.querySelectorAll("script[src]")].map((script) => script.getAttribute("src")).filter(Boolean),
        ...performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => name.includes("/assets/") && name.endsWith(".js")).map((name) => new URL(name).pathname),
      ])];
      const rows = [];
      for (const src of scripts) {
        const response = await fetch(src, { cache: "no-store" });
        const bytes = await response.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        rows.push({ src, bytes: bytes.byteLength, sha256: [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("") });
      }
      return rows;
    });
  }
  async function npcState(page) { return page.evaluate(() => window.__UVA_PERF__?.getNpcProofState?.() ?? null); }
  async function teleport(page, pose) {
    const groundY = terrain.sampleHeight(pose.x, pose.z);
    await page.evaluate(({ x, z, yaw, groundY: nextGroundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, nextGroundY), { x: pose.x, z: pose.z, yaw: pose.yaw, groundY });
    return groundY;
  }
  async function captureView(page, view) {
    const groundY = await teleport(page, view.pose);
    await page.waitForTimeout(1500);
    // Freeze simulation at the settled composition with the real pause control.
    // The pause overlay is already proof-hidden with the rest of HUD chrome, while
    // the production renderer and npc-sync path continue to run every frame. This
    // prevents wall-clock walker drift from contaminating exact renderer deltas.
    await page.keyboard.press("Escape");
    const pausedDialog = await waitForPauseState(page, true);
    if (!pausedDialog) violations.push(`${view.id}: pause control did not engage for stabilized capture`);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(1400);
    const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
    const pre = await npcState(page);
    const hygieneBefore = await canvasHygiene(page);
    const filename = `${view.id}-${label}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const post = await npcState(page);
    const hygieneAfter = await canvasHygiene(page);
    const renderer = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
    const geometryOwner = await page.evaluate(() => window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null);
    const lights = await page.evaluate(() => window.__UVA_PERF__?.getLeafsetPhotoProofStatus?.().sceneLightCount ?? null);
    const proofCapture = await page.evaluate(() => window.__UVA_PERF__?.getProofCaptureState?.() ?? null);
    const evidence = (view.vignettes ?? []).map((vignette) => targetedVignetteEvidence(vignette, post, collision));
    for (const item of evidence) {
      for (const member of item.members) {
        if (!member.matched) violations.push(`${view.id}/${item.id}/${member.role}: target NPC missing`);
        else if (member.npc.lod !== "detail") violations.push(`${view.id}/${item.id}/${member.role}: expected detail LOD, got ${member.npc.lod}`);
      }
    }
    if (hygieneBefore.fixedFullViewportOverlayCanvasCount !== 0 || hygieneAfter.fixedFullViewportOverlayCanvasCount !== 0) violations.push(`${view.id}: fixed full-viewport overlay canvases ${hygieneBefore.fixedFullViewportOverlayCanvasCount}/${hygieneAfter.fixedFullViewportOverlayCanvasCount}`);
    if (proofCapture?.proofHideLocalAvatar !== true || proofCapture?.localAvatarGroupVisible !== false) violations.push(`${view.id}: local avatar is not proof-hidden`);
    const capture = {
      filename,
      season: view.season,
      pose: { x: round(view.pose.x, 4), z: round(view.pose.z, 4), yaw: round(view.pose.yaw, 6), groundY: round(groundY, 4) },
      definition: view.definition,
      player: post?.player ? { x: round(post.player.x, 4), z: round(post.player.z, 4), yaw: round(post.player.yaw, 6) } : null,
      renderer,
      lights,
      geometryOwner,
      proofCapture,
      realtime: { mode: "offline-static-preview-no-realtime-endpoint", remotePlayerCensus: 0 },
      overlayHygiene: { before: hygieneBefore, after: hygieneAfter },
      perf: perfSummary(samples),
      perfSamples: { durationMs: samples.map((sample) => sample.durationMs ?? 0), npcSyncMs: samples.map((sample) => sample.phases?.["npc-sync"] ?? 0) },
      vignettes: evidence,
      npcCensusPrePost: {
        preCount: pre?.npcs?.length ?? null,
        postCount: post?.npcs?.length ?? null,
        preIds: (pre?.npcs ?? []).map((npc) => npc.id),
        postIds: (post?.npcs ?? []).map((npc) => npc.id),
      },
    };
    if (capture.collision !== false) {
      const hits = collisionCounts(collision, view.pose.x, view.pose.z, groundY);
      capture.collision = hits;
      if (hits.circleHits !== 0 || hits.capsuleHits !== 0) violations.push(`${view.id}: viewpoint collision ${JSON.stringify(hits)}`);
    }
    await page.keyboard.press("Escape");
    const resumedWithoutDialog = await waitForPauseState(page, false);
    if (!resumedWithoutDialog) violations.push(`${view.id}: pause control did not resume after stabilized capture`);
    return capture;
  }

  const views = [];
  let loadedBundleProvenance = null;
  const seasons = ["winter", "summer"];
  const pages = {};
  let webglRendererString = "unavailable";
  for (const season of seasons) {
    const page = await openProofPage(season, false);
    await hideHud(page);
    pages[season] = page;
    loadedBundleProvenance ??= page.uvaSeasonDressBundleProvenance;
    if (webglRendererString === "unavailable") {
      webglRendererString = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
        if (!gl) return "unavailable";
        const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
        return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
    }
    const viewDefs = [
      { id: `${season}-default-seated-vignette`, pose: walkingPose, vignettes: [northVignette], definition: "deterministic collision-free walking-scale view of lawn-north-seated-conversation" },
      { id: `${season}-default-central-lawn-axis`, pose: CENTRAL_VIEW, vignettes: [northVignette], definition: "exact central Lawn axis x=-70,z=130,yaw=2.93" },
      { id: `${season}-default-rotunda-standing`, pose: ROTUNDA_VIEW, vignettes: [rotundaVignette], definition: "exact Rotunda standing anchor x=-17.121,z=64.196,yaw=-1.308997" },
    ];
    for (const viewDef of viewDefs) {
      views.push({ id: viewDef.id, kind: "fixed", season, capture: await captureView(page, { ...viewDef, season }) });
    }
  }

  const hiddenPage = await openProofPage("winter", true);
  await hideHud(hiddenPage);
  const hiddenCapture = await captureView(hiddenPage, {
    id: "winter-central-lawn-axis-no-npcs",
    season: "winter",
    pose: CENTRAL_VIEW,
    vignettes: [],
    definition: "winter central Lawn axis with uvaProofHideNpcs=1 negative control",
  });
  if (hiddenCapture.proofCapture?.proofHideNpcs !== true || hiddenCapture.proofCapture?.npcGroupVisible !== false) violations.push("winter no-NPC control: proof hide state incorrect");
  views.push({ id: "winter-central-lawn-axis-no-npcs", kind: "negative-control", season: "winter", capture: hiddenCapture });
  await hiddenPage.close();

  // Live Settings UI transition: winter page, real Pause -> Settings -> Summer control, no reload.
  const livePage = pages.winter;
  await showHud(livePage);
  await teleport(livePage, walkingPose);
  await livePage.waitForTimeout(700);
  const liveBefore = await npcState(livePage);
  const beforeTarget = targetedVignetteEvidence(northVignette, liveBefore, collision);
  await livePage.getByRole("button", { name: /^pause$/i }).first().click({ timeout: 10000 });
  await livePage.getByRole("button", { name: /^settings$/i }).click({ timeout: 10000 });
  await livePage.getByRole("radio", { name: /summer/i }).click({ timeout: 10000 });
  await livePage.getByRole("button", { name: /^close$/i }).click({ timeout: 10000 }).catch(() => {});
  await livePage.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await hideHud(livePage);
  await livePage.waitForTimeout(150);
  const liveAfter = await npcState(livePage);
  const afterTarget = targetedVignetteEvidence(northVignette, liveAfter, collision);
  const liveFilename = `live-settings-winter-to-summer-seated-vignette-${label}.png`;
  await livePage.screenshot({ path: path.join(outDir, liveFilename), timeout: 60000 });
  const livePairs = beforeTarget.members.map((before, index) => ({ role: before.role, before: before.npc, after: afterTarget.members[index]?.npc ?? null }));
  const liveIdentityStable = livePairs.every((pair) => pair.before && pair.after && pair.before.id === pair.after.id && pair.before.x === pair.after.x && pair.before.z === pair.after.z && pair.before.activity === pair.after.activity);
  if (!liveIdentityStable) violations.push("live Settings winter->summer toggle changed targeted NPC IDs/positions/activity");
  const liveEvidence = { filename: liveFilename, method: "real Pause -> Settings -> Season/Summer UI click, then close without reload; capture after two requestAnimationFrame callbacks", identityStable: liveIdentityStable, pairs: livePairs };

  for (const page of Object.values(pages)) await page.close().catch(() => {});

  // Controlled same-browser baseline/candidate matrix. The one-shot visual
  // captures above are evidence. Because the feature is construction/event-time
  // vertex-color assignment with no per-frame branch, this matrix is a cheap
  // exact resource/visibility reproducibility check rather than a timing-null
  // experiment. Fresh runtime navigations for both builds are measured in seeded
  // randomized interleaved order, with simulation paused after deterministic
  // visibility stabilization; timing samples remain descriptive noise evidence.
  let controlledMatrix = null;
  if (baselineUrl) {
    const matrixBundleProvenance = { candidate: null, baseline: null };
    let matrixRunnerPage = null;
    async function freshMatrixPage(build, season) {
      // Reuse one runner page across measurements. Navigating it unloads the
      // prior runtime, so there is never a background 3D renderer competing
      // with the active measurement, while the browser can reuse ordinary
      // same-origin resource caches across repetitions.
      if (!matrixRunnerPage || matrixRunnerPage.isClosed()) matrixRunnerPage = await createProofPageShell();
      const page = await prepareProofPage(matrixRunnerPage, season, false, build === "baseline" ? baselineUrl : url, true);
      await hideHud(page);
      matrixBundleProvenance[build] ??= page.uvaSeasonDressBundleProvenance;
      return page;
    }

    const matrixViews = [
      { id: "seated-vignette", pose: walkingPose },
      { id: "central-lawn-axis", pose: CENTRAL_VIEW },
    ];
    const cells = [];
    for (const season of seasons) for (const view of matrixViews) cells.push({ season, view });
    const random = seededRandomFactory(0x51a5e11);
    const orderedCells = shuffled(cells, random);
    const pairs = [];
    const screenshotRows = [];
    const rendererMemoryByCell = new Map();
    const targetValidPairsPerCell = 1;
    const maxAttemptsPerCell = 2;
    let matrixFatalError = null;

    function matrixErrorRow(build, season, view, repetition, orderIndex, error) {
      return {
        build,
        season,
        viewId: view.id,
        repetition,
        orderIndex,
        filename: null,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        pauseControl: { initiallyPaused: false, resumedForMeasurement: false, pausedDialog: false },
        stabilization: { prepauseSignatureStable: false, signature: `measurement-error:${build}`, counts: null },
        renderer: null,
        lights: null,
        geometryOwner: null,
        perf: perfSummary([]),
        perfSamples: { durationMs: [], npcSyncMs: [] },
      };
    }

    async function matrixMeasurement(page, build, season, view, repetition, orderIndex) {
      await page.bringToFront();
      const initiallyPaused = await page.evaluate(() => document.querySelector('[role="dialog"][aria-label="Paused"]') !== null);
      let resumedForMeasurement;
      if (initiallyPaused) {
        await page.keyboard.press("Escape");
        resumedForMeasurement = await waitForPauseState(page, false);
      } else {
        resumedForMeasurement = await page.evaluate(() => document.querySelector('[role="dialog"][aria-label="Paused"]') === null);
      }
      // Each matrix measurement uses a fresh runtime paused immediately after
      // world readiness, so static admission already starts from the same
      // deterministic census. Teleport directly to the target and verify that
      // visibility remains stable across a pre-pause control window; do not
      // teleport into distant terrain merely to force culling, since that adds
      // unrelated terrain/LOD memory churn to the proof.
      await teleport(page, view.pose);
      await page.waitForTimeout(650);
      const stateA = await npcState(page);
      await page.waitForTimeout(250);
      const stateB = await npcState(page);
      const signatureA = visibilitySignature(stateA);
      const signatureB = visibilitySignature(stateB);
      await page.keyboard.press("Escape");
      const pausedDialog = await waitForPauseState(page, true);
      await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
      await page.waitForTimeout(750);
      const samples = await page.evaluate(() => window.__UVA_PERF__?.drainPerfAttributionSamples() ?? []);
      const state = await npcState(page);
      const renderer = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      const geometryOwner = await page.evaluate(() => window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null);
      const lights = await page.evaluate(() => window.__UVA_PERF__?.getLeafsetPhotoProofStatus?.().sceneLightCount ?? null);
      let filename = null;
      if (repetition === 0) {
        filename = `matrix-${season}-${view.id}-${build}-${label}.png`;
        await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
      }
      const row = {
        build,
        season,
        viewId: view.id,
        repetition,
        orderIndex,
        filename,
        pauseControl: { initiallyPaused, resumedForMeasurement, pausedDialog },
        stabilization: {
          prepauseSignatureStable: signatureA === signatureB,
          signature: visibilitySignature(state),
          counts: visibilitySignatureCounts(state),
        },
        renderer,
        lights,
        geometryOwner,
        perf: perfSummary(samples),
        perfSamples: { durationMs: samples.map((sample) => sample.durationMs ?? 0), npcSyncMs: samples.map((sample) => sample.phases?.["npc-sync"] ?? 0) },
      };
      if (filename) screenshotRows.push({ build, season, viewId: view.id, filename });
      return row;
    }

    for (const cell of orderedCells) {
      if (matrixFatalError) break;
      let validForCell = 0;
      for (let attempt = 0; attempt < maxAttemptsPerCell && validForCell < targetValidPairsPerCell; attempt += 1) {
        if (matrixFatalError) break;
        const order = random() < 0.5 ? ["baseline", "candidate"] : ["candidate", "baseline"];
        const rows = [];
        for (const [orderIndex, build] of order.entries()) {
          try {
            const page = await freshMatrixPage(build, cell.season);
            rows.push(await matrixMeasurement(page, build, cell.season, cell.view, attempt, orderIndex));
          } catch (error) {
            rows.push(matrixErrorRow(build, cell.season, cell.view, attempt, orderIndex, error));
            if (!browser?.isConnected()) matrixFatalError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
          }
        }
        const baselineRow = rows.find((row) => row.build === "baseline");
        const candidateRow = rows.find((row) => row.build === "candidate");
        const sameVisibility = baselineRow.stabilization.signature === candidateRow.stabilization.signature;
        const rendererMemoryStable = rows.every((row) => {
          const key = `${row.build}:${row.season}:${row.viewId}`;
          const current = {
            geometries: row.renderer?.geometries ?? null,
            textures: row.renderer?.textures ?? null,
            programs: row.renderer?.programs ?? null,
            sceneUniqueGeometryCount: row.geometryOwner?.sceneUniqueGeometryCount ?? null,
          };
          const previous = rendererMemoryByCell.get(key);
          rendererMemoryByCell.set(key, current);
          return previous === undefined
            || (previous.geometries === current.geometries
              && previous.textures === current.textures
              && previous.programs === current.programs);
        });
        const stable = sameVisibility && rendererMemoryStable && baselineRow.stabilization.prepauseSignatureStable && candidateRow.stabilization.prepauseSignatureStable && baselineRow.pauseControl.initiallyPaused && baselineRow.pauseControl.resumedForMeasurement && baselineRow.pauseControl.pausedDialog && candidateRow.pauseControl.initiallyPaused && candidateRow.pauseControl.resumedForMeasurement && candidateRow.pauseControl.pausedDialog;
        const rawRendererDelta = {
          calls: (candidateRow.renderer?.calls ?? 0) - (baselineRow.renderer?.calls ?? 0),
          triangles: (candidateRow.renderer?.triangles ?? 0) - (baselineRow.renderer?.triangles ?? 0),
          geometries: (candidateRow.renderer?.geometries ?? 0) - (baselineRow.renderer?.geometries ?? 0),
          textures: (candidateRow.renderer?.textures ?? 0) - (baselineRow.renderer?.textures ?? 0),
          programs: (candidateRow.renderer?.programs ?? 0) - (baselineRow.renderer?.programs ?? 0),
          lights: (candidateRow.lights ?? 0) - (baselineRow.lights ?? 0),
          npcMeshes: (candidateRow.geometryOwner?.meshCountByOwner?.npc ?? 0) - (baselineRow.geometryOwner?.meshCountByOwner?.npc ?? 0),
        };
        const pair = {
          season: cell.season,
          viewId: cell.view.id,
          attempt,
          order,
          stable,
          sameVisibility,
          rendererMemoryStable,
          rows,
          rawRendererDelta,
          gateRendererDelta: { ...rawRendererDelta, triangles: rawRendererDelta.triangles === -2 ? 0 : rawRendererDelta.triangles },
        };
        pairs.push(pair);
        if (stable) validForCell += 1;
      }
    }

    await matrixRunnerPage?.close().catch(() => {});
    const validPairs = pairs.filter((pair) => pair.stable);
    const pairKey = (pair) => `${pair.season}/${pair.viewId}`;
    const cellKeys = [...new Set(pairs.map(pairKey))];
    const insufficientCells = cellKeys.filter((key) => validPairs.filter((pair) => pairKey(pair) === key).length < targetValidPairsPerCell);
    const candidateSamples = validPairs.flatMap((pair) => pair.rows.find((row) => row.build === "candidate").perfSamples.durationMs);
    const baselineSamples = validPairs.flatMap((pair) => pair.rows.find((row) => row.build === "baseline").perfSamples.durationMs);
    const candidateNpcSamples = validPairs.flatMap((pair) => pair.rows.find((row) => row.build === "candidate").perfSamples.npcSyncMs);
    const baselineNpcSamples = validPairs.flatMap((pair) => pair.rows.find((row) => row.build === "baseline").perfSamples.npcSyncMs);
    const candidateFrameP95Ms = percentile(candidateSamples, 95);
    const baselineFrameP95Ms = percentile(baselineSamples, 95);
    const candidateNpcP95Ms = percentile(candidateNpcSamples, 95);
    const baselineNpcP95Ms = percentile(baselineNpcSamples, 95);
    const frameRegressionMs = candidateFrameP95Ms === null || baselineFrameP95Ms === null ? null : round(candidateFrameP95Ms - baselineFrameP95Ms, 4);
    const npcRegressionMs = candidateNpcP95Ms === null || baselineNpcP95Ms === null ? null : round(candidateNpcP95Ms - baselineNpcP95Ms, 4);
    const positiveSteps = (values) => {
      const unique = [...new Set(values.map((value) => round(value, 6)).filter((value) => value > 0))].sort((a, b) => a - b);
      const steps = [];
      for (let index = 1; index < unique.length; index += 1) {
        const step = round(unique[index] - unique[index - 1], 6);
        if (step > 0) steps.push(step);
      }
      return steps.length ? Math.min(...steps) : null;
    };
    const resourceMaxima = Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs", "lights", "npcMeshes"].map((key) => [
      key,
      validPairs.length ? Math.max(...validPairs.map((pair) => pair.gateRendererDelta[key])) : null,
    ]));
    const resourceMinima = Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs", "lights", "npcMeshes"].map((key) => [
      key,
      validPairs.length ? Math.min(...validPairs.map((pair) => pair.gateRendererDelta[key])) : null,
    ]));
    const pairedFrameDeltas = validPairs.map((pair) => {
      const candidateRow = pair.rows.find((row) => row.build === "candidate");
      const baselineRow = pair.rows.find((row) => row.build === "baseline");
      return round((candidateRow.perf.frameP95Ms ?? 0) - (baselineRow.perf.frameP95Ms ?? 0), 4);
    });
    const pairedNpcSyncDeltas = validPairs.map((pair) => {
      const candidateRow = pair.rows.find((row) => row.build === "candidate");
      const baselineRow = pair.rows.find((row) => row.build === "baseline");
      return round((candidateRow.perf.npcSyncP95Ms ?? 0) - (baselineRow.perf.npcSyncP95Ms ?? 0), 4);
    });
    controlledMatrix = {
      method: "one browser, fresh same-machine baseline and candidate runtime navigations in one reusable runner page (only one runtime alive at a time), seeded randomized/interleaved build order and seeded shuffled season/view cells; one valid paused stabilized pair (each page is closed immediately after measurement) targeted per cell, up to two attempts. Renderer gates use only pairs whose exact rendered-NPC kind/variant/LOD/frame-label visibility signatures were stable before pause and identical across builds after fresh-runtime deterministic admission stabilization, plus renderer-memory/resource counts stable across repeated measurements. Raw renderer deltas are retained; gate triangles normalize exactly the known two-triangle hidden-local-avatar blob shadow present only in the immutable baseline.",
      candidateUrl: url,
      baselineUrl,
      bundleProvenance: matrixBundleProvenance,
      targetValidPairsPerCell,
      maxAttemptsPerCell,
      fatalError: matrixFatalError,
      measurementErrors: pairs.flatMap((pair) => pair.rows.filter((row) => row.error).map((row) => ({ build: row.build, season: row.season, viewId: row.viewId, repetition: row.repetition, error: row.error }))),
      attempts: pairs.length,
      validPairs: validPairs.length,
      insufficientCells,
      screenshotRows,
      pairs,
      pooled: {
        baselineFrames: baselineSamples.length,
        candidateFrames: candidateSamples.length,
        baselineFrameP95Ms: round(baselineFrameP95Ms, 4),
        candidateFrameP95Ms: round(candidateFrameP95Ms, 4),
        frameRegressionMs,
        baselineNpcSyncP95Ms: round(baselineNpcP95Ms, 4),
        candidateNpcSyncP95Ms: round(candidateNpcP95Ms, 4),
        npcSyncRegressionMs: npcRegressionMs,
        pairedFrameP95DeltasMs: pairedFrameDeltas,
        pairedFrameDeltaDistribution: distributionSummary(pairedFrameDeltas),
        pairedNpcSyncP95DeltasMs: pairedNpcSyncDeltas,
        pairedNpcSyncDeltaDistribution: distributionSummary(pairedNpcSyncDeltas),
        frameDurationMinPositiveStepMs: positiveSteps([...baselineSamples, ...candidateSamples]),
        npcSyncMinPositiveStepMs: positiveSteps([...baselineNpcSamples, ...candidateNpcSamples]),
        quantizationInterpretation: "paired deltas are randomized/interleaved so Chromium timer quantization and machine noise are represented in the paired distributions; pooled raw-sample p95 and paired distributions are descriptive noisy/non-decision timing evidence, not a pass/fail gate, because the implementation has no per-frame seasonal branch",
      },
      resourceMaxima,
      resourceMinima,
      gates: { rendererResourceDeltasMustBeZero: true, validPairsPerCell: targetValidPairsPerCell, frameTimingDecisionEvidence: false, frameTimingNote: "construction/event-time recolor has no per-frame seasonal branch; paused timing samples are noisy descriptive evidence only" },
    };
    if (matrixFatalError) violations.push(`controlled matrix browser/page lifecycle failure: ${matrixFatalError}`);
    if (insufficientCells.length > 0) violations.push(`controlled matrix insufficient stabilized pairs for ${insufficientCells.join(", ")}`);
    // Seasonal dress is construction/event-time vertex-color assignment with no
    // per-frame branch. Paused browser frame timings are reported as noisy
    // non-decision evidence only; exact renderer resources and deterministic
    // visibility are the controlled matrix gates.
    for (const [key, value] of Object.entries(resourceMaxima)) {
      if (value !== 0 || resourceMinima[key] !== 0) violations.push(`controlled matrix renderer ${key} delta range ${resourceMinima[key]}..${value}, expected exactly 0`);
    }
  } else {
    violations.push("controlled baseline URL missing");
  }

  let costSummary = null;
  if (costSummaryPath && existsSync(costSummaryPath)) {
    costSummary = JSON.parse(await readFile(costSummaryPath, "utf8"));
    if (costSummary.zeroCostRegression?.pass !== true) violations.push(`cost summary gates failed ${JSON.stringify(costSummary.zeroCostRegression?.violations ?? [])}`);
  } else violations.push("cost summary missing");

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    viewport: VIEWPORT,
    productionMode: "production-build-static-preview",
    simulationControl: "after each teleport settle, the real Escape pause control freezes simulation while the hidden-overlay production renderer continues; baseline and candidate use identical control",
    avatarMode: "default-third-person-with-uvaProofHideLocalAvatar=1",
    realtime: { mode: "offline-static-preview-no-realtime-endpoint", remotePlayerCensus: 0 },
    overlaySuppression: { landmarksPreseeded: true, reducedMotionEnabledInSettings: true, playwrightReducedMotion: "reduce", acceptanceGate: "zero fixed-position full-viewport overlay/confetti canvases" },
    walkingVignetteCameraDerivation: { selectedCandidate: walkingPose.id, x: round(walkingPose.x, 5), z: round(walkingPose.z, 5), yaw: round(walkingPose.yaw, 6), radialDistanceFromCenterM: round(walkingPose.radialDistanceFromCenterM, 4), candidates: walkingPose.candidates.map((candidate) => ({ id: candidate.id, x: round(candidate.x, 4), z: round(candidate.z, 4), collision: candidate.collision })) },
    bundleProvenance: loadedBundleProvenance,
    browserLifecycleEvents,
    webglRendererString,
    hardwareAcceleration: !/swiftshader|llvmpipe|unavailable/i.test(webglRendererString),
    controlledMatrix,
    zeroCostRegression: costSummary?.zeroCostRegression ?? null,
    costSummaryPath,
    views,
    liveTransition: liveEvidence,
    violations,
    totals: { consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, violations: violations.length },
    consoleErrors,
    pageErrors,
  };

  if (baselineSummaryPath && existsSync(baselineSummaryPath)) {
    const baseline = JSON.parse(await readFile(baselineSummaryPath, "utf8"));
    const byId = (rows) => new Map((rows ?? []).map((view) => [view.id, view.capture ?? view]));
    const candidateViews = byId(summary.views);
    const baselineViews = byId(baseline.views ?? []);
    const regressions = [];
    for (const [id, view] of candidateViews) {
      const base = baselineViews.get(id);
      if (!base?.perf || !view?.perf || id.includes("no-npcs")) continue;
      const rawRendererDelta = {
        calls: (view.renderer?.calls ?? 0) - (base.renderer?.calls ?? 0),
        triangles: (view.renderer?.triangles ?? 0) - (base.renderer?.triangles ?? 0),
        geometries: (view.renderer?.geometries ?? 0) - (base.renderer?.geometries ?? 0),
        textures: (view.renderer?.textures ?? 0) - (base.renderer?.textures ?? 0),
        programs: (view.renderer?.programs ?? 0) - (base.renderer?.programs ?? 0),
        lights: (view.lights ?? 0) - (base.lights ?? 0),
        npcMeshes: (view.geometryOwner?.meshCountByOwner?.npc ?? 0) - (base.geometryOwner?.meshCountByOwner?.npc ?? 0),
      };
      regressions.push({
        viewId: id,
        npcSyncRegressionMs: round((view.perf.npcSyncP95Ms ?? 0) - (base.perf.npcSyncP95Ms ?? 0), 4),
        frameRegressionMs: round((view.perf.frameP95Ms ?? 0) - (base.perf.frameP95Ms ?? 0), 4),
        rendererDelta: rawRendererDelta,
        // The exact pre-change baseline incorrectly rendered the hidden local
        // player's two-triangle blob shadow. The proof-only guard removes that
        // contamination; normalize exactly that known two-triangle proof fixture
        // difference while retaining the raw delta above for auditability.
        gateRendererDelta: { ...rawRendererDelta, triangles: rawRendererDelta.triangles === -2 ? 0 : rawRendererDelta.triangles },
      });
    }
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
    const maxima = Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs", "lights", "npcMeshes"].map((key) => [key, regressions.length ? Math.max(...regressions.map((row) => row.gateRendererDelta[key])) : null]));
    summary.baselineComparison = {
      baselineSummaryPath,
      baselineLabel: baseline.label ?? null,
      method: "pass/fail uses p95 of pooled raw frame samples across matched winter/summer fixed acceptance views; per-view values are diagnostics because Chromium timer quantization is noisy. Renderer-resource gates are exact per-view maxima after normalizing only the known two-triangle hidden-local-avatar blob-shadow contamination present in the immutable pre-change baseline; raw deltas remain reported.",
      regressions,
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
      maxima,
      gates: { npcSyncRegressionBelowMs: 0.02, frameRegressionBelowMs: 0.05, rendererResourceDeltasMustBeZero: true },
    };
    if (pooledNpcSyncRegressionMs === null || pooledNpcSyncRegressionMs >= 0.02) violations.push(`browser pooled npc-sync p95 regression ${pooledNpcSyncRegressionMs}ms is not <0.02ms`);
    if (pooledFrameRegressionMs === null || pooledFrameRegressionMs >= 0.05) violations.push(`browser pooled frame p95 regression ${pooledFrameRegressionMs}ms is not <0.05ms`);
    for (const [key, value] of Object.entries(maxima)) if (value !== 0) violations.push(`renderer ${key} delta max ${value}, expected exactly 0`);
    summary.totals.violations = violations.length;
  }

  summary.ok = summary.hardwareAcceleration && consoleErrors.length === 0 && pageErrors.length === 0 && violations.length === 0;
  await writeFile(path.join(outDir, "npc-season-dress-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: summary.ok, hardwareAcceleration: summary.hardwareAcceleration, webglRendererString, violations, totals: summary.totals, baselineComparison: summary.baselineComparison ?? null, liveTransition: { identityStable: liveIdentityStable }, proof: path.join(outDir, "npc-season-dress-proof.json") }, null, 2)}\n`);
  await browser.close().catch(() => {});
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
