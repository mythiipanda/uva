import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeRgbaPixels,
  compareMetrics,
  hardCaptureFailures,
} from "../scripts/visual-critique-metrics.mjs";
import {
  ensureReferenceCache,
  loadReferenceRegistry,
  scoredRegistryViews,
  validateReferenceRegistry,
} from "../scripts/visual-critique-references.mjs";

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
  it("commits exact provenance, licenses, hashes, caveats, and non-vacuous captures for the five scored UVA views", async () => {
    const registry = await loadReferenceRegistry();
    const scored = scoredRegistryViews(registry);
    expect(scored.map((view) => view.id)).toEqual([
      "central-lawn",
      "commerce-rouss-robertson",
      "engineering-way",
      "wilsdorf-hall",
      "mccormick-residential",
    ]);
    expect(scored).toHaveLength(5);
    expect(scored.some((view) => view.id === "new-cabell-walkway")).toBe(false);
    expect(registry.excludedScoredReferences).toEqual(expect.arrayContaining([
      expect.objectContaining({ formerViewId: "new-cabell-walkway" }),
    ]));

    const expectedReferences = {
      "central-lawn": {
        title: "The Lawn UVa 2007",
        license: "CC BY 2.0",
        downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/3/33/The_Lawn_UVa_2007.jpg",
        sha256: "2d6f2dc36e940f18842f7e50ade6351f3120435ca242a0c82c64eeb8802d14ab",
      },
      "commerce-rouss-robertson": {
        title: "RoussHall 03",
        license: "CC BY-SA 3.0",
        downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/6/65/RoussHall_03.jpg",
        sha256: "e66d6d30944a62408eabd479a5da34d22b57295cfbc1562600dab0ae50eb1945",
      },
      "engineering-way": {
        title: "Thornton Hall",
        license: "Public domain (own-work release stated on Wikimedia Commons)",
        downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/e/e9/Thornton_Hall.JPG",
        sha256: "e38a4edafa60f4e5e35930b7271d74fbc8f5042db9193d862d4de33fcab24a23",
      },
      "wilsdorf-hall": {
        title: "Wilsdorf Hall",
        license: "Public domain (own-work release stated on Wikimedia Commons)",
        downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/4/47/Wilsdorf_Hall.JPG",
        sha256: "7b08605534918f5811facd6fb5958c84eb936833909b0496fd97f3ce94d318ae",
      },
      "mccormick-residential": {
        title: "Old Dorms",
        license: "Public domain (own-work release stated on Wikimedia Commons)",
        downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/b/be/Old_Dorms.JPG",
        sha256: "d669218510fbc3585ed750453cb335ae153b8a25e285847e79644ffc74f3a002",
      },
    };

    for (const view of scored) {
      expect(view.scored).toBe(true);
      expect(view.reference).toEqual(expect.objectContaining(expectedReferences[view.id]));
      expect(view.reference.sourcePageUrl).toMatch(/^https:\/\//);
      expect(view.reference.licenseUrl).toMatch(/^https:\/\//);
      expect(view.reference.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(view.reference.publicSourceNote).toContain("not vendored");
      expect(view.reference.downloadNote).toContain("exact bytes downloaded");
      expect(view.compositionNote.length).toBeGreaterThan(80);
      expect(view.captureCaveats.length).toBeGreaterThan(50);
      const targetDistance = Math.hypot(view.capture.targetX - view.capture.x, view.capture.targetZ - view.capture.z);
      expect(targetDistance).toBeGreaterThanOrEqual(10);
    }

    const wilsdorf = scored.find((view) => view.id === "wilsdorf-hall");
    expect(wilsdorf.capture).toEqual({ x: -655, z: 261, targetX: -676.9, targetZ: 252 });
  });

  it("keeps rights-restricted architect photography as linked design evidence only", async () => {
    const registry = await loadReferenceRegistry();
    expect(registry.designEvidence.length).toBeGreaterThanOrEqual(4);
    for (const item of registry.designEvidence) {
      expect(item.rightsRestricted).toBe(true);
      expect(item.evidenceRole).toBe("design-intent-only");
      expect(item.sourcePageUrl).toMatch(/^https:\/\//);
      expect(item.evidenceUrl).toMatch(/^https:\/\//);
      expect(item).not.toHaveProperty("downloadUrl");
      expect(item.note).toContain("never downloaded, embedded, or used as a scored reference");
    }
    for (const view of scoredRegistryViews(registry)) {
      expect(`${view.reference.license} ${view.reference.publicSourceNote}`).not.toMatch(/all rights reserved|rights[- ]restricted|permission required/i);
    }
  });

  it("rejects schema violations, rights-restricted scored references, missing hashes, and vacuous capture targets", async () => {
    const registry = await loadReferenceRegistry();
    expect(validateReferenceRegistry(registry)).toBe(true);

    const restricted = structuredClone(registry);
    restricted.views[0].reference.license = "All rights reserved";
    expect(() => validateReferenceRegistry(restricted)).toThrow(/rights-restricted|not an accepted open license/);

    const missingHash = structuredClone(registry);
    delete missingHash.views[0].reference.sha256;
    expect(() => validateReferenceRegistry(missingHash)).toThrow(/sha256/);

    const missingScored = structuredClone(registry);
    delete missingScored.views[0].scored;
    expect(() => validateReferenceRegistry(missingScored)).toThrow(/explicit scored boolean/);

    const vacuous = structuredClone(registry);
    vacuous.views[0].capture.targetX = vacuous.views[0].capture.x + 1;
    vacuous.views[0].capture.targetZ = vacuous.views[0].capture.z;
    expect(() => validateReferenceRegistry(vacuous)).toThrow(/vacuous capture target/);

    const downloadableDesignEvidence = structuredClone(registry);
    downloadableDesignEvidence.designEvidence[0].downloadUrl = downloadableDesignEvidence.designEvidence[0].evidenceUrl;
    expect(() => validateReferenceRegistry(downloadableDesignEvidence)).toThrow(/must not define downloadUrl/);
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

  it("is non-vacuous: identical inputs score high while flat blank captures are distinguishable", () => {
    const flat = analyzeRgbaPixels(solidImage(64, 40, [120, 120, 120, 255]));
    const structured = analyzeRgbaPixels(splitImage(64, 40));
    const identical = compareMetrics(structured, analyzeRgbaPixels(splitImage(64, 40)));
    expect(identical.advisorySimilarityScore).toBeGreaterThan(95);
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
      expect(missing.failures).toHaveLength(scoredRegistryViews(registry).length);

      const png = Buffer.from("89504e470d0a1a0a0000000d", "hex");
      const tinyRegistry = {
        ...registry,
        views: [{
          ...registry.views[0],
          reference: {
            ...registry.views[0].reference,
            downloadUrl: "https://example.test/reference.png",
            sha256: createHash("sha256").update(png).digest("hex"),
          },
        }],
      };
      await writeFile(path.join(dir, `${tinyRegistry.views[0].id}.png`), png);
      const cached = await ensureReferenceCache(tinyRegistry, dir, { offline: true });
      expect(cached.ok).toBe(true);
      expect(cached.entries[0].mime).toBe("image/png");
      expect(cached.entries[0].sha256).toBe(tinyRegistry.views[0].reference.sha256);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
