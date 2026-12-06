import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createSink } from "../src/game/render/merge.ts";
import {
  circulationCurbCollisionRuns,
  circulationPointAtLateral,
  circulationSurfacePatches,
  collectCirculationCrossSections,
  projectToCirculationSlice,
  sampleCirculationProfile,
  sampleCirculationSurface,
} from "../src/game/world/circulation-cross-section.ts";
import { pushCirculationCrossSectionTo } from "../src/game/world/circulation-cross-section-render.ts";

const [url, outDir, label = "after", viewFilter = ""] = process.argv.slice(2);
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

function lineChainageFrameAt(lineId, chainage, lateralOffset = 0) {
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
  const station = Math.max(0, Math.min(length, chainage));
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
    tangent: [dx, dz],
    leftNormal: [nx, nz],
    length,
  };
}

function lineFrameAt(lineId, fraction, lateralOffset = 0) {
  const line = world.lines.find((candidate) => candidate.id === lineId);
  if (!line) throw new Error(`missing proof line ${lineId}`);
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    length += Math.hypot(line.points[index + 1][0] - line.points[index][0], line.points[index + 1][1] - line.points[index][1]);
  }
  return lineChainageFrameAt(lineId, fraction * length, lateralOffset);
}

function createChainagePolyline(points) {
  const clean = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) clean.push([point[0], point[1]]);
  }
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < clean.length - 1; index += 1) {
    const a = clean[index];
    const b = clean[index + 1];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  return { points: clean, cumulative, length };
}

function fullAssemblyProofModel(roadLineId) {
  const assembly = world.circulation?.assemblies.find((candidate) => candidate.roadLineId === roadLineId);
  const line = world.lines.find((candidate) => candidate.id === roadLineId && candidate.kind === "road");
  if (!assembly || !line) throw new Error(`missing compiled proof assembly ${roadLineId}`);
  const template = world.circulation.templates.find((candidate) => candidate.id === "curb-gutter-authored-v1") ?? world.circulation.templates[0];
  if (!template) throw new Error("missing circulation construction template");
  return {
    assembly,
    activation: null,
    activationId: `proof-full/${roadLineId}`,
    template,
    line,
    startChainage: assembly.chainageStartMeters,
    endChainage: assembly.chainageEndMeters,
    centerline: createChainagePolyline(line.points),
    stations: assembly.stations,
    crossings: assembly.crossings,
    ramps: [],
  };
}

function sideLateral(profile, side, outward) {
  return side === "left" ? profile.leftEdgeOffset + outward : -profile.rightEdgeOffset - outward;
}

