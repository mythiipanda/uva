import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";

const DEFAULT_PROBES = Object.freeze([
  {
    id: "rotunda-overview",
    label: "Rotunda overview",
    position: { x: 24, y: 18, z: 42 },
    target: { x: 0, y: 5, z: 28 },
    yaw: 0,
    pitch: -0.2,
  },
  {
    id: "lawn-center",
    label: "Lawn center",
    position: { x: 0, y: 7, z: -34 },
    target: { x: 0, y: 4, z: 28 },
    yaw: 0,
    pitch: -0.1,
  },
  {
    id: "west-grounds",
    label: "West Grounds",
    position: { x: -120, y: 12, z: 20 },
    target: { x: -180, y: 3, z: -10 },
    yaw: -0.7,
    pitch: -0.12,
  },
  {
    id: "south-grounds",
    label: "South Grounds",
    position: { x: 40, y: 16, z: 160 },
    target: { x: 0, y: 4, z: 80 },
    yaw: 2.8,
    pitch: -0.16,
  },
]);

function usage() {
  return [
    "Usage: node scripts/browser-perf-probe.mjs --url=<url> --out=<path> [options]",
    "Options:",
    "  --warmup-ms=<ms>       Scene warmup duration, default 2500",
    "  --sample-ms=<ms>       Frame sampling duration per probe, default 1800",
    "  --settle-ms=<ms>       Settle duration after each viewpoint, default 350",
    "  --viewport=<WxH>       Browser viewport, default 1280x720",
    "  --headless=<boolean>   Launch Chromium headless, default true",
    "  --timeout-ms=<ms>      Navigation and selector timeout, default 15000",
  ].join("\n");
}

function readOptionValue(argv, index) {
  const current = argv[index];
  const equalsAt = current.indexOf("=");
  if (equalsAt !== -1) return { value: current.slice(equalsAt + 1), nextIndex: index };
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`Missing value for ${current}\n${usage()}`);
  }
  return { value, nextIndex: index + 1 };
}

function positiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer, got ${value}`);
  return parsed;
}

function parseArgs(argv) {
  const options = {
    url: null,
    out: null,
    warmupMs: 2500,
    sampleMs: 1800,
    settleMs: 350,
    width: 1280,
    height: 720,
    headless: true,
    timeoutMs: 15000,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const name = arg.startsWith("--") ? arg.slice(2, arg.includes("=") ? arg.indexOf("=") : undefined) : arg;
    if (name === "help") {
      globalThis.console.log(usage());
      process.exit(0);
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected positional argument ${arg}\n${usage()}`);
    const { value, nextIndex } = readOptionValue(argv, index);
    index = nextIndex;

    if (name === "url") options.url = value;
    else if (name === "out") options.out = value;
    else if (name === "warmup-ms") options.warmupMs = positiveInteger(value, name);
    else if (name === "sample-ms") options.sampleMs = positiveInteger(value, name);
    else if (name === "settle-ms") options.settleMs = positiveInteger(value, name);
    else if (name === "timeout-ms") options.timeoutMs = positiveInteger(value, name);
    else if (name === "headless") {
      if (value !== "true" && value !== "false") throw new Error(`headless must be true or false, got ${value}`);
      options.headless = value === "true";
    } else if (name === "viewport") {
      const match = /^(\d+)x(\d+)$/.exec(value);
      if (!match) throw new Error(`viewport must use WxH, got ${value}`);
      options.width = positiveInteger(match[1], "viewport width");
      options.height = positiveInteger(match[2], "viewport height");
    } else {
      throw new Error(`Unknown option --${name}\n${usage()}`);
    }
  }

  if (!options.url) throw new Error(`Missing required --url\n${usage()}`);
  if (!options.out) throw new Error(`Missing required --out\n${usage()}`);
  return options;
}

function percentile(sorted, percentileValue) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1));
  return sorted[index];
}

