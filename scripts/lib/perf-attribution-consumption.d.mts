export const PRODUCTION_ATTRIBUTION_KIND: "uva-production-perf-attribution";
export const PRODUCTION_ATTRIBUTION_SCHEMA_VERSION: 1;
export const PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS: number;
export const PRODUCTION_PHASE_IDS: readonly string[];
export const PRODUCTION_COUNTER_IDS: readonly string[];
export function isRecord(value: unknown): value is Record<string, unknown>;
export function validProductionAttributionSample(value: unknown): boolean;
export function joinProductionAttributionSamples(callbackTimestampsMs: unknown, productionSamples: unknown): {
  frames: Array<Record<string, unknown>>;
  health: Record<string, unknown>;
};
export function productionEvidenceForDropout(productionAttribution: unknown, frameIndex: number): Record<string, unknown>;
export function classifyProductionAttributionEvidence(sample: unknown, excessMs: number, joinKind?: string): Record<string, unknown> | null;
export function classifyDropoutEvidenceDecision(input: Record<string, unknown>): {
  category: string;
  confidence: string;
  releaseMeaning: string;
  reasons: string[];
};
