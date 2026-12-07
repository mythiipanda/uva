import { chromium } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";
import {
  chromiumLaunchSettings,
  playwrightLaunchOptions,
  readBrowserProofProvenance,
  validateGpuProvenance,
} from "./lib/browser-proof-runtime.mjs";
import {
  analyzeRouteProofScreenshot,
  createRouteProofArtifactManifest,
  decideRouteProofFrameRetention,
  isRouteProofKeyFrame,
  relativeArtifactPath,
  routeProofCaptureKey,
  sha256Hex,
  validateRouteProofArtifactManifest,
  ROUTE_PROOF_COMPOSITION_THRESHOLDS,
  writeRouteProofContactSheets,
  writeRouteProofFrameArtifacts,
} from "./lib/route-proof-artifacts.mjs";
import { parseRouteProofArgs, routeProofUsage } from "./lib/route-proof-options.mjs";
import {
  createRouteSequenceDefinitions,
  groundRouteSequenceFrames,
  planRouteSequence,
  ROUTE_SEQUENCE_EXPECTED_COUNT,
  ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
} from "./lib/route-sequence-proof.ts";

const execFileAsync = promisify(execFile);
const VIEWPORT = Object.freeze({ width: 1280, height: 800, deviceScaleFactor: 1 });
const FRAME_SETTLE_MS = 700;
const POST_ENTRY_SETTLE_MS = 1600;

const round = (value, digits = 5) => Number(value.toFixed(digits));
const max = (values) => Math.max(0, ...values);
const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

function addPhase(phaseTotalsMs, name, elapsedMs) {
  phaseTotalsMs[name] = round((phaseTotalsMs[name] ?? 0) + Math.max(0, elapsedMs), 1);
}

function proofUrl(url, hidden) {
  const next = new URL(url);
  if (hidden) next.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  else next.searchParams.delete(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM);
  return next.toString();
}

async function installSettings(page, landmarkIds) {
  await page.addInitScript((proofDiscoveredLandmarkIds) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: proofDiscoveredLandmarkIds,
        foundMarks: [],
      },
    }));
    // Route proof is continuity evidence, not first-discovery progression evidence.
    // Pre-seed the legitimate v5 gameplay save so landmark-discovery celebration
    // particles cannot contaminate otherwise comparable walking-composition frames.
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks: proofDiscoveredLandmarkIds, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, landmarkIds);
}

async function enter(page, target) {
  await page.goto(target, { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: /enter (?:the )?grounds/i }).first();
  await button.waitFor({ state: "visible", timeout: 90000 });
  await button.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  const hasProofCaptureState = await page.evaluate(() => typeof window.__UVA_PERF__?.getProofCaptureState === "function");
  if (!hasProofCaptureState) {
    throw new Error(`preview does not expose the proof capture hook; refusing to capture a stale or wrong build: ${target}`);
  }
  await page.waitForTimeout(POST_ENTRY_SETTLE_MS);
}

async function gitInfo(root) {
  try {
    const branch = await execFileAsync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" });
    const sha = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
    const status = await execFileAsync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    return {
      branch: branch.stdout.trim() || "unknown",
      sha: sha.stdout.trim() || "unknown",
      dirty: status.stdout.trim().length > 0,
    };
  } catch {
    return { branch: "unknown", sha: "unknown", dirty: true };
  }
}

function selectedFramesFor(sequence, captureId, frameMode) {
  if (frameMode === "all") return sequence.frames;
  return sequence.frames.filter((frame) => isRouteProofKeyFrame(captureId, sequence.plan.id, frame.index));
}

function lineAssociationFailure(frame) {
  const distanceMeters = frame.pedestrianLine?.distanceMeters ?? frame.nearestLineDistanceMeters;
  if (distanceMeters === null || distanceMeters === undefined) return true;
  if (frame.classification?.kind === "intentional-open-space-origin") {
    return distanceMeters > (frame.classification.maxNearestLineDistanceMeters ?? 30);
  }
  return distanceMeters > 5;
}