function summarizeFrames(samples) {
  const clean = samples.filter((sample) => Number.isFinite(sample) && sample > 0);
  if (clean.length === 0) {
    return {
      samples: 0,
      medianFps: 0,
      medianFrameMs: 0,
      p95FrameMs: 0,
      meanFrameMs: 0,
      minFrameMs: 0,
      maxFrameMs: 0,
    };
  }
  const sorted = [...clean].sort((a, b) => a - b);
  const medianFrameMs = percentile(sorted, 50);
  const p95FrameMs = percentile(sorted, 95);
  const total = clean.reduce((sum, sample) => sum + sample, 0);
  const fpsValues = clean.map((sample) => 1000 / sample).sort((a, b) => a - b);
  return {
    samples: clean.length,
    medianFps: percentile(fpsValues, 50),
    medianFrameMs,
    p95FrameMs,
    meanFrameMs: total / clean.length,
    minFrameMs: sorted[0],
    maxFrameMs: sorted[sorted.length - 1],
  };
}

function summarizeLongTasks(tasks) {
  const totalMs = tasks.reduce((sum, task) => sum + task.durationMs, 0);
  const maxMs = tasks.reduce((max, task) => Math.max(max, task.durationMs), 0);
  return {
    count: tasks.length,
    totalMs,
    maxMs,
    tasks: tasks.slice(0, 20),
  };
}

async function installProbeState(context) {
  await context.addInitScript(() => {
    const state = {
      longTasks: [],
      observerError: null,
      appReadyMs: null,
      render: {
        current: { drawCalls: 0, triangles: 0 },
        frameTimestamp: null,
        frames: [],
        contexts: 0,
        instrumentationError: null,
      },
    };
    Object.defineProperty(globalThis, "__UVA_PERF_PROBE_STATE__", {
      value: state,
      configurable: true,
    });
    if (typeof globalThis.MutationObserver === "function" && globalThis.document) {
      const markCanvasReady = () => {
        if (!globalThis.document.querySelector("canvas")) return;
        startupObserver.disconnect();
        globalThis.requestAnimationFrame(() => {
          globalThis.requestAnimationFrame(() => {
            if (state.appReadyMs === null && globalThis.performance) state.appReadyMs = globalThis.performance.now();
          });
        });
      };
      const startupObserver = new globalThis.MutationObserver(markCanvasReady);
      startupObserver.observe(globalThis.document, { childList: true, subtree: true });
      markCanvasReady();
    }
    if (typeof globalThis.PerformanceObserver === "function") {
      try {
        const observer = new globalThis.PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            state.longTasks.push({
              name: String(entry.name),
              startTimeMs: entry.startTime,
              durationMs: entry.duration,
            });
          }
        });
        observer.observe({ type: "longtask", buffered: true });
      } catch (error) {
        state.observerError = error instanceof Error ? error.message : String(error);
      }
    } else {
      state.observerError = "PerformanceObserver is unavailable";
    }

    const trianglesForPrimitive = (mode, count) => {
      if (!Number.isFinite(count) || count <= 0) return 0;
      if (mode === 0x0004) return Math.floor(count / 3);
      if (mode === 0x0005 || mode === 0x0006) return Math.max(0, count - 2);
      return 0;
    };
    const recordDraw = (mode, count, instances) => {
      const instanceCount = Number.isFinite(instances) && instances > 0 ? instances : 1;
      state.render.current.drawCalls += 1;
      state.render.current.triangles += trianglesForPrimitive(mode, count) * instanceCount;
    };
    const drawSpecs = [
      ["drawArrays", 2, -1],
      ["drawElements", 1, -1],
      ["drawRangeElements", 3, -1],
      ["drawArraysInstanced", 2, 3],
      ["drawElementsInstanced", 1, 4],
      ["drawArraysInstancedANGLE", 2, 3],
      ["drawElementsInstancedANGLE", 1, 4],
    ];
    const patchDrawMethods = (target) => {
      if (!target || typeof target !== "object") return;
      for (const [name, countIndex, instanceIndex] of drawSpecs) {
        try {
          const original = target[name];
          if (typeof original !== "function" || original.__uvaPerfWrapped === true) continue;
          const wrapped = function wrappedDrawCall(...args) {
            recordDraw(args[0], args[countIndex], instanceIndex === -1 ? 1 : args[instanceIndex]);
            return original.apply(this, args);
          };
          Object.defineProperty(wrapped, "__uvaPerfWrapped", { value: true });
          target[name] = wrapped;
        } catch (error) {
          state.render.instrumentationError = error instanceof Error ? error.message : String(error);
        }
      }
    };
    const instrumentContext = (context) => {
      if (!context || typeof context !== "object" || context.__uvaPerfInstrumented === true) return;
      try {
        Object.defineProperty(context, "__uvaPerfInstrumented", { value: true, configurable: true });
        patchDrawMethods(context);
        const originalGetExtension = context.getExtension;
        if (typeof originalGetExtension === "function") {
          context.getExtension = function getInstrumentedExtension(name) {
            const extension = originalGetExtension.call(this, name);
            patchDrawMethods(extension);
            return extension;
          };
        }
        state.render.contexts += 1;
      } catch (error) {
        state.render.instrumentationError = error instanceof Error ? error.message : String(error);
      }
    };

    try {
      const originalGetContext = globalThis.HTMLCanvasElement?.prototype?.getContext;
      if (typeof originalGetContext === "function") {
        globalThis.HTMLCanvasElement.prototype.getContext = function getInstrumentedContext(type, ...args) {
          const context = originalGetContext.call(this, type, ...args);
          if (typeof type === "string" && type.includes("webgl")) instrumentContext(context);
          return context;
        };
      }
      const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
      if (typeof originalRequestAnimationFrame === "function") {
        globalThis.requestAnimationFrame = function instrumentedRequestAnimationFrame(callback) {
          return originalRequestAnimationFrame.call(globalThis, (now) => {
            if (state.render.frameTimestamp !== now) {
              if (state.render.frameTimestamp !== null && state.render.current.drawCalls > 0) {
                state.render.frames.push({ ...state.render.current });
                if (state.render.frames.length > 240) state.render.frames.shift();
              }
              state.render.current.drawCalls = 0;
              state.render.current.triangles = 0;
              state.render.frameTimestamp = now;
            }
            callback(now);
          });
        };
      }
    } catch (error) {
      state.render.instrumentationError = error instanceof Error ? error.message : String(error);
    }
  });
}

