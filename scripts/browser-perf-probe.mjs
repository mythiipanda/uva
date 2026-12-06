import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";
import { isKnownSoftwareRenderer } from "./lib/release-preflight-core.mjs";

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
  {
    id: "vegetation-close",
    label: "Vegetation close",
    position: { x: -38.4, y: 7, z: 235.5 },
    target: { x: -41.9, y: 5, z: 237.9 },
    yaw: Math.PI / 2,
    pitch: -0.08,
  },
]);

const MOVING_PROBE = Object.freeze({
  id: "moving-lawn-sprint",
  label: "Moving Lawn sprint",
  position: { x: 0, y: 7, z: -48 },
  target: { x: 0, y: 4, z: -110 },
  yaw: 0,
  pitch: -0.06,
});

function usage() {
  return [
    "Usage: node scripts/browser-perf-probe.mjs --url=<url> --out=<path> [options]",
    "Options:",
    "  --warmup-ms=<ms>       Scene warmup duration, default 2500",
    "  --sample-ms=<ms>       Frame sampling duration per probe, default 1800",
    "  --settle-ms=<ms>       Settle duration after each viewpoint, default 350",
    "  --movement-ms=<ms>     Moving-camera frame sampling duration, default 6000",
    "  --quality=<auto|high>  Quality preference seeded before app boot, default auto",
    "  --viewport=<WxH>       Browser viewport, default 1280x720",
    "  --headless=<boolean>   Launch Chromium headless, default true",
    "  --gpu-backend=<default|d3d11>",
    "                         Chromium GPU backend preference, default default",
    "  --timeout-ms=<ms>      Navigation and selector timeout, default 15000",
    "Environment:",
    "  UVA_PERF_MACHINE_LABEL Optional non-sensitive machine label recorded in provenance",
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
    movementMs: 6000,
    quality: "auto",
    width: 1280,
    height: 720,
    headless: true,
    gpuBackend: "default",
    timeoutMs: 45000,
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
    else if (name === "movement-ms") options.movementMs = positiveInteger(value, name);
    else if (name === "timeout-ms") options.timeoutMs = positiveInteger(value, name);
    else if (name === "quality") {
      if (value !== "auto" && value !== "high") throw new Error(`quality must be auto or high, got ${value}`);
      options.quality = value;
    } else if (name === "headless") {
      if (value !== "true" && value !== "false") throw new Error(`headless must be true or false, got ${value}`);
      options.headless = value === "true";
    } else if (name === "gpu-backend") {
      if (value !== "default" && value !== "d3d11") throw new Error(`gpu-backend must be default or d3d11, got ${value}`);
      options.gpuBackend = value;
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

async function installProbeState(context, qualityPreference) {
  await context.addInitScript((quality) => {
    try {
      globalThis.localStorage?.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: {
            qualityPreference: quality,
            season: "autumn",
            timeOfDay: "day",
            sound: false,
            reducedMotion: true,
            firstPerson: true,
          },
          customization: {
            displayName: "Perf",
            skinTone: "#C68642",
            shirtColor: "#E57200",
            pantsColor: "#232D4B",
            hat: "cap",
          },
          discoveredLandmarks: [],
          foundMarks: [],
        },
      }));
      globalThis.localStorage?.setItem("uva-simulator:save", JSON.stringify({
        version: 4,
        savedAt: new Date(0).toISOString(),
        progress: {
          discoveredLandmarks: [],
          foundSevenMarks: [],
          unlockedGlide: false,
          unlockedFoamSaber: false,
          bestTimesMs: {},
          betaBridgePaintIndex: 0,
        },
        gameplay: {
          sevenAwakened: false,
          bucketCompleted: [],
          paintsApplied: 0,
          saberTags: 0,
          saberComboBest: 0,
          emotesUsed: [],
          runsCompleted: [],
          eventsAttended: [],
          echoesFound: [],
          traditionsHonored: [],
          hecklersRepelled: 0,
        },
      }));
    } catch (error) {
      void error;
    }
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
  }, qualityPreference);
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

async function readLongTasks(page, windowStartMs = null, windowEndMs = null) {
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
  const tasks = result.tasks.filter((task) => {
    if (!Number.isFinite(task.durationMs) || task.durationMs < 0) return false;
    if (windowStartMs !== null && task.startTimeMs < windowStartMs) return false;
    if (windowEndMs !== null && task.startTimeMs >= windowEndMs) return false;
    return true;
  });
  return {
    ...summarizeLongTasks(tasks),
    observerError: result.observerError,
  };
}

