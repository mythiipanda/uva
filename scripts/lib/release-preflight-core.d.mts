export interface GitResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error: string | null;
}

export type GitRunner = (cwd: string, args: string[], input?: string) => GitResult;

export interface IgnoredEvaluation {
  ignored: Set<string> | null;
  error: string | null;
}

export type IgnoredEvaluator = (candidates: string[], contents: string) => IgnoredEvaluation | Promise<IgnoredEvaluation>;

export interface ReleasePreflightDependencies {
  runGit?: GitRunner;
  evaluateIgnored?: IgnoredEvaluator;
}

export interface ReleasePreflightOptions {
  expectedSha: string | null;
  proof: string | null;
  perf: string | null;
  requirePrebuilt: boolean;
  errors: string[];
}

export interface ParsedReleasePreflightArgs extends ReleasePreflightOptions {
  help: boolean;
}

export interface PreflightCheckResult {
  ok: boolean;
  [key: string]: unknown;
}

export interface ReleasePreflightResult {
  schemaVersion: number;
  ok: boolean;
  failures: string[];
  expectedSha: string | null;
  options: {
    proof: string | null;
    perf: string | null;
    requirePrebuilt: boolean;
  };
  checks: Record<string, PreflightCheckResult>;
}

export const USAGE: string;

export function parseArgs(argv: string[]): ParsedReleasePreflightArgs;

export function evaluateIgnoredWithGit(candidates: string[], contents: string): Promise<IgnoredEvaluation>;

export function isKnownSoftwareRenderer(renderer: string | null | undefined): boolean;

export function runPreflight(
  root: string,
  options: ReleasePreflightOptions,
  dependencies?: ReleasePreflightDependencies,
): Promise<ReleasePreflightResult>;
