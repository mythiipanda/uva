import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  SOUTHLAWN_SEQUENCE_LINE_EVIDENCE,
  SOUTHLAWN_SEQUENCE_PROOF_ANCHORS,
  SOUTHLAWN_SEQUENCE_PROVENANCE,
  SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS,
} from "../src/game/world/landmarks/southlawn-sequence-evidence.ts";
import {
  createSouthlawnSequenceGeometry,
  createSouthlawnSequenceModel,
} from "../src/game/world/landmarks/southlawn-sequence.ts";

const [url, outDir, label = "after", baselineDir = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-southlawn-sequence.mjs <url> <out-dir> [label] [baseline-proof-dir]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const sequenceModel = createSouthlawnSequenceModel(world, terrain);
const { geometry: sequenceGeometry, diagnostics: sequenceDiagnostics } = createSouthlawnSequenceGeometry(sequenceModel, terrain, world);
sequenceGeometry.dispose();

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function angleDifferenceDegrees(a, b) {
  let delta = ((a - b + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return Math.abs((delta * 180) / Math.PI);
}

function lineFrameAt(lineId, fraction, lateralOffset = 0) {
  const line = world.lines.find((candidate) => candidate.id === lineId);
  if (!line) throw new Error(`missing proof line ${lineId}`);
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index];
    const b = line.points[index + 1];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  const station = Math.max(0, Math.min(length, fraction * length));
  let index = 0;
  while (index < cumulative.length - 2 && cumulative[index + 1] < station) index += 1;
  const a = line.points[index];
  const b = line.points[index + 1];
  const segmentLength = Math.max(1e-7, cumulative[index + 1] - cumulative[index]);
  const t = (station - cumulative[index]) / segmentLength;
  const dx = (b[0] - a[0]) / segmentLength;
  const dz = (b[1] - a[1]) / segmentLength;
  const nx = dz;
  const nz = -dx;
  return {
    x: a[0] + (b[0] - a[0]) * t + nx * lateralOffset,
    z: a[1] + (b[1] - a[1]) * t + nz * lateralOffset,
  };
}

const pitchById = {
  "cabell-release": -0.12,
  "paver-to-stair-threshold": -0.18,
  "east-stair-run": -0.17,
  "sloped-scholastic-walk": -0.2,
};
const noteById = {
  "cabell-release": "Cabell release into the paver link: v3 omits the rejected release/junction inlays, so this view must remain unchanged or cleaner rather than partially treated",
  "paver-to-stair-threshold": "paver-to-stair transition: v3 omits redundant paver edging and threshold strips; only the coherent measured stair treatment beyond the paver field may change",
  "east-stair-run": "measured east stair run: treads remain authoritative while flush tread-edge inlays connect both landings",
  "sloped-scholastic-walk": "sloped scholastic terrace walk: continuous flush edge/control inlays are retained only on the long coherent clipped portion; no intermediate stairs or uncollided edging are invented",
};

const anchorViews = SOUTHLAWN_SEQUENCE_PROOF_ANCHORS.slice(0, 4).map((anchor) => {
  const evaluatedPlayer = lineFrameAt(anchor.lineId, anchor.playerFraction);
  const evaluatedTarget = lineFrameAt(anchor.lineId, anchor.targetFraction ?? 0);
  return {
    ...anchor,
    evaluatedPlayer,
    evaluatedTarget,
    designPlayerError: Math.hypot(evaluatedPlayer.x - anchor.player[0], evaluatedPlayer.z - anchor.player[1]),
    designTargetError: Math.hypot(evaluatedTarget.x - anchor.target[0], evaluatedTarget.z - anchor.target[1]),
    pitch: pitchById[anchor.id] ?? -0.16,
    note: noteById[anchor.id] ?? "South Lawn sequence proof frame",
    stabilityPair: anchor.id === "sloped-scholastic-walk",
  };
});

function scholasticDiagnosticView(id, playerFraction, targetFraction, lateralOffset, pitch, note) {
  const lineId = "w339366956";
  const evaluatedPlayer = lineFrameAt(lineId, playerFraction, lateralOffset);
  const evaluatedTarget = lineFrameAt(lineId, targetFraction);
  return {
    id,
    routeId: "central-southlawn-direct-descent",
    lineId,
    playerFraction,
    targetFraction,
    player: [evaluatedPlayer.x, evaluatedPlayer.z],
    target: [evaluatedTarget.x, evaluatedTarget.z],
    evaluatedPlayer,
    evaluatedTarget,
    designPlayerError: 0,
    designTargetError: 0,
    requiredCues: ["concrete host surface", "continuous edge inlays", "transverse control inlays"],
    pitch,
    note,
    stabilityPair: true,
  };
}

const views = [
  ...anchorViews,
  scholasticDiagnosticView(
    "scholastic-walk-close-along",
    0.34,
    0.27,
    0,
    -0.34,
    "close along-walk diagnostic: the measured concrete host must remain continuously visible beneath the flush edge/control inlays without terrain piercing or z shimmer",
  ),
  scholasticDiagnosticView(
    "scholastic-walk-side-across",
    0.38,
    0.39,
    3.2,
    -0.26,
    "side/across-walk diagnostic: both edge inlays and the concrete panel between them must align across the measured two-meter walk rather than edging a grass strip",
  ),
];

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
    const width = image.width;
    const height = image.height;
    const x0 = Math.floor(width * 0.1);
    const x1 = Math.ceil(width * 0.9);
    const y0 = Math.floor(height * 0.28);
    const y1 = Math.ceil(height * 0.94);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const sampleWidth = x1 - x0;
    const sampleHeight = y1 - y0;
    const luminance = new Float32Array(sampleWidth * sampleHeight);
    let samples = 0;
    let hardscapeSamples = 0;
    let greenSamples = 0;
    for (let y = 0; y < sampleHeight; y += 1) {
      for (let x = 0; x < sampleWidth; x += 1) {
        const offset = (y * sampleWidth + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        luminance[y * sampleWidth + x] = lum;
        samples += 1;
        const greenish = g > r * 1.03 && g > b * 1.08;
        if (greenish) greenSamples += 1;
        const paleMineral = Math.min(r, g, b) > 0.24 && lum > 0.3 && Math.max(r, g, b) - Math.min(r, g, b) < 0.16;
        const asphalt = lum > 0.08 && lum < 0.34 && b >= r * 0.86 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        const darkJoint = lum > 0.045 && lum < 0.22 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        if (!greenish && (paleMineral || asphalt || darkJoint)) hardscapeSamples += 1;
      }
    }
    let edgeCount = 0;
    let edgeSamples = 0;
    for (let y = 0; y < sampleHeight - 1; y += 1) {
      for (let x = 0; x < sampleWidth - 1; x += 1) {
        const index = y * sampleWidth + x;
        const horizontal = Math.abs((luminance[index + 1] ?? 0) - (luminance[index] ?? 0));
        const vertical = Math.abs((luminance[index + sampleWidth] ?? 0) - (luminance[index] ?? 0));
        if (Math.max(horizontal, vertical) >= 0.055) edgeCount += 1;
        edgeSamples += 1;
      }
    }
    return {
      width,
      height,
      hardscapeShare: Number((samples ? hardscapeSamples / samples : 0).toFixed(5)),
      greenShare: Number((samples ? greenSamples / samples : 0).toFixed(5)),
      edgeDensity: Number((edgeSamples ? edgeCount / edgeSamples : 0).toFixed(5)),
    };
  }, base64);
}

