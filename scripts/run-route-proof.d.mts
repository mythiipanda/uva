export interface ParsedRunRouteProofArgs {
  mode: "integration" | "release";
  gpuBackend: "default" | "d3d11";
  artifactRetention: "canonical" | "canonical-plus-review" | "all";
  outDir: string | null;
  rawOutDir: string | null;
  port: number;
  expectedSha: string | null;
  allowNonReleaseProvenance: boolean;
  help: boolean;
}

export interface ManagedGitInfo {
  branch: string;
  sha: string;
  dirty: boolean;
}

export declare function runRouteProofUsage(): string;
export declare function parseRunRouteProofArgs(argv: string[], cwd?: string): ParsedRunRouteProofArgs;
export declare function provenanceGate(options: Pick<ParsedRunRouteProofArgs, "expectedSha" | "allowNonReleaseProvenance">, git: ManagedGitInfo): {
  allowed: boolean;
  evidenceLabel: "exact-clean-commit" | "explicit-non-release-provenance-diagnostic" | "rejected-non-release-provenance";
  problems: string[];
};
export declare function runManagedRouteProof(options: ParsedRunRouteProofArgs): Promise<unknown>;