async function sampleFrames(page, durationMs) {
  const result = await page.evaluate(async (sampleDurationMs) => {
    if (
      typeof globalThis.requestAnimationFrame !== "function" ||
      !globalThis.performance ||
      typeof globalThis.performance.now !== "function"
    ) {
      return { samples: [], elapsedMs: 0, unsupported: true };
    }

    return await new Promise((resolve) => {
      const samples = [];
      const startedAt = globalThis.performance.now();
      let previous = 0;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        resolve({
          samples,
          elapsedMs: Math.max(0, globalThis.performance.now() - startedAt),
          unsupported: false,
        });
      };
      const tick = (now) => {
        if (finished) return;
        if (previous > 0) samples.push(now - previous);
        previous = now;
        if (now - startedAt >= sampleDurationMs) finish();
        else globalThis.requestAnimationFrame(tick);
      };
      globalThis.setTimeout(finish, sampleDurationMs + 1500);
      globalThis.requestAnimationFrame(tick);
    });
  }, durationMs);

  return {
    ...summarizeFrames(result.samples),
    rawSamples: result.samples,
    elapsedMs: result.elapsedMs,
    unsupported: result.unsupported,
  };
}

async function readLongTasks(page) {
  const result = await page.evaluate(() => {
    const state = globalThis.__UVA_PERF_PROBE_STATE__;
    if (!state || !Array.isArray(state.longTasks)) return { tasks: [], observerError: "probe state is unavailable" };
    return {
      tasks: state.longTasks.map((task) => ({
        name: String(task.name),
        startTimeMs: Number(task.startTimeMs),
        durationMs: Number(task.durationMs),
      })),
      observerError: state.observerError ?? null,
    };
  });
  return {
    ...summarizeLongTasks(result.tasks.filter((task) => Number.isFinite(task.durationMs) && task.durationMs >= 0)),
    observerError: result.observerError,
  };
}

