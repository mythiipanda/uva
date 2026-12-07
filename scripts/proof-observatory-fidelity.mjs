import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  evaluateObservatoryComposition,
  MCCORMICK_PROOF_CENTER,
  OBSERVATORY_FIXED_PROOF_VIEWS,
} from "./lib/observatory-fidelity-proof.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/observatory-fidelity-proof";
await mkdir(outDir, { recursive: true });

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function terrainAndCollisionEvidence(view) {
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const groundY = collision.raycastDown(view.x, view.z, Math.max(100, terrainY + 30));
  const circleHits = groundY === null ? null : collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
  const capsuleHits = groundY === null ? null : collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
  let localMinimum = terrainY;
  let localMaximum = terrainY;
  for (const dx of [-3, 0, 3]) {
    for (const dz of [-3, 0, 3]) {
      const sample = terrain.sampleHeight(view.x + dx, view.z + dz);
      localMinimum = Math.min(localMinimum, sample);
      localMaximum = Math.max(localMaximum, sample);
    }
  }

  const eyeY = groundY === null ? terrainY + 1.7 : groundY + 1.7;
  let minimumSightlineClearance = Infinity;
  let minimumSightlineClearanceAt = null;
  for (let fraction = 0.15; fraction <= 0.9; fraction += 0.025) {
    const x = view.x + (MCCORMICK_PROOF_CENTER.x - view.x) * fraction;
    const z = view.z + (MCCORMICK_PROOF_CENTER.z - view.z) * fraction;
    const lineY = eyeY + (MCCORMICK_PROOF_CENTER.baseY - eyeY) * fraction;
    const clearance = lineY - terrain.sampleHeight(x, z);
    if (clearance < minimumSightlineClearance) {
      minimumSightlineClearance = clearance;
      minimumSightlineClearanceAt = fraction;
    }
  }

  const roofDelta = groundY === null ? null : groundY - terrainY;
  const relief = localMaximum - localMinimum;
  return {
    terrainY,
    groundY,
    roofDelta,
    circleHits,
    capsuleHits,
    localRelief3m: relief,
    localSlope3m: relief / 6,
    minimumSightlineClearance,
    minimumSightlineClearanceAt,
    outdoorCollisionFree: groundY !== null && Math.abs(roofDelta) <= 0.05 && circleHits === 0 && capsuleHits === 0,
    terrainStable: relief <= 0.6 && relief / 6 <= 0.12,
    baseSightlineAcceptable: minimumSightlineClearance >= -0.12,
  };
}

async function analyzeScreenshotPixels(page, screenshot) {
  const base64 = screenshot.toString("base64");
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

    const sourceWidth = image.width;
    const sourceHeight = image.height;
    const x0 = Math.floor(sourceWidth * 0.22);
    const x1 = Math.ceil(sourceWidth * 0.78);
    const width = x1 - x0;
    const height = sourceHeight;
    const data = context.getImageData(x0, 0, width, height).data;
    let brick = 0;
    let metalDome = 0;
    let subject = 0;
    let lowerMiddleSubject = 0;
    let lowerMiddleSamples = 0;
    let subjectXSum = 0;
    let metalTop = null;
    let brickBottom = null;
    let subjectTop = null;
    let subjectBottom = null;

    for (let y = 0; y < height; y += 1) {
      const inLowerMiddle = y >= height * 0.38 && y <= height * 0.62;
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const chroma = maximum - minimum;
        const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
        // Autumn O-Hill ground is warm brown, so brick needs a strongly red
        // ratio rather than merely warm/hueless brown. The metal test excludes
        // the blue sky by requiring a near-neutral or warm red-blue relationship.
        const isBrick = r > 0.1 && r > g * 1.62 && r > b * 1.75 && luminance < 0.62;
        const isPaleNeutralMetal = luminance > 0.25 && chroma < 0.085 && r > b - 0.025;
        const isMetalDomeZone = isPaleNeutralMetal && y < height * 0.48;
        const isSubject = isBrick || isPaleNeutralMetal;
        if (isBrick) {
          brick += 1;
          brickBottom = y;
        }
        if (isMetalDomeZone) {
          metalDome += 1;
          metalTop = metalTop === null ? y : Math.min(metalTop, y);
        }
        if (isSubject) {
          subject += 1;
          subjectXSum += x0 + x;
          subjectTop = subjectTop === null ? y : Math.min(subjectTop, y);
          subjectBottom = y;
          if (inLowerMiddle) lowerMiddleSubject += 1;
        }
        if (inLowerMiddle) lowerMiddleSamples += 1;
      }
    }

    const sampleCount = width * height;
    const round = (value) => value === null ? null : Number(value.toFixed(5));
    return {
      width: sourceWidth,
      height: sourceHeight,
      sampleCount,
      brickShare: round(brick / sampleCount),
      metalDomeShare: round(metalDome / sampleCount),
      subjectShare: round(subject / sampleCount),
      subjectCentroidX: round(subject === 0 ? null : subjectXSum / subject / sourceWidth),
      metalTopNormalized: round(metalTop === null ? null : metalTop / sourceHeight),
      brickBottomNormalized: round(brickBottom === null ? null : brickBottom / sourceHeight),
      subjectVerticalSpanNormalized: round(subjectTop === null || subjectBottom === null ? null : (subjectBottom - subjectTop) / sourceHeight),
      lowerMiddleSubjectShare: round(lowerMiddleSamples === 0 ? 0 : lowerMiddleSubject / lowerMiddleSamples),
    };
  }, base64);
}

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));
await page.addInitScript(() => {
  window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: ["observatory-hill"],
      foundMarks: [],
    },
  }));
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.locator('[data-world-loading-phase="ready"]').first().waitFor({ state: "attached", timeout: 90000 });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
try {
  await menuButton.click({ timeout: 20000 });
} catch {
  // SwiftShader world compilation can starve the input hit-test path even
  // after the menu is ready. A DOM click preserves the same application event
  // for this fixed proof without treating input hit-testing as the subject.
  await menuButton.evaluate((button) => button.click());
}
await page.waitForTimeout(2500);

