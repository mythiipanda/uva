import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { frameDurationsFromAttributionSamples, QA_PRODUCTION_POSES } from "./lib/qa-pass-production.ts";

const PROOF_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const PROOF_LOCK_OWNER = "qa-pass-production";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const SETTLE_MS = 2400;
const MEASURE_MS = 1500;

const [baseUrl, outDir] = process.argv.slice(2);
if (!baseUrl || !outDir) {
  console.error("usage: tsx scripts/qa-pass-production.mjs <base-url> <out-dir>");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(PROOF_LOCK_DIR);
      writeFileSync(path.join(PROOF_LOCK_DIR, "owner"), PROOF_LOCK_OWNER, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const ownerPath = path.join(PROOF_LOCK_DIR, "owner");
        const holder = existsSync(ownerPath) ? readFileSync(ownerPath, "utf8") : "unknown";
        throw new Error(`browser proof lock busy: ${holder}`);
      }
      await sleep(500);
    }
  }
}

function releaseProofLock() {
  try {
    const ownerPath = path.join(PROOF_LOCK_DIR, "owner");
    if (!existsSync(ownerPath) || readFileSync(ownerPath, "utf8").trim() !== PROOF_LOCK_OWNER) return;
    rmSync(PROOF_LOCK_DIR, { recursive: true, force: true });
  } catch {
    // Another serialized proof owner may have replaced the lock.
  }
}

function round(value, digits = 4) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
}

function summarizeFrames(samples) {
  const durations = frameDurationsFromAttributionSamples(samples);
  const sorted = [...durations].sort((a, b) => a - b);
  const percentile = (fraction) => sorted.length === 0
    ? null
    : sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? null;
  return {
    frameCount: durations.length,
    meanMs: round(durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null),
    maxMs: round(durations.length ? Math.max(...durations) : null),
    p95Ms: round(percentile(0.95)),
  };
}

function proofUrl() {
  const url = new URL(baseUrl);
  url.searchParams.set("qa", "production-pass");
  url.searchParams.set("uvaPerfAttrib", "ring");
  url.searchParams.set("uvaPerfAttribCapacity", "480");
  return url.toString();
}

await acquireProofLock();
let browser;
try {
  mkdirSync(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: VIEWPORT });
  const consoleErrors = [];
  const pageErrors = [];
  const failed = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => failed.push(`${request.url()} ${request.failure()?.errorText}`));

  await page.goto(proofUrl(), { waitUntil: "domcontentloaded", timeout: 60000 });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 30000 });
  await page.waitForFunction(() => window.__UVA_PERF__?.getWorldLoading?.().phase === "ready", null, { timeout: 90000 });
  await page.waitForTimeout(4500);

  const results = [];
  for (const [id, pose] of QA_PRODUCTION_POSES) {
    if (pose) {
      await page.evaluate((value) => window.__UVA_PERF__?.teleport(value.x, value.z, value.yaw, value.groundY), pose);
      await page.waitForTimeout(SETTLE_MS);
    }
    await page.evaluate(() => {
      window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 240, userTiming: false });
      window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    });
    await page.waitForTimeout(MEASURE_MS);
    const perf = await page.evaluate(() => {
      const drained = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
      window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
      return drained;
    });
    const state = await page.evaluate(() => ({
      renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
      player: window.__UVA_PERF__?.getPlayer?.() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    // Teleporting through the Grounds can legitimately trigger a discovery
    // toast. Dismiss it as a user would so a transient shell notification does
    // not become part of the fixed architectural composition evidence.
    await page.evaluate(() => {
      for (const button of document.querySelectorAll("button[aria-label*='toast' i], button[aria-label*='Toast']")) {
        if (button instanceof HTMLButtonElement) button.click();
      }
    });
    await page.waitForTimeout(360);
    await page.locator("canvas").first().screenshot({ path: path.join(outDir, `${id}.png`), timeout: 30000 });
    results.push({ id, state, ...summarizeFrames(perf) });
  }

  const webgl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return null;
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  const frameStatsOk = results.every((result) => result.frameCount > 0 && typeof result.meanMs === "number" && typeof result.maxMs === "number");
  const summary = {
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && frameStatsOk && /NVIDIA/i.test(webgl ?? ""),
    frameStatsOk,
    webgl,
    results,
    consoleErrors,
    pageErrors,
    failedRequests: failed.filter((entry) => !entry.includes("favicon")),
  };
  writeFileSync(path.join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({
    ok: summary.ok,
    frameStatsOk,
    webgl,
    consoleErrors,
    pageErrors,
    failed: summary.failedRequests.length,
    views: results.map((result) => ({
      id: result.id,
      calls: result.state.renderer?.calls,
      tris: result.state.renderer?.triangles,
      frameCount: result.frameCount,
      meanMs: result.meanMs,
      maxMs: result.maxMs,
    })),
  }, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
} finally {
  if (browser) await browser.close();
  releaseProofLock();
}
