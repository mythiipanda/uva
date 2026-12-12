import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const PROOF_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const PROOF_LOCK_OWNER = "r1turfsub1-frame-matrix";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const ROUNDS = 3;
const MEASURE_MS = 1100;
const SETTLE_MS = 520;

const [baselineUrl, candidateUrl, outDir] = process.argv.slice(2);
if (!baselineUrl || !candidateUrl || !outDir) {
  console.error("usage: node scripts/proof-frame-matrix.mjs <baseline-url> <candidate-url> <out-dir>");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
const terrain = createTerrainSampler(world.terrain);
const point = (t, l) => {
  const [x, z] = axisPoint(axis, t, l);
  return { x, z };
};
const lawn = (id, playerT, playerL, targetT, targetL, pitch) => {
  const player = point(playerT, playerL);
  const target = point(targetT, targetL);
  return { id, ...player, targetX: target.x, targetZ: target.z, pitch };
};
const views = [
  { id: "firstscreen-controlled", x: -61.56, z: 144.46, yaw: -0.35009, pitch: 0 },
  lawn("close-turf-glancing", 150, -4, 157, 2, -0.24),
  lawn("central-lawn-eye-level", 150, -2, 225, 4, -0.075),
  { id: "ordinary-grass-control", x: -78, z: 570, targetX: -88, targetZ: 590, pitch: -0.34 },
  { id: "hardscape-paver-control", x: -65, z: 160.62, targetX: -50, targetZ: 166.55, pitch: -0.34 },
].map((view) => ({
  ...view,
  yaw: view.yaw ?? Math.atan2(-(view.targetX - view.x), -(view.targetZ - view.z)),
  groundY: terrain.sampleHeight(view.x, view.z),
}));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function acquireLock(lockDir, owner) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(path.join(lockDir, "owner"), owner, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const holder = existsSync(path.join(lockDir, "owner")) ? readFileSync(path.join(lockDir, "owner"), "utf8") : "unknown";
        throw new Error(`${lockDir} busy: ${holder}`);
      }
      await sleep(500);
    }
  }
}
function releaseLock(lockDir, owner) {
  try {
    if (!existsSync(path.join(lockDir, "owner"))) return;
    if (readFileSync(path.join(lockDir, "owner"), "utf8").trim() !== owner) return;
    rmSync(lockDir, { recursive: true, force: true });
  } catch {
    // Lock may have been replaced by another serialized proof owner.
  }
}
function round(value, digits = 4) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
}
function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}
function percentile(values, fraction) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? null;
}
function summarize(samples) {
  const durations = samples.map((sample) => sample.durationMs).filter(Number.isFinite);
  const renderDurations = samples.map((sample) => sample.phases?.["webgl-render"]).filter(Number.isFinite);
  return {
    sampleCount: samples.length,
    meanFrameMs: round(mean(durations)),
    p50FrameMs: round(percentile(durations, 0.5)),
    p95FrameMs: round(percentile(durations, 0.95)),
    meanWebglRenderMs: round(mean(renderDurations)),
    p50WebglRenderMs: round(percentile(renderDurations, 0.5)),
    p95WebglRenderMs: round(percentile(renderDurations, 0.95)),
  };
}
function proofUrl(baseUrl) {
  const next = new URL(baseUrl);
  next.searchParams.set("uvaPerfAttrib", "ring");
  next.searchParams.set("uvaPerfAttribCapacity", "1200");
  next.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  next.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  return next.toString();
}
async function preparePage(browser, url, label) {
  const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "high",
          season: "winter",
          timeOfDay: "sunset",
          sound: false,
          reducedMotion: true,
          firstPerson: false,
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
  await page.goto(proofUrl(url), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll("button")].find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
    return Boolean(button && !button.disabled);
  }, undefined, { timeout: 90000 });
  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
    if (!button) throw new Error("Enter the Grounds button unavailable");
    button.click();
  });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()) && !document.querySelector(".menu-veil"), undefined, { timeout: 90000 });
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (main) [...main.children].forEach((child, index) => {
      if (index > 0 && child instanceof HTMLElement) child.style.display = "none";
    });
  });
  await page.waitForTimeout(1200);
  return { label, page, pitch: 0 };
}
async function setPitch(target, nextPitch) {
  const deltaPixels = (target.pitch - nextPitch) / 0.0024;
  if (Math.abs(deltaPixels) >= 1) {
    await target.page.evaluate(({ delta }) => {
      const canvas = document.querySelector("canvas");
      if (!canvas) throw new Error("game canvas unavailable");
      const startX = 640;
      const startY = 400;
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 77, pointerType: "mouse", button: 0, clientX: startX, clientY: startY }));
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        globalThis.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 77, pointerType: "mouse", clientX: startX, clientY: startY + (delta * step) / steps }));
      }
      globalThis.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 77, pointerType: "mouse", button: 0, clientX: startX, clientY: startY + delta }));
    }, { delta: deltaPixels });
  }
  target.pitch = nextPitch;
}
async function measure(target, view) {
  await target.page.bringToFront();
  await target.page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), view);
  await setPitch(target, view.pitch);
  await target.page.waitForTimeout(SETTLE_MS);
  await target.page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 180, userTiming: false });
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  await target.page.waitForTimeout(MEASURE_MS);
  const samples = await target.page.evaluate(() => {
    const drained = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
    return drained;
  });
  return summarize(samples);
}

