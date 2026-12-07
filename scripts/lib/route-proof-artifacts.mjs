import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export const ROUTE_PROOF_ARTIFACT_RETENTION_MODES = Object.freeze(["canonical", "canonical-plus-review", "all"]);
export const ROUTE_PROOF_CONTACT_TILE_WIDTH = 320;
export const ROUTE_PROOF_CONTACT_TILE_HEIGHT = 200;
export const ROUTE_PROOF_CONTINUITY_CROP = Object.freeze({ x0: 0.1, y0: 0.28, x1: 0.9, y1: 1 });
export const ROUTE_PROOF_COMPOSITION_THRESHOLDS = Object.freeze({
  fullFrameNearBlackShare: 0.25,
  lowerForegroundLowVarianceDarkCellShare: 0.25,
  nearBlackLuminance: 12,
  darkLuminance: 30,
  lowVarianceCellStdDev: 12,
  cellSizePixels: 32,
});

export const ROUTE_PROOF_KEY_FRAME_INDEXES = Object.freeze({
  "proof-hidden/lawn-to-south-lawn-nau": Object.freeze([0, 2, 6, 11]),
  "proof-hidden/central-to-corner-threshold": Object.freeze([0, 6, 14, 19]),
  "proof-hidden/control-south-walk": Object.freeze([0, 3]),
  "proof-hidden/central-to-mccormick-residential-edge-v1": Object.freeze([0, 6, 17, 22, 26, 29, 32]),
  "proof-hidden/mccormick-residential-court-loop-v1": Object.freeze([0, 3, 8, 11, 14, 19]),
  "proof-hidden/central-to-scott-stadium-v1": Object.freeze([0, 5, 20, 31, 35, 40]),
  "proof-hidden/central-to-jpj-arena-v1": Object.freeze([0, 5, 13, 26, 38, 57, 63]),
  "proof-hidden/central-to-observatory-hill-v1": Object.freeze([0, 5, 20, 50, 88, 100]),
  "normal-control/control-south-walk": Object.freeze([0, 3]),
});

export function routeProofCaptureKey(captureId, sequenceId) {
  return `${captureId}/${sequenceId}`;
}

export function routeProofFrameFileName(frameIndex) {
  return `${String(frameIndex + 1).padStart(2, "0")}-frame.png`;
}

export function routeProofKeyFramesFor(captureId, sequenceId) {
  return ROUTE_PROOF_KEY_FRAME_INDEXES[routeProofCaptureKey(captureId, sequenceId)] ?? [];
}

export function isRouteProofKeyFrame(captureId, sequenceId, frameIndex) {
  return routeProofKeyFramesFor(captureId, sequenceId).includes(frameIndex);
}

export function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function relativeArtifactPath(root, filePath) {
  return path.relative(root, filePath).split(path.sep).join("/");
}

export function decideRouteProofFrameRetention(options) {
  const keyFrame = isRouteProofKeyFrame(options.captureId, options.sequenceId, options.frameIndex);
  const failure = options.failed === true;
  const retentionMode = options.artifactRetention ?? "canonical";
  if (!ROUTE_PROOF_ARTIFACT_RETENTION_MODES.includes(retentionMode)) {
    throw new Error(`unknown artifact retention mode ${retentionMode}`);
  }
  const canonical = failure || keyFrame || retentionMode === "all";
  const raw = options.rawOutDir != null;
  let retentionClass;
  let omissionReason = null;
  if (failure) retentionClass = "canonical-failure";
  else if (keyFrame) retentionClass = "canonical-key";
  else if (retentionMode === "all") retentionClass = "canonical-all";
  else if (raw) retentionClass = "raw-only";
  else {
    retentionClass = "omitted-passing-non-key";
    omissionReason = "passing non-key frame; original lossless capture was measured and SHA-256 hashed, but canonical retention policy keeps only key/failure frames";
  }
  return Object.freeze({ keyFrame, failure, canonical, raw, retentionClass, omissionReason });
}

async function writeBufferEnsured(filePath, buffer) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, buffer);
}