async function compareScreenshots(page, before, after) {
  return page.evaluate(async ([a64, b64]) => {
    const decode = async (pngBase64) => {
      const image = new globalThis.Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d canvas context");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const a = await decode(a64);
    const b = await decode(b64);
    if (a.width !== b.width || a.height !== b.height) return { comparable: false, reason: "dimension-mismatch" };
    let sum = 0;
    let max = 0;
    let changed = 0;
    const count = a.width * a.height;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const diff = Math.max(
        Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
        Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
        Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
      );
      sum += diff;
      max = Math.max(max, diff);
      if (diff > 2) changed += 1;
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / count / 255).toFixed(6)),
      maxChannelDifference: max,
      changedPixelShare: Number((changed / count).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

const cropById = {
  "cabell-release": { x: 210, y: 315, width: 620, height: 310, scale: 2 },
  "paver-to-stair-threshold": { x: 280, y: 220, width: 650, height: 430, scale: 2 },
};

async function cropScreenshot(page, screenshot, crop) {
  const base64 = await page.evaluate(async ({ pngBase64, region }) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = Math.round(region.width * region.scale);
    canvas.height = Math.round(region.height * region.scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d crop context");
    context.drawImage(
      image,
      region.x,
      region.y,
      region.width,
      region.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  }, { pngBase64: screenshot.toString("base64"), region: crop });
  return Buffer.from(base64, "base64");
}

await mkdir(outDir, { recursive: true });
let baselineProof = null;
if (baselineDir) {
  try {
    baselineProof = JSON.parse(await readFile(path.join(baselineDir, "baseline-southlawn-sequence-proof.json"), "utf8"));
  } catch {
    baselineProof = null;
  }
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
      settings: {
        qualityPreference: "high",
        season: "autumn",
        timeOfDay: "day",
        sound: false,
        reducedMotion: true,
        firstPerson: true,
      },
      customization: {
        displayName: "Proof",
        skinTone: "#C68642",
        shirtColor: "#E57200",
        pantsColor: "#232D4B",
        hat: "cap",
      },
      discoveredLandmarks: [],
      foundMarks: [],
    },
  }));
});

