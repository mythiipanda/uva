/**
 * Automated first-person visual critique harness.
 *
 * Ownership/usage notes:
 * - run against a production preview build: `npx tsx scripts/visual-critique.mjs <url> <out-dir> [--offline]`;
 * - reference binaries live only in an ignored cache (default `.artifacts/visual-critique/reference-cache`) and are SHA-256 pinned by `reference-photo-registry.json`;
 * - capture integrity, collision/grounding/terrain stability, console/page cleanliness, blank captures, and supplied-baseline regressions are hard gates;
 * - palette/luminance/chroma/edge/texture/proportion similarity remains advisory in v1 because public references are approximate viewpoints and classifiers are deterministic heuristics, not semantic AI.
 */
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  analyzeRgbaPixels,
  compareMetrics,
  hardCaptureFailures,
  NORMALIZED_HEIGHT,
  NORMALIZED_WIDTH,
} from "./visual-critique-metrics.mjs";
import { ensureReferenceCache, loadReferenceRegistry, scoredRegistryViews } from "./visual-critique-references.mjs";

const LANE_ID = "visual-critique-registry-v2";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const SETTLE_MS = 900;
const SCHEMA_VERSION = 1;

function usage() {
  return "usage: npx tsx scripts/visual-critique.mjs <url> <out-dir> [--offline] [--cache-dir <dir>] [--baseline <visual-critique.json>]";
}