export async function writeRouteProofFrameArtifacts(options) {
  const canonicalPath = options.decision.canonical
    ? relativeArtifactPath(options.outDir, path.join(options.outDir, "frames", options.captureId, options.sequenceId, routeProofFrameFileName(options.frameIndex)))
    : null;
  const rawPath = options.decision.raw
    ? relativeArtifactPath(options.rawOutDir, path.join(options.rawOutDir, options.captureId, options.sequenceId, routeProofFrameFileName(options.frameIndex)))
    : null;
  let canonicalWriteMs = 0;
  let rawWriteMs = 0;
  if (canonicalPath) {
    const started = Date.now();
    const filePath = path.join(options.outDir, canonicalPath);
    await writeBufferEnsured(filePath, options.buffer);
    canonicalWriteMs = Date.now() - started;
  }
  if (rawPath) {
    const started = Date.now();
    const filePath = path.join(options.rawOutDir, rawPath);
    await writeBufferEnsured(filePath, options.buffer);
    rawWriteMs = Date.now() - started;
  }
  return {
    canonicalPath,
    rawPath,
    writeTimingMs: {
      canonical: canonicalWriteMs,
      raw: rawWriteMs,
      total: canonicalWriteMs + rawWriteMs,
    },
  };
}

export async function analyzeRouteProofScreenshot(analysisPage, screenshot, options = {}) {
  return analysisPage.evaluate(async ({ pngBase64, includeReviewTile, includeContinuityCrop }) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const measuredRegions = [];
    for (const region of [
      { id: "lower", x0f: 0, y0f: 0.55, x1f: 1, y1f: 1 },
      { id: "corridor", x0f: 0.28, y0f: 0.45, x1f: 0.72, y1f: 0.98 },
      { id: "full", x0f: 0, y0f: 0, x1f: 1, y1f: 1 },
    ]) {
      const x0 = Math.floor(image.width * region.x0f), x1 = Math.ceil(image.width * region.x1f);
      const y0 = Math.floor(image.height * region.y0f), y1 = Math.ceil(image.height * region.y1f);
      const width = x1 - x0;
      const height = y1 - y0;
      const data = context.getImageData(x0, y0, width, height).data;
      let orange = 0, samples = 0, nearBlack = 0, dark = 0;
      const cells = region.id === "lower" ? new Map() : null;
      for (let index = 0; index < data.length; index += 4) {
        const r8 = data[index] ?? 0, g8 = data[index + 1] ?? 0, b8 = data[index + 2] ?? 0;
        const r = r8 / 255, g = g8 / 255, b = b8 / 255;
        const luminance = 0.2126 * r8 + 0.7152 * g8 + 0.0722 * b8;
        if (r > 0.65 && g > 0.2 && g < 0.62 && b < 0.12 && r > g * 1.45) orange += 1;
        if (luminance < 12) nearBlack += 1;
        if (luminance < 30) dark += 1;
        if (cells) {
          const pixel = index / 4;
          const x = pixel % width;
          const y = Math.floor(pixel / width);
          const key = `${Math.floor(x / 32)},${Math.floor(y / 32)}`;
          if (!cells.has(key)) cells.set(key, { count: 0, dark: 0, sum: 0, sumSquares: 0 });
          const cell = cells.get(key);
          cell.count += 1;
          cell.dark += luminance < 30 ? 1 : 0;
          cell.sum += luminance;
          cell.sumSquares += luminance * luminance;
        }
        samples += 1;
      }
      let lowVarianceCells = 0;
      let lowVarianceDarkCells = 0;
      let cellCount = 0;
      if (cells) {
        for (const cell of cells.values()) {
          if (cell.count < 16) continue;
          const mean = cell.sum / cell.count;
          const variance = Math.max(0, cell.sumSquares / cell.count - mean * mean);
          const stdDev = Math.sqrt(variance);
          cellCount += 1;
          if (stdDev < 12) {
            lowVarianceCells += 1;
            if (mean < 30) lowVarianceDarkCells += 1;
          }
        }
      }
      measuredRegions.push({
        id: region.id,
        orangePixels: orange,
        sampleCount: samples,
        share: samples ? orange / samples : 0,
        nearBlackPixels: nearBlack,
        nearBlackShare: samples ? nearBlack / samples : 0,
        darkPixels: dark,
        darkShare: samples ? dark / samples : 0,
        lowVarianceCellShare: cellCount ? lowVarianceCells / cellCount : null,
        lowVarianceDarkCellShare: cellCount ? lowVarianceDarkCells / cellCount : null,
        cellCount,
      });
    }
    const lower = measuredRegions[0];
    const corridor = measuredRegions[1];
    const full = measuredRegions[2];
    const result = {
      width: image.width,
      height: image.height,
      lowerForegroundOrangeShare: Number(lower.share.toFixed(5)),
      lowerForegroundOrangePixels: lower.orangePixels,
      avatarCorridorOrangeShare: Number(corridor.share.toFixed(5)),
      avatarCorridorOrangePixels: corridor.orangePixels,
      fullFrameNearBlackShare: Number(full.nearBlackShare.toFixed(5)),
      lowerForegroundNearBlackShare: Number(lower.nearBlackShare.toFixed(5)),
      avatarCorridorNearBlackShare: Number(corridor.nearBlackShare.toFixed(5)),
      lowerForegroundDarkLumaShare: Number(lower.darkShare.toFixed(5)),
      avatarCorridorDarkLumaShare: Number(corridor.darkShare.toFixed(5)),
      lowerForegroundLowVarianceCellShare: lower.lowVarianceCellShare === null ? null : Number(lower.lowVarianceCellShare.toFixed(5)),
      lowerForegroundLowVarianceDarkCellShare: lower.lowVarianceDarkCellShare === null ? null : Number(lower.lowVarianceDarkCellShare.toFixed(5)),
      compositionMetricDefinition: "luminance is Rec.709 over 0..255; near-black <12, dark <30; lower foreground y 0.55..1 is divided into 32 px cells and low-variance dark cells have stddev <12 plus mean <30",
      reviewTileJpegBase64: null,
      continuityCropWebpBase64: null,
      continuityCropMimeType: null,
    };
    if (includeReviewTile) {
      const tile = globalThis.document.createElement("canvas");
      tile.width = 320;
      tile.height = 200;
      const tileContext = tile.getContext("2d");
      if (!tileContext) throw new Error("no contact-sheet tile canvas context");
      tileContext.drawImage(image, 0, 0, tile.width, tile.height);
      const dataUrl = tile.toDataURL("image/jpeg", 0.82);
      result.reviewTileJpegBase64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
    }
    if (includeContinuityCrop) {
      const sx = Math.floor(image.width * 0.1);
      const sy = Math.floor(image.height * 0.28);
      const sw = Math.ceil(image.width * 0.9) - sx;
      const sh = Math.ceil(image.height * 1) - sy;
      const crop = globalThis.document.createElement("canvas");
      crop.width = sw;
      crop.height = sh;
      const cropContext = crop.getContext("2d");
      if (!cropContext) throw new Error("no continuity-crop canvas context");
      cropContext.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
      const dataUrl = crop.toDataURL("image/webp", 0.95);
      const match = dataUrl.match(/^data:([^;]+);base64,(.*)$/);
      if (match) {
        result.continuityCropMimeType = match[1];
        result.continuityCropWebpBase64 = match[2];
      }
    }
    return result;
  }, {
    pngBase64: screenshot.toString("base64"),
    includeReviewTile: options.includeReviewTile === true,
    includeContinuityCrop: options.includeContinuityCrop === true,
  });
}