async function performanceNow(page) {
  return await page.evaluate(() => globalThis.performance?.now() ?? 0);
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
      textureBytes: null,
      shadowBytes: null,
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
        textureBytes: null,
        shadowBytes: null,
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
      const renderSection = info.render && typeof info.render === "object" ? info.render : {};
      const memorySection = info.memory && typeof info.memory === "object" ? info.memory : {};
      const drawCalls = numberOrNull(info.drawCalls ?? info.calls ?? renderSection.drawCalls ?? renderSection.calls);
      const triangles = numberOrNull(info.triangles ?? renderSection.triangles);
      const geometries = numberOrNull(info.geometries ?? memorySection.geometries);
      const textures = numberOrNull(info.textures ?? memorySection.textures);
      const programs = numberOrNull(Array.isArray(info.programs) ? info.programs.length : info.programs);
      const textureBytes = numberOrNull(info.textureBytes ?? info.textureMemoryBytes);
      const shadowBytes = numberOrNull(info.shadowBytes ?? info.shadowMemoryBytes);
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
          textureBytes,
          shadowBytes,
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
        textureBytes,
        shadowBytes,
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

async function readQualityStatus(page) {
  return await page.evaluate(async () => {
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (!hook || typeof hook !== "object" || typeof hook.getQualityStatus !== "function") {
      return { available: false, reason: "quality status hook unavailable", status: null };
    }
    try {
      const status = await hook.getQualityStatus();
      if (!status || typeof status !== "object") {
        return { available: false, reason: "quality status hook did not return an object", status: null };
      }
      return { available: true, reason: null, status: { ...status } };
    } catch (error) {
      return {
        available: false,
        reason: error instanceof Error ? error.message : String(error),
        status: null,
      };
    }
  });
}

async function readPlayer(page) {
  return await page.evaluate(async () => {
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (!hook || typeof hook !== "object" || typeof hook.getPlayer !== "function") return null;
    try {
      const player = await hook.getPlayer();
      if (!player || typeof player !== "object") return null;
      const numeric = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
      const x = numeric(player.x);
      const y = numeric(player.y);
      const z = numeric(player.z);
      const yaw = numeric(player.yaw);
      if (x === null || y === null || z === null) return null;
      return { x, y, z, yaw };
    } catch {
      return null;
    }
  });
}

async function readMemoryLight(page) {
  return await page.evaluate(() => {
    const memory = globalThis.performance ? globalThis.performance.memory : null;
    if (!memory) {
      return {
        usedJSHeapSizeBytes: 0,
        totalJSHeapSizeBytes: 0,
        jsHeapSizeLimitBytes: null,
        source: "unavailable",
      };
    }
    return {
      usedJSHeapSizeBytes: Number(memory.usedJSHeapSize) || 0,
      totalJSHeapSizeBytes: Number(memory.totalJSHeapSize) || 0,
      jsHeapSizeLimitBytes: Number(memory.jsHeapSizeLimit) || null,
      source: "performance.memory",
    };
  });
}

function memoryWindow(before, after) {
  return {
    before,
    after,
    growthBytes: after.usedJSHeapSizeBytes - before.usedJSHeapSizeBytes,
  };
}

function networkSnapshot(network) {
  return {
    requestCount: network.requestCount,
    finishedCount: network.finishedCount,
    failedCount: network.failedCount,
    totalEncodedBytes: network.totalEncodedBytes,
  };
}

function networkDelta(before, after) {
  return {
    requestCount: Math.max(0, after.requestCount - before.requestCount),
    finishedCount: Math.max(0, after.finishedCount - before.finishedCount),
    failedCount: Math.max(0, after.failedCount - before.failedCount),
    totalEncodedBytes: Math.max(0, after.totalEncodedBytes - before.totalEncodedBytes),
  };
}

function phaseConsoleSummary(consoleMessages, pageErrors, startWallMs, endWallMs) {
  const inWindow = (entry) => entry.atWallMs >= startWallMs && entry.atWallMs <= endWallMs;
  const consoleErrors = consoleMessages.filter((message) => message.type === "error" && inWindow(message)).map((message) => message.text);
  const consoleWarnings = consoleMessages.filter((message) => message.type === "warning" && inWindow(message)).map((message) => message.text);
  const phasePageErrors = pageErrors.filter((entry) => inWindow(entry)).map((entry) => entry.text);
  return {
    errorCount: consoleErrors.length + phasePageErrors.length,
    warningCount: consoleWarnings.length,
    consoleErrorCount: consoleErrors.length,
    pageErrorCount: phasePageErrors.length,
    errors: [...consoleErrors, ...phasePageErrors].slice(0, 20),
    consoleErrors: consoleErrors.slice(0, 20),
    pageErrors: phasePageErrors.slice(0, 20),
    warnings: consoleWarnings.slice(0, 20),
  };
}

function shadowBytesForQuality(status) {
  const level = status && typeof status === "object" ? status.activeLevel : null;
  if (level === "high") return 2048 * 2048 * 4;
  if (level === "medium") return 1024 * 1024 * 4;
  return 0;
}

function estimateRenderMemory(render, qualityStatus) {
  const finiteOrNull = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  const textureCount = Math.max(0, finiteOrNull(render.textures) ?? 0);
  const profileShadowBytes = shadowBytesForQuality(qualityStatus);
  const shadowBytes = finiteOrNull(render.shadowBytes) ?? profileShadowBytes;
  const shadowTextureCount = shadowBytes > 0 ? 1 : 0;
  const auxiliaryTextureCount = Math.max(0, textureCount - shadowTextureCount);
  const textureBytes = finiteOrNull(render.textureBytes) ?? auxiliaryTextureCount * 1024 * 1024;
  const source = finiteOrNull(render.textureBytes) !== null && finiteOrNull(render.shadowBytes) !== null
    ? "hook"
    : finiteOrNull(render.textureBytes) !== null || finiteOrNull(render.shadowBytes) !== null
      ? "mixed-hook-profile"
      : "quality-profile-proxy";
  return {
    textureBytes,
    shadowBytes,
    totalBytes: textureBytes + shadowBytes,
    source,
    auxiliaryTextureCount,
    bytesPerAuxiliaryTexture: finiteOrNull(render.textureBytes) === null ? 1024 * 1024 : null,
  };
}

function withMemoryEstimate(render, qualityStatus) {
  return {
    ...render,
    memoryEstimate: estimateRenderMemory(render, qualityStatus),
  };
}

async function sampleQualitySeries(page, durationMs, intervalMs = 250) {
  return await page.evaluate(async ({ sampleDurationMs, sampleIntervalMs }) => {
    const readStatus = async () => {
      const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
      if (!hook || typeof hook !== "object" || typeof hook.getQualityStatus !== "function") return null;
      const status = await hook.getQualityStatus();
      return status && typeof status === "object" ? { ...status } : null;
    };
    const startedAt = globalThis.performance.now();
    const series = [];
    while (globalThis.performance.now() - startedAt < sampleDurationMs) {
      const now = globalThis.performance.now();
      series.push({
        atMs: Math.max(0, now - startedAt),
        timeMs: now,
        status: await readStatus(),
      });
      await new Promise((resolve) => globalThis.setTimeout(resolve, sampleIntervalMs));
    }
    return series;
  }, { sampleDurationMs: durationMs, sampleIntervalMs: intervalMs });
}

const QUALITY_LEVEL_ORDER = Object.freeze({ low: 0, medium: 1, high: 2 });

function qualityTransitionKey(status) {
  if (!status || typeof status !== "object") return null;
  return {
    activeLevel: status.activeLevel ?? null,
    resolutionScale: Number.isFinite(Number(status.resolutionScale)) ? Number(status.resolutionScale) : null,
  };
}

function sameQualityTransitionKey(a, b) {
  if (a === null || b === null) return false;
  return a.activeLevel === b.activeLevel && Math.abs((a.resolutionScale ?? 0) - (b.resolutionScale ?? 0)) < 0.001;
}

function computeQualityTransitions(series) {
  const transitions = [];
  let previous = null;
  series.forEach((entry, index) => {
    const current = qualityTransitionKey(entry.status);
    if (current === null) return;
    if (previous !== null && !sameQualityTransitionKey(previous.key, current)) {
      transitions.push({
        index,
        atMs: Number(entry.atMs) || 0,
        before: previous.key,
        after: current,
      });
    }
    previous = { key: current };
  });
  return transitions;
}

function transitionIsDowngrade(transition) {
  const beforeLevel = QUALITY_LEVEL_ORDER[transition.before.activeLevel] ?? -1;
  const afterLevel = QUALITY_LEVEL_ORDER[transition.after.activeLevel] ?? -1;
  return afterLevel < beforeLevel || (transition.after.resolutionScale ?? 1) < (transition.before.resolutionScale ?? 1) - 0.001;
}

function qualityAdaptationObserved(initialStatus, finalStatus, transitions) {
  if (transitions.some(transitionIsDowngrade)) return true;
  if (!initialStatus || !finalStatus) return false;
  const initialLevel = QUALITY_LEVEL_ORDER[initialStatus.activeLevel] ?? -1;
  const finalLevel = QUALITY_LEVEL_ORDER[finalStatus.activeLevel] ?? -1;
  const levelDropped = finalLevel >= 0 && initialLevel >= 0 && finalLevel < initialLevel;
  const scaleDropped = Number(finalStatus.resolutionScale) < Number(initialStatus.resolutionScale) - 0.001;
  return finalStatus.reason === "performance-pressure" && (levelDropped || scaleDropped);
}

async function readShadowLatticeStatus(page) {
  return await page.evaluate(async () => {
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (!hook || typeof hook !== "object") return { available: false, reason: "perf hook unavailable", info: null };
    try {
      const value =
        typeof hook.getShadowLatticeInfo === "function"
          ? await hook.getShadowLatticeInfo()
          : typeof hook.getShadowInfo === "function"
            ? await hook.getShadowInfo()
            : (hook.shadowLatticeInfo ?? hook.shadowInfo ?? null);
      if (!value || typeof value !== "object") {
        return { available: false, reason: "shadow/lattice diagnostic hook unavailable", info: null };
      }
      return { available: true, reason: null, info: { ...value } };
    } catch (error) {
      return {
        available: false,
        reason: error instanceof Error ? error.message : String(error),
        info: null,
      };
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

function chromiumLaunchSettings(options) {
  const args = [];
  const ignoreDefaultArgs = [];
  if (options.gpuBackend === "d3d11" && process.platform === "win32") {
    args.push("--use-angle=d3d11", "--ignore-gpu-blocklist");
    if (options.headless) ignoreDefaultArgs.push("--disable-gpu");
  }
  return Object.freeze({
    headless: options.headless,
    gpuBackend: options.gpuBackend,
    args: Object.freeze(args),
    ignoreDefaultArgs: Object.freeze(ignoreDefaultArgs),
  });
}

function playwrightLaunchOptions(settings) {
  const launchOptions = { headless: settings.headless };
  if (settings.args.length > 0) launchOptions.args = [...settings.args];
  if (settings.ignoreDefaultArgs.length > 0) launchOptions.ignoreDefaultArgs = [...settings.ignoreDefaultArgs];
  return launchOptions;
}

function launchChromium(settings) {
  return chromium.launch(playwrightLaunchOptions(settings));
}

function hostProvenance() {
  const cpus = os.cpus();
  const machineLabel = process.env.UVA_PERF_MACHINE_LABEL?.trim() ?? "";
  let osVersion;
  try {
    osVersion = typeof os.version === "function" ? os.version() : null;
  } catch {
    osVersion = null;
  }
  return {
    os: {
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      version: osVersion,
    },
    cpu: {
      model: cpus.length > 0 ? cpus[0].model : null,
      logicalProcessors: cpus.length,
    },
    memory: {
      totalBytes: os.totalmem(),
    },
    machineLabel: machineLabel.length > 0 ? machineLabel.slice(0, 120) : null,
  };
}

function inferWebGLBackend(renderer) {
  if (typeof renderer !== "string" || renderer.length === 0) return "unavailable";
  const normalized = renderer.toLowerCase();
  if (normalized.includes("swiftshader")) return "swiftshader";
  if (normalized.includes("llvmpipe")) return "llvmpipe";
  if (isKnownSoftwareRenderer(renderer)) return "software";
  if (/direct3d\s*11|\bd3d11\b/i.test(renderer)) return "d3d11";
  if (/direct3d\s*9|\bd3d9\b/i.test(renderer)) return "d3d9";
  if (/\bmetal\b/i.test(renderer)) return "metal";
  if (/\bvulkan\b/i.test(renderer)) return "vulkan";
  if (/opengl(?:\s+es)?/i.test(renderer)) return "opengl";
  return "unknown";
}

async function readWebGLProvenance(page) {
  const raw = await page.evaluate(() => {
    const result = {
      available: false,
      vendor: null,
      renderer: null,
      version: null,
      error: null,
    };
    try {
      const canvas = globalThis.document?.createElement("canvas");
      if (!canvas) {
        result.error = "document canvas creation is unavailable";
        return result;
      }
      const contextOptions = { failIfMajorPerformanceCaveat: false };
      const gl =
        canvas.getContext("webgl2", contextOptions) ??
        canvas.getContext("webgl", contextOptions) ??
        canvas.getContext("experimental-webgl", contextOptions);
      if (!gl) {
        result.error = "WebGL context creation failed";
        return result;
      }
      const parameter = (key) => {
        try {
          const value = gl.getParameter(key);
          return typeof value === "string" && value.trim().length > 0 ? value : null;
        } catch {
          return null;
        }
      };
      const debugRendererInfo = gl.getExtension("WEBGL_debug_renderer_info");
      if (debugRendererInfo) {
        result.vendor = parameter(debugRendererInfo.UNMASKED_VENDOR_WEBGL);
        result.renderer = parameter(debugRendererInfo.UNMASKED_RENDERER_WEBGL);
      }
      result.vendor ??= parameter(gl.VENDOR);
      result.renderer ??= parameter(gl.RENDERER);
      result.version = parameter(gl.VERSION);
      result.available = result.renderer !== null && result.version !== null;
      if (!result.available) result.error = "WebGL renderer or version parameter is unavailable";
      try {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      } catch (error) {
        void error;
      }
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error);
    }
    return result;
  });
  const renderer = typeof raw.renderer === "string" ? raw.renderer : null;
  return {
    available: raw.available === true,
    vendor: typeof raw.vendor === "string" ? raw.vendor : null,
    renderer,
    version: typeof raw.version === "string" ? raw.version : null,
    backend: raw.available === true ? inferWebGLBackend(renderer) : "unavailable",
    softwareRenderer: renderer === null ? null : isKnownSoftwareRenderer(renderer),
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

async function measureStartupAttempt(options, launchSettings) {
  const startupBrowser = await launchChromium(launchSettings);
  try {
    const context = await startupBrowser.newContext({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
    });
    try {
      await installProbeState(context, options.quality);
      const page = await context.newPage();
      page.setDefaultTimeout(options.timeoutMs);
      const consoleErrors = [];
      const startupPageErrors = [];
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text().slice(0, 500));
      });
      page.on("pageerror", (error) => {
        startupPageErrors.push(error instanceof Error ? error.message : String(error));
      });
      const startedWallMs = Date.now();
      await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
      const enterButton = page.getByRole("button", { name: /enter (?:the )?grounds/i });
      const enterVisible = await enterButton.first().waitFor({ state: "visible", timeout: options.timeoutMs }).then(() => true).catch(() => false);
      if (enterVisible) await enterButton.first().click({ timeout: options.timeoutMs });
      await page.locator("canvas").first().waitFor({ state: "attached", timeout: options.timeoutMs });
      await page.evaluate(async () => {
        await new Promise((resolve) => {
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve));
        });
      });
      const canvasReadyMs = await page.evaluate(() => globalThis.__UVA_PERF_PROBE_STATE__?.appReadyMs ?? null);
      return {
        startupMs: canvasReadyMs ?? Date.now() - startedWallMs,
        consoleErrors,
        pageErrors: startupPageErrors,
      };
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
  const launchSettings = chromiumLaunchSettings(options);
  const host = hostProvenance();
  try {
    browser = await launchChromium(launchSettings);
    const browserVersion = browser.version();
    const context = await browser.newContext({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: 1,
    });
    await installProbeState(context, options.quality);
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
        atWallMs: Date.now(),
      });
    });
    page.on("pageerror", (error) => {
      pageErrors.push({
        text: error instanceof Error ? error.message : String(error),
        atWallMs: Date.now(),
      });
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

    const initialNetwork = networkSnapshot(network);
    const navigationStartedWallMs = Date.now();
    await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });

    const enterGrounds = { buttonFound: false, clicked: false, method: null, error: null };
    const enterButton = page.getByRole("button", { name: /enter (?:the )?grounds/i });
    const enterVisible = await enterButton.first().waitFor({ state: "visible", timeout: options.timeoutMs }).then(() => true).catch(() => false);
    if (enterVisible) {
      enterGrounds.buttonFound = true;
      try {
        await enterButton.first().click({ timeout: 15000 });
        enterGrounds.clicked = true;
        enterGrounds.method = "locator";
      } catch (error) {
        // Under heavy renderer load Playwright's actionability checks can time out
        // even though the button is present and enabled. A DOM-level click still
        // dispatches a real click event, so use it as a fallback and record the path.
        try {
          const domClicked = await enterButton.first().evaluate((element) => {
            if (!(element instanceof globalThis.HTMLButtonElement) || element.disabled) return false;
            element.click();
            return true;
          });
          if (domClicked) {
            enterGrounds.clicked = true;
            enterGrounds.method = "dom-evaluate";
          } else {
            throw error;
          }
        } catch (fallbackError) {
          const text = `Enter Grounds click failed: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`;
          enterGrounds.error = text;
          pageErrors.push({ text, atWallMs: Date.now() });
        }
      }
    } else {
      enterGrounds.error = "Enter the Grounds button was not found";
    }
    if (enterGrounds.clicked) {
      const menuGone = await enterButton
        .first()
        .waitFor({ state: "detached", timeout: Math.max(options.warmupMs, 4000) })
        .then(() => true)
        .catch(() => false);
      enterGrounds.menuDismissed = menuGone;
      if (!menuGone) {
        const text = "Enter Grounds menu did not dismiss after click";
        enterGrounds.error = text;
        pageErrors.push({ text, atWallMs: Date.now() });
      }
    }

    await page.locator("canvas").first().waitFor({ state: "attached", timeout: options.timeoutMs });
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve));
      });
    });
    const appReadyMs = Date.now() - navigationStartedWallMs;
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(options.warmupMs);

    const startupEndWallMs = Date.now();
    const startupEndPerfMs = await performanceNow(page);
    const initialStartup = await readStartupTiming(page, appReadyMs);
    const startupMemory = await readMemoryLight(page);
    const initialQuality = await readQualityStatus(page);
    const startupLongTasks = await readLongTasks(page, 0, startupEndPerfMs);
    const startupPhase = {
      id: "startup",
      kind: "startup",
      label: "Startup and warmup",
      startedAtWallMs: navigationStartedWallMs,
      endedAtWallMs: startupEndWallMs,
      startedAtMs: 0,
      endedAtMs: startupEndPerfMs,
      durationMs: startupEndWallMs - navigationStartedWallMs,
      timing: {
        startedAtWallMs: navigationStartedWallMs,
        endedAtWallMs: startupEndWallMs,
        startedAtMs: 0,
        endedAtMs: startupEndPerfMs,
        durationMs: startupEndWallMs - navigationStartedWallMs,
      },
      frame: null,
      render: null,
      memory: {
        before: startupMemory,
        after: startupMemory,
        growthBytes: 0,
      },
      quality: {
        before: initialQuality,
        after: initialQuality,
      },
      longTasks: startupLongTasks,
      network: networkDelta(initialNetwork, networkSnapshot(network)),
      console: phaseConsoleSummary(consoleMessages, pageErrors, navigationStartedWallMs, startupEndWallMs),
    };

    const probeResults = [];
    const frameSamplesForAggregate = [];
    for (const probe of DEFAULT_PROBES) {
      const camera = await applyViewpoint(page, probe);
      await page.waitForTimeout(options.settleMs);
      await resetRenderMeasurements(page);
      const sampleStartWallMs = Date.now();
      const sampleStartPerfMs = await performanceNow(page);
      const sampleStartNetwork = networkSnapshot(network);
      const memoryBefore = await readMemoryLight(page);
      const qualityBefore = await readQualityStatus(page);
      const frame = await sampleFrames(page, options.sampleMs);
      const sampleEndWallMs = Date.now();
      const sampleEndPerfMs = await performanceNow(page);
      const memoryAfter = await readMemoryLight(page);
      const qualityAfter = await readQualityStatus(page);
      const longTasks = await readLongTasks(page, sampleStartPerfMs, sampleEndPerfMs);
      const qualityForEstimate = qualityAfter.status ?? qualityBefore.status ?? { activeLevel: "high" };
      const render = withMemoryEstimate(await readRenderInfo(page), qualityForEstimate);
      const sampleEndNetwork = networkSnapshot(network);
      frameSamplesForAggregate.push(...frame.rawSamples);
      probeResults.push({
        id: probe.id,
        label: probe.label,
        kind: "static",
        viewpoint: probe,
        camera,
        frame,
        longTaskCount: longTasks.count,
        longTasks,
        memory: memoryWindow(memoryBefore, memoryAfter),
        quality: {
          before: qualityBefore,
          after: qualityAfter,
        },
        network: networkDelta(sampleStartNetwork, sampleEndNetwork),
        console: phaseConsoleSummary(consoleMessages, pageErrors, sampleStartWallMs, sampleEndWallMs),
        render,
        timing: {
          startedAtWallMs: sampleStartWallMs,
          endedAtWallMs: sampleEndWallMs,
          startedAtMs: sampleStartPerfMs,
          endedAtMs: sampleEndPerfMs,
          durationMs: sampleEndWallMs - sampleStartWallMs,
        },
      });
    }

    const movementCamera = await applyViewpoint(page, MOVING_PROBE);
    await page.waitForTimeout(options.settleMs);
    await resetRenderMeasurements(page);
    const movementMemoryBefore = await readMemory(page, cdp);
    const movementQualityBefore = await readQualityStatus(page);
    const movementPlayerBefore = await readPlayer(page);
    const shadowLatticeBefore = await readShadowLatticeStatus(page);
    const movementStartWallMs = Date.now();
    const movementStartPerfMs = await performanceNow(page);
    const movementStartNetwork = networkSnapshot(network);
    let movementFrame;
    let movementQualitySeries;
    let movementInputError = null;
    try {
      await page.keyboard.down("Shift");
      await page.keyboard.down("w");
      try {
        const framePromise = sampleFrames(page, options.movementMs);
        const qualitySeriesPromise = sampleQualitySeries(page, options.movementMs);
        [movementFrame, movementQualitySeries] = await Promise.all([framePromise, qualitySeriesPromise]);
      } finally {
        await page.keyboard.up("w");
        await page.keyboard.up("Shift");
      }
    } catch (error) {
      movementInputError = error instanceof Error ? error.message : String(error);
      movementFrame = {
        ...summarizeFrames([]),
        rawSamples: [],
        elapsedMs: 0,
        unsupported: true,
      };
      movementQualitySeries = [];
    }
    const movementEndWallMs = Date.now();
    const movementEndPerfMs = await performanceNow(page);
    const movementQualityAfter = await readQualityStatus(page);
    const movementPlayerAfter = await readPlayer(page);
    const movementMemoryAfter = await readMemory(page, cdp);
    const shadowLatticeAfter = await readShadowLatticeStatus(page);
    const movementLongTasks = await readLongTasks(page, movementStartPerfMs, movementEndPerfMs);
    const movementQualityForEstimate = movementQualityAfter.status ?? movementQualityBefore.status ?? { activeLevel: "high" };
    const movementRender = withMemoryEstimate(await readRenderInfo(page), movementQualityForEstimate);
    const movementEndNetwork = networkSnapshot(network);
    const movementTransitions = computeQualityTransitions(movementQualitySeries);
    const finalFiveSecondStartMs = Math.max(0, options.movementMs - 5000);
    const finalFiveSecondTransitionCount = movementTransitions.filter((transition) => transition.atMs >= finalFiveSecondStartMs).length;
    const displacementMeters = movementPlayerBefore && movementPlayerAfter
      ? Math.hypot(movementPlayerAfter.x - movementPlayerBefore.x, movementPlayerAfter.z - movementPlayerBefore.z)
      : 0;
    const displacement3DMeters = movementPlayerBefore && movementPlayerAfter
      ? Math.hypot(
        movementPlayerAfter.x - movementPlayerBefore.x,
        movementPlayerAfter.y - movementPlayerBefore.y,
        movementPlayerAfter.z - movementPlayerBefore.z,
      )
      : 0;
    const movement = {
      id: MOVING_PROBE.id,
      label: MOVING_PROBE.label,
      kind: "movement",
      viewpoint: MOVING_PROBE,
      camera: movementCamera,
      input: {
        method: "playwright-keyboard",
        keys: ["ShiftLeft", "KeyW"],
        error: movementInputError,
      },
      movementMs: options.movementMs,
      postWarmup: true,
      frame: movementFrame,
      displacementMeters,
      displacement3DMeters,
      player: {
        before: movementPlayerBefore,
        after: movementPlayerAfter,
      },
      memory: memoryWindow(movementMemoryBefore, movementMemoryAfter),
      quality: {
        before: movementQualityBefore,
        after: movementQualityAfter,
        series: movementQualitySeries,
        transitions: movementTransitions,
        adaptationObserved: qualityAdaptationObserved(initialQuality.status, movementQualityAfter.status, movementTransitions),
        finalFiveSecondTransitionCount,
      },
      shadowLattice: {
        available: shadowLatticeBefore.available || shadowLatticeAfter.available,
        reason: shadowLatticeBefore.reason ?? shadowLatticeAfter.reason,
        before: shadowLatticeBefore,
        after: shadowLatticeAfter,
        qualityTransitionCount: movementTransitions.length,
      },
      longTaskCount: movementLongTasks.count,
      longTasks: movementLongTasks,
      network: networkDelta(movementStartNetwork, movementEndNetwork),
      console: phaseConsoleSummary(consoleMessages, pageErrors, movementStartWallMs, movementEndWallMs),
      render: movementRender,
      timing: {
        startedAtWallMs: movementStartWallMs,
        endedAtWallMs: movementEndWallMs,
        startedAtMs: movementStartPerfMs,
        endedAtMs: movementEndPerfMs,
        durationMs: movementEndWallMs - movementStartWallMs,
      },
    };

    const longTasks = await readLongTasks(page);
    const memory = movementMemoryAfter;
    const finalQuality = movementQualityAfter;
    const world = await readWorldInfo(page);
    const perfHookAvailable = await page.evaluate(() => {
      const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
      return Boolean(hook && typeof hook === "object");
    });
    const browserNetwork = networkSnapshot(network);
    const webgl = await readWebGLProvenance(page);
    const phases = [
      startupPhase,
      ...probeResults.map((probeResult) => ({
        id: `probe:${probeResult.id}`,
        kind: "static",
        probeId: probeResult.id,
        label: probeResult.label,
        timing: probeResult.timing,
        durationMs: probeResult.timing.durationMs,
        frame: probeResult.frame,
        render: probeResult.render,
        memory: probeResult.memory,
        quality: probeResult.quality,
        longTasks: probeResult.longTasks,
        network: probeResult.network,
        console: probeResult.console,
      })),
      {
        id: `movement:${movement.id}`,
        kind: "movement",
        probeId: movement.id,
        label: movement.label,
        timing: movement.timing,
        durationMs: movement.timing.durationMs,
        frame: movement.frame,
        render: movement.render,
        memory: movement.memory,
        quality: movement.quality,
        longTasks: movement.longTasks,
        network: movement.network,
        console: movement.console,
      },
    ];

    await context.close();

    const startupAttempts = [{ startupMs: initialStartup.startupMs, consoleErrors: [], pageErrors: [] }];
    for (let index = 0; index < 4; index += 1) {
      startupAttempts.push(await measureStartupAttempt(options, launchSettings));
    }
    const startupSamplesMs = startupAttempts.map((attempt) => attempt.startupMs);
    const startupAttemptConsoleErrors = startupAttempts.flatMap((attempt) => attempt.consoleErrors);
    const startupAttemptPageErrors = startupAttempts.flatMap((attempt) => attempt.pageErrors);
    startupPhase.console.errorCount += startupAttemptConsoleErrors.length + startupAttemptPageErrors.length;
    startupPhase.console.consoleErrorCount += startupAttemptConsoleErrors.length;
    startupPhase.console.pageErrorCount += startupAttemptPageErrors.length;
    startupPhase.console.consoleErrors.push(...startupAttemptConsoleErrors);
    startupPhase.console.pageErrors.push(...startupAttemptPageErrors);
    startupPhase.console.errors.push(...startupAttemptConsoleErrors, ...startupAttemptPageErrors);
    startupPhase.console.consoleErrors = startupPhase.console.consoleErrors.slice(0, 20);
    startupPhase.console.pageErrors = startupPhase.console.pageErrors.slice(0, 20);
    startupPhase.console.errors = startupPhase.console.errors.slice(0, 20);
    const startup = {
      ...initialStartup,
      startupMs: medianNumber(startupSamplesMs),
      samplesMs: startupSamplesMs,
      measurementCount: startupSamplesMs.length,
    };

    const mainConsoleErrors = consoleMessages.filter((message) => message.type === "error").map((message) => message.text);
    const mainPageErrors = pageErrors.map((entry) => entry.text);
    const consoleErrorCount = mainConsoleErrors.length + mainPageErrors.length + startupAttemptConsoleErrors.length + startupAttemptPageErrors.length;
    const consoleWarningCount = consoleMessages.filter((message) => message.type === "warning").length;
    const errors = [...mainConsoleErrors, ...mainPageErrors, ...startupAttemptConsoleErrors, ...startupAttemptPageErrors].slice(0, 20);
    const warnings = consoleMessages.filter((message) => message.type === "warning").map((message) => message.text).slice(0, 20);
    const anyCameraApplied = probeResults.some((probeResult) => probeResult.camera.applied) || movement.camera.applied;

    return {
      schemaVersion: 1,
      kind: "uva-browser-perf-probe",
      status: "ok",
      startedAt,
      completedAt: new Date().toISOString(),
      targetUrl: options.url,
      browser: {
        name: "chromium",
        version: browserVersion,
        headless: options.headless,
        launch: {
          headless: launchSettings.headless,
          gpuBackend: launchSettings.gpuBackend,
          args: [...launchSettings.args],
          ignoreDefaultArgs: [...launchSettings.ignoreDefaultArgs],
        },
        webgl,
      },
      host,
      viewport: {
        width: options.width,
        height: options.height,
        deviceScaleFactor: 1,
      },
      quality: {
        requested: options.quality,
        seededBeforeBoot: true,
        storageKey: "uva-simulator:interface",
        initial: initialQuality,
        final: finalQuality,
      },
      startup,
      frame: summarizeFrames(frameSamplesForAggregate),
      longTasks,
      memory,
      network: browserNetwork,
      console: {
        errorCount: consoleErrorCount,
        warningCount: consoleWarningCount,
        consoleErrorCount: mainConsoleErrors.length + startupAttemptConsoleErrors.length,
        pageErrorCount: mainPageErrors.length + startupAttemptPageErrors.length,
        errors,
        consoleErrors: [...mainConsoleErrors, ...startupAttemptConsoleErrors].slice(0, 20),
        pageErrors: [...mainPageErrors, ...startupAttemptPageErrors].slice(0, 20),
        warnings,
      },
      hooks: {
        perfHookAvailable,
        cameraControlAvailable: anyCameraApplied,
        rendererInfoAvailable: movementRender.available,
      },
      render: movementRender,
      world,
      probes: probeResults,
      probeCount: probeResults.length,
      movement,
      phases,
      environment: {
        enterGrounds,
      },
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