const results = [];
let currentProofPitch = 0;
for (const [index, view] of OBSERVATORY_FIXED_PROOF_VIEWS.entries()) {
  const consoleStart = consoleErrors.length;
  const pageStart = pageErrors.length;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  const evidence = terrainAndCollisionEvidence(view);
  await page.evaluate(async ({ x, z, yaw: nextYaw, groundY }) => {
    const perf = window.__UVA_PERF__;
    if (!perf || typeof perf.teleport !== "function") throw new Error("UVA perf teleport hook unavailable");
    perf.teleport(x, z, nextYaw, groundY);
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
  }, { x: view.x, z: view.z, yaw, groundY: evidence.groundY });
  const targetPitch = view.pitch ?? 0;
  const pitchDelta = targetPitch - currentProofPitch;
  if (Math.abs(pitchDelta) > 0.0001) {
    // The fixed acceptance view is a pedestrian deliberately looking slightly
    // up at the dome. Drag on the canvas rather than changing shared player or
    // perf-hook code from this landmark lane. Positive controller pitch is up;
    // negative pointer movementY produces it at 0.0024 rad/pixel.
    await page.evaluate(async (delta) => {
      const canvas = document.querySelector("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error("proof canvas unavailable");
      const totalY = -delta / 0.0024;
      const fire = (type, clientY, movementY, buttons) => {
        const event = new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons,
          clientX: 640,
          clientY,
        });
        Object.defineProperties(event, {
          movementX: { value: 0 },
          movementY: { value: movementY },
        });
        canvas.dispatchEvent(event);
      };
      fire("pointerdown", 620, 0, 1);
      for (let step = 1; step <= 8; step += 1) {
        fire("pointermove", 620 + (totalY * step) / 8, totalY / 8, 1);
      }
      fire("pointerup", 620 + totalY, 0, 0);
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
    }, pitchDelta);
    currentProofPitch = targetPitch;
  }
  await page.waitForTimeout(1500);
  const screenshotName = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, screenshotName), timeout: 60000 });
  const composition = await analyzeScreenshotPixels(page, screenshot);
  const compositionEvaluation = evaluateObservatoryComposition(composition);
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  results.push({
    ...view,
    yaw,
    screenshot: screenshotName,
    terrainAndCollision: evidence,
    composition,
    compositionEvaluation,
    state,
    consoleErrors: consoleErrors.slice(consoleStart),
    pageErrors: pageErrors.slice(pageStart),
  });
}
await browser.close();
collision.dispose();

const acceptance = results.find((view) => view.role === "acceptance");
const negativeControl = results.find((view) => view.role === "negative-control");
const acceptancePass = Boolean(
  acceptance &&
  acceptance.terrainAndCollision.outdoorCollisionFree &&
  acceptance.terrainAndCollision.terrainStable &&
  acceptance.terrainAndCollision.baseSightlineAcceptable &&
  acceptance.compositionEvaluation.pass &&
  acceptance.consoleErrors.length === 0 &&
  acceptance.pageErrors.length === 0,
);
const negativeControlDiscriminates = Boolean(negativeControl && !negativeControl.compositionEvaluation.pass);
const report = {
  schemaVersion: 1,
  lane: "observatory-fidelity-v2",
  url,
  generatedAt: new Date().toISOString(),
  evidenceClassification: {
    browserScreenshotsAndPixelMetrics: "evidence",
    terrainCollisionAndSightlineMeasurements: "evidence",
    architecturalReading: "inference from parent-audited Wikimedia/DHR reference evidence; hidden/rear surfaces remain inferred",
  },
  acceptancePass,
  negativeControlDiscriminates,
  zeroConsoleErrors: consoleErrors.length === 0,
  zeroPageErrors: pageErrors.length === 0,
  consoleErrors,
  pageErrors,
  views: results,
};
await writeFile(path.join(outDir, "observatory-fidelity-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  acceptancePass,
  negativeControlDiscriminates,
  zeroConsoleErrors: report.zeroConsoleErrors,
  zeroPageErrors: report.zeroPageErrors,
  views: results.map((view) => ({
    id: view.id,
    role: view.role,
    screenshot: view.screenshot,
    compositionPass: view.compositionEvaluation.pass,
    failedCompositionChecks: view.compositionEvaluation.checks.filter((check) => !check.pass),
    outdoorCollisionFree: view.terrainAndCollision.outdoorCollisionFree,
    terrainStable: view.terrainAndCollision.terrainStable,
    minimumSightlineClearance: view.terrainAndCollision.minimumSightlineClearance,
    renderer: view.state.renderer,
  })),
}, null, 2));
if (!acceptancePass || !negativeControlDiscriminates || consoleErrors.length > 0 || pageErrors.length > 0) process.exitCode = 1;
