import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeRgbaPixels,
  compareMetrics,
  hardCaptureFailures,
} from "../scripts/visual-critique-metrics.mjs";
import { ensureReferenceCache, loadReferenceRegistry } from "../scripts/visual-critique-references.mjs";

function solidImage(width, height, rgba) {
  const data = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    data.set(rgba, pixel * 4);
  }
  return { data, width, height };
}

function splitImage(width, height) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      if (y < height / 2) data.set([80, 140, 220, 255], offset);
      else data.set([90 + (x % 2) * 110, 70, 38, 255], offset);
    }
  }
  return { data, width, height };
}

describe("visual critique registry", () => {
  it("commits public-source provenance and licenses for the five required UVA views", async () => {
    const registry = await loadReferenceRegistry();
    const ids = registry.views.map((view) => view.id);
    expect(ids).toEqual(expect.arrayContaining([
      "new-cabell-walkway",
      "central-lawn",
      "commerce-rouss-robertson",
      "engineering-way",
      "mccormick-residential",
    ]));
    for (const view of registry.views) {
      expect(view.reference.downloadUrl).toMatch(/^https:\/\//);
      expect(view.reference.sourcePageUrl).toMatch(/^https:\/\//);
      expect(view.reference.license).toBeTruthy();
      expect(view.reference.publicSourceNote).toContain("not vendored");
      expect(Number.isFinite(view.capture.x)).toBe(true);
      expect(Number.isFinite(view.capture.z)).toBe(true);
    }
  });
});

describe("deterministic visual metrics", () => {
  it("produces repeatable spatial/material measurements", () => {
    const image = splitImage(64, 40);
    const first = analyzeRgbaPixels(image);
    const second = analyzeRgbaPixels({ data: new Uint8Array(image.data), width: 64, height: 40 });
    expect(first).toEqual(second);
    expect(first.width).toBe(64);
    expect(first.edges.density).toBeGreaterThan(0);
    expect(first.texture.highFrequencyMean).toBeGreaterThan(0);
    expect(first.proportions.skyShare).toBeGreaterThan(0.4);
    expect(first.proportions.buildingShare).toBeGreaterThan(0);
    expect(first.colorHistogram.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 4);
  });

  it("distinguishes flat blank captures from structured captures", () => {
    const flat = analyzeRgbaPixels(solidImage(64, 40, [120, 120, 120, 255]));
    const structured = analyzeRgbaPixels(splitImage(64, 40));
    expect(flat.blankFlatRegionShare).toBe(1);
    expect(flat.edges.density).toBe(0);
    expect(structured.blankFlatRegionShare).toBeLessThan(1);
    const comparison = compareMetrics(structured, flat);
    expect(comparison.advisorySimilarityScore).toBeLessThan(70);
    expect(comparison.gaps.length).toBeGreaterThan(0);
  });

  it("keeps semantic mismatch advisory while capture integrity gates are hard", () => {
    const structured = analyzeRgbaPixels(splitImage(64, 40));
    const failures = hardCaptureFailures({
      captureMetrics: structured,
      screenshotBytes: 50000,
      collisionCircleHits: 0,
      collisionCapsuleHits: 0,
      consoleErrorCount: 0,
      pageErrorCount: 0,
      referenceReady: true,
      groundErrorMeters: 0,
      terrainMaxLocalDeltaMeters: 0.1,
    });
    expect(failures).toEqual([]);
    expect(hardCaptureFailures({
      captureMetrics: structured,
      screenshotBytes: 50000,
      collisionCircleHits: 1,
      collisionCapsuleHits: 0,
      consoleErrorCount: 0,
      pageErrorCount: 0,
      referenceReady: true,
      groundErrorMeters: 0,
      terrainMaxLocalDeltaMeters: 0.1,
    })).toContain("collision-at-capture-position");
    expect(hardCaptureFailures({
      captureMetrics: null,
      screenshotBytes: 10,
      collisionCircleHits: 0,
      collisionCapsuleHits: 0,
      consoleErrorCount: 1,
      pageErrorCount: 1,
      referenceReady: false,
    })).toEqual(expect.arrayContaining(["reference-unavailable", "capture-metrics-unavailable", "screenshot-too-small-or-blank", "console-errors", "page-errors", "grounding-mismatch", "terrain-unstable-at-capture-position"]));
  });
});

describe("reference cache offline behavior", () => {
  it("fails closed offline without cached binaries and validates cached bytes when present", async () => {
    const registry = await loadReferenceRegistry();
    const dir = await mkdtemp(path.join(tmpdir(), "uva-vc-cache-"));
    try {
      const missing = await ensureReferenceCache(registry, dir, { offline: true });
      expect(missing.ok).toBe(false);
      expect(missing.failures).toHaveLength(registry.views.length);

      const tinyRegistry = {
        ...registry,
        views: [{
          ...registry.views[0],
          reference: {
            ...registry.views[0].reference,
            downloadUrl: "https://example.test/reference.png",
            sha256: undefined,
          },
        }],
      };
      const png = Buffer.from("89504e470d0a1a0a0000000d", "hex");
      await writeFile(path.join(dir, `${tinyRegistry.views[0].id}.png`), png);
      const cached = await ensureReferenceCache(tinyRegistry, dir, { offline: true });
      expect(cached.ok).toBe(true);
      expect(cached.entries[0].mime).toBe("image/png");
      expect(cached.entries[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
