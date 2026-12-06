export interface ChromiumLaunchSettings {
  headless: boolean;
  gpuBackend: "default" | "d3d11";
  platform: string;
  args: readonly string[];
  ignoreDefaultArgs: readonly string[];
}

export interface ChromiumLaunchOptionsInput {
  headless?: boolean;
  gpuBackend?: "default" | "d3d11";
  platform?: string;
}

export interface WebGLProofProvenance {
  available: boolean;
  vendor: string | null;
  renderer: string | null;
  version: string | null;
  backend: "unavailable" | "swiftshader" | "llvmpipe" | "software" | "d3d11" | "d3d9" | "metal" | "vulkan" | "opengl" | "unknown";
  softwareRenderer: boolean | null;
  error: string | null;
}

export interface HostProofProvenance {
  os: {
    platform: string;
    release: string;
    arch: string;
    version: string | null;
  };
  cpu: {
    model: string | null;
    logicalProcessors: number;
  };
  memory: {
    totalBytes: number;
  };
  machineLabel: string | null;
}

export interface BrowserProofProvenance {
  name: "chromium";
  version: string;
  headless: boolean;
  gpuBackendRequested: "default" | "d3d11";
  launchArgs: string[];
  ignoreDefaultArgs: string[];
  host: HostProofProvenance;
  webgl: WebGLProofProvenance;
}

export declare function isKnownSoftwareRenderer(renderer: unknown): boolean;
export declare function inferWebGLBackend(renderer: unknown): WebGLProofProvenance["backend"];
export declare function chromiumLaunchSettings(options?: ChromiumLaunchOptionsInput): ChromiumLaunchSettings;
export declare function playwrightLaunchOptions(settings: ChromiumLaunchSettings): {
  headless: boolean;
  args?: string[];
  ignoreDefaultArgs?: string[];
};
export declare function hostProvenance(env?: NodeJS.ProcessEnv): HostProofProvenance;
export declare function readWebGLProvenance(page: unknown): Promise<WebGLProofProvenance>;
export declare function validateGpuProvenance(webgl: WebGLProofProvenance | null | undefined, options?: { requiredBackend?: string }): string[];
export declare function readBrowserProofProvenance(browser: unknown, page: unknown, launchSettings: ChromiumLaunchSettings): Promise<BrowserProofProvenance>;