export async function writeRouteProofContactSheets(browser, sheetGroups, outDir) {
  if (sheetGroups.length === 0) return { derivatives: [], elapsedMs: 0 };
  const started = Date.now();
  const page = await browser.newPage();
  await page.goto("about:blank");
  const derivatives = [];
  try {
    for (const group of sheetGroups) {
      const rendered = await page.evaluate(async (sheet) => {
        const tileWidth = 320;
        const tileHeight = 200;
        const labelHeight = 22;
        const titleHeight = 34;
        const columns = Math.min(4, sheet.tiles.length);
        const rows = Math.ceil(sheet.tiles.length / columns);
        const canvas = globalThis.document.createElement("canvas");
        canvas.width = columns * tileWidth;
        canvas.height = titleHeight + rows * (tileHeight + labelHeight);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("no contact-sheet canvas context");
        context.fillStyle = "#101522";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#f7f1de";
        context.font = "16px sans-serif";
        context.textBaseline = "middle";
        context.fillText(`${sheet.captureId}/${sheet.sequenceId} — derivative review index, not gate evidence`, 10, titleHeight / 2);
        await Promise.all(sheet.tiles.map(async (tile, index) => {
          const image = new globalThis.Image();
          image.src = `data:image/jpeg;base64,${tile.jpegBase64}`;
          await image.decode();
          const column = index % columns;
          const row = Math.floor(index / columns);
          const x = column * tileWidth;
          const y = titleHeight + row * (tileHeight + labelHeight);
          context.drawImage(image, x, y, tileWidth, tileHeight);
          context.fillStyle = "rgba(16, 21, 34, 0.9)";
          context.fillRect(x, y + tileHeight, tileWidth, labelHeight);
          context.fillStyle = "#f7f1de";
          context.font = "12px sans-serif";
          context.fillText(tile.label, x + 6, y + tileHeight + labelHeight / 2);
        }));
        return {
          width: canvas.width,
          height: canvas.height,
          dataUrl: canvas.toDataURL("image/jpeg", 0.84),
        };
      }, {
        captureId: group.captureId,
        sequenceId: group.sequenceId,
        tiles: group.tiles,
      });
      const match = rendered.dataUrl.match(/^data:image\/jpeg;base64,(.*)$/);
      if (!match) throw new Error("contact-sheet canvas did not produce JPEG data");
      const buffer = Buffer.from(match[1], "base64");
      const fileName = `${group.captureId}-${group.sequenceId}-contact-sheet.jpg`;
      const filePath = path.join(outDir, "review", "contact-sheets", fileName);
      await writeBufferEnsured(filePath, buffer);
      derivatives.push({
        kind: "contact-sheet",
        derivativeNotGateEvidence: true,
        captureId: group.captureId,
        sequenceId: group.sequenceId,
        path: relativeArtifactPath(outDir, filePath),
        bytes: buffer.length,
        sha256: sha256Hex(buffer),
        width: rendered.width,
        height: rendered.height,
        tileWidth: ROUTE_PROOF_CONTACT_TILE_WIDTH,
        tileHeight: ROUTE_PROOF_CONTACT_TILE_HEIGHT,
        frameCount: group.tiles.length,
        sourceFrames: group.tiles.map((tile) => tile.frameRef),
      });
    }
  } finally {
    await page.close();
  }
  return { derivatives, elapsedMs: Date.now() - started };
}

