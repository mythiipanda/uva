export interface ParsedRouteProofArgs {
  mode: "focused" | "integration" | "release";
  gpuBackend: "default" | "d3d11";
  sequences: string[] | null;
  frames: "all" | "key";
  withControl: boolean;
  artifactRetention: "canonical" | "canonical-plus-review" | "all";
  rawOutDir: string | null;
  parallelism: number;
  help: boolean;
  url: string | null;
  outDir: string | null;
}

export declare function routeProofUsage(): string;
export declare function parseRouteProofArgs(argv: string[], cwd?: string): ParsedRouteProofArgs;
