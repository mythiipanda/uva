import { describe, expect, it } from "vitest";
import {
  chromiumLaunchSettings,
  inferWebGLBackend,
  isKnownSoftwareRenderer,
  playwrightLaunchOptions,
  validateGpuProvenance,
  type WebGLProofProvenance,
} from "../scripts/lib/browser-proof-runtime.mjs";

const d3d11Renderer = "ANGLE (NVIDIA, NVIDIA GeForce RTX 2070 Super (0x00001E91) Direct3D11 vs_5_0 ps_5_0, D3D11)";
const swiftShaderRenderer = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)";

function webgl(renderer: string, backend: WebGLProofProvenance["backend"]): WebGLProofProvenance {
  return {
    available: true,
    vendor: "Google Inc. (NVIDIA)",
    renderer,
    version: "WebGL 2.0",
    backend,
    softwareRenderer: isKnownSoftwareRenderer(renderer),
    error: null,
  };
}

describe("browser proof runtime", () => {
  it("uses the measured Windows D3D11 launch seam without Playwright's disable-gpu default", () => {
    const settings = chromiumLaunchSettings({ headless: true, gpuBackend: "d3d11", platform: "win32" });
    expect(settings.args).toEqual(["--use-angle=d3d11", "--ignore-gpu-blocklist"]);
    expect(settings.ignoreDefaultArgs).toEqual(["--disable-gpu"]);
    expect(playwrightLaunchOptions(settings)).toEqual({
      headless: true,
      args: ["--use-angle=d3d11", "--ignore-gpu-blocklist"],
      ignoreDefaultArgs: ["--disable-gpu"],
    });
  });

  it("leaves default browser behavior explicit and non-Windows D3D11 requests non-invasive", () => {
    expect(chromiumLaunchSettings({ headless: true, gpuBackend: "default", platform: "win32" }).args).toEqual([]);
    expect(chromiumLaunchSettings({ headless: true, gpuBackend: "d3d11", platform: "linux" }).args).toEqual([]);
  });

  it("classifies the exact measured SwiftShader and D3D11 renderer strings", () => {
    expect(inferWebGLBackend(swiftShaderRenderer)).toBe("swiftshader");
    expect(isKnownSoftwareRenderer(swiftShaderRenderer)).toBe(true);
    expect(inferWebGLBackend(d3d11Renderer)).toBe("d3d11");
    expect(isKnownSoftwareRenderer(d3d11Renderer)).toBe(false);
  });

  it("accepts validated non-software D3D11 provenance and rejects software or backend mismatches", () => {
    expect(validateGpuProvenance(webgl(d3d11Renderer, "d3d11"), { requiredBackend: "d3d11" })).toEqual([]);
    expect(validateGpuProvenance(webgl(swiftShaderRenderer, "swiftshader"), { requiredBackend: "d3d11" }).join("\n")).toContain("software");
    expect(validateGpuProvenance(webgl(d3d11Renderer, "vulkan"), { requiredBackend: "d3d11" }).join("\n")).toContain("requested GPU backend");
  });
});
