import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  circulationPointAtLateral,
  collectCirculationCrossSections,
  sampleCirculationProfile,
  sampleCirculationSurface,
} from "../src/game/world/circulation-cross-section.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-circulation-runtime-expansion.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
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

function lineViewDefinition(id, note, lineId, playerFraction, playerOffset, targetFraction, targetOffset, pitch, stabilityPair = false) {
  const player = lineFrameAt(lineId, playerFraction, playerOffset);
  const target = lineFrameAt(lineId, targetFraction, targetOffset);
  return {
    id,
    note,
    line: { lineId, playerFraction, playerOffset, targetFraction, targetOffset },
    ...player,
    targetX: target.x,
    targetZ: target.z,
    pitch,
    stabilityPair,
  };
}

function axisViewDefinition(id, note, playerT, playerL, targetT, targetL, pitch, stabilityPair = false) {
  const [x, z] = axisPoint(axis, playerT, playerL);
  const [targetX, targetZ] = axisPoint(axis, targetT, targetL);
  return {
    id,
    note,
    axis: { playerT, playerL, targetT, targetL },
    x,
    z,
    targetX,
    targetZ,
    pitch,
    stabilityPair,
  };
}

const exactView = (id, x, z, targetX, targetZ, pitch, note, stabilityPair = false) => ({ id, x, z, targetX, targetZ, pitch, note, stabilityPair });
const views = [
  exactView("mccormick-west-glancing", -391.5, 224.1, -428.3, 222.6, -0.10, "glancing-angle north/right sidewalk and measured carriageway shimmer check", true),
  exactView("mccormick-crossing-throat", -354.7, 216.7, -391.5, 224.1, -0.18, "w609634824 lowered-curb/crossing continuity"),
  exactView("mccormick-east-midblock", -304.5, 188.6, -331.7, 205.3, -0.16, "eastern midblock two-sided section"),
  exactView("mccormick-west-seam", -444.7, 221.9, -428.3, 222.6, -0.12, "chainage-45 legacy/measured seam", true),
  exactView("mccormick-east-seam", -275.0, 173.0, -304.5, 188.6, -0.14, "chainage-165 legacy/measured seam"),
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
    let paleMineralSamples = 0;
    let asphaltSamples = 0;
    let darkJointSamples = 0;
    let paintSamples = 0;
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
        if (greenish) {
          greenSamples += 1;
          continue;
        }
        const paleMineral = Math.min(r, g, b) > 0.24 && lum > 0.3 && Math.max(r, g, b) - Math.min(r, g, b) < 0.16;
        const asphalt = lum > 0.08 && lum < 0.34 && b >= r * 0.86 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        const darkJoint = lum > 0.045 && lum < 0.22 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        const paint = lum > 0.48 && Math.max(r, g, b) - Math.min(r, g, b) < 0.14;
        if (paleMineral) paleMineralSamples += 1;
        if (asphalt) asphaltSamples += 1;
        if (darkJoint) darkJointSamples += 1;
        if (paint) paintSamples += 1;
        if (paleMineral || asphalt || darkJoint || paint) hardscapeSamples += 1;
      }
    }
    const blockSize = 8;
    let localContrastSum = 0;
    let localContrastBlocks = 0;
    for (let blockY = 0; blockY + blockSize <= sampleHeight; blockY += blockSize) {
      for (let blockX = 0; blockX + blockSize <= sampleWidth; blockX += blockSize) {
        let minimum = 1;
        let maximum = 0;
        for (let y = 0; y < blockSize; y += 1) {
          for (let x = 0; x < blockSize; x += 1) {
            const value = luminance[(blockY + y) * sampleWidth + blockX + x] ?? 0;
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        }
        localContrastSum += maximum - minimum;
        localContrastBlocks += 1;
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
    const round = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      hardscapeShare: round(samples === 0 ? 0 : hardscapeSamples / samples),
      paleMineralShare: round(samples === 0 ? 0 : paleMineralSamples / samples),
      asphaltShare: round(samples === 0 ? 0 : asphaltSamples / samples),
      darkJointShare: round(samples === 0 ? 0 : darkJointSamples / samples),
      paintShare: round(samples === 0 ? 0 : paintSamples / samples),
      greenShare: round(samples === 0 ? 0 : greenSamples / samples),
      localContrastMean: round(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
      edgeDensity: round(edgeSamples === 0 ? 0 : edgeCount / edgeSamples),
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
    let valid = 0;
    let dynamicMasked = 0;
    let dynamicShadowMasked = 0;
    const x0 = Math.floor(a.width * 0.08);
    const x1 = Math.ceil(a.width * 0.92);
    const y0 = Math.floor(a.height * 0.68);
    const y1 = Math.ceil(a.height * 0.96);
    const vegetation = (data, offset) => {
      const r = data[offset] ?? 0;
      const g = data[offset + 1] ?? 0;
      const b = data[offset + 2] ?? 0;
      return g > r * 1.04 && g > b * 1.08;
    };
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const offset = (y * a.width + x) * 4;
        if (vegetation(a.data, offset) || vegetation(b.data, offset)) {
          dynamicMasked += 1;
          continue;
        }
        valid += 1;
        const dr = (a.data[offset] ?? 0) - (b.data[offset] ?? 0);
        const dg = (a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0);
        const db = (a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0);
        const diff = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        const sameDirection = (dr >= 0 && dg >= 0 && db >= 0) || (dr <= 0 && dg <= 0 && db <= 0);
        const deltaSpread = Math.max(dr, dg, db) - Math.min(dr, dg, db);
        const foliageShadowNoise = diff > 2 && diff <= 24 && sameDirection && deltaSpread <= 6;
        if (foliageShadowNoise) dynamicShadowMasked += 1;
        sum += diff;
        max = Math.max(max, diff);
        if (diff > 2 && !foliageShadowNoise) changed += 1;
      }
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / Math.max(1, valid) / 255).toFixed(6)),
      maxChannelDifference: max,
      changedPixelShare: Number((changed / Math.max(1, valid)).toFixed(6)),
      isolation: "lower hardscape band y=68%-96%, x=8%-92%; green vegetation pixels excluded as dynamic foliage noise; small same-direction RGB luminance shifts (<=24/255, channel spread <=6) excluded as moving foliage-shadow noise",
      dynamicMaskedPixelShare: Number((dynamicMasked / Math.max(1, valid + dynamicMasked)).toFixed(6)),
      dynamicFoliageShadowMaskedPixelShare: Number((dynamicShadowMasked / Math.max(1, valid)).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

await mkdir(outDir, { recursive: true });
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

const proofUrl = `${url}${url.includes("?") ? "&" : "?"}uvaProofHideLocalAvatar=1`;
await page.goto(proofUrl, { waitUntil: "domcontentloaded" });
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
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const groundY = collision.raycastDown(view.x, view.z, terrainY + 3) ?? terrainY;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await setPitch(view.pitch);
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const screenshotStats = await stat(path.join(outDir, filename));
  const pixels = await analyzeScreenshotPixels(page, screenshot);
  let stability = null;
  if (view.stabilityPair) {
    await page.waitForTimeout(520);
    const stabilityFilename = filename.replace(".png", "-stability-b.png");
    const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000 });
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
    proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  results.push({
    id: view.id,
    note: view.note,
    file: filename,
    bytes: screenshotStats.size,
    line: view.line,
    axis: view.axis,
    x: view.x,
    z: view.z,
    terrainY,
    groundY,
    yaw,
    pitch: view.pitch,
    targetX: view.targetX,
    targetZ: view.targetZ,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
    proofCapture: state.proofCapture,
    pixels,
    stability,
  });
}