function proofModelSidePoint(model, chainage, side, outward) {
  const profile = sampleCirculationProfile(model, chainage);
  const lateral = sideLateral(profile, side, outward);
  const [x, z] = circulationPointAtLateral(profile, lateral);
  return { x, z, chainage: profile.chainage, lateral, profile };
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

const newcombProofModel = fullAssemblyProofModel("w19779492");
const newcombCrossing = newcombProofModel.assembly.crossings.find((crossing) => crossing.lineId === "w932009532");
if (!newcombCrossing) throw new Error("missing Newcomb crossing w932009532");
const newcombCrossingProfile = sampleCirculationProfile(newcombProofModel, newcombCrossing.roadChainageMeters);
const newcombCrossingOutward = newcombCrossingProfile.curbTopWidth + Math.max(0.62, newcombCrossingProfile.rightSidewalkWidth * 0.58);
const newcombCrossingPlayer = proofModelSidePoint(newcombProofModel, newcombCrossing.roadChainageMeters, "right", newcombCrossingOutward);
const newcombCrossingLeftEndpoint = newcombCrossing.endpoints.find((endpoint) => endpoint.side === "left")?.position;
if (!newcombCrossingLeftEndpoint) throw new Error("missing Newcomb crossing left endpoint");
const newcombWideProfile = sampleCirculationProfile(newcombProofModel, 157.5);
const newcombWidePlayer = proofModelSidePoint(newcombProofModel, 157.5, "left", newcombWideProfile.curbTopWidth + 0.95);
const newcombEndSeamPlayer = lineChainageFrameAt("w19779492", 202, 4.45);

const allViews = [
  exactView("mccormick-west-glancing", -391.5, 224.1, -428.3, 222.6, -0.10, "glancing-angle north/right sidewalk and measured carriageway shimmer check", true),
  exactView("mccormick-crossing-throat", -354.7, 216.7, -391.5, 224.1, -0.18, "w609634824 lowered-curb/crossing continuity"),
  exactView("mccormick-east-midblock", -304.5, 188.6, -331.7, 205.3, -0.16, "eastern midblock two-sided section"),
  exactView("mccormick-west-seam", -444.7, 221.9, -428.3, 222.6, -0.12, "chainage-45 legacy/measured seam", true),
  exactView("mccormick-east-seam", -275.0, 173.0, -304.5, 188.6, -0.14, "chainage-165 legacy/measured seam"),
  exactView("newcomb-existing-slice-control", -262.132, -111.633, -230.5, -134.946, -0.22, "existing Newcomb 45-115 m regression control", true),
  {
    ...exactView(
      "newcomb-crossing-ramp-control",
      newcombCrossingPlayer.x,
      newcombCrossingPlayer.z,
      newcombCrossingLeftEndpoint[0],
      newcombCrossingLeftEndpoint[1],
      -0.20,
      "w932009532 supported right ramp foreground and unsupported raised left endpoint",
    ),
    derived: {
      method: "compiled-full-assembly-right-sidewalk-center",
      chainageMeters: newcombCrossingPlayer.chainage,
      lateralOffsetMeters: newcombCrossingPlayer.lateral,
      outwardFromCarriagewayEdgeMeters: newcombCrossingOutward,
      crossingLineId: "w932009532",
      supportedEndpoint: "right",
      unsupportedEndpoint: "left",
    },
  },
  {
    ...exactView(
      "newcomb-expanded-wide-section",
      newcombWidePlayer.x,
      newcombWidePlayer.z,
      -166.362,
      -161.822,
      -0.16,
      "newly activated Newcomb 115-195 m widened measured section",
      true,
    ),
    derived: {
      method: "compiled-full-assembly-left-side-clearance",
      chainageMeters: newcombWidePlayer.chainage,
      centerlineReference: [-182.621, -154.1],
      lateralOffsetMeters: newcombWidePlayer.lateral,
      outwardFromCarriagewayEdgeMeters: newcombWideProfile.curbTopWidth + 0.95,
      note: "right-side walking-scale position derived from the widened measured edge rather than spawning on the carriageway centerline",
    },
  },
  {
    ...exactView(
      "newcomb-east-end-seam",
      newcombEndSeamPlayer.x,
      newcombEndSeamPlayer.z,
      -166.362,
      -161.822,
      -0.14,
      "chainage-195 measured/legacy end seam with no invented intersection continuation",
      true,
    ),
    derived: {
      method: "source-road-centerline-beyond-end-then-side-offset",
      playerChainageMeters: 202,
      seamChainageMeters: 195,
      lateralOffsetMeters: 4.45,
      endpointCenterlineReference: [-148.77, -170.15],
    },
  },
];
const views = viewFilter ? allViews.filter((view) => view.id.includes(viewFilter)) : allViews;
if (views.length === 0) throw new Error(`no proof views match ${viewFilter}`);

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

const proofDiscoveredLandmarkIds = (world.landmarks ?? []).map((landmark) => landmark.id);
await page.addInitScript((landmarkIds) => {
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
      discoveredLandmarks: landmarkIds,
      foundMarks: [],
    },
  }));
}, proofDiscoveredLandmarkIds);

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

const runtimeCirculationSlices = collectCirculationCrossSections(world);
function circulationSurfaceAtPosition(x, z) {
  for (const slice of runtimeCirculationSlices) {
    const projected = projectToCirculationSlice(slice, x, z);
    if (!projected) continue;
    const sample = sampleCirculationSurface(slice, projected.chainage, projected.lateral);
    if (sample) return sample;
  }
  return null;
}