function frameFailureReasons(frame, state, hidden, pixels, consoleDelta, pageDelta) {
  const reasons = [];
  if (frame.collisionViolation) reasons.push("collision-violation");
  const lineCandidate = {
    pedestrianLine: { distanceMeters: frame.nearestLineDistanceMeters },
    classification: frame.classification,
  };
  if (lineAssociationFailure(lineCandidate)) reasons.push("pedestrian-line-association");
  const expectedHidden = hidden === true;
  if ((state.proofCapture?.proofHideLocalAvatar ?? null) !== expectedHidden) reasons.push("incorrect-proof-hide-local-avatar-state");
  if ((state.proofCapture?.localAvatarGroupVisible ?? null) === expectedHidden) reasons.push("incorrect-local-avatar-visibility");
  if (hidden && (!state.renderer || state.renderer.calls < 1 || state.renderer.triangles < 1)) reasons.push("renderer-sanity");
  if (pixels.width !== VIEWPORT.width || pixels.height !== VIEWPORT.height) reasons.push("fixed-viewport-mismatch");
  if ((pixels.fullFrameNearBlackShare ?? 0) > ROUTE_PROOF_COMPOSITION_THRESHOLDS.fullFrameNearBlackShare) reasons.push("composition-near-black");
  if ((pixels.lowerForegroundLowVarianceDarkCellShare ?? 0) > ROUTE_PROOF_COMPOSITION_THRESHOLDS.lowerForegroundLowVarianceDarkCellShare) reasons.push("composition-blank-or-occluded-foreground");
  if (consoleDelta.length > 0) reasons.push("console-error");
  if (pageDelta.length > 0) reasons.push("page-error");
  return reasons;
}

function classifyEvidence(mode, ok, gpuProvenanceProblems, execution) {
  if (mode === "focused") return "focused-diagnostic-not-route-gate";
  if (gpuProvenanceProblems.length > 0) return "invalid-gpu-provenance-diagnostic";
  if (execution?.managedProductionPreview !== true) return "attached-preview-diagnostic-not-build-freshness-evidence";
  if (execution?.git?.dirty === true) return "development-diagnostic-dirty-checkout";
  return ok ? "production-preview-real-gpu-route-proof" : "failed-production-preview-route-proof";
}

function resultMarkdown(summary) {
  const gpu = summary.provenance.browser.webgl;
  return [
    "# Route sequence proof result",
    "",
    `- Result: ${summary.ok ? "PASS" : "FAIL"}`,
    `- Evidence class: ${summary.evidenceClass}`,
    `- Mode: ${summary.mode}`,
    `- URL: ${summary.url}`,
    `- Generated at: ${summary.generatedAt}`,
    `- Git: ${summary.provenance.git.sha} (${summary.provenance.git.branch}; dirty=${summary.provenance.git.dirty})`,
    `- Browser: Chromium ${summary.provenance.browser.version}; backend=${gpu.backend}; renderer=${gpu.renderer ?? "unavailable"}; softwareRenderer=${gpu.softwareRenderer}`,
    `- Frames: ${summary.totals.hiddenFrames} hidden plus ${summary.totals.normalControlFrames} normal-control frames`,
    `- Runner wall clock: ${summary.proofCost.wallClockMs} ms`,
    `- Artifact retention: ${summary.captureScope.artifactRetention}; canonical frames=${summary.artifactManifest.totals.canonicalFrames}; raw frames=${summary.artifactManifest.totals.rawFrames}`,
    `- Console errors: ${summary.totals.consoleErrors}; page errors: ${summary.totals.pageErrors}`,
    `- Collision failure frames: ${summary.totals.collisionViolationFrames}; line failure frames: ${summary.totals.lineAssociationFailureFrames}`,
    `- Composition failure frames: near-black=${summary.totals.compositionNearBlackFailureFrames}; blank/occluded-foreground=${summary.totals.compositionBlankOccludedFailureFrames} (thresholds: full-frame luminance<12 share>${ROUTE_PROOF_COMPOSITION_THRESHOLDS.fullFrameNearBlackShare}, low-variance dark-cell share>${ROUTE_PROOF_COMPOSITION_THRESHOLDS.lowerForegroundLowVarianceDarkCellShare})`,
    "",
    "Contact sheets and continuity crops are derivative review aids only, not gate evidence. Pixel metrics and SHA-256 hashes are computed from the original lossless PNG capture before compression or retention decisions.",
    "",
  ].join("\n");
}

