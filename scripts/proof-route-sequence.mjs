import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";
import {
  createRouteSequenceDefinitions,
  groundRouteSequenceFrames,
  planRouteSequence,
  ROUTE_SEQUENCE_EXPECTED_COUNT,
  ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
} from "./lib/route-sequence-proof.ts";

const [url, outDir] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-route-sequence.mjs <url> <out-dir>");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const plannedSequences = createRouteSequenceDefinitions(world).map((definition) => {
  const plan = planRouteSequence(world, definition);
  return { definition, plan, frames: groundRouteSequenceFrames(world, collision, plan.frames) };
});
collision.dispose();

const round = (value, digits = 5) => Number(value.toFixed(digits));
const rel = (root, file) => path.relative(root, file).split(path.sep).join("/");
const proofUrl = (hidden) => {
  const next = new URL(url);
  if (hidden) next.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  else next.searchParams.delete(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM);
  return next.toString();
};

async function pixelMetrics(page, screenshot) {
  return page.evaluate(async (pngBase64) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const measure = (x0f, y0f, x1f, y1f) => {
      const x0 = Math.floor(image.width * x0f), x1 = Math.ceil(image.width * x1f);
      const y0 = Math.floor(image.height * y0f), y1 = Math.ceil(image.height * y1f);
      const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let orange = 0, samples = 0;
      for (let index = 0; index < data.length; index += 4) {
        const r = (data[index] ?? 0) / 255, g = (data[index + 1] ?? 0) / 255, b = (data[index + 2] ?? 0) / 255;
        if (r > 0.65 && g > 0.2 && g < 0.62 && b < 0.12 && r > g * 1.45) orange += 1;
        samples += 1;
      }
      return { orangePixels: orange, sampleCount: samples, share: samples ? orange / samples : 0 };
    };
    const lower = measure(0, 0.55, 1, 1);
    const corridor = measure(0.28, 0.45, 0.72, 0.98);
    const r5 = (value) => Number(value.toFixed(5));
    return {
      width: image.width,
      height: image.height,
      lowerForegroundOrangeShare: r5(lower.share),
      lowerForegroundOrangePixels: lower.orangePixels,
      avatarCorridorOrangeShare: r5(corridor.share),
      avatarCorridorOrangePixels: corridor.orangePixels,
      metricDefinition: "vivid UVA-orange pixel share; lower foreground y 0.55..1 and corridor x 0.28..0.72,y 0.45..0.98",
    };
  }, screenshot.toString("base64"));
}

async function installSettings(page) {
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
}

async function enter(page, target) {
  await page.goto(target, { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: /enter the grounds/i }).first();
  await button.waitFor({ state: "visible", timeout: 90000 });
  await button.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  const hasProofCaptureState = await page.evaluate(() => typeof window.__UVA_PERF__?.getProofCaptureState === "function");
  if (!hasProofCaptureState) {
    throw new Error(`preview does not expose the proof capture hook; refusing to capture a stale or wrong build: ${target}`);
  }
  await page.waitForTimeout(1600);
}

async function captureMode(browser, mode, hidden, sequences) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const analysisPage = await browser.newPage();
  await analysisPage.goto("about:blank");
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await installSettings(page);
  const target = proofUrl(hidden);
  await enter(page, target);
  const sequenceResults = [];
  for (const [sequenceIndex, sequence] of sequences.entries()) {
    const frames = [];
    for (const frame of sequence.frames) {
      const consoleStart = consoleErrors.length;
      const pageStart = pageErrors.length;
      const started = Date.now();
      await page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), {
        x: frame.x, z: frame.z, yaw: frame.yaw, groundY: frame.groundY,
      });
      await page.waitForTimeout(700);
      const file = path.join(outDir, mode, sequence.plan.id, `${String(frame.index + 1).padStart(2, "0")}-frame.png`);
      await mkdir(path.dirname(file), { recursive: true });
      const shot = await page.screenshot({ path: file, timeout: 60000 });
      const shotStat = await stat(file);
      const pixels = await pixelMetrics(analysisPage, shot);
      const state = await page.evaluate(() => ({
        player: window.__UVA_PERF__?.getPlayer?.() ?? null,
        renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
        quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
        proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      }));
      const elapsed = Date.now() - started;
      console.error(`${mode}/${sequence.plan.id}/${frame.index + 1}: ${elapsed}ms`);
      const horizontalError = state.player ? Math.hypot(state.player.x - frame.x, state.player.z - frame.z) : null;
      const groundError = state.player ? Math.abs(state.player.y - frame.groundY) : null;
      const yawError = state.player ? Math.abs(Math.atan2(Math.sin(state.player.yaw - frame.yaw), Math.cos(state.player.yaw - frame.yaw))) * 180 / Math.PI : null;
      const consoleDelta = consoleErrors.slice(consoleStart);
      const pageDelta = pageErrors.slice(pageStart);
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
        screenshot: { path: rel(outDir, file), bytes: shotStat.size },
        captureTimingMs: { total: elapsed },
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
      frameCount: frames.length,
      frames,
    });
  }
  await analysisPage.close();
  await page.close();
  return { mode, hidden, url: target, sequences: sequenceResults, consoleErrors, pageErrors };
}

await mkdir(outDir, { recursive: true });
const proofStartedAt = Date.now();
const browser = await chromium.launch({ headless: true });
let hiddenCapture;
let normalCapture;
try {
  hiddenCapture = await captureMode(browser, "proof-hidden", true, plannedSequences);
  normalCapture = await captureMode(browser, "normal-control", false, plannedSequences.filter((sequence) => sequence.plan.proofRole === "control"));
} finally {
  await browser.close();
}