function yawErrorDegrees(expected, actual) {
  const degrees = Math.abs((expected - actual) * 180 / Math.PI) % 360;
  return Math.min(degrees, 360 - degrees);
}

function circulationConstructionCosts() {
  return runtimeCirculationSlices.map((slice) => {
    const sink = createSink();
    const renderCost = pushCirculationCrossSectionTo(slice, () => sink);
    return {
      activationId: slice.activationId,
      assemblyId: slice.assembly.id,
      chainageStartMeters: slice.startChainage,
      chainageEndMeters: slice.endChainage,
      measuredTriangles: renderCost.triangles,
      constructionDrawCalls: renderCost.drawCalls,
      constructionMeshObjects: 0,
      collisionSurfacePatches: circulationSurfacePatches(slice).length,
      collisionCurbSegments: circulationCurbCollisionRuns(slice).reduce((sum, run) => sum + Math.max(0, run.points.length - 1), 0),
    };
  });
}

function totalConstructionCost(costs) {
  return {
    measuredTriangles: costs.reduce((sum, cost) => sum + cost.measuredTriangles, 0),
    constructionDrawCalls: costs.reduce((sum, cost) => sum + cost.constructionDrawCalls, 0),
    constructionMeshObjects: costs.reduce((sum, cost) => sum + cost.constructionMeshObjects, 0),
    collisionSurfacePatches: costs.reduce((sum, cost) => sum + cost.collisionSurfacePatches, 0),
    collisionCurbSegments: costs.reduce((sum, cost) => sum + cost.collisionCurbSegments, 0),
  };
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
  await page.waitForTimeout(4600);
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
  const circulationSurface = circulationSurfaceAtPosition(view.x, view.z);
  const horizontalError = state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) : Infinity;
  const groundError = state.player ? Math.abs(state.player.y - groundY) : Infinity;
  const viewYawErrorDegrees = state.player ? yawErrorDegrees(yaw, state.player.yaw) : Infinity;
  const terrainGroundDelta = groundY - terrainY;
  const measuredSurfaceExplainsDelta = circulationSurface !== null && Math.abs(terrainGroundDelta - circulationSurface.heightOffset) <= 0.05;
  const hardscapeMinimum = view.id.includes("seam") ? 0.06 : 0.10;
  const checks = {
    teleportHorizontalOk: horizontalError <= 0.05,
    groundingOk: groundError <= 0.05,
    yawOk: viewYawErrorDegrees <= 0.25,
    collisionOk: circleHits.length === 0 && capsuleHits.length === 0,
    screenshotBytesOk: screenshotStats.size > 20 * 1024,
    rendererOk: Boolean(state.renderer && state.renderer.calls > 0 && state.renderer.triangles > 0),
    hardscapeShareOk: pixels.hardscapeShare >= hardscapeMinimum,
    greenShareOk: pixels.greenShare <= 0.80,
    terrainGroundDeltaOk: Math.abs(terrainGroundDelta) <= 0.10 || measuredSurfaceExplainsDelta,
  };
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
    derived: view.derived,
    horizontalError,
    groundError,
    yawErrorDegrees: viewYawErrorDegrees,
    terrainGroundDelta,
    circulationSurface: circulationSurface ? {
      assemblyId: circulationSurface.assemblyId,
      activationId: circulationSurface.activationId,
      chainage: circulationSurface.chainage,
      lateralOffset: circulationSurface.lateralOffset,
      surfaceKind: circulationSurface.surfaceKind,
      heightOffset: circulationSurface.heightOffset,
      collisionClass: circulationSurface.collisionClass,
      provenance: circulationSurface.provenance,
    } : null,
    measuredSurfaceExplainsDelta,
    hardscapeMinimum,
    checks,
    viewOk: Object.values(checks).every(Boolean),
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

