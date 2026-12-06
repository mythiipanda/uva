export declare const ROUTE_PROOF_ARTIFACT_RETENTION_MODES: readonly ["canonical", "canonical-plus-review", "all"];
export declare const ROUTE_PROOF_CONTACT_TILE_WIDTH: number;
export declare const ROUTE_PROOF_CONTACT_TILE_HEIGHT: number;
export declare const ROUTE_PROOF_CONTINUITY_CROP: Readonly<{ x0: number; y0: number; x1: number; y1: number }>;
export declare const ROUTE_PROOF_KEY_FRAME_INDEXES: Readonly<Record<string, readonly number[]>>;

export type RouteProofArtifactRetention = "canonical" | "canonical-plus-review" | "all";

export interface RouteProofRetentionDecision {
  keyFrame: boolean;
  failure: boolean;
  canonical: boolean;
  raw: boolean;
  retentionClass: "canonical-failure" | "canonical-key" | "canonical-all" | "raw-only" | "omitted-passing-non-key";
  omissionReason: string | null;
}

export interface RouteProofFrameArtifact {
  captureId: string;
  sequenceId: string;
  frameIndex: number;
  orderedFrameNumber: number;
  keyFrame: boolean;
  failure: boolean;
  failureReasons: string[];
  retentionClass: string;
  canonicalPath: string | null;
  rawPath: string | null;
  omissionReason: string | null;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
}

export interface RouteProofDerivativeArtifact {
  kind: string;
  derivativeNotGateEvidence: true;
  path: string;
  bytes: number;
  sha256: string;
  [key: string]: unknown;
}

export interface RouteProofArtifactManifest {
  schemaVersion: "route-proof-artifact-manifest/v1";
  generatedAt: string;
  artifactRole: "canonical-route-sequence-proof";
  retention: Record<string, unknown>;
  totals: Record<string, number>;
  frames: RouteProofFrameArtifact[];
  derivatives: RouteProofDerivativeArtifact[];
}

export interface RouteProofScreenshotAnalysis {
  width: number;
  height: number;
  lowerForegroundOrangeShare: number;
  lowerForegroundOrangePixels: number;
  avatarCorridorOrangeShare: number;
  avatarCorridorOrangePixels: number;
  metricDefinition: string;
  reviewTileJpegBase64: string | null;
  continuityCropWebpBase64: string | null;
  continuityCropMimeType: string | null;
}

export declare function routeProofCaptureKey(captureId: string, sequenceId: string): string;
export declare function routeProofFrameFileName(frameIndex: number): string;
export declare function routeProofKeyFramesFor(captureId: string, sequenceId: string): readonly number[];
export declare function isRouteProofKeyFrame(captureId: string, sequenceId: string, frameIndex: number): boolean;
export declare function sha256Hex(buffer: Uint8Array): string;
export declare function relativeArtifactPath(root: string, filePath: string): string;
export declare function decideRouteProofFrameRetention(options: {
  captureId: string;
  sequenceId: string;
  frameIndex: number;
  failed?: boolean;
  artifactRetention?: RouteProofArtifactRetention;
  rawOutDir?: string | null;
}): RouteProofRetentionDecision;
export declare function writeRouteProofFrameArtifacts(options: {
  outDir: string;
  rawOutDir: string | null;
  captureId: string;
  sequenceId: string;
  frameIndex: number;
  decision: RouteProofRetentionDecision;
  buffer: Uint8Array;
}): Promise<{
  canonicalPath: string | null;
  rawPath: string | null;
  writeTimingMs: { canonical: number; raw: number; total: number };
}>;
export declare function analyzeRouteProofScreenshot(
  analysisPage: unknown,
  screenshot: Uint8Array,
  options?: { includeReviewTile?: boolean; includeContinuityCrop?: boolean },
): Promise<RouteProofScreenshotAnalysis>;
export declare function writeRouteProofContactSheets(
  browser: unknown,
  sheetGroups: Array<{ captureId: string; sequenceId: string; tiles: Array<{ label: string; jpegBase64: string; frameRef: string }> }>,
  outDir: string,
): Promise<{ derivatives: RouteProofDerivativeArtifact[]; elapsedMs: number }>;
export declare function createRouteProofArtifactManifest(options: {
  generatedAt: string;
  artifactRetention: RouteProofArtifactRetention;
  rawOutDir: string | null;
  frames: RouteProofFrameArtifact[];
  derivatives: RouteProofDerivativeArtifact[];
}): RouteProofArtifactManifest;
export declare function validateRouteProofArtifactManifest(manifest: unknown): string[];