async function applyViewpoint(page, probe) {
  return await page.evaluate(async (viewpoint) => {
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (!hook || typeof hook !== "object") {
      return {
        applied: false,
        method: "none",
        reason: "__UVA_PERF__ hook unavailable",
      };
    }
    try {
      if (typeof hook.setViewpoint === "function") {
        const result = await hook.setViewpoint(viewpoint);
        return {
          applied: result !== false,
          method: "setViewpoint",
          reason: result === false ? "hook rejected viewpoint" : null,
        };
      }
      if (typeof hook.teleport === "function") {
        const result = await hook.teleport(viewpoint.position.x, viewpoint.position.z, viewpoint.yaw ?? 0);
        return {
          applied: result !== false,
          method: "teleport",
          reason: result === false ? "hook rejected viewpoint" : null,
        };
      }
      return {
        applied: false,
        method: "none",
        reason: "hook does not expose setViewpoint or teleport",
      };
    } catch (error) {
      return {
        applied: false,
        method: "hook-error",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }, probe);
}

async function resetRenderMeasurements(page) {
  await page.evaluate(() => {
    const state = globalThis.__UVA_PERF_PROBE_STATE__;
    if (!state || !state.render) return;
    state.render.frames.length = 0;
    state.render.current.drawCalls = 0;
    state.render.current.triangles = 0;
  });
}

async function readRenderInfo(page) {
  return await page.evaluate(async () => {
    const empty = (source, reason) => ({
      available: false,
      source,
      reason,
      drawCalls: null,
      triangles: null,
      geometries: null,
      textures: null,
      programs: null,
    });
    const median = (values) => {
      if (values.length === 0) return null;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor((sorted.length - 1) / 2)];
    };
    const readInstrumentation = () => {
      const state = globalThis.__UVA_PERF_PROBE_STATE__;
      if (!state || !state.render) return empty("webgl-instrumentation-unavailable", "probe render instrumentation is unavailable");
      const completedFrames = Array.isArray(state.render.frames) ? state.render.frames : [];
      const activeFrames = state.render.current && state.render.current.drawCalls > 0 ? [state.render.current] : [];
      const frames = [...completedFrames.slice(-30), ...activeFrames].filter(
        (frame) => Number.isFinite(frame.drawCalls) && Number.isFinite(frame.triangles) && frame.drawCalls > 0,
      );
      if (frames.length === 0) {
        return empty(
          state.render.contexts > 0 ? "webgl-instrumentation-empty" : "webgl-instrumentation-unavailable",
          state.render.instrumentationError ?? "no instrumented WebGL frames were observed",
        );
      }
      return {
        available: true,
        source: "webgl-instrumentation",
        reason: null,
        drawCalls: median(frames.map((frame) => frame.drawCalls)),
        triangles: median(frames.map((frame) => frame.triangles)),
        geometries: null,
        textures: null,
        programs: null,
      };
    };
    const instrumented = readInstrumentation();
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (!hook || typeof hook !== "object") return instrumented;
    try {
      const info =
        typeof hook.getRendererInfo === "function"
          ? await hook.getRendererInfo()
          : typeof hook.rendererInfo === "function"
            ? await hook.rendererInfo()
            : hook.rendererInfo;
      if (!info || typeof info !== "object") {
        return instrumented.available
          ? { ...instrumented, reason: "renderer info hook missing; using WebGL instrumentation" }
          : empty("hook-missing-renderer-info", "renderer info hook missing");
      }
      const numberOrNull = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
      const drawCalls = numberOrNull(info.drawCalls);
      const triangles = numberOrNull(info.triangles);
      const geometries = numberOrNull(info.geometries);
      const textures = numberOrNull(info.textures);
      const programs = numberOrNull(info.programs);
      if (drawCalls === null || triangles === null) {
        if (instrumented.available) return { ...instrumented, reason: "renderer info hook invalid; using WebGL instrumentation" };
        return {
          available: false,
          source: "hook-invalid",
          reason: "renderer info did not expose numeric drawCalls and triangles",
          drawCalls,
          triangles,
          geometries,
          textures,
          programs,
        };
      }
      return {
        available: true,
        source: "hook",
        reason: null,
        drawCalls,
        triangles,
        geometries,
        textures,
        programs,
      };
    } catch (error) {
      return instrumented.available
        ? { ...instrumented, reason: "renderer info hook failed; using WebGL instrumentation" }
        : empty("hook-error", error instanceof Error ? error.message : String(error));
    }
  });
}

async function readWorldInfo(page) {
  return await page.evaluate(async () => {
    const unavailable = (source, reason) => ({
      available: false,
      source,
      reason,
      parseMs: null,
      loadMs: null,
      bytes: null,
    });
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (!hook || typeof hook !== "object") return unavailable("unavailable", "__UVA_PERF__ hook unavailable");
    try {
      const info =
        typeof hook.getWorldInfo === "function"
          ? await hook.getWorldInfo()
          : typeof hook.worldInfo === "function"
            ? await hook.worldInfo()
            : hook.worldInfo;
      if (!info || typeof info !== "object") return unavailable("hook-missing-world-info", "world info hook missing");
      const numberOrNull = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
      const parseMs = numberOrNull(info.parseMs ?? info.parseTimeMs);
      const loadMs = numberOrNull(info.loadMs ?? info.loadTimeMs);
      const bytes = numberOrNull(info.bytes ?? info.byteLength);
      if (parseMs === null) return unavailable("hook-invalid", "world info did not expose numeric parseMs");
      return {
        available: true,
        source: "hook",
        reason: null,
        parseMs,
        loadMs,
        bytes,
      };
    } catch (error) {
      return unavailable("hook-error", error instanceof Error ? error.message : String(error));
    }
  });
}

async function readStartupTiming(page, appReadyMs) {
  const timing = await page.evaluate(() => {
    const entries = globalThis.performance && typeof globalThis.performance.getEntriesByType === "function"
      ? globalThis.performance.getEntriesByType("navigation")
      : [];
    const navigation = entries.length > 0 ? entries[0] : null;
    const paintEntries = globalThis.performance && typeof globalThis.performance.getEntriesByType === "function"
      ? globalThis.performance.getEntriesByType("paint")
      : [];
    const paint = (name) => {
      const entry = paintEntries.find((candidate) => candidate.name === name);
      return entry ? entry.startTime : null;
    };
    return {
      canvasReadyMs: globalThis.__UVA_PERF_PROBE_STATE__?.appReadyMs ?? null,
      navigationMs: navigation ? navigation.duration : null,
      responseEndMs: navigation ? navigation.responseEnd : null,
      domInteractiveMs: navigation ? navigation.domInteractive : null,
      domContentLoadedMs: navigation ? navigation.domContentLoadedEventEnd : null,
      loadEventMs: navigation ? navigation.loadEventEnd : null,
      firstPaintMs: paint("first-paint"),
      firstContentfulPaintMs: paint("first-contentful-paint"),
    };
  });
  return {
    startupMs: timing.canvasReadyMs ?? appReadyMs,
    automationWallMs: appReadyMs,
    ...timing,
  };
}

async function measureStartupAttempt(options) {
  const startupBrowser = await chromium.launch({ headless: options.headless });
  try {
    const context = await startupBrowser.newContext({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
    });
    try {
      await installProbeState(context);
      const page = await context.newPage();
      page.setDefaultTimeout(options.timeoutMs);
      const startedWallMs = Date.now();
      await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
      await page.locator("canvas").first().waitFor({ state: "attached", timeout: options.timeoutMs });
      await page.evaluate(async () => {
        await new Promise((resolve) => {
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve));
        });
      });
      const canvasReadyMs = await page.evaluate(() => globalThis.__UVA_PERF_PROBE_STATE__?.appReadyMs ?? null);
      return canvasReadyMs ?? Date.now() - startedWallMs;
    } finally {
      await context.close();
    }
  } finally {
    await startupBrowser.close();
  }
}