const newcombSlice = collectCirculationCrossSections(world).find((slice) => slice.line.id === "w19779492");
function newcombCurbProbe(slice, crossingLineId, chainage, side, expectOpen) {
  const profile = sampleCirculationProfile(slice, chainage);
  const lateral = side === "left"
    ? profile.leftEdgeOffset + profile.curbTopWidth * 0.5
    : -profile.rightEdgeOffset - profile.curbTopWidth * 0.5;
  const [x, z] = circulationPointAtLateral(profile, lateral);
  const baseY = terrain.sampleHeight(x, z);
  const approachGroundY = baseY + 0.093;
  const circleCurbHits = collision.resolveCircle(x, z, 0.42, approachGroundY).map((hit) => hit.id).filter((id) => id.includes("curb"));
  const capsuleCurbHits = collision.resolveCapsule(x, z, 0.42, approachGroundY + 0.03, approachGroundY + 1.95).map((hit) => hit.id).filter((id) => id.includes("curb"));
  const curbHits = [...new Set([...circleCurbHits, ...capsuleCurbHits])];
  return {
    id: `newcomb-${crossingLineId}-${side}-${expectOpen ? "supported-ramp" : "raised-or-unknown"}`,
    crossingLineId,
    side,
    chainage,
    x,
    z,
    expected: expectOpen ? "geometric-opening" : "full-height-curb-blocker",
    approachGroundY,
    walkableRaycastY: collision.raycastDown(x, z, baseY + 3),
    circleCurbHits,
    capsuleCurbHits,
    curbHits,
    pass: expectOpen ? curbHits.length === 0 : curbHits.length > 0,
  };
}

if (newcombSlice) {
  for (const args of [
    ["w932009535", 54.656, "right", false],
    ["w932009535", 54.656, "left", false],
    ["w932009532", 109.254, "right", true],
    ["w932009532", 109.254, "left", false],
  ]) {
    collisionProbes.push(newcombCurbProbe(newcombSlice, ...args));
  }

  const rampProfile = sampleCirculationProfile(newcombSlice, 109.254);
  const paintProfile = sampleCirculationProfile(newcombSlice, 54.656);
  const rightRampCurb = sampleCirculationSurface(newcombSlice, 109.254, -rampProfile.rightEdgeOffset - rampProfile.curbTopWidth * 0.5);
  const leftRaisedCurb = sampleCirculationSurface(newcombSlice, 109.254, rampProfile.leftEdgeOffset + rampProfile.curbTopWidth * 0.5);
  const paintRightCurb = sampleCirculationSurface(newcombSlice, 54.656, -paintProfile.rightEdgeOffset - paintProfile.curbTopWidth * 0.5);
  const paintLeftCurb = sampleCirculationSurface(newcombSlice, 54.656, paintProfile.leftEdgeOffset + paintProfile.curbTopWidth * 0.5);
  collisionProbes.push({
    id: "newcomb-crossing-endpoint-height-treatment",
    heights: {
      w932009532RightSupportedRampCurb: rightRampCurb?.heightOffset ?? null,
      w932009532LeftRaisedCurb: leftRaisedCurb?.heightOffset ?? null,
      w932009535RightPaintOnlyCurb: paintRightCurb?.heightOffset ?? null,
      w932009535LeftPaintOnlyCurb: paintLeftCurb?.heightOffset ?? null,
    },
    pass: (rightRampCurb?.heightOffset ?? 1) < 0.19 &&
      Math.abs((leftRaisedCurb?.heightOffset ?? 0) - 0.243) < 0.002 &&
      Math.abs((paintRightCurb?.heightOffset ?? 0) - 0.243) < 0.002 &&
      Math.abs((paintLeftCurb?.heightOffset ?? 0) - 0.243) < 0.002,
  });

  const expandedProfile = sampleCirculationProfile(newcombSlice, 150);
  const expandedCenter = sampleCirculationSurface(newcombSlice, 150, 0);
  const endProfile = sampleCirculationProfile(newcombSlice, 195);
  const beyondEnd = lineChainageFrameAt("w19779492", 196.6, 0);
  const beyondProjection = projectToCirculationSlice(newcombSlice, beyondEnd.x, beyondEnd.z);
  collisionProbes.push({
    id: "newcomb-expanded-115-195-runtime-coverage",
    chainage150: {
      sampledChainage: expandedProfile.chainage,
      carriagewayWidthMeters: expandedProfile.leftEdgeOffset + expandedProfile.rightEdgeOffset,
      detailFactor: expandedProfile.detailFactor,
      centerSurface: expandedCenter ? {
        surfaceKind: expandedCenter.surfaceKind,
        heightOffset: expandedCenter.heightOffset,
        provenance: expandedCenter.provenance,
      } : null,
    },
    chainage195: {
      sampledChainage: endProfile.chainage,
      detailFactor: endProfile.detailFactor,
      leftEdgeOffset: endProfile.leftEdgeOffset,
      rightEdgeOffset: endProfile.rightEdgeOffset,
    },
    beyondEnd: {
      chainageMeters: 196.6,
      x: beyondEnd.x,
      z: beyondEnd.z,
      measuredProjection: beyondProjection,
    },
    pass: Math.abs(newcombSlice.endChainage - 195) < 1e-6 &&
      Math.abs(expandedProfile.chainage - 150) < 1e-6 &&
      expandedProfile.detailFactor === 1 &&
      expandedProfile.leftEdgeOffset + expandedProfile.rightEdgeOffset > 12 &&
      expandedCenter?.surfaceKind === "carriageway" &&
      Math.abs(expandedCenter.heightOffset - 0.093) < 0.002 &&
      Math.abs(endProfile.chainage - 195) < 1e-6 &&
      endProfile.detailFactor === 0 &&
      beyondProjection === null,
  });
} else {
  collisionProbes.push({
    id: "newcomb-runtime-active",
    pass: false,
    reason: "Newcomb measured runtime slice unavailable",
  });
}

