import os from "node:os";

const KNOWN_SOFTWARE_RENDERER_PATTERN = /swiftshader|llvmpipe|software rasteri[sz]er|software render(?:er|ing)?|basic rasteri[sz]er|basic render driver/i;

export function isKnownSoftwareRenderer(renderer) {
  return typeof renderer === "string" && KNOWN_SOFTWARE_RENDERER_PATTERN.test(renderer);
}

export function inferWebGLBackend(renderer) {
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

export function chromiumLaunchSettings(options = {}) {
  const headless = options.headless ?? true;
  const gpuBackend = options.gpuBackend ?? "default";
  const platform = options.platform ?? process.platform;
  const args = [];
  const ignoreDefaultArgs = [];
  if (gpuBackend === "d3d11" && platform === "win32") {
    args.push("--use-angle=d3d11", "--ignore-gpu-blocklist");
    if (headless) ignoreDefaultArgs.push("--disable-gpu");
  }
  return Object.freeze({
    headless,
    gpuBackend,
    platform,
    args: Object.freeze(args),
    ignoreDefaultArgs: Object.freeze(ignoreDefaultArgs),
  });
}

export function playwrightLaunchOptions(settings) {
  const launchOptions = { headless: settings.headless };
  if (settings.args.length > 0) launchOptions.args = [...settings.args];
  if (settings.ignoreDefaultArgs.length > 0) launchOptions.ignoreDefaultArgs = [...settings.ignoreDefaultArgs];
  return launchOptions;
}

export function hostProvenance(env = process.env) {
  const cpus = os.cpus();
  const machineLabel = env.UVA_PERF_MACHINE_LABEL?.trim() ?? "";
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

export async function readWebGLProvenance(page) {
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
      const debugRendererInfo = gl.getExtension("WEBGL_debug_renderer_info");
      const parameterReads = [];
      if (debugRendererInfo) {
        parameterReads.push(
          { target: "vendor", key: debugRendererInfo.UNMASKED_VENDOR_WEBGL, fallbackOnly: false },
          { target: "renderer", key: debugRendererInfo.UNMASKED_RENDERER_WEBGL, fallbackOnly: false },
        );
      }
      parameterReads.push(
        { target: "vendor", key: gl.VENDOR, fallbackOnly: true },
        { target: "renderer", key: gl.RENDERER, fallbackOnly: true },
        { target: "version", key: gl.VERSION, fallbackOnly: false },
      );
      for (const read of parameterReads) {
        try {
          const value = gl.getParameter(read.key);
          const stringValue = typeof value === "string" && value.trim().length > 0 ? value : null;
          if (!read.fallbackOnly || result[read.target] === null) result[read.target] = stringValue;
        } catch {
          if (!read.fallbackOnly || result[read.target] === null) result[read.target] = null;
        }
      }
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

export function validateGpuProvenance(webgl, options = {}) {
  const problems = [];
  if (!webgl || webgl.available !== true) {
    problems.push(`WebGL provenance is unavailable${webgl?.error ? ` (${webgl.error})` : ""}`);
    return problems;
  }
  if (!webgl.vendor || !webgl.renderer || !webgl.version) problems.push("WebGL vendor, renderer, or version is missing");
  if (webgl.softwareRenderer !== false) problems.push(`software or unknown WebGL renderer is not valid proof evidence (${webgl.renderer ?? "unavailable"})`);
  if (webgl.backend === "unavailable" || webgl.backend === "unknown") problems.push(`WebGL backend is ${webgl.backend}`);
  if (options.requiredBackend && webgl.backend !== options.requiredBackend) {
    problems.push(`requested GPU backend ${options.requiredBackend} but measured backend is ${webgl.backend}`);
  }
  return problems;
}

export async function readBrowserProofProvenance(browser, page, launchSettings) {
  return {
    name: "chromium",
    version: browser.version(),
    headless: launchSettings.headless,
    gpuBackendRequested: launchSettings.gpuBackend,
    launchArgs: [...launchSettings.args],
    ignoreDefaultArgs: [...launchSettings.ignoreDefaultArgs],
    host: hostProvenance(),
    webgl: await readWebGLProvenance(page),
  };
}
