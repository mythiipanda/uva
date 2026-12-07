export const PHASE_C_MATRIX_VERSION: string;
export interface PerfAttributionBatchMatrixEntry {
  id: string;
  quality: "high" | "auto";
  productionAttribution: "off" | "ring" | "timing";
  productionAttributionCapacity: number;
  trace: "off" | "attrib-light" | "attrib-deep";
  traversalPrewarm: boolean;
  warmupMs: number;
  sampleMs: number;
  settleMs: number;
  movementMs: number;
  gpuBackend?: "default" | "d3d11" | "nvidia-egl" | "nvidia-vulkan";
  expectedSha: string | null;
}
export interface PerfAttributionBatchMatrix {
  schemaVersion: 1;
  kind: "uva-perf-attribution-batch-matrix";
  matrixVersion: string;
  semantics: Record<string, unknown>;
  entries: PerfAttributionBatchMatrixEntry[];
}
export function buildPhaseCMatrix(expectedSha?: string | null, gpuBackend?: "default" | "d3d11" | "nvidia-egl" | "nvidia-vulkan"): PerfAttributionBatchMatrix;
export function validateBatchMatrix(matrix: unknown, expectedSha?: string | null): string[];
export function buildBatchPlan(input: { matrix: PerfAttributionBatchMatrix; outDir: string; port: number; execute: boolean }): any;
export function validateExactCleanCommit(expectedSha: string): { head: string; cleanTracked: true };
export function main(argv?: string[]): Promise<any>;