await acquireLock(PROOF_LOCK_DIR, PROOF_LOCK_OWNER);
await acquireLock(HEAVY_LOCK_DIR, PROOF_LOCK_OWNER);
let browser;
try {
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const targets = {
    baseline: { label: "baseline", url: baselineUrl },
    candidate: { label: "candidate", url: candidateUrl },
  };
  const rows = [];
  for (let roundIndex = 0; roundIndex < ROUNDS; roundIndex += 1) {
    for (const view of views) {
      const order = roundIndex % 2 === 0 ? [targets.baseline, targets.candidate] : [targets.candidate, targets.baseline];
      const pair = { round: roundIndex + 1, view: view.id, order: order.map((target) => target.label) };
      for (const target of order) {
        const targetPage = await preparePage(browser, target.url, target.label);
        try {
          pair[target.label] = await measure(targetPage, view);
        } finally {
          await targetPage.page.close().catch(() => {});
        }
      }
      pair.delta = Object.fromEntries(["meanFrameMs", "p50FrameMs", "p95FrameMs", "meanWebglRenderMs", "p50WebglRenderMs", "p95WebglRenderMs"].map((key) => [
        key,
        round((pair.candidate?.[key] ?? 0) - (pair.baseline?.[key] ?? 0)),
      ]));
      rows.push(pair);
    }
  }
  const byView = views.map((view) => {
    const pairs = rows.filter((row) => row.view === view.id);
    const deltas = (key) => pairs.map((row) => row.delta[key]).filter(Number.isFinite);
    return {
      view: view.id,
      rounds: pairs.length,
      meanFrameMsDeltaMean: round(mean(deltas("meanFrameMs"))),
      p50FrameMsDeltaMean: round(mean(deltas("p50FrameMs"))),
      meanWebglRenderMsDeltaMean: round(mean(deltas("meanWebglRenderMs"))),
      p50WebglRenderMsDeltaMean: round(mean(deltas("p50WebglRenderMs"))),
      roundDeltas: pairs.map((row) => row.delta),
    };
  });
  const summary = {
    schemaVersion: 1,
    lane: "r1turfsub1-near-carrier-removal",
    generatedAt: new Date().toISOString(),
    methodology: "same browser process but exactly one live measured page at a time, same viewport/settings, actors proof-hidden, three rounds per view, baseline/candidate order alternated each round; shared-VM GPU noise remains possible",
    rounds: ROUNDS,
    measureMs: MEASURE_MS,
    settleMs: SETTLE_MS,
    byView,
    rows,
  };
  await writeFile(path.join(outDir, "frame-matrix.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ outDir, byView }, null, 2));
} finally {
  if (browser) await browser.close();
  releaseLock(PROOF_LOCK_DIR, PROOF_LOCK_OWNER);
  releaseLock(HEAVY_LOCK_DIR, PROOF_LOCK_OWNER);
}