const hiddenFrames = hiddenCapture.sequences.flatMap((sequence) => sequence.frames);
const normalFrames = normalCapture.sequences.flatMap((sequence) => sequence.frames);
const controlFrames = (capture) => capture.sequences.find((sequence) => sequence.proofRole === "control")?.frames ?? [];
const metric = (frames, key, reduce) => reduce(frames.map((frame) => frame.pixels?.[key] ?? 0));
const max = (values) => Math.max(0, ...values);
const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const hiddenControl = controlFrames(hiddenCapture);
const normalControl = controlFrames(normalCapture);
const normalMax = metric(normalControl, "lowerForegroundOrangeShare", max);
const hiddenMax = metric(hiddenControl, "lowerForegroundOrangeShare", max);
const evidence = {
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
const collisionFailures = hiddenFrames.filter((frame) => frame.validity.collisionViolation);
const lineAssociationFailures = hiddenFrames.filter((frame) => {
  const distanceMeters = frame.pedestrianLine.distanceMeters;
  if (distanceMeters === null || distanceMeters === undefined) return true;
  if (frame.classification?.kind === "intentional-open-space-origin") {
    return distanceMeters > (frame.classification.maxNearestLineDistanceMeters ?? 30);
  }
  return distanceMeters > 5;
});
const proofStateFailures = [
  ...hiddenFrames.filter((frame) => frame.proofCapture?.proofHideLocalAvatar !== true || frame.proofCapture?.localAvatarGroupVisible !== false),
  ...normalFrames.filter((frame) => frame.proofCapture?.proofHideLocalAvatar !== false || frame.proofCapture?.localAvatarGroupVisible !== true),
];
const rendererFailures = hiddenFrames.filter((frame) => !frame.renderer || frame.renderer.calls < 1 || frame.renderer.triangles < 1);
const totals = {
  sequences: hiddenCapture.sequences.length,
  hiddenFrames: hiddenFrames.length,
  normalControlFrames: normalFrames.length,
  consoleErrors: hiddenCapture.consoleErrors.length + normalCapture.consoleErrors.length,
  pageErrors: hiddenCapture.pageErrors.length + normalCapture.pageErrors.length,
  collisionViolationFrames: collisionFailures.length,
  lineAssociationFailureFrames: lineAssociationFailures.length,
  incorrectProofStateFrames: proofStateFailures.length,
  rendererFailureFrames: rendererFailures.length,
};
const registrySequenceIds = plannedSequences.map((sequence) => sequence.plan.id);
const sequenceShapePass = plannedSequences.length === ROUTE_SEQUENCE_EXPECTED_COUNT
  && hiddenCapture.sequences.length === ROUTE_SEQUENCE_EXPECTED_COUNT
  && hiddenCapture.sequences.every((sequence, sequenceIndex) => sequence.id === registrySequenceIds[sequenceIndex]
    && sequence.frames.length >= 4
    && sequence.frames.every((frame, index) => frame.order.frameIndex === index));
const captureTimings = [...hiddenFrames, ...normalFrames].map((frame) => frame.captureTimingMs.total);
const screenshotBytes = [...hiddenFrames, ...normalFrames].reduce((sum, frame) => sum + frame.screenshot.bytes, 0);
const proofCost = {
  wallClockMs: Date.now() - proofStartedAt,
  hiddenFrames: hiddenFrames.length,
  normalControlFrames: normalFrames.length,
  screenshotCount: hiddenFrames.length + normalFrames.length,
  screenshotBytes,
  meanFrameCaptureMs: round(mean(captureTimings), 1),
  maxFrameCaptureMs: max(captureTimings),
};
const ok = sequenceShapePass && totals.consoleErrors === 0 && totals.pageErrors === 0 && totals.collisionViolationFrames === 0 && totals.lineAssociationFailureFrames === 0 && totals.incorrectProofStateFrames === 0 && totals.rendererFailureFrames === 0 && evidence.pass;
const summary = {
  schemaVersion: ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
  generatedAt: new Date().toISOString(),
  url,
  ok,
  environment: {
    viewport: { width: 1280, height: 800 },
    qualityPreference: "high",
    season: "autumn",
    timeOfDay: "day",
    firstPerson: true,
    proofQueryParameter: UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
  },
  mechanism: {
    proofOption: "GameEngineOptions.proofHideLocalAvatar",
    queryParameter: UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
    scope: "hides only the local avatar Three.js group for explicit proof embeds; spawn, movement, collision, networking, remote avatars, NPCs, and normal mode are unchanged",
  },
  totals,
  sequenceShapePass,
  proofCost,
  avatarEvidence: evidence,
  failures: { collisionFailures, lineAssociationFailures, proofStateFailures, rendererFailures },
  captures: [hiddenCapture, normalCapture],
};
await writeFile(path.join(outDir, "route-sequence-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
const exceptions = {
  schemaVersion: ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
  generatedAt: summary.generatedAt,
  url,
  ok,
  totals,
  proofCost,
  avatarEvidence: evidence,
  consoleErrors: [...hiddenCapture.consoleErrors, ...normalCapture.consoleErrors],
  pageErrors: [...hiddenCapture.pageErrors, ...normalCapture.pageErrors],
};
await writeFile(path.join(outDir, "route-sequence-exceptions.json"), `${JSON.stringify(exceptions, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ ok, totals, proofCost, avatarEvidence: evidence, outDir }, null, 2)}\n`);
if (!ok) process.exitCode = 1;