const collisionProbes = [];
const mccormickSlice = collectCirculationCrossSections(world).find((slice) => slice.line.id === "w135994164");
if (mccormickSlice) {
  const lateralFor = (chainage, side, outward) => {
    const profile = sampleCirculationProfile(mccormickSlice, chainage);
    return side === "left" ? profile.leftEdgeOffset + outward : -profile.rightEdgeOffset - outward;
  };
  for (const side of ["left", "right"]) {
    for (const chainage of [109.312, 100]) {
      const profile = sampleCirculationProfile(mccormickSlice, chainage);
      const lateral = lateralFor(chainage, side, profile.curbTopWidth * 0.5);
      const [x, z] = circulationPointAtLateral(profile, lateral);
      const baseY = terrain.sampleHeight(x, z);
      const approachGroundY = baseY + 0.093;
      const walkableRaycastY = collision.raycastDown(x, z, baseY + 3);
      const circleCurbHits = collision.resolveCircle(x, z, 0.42, approachGroundY).map((hit) => hit.id).filter((id) => id.includes("curb"));
      const capsuleCurbHits = collision.resolveCapsule(x, z, 0.42, approachGroundY + 0.03, approachGroundY + 1.95).map((hit) => hit.id).filter((id) => id.includes("curb"));
      const curbHits = [...new Set([...circleCurbHits, ...capsuleCurbHits])];
      collisionProbes.push({
        id: `${side}-${chainage === 109.312 ? "ramp" : "away"}`,
        side,
        chainage,
        x,
        z,
        approachGroundY,
        walkableRaycastY,
        circleCurbHits,
        capsuleCurbHits,
        curbHits,
        pass: chainage === 109.312 ? curbHits.length === 0 : curbHits.length > 0,
      });
    }
  }
  const heightProfile = sampleCirculationProfile(mccormickSlice, 100);
  const heightSamples = {
    center: sampleCirculationSurface(mccormickSlice, 100, 0),
    rightGutterFace: sampleCirculationSurface(mccormickSlice, 100, -heightProfile.rightEdgeOffset + 0.01),
    leftGutterFace: sampleCirculationSurface(mccormickSlice, 100, heightProfile.leftEdgeOffset - 0.01),
    rightCurbTop: sampleCirculationSurface(mccormickSlice, 100, -heightProfile.rightEdgeOffset - heightProfile.curbTopWidth * 0.5),
    leftCurbTop: sampleCirculationSurface(mccormickSlice, 100, heightProfile.leftEdgeOffset + heightProfile.curbTopWidth * 0.5),
  };
  collisionProbes.push({
    id: "surface-height-tolerances",
    heights: Object.fromEntries(Object.entries(heightSamples).map(([key, sample]) => [key, sample?.heightOffset ?? null])),
    pass: Math.abs((heightSamples.center?.heightOffset ?? 0) - 0.093) < 0.002 &&
      Math.abs((heightSamples.rightGutterFace?.heightOffset ?? 0) - 0.063) < 0.002 &&
      Math.abs((heightSamples.leftGutterFace?.heightOffset ?? 0) - 0.063) < 0.002 &&
      Math.abs((heightSamples.rightCurbTop?.heightOffset ?? 0) - 0.243) < 0.002 &&
      Math.abs((heightSamples.leftCurbTop?.heightOffset ?? 0) - 0.243) < 0.002,
  });
}
collisionProbes.push({
  id: "rejection-interval-zero-curb-blockers",
  pass: collectCirculationCrossSections(world).every((slice) => slice.activationId === "circ/w19779492/000045-000115" || slice.activationId === "circ/w135994164/000045-000165"),
  activeAssemblies: collectCirculationCrossSections(world).map((slice) => slice.activationId),
});
const proofStateOk = results.every((result) => result.proofCapture?.proofHideLocalAvatar === true && result.proofCapture?.localAvatarGroupVisible === false);
const stabilityOk = results.every((result) => !result.stability || (result.stability.comparison.changedPixelShare <= 0.001 && result.stability.comparison.meanAbsChannelDifference <= 0.0005));
const collisionProbesOk = collisionProbes.every((probe) => probe.pass);

const summary = {
  schemaVersion: 1,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation) && proofStateOk && stabilityOk && collisionProbesOk,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    proofStateFailures: proofStateOk ? 0 : 1,
    stabilityFailures: stabilityOk ? 0 : 1,
    collisionProbeFailures: collisionProbes.filter((probe) => !probe.pass).length,
  },
  gates: { proofStateOk, stabilityOk, collisionProbesOk },
  collisionProbes,
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-circulation-runtime-expansion-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir }, null, 2)}\n`);
if (!summary.ok) process.exitCode = 1;