function parseArgs(argv) {
  const positional = [];
  let offline = false;
  let cacheDir = null;
  let baselinePath = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--offline") offline = true;
    else if (arg === "--cache-dir") {
      cacheDir = argv[index + 1] ?? null;
      index += 1;
    } else if (arg === "--baseline") {
      baselinePath = argv[index + 1] ?? null;
      index += 1;
    } else if (arg.startsWith("--")) throw new Error(`unknown argument ${arg}`);
    else positional.push(arg);
  }
  const [url, outDir] = positional;
  if (!url || !outDir) throw new Error(usage());
  return {
    url,
    outDir,
    offline,
    cacheDir: cacheDir ?? path.join(process.cwd(), ".artifacts/visual-critique/reference-cache"),
    baselinePath,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`, { cause: error });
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

function assertNoPerformanceMatrix() {
  const output = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
  const active = output.split("\n").filter((line) =>
    (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("visual-critique"),
  );
  if (active.length > 0) throw new Error(`parent performance matrix active; browser proof must wait: ${active[0].trim()}`);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function productionProofUrl(rawUrl) {
  const url = new URL(rawUrl);
  url.searchParams.set("uvaProofHideLocalAvatar", "1");
  return url.toString();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]);
}

async function normalizedPixels(page, base64, mime) {
  return page.evaluate(async ({ base64: encoded, mimeType, width: outputWidth, height: outputHeight }) => {
    const image = new Image();
    image.src = `data:${mimeType};base64,${encoded}`;
    await image.decode();
    const targetAspect = outputWidth / outputHeight;
    const sourceAspect = image.width / image.height;
    let sourceWidth = image.width;
    let sourceHeight = image.height;
    let sourceX = 0;
    let sourceY = 0;
    if (sourceAspect > targetAspect) {
      sourceWidth = Math.round(image.height * targetAspect);
      sourceX = Math.floor((image.width - sourceWidth) / 2);
    } else if (sourceAspect < targetAspect) {
      sourceHeight = Math.round(image.width / targetAspect);
      sourceY = Math.floor((image.height - sourceHeight) / 2);
    }
    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, outputWidth, outputHeight);
    const bytes = context.getImageData(0, 0, outputWidth, outputHeight).data;
    let binary = "";
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
    }
    return { base64: btoa(binary), width: outputWidth, height: outputHeight, sourceWidth: image.width, sourceHeight: image.height };
  }, { base64, mimeType: mime, width: NORMALIZED_WIDTH, height: NORMALIZED_HEIGHT });
}

async function analyzeImageBuffer(page, buffer, mime) {
  const normalized = await normalizedPixels(page, buffer.toString("base64"), mime);
  const data = Buffer.from(normalized.base64, "base64");
  return {
    metrics: analyzeRgbaPixels({ data, width: normalized.width, height: normalized.height }),
    sourceWidth: normalized.sourceWidth,
    sourceHeight: normalized.sourceHeight,
  };
}

function regressionFailures(baselineView, current) {
  if (!baselineView) return ["baseline-view-missing"];
  const failures = [];
  const baselineScore = baselineView.comparison?.advisorySimilarityScore;
  const currentScore = current.comparison?.advisorySimilarityScore;
  if (Number.isFinite(baselineScore) && Number.isFinite(currentScore) && baselineScore - currentScore > 15) {
    failures.push(`large-advisory-score-regression:${(baselineScore - currentScore).toFixed(2)}`);
  }
  const baselineEdges = baselineView.captureMetrics?.edges?.density;
  const currentEdges = current.captureMetrics?.edges?.density;
  if (Number.isFinite(baselineEdges) && Number.isFinite(currentEdges) && baselineEdges > 0.01 && currentEdges < baselineEdges * 0.5) {
    failures.push("large-edge-density-regression");
  }
  const baselineFlat = baselineView.captureMetrics?.blankFlatRegionShare;
  const currentFlat = current.captureMetrics?.blankFlatRegionShare;
  if (Number.isFinite(baselineFlat) && Number.isFinite(currentFlat) && currentFlat - baselineFlat > 0.15) {
    failures.push("large-blank-flat-regression");
  }
  const baselineTriangles = baselineView.renderer?.after?.triangles;
  const currentTriangles = current.renderer?.after?.triangles;
  if (Number.isFinite(baselineTriangles) && Number.isFinite(currentTriangles) && currentTriangles - baselineTriangles > 50000 && currentTriangles > baselineTriangles * 1.2) {
    failures.push("large-renderer-triangle-regression");
  }
  return failures;
}

function rendererDelta(before, after) {
  if (!before || !after) return null;
  return {
    calls: after.calls - before.calls,
    triangles: after.triangles - before.triangles,
    geometries: after.geometries - before.geometries,
    textures: after.textures - before.textures,
    programs: after.programs - before.programs,
  };
}

function contactSheet(summary) {
  const rows = summary.views.map((view) => {
    const hard = view.hardFailures.length > 0;
    const score = view.comparison?.advisorySimilarityScore ?? "n/a";
    const gaps = (view.comparison?.gaps ?? []).map((gap) => `<li><strong>${escapeHtml(gap.id)}</strong>: ${escapeHtml(gap.message)}</li>`).join("") || "<li>No advisory gaps crossed thresholds.</li>";
    return `<section class="view ${hard ? "hard" : ""}">
  <h2>${escapeHtml(view.label)} <span>${escapeHtml(view.id)}</span></h2>
  <div class="pair"><figure><img src="${escapeHtml(view.referenceArtifact)}" alt="reference"><figcaption>Reference: ${escapeHtml(view.reference.title)} — ${escapeHtml(view.reference.license)}</figcaption></figure><figure><img src="${escapeHtml(view.captureArtifact)}" alt="capture"><figcaption>Production capture</figcaption></figure></div>
  <p><strong>Advisory similarity:</strong> ${score}/100 · <strong>Hard failures:</strong> ${hard ? escapeHtml(view.hardFailures.join(", ")) : "none"}</p>
  <p><strong>Composition:</strong> ${escapeHtml(view.compositionNote)}</p>
  <p><strong>Capture caveats:</strong> ${escapeHtml(view.captureCaveats)}</p>
  <table><tbody>
    <tr><th>sky ref/capture</th><td>${view.comparison ? `${view.comparison.proportions.skyShare.reference}/${view.comparison.proportions.skyShare.capture}` : "n/a"}</td><th>edge density ref/capture</th><td>${view.captureMetrics ? `${view.referenceMetrics.edges.density}/${view.captureMetrics.edges.density}` : "n/a"}</td></tr>
    <tr><th>ground ref/capture</th><td>${view.comparison ? `${view.comparison.proportions.groundShare.reference}/${view.comparison.proportions.groundShare.capture}` : "n/a"}</td><th>texture ref/capture</th><td>${view.captureMetrics ? `${view.referenceMetrics.texture.highFrequencyMean}/${view.captureMetrics.texture.highFrequencyMean}` : "n/a"}</td></tr>
    <tr><th>building ref/capture</th><td>${view.comparison ? `${view.comparison.proportions.buildingShare.reference}/${view.comparison.proportions.buildingShare.capture}` : "n/a"}</td><th>blank-flat ref/capture</th><td>${view.captureMetrics ? `${view.referenceMetrics.blankFlatRegionShare}/${view.captureMetrics.blankFlatRegionShare}` : "n/a"}</td></tr>
  </tbody></table>
  <details><summary>Advisory gaps and provenance</summary><ul>${gaps}</ul><p><a href="${escapeHtml(view.reference.sourcePageUrl)}">source page</a> · author ${escapeHtml(view.reference.author)} · sha256 ${escapeHtml(view.reference.sha256)} · ${escapeHtml(view.reference.publicSourceNote)}</p></details>
</section>`;
  }).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>UVA visual critique contact sheet</title><style>
body{font-family:system-ui,sans-serif;margin:24px;background:#f7f7f5;color:#1f2933}h1{margin-bottom:0}.meta{color:#5f6b76}.view{background:white;border:1px solid #d7dce1;border-radius:10px;padding:18px;margin:20px 0}.view.hard{border-color:#b42318}.view h2{margin-top:0}.view h2 span{font-size:.65em;color:#687782;font-weight:500}.pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}figure{margin:0}img{display:block;width:100%;aspect-ratio:16/10;object-fit:cover;background:#111;border:1px solid #aab}figcaption{font-size:.85rem;color:#52606d;margin-top:5px}table{border-collapse:collapse;width:100%;margin:10px 0}td,th{border:1px solid #d9e0e5;padding:5px 7px;text-align:left;font-size:.9rem}th{background:#f0f3f5}a{color:#175cd3}</style></head><body>
<h1>UVA automated first-person visual critique</h1>
<p class="meta">Generated ${escapeHtml(summary.generatedAt)} · ${escapeHtml(summary.url)} · hard gate: ${summary.ok ? "PASS" : "FAIL"} · references are local ignored evidence artifacts, not simulator assets.</p>
<p><strong>Hard gates:</strong> reference/capture decode, collision-free grounded terrain-stable camera, zero console errors, zero page errors, nonblank screenshot/capture, and supplied-baseline large regressions. <strong>Advisory:</strong> semantic/material similarity score and all palette/proportion/texture gaps.</p>
${rows}
</body></html>`;
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const registry = await loadReferenceRegistry();
  const critiqueViews = scoredRegistryViews(registry);
  const cache = await ensureReferenceCache(registry, cli.cacheDir, { offline: cli.offline });
  let baseline = null;
  let baselineError = null;
  if (cli.baselinePath) {
    try {
      baseline = JSON.parse(await readFile(cli.baselinePath, "utf8"));
    } catch (error) {
      baselineError = error instanceof Error ? error.message : String(error);
    }
  }
  await mkdir(cli.outDir, { recursive: true });
  await mkdir(path.join(cli.outDir, "references"), { recursive: true });
  assertNoPerformanceMatrix();
  await acquireBrowserProofLock();

  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const consoleErrors = [];
  const pageErrors = [];
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const results = [];
  let browserCleanupError = null;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript((landmarkIds) => {
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
          customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: landmarkIds,
          foundMarks: [],
        },
      }));
      window.localStorage.setItem("uva-simulator:save", JSON.stringify({
        version: 4,
        savedAt: new Date(0).toISOString(),
        progress: { discoveredLandmarks: landmarkIds, foundSevenMarks: [], unlockedGlide: false, unlockedFoamSaber: false, bestTimesMs: {}, betaBridgePaintIndex: 0 },
        gameplay: { sevenAwakened: false, bucketCompleted: [], paintsApplied: 0, saberTags: 0, saberComboBest: 0, emotesUsed: [], runsCompleted: [], eventsAttended: [], echoesFound: [], traditionsHonored: [], hecklersRepelled: 0 },
      }));
    }, world.landmarks.map((landmark) => landmark.id));

    const proofUrl = productionProofUrl(cli.url);
    await page.goto(proofUrl, { waitUntil: "domcontentloaded" });
    const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
    await menuButton.waitFor({ state: "visible", timeout: 60000 });
    await menuButton.click({ timeout: 60000 });
    await page.waitForFunction(() => window.__UVA_PERF__?.getPlayer?.() != null, null, { timeout: 60000 });
    // DOM HUD chrome is useful to a player but not part of the renderer's
    // spatial/material fidelity. Hide only direct shell siblings of the engine
    // mount inside this proof page; runtime source and user behavior are unchanged.
    await page.addStyleTag({ content: 'main.relative > *:not([aria-label="Walkable UVA Grounds canvas"]) { display: none !important; }' });
    await page.waitForTimeout(1200);

    for (const [index, view] of critiqueViews.entries()) {
      const consoleStart = consoleErrors.length;
      const pageStart = pageErrors.length;
      const cacheEntry = cache.entries.find((entry) => entry.viewId === view.id) ?? null;
      const referenceFailure = cache.failures.find((failure) => failure.viewId === view.id)?.error ?? null;
      const capture = view.capture;
      const groundY = terrain.sampleHeight(capture.x, capture.z);
      const yaw = yawToward(capture.x, capture.z, capture.targetX, capture.targetZ);
      const circleHits = collision.resolveCircle(capture.x, capture.z, 0.62, groundY);
      const capsuleHits = collision.resolveCapsule(capture.x, capture.z, 0.62, groundY + 0.03, groundY + 1.95);
      const terrainLocalDeltas = [[0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]].map(([dx, dz]) =>
        Math.abs(terrain.sampleHeight(capture.x + dx, capture.z + dz) - groundY),
      );
      const terrainMaxLocalDeltaMeters = Math.max(...terrainLocalDeltas);
      const rendererBefore = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo() ?? null);
      await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
        window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      }, { x: capture.x, z: capture.z, yaw, groundY });
      await page.waitForTimeout(SETTLE_MS);
      const filename = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
      const screenshotPath = path.join(cli.outDir, filename);
      // Capture the WebGL canvas rather than DOM HUD chrome: the critique is of
      // world composition/materials, not transient interface overlay pixels.
      const screenshot = await page.locator("canvas").first().screenshot({ path: screenshotPath, timeout: 60000 });
      const screenshotStats = await stat(screenshotPath);
      const rendererAfter = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo() ?? null);
      const player = await page.evaluate(() => window.__UVA_PERF__?.getPlayer() ?? null);

      let referenceAnalysis = null;
      let captureAnalysis = null;
      let comparison = null;
      let analysisError = null;
      let referenceArtifact = null;
      try {
        if (!cacheEntry) throw new Error(referenceFailure ?? "reference unavailable");
        const referenceBuffer = await readFile(cacheEntry.path);
        await copyFile(cacheEntry.path, path.join(cli.outDir, "references", cacheEntry.fileName));
        referenceArtifact = `references/${cacheEntry.fileName}`;
        referenceAnalysis = await analyzeImageBuffer(page, referenceBuffer, cacheEntry.mime);
        captureAnalysis = await analyzeImageBuffer(page, screenshot, "image/png");
        comparison = compareMetrics(referenceAnalysis.metrics, captureAnalysis.metrics);
      } catch (error) {
        analysisError = error instanceof Error ? error.message : String(error);
      }

      const consoleDelta = consoleErrors.slice(consoleStart);
      const pageDelta = pageErrors.slice(pageStart);
      const groundErrorMeters = player ? Math.abs(player.y - groundY) : null;
      const hardFailures = hardCaptureFailures({
        captureMetrics: captureAnalysis?.metrics ?? null,
        screenshotBytes: screenshotStats.size,
        collisionCircleHits: circleHits.length,
        collisionCapsuleHits: capsuleHits.length,
        consoleErrorCount: consoleDelta.length,
        pageErrorCount: pageDelta.length,
        referenceReady: Boolean(cacheEntry && referenceAnalysis && !analysisError),
        groundErrorMeters,
        terrainMaxLocalDeltaMeters,
      });
      if (analysisError && !hardFailures.includes("reference-or-analysis-decode-error")) hardFailures.push("reference-or-analysis-decode-error");
      let largeRegressions = [];
      if (cli.baselinePath) {
        if (baselineError) largeRegressions = ["baseline-unreadable"];
        else {
          const baselineView = baseline?.views?.find((candidate) => candidate.id === view.id) ?? null;
          largeRegressions = regressionFailures(baselineView, {
            comparison,
            captureMetrics: captureAnalysis?.metrics ?? null,
            renderer: { after: rendererAfter },
          });
        }
        hardFailures.push(...largeRegressions);
      }

      results.push({
        id: view.id,
        label: view.label,
        pass: hardFailures.length === 0,
        hardFailures,
        largeRegressions,
        capture: { ...capture, yaw, groundY },
        collision: { circleHits: circleHits.length, capsuleHits: capsuleHits.length },
        grounding: { groundErrorMeters, terrainMaxLocalDeltaMeters, terrainLocalDeltas },
        player,
        renderer: { before: rendererBefore, after: rendererAfter, delta: rendererDelta(rendererBefore, rendererAfter) },
        screenshot: { file: filename, bytes: screenshotStats.size },
        captureArtifact: filename,
        referenceArtifact,
        reference: view.reference,
        compositionNote: view.compositionNote,
        captureCaveats: view.captureCaveats,
        analysisError,
        referenceMetrics: referenceAnalysis?.metrics ?? null,
        captureMetrics: captureAnalysis?.metrics ?? null,
        comparison,
        errors: {
          console: { count: consoleDelta.length, messages: consoleDelta },
          page: { count: pageDelta.length, messages: pageDelta },
        },
      });
    }
  } catch (error) {
    browserCleanupError = error;
  }

  try {
    await browser.close();
  } finally {
    releaseBrowserProofLock();
  }
  if (browserCleanupError) throw browserCleanupError;

  const generatedAt = new Date().toISOString();
  const hardFailedViews = results.filter((view) => view.hardFailures.length > 0).map((view) => view.id);
  const summary = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt,
    url: cli.url,
    proofUrl: productionProofUrl(cli.url),
    ok: hardFailedViews.length === 0,
    gates: {
      hard: [
        "reference available/decodable from ignored cache",
        "capture screenshot available/decodable and nonblank",
        "zero collision hits at first-person camera capsule/circle",
        "grounded player within 0.15m and local terrain delta within 0.75m",
        "zero browser console errors",
        "zero browser page errors",
        "capture not mostly blank-flat and has detectable edges",
        "when --baseline is supplied: no large score/edge/blank-flat/renderer-triangle regressions",
      ],
      advisory: [
        "advisory semantic/material similarity score",
        "color histogram, luminance, chroma, edge, texture, orientation, sky/ground/building proportion, and blank-flat gaps",
      ],
    },
    normalization: registry.normalization,
    baseline: cli.baselinePath ? { path: cli.baselinePath, error: baselineError, active: !baselineError } : null,
    referenceCache: { offline: cli.offline, cacheDir: cli.cacheDir, entries: cache.entries, failures: cache.failures },
    totals: {
      views: results.length,
      hardFailedViews: hardFailedViews.length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      meanAdvisorySimilarity: results.length === 0 ? 0 : Number((results.reduce((sum, view) => sum + (view.comparison?.advisorySimilarityScore ?? 0), 0) / results.length).toFixed(3)),
    },
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(cli.outDir, "visual-critique.json"), `${JSON.stringify(summary, null, 2)}\n`);
  await writeFile(path.join(cli.outDir, "visual-critique-contact-sheet.html"), contactSheet(summary));
  console.log(JSON.stringify({
    ok: summary.ok,
    totals: summary.totals,
    artifacts: {
      json: path.join(cli.outDir, "visual-critique.json"),
      contactSheet: path.join(cli.outDir, "visual-critique-contact-sheet.html"),
    },
    views: results.map((view) => ({
      id: view.id,
      pass: view.pass,
      hardFailures: view.hardFailures,
      advisorySimilarityScore: view.comparison?.advisorySimilarityScore ?? null,
      renderer: view.renderer,
    })),
  }, null, 2));
  process.exit(summary.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(2);
});