await page.goto(url, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
await menuButton.click({ timeout: 60000 });
await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
await page.waitForTimeout(1800);

let currentPitch = 0;
async function setPitch(targetPitch) {
  const deltaPixels = (currentPitch - targetPitch) / 0.0024;
  if (Math.abs(deltaPixels) >= 1) {
    await page.evaluate(({ delta }) => {
      const canvas = globalThis.document.querySelector("canvas");
      if (!canvas) throw new Error("game canvas unavailable");
      const startX = 640;
      const startY = 400;
      canvas.dispatchEvent(new globalThis.PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY,
      }));
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        globalThis.dispatchEvent(new globalThis.PointerEvent("pointermove", {
          bubbles: true,
          pointerId: 77,
          pointerType: "mouse",
          clientX: startX,
          clientY: startY + (delta * step) / steps,
        }));
      }
      globalThis.dispatchEvent(new globalThis.PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY + delta,
      }));
    }, { delta: deltaPixels });
    await page.waitForTimeout(160);
  }
  currentPitch = targetPitch;
}

const results = [];
for (const [index, view] of views.entries()) {
  const x = view.evaluatedPlayer.x;
  const z = view.evaluatedPlayer.z;
  const targetX = view.evaluatedTarget.x;
  const targetZ = view.evaluatedTarget.z;
  const terrainY = terrain.sampleHeight(x, z);
  const groundY = collision.raycastDown(x, z, terrainY + 3) ?? terrainY;
  const yaw = yawToward(x, z, targetX, targetZ);
  await page.evaluate(({ x: nextX, z: nextZ, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(nextX, nextZ, nextYaw, nextGroundY);
  }, { x, z, yaw, groundY });
  await setPitch(view.pitch);
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  const screenshotPath = path.join(outDir, filename);
  const screenshot = await page.screenshot({ path: screenshotPath, timeout: 60000 });
  const screenshotStats = await stat(screenshotPath);
  const pixels = await analyzeScreenshotPixels(page, screenshot);
  let crop = null;
  let cropBuffer = null;
  if (cropById[view.id]) {
    const cropFilename = filename.replace(".png", "-crop2x.png");
    const cropPath = path.join(outDir, cropFilename);
    cropBuffer = await cropScreenshot(page, screenshot, cropById[view.id]);
    await writeFile(cropPath, cropBuffer);
    const cropStats = await stat(cropPath);
    crop = {
      file: cropFilename,
      path: cropPath,
      bytes: cropStats.size,
      sourceRegion: cropById[view.id],
    };
  }
  let stability = null;
  if (view.stabilityPair) {
    await page.waitForTimeout(520);
    const stabilityFilename = filename.replace(".png", "-stability-b.png");
    const stabilityPath = path.join(outDir, stabilityFilename);
    const second = await page.screenshot({ path: stabilityPath, timeout: 60000 });
    stability = {
      firstFile: filename,
      secondFile: stabilityFilename,
      separationMs: 520,
      comparison: await compareScreenshots(page, screenshot, second),
    };
  }
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
  }));
  const circleHits = collision.resolveCircle(x, z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  const horizontalError = state.player ? Math.hypot(state.player.x - x, state.player.z - z) : Infinity;
  const groundError = state.player ? Math.abs(state.player.y - groundY) : Infinity;
  const yawErrorDegrees = state.player ? angleDifferenceDegrees(state.player.yaw, yaw) : Infinity;

  let baseline = null;
  const baselineView = baselineProof?.views?.find((candidate) => candidate.id === view.id);
  if (baselineView && baselineDir) {
    const baselinePath = path.join(baselineDir, baselineView.file);
    try {
      const baselineBuffer = await readFile(baselinePath);
      baseline = {
        file: path.join(baselineDir, baselineView.file),
        bytes: baselineView.bytes,
        pixels: baselineView.pixels,
        comparisonToAfter: await compareScreenshots(page, baselineBuffer, screenshot),
      };
      if (crop && cropBuffer && baselineView.crop?.file) {
        const baselineCropPath = path.join(baselineDir, baselineView.crop.file);
        try {
          const baselineCropBuffer = await readFile(baselineCropPath);
          baseline.cropComparisonToAfter = {
            file: baselineCropPath,
            comparison: await compareScreenshots(page, baselineCropBuffer, cropBuffer),
          };
        } catch (error) {
          baseline.cropComparisonToAfter = { file: baselineCropPath, error: error instanceof Error ? error.message : String(error) };
        }
      }
    } catch (error) {
      baseline = { file: baselinePath, error: error instanceof Error ? error.message : String(error) };
    }
  }

  results.push({
    id: view.id,
    routeId: view.routeId,
    note: view.note,
    file: filename,
    path: screenshotPath,
    bytes: screenshotStats.size,
    crop,
    line: {
      lineId: view.lineId,
      playerFraction: view.playerFraction,
      targetFraction: view.targetFraction,
    },
    design: {
      player: view.player,
      target: view.target,
      playerEvaluationError: view.designPlayerError,
      targetEvaluationError: view.designTargetError,
      requiredCues: view.requiredCues,
    },
    x,
    z,
    targetX,
    targetZ,
    terrainY,
    groundY,
    yaw,
    pitch: view.pitch,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    grounding: {
      horizontalError,
      groundError,
      yawErrorDegrees,
      within005m025deg: horizontalError <= 0.05 && groundError <= 0.05 && yawErrorDegrees <= 0.25,
    },
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
    pixels,
    stability,
    baseline,
  });
}