export function createRouteProofArtifactManifest(options) {
  const frames = options.frames.map((frame) => ({ ...frame }));
  const derivatives = options.derivatives.map((derivative) => ({ ...derivative }));
  const canonicalImageBytes = frames.reduce((sum, frame) => sum + (frame.canonicalPath ? frame.bytes : 0), 0);
  const rawImageBytes = frames.reduce((sum, frame) => sum + (frame.rawPath ? frame.bytes : 0), 0);
  const derivativeBytes = derivatives.reduce((sum, derivative) => sum + derivative.bytes, 0);
  return {
    schemaVersion: "route-proof-artifact-manifest/v1",
    generatedAt: options.generatedAt,
    artifactRole: "canonical-route-sequence-proof",
    retention: {
      mode: options.artifactRetention,
      policy: "canonical package retains machine JSON, full-size lossless key frames, every failure frame, and labeled review derivatives; passing non-key originals are represented by hash/metrics and are omitted unless raw output is explicitly requested",
      rawOutDir: options.rawOutDir,
      keyFrameIndexesZeroBased: ROUTE_PROOF_KEY_FRAME_INDEXES,
      measurementInput: "all pixel metrics and hashes are computed from original lossless PNG capture buffers before compression or retention decisions",
    },
    totals: {
      capturedFrames: frames.length,
      canonicalFrames: frames.filter((frame) => frame.canonicalPath).length,
      rawFrames: frames.filter((frame) => frame.rawPath).length,
      omittedFrames: frames.filter((frame) => !frame.canonicalPath && !frame.rawPath).length,
      canonicalImageBytes,
      rawImageBytes,
      derivativeBytes,
      measuredImageAndDerivativeBytes: canonicalImageBytes + derivativeBytes,
    },
    frames,
    derivatives,
  };
}

export function validateRouteProofArtifactManifest(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== "object") return ["manifest is not an object"];
  if (manifest.schemaVersion !== "route-proof-artifact-manifest/v1") problems.push("unexpected manifest schemaVersion");
  if (!Array.isArray(manifest.frames) || manifest.frames.length === 0) problems.push("manifest frames are missing");
  for (const [index, frame] of (manifest.frames ?? []).entries()) {
    const label = `frames[${index}]`;
    if (typeof frame.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(frame.sha256)) problems.push(`${label}.sha256 is missing or invalid`);
    if (!Number.isInteger(frame.bytes) || frame.bytes < 1) problems.push(`${label}.bytes is missing or invalid`);
    if (!Number.isInteger(frame.width) || frame.width < 1 || !Number.isInteger(frame.height) || frame.height < 1) problems.push(`${label} dimensions are missing or invalid`);
    if (typeof frame.retentionClass !== "string" || frame.retentionClass.length === 0) problems.push(`${label}.retentionClass is missing`);
    if (!frame.canonicalPath && !frame.rawPath && typeof frame.omissionReason !== "string") problems.push(`${label} has neither an artifact path nor an explicit omission reason`);
    if (frame.failure === true && !frame.canonicalPath) problems.push(`${label} is a failure frame without canonical full-size retention`);
  }
  for (const [index, derivative] of (manifest.derivatives ?? []).entries()) {
    const label = `derivatives[${index}]`;
    if (derivative.derivativeNotGateEvidence !== true) problems.push(`${label} is not explicitly labeled derivative-not-gate-evidence`);
    if (typeof derivative.path !== "string" || typeof derivative.sha256 !== "string" || !Number.isInteger(derivative.bytes)) problems.push(`${label} lacks path, hash, or bytes`);
  }
  return problems;
}