const activeAssemblyIds = collectCirculationCrossSections(world).map((slice) => slice.activationId);
collisionProbes.push({
  id: "rejection-interval-zero-curb-blockers",
  pass: activeAssemblyIds.length === 2 &&
    activeAssemblyIds.includes("circ/w19779492/000045-000195") &&
    activeAssemblyIds.includes("circ/w135994164/000045-000165"),
  activeAssemblies: activeAssemblyIds,
  preservedInactiveAssemblies: (world.circulation?.assemblies ?? [])
    .filter((assembly) => !collectCirculationCrossSections(world).some((slice) => slice.assembly.id === assembly.id))
    .map((assembly) => assembly.id),
});
const proofStateOk = results.every((result) => result.proofCapture?.proofHideLocalAvatar === true && result.proofCapture?.localAvatarGroupVisible === false);
const stabilityOk = results.every((result) => !result.stability || (result.stability.comparison.changedPixelShare <= 0.001 && result.stability.comparison.meanAbsChannelDifference <= 0.0005));
const collisionProbesOk = collisionProbes.every((probe) => probe.pass);
const viewGatesOk = results.every((result) => result.viewOk);
const constructionCosts = circulationConstructionCosts();
const constructionTotals = totalConstructionCost(constructionCosts);

let beforeComparison = null;
let comparisonGatesOk = true;
if (label !== "before") {
  try {
    const beforeSummary = JSON.parse(await readFile(path.join(outDir, "before-circulation-runtime-expansion-proof.json"), "utf8"));
    const beforeViews = new Map(beforeSummary.views.map((view) => [view.id, view]));
    const viewComparisons = results.map((afterView) => {
      const beforeView = beforeViews.get(afterView.id);
      if (!beforeView) return { id: afterView.id, comparable: false, reason: "missing-before-view" };
      const rendererTrianglesDelta = (afterView.renderer?.triangles ?? 0) - (beforeView.renderer?.triangles ?? 0);
      const rendererCallsDelta = (afterView.renderer?.calls ?? 0) - (beforeView.renderer?.calls ?? 0);
      const rendererGeometriesDelta = (afterView.renderer?.geometries ?? 0) - (beforeView.renderer?.geometries ?? 0);
      const hardscapeShareDelta = afterView.pixels.hardscapeShare - beforeView.pixels.hardscapeShare;
      const hardscapeRelativeDrop = beforeView.pixels.hardscapeShare > 0 ? Math.max(0, -hardscapeShareDelta) / beforeView.pixels.hardscapeShare : 0;
      const localContrastRatio = beforeView.pixels.localContrastMean > 0 ? afterView.pixels.localContrastMean / beforeView.pixels.localContrastMean : null;
      return {
        id: afterView.id,
        comparable: true,
        beforeFile: beforeView.file,
        afterFile: afterView.file,
        rendererCallsBefore: beforeView.renderer?.calls ?? null,
        rendererCallsAfter: afterView.renderer?.calls ?? null,
        rendererCallsDelta,
        rendererTrianglesBefore: beforeView.renderer?.triangles ?? null,
        rendererTrianglesAfter: afterView.renderer?.triangles ?? null,
        rendererTrianglesDelta,
        rendererGeometriesBefore: beforeView.renderer?.geometries ?? null,
        rendererGeometriesAfter: afterView.renderer?.geometries ?? null,
        rendererGeometriesDelta,
        screenshotBytesBefore: beforeView.bytes,
        screenshotBytesAfter: afterView.bytes,
        hardscapeShareBefore: beforeView.pixels.hardscapeShare,
        hardscapeShareAfter: afterView.pixels.hardscapeShare,
        hardscapeShareDelta,
        hardscapeRelativeDrop,
        localContrastBefore: beforeView.pixels.localContrastMean,
        localContrastAfter: afterView.pixels.localContrastMean,
        localContrastRatio,
        greenShareBefore: beforeView.pixels.greenShare,
        greenShareAfter: afterView.pixels.greenShare,
      };
    });
    const beforeTotals = beforeSummary.constructionTotals ?? null;
    beforeComparison = {
      beforeLabel: beforeSummary.label,
      beforeGeneratedAt: beforeSummary.generatedAt,
      views: viewComparisons,
      constructionTotalsBefore: beforeTotals,
      constructionTotalsAfter: constructionTotals,
      constructionTotalsDelta: beforeTotals ? {
        measuredTriangles: constructionTotals.measuredTriangles - beforeTotals.measuredTriangles,
        constructionDrawCalls: constructionTotals.constructionDrawCalls - beforeTotals.constructionDrawCalls,
        constructionMeshObjects: (constructionTotals.constructionMeshObjects ?? 0) - (beforeTotals.constructionMeshObjects ?? 0),
        collisionSurfacePatches: constructionTotals.collisionSurfacePatches - beforeTotals.collisionSurfacePatches,
        collisionCurbSegments: constructionTotals.collisionCurbSegments - beforeTotals.collisionCurbSegments,
      } : null,
    };
    comparisonGatesOk = viewComparisons.every((comparison) =>
      comparison.comparable &&
      comparison.hardscapeRelativeDrop <= 0.20 &&
      (!comparison.id.includes("seam") || comparison.localContrastRatio === null || comparison.localContrastRatio <= 2),
    );
    beforeComparison.gates = {
      hardscapeRetentionOk: viewComparisons.every((comparison) => comparison.comparable && comparison.hardscapeRelativeDrop <= 0.20),
      seamLocalContrastOk: viewComparisons.every((comparison) => comparison.comparable && (!comparison.id.includes("seam") || comparison.localContrastRatio === null || comparison.localContrastRatio <= 2)),
    };
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

const summary = {
  schemaVersion: 1,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && viewGatesOk && proofStateOk && stabilityOk && collisionProbesOk && comparisonGatesOk,
  totals: {
    views: results.length,
    viewGateFailures: results.filter((result) => !result.viewOk).length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    proofStateFailures: proofStateOk ? 0 : 1,
    stabilityFailures: stabilityOk ? 0 : 1,
    collisionProbeFailures: collisionProbes.filter((probe) => !probe.pass).length,
  },
  gates: { viewGatesOk, proofStateOk, stabilityOk, collisionProbesOk, comparisonGatesOk },
  constructionCosts,
  constructionTotals,
  beforeComparison,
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