const summary = {
  schemaVersion: 2,
  artifact: "southlawn-connective-fabric-v3-focused-proof",
  label,
  generatedAt: new Date().toISOString(),
  url,
  evidence: {
    provenance: SOUTHLAWN_SEQUENCE_PROVENANCE,
    lineClassifications: Object.fromEntries(SOUTHLAWN_SEQUENCE_LINE_EVIDENCE.map((entry) => [entry.id, {
      classification: entry.classification,
      use: entry.use,
    }])),
    implementedGeometryEvidence: SOUTHLAWN_SEQUENCE_PROVENANCE.implementedGeometryEvidence,
    treatmentDecisions: SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS,
    admissionOmissionSummary: {
      admitted: SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS.filter((decision) => decision.admission === "admit").map((decision) => ({ id: decision.id, hostLineId: decision.hostLineId, reason: decision.reason })),
      omitted: SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS.filter((decision) => decision.admission === "omit").map((decision) => ({ id: decision.id, hostLineId: decision.hostLineId, reason: decision.reason })),
    },
  },
  sequenceCost: sequenceDiagnostics,
  baselineEvidence: baselineProof ? {
    type: "preimplementation-baseline-same-camera",
    directory: baselineDir,
    generatedAt: baselineProof.generatedAt,
    ok: baselineProof.ok,
  } : null,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.grounding.within005m025deg),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    groundingFailures: results.filter((result) => !result.grounding.within005m025deg).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const proofPath = path.join(outDir, `${label}-southlawn-sequence-proof.json`);
await writeFile(proofPath, `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir, proofPath }, null, 2)}\n`);
if (!summary.ok) process.exitCode = 1;