export async function runRouteSequenceProof(inputOptions) {
  const options = {
    mode: "integration",
    gpuBackend: "d3d11",
    sequences: null,
    frames: "all",
    withControl: false,
    artifactRetention: "canonical",
    rawOutDir: null,
    parallelism: 1,
    execution: null,
    command: null,
    ...inputOptions,
  };
  if (!options.url || !options.outDir) throw new Error("url and outDir are required");
  if (options.parallelism !== 1) throw new Error("parallelism greater than 1 is not enabled; use --parallelism=1");
  if ((options.mode === "integration" || options.mode === "release") && options.sequences !== null) {
    throw new Error("integration/release route proof cannot thin or reorder registered sequences; --sequences is focused-diagnostic-only");
  }
  if ((options.mode === "integration" || options.mode === "release") && options.frames !== "all") {
    throw new Error("integration/release route proof must capture every registered frame; --frames=key is focused-diagnostic-only");
  }

  const outDir = path.resolve(options.outDir);
  const rawOutDir = options.rawOutDir ? path.resolve(options.rawOutDir) : null;
  if (rawOutDir === outDir) throw new Error("raw artifact output directory must be separate from the canonical artifact output directory");
  const proofStartedAt = Date.now();
  const phaseTotalsMs = {};
  for (const [label, directory] of [["artifact output directory", outDir], ["raw artifact output directory", rawOutDir]]) {
    if (!directory) continue;
    try {
      const entries = await readdir(directory);
      if (entries.length > 0) throw new Error(`${label} must be missing or empty to prevent stale evidence contamination: ${directory}`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await mkdir(directory, { recursive: true });
  }

  const planningStarted = Date.now();
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  let plannedSequences;
  try {
    plannedSequences = createRouteSequenceDefinitions(world).map((definition) => {
      const plan = planRouteSequence(world, definition);
      return { definition, plan, frames: groundRouteSequenceFrames(world, collision, plan.frames) };
    });
  } finally {
    collision.dispose();
  }
  addPhase(phaseTotalsMs, "worldLoadAndCollisionPlanning", Date.now() - planningStarted);

  const registrySequenceIds = plannedSequences.map((sequence) => sequence.plan.id);
  if (options.sequences) {
    const unknown = options.sequences.filter((id) => !registrySequenceIds.includes(id));
    if (unknown.length > 0) throw new Error(`unknown route sequence id(s): ${unknown.join(", ")}`);
  }
  let hiddenSequences = options.sequences
    ? plannedSequences.filter((sequence) => options.sequences.includes(sequence.plan.id))
    : plannedSequences;
  const controlSequence = plannedSequences.find((sequence) => sequence.plan.proofRole === "control") ?? null;
  const includeNormalControl = options.mode !== "focused" || options.withControl;
  if (options.mode === "focused" && options.withControl && controlSequence && !hiddenSequences.includes(controlSequence)) {
    hiddenSequences = [...hiddenSequences, controlSequence];
  }
  const normalSequences = includeNormalControl && controlSequence ? [controlSequence] : [];

  const execution = options.execution ?? {
    managedProductionPreview: false,
    attachMode: "attached-preview",
    build: null,
    preview: null,
    git: null,
  };
  const git = execution.git ?? await gitInfo(process.cwd());
  execution.git = git;

  const frameArtifacts = [];
  const derivativeArtifacts = [];
  const reviewSheetGroups = new Map();
  const launchSettings = chromiumLaunchSettings({ headless: true, gpuBackend: options.gpuBackend });
  let browser = null;
  let browserProvenance = null;
  let gpuProvenanceProblems = [];
  let hiddenCapture = null;
  let normalCapture = null;

  async function captureMode(captureId, hidden, captureSequences) {
    const setupStarted = Date.now();
    const page = await browser.newPage({ viewport: { width: VIEWPORT.width, height: VIEWPORT.height }, deviceScaleFactor: VIEWPORT.deviceScaleFactor });
    const analysisPage = await browser.newPage();
    await analysisPage.goto("about:blank");
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await installSettings(page, world.landmarks.map((landmark) => landmark.id));
    addPhase(phaseTotalsMs, "pageSetup", Date.now() - setupStarted);

    const target = proofUrl(options.url, hidden);
    const entryStarted = Date.now();
    await enter(page, target);
    addPhase(phaseTotalsMs, "applicationEntry", Date.now() - entryStarted);

    const sequenceResults = [];
    for (const [sequenceIndex, sequence] of captureSequences.entries()) {
      const frames = [];
      const captureFrames = selectedFramesFor(sequence, captureId, options.frames);
      for (const frame of captureFrames) {
        const consoleStart = consoleErrors.length;
        const pageStart = pageErrors.length;
        const frameStarted = Date.now();

        const teleportStarted = Date.now();
        await page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), {
          x: frame.x, z: frame.z, yaw: frame.yaw, groundY: frame.groundY,
        });
        const teleportEvaluateMs = Date.now() - teleportStarted;
        addPhase(phaseTotalsMs, "teleportEvaluate", teleportEvaluateMs);

        const settleStarted = Date.now();
        await page.waitForTimeout(FRAME_SETTLE_MS);
        const settleMs = Date.now() - settleStarted;
        addPhase(phaseTotalsMs, "settle", settleMs);

        const screenshotStarted = Date.now();
        const shot = await page.screenshot({ timeout: 60000 });
        const screenshotMs = Date.now() - screenshotStarted;
        addPhase(phaseTotalsMs, "screenshot", screenshotMs);

        const pixelsStarted = Date.now();
        const analysis = await analyzeRouteProofScreenshot(analysisPage, shot, {
          includeReviewTile: true,
          includeContinuityCrop: options.artifactRetention === "canonical-plus-review",
        });
        const pixelMetricsMs = Date.now() - pixelsStarted;
        addPhase(phaseTotalsMs, "pixelMetrics", pixelMetricsMs);

        const stateStarted = Date.now();
        const state = await page.evaluate(() => ({
          player: window.__UVA_PERF__?.getPlayer?.() ?? null,
          renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
          quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
          proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
        }));
        const stateEvaluateMs = Date.now() - stateStarted;
        addPhase(phaseTotalsMs, "stateEvaluate", stateEvaluateMs);

        const consoleDelta = consoleErrors.slice(consoleStart);
        const pageDelta = pageErrors.slice(pageStart);
        const {
          reviewTileJpegBase64,
          continuityCropWebpBase64,
          continuityCropMimeType,
          ...pixels
        } = analysis;
        const failureReasons = frameFailureReasons(frame, state, hidden, pixels, consoleDelta, pageDelta);
        const failed = failureReasons.length > 0;
        const decision = decideRouteProofFrameRetention({
          captureId,
          sequenceId: sequence.plan.id,
          frameIndex: frame.index,
          failed,
          artifactRetention: options.artifactRetention,
          rawOutDir,
        });
        const frameHash = sha256Hex(shot);
        const writeResult = await writeRouteProofFrameArtifacts({
          outDir,
          rawOutDir,
          captureId,
          sequenceId: sequence.plan.id,
          frameIndex: frame.index,
          decision,
          buffer: shot,
        });
        addPhase(phaseTotalsMs, "canonicalFrameWrite", writeResult.writeTimingMs.canonical);
        addPhase(phaseTotalsMs, "rawFrameWrite", writeResult.writeTimingMs.raw);

        const derivativeStarted = Date.now();
        if (!reviewTileJpegBase64) throw new Error(`failed to derive review tile for ${captureId}/${sequence.plan.id}/${frame.index + 1}`);
        const groupKey = routeProofCaptureKey(captureId, sequence.plan.id);
        if (!reviewSheetGroups.has(groupKey)) reviewSheetGroups.set(groupKey, { captureId, sequenceId: sequence.plan.id, tiles: [] });
        reviewSheetGroups.get(groupKey).tiles.push({
          label: `${String(frame.index + 1).padStart(2, "0")} · index ${frame.index} · ${Math.round(frame.pathFraction * 100)}% path`,
          jpegBase64: reviewTileJpegBase64,
          frameRef: `${captureId}/${sequence.plan.id}/${frame.index}`,
        });
        if (continuityCropWebpBase64) {
          const cropBuffer = Buffer.from(continuityCropWebpBase64, "base64");
          const extension = continuityCropMimeType === "image/webp" ? "webp" : "png";
          const cropPath = path.join(outDir, "review", "continuity-crops", captureId, sequence.plan.id, `${String(frame.index + 1).padStart(2, "0")}-continuity-crop.${extension}`);
          await mkdir(path.dirname(cropPath), { recursive: true });
          await writeFile(cropPath, cropBuffer);
          derivativeArtifacts.push({
            kind: "continuity-crop",
            derivativeNotGateEvidence: true,
            captureId,
            sequenceId: sequence.plan.id,
            frameIndex: frame.index,
            path: relativeArtifactPath(outDir, cropPath),
            bytes: cropBuffer.length,
            sha256: sha256Hex(cropBuffer),
            mimeType: continuityCropMimeType,
            sourceFrameSha256: frameHash,
            cropDefinition: "x=0.1..0.9 width, y=0.28..1 height; encoded from the exact lossless capture after measurement",
          });
        }
        const reviewDerivativeMs = Date.now() - derivativeStarted;
        addPhase(phaseTotalsMs, "reviewDerivativeCapture", reviewDerivativeMs);

        const horizontalError = state.player ? Math.hypot(state.player.x - frame.x, state.player.z - frame.z) : null;
        const groundError = state.player ? Math.abs(state.player.y - frame.groundY) : null;
        const yawError = state.player ? Math.abs(Math.atan2(Math.sin(state.player.yaw - frame.yaw), Math.cos(state.player.yaw - frame.yaw))) * 180 / Math.PI : null;
        const totalMs = Date.now() - frameStarted;
        const accountedFrameMs = teleportEvaluateMs + settleMs + screenshotMs + pixelMetricsMs + stateEvaluateMs + writeResult.writeTimingMs.total + reviewDerivativeMs;
        console.error(`${captureId}/${sequence.plan.id}/${frame.index + 1}: ${totalMs}ms`);
        const artifact = {
          captureId,
          sequenceId: sequence.plan.id,
          frameIndex: frame.index,
          orderedFrameNumber: frame.index + 1,
          keyFrame: decision.keyFrame,
          failure: failed,
          failureReasons,
          retentionClass: decision.retentionClass,
          canonicalPath: writeResult.canonicalPath,
          rawPath: writeResult.rawPath,
          omissionReason: decision.omissionReason,
          sha256: frameHash,
          bytes: shot.length,
          width: pixels.width,
          height: pixels.height,
        };
        frameArtifacts.push(artifact);
        frames.push({
          order: {
            sequenceIndex,
            frameIndex: frame.index,
            orderedFrameNumber: frame.index + 1,
            cumulativeDistanceMeters: frame.cumulativeDistanceMeters,
            distanceFromPreviousMeters: frame.distanceFromPreviousMeters,
            pathFraction: frame.pathFraction,
          },
          pose: { x: frame.x, z: frame.z, yaw: frame.yaw, targetX: frame.targetX, targetZ: frame.targetZ, groundY: frame.groundY },
          pedestrianLine: { id: frame.nearestLineId, feature: frame.nearestLineFeature, distanceMeters: frame.nearestLineDistanceMeters },
          classification: frame.classification,
          validity: {
            terrainY: frame.terrainY,
            terrainToGroundDeltaMeters: frame.terrainToGroundDeltaMeters,
            collisionCircleHitIds: frame.collisionCircleHitIds,
            collisionCapsuleHitIds: frame.collisionCapsuleHitIds,
            collisionViolation: frame.collisionViolation,
            playerHorizontalErrorMeters: horizontalError === null ? null : round(horizontalError),
            playerGroundErrorMeters: groundError === null ? null : round(groundError),
            playerYawErrorDegrees: yawError === null ? null : round(yawError, 3),
          },
          screenshot: {
            path: writeResult.canonicalPath ?? writeResult.rawPath,
            canonicalPath: writeResult.canonicalPath,
            rawPath: writeResult.rawPath,
            omissionReason: decision.omissionReason,
            bytes: shot.length,
            sha256: frameHash,
            width: pixels.width,
            height: pixels.height,
            retentionClass: decision.retentionClass,
            keyFrame: decision.keyFrame,
          },
          failure: failed,
          failureReasons,
          captureTimingMs: {
            total: totalMs,
            teleportEvaluate: teleportEvaluateMs,
            settle: settleMs,
            screenshot: screenshotMs,
            pixelMetrics: pixelMetricsMs,
            stateEvaluate: stateEvaluateMs,
            canonicalWrite: writeResult.writeTimingMs.canonical,
            rawWrite: writeResult.writeTimingMs.raw,
            reviewDerivative: reviewDerivativeMs,
            other: round(Math.max(0, totalMs - accountedFrameMs), 1),
          },
          pixels,
          player: state.player,
          renderer: state.renderer,
          quality: state.quality,
          proofCapture: state.proofCapture,
          errors: {
            console: { count: consoleDelta.length, messages: consoleDelta },
            page: { count: pageDelta.length, messages: pageDelta },
          },
        });
      }
      sequenceResults.push({
        id: sequence.plan.id,
        label: sequence.plan.label,
        proofRole: sequence.plan.proofRole,
        ordered: true,
        origin: sequence.plan.origin,
        destination: sequence.plan.destination,
        connectivity: sequence.plan.connectivity,
        path: sequence.plan.path,
        sampling: sequence.plan.sampling,
        plannedFrameCount: sequence.frames.length,
        frameCount: frames.length,
        frames,
      });
    }

    const closeStarted = Date.now();
    await analysisPage.close();
    await page.close();
    addPhase(phaseTotalsMs, "pageClose", Date.now() - closeStarted);
    return { mode: captureId, hidden, url: target, sequences: sequenceResults, consoleErrors, pageErrors };
  }

  try {
    const browserLaunchStarted = Date.now();
    browser = await chromium.launch(playwrightLaunchOptions(launchSettings));
    addPhase(phaseTotalsMs, "browserLaunch", Date.now() - browserLaunchStarted);

    const provenanceStarted = Date.now();
    const provenancePage = await browser.newPage();
    await provenancePage.goto("about:blank");
    browserProvenance = await readBrowserProofProvenance(browser, provenancePage, launchSettings);
    await provenancePage.close();
    addPhase(phaseTotalsMs, "browserProvenance", Date.now() - provenanceStarted);

    const gpuEvidenceRequired = options.mode !== "focused" || options.gpuBackend === "d3d11";
    if (gpuEvidenceRequired) {
      gpuProvenanceProblems = validateGpuProvenance(browserProvenance.webgl, {
        requiredBackend: options.gpuBackend === "d3d11" ? "d3d11" : null,
      });
    }
    if ((options.mode === "integration" || options.mode === "release") && gpuProvenanceProblems.length > 0) {
      throw new Error(`integration/release route proof requires validated non-software GPU provenance: ${gpuProvenanceProblems.join("; ")}`);
    }

    hiddenCapture = await captureMode("proof-hidden", true, hiddenSequences);
    if (includeNormalControl) normalCapture = await captureMode("normal-control", false, normalSequences);

    const sheetGroups = [...reviewSheetGroups.values()];
    const contactSheets = await writeRouteProofContactSheets(browser, sheetGroups, outDir);
    derivativeArtifacts.push(...contactSheets.derivatives);
    addPhase(phaseTotalsMs, "contactSheetGeneration", contactSheets.elapsedMs);
  } finally {
    if (browser) {
      const closeStarted = Date.now();
      await browser.close();
      addPhase(phaseTotalsMs, "browserClose", Date.now() - closeStarted);
    }
  }

  const evidenceStarted = Date.now();
  const hiddenFrames = hiddenCapture.sequences.flatMap((sequence) => sequence.frames);
  const normalFrames = normalCapture?.sequences.flatMap((sequence) => sequence.frames) ?? [];
  const controlFrames = (capture) => capture?.sequences.find((sequence) => sequence.proofRole === "control")?.frames ?? [];
  const metric = (frames, key, reduce) => reduce(frames.map((frame) => frame.pixels?.[key] ?? 0));
  const hiddenControl = controlFrames(hiddenCapture);
  const normalControl = controlFrames(normalCapture);
  const controlRequired = options.mode !== "focused" || options.withControl;
  let avatarEvidence;
  if (hiddenControl.length > 0 && normalControl.length > 0) {
    const normalMax = metric(normalControl, "lowerForegroundOrangeShare", max);
    const hiddenMax = metric(hiddenControl, "lowerForegroundOrangeShare", max);
    avatarEvidence = {
      status: "captured",
      metric: "lowerForegroundOrangeShare",
      normalControl: {
        maxShare: round(normalMax),
        meanShare: round(metric(normalControl, "lowerForegroundOrangeShare", mean)),
        frameShares: normalControl.map((frame) => ({ frameIndex: frame.order.frameIndex, share: frame.pixels.lowerForegroundOrangeShare, screenshot: frame.screenshot.path })),
      },
      proofHiddenControl: {
        maxShare: round(hiddenMax),
        meanShare: round(metric(hiddenControl, "lowerForegroundOrangeShare", mean)),
        frameShares: hiddenControl.map((frame) => ({ frameIndex: frame.order.frameIndex, share: frame.pixels.lowerForegroundOrangeShare, screenshot: frame.screenshot.path })),
      },
      reductionRatio: normalMax <= 0 ? null : round(hiddenMax / normalMax),
      pass: normalMax >= 0.005 && hiddenMax <= normalMax * 0.2,
    };
  } else {
    avatarEvidence = {
      status: controlRequired ? "missing-required-control-capture" : "not-captured-focused-diagnostic-scope",
      metric: "lowerForegroundOrangeShare",
      normalControl: null,
      proofHiddenControl: null,
      reductionRatio: null,
      pass: controlRequired ? false : null,
    };
  }

  const collisionFailures = hiddenFrames.filter((frame) => frame.validity.collisionViolation);
  const lineAssociationFailures = hiddenFrames.filter((frame) => lineAssociationFailure(frame));
  const compositionNearBlackFailures = hiddenFrames.filter((frame) => frame.failureReasons.includes("composition-near-black"));
  const compositionBlankOccludedFailures = hiddenFrames.filter((frame) => frame.failureReasons.includes("composition-blank-or-occluded-foreground"));
  const proofStateFailures = [
    ...hiddenFrames.filter((frame) => frame.proofCapture?.proofHideLocalAvatar !== true || frame.proofCapture?.localAvatarGroupVisible !== false),
    ...normalFrames.filter((frame) => frame.proofCapture?.proofHideLocalAvatar !== false || frame.proofCapture?.localAvatarGroupVisible !== true),
  ];
  const rendererFailures = hiddenFrames.filter((frame) => !frame.renderer || frame.renderer.calls < 1 || frame.renderer.triangles < 1);
  const environmentFailures = [...hiddenFrames, ...normalFrames].filter((frame) => frame.pixels.width !== VIEWPORT.width || frame.pixels.height !== VIEWPORT.height);
  const totals = {
    sequences: hiddenCapture.sequences.length,
    hiddenFrames: hiddenFrames.length,
    normalControlFrames: normalFrames.length,
    consoleErrors: hiddenCapture.consoleErrors.length + (normalCapture?.consoleErrors.length ?? 0),
    pageErrors: hiddenCapture.pageErrors.length + (normalCapture?.pageErrors.length ?? 0),
    collisionViolationFrames: collisionFailures.length,
    lineAssociationFailureFrames: lineAssociationFailures.length,
    compositionNearBlackFailureFrames: compositionNearBlackFailures.length,
    compositionBlankOccludedFailureFrames: compositionBlankOccludedFailures.length,
    incorrectProofStateFrames: proofStateFailures.length,
    rendererFailureFrames: rendererFailures.length,
    environmentFailureFrames: environmentFailures.length,
    failureFrames: frameArtifacts.filter((frame) => frame.failure).length,
  };

  const sequenceMatches = (capture, planned, captureId) => capture != null
    && capture.sequences.length === planned.length
    && capture.sequences.every((sequence, sequenceIndex) => sequence.id === planned[sequenceIndex]?.plan.id
      && sequence.frames.length === selectedFramesFor(planned[sequenceIndex], captureId, options.frames).length
      && sequence.frames.every((frame, index) => frame.order.frameIndex === selectedFramesFor(planned[sequenceIndex], captureId, options.frames)[index]?.index));
  const hiddenSequenceShapePass = sequenceMatches(hiddenCapture, hiddenSequences, "proof-hidden");
  const normalSequenceShapePass = !includeNormalControl || sequenceMatches(normalCapture, normalSequences, "normal-control");
  const completeRouteCoverage = options.mode !== "focused"
    && hiddenSequences.length === ROUTE_SEQUENCE_EXPECTED_COUNT
    && hiddenCapture.sequences.length === ROUTE_SEQUENCE_EXPECTED_COUNT
    && hiddenCapture.sequences.every((sequence, sequenceIndex) => sequence.id === registrySequenceIds[sequenceIndex]
      && sequence.frames.length === hiddenSequences[sequenceIndex].frames.length)
    && normalFrames.length === (controlSequence?.frames.length ?? 0);
  const sequenceShapePass = hiddenSequenceShapePass && normalSequenceShapePass;

  const generatedAt = new Date().toISOString();
  const manifest = createRouteProofArtifactManifest({
    generatedAt,
    artifactRetention: options.artifactRetention,
    rawOutDir,
    frames: frameArtifacts,
    derivatives: derivativeArtifacts,
  });
  const manifestProblems = validateRouteProofArtifactManifest(manifest);

  const captureTimings = [...hiddenFrames, ...normalFrames].map((frame) => frame.captureTimingMs.total);
  const screenshotBytes = [...hiddenFrames, ...normalFrames].reduce((sum, frame) => sum + frame.screenshot.bytes, 0);
  addPhase(phaseTotalsMs, "postCaptureEvidenceComputation", Date.now() - evidenceStarted);
  const wallClockMs = Date.now() - proofStartedAt;
  const accountedPhaseMs = round(Object.values(phaseTotalsMs).reduce((sum, value) => sum + value, 0), 1);
  const uninstrumentedMs = round(Math.max(0, wallClockMs - accountedPhaseMs), 1);
  const proofCost = {
    wallClockMs,
    hiddenFrames: hiddenFrames.length,
    normalControlFrames: normalFrames.length,
    screenshotCount: hiddenFrames.length + normalFrames.length,
    screenshotBytes,
    canonicalFrameBytes: frameArtifacts.reduce((sum, frame) => sum + (frame.canonicalPath ? frame.bytes : 0), 0),
    rawFrameBytes: frameArtifacts.reduce((sum, frame) => sum + (frame.rawPath ? frame.bytes : 0), 0),
    meanFrameCaptureMs: round(mean(captureTimings), 1),
    maxFrameCaptureMs: max(captureTimings),
    phaseTotalsMs,
    phaseAccounting: {
      accountedPhaseMs,
      uninstrumentedMs,
      uninstrumentedSharePercent: wallClockMs > 0 ? round((uninstrumentedMs / wallClockMs) * 100, 2) : 0,
      policy: "uninstrumented time is explicit residual overhead; final JSON/markdown serialization is outside wallClockMs as in schema v1, while frame canonical/raw writes and contact-sheet generation are instrumented",
    },
    settlePolicyMs: FRAME_SETTLE_MS,
  };

  const machineGatePass = sequenceShapePass
    && totals.consoleErrors === 0
    && totals.pageErrors === 0
    && totals.collisionViolationFrames === 0
    && totals.lineAssociationFailureFrames === 0
    && totals.compositionNearBlackFailureFrames === 0
    && totals.compositionBlankOccludedFailureFrames === 0
    && totals.incorrectProofStateFrames === 0
    && totals.rendererFailureFrames === 0
    && totals.environmentFailureFrames === 0
    && (controlRequired ? avatarEvidence.pass === true : true)
    && gpuProvenanceProblems.length === 0
    && manifestProblems.length === 0;
  const ok = machineGatePass && (options.mode === "focused" || completeRouteCoverage);
  const evidenceClass = classifyEvidence(options.mode, ok, gpuProvenanceProblems, execution);

  const summary = {
    schemaVersion: ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
    generatedAt,
    url: options.url,
    mode: options.mode,
    ok,
    evidenceClass,
    captureScope: {
      completeRouteCoverage,
      diagnostic: options.mode === "focused" || execution.managedProductionPreview !== true,
      sequences: hiddenSequences.map((sequence) => sequence.plan.id),
      framesOption: options.frames,
      withControl: options.withControl,
      artifactRetention: options.artifactRetention,
      rawOutDir,
      parallelism: options.parallelism,
    },
    command: options.command,
    environment: {
      viewport: VIEWPORT,
      qualityPreference: "high",
      season: "autumn",
      timeOfDay: "day",
      firstPerson: true,
      proofQueryParameter: UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
    },
    provenance: {
      managedProductionPreview: execution.managedProductionPreview === true,
      attachMode: execution.attachMode ?? "attached-preview",
      build: execution.build ?? null,
      preview: execution.preview ?? null,
      git,
      browser: browserProvenance,
      gpuProvenanceProblems,
    },
    mechanism: {
      proofOption: "GameEngineOptions.proofHideLocalAvatar",
      queryParameter: UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
      scope: "hides only the local avatar Three.js group for explicit proof embeds; spawn, movement, collision, networking, remote avatars, NPCs, and normal mode are unchanged",
      discoveryCelebrationControl: "proof-only v5 save pre-seeds every world landmark id as already discovered solely to keep first-discovery confetti/toast particles out of route-composition evidence; progression gameplay is otherwise unchanged",
      preseededLandmarkCount: world.landmarks.length,
    },
    totals,
    sequenceShapePass,
    proofCost,
    avatarEvidence,
    artifactManifest: {
      path: "artifact-manifest.json",
      validationProblems: manifestProblems,
      totals: manifest.totals,
    },
    composition: {
      thresholds: ROUTE_PROOF_COMPOSITION_THRESHOLDS,
      nearBlackFailureFrames: compositionNearBlackFailures.map((frame) => frame.order.frameIndex),
      blankOccludedFailureFrames: compositionBlankOccludedFailures.map((frame) => frame.order.frameIndex),
    },
    failures: { collisionFailures, lineAssociationFailures, proofStateFailures, rendererFailures, environmentFailures },
    captures: normalCapture ? [hiddenCapture, normalCapture] : [hiddenCapture],
  };

  const exceptions = {
    schemaVersion: ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
    generatedAt,
    url: options.url,
    mode: options.mode,
    ok,
    evidenceClass,
    totals,
    proofCost,
    avatarEvidence,
    gpuProvenanceProblems,
    artifactManifestValidationProblems: manifestProblems,
    consoleErrors: [...hiddenCapture.consoleErrors, ...(normalCapture?.consoleErrors ?? [])],
    pageErrors: [...hiddenCapture.pageErrors, ...(normalCapture?.pageErrors ?? [])],
  };

  const artifactWriteStarted = Date.now();
  await writeFile(path.join(outDir, "route-sequence-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  await writeFile(path.join(outDir, "route-sequence-exceptions.json"), `${JSON.stringify(exceptions, null, 2)}\n`);
  await writeFile(path.join(outDir, "artifact-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(path.join(outDir, "result.md"), resultMarkdown(summary));
  const artifactWriteMs = Date.now() - artifactWriteStarted;

  return { summary, exceptions, manifest, outDir, artifactWriteMs };
}

async function main() {
  let options;
  try {
    options = parseRouteProofArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(routeProofUsage());
    return;
  }
  try {
    const result = await runRouteSequenceProof({
      ...options,
      command: `npx tsx scripts/proof-route-sequence.mjs ${process.argv.slice(2).join(" ")}`.trim(),
    });
    process.stdout.write(`${JSON.stringify({
      ok: result.summary.ok,
      evidenceClass: result.summary.evidenceClass,
      totals: result.summary.totals,
      proofCost: result.summary.proofCost,
      avatarEvidence: result.summary.avatarEvidence,
      artifactManifest: result.summary.artifactManifest,
      artifactWriteMs: result.artifactWriteMs,
      outDir: result.outDir,
    }, null, 2)}\n`);
    if (!result.summary.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