function medianNumber(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

async function readMemory(page, cdp) {
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  const browserMemory = await page.evaluate(() => {
    const memory = globalThis.performance ? globalThis.performance.memory : null;
    if (!memory) return null;
    return {
      usedJSHeapSizeBytes: Number(memory.usedJSHeapSize),
      totalJSHeapSizeBytes: Number(memory.totalJSHeapSize),
      jsHeapSizeLimitBytes: Number(memory.jsHeapSizeLimit),
    };
  });

  let cdpUsed = null;
  let cdpTotal = null;
  try {
    const metrics = await cdp.send("Performance.getMetrics");
    for (const metric of metrics.metrics) {
      if (metric.name === "JSHeapUsedSize") cdpUsed = metric.value;
      if (metric.name === "JSHeapTotalSize") cdpTotal = metric.value;
    }
  } catch {
    cdpUsed = null;
    cdpTotal = null;
  }

  return {
    usedJSHeapSizeBytes: cdpUsed ?? browserMemory?.usedJSHeapSizeBytes ?? 0,
    totalJSHeapSizeBytes: cdpTotal ?? browserMemory?.totalJSHeapSizeBytes ?? 0,
    jsHeapSizeLimitBytes: browserMemory?.jsHeapSizeLimitBytes ?? null,
    source: cdpUsed === null ? (browserMemory ? "performance.memory" : "unavailable") : "cdp",
  };
}

async function runProbe(options) {
  let browser;
  const startedAt = new Date().toISOString();
  try {
    browser = await chromium.launch({ headless: options.headless });
    const context = await browser.newContext({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
    });
    await installProbeState(context);
    const page = await context.newPage();
    page.setDefaultTimeout(options.timeoutMs);

    const consoleMessages = [];
    const pageErrors = [];
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      consoleMessages.push({
        type: message.type(),
        text: message.text().slice(0, 500),
        url: message.location().url,
      });
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error instanceof Error ? error.message : String(error));
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Performance.enable");
    const network = {
      requestCount: 0,
      finishedCount: 0,
      failedCount: 0,
      totalEncodedBytes: 0,
    };
    cdp.on("Network.requestWillBeSent", () => {
      network.requestCount += 1;
    });
    cdp.on("Network.loadingFinished", (params) => {
      network.finishedCount += 1;
      network.totalEncodedBytes += Number.isFinite(params.encodedDataLength) ? params.encodedDataLength : 0;
    });
    cdp.on("Network.loadingFailed", (params) => {
      if (!params.canceled) network.failedCount += 1;
    });

    const navigationStartedWallMs = Date.now();
    await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
    await page.locator("canvas").first().waitFor({ state: "attached", timeout: options.timeoutMs });
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve));
      });
    });
    const appReadyMs = Date.now() - navigationStartedWallMs;

    const enterButton = page.getByRole("button", { name: /enter grounds/i });
    if ((await enterButton.count()) > 0) {
      try {
        await enterButton.first().click({ timeout: 2000 });
      } catch (error) {
        pageErrors.push(`Enter Grounds click failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(options.warmupMs);

    const probeResults = [];
    const frameSamplesForAggregate = [];
    let previousLongTaskCount = 0;
    for (const probe of DEFAULT_PROBES) {
      const camera = await applyViewpoint(page, probe);
      await page.waitForTimeout(options.settleMs);
      await resetRenderMeasurements(page);
      const frame = await sampleFrames(page, options.sampleMs);
      const longTasksNow = await readLongTasks(page);
      const render = await readRenderInfo(page);
      const probeLongTaskCount = Math.max(0, longTasksNow.count - previousLongTaskCount);
      previousLongTaskCount = longTasksNow.count;
      const { rawSamples, ...frameSummary } = frame;
      frameSamplesForAggregate.push(...rawSamples);
      probeResults.push({
        id: probe.id,
        label: probe.label,
        viewpoint: probe,
        camera,
        frame: frameSummary,
        longTaskCount: probeLongTaskCount,
        render,
      });
    }

    const longTasks = await readLongTasks(page);
    const memory = await readMemory(page, cdp);
    const initialStartup = await readStartupTiming(page, appReadyMs);
    const consoleErrorCount = consoleMessages.filter((message) => message.type === "error").length + pageErrors.length;
    const consoleWarningCount = consoleMessages.filter((message) => message.type === "warning").length;
    const errors = [
      ...consoleMessages.filter((message) => message.type === "error").map((message) => message.text),
      ...pageErrors,
    ].slice(0, 20);
    const warnings = consoleMessages.filter((message) => message.type === "warning").map((message) => message.text).slice(0, 20);
    const lastRender = probeResults.length > 0 ? probeResults[probeResults.length - 1].render : await readRenderInfo(page);
    const anyCameraApplied = probeResults.some((probeResult) => probeResult.camera.applied);
    const perfHookAvailable = await page.evaluate(() => {
      const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
      return Boolean(hook && typeof hook === "object");
    });
    const world = await readWorldInfo(page);

    await context.close();

    const startupSamplesMs = [initialStartup.startupMs];
    for (let index = 0; index < 4; index += 1) {
      startupSamplesMs.push(await measureStartupAttempt(options));
    }
    const startup = {
      ...initialStartup,
      startupMs: medianNumber(startupSamplesMs),
      samplesMs: startupSamplesMs,
      measurementCount: startupSamplesMs.length,
    };

    return {
      schemaVersion: 1,
      kind: "uva-browser-perf-probe",
      status: "ok",
      startedAt,
      completedAt: new Date().toISOString(),
      targetUrl: options.url,
      browser: {
        name: "chromium",
        version: browser.version(),
        headless: options.headless,
      },
      viewport: {
        width: options.width,
        height: options.height,
        deviceScaleFactor: 1,
      },
      startup,
      frame: summarizeFrames(frameSamplesForAggregate),
      longTasks,
      memory,
      network,
      console: {
        errorCount: consoleErrorCount,
        warningCount: consoleWarningCount,
        errors,
        warnings,
      },
      hooks: {
        perfHookAvailable,
        cameraControlAvailable: anyCameraApplied,
        rendererInfoAvailable: lastRender.available,
      },
      render: lastRender,
      world,
      probes: probeResults,
      probeCount: probeResults.length,
    };
  } finally {
    if (browser) await browser.close();
  }
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  try {
    const result = await runProbe(options);
    await writeJson(options.out, result);
    globalThis.console.log(`browser perf probe written to ${options.out}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint = message.includes("Executable doesn't exist") || message.includes("browserType.launch")
      ? " Playwright Chromium is unavailable; run `npx playwright install chromium` in this worktree."
      : "";
    const failure = {
      schemaVersion: 1,
      kind: "uva-browser-perf-probe",
      status: "error",
      startedAt: new Date().toISOString(),
      targetUrl: options.url,
      error: `${message}${hint}`,
    };
    try {
      await writeJson(options.out, failure);
    } catch (writeError) {
      globalThis.console.error(`browser perf probe artifact write failed: ${writeError instanceof Error ? writeError.message : String(writeError)}`);
    }
    globalThis.console.error(`browser perf probe failed: ${message}${hint}`);
    process.exitCode = 1;
  }
}

main();
